// record-golden-master.js — records the behaviour of the UNCHANGED single-cycle CPU.
//
// Usage (run once, in stage 1, before any CPU change):
//   node tools/record-golden-master.js [output-file]
//   default output: tests/fixtures/golden-master.json
//
// The recording is a FROZEN BASELINE. It is never regenerated to make a failing test pass:
// a golden-master failure means the code changed behaviour, and the code gets fixed.
// Two locks protect it:
//   1. This script refuses to run unless the CPU source files are exactly the original
//      v1.0 versions (commit fb6c51e), ignoring Windows/Unix line endings.
//   2. It refuses to overwrite an existing file.
// npm test never runs this script; tests/goldenMaster.test.js only reads the file.
//
// This file also exports the "canonical form" of a trace record, so that the recorder
// and the test turn records into text in exactly the same way.

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SingleCycleCPU } from '../src/singleCycle.js';
import { assemble } from '../src/assembler.js';
import { randomPrograms, GENERATOR_VERSION, PROGRAM_SEED } from '../tests/support/randomPrograms.js';

// ---------------- settings of the recording ----------------

export const RECORDING_SETTINGS = Object.freeze({
  format: 'simpleisa-golden-master',
  formatVersion: 1,
  generatorVersion: GENERATOR_VERSION,
  seed: PROGRAM_SEED,
  randomProgramCount: 1000,
  fullDetailRandomCount: 50, // random programs 0..49 are kept in full detail; the rest as fingerprints
  maxCyclesShipped: 10000, // the CPU's default run() limit
  maxCyclesRandom: 64, // the longest random program that halts needs 28 cycles
  shippedPrograms: ['array.asm', 'fibonacci.asm', 'sum.asm'],
});

// SHA-256 of each CPU source file at commit fb6c51e, after turning CRLF into LF.
export const ORIGINAL_SOURCE_SHA256 = Object.freeze({
  'src/singleCycle.js': '76a667938a85ba48ebc3064d1c0c289b6dbcb52207b01386e1e80d35e54833a3',
  'src/components.js': '6cb2dd67c5477c9910c5b2175ee470c3613cadf86b578661478035e7e90421b1',
  'src/isa.js': '86aecc5de7c60804dc1ff26560aaab119dee84b7497a3ab23a65df6e174dd14e',
});

const ROOT = new URL('../', import.meta.url);

export const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
export const normaliseLineEndings = (text) => text.replace(/\r\n/g, '\n');

// ---------------- canonical form ----------------
// A record becomes an array with its fields in a FIXED order (named in RECORD_FIELDS),
// so the text never depends on how JavaScript happens to order an object's keys.
// Step values become [name, value] pairs sorted by name. Only integers, booleans, null
// and strings appear. V1's future additions (record.signals, step.from) are NOT included.

export const RECORD_FIELDS = Object.freeze([
  'cycle', 'pc', 'word', 'hex', 'asm', 'name', 'control', 'steps', 'changes', 'nextPc', 'halted', 'error',
]);
export const CONTROL_FIELDS = Object.freeze([
  'regWrite', 'regDst', 'aluSrc', 'aluOp', 'memRead', 'memWrite', 'memToReg', 'branch', 'jump', 'halt',
]);
// steps:   [[unit, caption, values], ...]
// changes: [reg, mem] where reg = [index, old, new] or null, mem = [address, old, new] or null

// Any value -> plain form: objects become [key, value] pairs sorted by key.
function canonicalValue(v) {
  if (Array.isArray(v)) return v.map(canonicalValue);
  if (v !== null && typeof v === 'object') {
    return Object.keys(v).sort().map((k) => [k, canonicalValue(v[k])]);
  }
  return v === undefined ? null : v;
}

/** One single-cycle trace record -> canonical form (an array in RECORD_FIELDS order). */
export function canonicalRecord(r) {
  const reg = r.changes.reg;
  const mem = r.changes.mem;
  return [
    r.cycle,
    r.pc,
    r.word,
    r.hex,
    r.asm,
    r.name,
    r.control === null ? null : CONTROL_FIELDS.map((f) => r.control[f]),
    r.steps.map((s) => [s.unit, s.caption, canonicalValue(s.values)]),
    [reg === null ? null : [reg.index, reg.old, reg.new], mem === null ? null : [mem.address, mem.old, mem.new]],
    r.nextPc,
    r.halted,
    r.error,
  ];
}

/** SHA-256 fingerprint of a whole trace, over the UTF-8 text of its canonical form. */
export const traceFingerprint = (canonicalRecords) => sha256(JSON.stringify(canonicalRecords));

/** Sort the CPU's error messages into the kinds of ending (rules in docs/COMPATIBILITY_RULES.md). */
export function endingKind(stoppedBy, error) {
  if (stoppedBy !== 'error') return stoppedBy; // 'halt' or 'max-cycles'
  if (/^Reserved\/unknown opcode/.test(error)) return 'reserved-opcode'; //      E2
  if (/^Data memory address -?\d+ is out of range/.test(error)) return 'data-address'; // E3
  if (/^Next PC -?\d+ is outside instruction memory/.test(error)) return 'next-pc'; //    E4
  if (/^Instruction memory address -?\d+ is out of range/.test(error)) return 'fetch-address'; // E6
  return 'unknown-error';
}

// Program words <-> compact hex text ("8205 9680 E000").
export const wordsToHex = (words) => words.map((w) => (w & 0xffff).toString(16).toUpperCase().padStart(4, '0')).join(' ');
export const hexToWords = (text) => (text === '' ? [] : text.split(' ').map((h) => parseInt(h, 16)));

/** Run the CPU on a program; return the canonical records and the final state. */
export function runAndCapture(program, maxCycles) {
  const cpu = new SingleCycleCPU(program);
  const { trace, stoppedBy } = cpu.run(maxCycles);
  const records = trace.map(canonicalRecord);
  const s = cpu.state();
  return {
    records,
    final: {
      stoppedBy,
      ending: endingKind(stoppedBy, s.error),
      error: s.error,
      cycles: s.cycle,
      pc: s.pc,
      regs: s.regs,
    },
  };
}

/** The shipped programs, assembled from programs/*.asm. */
export function shippedPrograms() {
  return RECORDING_SETTINGS.shippedPrograms.map((file) => {
    const program = assemble(readFileSync(new URL(`programs/${file}`, ROOT), 'utf8'));
    if (!program.ok) throw new Error(`${file} does not assemble`);
    return { id: `shipped/${file}`, code: program.code, data: program.data ?? [] };
  });
}

// ---------------- the recorder ----------------

function checkSourcesAreOriginal() {
  const changed = Object.entries(ORIGINAL_SOURCE_SHA256).filter(
    ([file, expected]) => sha256(normaliseLineEndings(readFileSync(new URL(file, ROOT), 'utf8'))) !== expected,
  );
  if (changed.length) {
    throw new Error(
      `Refusing to record: these files are not the original v1.0 versions (fb6c51e): ${changed.map(([f]) => f).join(', ')}. ` +
        'The golden master must only ever be recorded from the unchanged CPU.',
    );
  }
}

/** Build the whole recording as text (deterministic: same input, same bytes). */
export function buildRecording() {
  const S = RECORDING_SETTINGS;
  const inputs = [
    ...shippedPrograms().map((p) => ({ ...p, maxCycles: S.maxCyclesShipped, full: true })),
    ...randomPrograms(S.seed, S.randomProgramCount).map((p, i) => ({
      id: `random/${i}`,
      code: p.code,
      data: p.data,
      maxCycles: S.maxCyclesRandom,
      full: i < S.fullDetailRandomCount,
    })),
  ];

  const endings = {};
  const lines = [];
  inputs.forEach((p, index) => {
    const { records, final } = runAndCapture({ code: p.code, data: p.data }, p.maxCycles);
    if (p.id.startsWith('random/')) endings[final.ending] = (endings[final.ending] ?? 0) + 1;
    const head = {
      id: p.id,
      code: wordsToHex(p.code),
      data: wordsToHex(p.data),
      maxCycles: p.maxCycles,
      detail: p.full ? 'full' : 'fingerprint',
      traceSha256: traceFingerprint(records),
      final,
    };
    const comma = index < inputs.length - 1 ? ',' : '';
    if (p.full) {
      const body = records.map((r, i) => `      ${JSON.stringify(r)}${i < records.length - 1 ? ',' : ''}`);
      lines.push(`    ${JSON.stringify(head).slice(0, -1)},"records":[`, ...body, `    ]}${comma}`);
    } else {
      lines.push(`    ${JSON.stringify(head)}${comma}`);
    }
  });

  const required = ['halt', 'reserved-opcode', 'data-address', 'max-cycles'];
  const missing = required.filter((k) => !endings[k]);
  if (missing.length) throw new Error(`Refusing to record: no random program ends by ${missing.join(', ')}`);
  if (endings['unknown-error']) throw new Error('Refusing to record: an error message of an unknown kind appeared');

  const sortedEndings = Object.fromEntries(Object.keys(endings).sort().map((k) => [k, endings[k]]));
  const header = {
    ...S,
    recordFields: RECORD_FIELDS,
    controlFields: CONTROL_FIELDS,
    stepFields: ['unit', 'caption', 'values'],
    changeFields: { reg: ['index', 'old', 'new'], mem: ['address', 'old', 'new'] },
    note: 'Frozen baseline recorded from the unchanged v1.0 single-cycle CPU (commit fb6c51e). Never regenerate it to make a failing test pass.',
    sourceSha256: ORIGINAL_SOURCE_SHA256,
    randomEndings: sortedEndings,
  };
  const headerLines = Object.entries(header).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},`);
  return ['{', ...headerLines, '  "programs": [', ...lines, '  ]', '}', ''].join('\n');
}

function main() {
  const output = process.argv[2] ?? fileURLToPath(new URL('tests/fixtures/golden-master.json', ROOT));
  checkSourcesAreOriginal();
  if (existsSync(output)) {
    throw new Error(`Refusing to overwrite ${output}. The golden master is frozen; write to a new file instead.`);
  }
  const text = buildRecording();
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, text, 'utf8');
  console.log(`Wrote ${output}`);
  console.log(`  size: ${Buffer.byteLength(text, 'utf8')} bytes`);
  console.log(`  SHA-256 (LF line endings): ${sha256(normaliseLineEndings(text))}`);
}

// Run only when started from the command line, not when a test imports the helpers above.
if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) main();
