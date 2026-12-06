// Golden-master tests: the CPU must still behave EXACTLY as the original v1.0 CPU did.
//
// tests/fixtures/golden-master.json was recorded once, from the unchanged CPU (commit fb6c51e),
// by tools/record-golden-master.js. This file only READS it. If a test here fails, the CPU's
// behaviour changed: fix the code, never the recording.
//
// Run with:  npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  RECORDING_SETTINGS,
  ORIGINAL_SOURCE_SHA256,
  RECORD_FIELDS,
  runAndCapture,
  shippedPrograms,
  traceFingerprint,
  hexToWords,
  wordsToHex,
  sha256,
  normaliseLineEndings,
} from '../tools/record-golden-master.js';
import { randomPrograms } from './support/randomPrograms.js';

// Lock: SHA-256 of the recording file (with LF line endings). Editing the file breaks this test,
// and the edit shows up in the diff.
const RECORDING_SHA256 = '60c26043113f19263732f49881ee8fdb5d75b7189bd789093f9da442ed3a01d3';

const text = readFileSync(new URL('./fixtures/golden-master.json', import.meta.url), 'utf8');
const recording = JSON.parse(text);
const programs = recording.programs;
const programOf = (p) => ({ code: hexToWords(p.code), data: hexToWords(p.data) });

// Describe the first place where two canonical traces differ, in words.
function firstDifference(expected, actual) {
  const n = Math.max(expected.length, actual.length);
  for (let i = 0; i < n; i++) {
    const e = expected[i];
    const a = actual[i];
    if (e === undefined) return `the CPU produced an extra record ${i + 1} (cycle ${a[0]})`;
    if (a === undefined) return `the CPU stopped early: record ${i + 1} (cycle ${e[0]}) is missing`;
    for (let f = 0; f < RECORD_FIELDS.length; f++) {
      if (JSON.stringify(e[f]) === JSON.stringify(a[f])) continue;
      let where = `record ${i + 1} (cycle ${e[0]}), field "${RECORD_FIELDS[f]}"`;
      if (RECORD_FIELDS[f] === 'steps') {
        const k = e[f].findIndex((s, j) => JSON.stringify(s) !== JSON.stringify(a[f][j]));
        const part = k < 0 ? -1 : [0, 1, 2].find((p) => JSON.stringify(e[f][k][p]) !== JSON.stringify(a[f][k]?.[p]));
        const k2 = k < 0 ? e[f].length : k;
        where += `, step ${k2 + 1}${part >= 0 ? ` (${['unit', 'caption', 'values'][part]})` : ''}`;
        return `${where}\n  expected: ${JSON.stringify(e[f][k2])}\n  actual:   ${JSON.stringify(a[f][k2])}`;
      }
      return `${where}\n  expected: ${JSON.stringify(e[f])}\n  actual:   ${JSON.stringify(a[f])}`;
    }
  }
  return null;
}

test('golden master: the recording file is the frozen original (SHA-256 lock)', () => {
  assert.equal(
    sha256(normaliseLineEndings(text)),
    RECORDING_SHA256,
    'tests/fixtures/golden-master.json was changed. It is a frozen baseline and must never be edited or regenerated.',
  );
});

test('golden master: settings and source fingerprints are as recorded', () => {
  for (const [key, value] of Object.entries(RECORDING_SETTINGS)) {
    assert.deepEqual(recording[key], value, `setting ${key}`);
  }
  assert.deepEqual(recording.sourceSha256, ORIGINAL_SOURCE_SHA256);
  assert.deepEqual(recording.recordFields, RECORD_FIELDS);
  assert.equal(programs.length, RECORDING_SETTINGS.shippedPrograms.length + RECORDING_SETTINGS.randomProgramCount);
  const full = programs.filter((p) => p.detail === 'full').length;
  assert.equal(full, RECORDING_SETTINGS.shippedPrograms.length + RECORDING_SETTINGS.fullDetailRandomCount);
});

test('golden master: the recorded inputs can be reproduced', () => {
  // The three .asm files still assemble to the machine code that was recorded.
  for (const p of shippedPrograms()) {
    const stored = programs.find((q) => q.id === p.id);
    assert.equal(stored.code, wordsToHex(p.code), `${p.id}: code`);
    assert.equal(stored.data, wordsToHex(p.data), `${p.id}: data`);
  }
  // The seeded generator still produces exactly the recorded random programs.
  const generated = randomPrograms(recording.seed, recording.randomProgramCount);
  generated.forEach((p, i) => {
    const stored = programs.find((q) => q.id === `random/${i}`);
    assert.equal(stored.code, wordsToHex(p.code), `random/${i}: code`);
    assert.equal(stored.data, wordsToHex(p.data), `random/${i}: data`);
  });
});

test('golden master: full-detail programs match record by record, step by step', () => {
  const full = programs.filter((p) => p.detail === 'full');
  for (const p of full) {
    const { records } = runAndCapture(programOf(p), p.maxCycles);
    const diff = firstDifference(p.records, records);
    if (diff) assert.fail(`${p.id}: behaviour changed at ${diff}`);
    assert.equal(traceFingerprint(records), p.traceSha256, `${p.id}: fingerprint`);
  }
});

test('golden master: fingerprinted programs match their SHA-256 fingerprints', () => {
  const fingerprinted = programs.filter((p) => p.detail === 'fingerprint');
  for (const p of fingerprinted) {
    const { records, final } = runAndCapture(programOf(p), p.maxCycles);
    if (traceFingerprint(records) !== p.traceSha256) {
      const results = JSON.stringify(final) === JSON.stringify(p.final)
        ? 'final state is the same, so only text or intermediate values changed'
        : `final state changed\n  expected: ${JSON.stringify(p.final)}\n  actual:   ${JSON.stringify(final)}`;
      assert.fail(`${p.id}: trace fingerprint changed; ${results}`);
    }
  }
});

test('golden master: every program ends in the recorded final state, with the recorded ending', (t) => {
  const endings = {};
  for (const p of programs) {
    const { final } = runAndCapture(programOf(p), p.maxCycles);
    assert.deepEqual(final, p.final, `${p.id}: final state`);
    if (p.id.startsWith('random/')) endings[final.ending] = (endings[final.ending] ?? 0) + 1;
  }
  assert.deepEqual(endings, recording.randomEndings);
  t.diagnostic(`random programs by ending: ${JSON.stringify(endings)}`);
});
