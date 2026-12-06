// Datapath tests, mux part (O2 V1 stage 4). Run with:  npm test
//
// Stage 4 adds mux() in src/datapath.js and uses it for two muxes in the single-cycle CPU
// (docs/DATAPATH.md sections 7 and 8):
//   ALUSrc mux:   'reg' -> ReadData2,  'imm' -> SignExtImm   gives ALUInB (ALU input B)
//   MemToReg mux: false -> ALUResult,  true -> MemReadData   gives WriteData
// The ALU runs only when ALUOp is set; data memory is used only when MemRead or MemWrite.
//
// Tests 1-5 check mux() on its own: correct selection, values passed through unchanged,
// exact (===) matching, and loud errors for bad selects or bad input lists.
// Tests 6-10 run single instructions on the CPU, with register and memory values chosen so
// that a swapped mux input would give a visibly different result.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mux, MuxError } from '../src/datapath.js';
import { SingleCycleCPU, UNITS } from '../src/singleCycle.js';
import { CPUError, control } from '../src/components.js';
import { INSTRUCTIONS, encodeR, encodeI, encodeJ } from '../src/isa.js';

const op = (name) => INSTRUCTIONS[name].opcode;
const HALT_WORD = encodeJ(op('HALT'), 0);

// Run one instruction `word` at address `pc`, with the given registers and data memory.
// Returns the trace record and the CPU (for its state afterwards).
function runOne(word, { pc = 0, regs = {}, mem = {} } = {}) {
  const code = Array(256).fill(HALT_WORD);
  code[pc] = word;
  const data = Array(256).fill(0);
  for (const [a, v] of Object.entries(mem)) data[a] = v;
  const cpu = new SingleCycleCPU({ code, data });
  for (const [r, v] of Object.entries(regs)) cpu.regs.write(Number(r), v);
  cpu.pc = pc;
  return { record: cpu.step(), cpu };
}
const stepsOf = (record, unit) => record.steps.filter((s) => s.unit === unit);
const only = (record, unit) => {
  const s = stepsOf(record, unit);
  assert.equal(s.length, 1, `exactly one ${unit} step`);
  return s[0].values;
};
// Expects mux() to throw a MuxError (never a CPUError) whose message contains `text`.
const throwsMux = (fn, text) =>
  assert.throws(fn, (e) => e instanceof MuxError && !(e instanceof CPUError) && e.message.includes(text));

// ---------------- mux() on its own ----------------

test('mux(): passes the input named by the select (ALUSrc and MemToReg shapes)', () => {
  const aluSrcInputs = [['reg', 7], ['imm', 65533]];
  assert.equal(mux('reg', aluSrcInputs, 'ALUSrc'), 7);
  assert.equal(mux('imm', aluSrcInputs, 'ALUSrc'), 65533);
  const memToRegInputs = [[false, 14], [true, 42]];
  assert.equal(mux(false, memToRegInputs, 'MemToReg'), 14);
  assert.equal(mux(true, memToRegInputs, 'MemToReg'), 42);
  // order of the pairs does not matter; three-way selects work the same way (used from stage 6)
  assert.equal(mux('imm', [['imm', 1], ['reg', 2]]), 1);
  assert.equal(mux('F8_6', [['F5_3', 3], ['F8_6', 6], ['F11_9', 9]]), 6);
});

test('mux(): returns the selected value unchanged, including 0, 65535, false and null', () => {
  for (const v of [0, 1, 32767, 32768, 65535, false, null]) {
    assert.equal(mux('a', [['a', v], ['b', 123]]), v, `value ${v}`);
    assert.equal(mux(true, [[false, 123], [true, v]]), v, `value ${v}`);
  }
  // the unselected input may be null (for example MemReadData when memory is not read)
  assert.equal(mux(false, [[false, 12], [true, null]]), 12);
  const obj = { x: 1 };
  assert.equal(mux('a', [['a', obj]]), obj, 'same object, not a copy');
});

test('mux(): matches the select exactly (===), with no type conversion', () => {
  const boolInputs = [[false, 'ALU'], [true, 'memory']];
  throwsMux(() => mux('true', boolInputs, 'MemToReg'), "select 'true' names no input");
  throwsMux(() => mux('false', boolInputs, 'MemToReg'), "select 'false' names no input");
  throwsMux(() => mux(1, boolInputs, 'MemToReg'), 'select 1 names no input');
  throwsMux(() => mux(0, boolInputs, 'MemToReg'), 'select 0 names no input');
  const nameInputs = [['reg', 1], ['imm', 2]];
  throwsMux(() => mux('IMM', nameInputs, 'ALUSrc'), "select 'IMM' names no input");
  throwsMux(() => mux(' imm', nameInputs, 'ALUSrc'), "select ' imm' names no input");
  throwsMux(() => mux(true, nameInputs, 'ALUSrc'), 'select true names no input');
});

test('mux(): an unknown, null or missing select stops with a MuxError, not a CPUError', () => {
  const inputs = [['reg', 1], ['imm', 2]];
  throwsMux(() => mux('immediate', inputs, 'ALUSrc'), "ALUSrc: select 'immediate' names no input (inputs: 'reg', 'imm')");
  throwsMux(() => mux(null, inputs, 'ALUSrc'), 'select null names no input');
  throwsMux(() => mux(undefined, inputs, 'ALUSrc'), 'select undefined names no input');
  // names that exist on every JavaScript object are not inputs
  throwsMux(() => mux('toString', inputs, 'ALUSrc'), "select 'toString' names no input");
  throwsMux(() => mux('__proto__', inputs, 'ALUSrc'), "select '__proto__' names no input");
  // without a name, the message starts with "mux"
  throwsMux(() => mux('x', inputs), "mux: select 'x' names no input");
});

test('mux(): a badly written input list stops with a MuxError', () => {
  throwsMux(() => mux('reg', [], 'ALUSrc'), 'ALUSrc: inputs must be a non-empty list');
  throwsMux(() => mux('reg', { reg: 1, imm: 2 }, 'ALUSrc'), 'inputs must be a non-empty list');
  throwsMux(() => mux('reg', undefined, 'ALUSrc'), 'inputs must be a non-empty list');
  throwsMux(() => mux('reg', [['reg', 1], ['imm']], 'ALUSrc'), 'each input must be a [select, value] pair');
  throwsMux(() => mux('reg', [['reg', 1], 'imm'], 'ALUSrc'), 'each input must be a [select, value] pair');
  // two inputs with the same select would make the choice ambiguous, even if it is not the one selected
  throwsMux(() => mux('imm', [['reg', 1], ['reg', 2], ['imm', 3]], 'ALUSrc'), "two inputs have the same select 'reg'");
  throwsMux(() => mux(true, [[false, 1], [false, 2], [true, 3]], 'MemToReg'), 'two inputs have the same select false');
});

// ---------------- the two muxes inside the CPU ----------------

// One case per instruction that runs the ALU. Register values differ from the immediate,
// so ALU input B shows which mux input was chosen. Expected values are worked out by hand.
const ALU_CASES = [
  // R-type and branches: ALUSrc = 'reg', so ALU input B = ReadData2 (rt, or rB for branches)
  { asm: 'ADD R1, R2, R3', word: encodeR(op('ADD'), 1, 2, 3), regs: { 2: 5, 3: 7 }, sel: 'reg', b: 7, result: 12 },
  { asm: 'SUB R4, R5, R6', word: encodeR(op('SUB'), 4, 5, 6), regs: { 5: 3, 6: 10 }, sel: 'reg', b: 10, result: 65529 },
  { asm: 'SLL R1, R2, R3', word: encodeR(op('SLL'), 1, 2, 3), regs: { 2: 1, 3: 4 }, sel: 'reg', b: 4, result: 16 },
  { asm: 'BEQ R1, R2, +3', word: encodeI(op('BEQ'), 1, 2, 3), regs: { 1: 4, 2: 4 }, sel: 'reg', b: 4, result: 0 },
  { asm: 'BNE R2, R0, -3', word: encodeI(op('BNE'), 2, 0, -3), regs: { 2: 9 }, sel: 'reg', b: 0, result: 9 },
  // ADDI, LW, SW: ALUSrc = 'imm', so ALU input B = SignExtImm (raw 16 bits)
  { asm: 'ADDI R1, R2, 3', word: encodeI(op('ADDI'), 1, 2, 3), regs: { 2: 10 }, sel: 'imm', b: 3, result: 13 },
  { asm: 'ADDI R1, R2, -3', word: encodeI(op('ADDI'), 1, 2, -3), regs: { 2: 10 }, sel: 'imm', b: 65533, result: 7 },
  { asm: 'ADDI R1, R0, -32', word: encodeI(op('ADDI'), 1, 0, -32), regs: {}, sel: 'imm', b: 65504, result: 65504 },
  { asm: 'ADDI R1, R2, 31', word: encodeI(op('ADDI'), 1, 2, 31), regs: { 2: 1 }, sel: 'imm', b: 31, result: 32 },
  { asm: 'LW R1, 4(R2)', word: encodeI(op('LW'), 1, 2, 4), regs: { 2: 10 }, mem: { 14: 42 }, sel: 'imm', b: 4, result: 14 },
  { asm: 'SW R1, 3(R2)', word: encodeI(op('SW'), 1, 2, 3), regs: { 1: 7, 2: 10 }, sel: 'imm', b: 3, result: 13 },
];

test('ALUSrc mux: ALU input B is ReadData2 for "reg" and SignExtImm for "imm"', () => {
  for (const k of ALU_CASES) {
    const { record } = runOne(k.word, { regs: k.regs, mem: k.mem });
    assert.equal(record.asm, k.asm, 'test vector encodes the intended instruction');
    assert.equal(record.control.aluSrc, k.sel, `${k.asm}: ALUSrc`);
    const alu = only(record, UNITS.ALU);
    assert.equal(alu.b, k.b, `${k.asm}: ALU input B`);
    assert.equal(alu.result, k.result, `${k.asm}: ALU result`);
    assert.equal(alu.zero, k.result === 0, `${k.asm}: Zero`);
  }
});

test('MemToReg mux: LW writes MemReadData; ADDI and R-type write ALUResult', () => {
  // LW R1, 4(R2): address 10 + 4 = 14 holds 42. A swapped mux would write 14 (the address).
  let { record, cpu } = runOne(encodeI(op('LW'), 1, 2, 4), { regs: { 2: 10 }, mem: { 14: 42 } });
  assert.equal(record.control.memToReg, true);
  assert.deepEqual(only(record, UNITS.DMEM), { address: 14, value: 42 });
  assert.deepEqual(only(record, UNITS.WB), { reg: 1, value: 42 });
  assert.equal(cpu.regs.read(1), 42);
  assert.deepEqual(record.changes.reg, { index: 1, old: 0, new: 42 });

  // LW of a negative word (0xFFFF = -1) passes the raw 16-bit value through the mux
  ({ record, cpu } = runOne(encodeI(op('LW'), 3, 0, 5), { mem: { 5: 0xffff } }));
  assert.deepEqual(only(record, UNITS.WB), { reg: 3, value: 65535 });
  assert.equal(cpu.regs.read(3), 65535);

  // LW into R0: the mux still selects the memory value, but R0 ignores the write
  ({ record, cpu } = runOne(encodeI(op('LW'), 0, 2, 0), { regs: { 2: 7 }, mem: { 7: 99 } }));
  assert.deepEqual(only(record, UNITS.WB), { reg: 0, value: 99 });
  assert.equal(cpu.regs.read(0), 0);
  assert.equal(record.changes.reg, null);

  // ADDI R1, R2, -3 with R2 = 10: MemToReg = false, so R1 gets the ALU result 7
  ({ record, cpu } = runOne(encodeI(op('ADDI'), 1, 2, -3), { regs: { 2: 10 } }));
  assert.equal(record.control.memToReg, false);
  assert.deepEqual(only(record, UNITS.WB), { reg: 1, value: 7 });
  assert.equal(cpu.regs.read(1), 7);

  // ADD R1, R2, R3 with R2 = 5, R3 = 7: R1 gets 12, and memory is not used
  ({ record, cpu } = runOne(encodeR(op('ADD'), 1, 2, 3), { regs: { 2: 5, 3: 7 } }));
  assert.deepEqual(only(record, UNITS.WB), { reg: 1, value: 12 });
  assert.equal(stepsOf(record, UNITS.DMEM).length, 0);
  assert.equal(record.steps.at(-2).caption, 'Write 12 into R1 (from ALU)');
});

test('gating: the ALU runs exactly when ALUOp is set; data memory only for LW and SW', () => {
  const words = {
    ADD: encodeR(op('ADD'), 1, 2, 3), SUB: encodeR(op('SUB'), 1, 2, 3), AND: encodeR(op('AND'), 1, 2, 3),
    OR: encodeR(op('OR'), 1, 2, 3), XOR: encodeR(op('XOR'), 1, 2, 3), SLT: encodeR(op('SLT'), 1, 2, 3),
    SLL: encodeR(op('SLL'), 1, 2, 3), SRL: encodeR(op('SRL'), 1, 2, 3),
    ADDI: encodeI(op('ADDI'), 1, 2, 3), LW: encodeI(op('LW'), 1, 2, 3), SW: encodeI(op('SW'), 1, 2, 3),
    BEQ: encodeI(op('BEQ'), 1, 2, 3), BNE: encodeI(op('BNE'), 1, 2, 3),
    J: encodeJ(op('J'), 5), HALT: HALT_WORD,
  };
  for (const [name, word] of Object.entries(words)) {
    const { record } = runOne(word, { regs: { 1: 1, 2: 2, 3: 3 } });
    assert.equal(record.name, name);
    const c = control(name);
    assert.equal(stepsOf(record, UNITS.ALU).length, c.aluOp === null ? 0 : 1, `${name}: ALU steps`);
    assert.equal(stepsOf(record, UNITS.DMEM).length, c.memRead || c.memWrite ? 1 : 0, `${name}: DMEM steps`);
    assert.equal(stepsOf(record, UNITS.WB).length, c.regWrite ? 1 : 0, `${name}: write-back steps`);
    assert.equal(record.error, null, `${name}: no error`);
  }
});

test('SW: the store does not use the MemToReg mux, and no register is written', () => {
  // SW R1, 3(R2) with R1 = 7, R2 = 10: DMem[13] = 7 (DATAPATH.md section 14)
  const { record, cpu } = runOne(encodeI(op('SW'), 1, 2, 3), { regs: { 1: 7, 2: 10 }, mem: { 13: 5 } });
  assert.deepEqual(only(record, UNITS.DMEM), { address: 13, value: 7 });
  assert.deepEqual(record.changes.mem, { address: 13, old: 5, new: 7 });
  assert.equal(record.changes.reg, null);
  assert.equal(stepsOf(record, UNITS.WB).length, 0);
  assert.equal(cpu.dmem.read(13), 7);
});

test('a data address outside 0-255 still stops before the MemToReg mux writes anything (rule E3)', () => {
  // LW R1, 31(R2) with R2 = 250: address 281 is out of range
  const { record, cpu } = runOne(encodeI(op('LW'), 1, 2, 31), { regs: { 1: 77, 2: 250 } });
  assert.equal(record.error, 'Data memory address 281 is out of range (0..255)');
  assert.equal(only(record, UNITS.ALU).result, 281 & 0xffff);
  assert.equal(stepsOf(record, UNITS.DMEM).length, 0);
  assert.equal(stepsOf(record, UNITS.WB).length, 0);
  assert.equal(cpu.regs.read(1), 77, 'R1 keeps its old value');
  assert.equal(record.changes.reg, null);
});

// ---------------- stage 5: next-PC logic ----------------
// The PC + 1 adder, the branch adder (PCPlus1 + SignExtImm, signed, not cut to 16 bits), the
// Taken gate (Branch and (Zero xor BranchNE)), the PCSrc mux (false -> PCPlus1, true ->
// BranchTarget), the Jump mux (false -> PCAfterBranch, true -> Addr12), and Halt as "the PC is
// not written" (DATAPATH.md sections 7, 8 and 10). J and HALT now go through the same path as
// every other instruction, so the gates must keep their trace at exactly four steps.

const unitsOf = (record) => record.steps.map((s) => s.unit);
const FOUR_STEPS = [UNITS.PC, UNITS.IMEM, UNITS.CONTROL, UNITS.NEXTPC];

test('Taken = Branch and (Zero xor BranchNE): BEQ and BNE, registers equal and not equal', () => {
  const cases = [
    // BEQ R1, R2, +3 at PC 2: BranchTarget = 3 + 3 = 6
    { word: encodeI(op('BEQ'), 1, 2, 3), pc: 2, regs: { 1: 4, 2: 4 }, taken: true, next: 6 },
    { word: encodeI(op('BEQ'), 1, 2, 3), pc: 2, regs: { 1: 4, 2: 5 }, taken: false, next: 3 },
    // BNE R2, R0, -3 at PC 4: BranchTarget = 5 - 3 = 2
    { word: encodeI(op('BNE'), 2, 0, -3), pc: 4, regs: { 2: 0 }, taken: false, next: 5 },
    { word: encodeI(op('BNE'), 2, 0, -3), pc: 4, regs: { 2: 9 }, taken: true, next: 2 },
  ];
  for (const k of cases) {
    const { record, cpu } = runOne(k.word, { pc: k.pc, regs: k.regs });
    const zero = only(record, UNITS.ALU).zero;
    assert.equal(zero !== record.control.branchNE, k.taken, `${record.asm}: Zero xor BranchNE`);
    assert.deepEqual(only(record, UNITS.NEXTPC), { taken: k.taken, to: k.next }, `${record.asm}: NEXTPC step`);
    assert.equal(record.nextPc, k.next, `${record.asm}: record.nextPc`);
    assert.equal(cpu.pc, k.next, `${record.asm}: PC written`);
    assert.equal(record.error, null);
  }
});

test('PCSrc mux and branch adder: signed offsets, edges, and an unused out-of-range target', () => {
  // largest forward offset: BEQ R0, R0, +31 at PC 0 -> 1 + 31 = 32
  let { record, cpu } = runOne(encodeI(op('BEQ'), 0, 0, 31), { pc: 0 });
  assert.deepEqual(only(record, UNITS.NEXTPC), { taken: true, to: 32 });
  // largest backward offset: BEQ R0, R0, -32 at PC 40 -> 41 - 32 = 9
  ({ record, cpu } = runOne(encodeI(op('BEQ'), 0, 0, -32), { pc: 40 }));
  assert.deepEqual(only(record, UNITS.NEXTPC), { taken: true, to: 9 });
  assert.equal(record.steps.at(-1).caption, 'Branch taken: PC = 40 + 1 + (-32) = 9');
  // the branch adder always runs, but an out-of-range target that is NOT taken is harmless:
  // BNE R0, R0, -32 at PC 0 has BranchTarget -31, Zero = true, so Taken = false and PC = 1
  ({ record, cpu } = runOne(encodeI(op('BNE'), 0, 0, -32), { pc: 0 }));
  assert.deepEqual(only(record, UNITS.NEXTPC), { taken: false, to: 1 });
  assert.equal(record.steps.at(-1).caption, 'Branch not taken: PC = 0 + 1 = 1');
  assert.equal(record.error, null);
  assert.equal(cpu.pc, 1);
  // a taken target of 255 is valid; 256 and -21 stop with rule E4, and the PC stays put
  ({ record, cpu } = runOne(encodeI(op('BEQ'), 0, 0, 4), { pc: 250 }));
  assert.equal(record.nextPc, 255);
  assert.equal(record.error, null);
  for (const [pc, imm, bad] of [[254, 1, 256], [10, -32, -21]]) {
    ({ record, cpu } = runOne(encodeI(op('BEQ'), 0, 0, imm), { pc }));
    assert.deepEqual(only(record, UNITS.NEXTPC), { taken: true, to: bad }, `target ${bad}: NEXTPC step`);
    assert.equal(record.error, `Next PC ${bad} is outside instruction memory`);
    assert.equal(record.nextPc, null, `target ${bad}: record.nextPc stays null`);
    assert.equal(cpu.pc, pc, `target ${bad}: PC stays at the branch`);
    assert.equal(cpu.halted, true);
  }
});

test('PCSrc mux, not a branch: NextPC = PCPlus1, range-checked after the write (rule E4)', () => {
  let { record, cpu } = runOne(encodeR(op('ADD'), 1, 2, 3), { pc: 7, regs: { 2: 5, 3: 7 } });
  assert.deepEqual(only(record, UNITS.NEXTPC), { to: 8 });
  assert.equal(record.steps.at(-1).caption, 'PC = 7 + 1 = 8');
  assert.equal(cpu.pc, 8);
  // ADDI R1, R0, 5 at PC 255: R1 is written, then PC + 1 = 256 stops the CPU
  ({ record, cpu } = runOne(encodeI(op('ADDI'), 1, 0, 5), { pc: 255 }));
  assert.deepEqual(only(record, UNITS.NEXTPC), { to: 256 });
  assert.equal(record.error, 'Next PC 256 is outside instruction memory');
  assert.equal(cpu.regs.read(1), 5, 'the instruction\'s own write is kept');
  assert.equal(cpu.pc, 255);
  assert.equal(record.nextPc, null);
});

test('Jump mux: NextPC = Addr12, not range-checked (rules E5 and E6, known issue B7)', () => {
  for (const [pc, target] of [[1, 5], [0, 255], [3, 0]]) {
    const { record, cpu } = runOne(encodeJ(op('J'), target), { pc });
    assert.deepEqual(unitsOf(record), FOUR_STEPS, `J ${target}: four steps`);
    assert.deepEqual(only(record, UNITS.NEXTPC), { from: pc, to: target });
    assert.equal(record.steps.at(-1).caption, `Jump: PC = ${target}`);
    assert.equal(record.nextPc, target);
    assert.equal(cpu.pc, target);
    assert.equal(record.error, null);
  }
  // J 256 and J 4095 are accepted; the fetch at the new PC then fails (E6)
  for (const target of [256, 4095]) {
    const { record, cpu } = runOne(encodeJ(op('J'), target), { pc: 2 });
    assert.equal(record.error, null, `J ${target} itself does not stop`);
    assert.equal(record.nextPc, target);
    assert.equal(cpu.pc, target);
    assert.equal(cpu.halted, false);
    const next = cpu.step();
    assert.equal(next.error, `Instruction memory address ${target} is out of range (0..255)`);
    assert.equal(cpu.pc, target, 'the PC stays at the bad address');
  }
});

test('Halt: the PC is not written, so NextPC = PC, and the CPU stays stopped', () => {
  for (const [pc, word] of [[6, HALT_WORD], [255, HALT_WORD], [9, encodeJ(op('HALT'), 0x123)]]) {
    const { record, cpu } = runOne(word, { pc, regs: { 1: 11 }, mem: { 3: 33 } });
    assert.equal(record.name, 'HALT');
    assert.deepEqual(unitsOf(record), FOUR_STEPS, `HALT at ${pc}: four steps`);
    assert.deepEqual(only(record, UNITS.NEXTPC), { pc });
    assert.equal(record.steps.at(-1).caption, 'HALT: the CPU stops');
    assert.equal(record.nextPc, pc, 'NextPC = PC');
    assert.equal(record.halted, true);
    assert.equal(record.error, null, `HALT at ${pc}: no range error`);
    assert.equal(cpu.pc, pc, 'PC keeps its value');
    assert.equal(cpu.step(), null, 'a stopped CPU stays stopped');
    assert.equal(cpu.cycle, 1);
    assert.deepEqual([cpu.regs.read(1), cpu.dmem.read(3)], [11, 33], 'nothing else changes');
  }
});

test('J and HALT: register read, ALU, memory and write-back stay switched off (the gates)', () => {
  // Register fields hold non-zero values, so an ungated register read or ALU would show up.
  const words = { J: encodeJ(op('J'), 0x1ff), HALT: encodeJ(op('HALT'), 0x1ff) };
  for (const [name, word] of Object.entries(words)) {
    const { record, cpu } = runOne(word, { pc: 4, regs: { 1: 1, 2: 2, 3: 3, 7: 7 } });
    assert.equal(record.name, name);
    assert.equal(record.control.aluOp, null, `${name}: ALUOp is null`);
    assert.equal(record.control.reg1Sel, null, `${name}: Reg1Sel is null`);
    assert.deepEqual(unitsOf(record), FOUR_STEPS, `${name}: exactly PC, IMEM, CONTROL, NEXTPC`);
    assert.equal(record.error, null, `${name}: no error`);
    assert.deepEqual(record.changes, { reg: null, mem: null }, `${name}: nothing written`);
    assert.deepEqual(cpu.regs.snapshot(), [0, 1, 2, 3, 0, 0, 0, 7], `${name}: registers unchanged`);
  }
});

// ---------------- stage 6: register read ports ----------------
// Read port 1's register number comes from the Reg1Sel mux ('F8_6' or 'F11_9'), port 2's from
// the Reg2Sel mux ('F5_3', 'F8_6' or 'F11_9'); port 2 reads only when Reg2Sel is set. SW's store
// data is ReadData2 (port 2 reads rA, Reg2Sel = F11_9). WriteReg is F11_9 (DATAPATH.md section 9).
// Every register Rk holds 100 + k, and the three fields always name three different registers,
// so a port reading the wrong field shows a different register number and value.

// Encodes `name` with F11_9 = a, F8_6 = b, F5_3 = c. For I-type the immediate's bits 5-3 are c,
// and its bits 2-0 are 1, so the immediate is 25 for c = 3 and -7 for c = 7.
function wordWithFields(name, a, b, c) {
  const { opcode, format } = INSTRUCTIONS[name];
  if (format === 'R') return encodeR(opcode, a, b, c);
  if (format === 'I') return encodeI(opcode, a, b, (c << 3) | 1);
  return encodeJ(opcode, (a << 9) | (b << 6) | (c << 3));
}
const REGS_100 = { 1: 101, 2: 102, 3: 103, 4: 104, 5: 105, 6: 106, 7: 107 };
const ALL_NAMES = ['ADD', 'SUB', 'AND', 'OR', 'XOR', 'SLT', 'SLL', 'SRL', 'ADDI', 'LW', 'SW', 'BEQ', 'BNE', 'J', 'HALT'];
// Which field each port reads, from DATAPATH.md section 9: [port 1, port 2] ('-' = port not used).
const PORT_FIELDS = {
  ADD: ['F8_6', 'F5_3'], SUB: ['F8_6', 'F5_3'], AND: ['F8_6', 'F5_3'], OR: ['F8_6', 'F5_3'],
  XOR: ['F8_6', 'F5_3'], SLT: ['F8_6', 'F5_3'], SLL: ['F8_6', 'F5_3'], SRL: ['F8_6', 'F5_3'],
  ADDI: ['F8_6', '-'], LW: ['F8_6', '-'], SW: ['F8_6', 'F11_9'],
  BEQ: ['F11_9', 'F8_6'], BNE: ['F11_9', 'F8_6'], J: ['-', '-'], HALT: ['-', '-'],
};

test('Reg1Sel and Reg2Sel muxes: every instruction reads the registers DATAPATH.md section 9 names', () => {
  for (const [a, b, c] of [[1, 2, 3], [6, 4, 7]]) {
    const field = { F11_9: a, F8_6: b, F5_3: c };
    for (const name of ALL_NAMES) {
      const { record } = runOne(wordWithFields(name, a, b, c), { pc: 100, regs: REGS_100 });
      const tag = `${record.asm} (fields ${a}, ${b}, ${c})`;
      assert.equal(record.name, name);
      assert.equal(record.error, null, `${tag}: no error`);
      const [sel1, sel2] = PORT_FIELDS[name];
      assert.equal(record.control.reg1Sel, sel1 === '-' ? null : sel1, `${tag}: Reg1Sel`);
      assert.equal(record.control.reg2Sel, sel2 === '-' ? null : sel2, `${tag}: Reg2Sel`);
      const steps = stepsOf(record, UNITS.REGFILE);
      if (sel1 === '-') {
        assert.equal(steps.length, 0, `${tag}: no register read`);
        continue;
      }
      const r1 = field[sel1];
      const expected = { [`R${r1}`]: 100 + r1 };
      const words = [`R${r1} = ${100 + r1}`];
      if (sel2 !== '-') {
        const r2 = field[sel2];
        expected[`R${r2}`] = 100 + r2;
        words.push(`R${r2} = ${100 + r2}${name === 'SW' ? ' (value to store)' : ''}`);
      }
      assert.equal(steps.length, 1, `${tag}: one REGFILE step`);
      assert.deepEqual(steps[0].values, expected, `${tag}: registers read`);
      assert.deepEqual(Object.keys(steps[0].values), Object.keys(expected), `${tag}: port 1 listed first`);
      assert.equal(steps[0].caption, `Read ${words.join(', ')}`, `${tag}: caption`);
      const alu = only(record, UNITS.ALU);
      assert.equal(alu.a, 100 + r1, `${tag}: ALU input A = ReadData1`);
      if (record.control.aluSrc === 'reg') assert.equal(alu.b, 100 + field[sel2], `${tag}: ALU input B = ReadData2`);
    }
  }
});

test('read ports: R0 reads 0 on either port, and both ports may read the same register', () => {
  let { record } = runOne(encodeR(op('ADD'), 1, 0, 0), { regs: REGS_100 });
  assert.deepEqual(only(record, UNITS.REGFILE), { R0: 0 });
  assert.equal(record.steps.find((s) => s.unit === UNITS.REGFILE).caption, 'Read R0 = 0, R0 = 0');
  ({ record } = runOne(encodeR(op('SUB'), 1, 2, 2), { regs: REGS_100 }));
  assert.deepEqual(only(record, UNITS.REGFILE), { R2: 102 });
  assert.deepEqual(only(record, UNITS.ALU), { op: 'SUB', a: 102, b: 102, result: 0, zero: true });
  ({ record } = runOne(encodeI(op('BEQ'), 5, 0, 3), { pc: 10, regs: { 5: 0 } }));
  assert.deepEqual(only(record, UNITS.REGFILE), { R5: 0, R0: 0 });
  assert.deepEqual(only(record, UNITS.NEXTPC), { taken: true, to: 14 });
});

test('SW: the store data comes through read port 2 (Reg2Sel = F11_9)', () => {
  // SW R1, 0(R2) with R1 = 5 and R2 = 9: port 1 reads the base R2, port 2 the value R1.
  // DMem[9] must become 5; storing port 1's value would write 9.
  let { record, cpu } = runOne(encodeI(op('SW'), 1, 2, 0), { regs: { 1: 5, 2: 9 } });
  assert.deepEqual(only(record, UNITS.REGFILE), { R2: 9, R1: 5 });
  assert.deepEqual(only(record, UNITS.DMEM), { address: 9, value: 5 });
  assert.equal(cpu.dmem.read(9), 5);
  // SW R5, 2(R6) with R5 = 0xBEEF: the raw 16-bit value is stored; the caption shows it signed
  ({ record, cpu } = runOne(encodeI(op('SW'), 5, 6, 2), { regs: { 5: 0xbeef, 6: 10 }, mem: { 12: 7 } }));
  assert.equal(record.steps.find((s) => s.unit === UNITS.REGFILE).caption, 'Read R6 = 10, R5 = -16657 (value to store)');
  assert.deepEqual(only(record, UNITS.DMEM), { address: 12, value: 0xbeef });
  assert.deepEqual(record.changes.mem, { address: 12, old: 7, new: 0xbeef });
  assert.equal(record.steps.find((s) => s.unit === UNITS.DMEM).caption, 'Store -16657 into DMEM[12]');
  // SW R3, 1(R3): both ports read R3 = 20; DMem[21] = 20
  ({ record, cpu } = runOne(encodeI(op('SW'), 3, 3, 1), { regs: { 3: 20 } }));
  assert.deepEqual(only(record, UNITS.REGFILE), { R3: 20 });
  assert.equal(record.steps.find((s) => s.unit === UNITS.REGFILE).caption, 'Read R3 = 20, R3 = 20 (value to store)');
  assert.equal(cpu.dmem.read(21), 20);
  // SW R0, 0(R4): port 2 reads R0 = 0, so DMem[7] goes from 99 to 0
  ({ record, cpu } = runOne(encodeI(op('SW'), 0, 4, 0), { regs: { 4: 7 }, mem: { 7: 99 } }));
  assert.deepEqual(record.changes.mem, { address: 7, old: 99, new: 0 });
  assert.equal(stepsOf(record, UNITS.WB).length, 0, 'SW writes no register');
});

test('WriteReg = F11_9 for R-type, ADDI and LW (RegDst has no effect)', () => {
  // F8_6 and F5_3 name other registers, so writing to either of them would show.
  const cases = [
    { word: encodeR(op('ADD'), 4, 2, 3), regs: { 2: 5, 3: 7 }, dest: 4, value: 12 },
    { word: encodeI(op('ADDI'), 6, 2, 1), regs: { 2: 5 }, dest: 6, value: 6 },
    { word: encodeI(op('LW'), 7, 2, 0), regs: { 2: 5 }, mem: { 5: 42 }, dest: 7, value: 42 },
  ];
  for (const k of cases) {
    const { record, cpu } = runOne(k.word, { regs: k.regs, mem: k.mem });
    assert.deepEqual(only(record, UNITS.WB), { reg: k.dest, value: k.value }, `${record.asm}: WB step`);
    assert.deepEqual(record.changes.reg, { index: k.dest, old: 0, new: k.value }, `${record.asm}: changes.reg`);
    assert.equal(cpu.regs.read(k.dest), k.value, `${record.asm}: R${k.dest} written`);
    const others = cpu.regs.snapshot().filter((v, i) => i !== k.dest && !(i in k.regs));
    assert.ok(others.every((v) => v === 0), `${record.asm}: no other register written`);
  }
});
