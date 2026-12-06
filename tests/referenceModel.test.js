// Reference-model tests: the CPU must agree with an independent model of SimpleISA.
//
// The model (tests/support/referenceModel.js) is written from docs/ISA_SPEC.md, and from
// docs/COMPATIBILITY_RULES.md for errors and stops. It imports nothing, so it cannot share a
// bug with the CPU. This file is the only place that sees both: it builds a starting state as
// plain numbers and gives the same numbers to each.
//
// For rules E1–E8, agreement shows the CPU is still COMPATIBLE with today's behaviour;
// it does not prove that behaviour is the right design (see docs/COMPATIBILITY_RULES.md).
//
// Run with:  npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SingleCycleCPU } from '../src/singleCycle.js';
import { makeState, stepModel, runModel } from './support/referenceModel.js';
import {
  createRng,
  randomInstructionCase,
  CASE_CATEGORIES,
  SINGLE_STEP_SEED,
} from './support/randomPrograms.js';

const SINGLE_STEP_CASES = 30000;
const MIN_CASES_PER_CATEGORY = 500;

// ---------------- helpers ----------------

// Sort the CPU's way of stopping into the rule numbers the model uses.
// Wording is not compared: the model has no messages, only a rule and a number.
function cpuOutcome(cpu) {
  const { halted, error } = cpu.state();
  if (!halted) return { rule: null, value: null };
  if (error === null) return { rule: 'E1', value: null };
  let m;
  if (/^Reserved\/unknown opcode/.test(error)) return { rule: 'E2', value: null };
  if ((m = error.match(/^Data memory address (-?\d+) is out of range/))) return { rule: 'E3', value: Number(m[1]) };
  if ((m = error.match(/^Next PC (-?\d+) is outside instruction memory/))) return { rule: 'E4', value: Number(m[1]) };
  if ((m = error.match(/^Instruction memory address (-?\d+) is out of range/))) return { rule: 'E6', value: Number(m[1]) };
  return { rule: `unknown CPU message: ${error}`, value: null };
}

// Load the same starting state into the CPU, using only what it already exposes publicly.
function loadCpu({ pc = 0, regs = [], imem = [], dmem = [] }) {
  const cpu = new SingleCycleCPU({ code: imem, data: dmem });
  for (let i = 1; i < 8; i++) cpu.regs.write(i, regs[i] ?? 0);
  cpu.pc = pc;
  return cpu;
}

// The architectural state of both, in the same shape.
const cpuView = (cpu) => {
  const s = cpu.state();
  return { pc: s.pc, regs: s.regs, dmem: s.dmem, stopped: s.halted, cycle: s.cycle, ...cpuOutcome(cpu) };
};
const modelView = (state, outcome) => ({
  pc: state.pc,
  regs: state.regs,
  dmem: state.dmem,
  stopped: state.stopped,
  cycle: state.cycle,
  rule: outcome ? outcome.rule : null,
  value: outcome ? outcome.value : null,
});

// Name the first difference between the two views, in words.
function difference(cpu, model) {
  for (const key of ['rule', 'value', 'pc', 'stopped', 'cycle']) {
    if (cpu[key] !== model[key]) return `${key}: CPU ${cpu[key]}, model ${model[key]}`;
  }
  for (let i = 0; i < 8; i++) if (cpu.regs[i] !== model.regs[i]) return `R${i}: CPU ${cpu.regs[i]}, model ${model.regs[i]}`;
  for (let i = 0; i < 256; i++) if (cpu.dmem[i] !== model.dmem[i]) return `DMem[${i}]: CPU ${cpu.dmem[i]}, model ${model.dmem[i]}`;
  return null;
}

const hex = (w) => '0x' + (w & 0xffff).toString(16).toUpperCase().padStart(4, '0');

// ---------------- the model stays independent ----------------

test('reference model: imports nothing at all', () => {
  for (const file of ['./support/referenceModel.js', './support/randomPrograms.js']) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /^\s*import\b/m, `${file} must not import anything`);
    assert.doesNotMatch(source, /\bimport\s*\(/, `${file} must not import anything dynamically`);
    assert.doesNotMatch(source, /\brequire\s*\(/, `${file} must not require anything`);
  }
});

// ---------------- Check 1: single instructions ----------------

test(`reference model: ${SINGLE_STEP_CASES} random single instructions agree with the CPU`, (t) => {
  const rng = createRng(SINGLE_STEP_SEED);
  const executed = Object.fromEntries(CASE_CATEGORIES.map((c) => [c, 0]));
  const outcomes = { normal: 0, E1: 0, E2: 0, E3: 0, E4: 0, E6: 0 };
  const alsoApplied = { E5: 0, E8: 0 };
  const failures = [];

  for (let n = 0; n < SINGLE_STEP_CASES; n++) {
    const c = randomInstructionCase(rng);

    const cpu = loadCpu(c);
    cpu.step();
    const state = makeState(c);
    const outcome = stepModel(state);

    const a = cpuView(cpu);
    const b = modelView(state, outcome);
    const diff = difference(a, b);
    if (diff && failures.length < 5) {
      failures.push(
        `case ${n} (seed ${SINGLE_STEP_SEED}): ${c.category} ${hex(c.word)} at PC ${c.pc}, ` +
          `regs [${c.regs.join(', ')}] -> ${diff}`,
      );
    }

    if (c.pc < 256) executed[c.category]++;
    outcomes[outcome.rule ?? 'normal']++;
    for (const r of outcome.also) alsoApplied[r]++;
  }

  t.diagnostic(`cases per instruction kind (instruction actually fetched): ${JSON.stringify(executed)}`);
  t.diagnostic(`cases per outcome: ${JSON.stringify(outcomes)}`);
  t.diagnostic(`also applied without stopping: ${JSON.stringify(alsoApplied)}`);

  assert.deepEqual(failures, [], `CPU and model disagree:\n${failures.join('\n')}`);
  for (const [category, count] of Object.entries(executed)) {
    assert.ok(count >= MIN_CASES_PER_CATEGORY, `${category}: only ${count} cases (need ${MIN_CASES_PER_CATEGORY})`);
  }
  for (const [rule, count] of Object.entries({ ...outcomes, ...alsoApplied })) {
    assert.ok(count > 0, `no case reached outcome ${rule}`);
  }
});

// ---------------- named cases: E3 against E4 ----------------
// These five cases are the ones in the O2 V1 plan (section 6). The CPU results were
// measured on the unchanged CPU; the model must reproduce them exactly.

const at = (start, words) => {
  const imem = [];
  words.forEach((w, i) => (imem[start + i] = w));
  return imem;
};

const NAMED_CASES = [
  {
    name: 'E3-a: earlier ADDI kept; LW from address 300 writes nothing',
    start: { pc: 0, imem: at(0, [0x8205, 0x9680]), regs: [0, 0, 300] }, // ADDI R1,R0,5 ; LW R3,0(R2)
    expect: { rule: 'E3', value: 300, pc: 1, cycle: 2, regs: { 1: 5, 3: 0 }, mem: {} },
  },
  {
    name: 'E3-b: earlier SW kept; SW to address 300 stores nothing',
    start: { pc: 0, imem: at(0, [0xa203, 0xa280]), regs: [0, 9, 300] }, // SW R1,3(R0) ; SW R1,0(R2)
    expect: { rule: 'E3', value: 300, pc: 1, cycle: 2, regs: {}, mem: { 3: 9 } },
  },
  {
    name: "E4-a: ADDI at 255 keeps its own write, then stops (next PC 256)",
    start: { pc: 255, imem: at(255, [0x8205]), regs: [] }, // ADDI R1,R0,5
    expect: { rule: 'E4', value: 256, pc: 255, cycle: 1, regs: { 1: 5 }, mem: {} },
  },
  {
    name: 'E4-b: SW at 255 keeps its own store, then stops (next PC 256)',
    start: { pc: 255, imem: at(255, [0xa203]), regs: [0, 9] }, // SW R1,3(R0)
    expect: { rule: 'E4', value: 256, pc: 255, cycle: 1, regs: {}, mem: { 3: 9 } },
  },
  {
    name: 'E4-c: earlier ADDI kept; BEQ taken to -1 stops',
    start: { pc: 0, imem: at(0, [0x8205, 0xb03d]), regs: [] }, // ADDI R1,R0,5 ; BEQ R0,R0,-3
    expect: { rule: 'E4', value: -1, pc: 1, cycle: 2, regs: { 1: 5 }, mem: {} },
  },
];

for (const { name, start, expect } of NAMED_CASES) {
  test(`reference model, named case ${name}`, () => {
    const cpu = loadCpu(start);
    const before = cpu.state();
    cpu.run(20);
    const state = makeState(start);
    const { last } = runModel(state, 20);

    const a = cpuView(cpu);
    const b = modelView(state, last);

    // 1. The CPU gives exactly the results measured on the unchanged CPU.
    assert.equal(a.rule, expect.rule);
    assert.equal(a.value, expect.value);
    assert.equal(a.pc, expect.pc);
    assert.equal(a.cycle, expect.cycle);
    const regChanges = {};
    a.regs.forEach((v, i) => v !== before.regs[i] && (regChanges[i] = v));
    const memChanges = {};
    a.dmem.forEach((v, i) => v !== before.dmem[i] && (memChanges[i] = v));
    const expectedRegChanges = Object.fromEntries(Object.entries(expect.regs).filter(([i, v]) => before.regs[i] !== v));
    assert.deepEqual(regChanges, expectedRegChanges, 'register changes');
    assert.deepEqual(memChanges, expect.mem, 'memory changes');

    // 2. The model agrees with the CPU on everything.
    assert.equal(difference(a, b), null);
  });
}

// ---------------- named boundary cases (stage 1, revision 2) ----------------
// Address 255 is the last valid word of each memory; 256 is the first invalid one.
// Memory contents are deliberately defined, not random:
//   * every data word holds 0x5A00 + its address (DMem[255] = 0x5AFF), so a load from or a
//     store to the wrong address shows up;
//   * instruction words not listed in a case are 0 (NOP);
//   * R1 = 0x2468 (the value SW stores), R2 = 250 (the base), R3 = 0x1111 (LW's old value).
// Both the CPU and the model run one instruction at a time. After EVERY step the test checks the
// CPU against the expected values, and the model against the CPU. After the stop, one more step
// must change nothing (rule E7).

const BOUNDARY_DMEM = Array.from({ length: 256 }, (_, i) => 0x5a00 | i);
const BOUNDARY_REGS = [0, 0x2468, 250, 0x1111, 0, 0, 0, 0];
const TRAP = 0x8a09; // ADDI R5, R0, 9 at address 1: runs only if a J wrongly falls through to PC + 1

const BOUNDARY_CASES = [
  {
    name: 'LW at address 255 is valid: R3 = DMem[250 + 5]',
    imem: { 0: 0x9685, 1: 0xe000 }, // LW R3, 5(R2) ; HALT
    steps: [
      { asm: 'LW R3, 5(R2)', pc: 1, rule: null, regs: { 3: 0x5aff }, mem: {} },
      { asm: 'HALT', pc: 1, rule: 'E1', regs: { 3: 0x5aff }, mem: {} },
    ],
  },
  {
    name: 'LW at address 256 is invalid (E3): R3 keeps its old value',
    imem: { 0: 0x9686, 1: 0xe000 }, // LW R3, 6(R2) ; HALT (never reached)
    steps: [
      { asm: 'LW R3, 6(R2)', pc: 0, rule: 'E3', value: 256, regs: {}, mem: {},
        error: 'Data memory address 256 is out of range (0..255)' },
    ],
  },
  {
    name: 'SW at address 255 is valid: DMem[250 + 5] = R1',
    imem: { 0: 0xa285, 1: 0xe000 }, // SW R1, 5(R2) ; HALT
    steps: [
      { asm: 'SW R1, 5(R2)', pc: 1, rule: null, regs: {}, mem: { 255: 0x2468 } },
      { asm: 'HALT', pc: 1, rule: 'E1', regs: {}, mem: { 255: 0x2468 } },
    ],
  },
  {
    name: 'SW at address 256 is invalid (E3): no memory word changes',
    imem: { 0: 0xa286, 1: 0xe000 }, // SW R1, 6(R2) ; HALT (never reached)
    steps: [
      { asm: 'SW R1, 6(R2)', pc: 0, rule: 'E3', value: 256, regs: {}, mem: {},
        error: 'Data memory address 256 is out of range (0..255)' },
    ],
  },
  {
    name: 'J to 255 reaches and executes the instruction placed there',
    imem: { 0: 0xd0ff, 1: TRAP, 255: 0x8807 }, // J 255 ; (trap) ; ... 255: ADDI R4, R0, 7
    steps: [
      { asm: 'J 255', pc: 255, rule: null, regs: {}, mem: {} },
      // ADDI at 255 runs (R4 = 7); moving on to 256 then stops by E4, keeping its write.
      { asm: 'ADDI R4, R0, 7', pc: 255, rule: 'E4', value: 256, regs: { 4: 7 }, mem: {},
        error: 'Next PC 256 is outside instruction memory' },
    ],
  },
  {
    name: 'J to 256 is accepted (E5), then the next fetch fails (E6)',
    imem: { 0: 0xd100, 1: TRAP }, // J 256 ; (trap)
    steps: [
      { asm: 'J 256', pc: 256, rule: null, also: ['E5'], regs: {}, mem: {} },
      { asm: null, pc: 256, rule: 'E6', value: 256, regs: {}, mem: {},
        error: 'Instruction memory address 256 is out of range (0..255)' },
    ],
  },
];

for (const { name, imem: listed, steps } of BOUNDARY_CASES) {
  test(`reference model, boundary case: ${name}`, () => {
    const imem = Array(256).fill(0);
    for (const [address, word] of Object.entries(listed)) imem[address] = word;
    const start = { pc: 0, regs: BOUNDARY_REGS, imem, dmem: BOUNDARY_DMEM };

    const cpu = loadCpu(start);
    const state = makeState(start);

    steps.forEach((expect, i) => {
      const label = `step ${i + 1}`;
      const record = cpu.step();
      const outcome = stepModel(state);
      const a = cpuView(cpu);
      const b = modelView(state, outcome);

      // The CPU, against the values worked out by hand.
      assert.equal(record.asm, expect.asm, `${label}: instruction executed`);
      assert.equal(a.pc, expect.pc, `${label}: PC`);
      assert.equal(a.cycle, i + 1, `${label}: cycle count`);
      assert.equal(a.rule, expect.rule, `${label}: stop rule`);
      assert.equal(a.value, expect.value ?? null, `${label}: address or next PC in the stop`);
      assert.equal(a.stopped, expect.rule !== null, `${label}: stopped`);
      assert.equal(cpu.state().error, expect.error ?? null, `${label}: CPU error message`);
      const expectedRegs = BOUNDARY_REGS.map((v, r) => expect.regs[r] ?? v);
      assert.deepEqual(a.regs, expectedRegs, `${label}: registers`);
      const expectedMem = BOUNDARY_DMEM.map((v, m) => expect.mem[m] ?? v);
      assert.deepEqual(a.dmem, expectedMem, `${label}: data memory`);

      // The model, against the CPU (and its record of rules applied without stopping).
      assert.equal(difference(a, b), null, `${label}: model and CPU differ`);
      assert.deepEqual(outcome.also, expect.also ?? [], `${label}: rules applied without stopping`);
    });

    // After the stop, nothing more happens on either side (rule E7).
    const before = cpuView(cpu);
    assert.equal(cpu.step(), null, 'CPU must stay stopped');
    assert.equal(stepModel(state), null, 'model must stay stopped');
    assert.deepEqual(cpuView(cpu), before, 'CPU state must not change after the stop');
    assert.equal(difference(cpuView(cpu), modelView(state, { rule: before.rule, value: before.value })), null);
  });
}

// ---------------- Check 2: whole programs ----------------

test('reference model: every golden-master program ends the same on the CPU and the model', (t) => {
  const { programs } = JSON.parse(readFileSync(new URL('./fixtures/golden-master.json', import.meta.url), 'utf8'));
  const words = (h) => (h === '' ? [] : h.split(' ').map((x) => parseInt(x, 16)));
  const byStop = {};
  for (const p of programs) {
    const start = { pc: 0, imem: words(p.code), dmem: words(p.data) };
    const cpu = loadCpu(start);
    const { stoppedBy } = cpu.run(p.maxCycles);
    const state = makeState(start);
    const result = runModel(state, p.maxCycles);
    assert.equal(result.stoppedBy, stoppedBy, `${p.id}: how the run stopped`);
    const diff = difference(cpuView(cpu), modelView(state, state.stopped ? result.last : null));
    if (diff) assert.fail(`${p.id}: CPU and model end differently: ${diff}`);
    byStop[stoppedBy] = (byStop[stoppedBy] ?? 0) + 1;
  }
  t.diagnostic(`whole programs compared: ${programs.length} ${JSON.stringify(byStop)}`);
});
