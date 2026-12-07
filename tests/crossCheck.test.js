// Cross-check: the single-cycle and pipelined CPUs must compute the same results.
//
// Both CPUs run every program of the golden master. Only programs that end with HALT
// on the single-cycle CPU are compared. The others are SKIPPED, with the reason reported:
//   * faulted     — rule E2, E3, E4 or E6 (docs/COMPATIBILITY_RULES.md). The pipeline stops
//                   at a different point on errors (known issue B1, outside V1), so the
//                   two final states are not comparable;
//   * cycle limit — the program was still running at its cycle limit. The two CPUs need
//                   different numbers of cycles, so they stop at different points.
// The programs come from a fixed seed, so the exact counts are known and PINNED below:
// if skipping ever grows (or shrinks), this test fails instead of hiding it.
//
// Run with:  npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SingleCycleCPU } from '../src/singleCycle.js';
import { PipelinedCPU } from '../src/pipeline.js';

const PINNED = {
  shipped: { compared: 3, faulted: 0, cycleLimit: 0 },
  random: { compared: 636, faulted: 185, cycleLimit: 179 },
};

const { programs } = JSON.parse(readFileSync(new URL('./fixtures/golden-master.json', import.meta.url), 'utf8'));
const words = (h) => (h === '' ? [] : h.split(' ').map((x) => parseInt(x, 16)));

function crossCheck(group, t) {
  const counts = { compared: 0, faulted: 0, cycleLimit: 0 };
  const skipped = { faulted: [], cycleLimit: [] };
  for (const p of programs.filter((q) => q.id.startsWith(`${group}/`))) {
    const program = { code: words(p.code), data: words(p.data) };
    const single = new SingleCycleCPU(program);
    const s = single.run(p.maxCycles);

    if (s.stoppedBy !== 'halt') {
      const reason = s.stoppedBy === 'error' ? 'faulted' : 'cycleLimit';
      counts[reason]++;
      skipped[reason].push(p.id.split('/')[1]);
      continue;
    }

    const pipe = new PipelinedCPU(program);
    const r = pipe.run(); // the pipeline's own default limit (20,000 cycles)
    assert.equal(r.stoppedBy, 'halt', `${p.id}: the single-cycle CPU halted, the pipeline did not (${r.stoppedBy})`);
    assert.deepEqual(pipe.regs.snapshot(), single.regs.snapshot(), `${p.id}: registers differ`);
    assert.deepEqual(pipe.dmem.snapshot(), single.dmem.snapshot(), `${p.id}: data memory differs`);
    assert.equal(r.stats.instructions, s.stats.instructions, `${p.id}: number of instructions completed differs`);
    counts.compared++;
  }

  t.diagnostic(`${group}: compared ${counts.compared}, skipped as faulted ${counts.faulted}, skipped at the cycle limit ${counts.cycleLimit}`);
  if (skipped.faulted.length) t.diagnostic(`${group}: faulted (B1 makes them incomparable): ${skipped.faulted.join(' ')}`);
  if (skipped.cycleLimit.length) t.diagnostic(`${group}: cycle limit: ${skipped.cycleLimit.join(' ')}`);
  assert.deepEqual(counts, PINNED[group], `${group}: the compared/skipped counts changed`);
}

test('cross-check: shipped programs give the same results on both CPUs', (t) => crossCheck('shipped', t));
test('cross-check: random programs that halt give the same results on both CPUs', (t) => crossCheck('random', t));
