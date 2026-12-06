// Signal inspector tests (O2 V1 stage 9). Run with:  npm test
//
// The "Signals" box shows record.signals (docs/TRACE_FORMAT.md, docs/DATAPATH.md sections 5 and 6).
// It only reads and formats. These tests check that:
//   1. the signal list in src/datapath.js has exactly the 25 data signals and 13 control signals,
//      with DATAPATH.md's names, in the record's order, plus the 4 alias rows of DATAPATH.md section 6;
//   2. every row's value is the record's own value (aliases: the value they are the same as), on
//      hand-checked records and on random runs;
//   3. values are formatted as documented: 16-bit data as signed decimal and hex, fields and register
//      numbers unsigned, addresses as plain numbers (no hex), true/false and names as words, null as "—";
//   4. empty (null) values, including error stops where the control group itself is null;
//   5. a record without signals (none yet, older records, pipelined CPU records) gives no rows and a
//      short message, and never throws;
//   6. the HTML escapes every value, and the record is never changed;
//   7. the page shows the box in the single-cycle panel after "This cycle" and redraws it in render().

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SIGNAL_GROUPS } from '../src/datapath.js';
import { signalRows, signalTableHtml, renderSignals, formatSignal } from '../src/signalInspector.js';
import { SingleCycleCPU } from '../src/singleCycle.js';
import { PipelinedCPU } from '../src/pipeline.js';
import { assemble } from '../src/assembler.js';
import { createRng, randomInstructionCase, randomPrograms, SINGLE_STEP_SEED, PROGRAM_SEED } from './support/randomPrograms.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const DATAPATH = read('../docs/DATAPATH.md');

// Rows of the markdown table in one section of DATAPATH.md: [first cell, second cell] per row.
function tableRows(heading) {
  const start = DATAPATH.indexOf(heading);
  const section = DATAPATH.slice(start, DATAPATH.indexOf('\n## ', start + 1));
  const rows = [];
  for (const line of section.split('\n').slice(1)) {
    if (!line.startsWith('|')) { if (rows.length) break; continue; }
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    if (cells[0] === 'Signal' || /^-+$/.test(cells[0])) continue;
    rows.push([cells[0].replace(/\*\*/g, '').replace(/\s*\(new\)$/, ''), cells[1].replace(/`/g, '')]);
  }
  return rows;
}

// Run one instruction word at `pc` (every other word is HALT); pc may be outside 0-255 (fetch error).
function runOne(word, { pc = 0, regs = {}, mem = {} } = {}) {
  const code = Array(256).fill(0xe000);
  if (pc >= 0 && pc < 256) code[pc] = word;
  const data = Array(256).fill(0);
  for (const [a, v] of Object.entries(mem)) data[a] = v;
  const cpu = new SingleCycleCPU({ code, data });
  for (const [r, v] of Object.entries(regs)) cpu.regs.write(Number(r), v);
  cpu.pc = pc;
  return cpu.step();
}

const ALIASES = { 'ALU input A': 'readData1', 'Memory address': 'aluResult', 'Store data': 'readData2', 'Jump target': 'addr12' };
const rowMap = (rows) => Object.fromEntries(rows.map((r) => [r.name.replace(/ \(same as .*\)$/, ''), r]));

// Every row's value is the record's own value, read from where it is stored.
function checkValues(record, label) {
  const rows = signalRows(record);
  assert.equal(rows.length, 42, `${label}: 42 rows`);
  let i = 0;
  for (const { control, signals } of SIGNAL_GROUPS) {
    const source = control ? record.signals.control : record.signals;
    for (const s of signals) {
      const key = s.alias ?? s.key;
      if (source !== null) assert.ok(key in source, `${label}: ${key} is a key of the record`);
      const expected = source === null ? null : source[key];
      assert.equal(rows[i].value, expected, `${label}: ${rows[i].name}`);
      assert.equal(rows[i].text === '—', expected === null, `${label}: ${rows[i].name} is "—" exactly when null`);
      i++;
    }
  }
}

// ---------------- 1. the signal list ----------------

test('signal list: the 25 data and 13 control signals of DATAPATH.md, in record order, plus 4 aliases', () => {
  const data = SIGNAL_GROUPS.filter((g) => !g.control).flatMap((g) => g.signals);
  const control = SIGNAL_GROUPS.filter((g) => g.control).flatMap((g) => g.signals);
  assert.deepEqual(SIGNAL_GROUPS.map((g) => g.group), ['Fetch', 'Fields', 'Registers', 'Execute', 'Memory', 'Next PC', 'Control']);
  const record = runOne(0x0298, { regs: { 2: 5, 3: 7 } }); // ADD R1, R2, R3
  // data rows: same keys, same order as record.signals; names and keys as in DATAPATH.md section 6
  const stored = data.filter((s) => !s.alias);
  assert.deepEqual(stored.map((s) => s.key), Object.keys(record.signals).filter((k) => k !== 'control'));
  assert.deepEqual(stored.map((s) => [s.name, s.key]), tableRows('## 6. Data signals'));
  // control rows: same keys and order as record.signals.control; names and keys as in section 5
  assert.deepEqual(control.map((s) => s.key), Object.keys(record.signals.control));
  assert.deepEqual(control.map((s) => [s.name, s.key]).sort(), tableRows('## 5. Control signals').sort());
  // the four aliases of DATAPATH.md section 6, each pointing at a stored data signal
  assert.deepEqual(Object.fromEntries(data.filter((s) => s.alias).map((s) => [s.name, s.alias])), ALIASES);
  for (const s of [...data, ...control]) {
    assert.ok(s.meaning && s.meaning.length > 5, `${s.name}: has a meaning`);
    assert.ok(['data', 'bits', 'reg', 'addr', 'bool', 'name'].includes(s.kind), `${s.name}: known kind`);
  }
});

// ---------------- 2 and 3. values and formatting, hand-checked ----------------

test('rows: SW R1, 3(R2) with R1 = 7, R2 = 10, every value and its text', () => {
  const record = runOne(0xa283, { regs: { 1: 7, 2: 10 } });
  checkValues(record, 'SW');
  const r = rowMap(signalRows(record));
  const texts = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.text]));
  assert.deepEqual(texts, {
    PC: '0', Instruction: '41603 (0xA283)', PCPlus1: '1',
    Opcode: '10 (0xA)', F11_9: '1 (0x1)', F8_6: '2 (0x2)', F5_3: '0 (0x0)', Imm6: '3 (0x3)', Addr12: '643 (0x283)',
    ReadReg1: '2 (R2)', ReadReg2: '1 (R1)', ReadData1: '10 (0x000A)', ReadData2: '7 (0x0007)',
    WriteReg: '—', WriteData: '—', WriteEffective: 'false',
    'ALU input A': '10 (0x000A)', SignExtImm: '3 (0x0003)', ALUInB: '3 (0x0003)', ALUResult: '13 (0x000D)', Zero: 'false',
    'Memory address': '13 (0x000D)', 'Store data': '7 (0x0007)', MemReadData: '—',
    BranchTarget: '4', Taken: 'false', PCAfterBranch: '1', 'Jump target': '643', NextPC: '1',
    RegWrite: 'false', RegDst: '—', ALUSrc: 'imm', ALUOp: 'ADD', MemRead: 'false', MemWrite: 'true', MemToReg: 'false',
    Branch: '—', BranchNE: 'false', Jump: 'false', Halt: 'false', Reg1Sel: 'F8_6', Reg2Sel: 'F11_9',
  });
  assert.equal(r['ALU input A'].name, 'ALU input A (same as ReadData1)');
  assert.equal(r['Store data'].name, 'Store data (same as ReadData2)');
});

test('formatting: negative data in signed decimal and hex, every address as a plain number', () => {
  // ADDI R1, R0, -1: SignExtImm, ALUResult and WriteData are 0xFFFF = -1
  let r = rowMap(signalRows(runOne(0x823f)));
  assert.equal(r.SignExtImm.text, '-1 (0xFFFF)');
  assert.equal(r.ALUResult.text, '-1 (0xFFFF)');
  assert.equal(r.WriteData.text, '-1 (0xFFFF)');
  assert.equal(r.Imm6.text, '63 (0x3F)', 'Imm6 is unsigned raw bits');
  // BEQ R0, R0, -2 at PC 0: BranchTarget -1 (stops with E4); -1 is shown as -1, not as hex
  r = rowMap(signalRows(runOne(0xb03e)));
  assert.equal(r.BranchTarget.text, '-1');
  assert.equal(r.PC.text, '0');
  assert.equal(r.PCPlus1.text, '1');
  assert.equal(r.Taken.text, 'true');
  assert.equal(r.Zero.text, 'true');
  assert.equal(r.Branch.text, 'EQ');
  // J 200 at PC 7: PC, PCPlus1, NextPC and Jump target as plain numbers
  const j = rowMap(signalRows(runOne(0xd0c8, { pc: 7 })));
  assert.equal(j.PC.text, '7');
  assert.equal(j.PCPlus1.text, '8');
  assert.equal(j.NextPC.text, '200');
  assert.equal(j['Jump target'].text, '200');
  // the formatter on its own
  assert.equal(formatSignal(0x8000, 'data'), '-32768 (0x8000)');
  assert.equal(formatSignal(256, 'addr'), '256');
  assert.equal(formatSignal(-1, 'addr'), '-1');
  assert.equal(formatSignal(4095, 'addr'), '4095');
  assert.equal(formatSignal(7, 'reg'), '7 (R7)');
  assert.equal(formatSignal(false, 'bool'), 'false');
  assert.equal(formatSignal('F5_3', 'name'), 'F5_3');
  for (const kind of ['data', 'bits', 'reg', 'addr', 'bool', 'name']) assert.equal(formatSignal(null, kind), '—');
});

// ---------------- 4. empty values ----------------

test('null values: J and HALT, an LW error stop, a reserved opcode and a fetch error', () => {
  // J 5: no register read, ALU off, no write, no memory
  let record = runOne(0xd005);
  checkValues(record, 'J');
  let r = rowMap(signalRows(record));
  for (const name of ['ReadReg1', 'ReadReg2', 'ReadData1', 'ReadData2', 'WriteReg', 'WriteData', 'ALU input A', 'ALUInB', 'ALUResult', 'Zero', 'Memory address', 'Store data', 'MemReadData', 'ALUOp', 'RegDst', 'Branch', 'Reg1Sel', 'Reg2Sel']) {
    assert.equal(r[name].text, '—', `J: ${name}`);
  }
  assert.equal(r.NextPC.text, '5');
  assert.equal(r.Jump.text, 'true');
  checkValues(runOne(0xe000), 'HALT');
  // E3: LW R1, 31(R2) with R2 = 250: filled up to the ALU, null after it
  record = runOne(0x929f, { regs: { 2: 250 } });
  assert.ok(record.error);
  checkValues(record, 'E3');
  r = rowMap(signalRows(record));
  assert.equal(r.ALUResult.text, '281 (0x0119)');
  for (const name of ['MemReadData', 'WriteReg', 'WriteData', 'WriteEffective', 'Taken', 'PCAfterBranch', 'NextPC']) assert.equal(r[name].text, '—', `E3: ${name}`);
  // E2 and E6: the control group itself is null, so all 13 control rows are "—"
  for (const [label, rec] of [['E2', runOne(0xf123, { pc: 3 })], ['E6', runOne(0, { pc: 256 })]]) {
    assert.equal(rec.signals.control, null, `${label}: control is null`);
    checkValues(rec, label);
    const rows = signalRows(rec);
    assert.ok(rows.filter((x) => x.group === 'Control').every((x) => x.text === '—'), `${label}: control rows empty`);
  }
  r = rowMap(signalRows(runOne(0, { pc: 256 })));
  assert.equal(r.PC.text, '256');
  assert.equal(r.Instruction.text, '—');
});

// ---------------- 5. records without signals ----------------

test('no signals: no record, a record without signals and a pipelined CPU record give no rows and a message', () => {
  const p = assemble('ADDI R1, R0, 5\nHALT\n');
  const pipeRecord = new PipelinedCPU(p).step();
  const old = runOne(0x0298);
  delete old.signals; // a record made before stage 7
  for (const [label, rec] of [['null', null], ['undefined', undefined], ['old record', old], ['pipeline record', pipeRecord], ['signals null', { signals: null }]]) {
    assert.deepEqual(signalRows(rec), [], `${label}: no rows`);
    const html = signalTableHtml(rec);
    assert.ok(!html.includes('<table'), `${label}: no table`);
    assert.match(html, /<p class="muted small">/, `${label}: a short message`);
  }
  assert.match(signalTableHtml(null), /Press Step/);
  assert.match(signalTableHtml(old), /no signals/);
});

// ---------------- 2. values on random runs ----------------

test('every row equals the record on 30,000 random single instructions and every step of 300 programs', () => {
  const rng = createRng(SINGLE_STEP_SEED);
  for (let i = 0; i < 30000; i++) {
    const k = randomInstructionCase(rng);
    const cpu = new SingleCycleCPU({ code: k.imem, data: k.dmem });
    for (let r = 1; r < 8; r++) cpu.regs.write(r, k.regs[r] ?? 0);
    cpu.pc = k.pc;
    checkValues(cpu.step(), `random case ${i}`);
  }
  let steps = 0;
  for (const program of randomPrograms(PROGRAM_SEED, 300)) {
    const cpu = new SingleCycleCPU(program);
    while (!cpu.halted && cpu.cycle < 2000) { checkValues(cpu.step(), `program step ${steps}`); steps++; }
  }
  assert.ok(steps > 50000, `${steps} program steps`);
});

// ---------------- 6. HTML and read-only ----------------

test('HTML: one header row per group, one row per signal, every value escaped; the record is not changed', () => {
  const record = runOne(0xa283, { regs: { 1: 7, 2: 10 } });
  const before = structuredClone(record);
  const html = signalTableHtml(record);
  assert.equal((html.match(/<tr class="sig-group">/g) ?? []).length, 7);
  assert.equal((html.match(/<tr>/g) ?? []).length, 1 + 42, 'header row + 42 signal rows');
  assert.equal((html.match(/class="sig-empty"/g) ?? []).length, signalRows(record).filter((r) => r.value === null).length);
  assert.deepEqual(record, before, 'record unchanged');
  // a frozen record can be shown: nothing is written to it
  const deepFreeze = (o) => { if (o && typeof o === 'object') { Object.values(o).forEach(deepFreeze); Object.freeze(o); } return o; };
  assert.doesNotThrow(() => signalTableHtml(deepFreeze(structuredClone(record))));
  // values are escaped (a select name with markup in it, as a test only)
  const odd = structuredClone(record);
  odd.signals.control.aluSrc = '<b>&"';
  const oddHtml = signalTableHtml(odd);
  assert.ok(oddHtml.includes('&lt;b&gt;&amp;&quot;') && !oddHtml.includes('<b>&"'));
  // renderSignals puts the same HTML into the element
  const el = { innerHTML: '' };
  renderSignals(el, record);
  assert.equal(el.innerHTML, html);
  renderSignals(el, null);
  assert.equal(el.innerHTML, signalTableHtml(null));
});

// ---------------- 7. the page ----------------

test('page: the "Signals" box sits in the single-cycle panel after "This cycle", and render() redraws it', () => {
  const html = read('../index.html');
  const steps = html.indexOf('<ol id="steps" class="steps"></ol>');
  const box = html.indexOf('<div id="signals"');
  const regs = html.indexOf('<h3>Registers</h3>');
  assert.ok(steps > 0 && box > steps && box < regs, 'after "This cycle", before Registers');
  assert.match(html.slice(steps, box), /<h3>Signals\b/);
  assert.equal((html.match(/id="signals"/g) ?? []).length, 1);
  const main = read('../src/main.js');
  assert.match(main, /import \{ renderSignals \} from '\.\/signalInspector\.js';/);
  const render = main.slice(main.indexOf('function render()'), main.indexOf('// ---------------- pipelined CPU panel'));
  assert.match(render, /renderSignals\(\$\('signals'\), lastRecord\);/, 'render() redraws the box from lastRecord');
  assert.match(main, /\['steps', 'signals', 'regs', 'dmem', 'pipe-regs'\]/, 'a failed assembly clears the box');
});
