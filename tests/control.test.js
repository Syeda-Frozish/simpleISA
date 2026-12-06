// Control unit tests (O2 V1 stage 3). Run with:  npm test
//
// control() gained three fields in stage 3: branchNE, reg1Sel and reg2Sel
// (docs/DATAPATH.md section 5, decision D2). These tests check that:
//   1. the ten original fields are exactly what fb6c51e produced (a snapshot of that code),
//      because the pipelined CPU reads them;
//   2. the three new fields have the values in DATAPATH.md section 5;
//   3. control() returns exactly the 13 documented fields;
//   4. the reserved opcode still stops with the same error;
//   5. the single-cycle trace keeps the original ten signals in its CONTROL step, while
//      record.control holds all 13 (so the trace, and the golden master, do not change).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { control, CPUError } from '../src/components.js';
import { SingleCycleCPU, UNITS } from '../src/singleCycle.js';
import { INSTRUCTIONS, encodeR, encodeI, encodeJ } from '../src/isa.js';

const NAMES = ['ADD', 'SUB', 'AND', 'OR', 'XOR', 'SLT', 'SLL', 'SRL', 'ADDI', 'LW', 'SW', 'BEQ', 'BNE', 'J', 'HALT'];

// The ten original fields, in their original order.
const ORIGINAL_FIELDS = ['regWrite', 'regDst', 'aluSrc', 'aluOp', 'memRead', 'memWrite', 'memToReg', 'branch', 'jump', 'halt'];

// All 13 fields, in the order of DATAPATH.md section 5 ("Exact values the control unit outputs").
const ALL_FIELDS = ['regWrite', 'regDst', 'aluSrc', 'aluOp', 'memRead', 'memWrite', 'memToReg', 'branch', 'branchNE', 'jump', 'halt', 'reg1Sel', 'reg2Sel'];

// Snapshot of control() at fb6c51e, before stage 3 (values in ORIGINAL_FIELDS order).
// Taken by running the fb6c51e code; never edit it to make a test pass.
const SNAPSHOT_FB6C51E = {
  ADD:  [true, 'rd', 'reg', 'ADD', false, false, false, null, false, false],
  SUB:  [true, 'rd', 'reg', 'SUB', false, false, false, null, false, false],
  AND:  [true, 'rd', 'reg', 'AND', false, false, false, null, false, false],
  OR:   [true, 'rd', 'reg', 'OR', false, false, false, null, false, false],
  XOR:  [true, 'rd', 'reg', 'XOR', false, false, false, null, false, false],
  SLT:  [true, 'rd', 'reg', 'SLT', false, false, false, null, false, false],
  SLL:  [true, 'rd', 'reg', 'SLL', false, false, false, null, false, false],
  SRL:  [true, 'rd', 'reg', 'SRL', false, false, false, null, false, false],
  ADDI: [true, 'rA', 'imm', 'ADD', false, false, false, null, false, false],
  LW:   [true, 'rA', 'imm', 'ADD', true, false, true, null, false, false],
  SW:   [false, null, 'imm', 'ADD', false, true, false, null, false, false],
  BEQ:  [false, null, 'reg', 'SUB', false, false, false, 'EQ', false, false],
  BNE:  [false, null, 'reg', 'SUB', false, false, false, 'NE', false, false],
  J:    [false, null, 'reg', null, false, false, false, null, true, false],
  HALT: [false, null, 'reg', null, false, false, false, null, false, true],
};

// The three new fields, from DATAPATH.md section 5: [branchNE, reg1Sel, reg2Sel].
const NEW_FIELDS_SPEC = {
  ADD:  [false, 'F8_6', 'F5_3'],
  SUB:  [false, 'F8_6', 'F5_3'],
  AND:  [false, 'F8_6', 'F5_3'],
  OR:   [false, 'F8_6', 'F5_3'],
  XOR:  [false, 'F8_6', 'F5_3'],
  SLT:  [false, 'F8_6', 'F5_3'],
  SLL:  [false, 'F8_6', 'F5_3'],
  SRL:  [false, 'F8_6', 'F5_3'],
  ADDI: [false, 'F8_6', null],
  LW:   [false, 'F8_6', null],
  SW:   [false, 'F8_6', 'F11_9'],
  BEQ:  [false, 'F11_9', 'F8_6'],
  BNE:  [true, 'F11_9', 'F8_6'],
  J:    [false, null, null],
  HALT: [false, null, null],
};

test('control(): the ten original fields are unchanged from fb6c51e, for all 15 instructions', () => {
  for (const name of NAMES) {
    const c = control(name);
    assert.deepEqual(ORIGINAL_FIELDS.map((f) => c[f]), SNAPSHOT_FB6C51E[name], name);
  }
});

test('control(): branchNE, reg1Sel and reg2Sel match DATAPATH.md section 5, for all 15 instructions', () => {
  for (const name of NAMES) {
    const c = control(name);
    assert.deepEqual([c.branchNE, c.reg1Sel, c.reg2Sel], NEW_FIELDS_SPEC[name], name);
  }
});

test('control(): returns exactly the 13 documented fields, in the documented order', () => {
  for (const name of NAMES) assert.deepEqual(Object.keys(control(name)), ALL_FIELDS, name);
});

test('control(): the reserved opcode still stops with the same error', () => {
  assert.throws(() => control('RESERVED'), (e) => e instanceof CPUError && e.message === 'Reserved/unknown opcode (RESERVED)');
});

// One instruction word for each name, run as the first instruction of a tiny program.
function wordFor(name) {
  const { opcode, format } = INSTRUCTIONS[name];
  if (format === 'R') return encodeR(opcode, 1, 2, 3);
  if (name === 'J') return encodeJ(opcode, 1);
  if (name === 'HALT') return encodeJ(opcode, 0);
  return encodeI(opcode, 1, 2, 3);
}

test('single-cycle trace: record.control has all 13 signals; the CONTROL step still shows the original ten', () => {
  for (const name of NAMES) {
    const cpu = new SingleCycleCPU({ code: [wordFor(name), encodeJ(INSTRUCTIONS.HALT.opcode, 0)], data: [] });
    const record = cpu.step();
    assert.equal(record.name, name);
    assert.deepEqual(record.control, control(name), `${name}: record.control`);
    assert.deepEqual(Object.keys(record.control), ALL_FIELDS, `${name}: record.control fields`);
    const steps = record.steps.filter((s) => s.unit === UNITS.CONTROL);
    assert.equal(steps.length, 1, `${name}: one CONTROL step`);
    const values = steps[0].values;
    assert.deepEqual(Object.keys(values), ['opcode', 'signals'], `${name}: CONTROL step value names`);
    assert.equal(values.opcode, INSTRUCTIONS[name].opcode, `${name}: opcode`);
    assert.deepEqual(Object.keys(values.signals), ORIGINAL_FIELDS, `${name}: CONTROL step shows the ten original signals, in order`);
    assert.deepEqual(ORIGINAL_FIELDS.map((f) => values.signals[f]), SNAPSHOT_FB6C51E[name], `${name}: CONTROL step values`);
  }
});
