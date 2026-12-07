// Signal-record tests (O2 V1 stage 7). Run with:  npm test
//
// Since stage 7 every single-cycle trace record has `signals`: the 25 data signals of
// docs/DATAPATH.md section 6, in that order, plus `control`, a copy of the 13 control signals
// (docs/TRACE_FORMAT.md, "The signals field"). These tests check that:
//   1. the record has exactly that shape;
//   2. about 20 hand-checked vectors match signal for signal (every value below was worked out
//      by hand from the instruction bits, not computed by code);
//   3. the null rules of DATAPATH.md sections 11 and 12 hold for every instruction and error;
//   4. on 30,000 random single instructions and on whole random programs, the signals agree
//      with each other and with what the CPU actually did to its registers, memory and PC
//      (plan section 5, "Signal-vs-state rules"). The rules use their own small ALU and bit
//      arithmetic, not the CPU's code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SingleCycleCPU } from '../src/singleCycle.js';
import {
  createRng,
  randomInstructionCase,
  randomPrograms,
  SINGLE_STEP_SEED,
  PROGRAM_SEED,
} from './support/randomPrograms.js';

const DATA_KEYS = [
  'pc', 'instruction', 'pcPlus1', 'opcode', 'f11_9', 'f8_6', 'f5_3', 'imm6', 'addr12',
  'readReg1', 'readReg2', 'readData1', 'readData2', 'writeReg', 'writeData', 'writeEffective',
  'signExtImm', 'aluInB', 'aluResult', 'zero', 'memReadData',
  'branchTarget', 'taken', 'pcAfterBranch', 'nextPc',
];
const CONTROL_KEYS = [
  'regWrite', 'regDst', 'aluSrc', 'aluOp', 'memRead', 'memWrite', 'memToReg',
  'branch', 'branchNE', 'jump', 'halt', 'reg1Sel', 'reg2Sel',
];

// DATAPATH.md section 5, "Exact values the control unit outputs", copied as a table.
const R = (op) => [true, 'rd', 'reg', op, false, false, false, null, false, false, false, 'F8_6', 'F5_3'];
const CONTROL_TABLE = {
  ADD: R('ADD'), SUB: R('SUB'), AND: R('AND'), OR: R('OR'), XOR: R('XOR'), SLT: R('SLT'), SLL: R('SLL'), SRL: R('SRL'),
  ADDI: [true, 'rA', 'imm', 'ADD', false, false, false, null, false, false, false, 'F8_6', null],
  LW: [true, 'rA', 'imm', 'ADD', true, false, true, null, false, false, false, 'F8_6', null],
  SW: [false, null, 'imm', 'ADD', false, true, false, null, false, false, false, 'F8_6', 'F11_9'],
  BEQ: [false, null, 'reg', 'SUB', false, false, false, 'EQ', false, false, false, 'F11_9', 'F8_6'],
  BNE: [false, null, 'reg', 'SUB', false, false, false, 'NE', true, false, false, 'F11_9', 'F8_6'],
  J: [false, null, 'reg', null, false, false, false, null, false, true, false, null, null],
  HALT: [false, null, 'reg', null, false, false, false, null, false, false, true, null, null],
};
const controlFor = (name) => Object.fromEntries(CONTROL_KEYS.map((k, i) => [k, CONTROL_TABLE[name][i]]));

// Run one instruction word at `pc` with the given registers and memory; every other
// instruction-memory word is HALT (0xE000). pc may be outside 0-255 to force a fetch error.
function runOne(word, { pc = 0, regs = {}, mem = {} } = {}) {
  const code = Array(256).fill(0xe000);
  if (pc >= 0 && pc < 256) code[pc] = word;
  const data = Array(256).fill(0);
  for (const [a, v] of Object.entries(mem)) data[a] = v;
  const cpu = new SingleCycleCPU({ code, data });
  for (const [r, v] of Object.entries(regs)) cpu.regs.write(Number(r), v);
  cpu.pc = pc;
  return { record: cpu.step(), cpu };
}

// ---------------- 1. shape ----------------

test('record.signals has the 25 data signals in DATAPATH.md order, then control (13 signals)', () => {
  const { record } = runOne(0x0298, { regs: { 2: 5, 3: 7 } });
  assert.deepEqual(Object.keys(record.signals), [...DATA_KEYS, 'control']);
  assert.deepEqual(Object.keys(record.signals.control), CONTROL_KEYS);
  assert.deepEqual(record.signals.control, record.control, 'control group = record.control');
  assert.deepEqual(record.signals.control, controlFor('ADD'));
  // every existing field is still there, in the same order, with signals added at the end
  assert.deepEqual(Object.keys(record), ['cycle', 'pc', 'word', 'hex', 'asm', 'name', 'control', 'steps', 'changes', 'nextPc', 'halted', 'error', 'signals']);
});

// ---------------- 2. hand-checked vectors ----------------

// Each vector: the starting state, the expected error (null if none), and all 25 data signals
// worked out by hand. The control group is checked against CONTROL_TABLE (null for E6 and E2).
const n = null;
const VECTORS = [
  // DATAPATH.md section 14 (all seven examples)
  { label: 'ADD R1, R2, R3 (section 14)', word: 0x0298, pc: 0, regs: { 2: 5, 3: 7 }, name: 'ADD',
    s: [0, 664, 1, 0, 1, 2, 3, 24, 664, 2, 3, 5, 7, 1, 12, true, 24, 7, 12, false, n, 25, false, 1, 1] },
  { label: 'LW R1, 4(R2) (section 14)', word: 0x9284, pc: 3, regs: { 2: 10 }, mem: { 14: 42 }, name: 'LW',
    s: [3, 37508, 4, 9, 1, 2, 0, 4, 644, 2, n, 10, n, 1, 42, true, 4, 4, 14, false, 42, 8, false, 4, 4] },
  { label: 'SW R1, 3(R2) (section 14)', word: 0xa283, pc: 5, regs: { 1: 7, 2: 10 }, name: 'SW',
    s: [5, 41603, 6, 10, 1, 2, 0, 3, 643, 2, 1, 10, 7, n, n, false, 3, 3, 13, false, n, 9, false, 6, 6] },
  { label: 'BEQ R1, R2, +3 taken (section 14)', word: 0xb283, pc: 2, regs: { 1: 4, 2: 4 }, name: 'BEQ',
    s: [2, 45699, 3, 11, 1, 2, 0, 3, 643, 1, 2, 4, 4, n, n, false, 3, 4, 0, true, n, 6, true, 6, 6] },
  { label: 'BNE R2, R0, -3 not taken (section 14)', word: 0xc43d, pc: 4, regs: { 2: 0 }, name: 'BNE',
    s: [4, 50237, 5, 12, 2, 0, 7, 61, 1085, 2, 0, 0, 0, n, n, false, 65533, 0, 0, true, n, 2, false, 5, 5] },
  { label: 'J 5 (section 14)', word: 0xd005, pc: 1, name: 'J',
    s: [1, 53253, 2, 13, 0, 0, 0, 5, 5, n, n, n, n, n, n, false, 5, n, n, n, n, 7, false, 2, 5] },
  { label: 'HALT (section 14)', word: 0xe000, pc: 6, name: 'HALT',
    s: [6, 57344, 7, 14, 0, 0, 0, 0, 0, n, n, n, n, n, n, false, 0, n, n, n, n, 7, false, 7, 6] },
  // branches the other way
  { label: 'BEQ R1, R2, +3 not taken', word: 0xb283, pc: 2, regs: { 1: 4, 2: 5 }, name: 'BEQ',
    s: [2, 45699, 3, 11, 1, 2, 0, 3, 643, 1, 2, 4, 5, n, n, false, 3, 5, 65535, false, n, 6, false, 3, 3] },
  { label: 'BNE R2, R0, -3 taken', word: 0xc43d, pc: 4, regs: { 2: 9 }, name: 'BNE',
    s: [4, 50237, 5, 12, 2, 0, 7, 61, 1085, 2, 0, 9, 0, n, n, false, 65533, 0, 9, false, n, 2, true, 2, 2] },
  // more R-type and immediates
  { label: 'ADDI R1, R2, -3 (unused branch target -2)', word: 0x82bd, pc: 0, regs: { 2: 10 }, name: 'ADDI',
    s: [0, 33469, 1, 8, 1, 2, 7, 61, 701, 2, n, 10, n, 1, 7, true, 65533, 65533, 7, false, n, -2, false, 1, 1] },
  { label: 'SUB R4, R5, R6 (negative result)', word: 0x1970, pc: 0, regs: { 5: 3, 6: 10 }, name: 'SUB',
    s: [0, 6512, 1, 1, 4, 5, 6, 48, 2416, 5, 6, 3, 10, 4, 65529, true, 65520, 10, 65529, false, n, -15, false, 1, 1] },
  { label: 'SLT R1, R2, R3 (-1 < 1)', word: 0x5298, pc: 0, regs: { 2: 0xffff, 3: 1 }, name: 'SLT',
    s: [0, 21144, 1, 5, 1, 2, 3, 24, 664, 2, 3, 65535, 1, 1, 1, true, 24, 1, 1, false, n, 25, false, 1, 1] },
  // writes to R0
  { label: 'ADD R0, R1, R2 (write to R0 ignored)', word: 0x0050, pc: 0, regs: { 1: 3, 2: 4 }, name: 'ADD',
    s: [0, 80, 1, 0, 0, 1, 2, 16, 80, 1, 2, 3, 4, 0, 7, false, 16, 4, 7, false, n, 17, false, 1, 1] },
  { label: 'LW R0, 0(R2) (load into R0 ignored)', word: 0x9080, pc: 0, regs: { 2: 7 }, mem: { 7: 99 }, name: 'LW',
    s: [0, 36992, 1, 9, 0, 2, 0, 0, 128, 2, n, 7, n, 0, 99, false, 0, 0, 7, false, 99, 1, false, 1, 1] },
  // HALT with address bits, and J above 255 (B7)
  { label: 'HALT 0xE123 (address bits set)', word: 0xe123, pc: 9, name: 'HALT',
    s: [9, 57635, 10, 14, 0, 4, 4, 35, 291, n, n, n, n, n, n, false, 65507, n, n, n, n, -19, false, 10, 9] },
  { label: 'J 256 (accepted, B7)', word: 0xd100, pc: 2, name: 'J',
    s: [2, 53504, 3, 13, 0, 4, 0, 0, 256, n, n, n, n, n, n, false, 0, n, n, n, n, 3, false, 3, 256] },
  // errors (DATAPATH.md section 12)
  { label: 'LW R1, 31(R2) with R2 = 250: address 281 (E3)', word: 0x929f, pc: 0, regs: { 2: 250 }, name: 'LW',
    error: 'Data memory address 281 is out of range (0..255)',
    s: [0, 37535, 1, 9, 1, 2, 3, 31, 671, 2, n, 250, n, n, n, n, 31, 31, 281, false, n, 32, n, n, n] },
  { label: 'SW R1, 0(R2) with R2 = 300: address 300 (E3)', word: 0xa280, pc: 0, regs: { 1: 5, 2: 300 }, name: 'SW',
    error: 'Data memory address 300 is out of range (0..255)',
    s: [0, 41600, 1, 10, 1, 2, 0, 0, 640, 2, 1, 300, 5, n, n, n, 0, 0, 300, false, n, 1, n, n, n] },
  { label: 'BEQ R0, R0, -2 at PC 0: target -1 (E4)', word: 0xb03e, pc: 0, name: 'BEQ',
    error: 'Next PC -1 is outside instruction memory',
    s: [0, 45118, 1, 11, 0, 0, 7, 62, 62, 0, 0, 0, 0, n, n, false, 65534, 0, 0, true, n, -1, true, -1, -1] },
  { label: 'ADDI R1, R0, 5 at PC 255: next PC 256 (E4)', word: 0x8205, pc: 255, name: 'ADDI',
    error: 'Next PC 256 is outside instruction memory',
    s: [255, 33285, 256, 8, 1, 0, 0, 5, 517, 0, n, 0, n, 1, 5, true, 5, 5, 5, false, n, 261, false, 256, 256] },
  { label: 'reserved opcode 0xF123 (E2)', word: 0xf123, pc: 3, name: 'RESERVED',
    error: 'Reserved/unknown opcode (RESERVED)',
    s: [3, 61731, 4, 15, 0, 4, 4, 35, 291, n, n, n, n, n, n, n, n, n, n, n, n, n, n, n, n] },
  { label: 'fetch from PC 256 (E6)', word: 0, pc: 256, name: null,
    error: 'Instruction memory address 256 is out of range (0..255)',
    s: [256, n, 257, n, n, n, n, n, n, n, n, n, n, n, n, n, n, n, n, n, n, n, n, n, n] },
];

test(`hand-checked vectors: all 25 data signals and the control group (${VECTORS.length} cases)`, () => {
  for (const v of VECTORS) {
    const { record } = runOne(v.word, { pc: v.pc, regs: v.regs, mem: v.mem });
    assert.equal(record.error, v.error ?? null, `${v.label}: error`);
    assert.equal(record.name, v.name, `${v.label}: name`);
    const expected = Object.fromEntries(DATA_KEYS.map((k, i) => [k, v.s[i]]));
    const { control, ...data } = record.signals;
    assert.deepEqual(data, expected, v.label);
    const expectControl = v.name === null || v.name === 'RESERVED' ? null : controlFor(v.name);
    assert.deepEqual(control, expectControl, `${v.label}: control group`);
  }
});

// ---------------- 3. null rules ----------------

const nullKeys = (signals) => DATA_KEYS.filter((k) => signals[k] === null);

// DATAPATH.md section 11: which data signals are null for each instruction when nothing goes wrong.
const NULLS = {
  R: ['memReadData'],
  ADDI: ['readReg2', 'readData2', 'memReadData'],
  LW: ['readReg2', 'readData2'],
  SW: ['writeReg', 'writeData', 'memReadData'],
  BR: ['writeReg', 'writeData', 'memReadData'],
  JH: ['readReg1', 'readReg2', 'readData1', 'readData2', 'writeReg', 'writeData', 'aluInB', 'aluResult', 'zero', 'memReadData'],
};
const NULLS_FOR = {
  ADD: NULLS.R, SUB: NULLS.R, AND: NULLS.R, OR: NULLS.R, XOR: NULLS.R, SLT: NULLS.R, SLL: NULLS.R, SRL: NULLS.R,
  ADDI: NULLS.ADDI, LW: NULLS.LW, SW: NULLS.SW, BEQ: NULLS.BR, BNE: NULLS.BR, J: NULLS.JH, HALT: NULLS.JH,
};
const byOrder = (keys) => DATA_KEYS.filter((k) => keys.includes(k));

test('null rules (DATAPATH.md section 11): every instruction has exactly its documented nulls', () => {
  const words = {
    ADD: 0x0298, SUB: 0x1298, AND: 0x2298, OR: 0x3298, XOR: 0x4298, SLT: 0x5298, SLL: 0x6298, SRL: 0x7298,
    ADDI: 0x8283, LW: 0x9283, SW: 0xa283, BEQ: 0xb283, BNE: 0xc283, J: 0xd005, HALT: 0xe000,
  };
  for (const [name, word] of Object.entries(words)) {
    const { record } = runOne(word, { pc: 10, regs: { 1: 1, 2: 2, 3: 3 } });
    assert.equal(record.name, name);
    assert.equal(record.error, null, `${name}: no error`);
    assert.deepEqual(nullKeys(record.signals), byOrder(NULLS_FOR[name]), `${name}: null signals`);
    const writes = record.control.regWrite;
    assert.equal(record.signals.writeEffective, writes, `${name}: WriteEffective (no write to R0 here)`);
    assert.notEqual(record.signals.control, null, `${name}: control group present`);
  }
});

test('null rules after an error (DATAPATH.md section 12): filled up to the failing unit, null after', () => {
  const filled = (record) => DATA_KEYS.filter((k) => record.signals[k] !== null);
  // E6: fetch outside 0-255 -> only PC and PCPlus1
  let { record } = runOne(0, { pc: 300 });
  assert.deepEqual(filled(record), ['pc', 'pcPlus1'], 'E6');
  assert.equal(record.signals.control, null, 'E6: control group null');
  // E2: reserved opcode -> plus Instruction and the six fields
  ({ record } = runOne(0xffff, { pc: 0 }));
  assert.deepEqual(filled(record), ['pc', 'instruction', 'pcPlus1', 'opcode', 'f11_9', 'f8_6', 'f5_3', 'imm6', 'addr12'], 'E2');
  assert.equal(record.signals.control, null, 'E2: control group null');
  // E3: everything up to the ALU (and the always-on SignExtImm and BranchTarget); after it null
  const afterAlu = ['memReadData', 'writeReg', 'writeData', 'writeEffective', 'taken', 'pcAfterBranch', 'nextPc'];
  ({ record } = runOne(0x9280, { regs: { 2: 400 } })); // LW R1, 0(R2)
  assert.match(record.error, /^Data memory address 400/);
  assert.deepEqual(nullKeys(record.signals), byOrder(['readReg2', 'readData2', ...afterAlu]), 'E3 (LW)');
  ({ record } = runOne(0xa280, { regs: { 1: 1, 2: 400 } })); // SW R1, 0(R2)
  assert.match(record.error, /^Data memory address 400/);
  assert.deepEqual(nullKeys(record.signals), byOrder(afterAlu), 'E3 (SW)');
  assert.notEqual(record.signals.control, null, 'E3: control group present');
  // E4: every signal the instruction normally has; NextPC holds the bad value, record.nextPc null
  ({ record } = runOne(0x0298, { pc: 255, regs: { 2: 1, 3: 1 } })); // ADD at 255
  assert.equal(record.error, 'Next PC 256 is outside instruction memory');
  assert.deepEqual(nullKeys(record.signals), byOrder(NULLS.R), 'E4: same nulls as a normal ADD');
  assert.equal(record.signals.nextPc, 256);
  assert.equal(record.nextPc, null, 'record.nextPc stays null on an error');
});

// ---------------- 4. signal-vs-state rules ----------------

// Independent helpers (no CPU code): bit fields, sign extension and the ALU, from ISA_SPEC.
const sext6 = (v) => (v & 0x20 ? v - 64 : v);
const signed16 = (v) => (v & 0x8000 ? v - 0x10000 : v);
function refAlu(op, a, b) {
  const r = {
    ADD: a + b, SUB: a - b, AND: a & b, OR: a | b, XOR: a ^ b,
    SLT: signed16(a) < signed16(b) ? 1 : 0, SLL: a << (b & 15), SRL: a >>> (b & 15),
  }[op];
  return r & 0xffff;
}
const NAMES = ['ADD', 'SUB', 'AND', 'OR', 'XOR', 'SLT', 'SLL', 'SRL', 'ADDI', 'LW', 'SW', 'BEQ', 'BNE', 'J', 'HALT'];

// The machine state before and after one step, as plain numbers.
const snapshot = (cpu) => ({ pc: cpu.pc, regs: cpu.regs.snapshot(), dmem: cpu.dmem.snapshot(), halted: cpu.halted });

// Checks one record against the state before and after its step. Returns the outcome name.
function checkRules(record, before, after) {
  const s = record.signals;
  const where = `cycle ${record.cycle}, PC ${record.pc}, ${record.hex} ${record.asm ?? ''}`;
  const eq = (actual, expected, what) => assert.deepEqual(actual, expected, `${where}: ${what}`);
  eq(s.pc, before.pc, 'pc');
  eq(s.pc, record.pc, 'pc = record.pc');
  eq(s.pcPlus1, before.pc + 1, 'PCPlus1 = PC + 1');
  const error = record.error ?? '';
  if (error.startsWith('Instruction memory')) {
    eq(nullKeys(s).length, 23, 'E6: all but pc, pcPlus1 null');
    eq(s.control, null, 'E6: control null');
    return 'E6';
  }
  const w = record.word;
  eq(s.instruction, w, 'Instruction = IMEM[PC]');
  eq([s.opcode, s.f11_9, s.f8_6, s.f5_3, s.imm6, s.addr12],
    [w >>> 12, (w >>> 9) & 7, (w >>> 6) & 7, (w >>> 3) & 7, w & 63, w & 4095], 'field split');
  if (error.startsWith('Reserved')) {
    eq(nullKeys(s).length, 16, 'E2: everything after the fields null');
    eq(s.control, null, 'E2: control null');
    eq([after.regs, after.dmem, after.pc], [before.regs, before.dmem, before.pc], 'E2: nothing changes');
    return 'E2';
  }
  const c = s.control;
  eq(c, record.control, 'control group = record.control');
  eq(c, controlFor(record.name), 'control group = DATAPATH section 5');
  eq(s.signExtImm, sext6(s.imm6) & 0xffff, 'SignExtImm');
  eq(s.branchTarget, s.pcPlus1 + sext6(s.imm6), 'BranchTarget = PCPlus1 + SignExtImm');
  // register read ports
  const field = { F11_9: s.f11_9, F8_6: s.f8_6, F5_3: s.f5_3 };
  eq(s.readReg1, c.reg1Sel === null ? null : field[c.reg1Sel], 'ReadReg1 = Reg1Sel mux');
  eq(s.readReg2, c.reg2Sel === null ? null : field[c.reg2Sel], 'ReadReg2 = Reg2Sel mux');
  eq(s.readData1, s.readReg1 === null ? null : before.regs[s.readReg1], 'ReadData1 = R[ReadReg1]');
  eq(s.readData2, s.readReg2 === null ? null : before.regs[s.readReg2], 'ReadData2 = R[ReadReg2]');
  // ALU
  if (c.aluOp === null) {
    eq([s.aluInB, s.aluResult, s.zero], [null, null, null], 'ALU off: null');
  } else {
    eq(s.aluInB, c.aluSrc === 'imm' ? s.signExtImm : s.readData2, 'ALUInB = ALUSrc mux');
    eq(s.aluResult, refAlu(c.aluOp, s.readData1, s.aluInB), 'ALUResult = ALUOp(ReadData1, ALUInB)');
    eq(s.zero, s.aluResult === 0, 'Zero');
  }
  if (error.startsWith('Data memory')) {
    eq(error, `Data memory address ${s.aluResult} is out of range (0..255)`, 'E3 at ALUResult');
    for (const k of ['memReadData', 'writeReg', 'writeData', 'writeEffective', 'taken', 'pcAfterBranch', 'nextPc']) {
      eq(s[k], null, `E3: ${k} null`);
    }
    eq([after.regs, after.dmem, after.pc], [before.regs, before.dmem, before.pc], 'E3: nothing changes');
    return 'E3';
  }
  // memory
  eq(s.memReadData, c.memRead ? before.dmem[s.aluResult] : null, 'MemReadData = DMem[ALUResult]');
  const expectDmem = [...before.dmem];
  if (c.memWrite) expectDmem[s.aluResult] = s.readData2;
  eq(after.dmem, expectDmem, 'memory changes only at ALUResult, to ReadData2, when MemWrite');
  // write-back
  eq(s.writeReg, c.regWrite ? s.f11_9 : null, 'WriteReg = F11_9');
  eq(s.writeData, c.regWrite ? (c.memToReg ? s.memReadData : s.aluResult) : null, 'WriteData = MemToReg mux');
  eq(s.writeEffective, c.regWrite && s.writeReg !== 0, 'WriteEffective');
  const expectRegs = [...before.regs];
  if (s.writeEffective) expectRegs[s.writeReg] = s.writeData & 0xffff;
  eq(after.regs, expectRegs, 'a register changes only to WriteData, at WriteReg, when WriteEffective');
  // next PC
  eq(s.taken, c.branch !== null && s.zero !== c.branchNE, 'Taken = Branch and (Zero xor BranchNE)');
  eq(s.pcAfterBranch, s.taken ? s.branchTarget : s.pcPlus1, 'PCAfterBranch = PCSrc mux');
  eq(s.nextPc, c.halt ? s.pc : c.jump ? s.addr12 : s.pcAfterBranch, 'NextPC = Jump mux / Halt');
  if (error.startsWith('Next PC')) {
    eq(error, `Next PC ${s.nextPc} is outside instruction memory`, 'E4 at NextPC');
    eq([after.pc, record.nextPc], [before.pc, null], 'E4: PC stays, record.nextPc null');
    return 'E4';
  }
  eq(error, '', 'no other error');
  eq(record.nextPc, s.nextPc, 'record.nextPc = NextPC');
  eq(after.pc, s.nextPc, 'the PC the CPU moved to = NextPC');
  if (c.halt) {
    eq(after.halted, true, 'HALT stops the CPU');
    return 'E1';
  }
  return 'normal';
}

test('signal-vs-state rules on 30,000 random single instructions', () => {
  const rng = createRng(SINGLE_STEP_SEED);
  const outcomes = {};
  const perName = {};
  for (let i = 0; i < 30000; i++) {
    const k = randomInstructionCase(rng);
    const cpu = new SingleCycleCPU({ code: k.imem, data: k.dmem });
    for (let r = 1; r < 8; r++) cpu.regs.write(r, k.regs[r] ?? 0);
    cpu.pc = k.pc;
    const before = snapshot(cpu);
    const record = cpu.step();
    const outcome = checkRules(record, before, snapshot(cpu));
    outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
    perName[record.name ?? '(fetch error)'] = (perName[record.name ?? '(fetch error)'] ?? 0) + 1;
  }
  for (const o of ['normal', 'E1', 'E2', 'E3', 'E4', 'E6']) assert.ok(outcomes[o] > 0, `outcome ${o} seen`);
  for (const name of NAMES) assert.ok(perName[name] >= 500, `${name}: at least 500 cases (${perName[name]})`);
});

test('signal-vs-state rules on every step of 300 random programs (seed 20261204, up to 2,000 cycles each)', () => {
  let steps = 0;
  for (const program of randomPrograms(PROGRAM_SEED, 300)) {
    const cpu = new SingleCycleCPU(program);
    while (!cpu.halted && cpu.cycle < 2000) {
      const before = snapshot(cpu);
      const record = cpu.step();
      assert.notEqual(record.signals, null, 'every record has signals');
      checkRules(record, before, snapshot(cpu));
      steps++;
    }
  }
  assert.ok(steps > 1000, `steps checked: ${steps}`);
});
