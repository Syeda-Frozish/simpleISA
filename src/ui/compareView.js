// compareView.js — draws the comparison page: headline numbers, three bar charts
// (execution time, cycles, CPI), the full table, and the clock-period picture.
// It only draws: the numbers come from compare() in ../compare.js.

import { STAGE_DELAY_PS, SINGLE_CYCLE_CLOCK_PS, PIPELINE_CLOCK_PS } from '../compare.js';
import { escapeHtml as esc } from './highlight.js';

const SERIES = [
  { key: 'single', label: 'Single-cycle', cls: 's1' },
  { key: 'pipelined', label: 'Pipelined', cls: 's2' },
];

/** rows: [{ name, single, pipelined, speedup, sameResult }] */
export function renderCompare(out, rows) {
  if (rows.length === 0) { out.innerHTML = '<p class="muted">No program could be compared.</p>'; return; }
  const avg = rows.reduce((a, r) => a + r.speedup, 0) / rows.length;
  const best = rows.reduce((a, r) => (r.speedup > a.speedup ? r : a));
  const allSame = rows.every((r) => r.sameResult);
  const stalls = rows.reduce((a, r) => a + r.pipelined.stalls, 0);
  const flushes = rows.reduce((a, r) => a + r.pipelined.flushes, 0);

  out.innerHTML = `
    <div class="kpis">
      <div class="kpi"><span class="kpi-label">Average speedup</span><b class="kpi-val">${avg.toFixed(2)}×</b><span class="kpi-sub">pipelined vs single-cycle</span></div>
      <div class="kpi"><span class="kpi-label">Best speedup</span><b class="kpi-val">${best.speedup.toFixed(2)}×</b><span class="kpi-sub">${esc(best.name)}</span></div>
      <div class="kpi"><span class="kpi-label">Stalls + flushes</span><b class="kpi-val">${stalls} + ${flushes}</b><span class="kpi-sub">cycles lost / instructions thrown away</span></div>
      <div class="kpi ${allSame ? 'ok' : 'bad'}"><span class="kpi-label">Same final state</span><b class="kpi-val">${allSame ? '✓ Yes' : '✗ No'}</b><span class="kpi-sub">registers and memory match on ${allSame ? 'every' : 'not every'} program</span></div>
    </div>

    <div class="legend-inline chart-legend">${SERIES.map((s) => `<span><i class="sw sw-${s.cls}"></i>${s.label}</span>`).join('')}</div>
    <div class="charts">
      ${chart('Execution time', 'shorter is faster', rows, (r, k) => r[k].timePs / 1000, (v) => `${v.toFixed(1)} ns`,
        (r, k) => `${r[k].cycles} cycles × ${r[k].clockPs} ps`)}
      ${chart('Clock cycles', 'the pipeline needs a few more', rows, (r, k) => r[k].cycles, (v) => String(v),
        (r, k) => `${r[k].instructions} instructions, ${k === 'pipelined' ? `${r[k].stalls} stalls, ${r[k].flushes} flushes` : 'one per cycle'}`)}
      ${chart('Cycles per instruction (CPI)', 'single-cycle is always 1', rows, (r, k) => r[k].cpi, (v) => v.toFixed(2),
        (r, k) => `${r[k].cycles} cycles ÷ ${r[k].instructions} instructions`)}
    </div>

    <div class="card">
      <div class="card-head"><h2>All numbers</h2></div>
      <div class="table-wrap">
        <table class="compare">
          <thead><tr><th>Program</th><th>Instructions</th><th>Single cycles</th><th>Pipelined cycles</th><th>Stalls</th><th>Flushes</th>
            <th>Single CPI</th><th>Pipelined CPI</th><th>Single time</th><th>Pipelined time</th><th>Speedup</th><th>Same result</th></tr></thead>
          <tbody>${rows.map((r) => `<tr>
            <td>${esc(r.name)}</td><td>${r.single.instructions}</td><td>${r.single.cycles}</td><td>${r.pipelined.cycles}</td>
            <td>${r.pipelined.stalls}</td><td>${r.pipelined.flushes}</td><td>${r.single.cpi.toFixed(2)}</td><td>${r.pipelined.cpi.toFixed(2)}</td>
            <td>${(r.single.timePs / 1000).toFixed(1)} ns</td><td>${(r.pipelined.timePs / 1000).toFixed(1)} ns</td>
            <td><b>${r.speedup.toFixed(2)}×</b></td><td class="${r.sameResult ? 'good' : 'bad'}">${r.sameResult ? '✓ yes' : '✗ no'}</td></tr>`).join('')}
          </tbody>
        </table>
      </div>
      <p class="muted small">The pipeline needs <b>more cycles</b> (stalls and flushes push its CPI above 1), but each cycle is
        <b>${SINGLE_CYCLE_CLOCK_PS / PIPELINE_CLOCK_PS}× shorter</b>, so programs still finish sooner. With no hazards at all the
        speedup would approach ${SINGLE_CYCLE_CLOCK_PS / PIPELINE_CLOCK_PS}×.</p>
    </div>`;
}

// One horizontal grouped bar chart: one group per program, one bar per CPU.
function chart(title, sub, rows, value, fmt, detail) {
  const max = Math.max(...rows.flatMap((r) => SERIES.map((s) => value(r, s.key)))) || 1;
  const groups = rows.map((r) => `
    <div class="bc-group">
      <div class="bc-name">${esc(r.name)}</div>
      ${SERIES.map((s) => {
        const v = value(r, s.key);
        const tip = `${r.name} · ${s.label}: ${fmt(v)} (${detail(r, s.key)})`;
        return `<div class="bc-row" data-tip="${esc(tip)}" tabindex="0" aria-label="${esc(tip)}">
          <div class="bc-track"><div class="bc-bar ${s.cls}" style="width:${Math.max(0.6, (v / max) * 100)}%"></div></div>
          <span class="bc-val">${fmt(v)}</span></div>`;
      }).join('')}
    </div>`).join('');
  return `<div class="card chart"><div class="chart-head"><h3>${title}</h3><span class="muted small">${sub}</span></div>${groups}</div>`;
}

/** The picture of one single-cycle clock (all five stages) against five pipelined clocks. */
export function renderClock(el) {
  const total = SINGLE_CYCLE_CLOCK_PS;
  const seg = (s, ps) => `<div class="ck-seg ck-${s}" style="flex:${ps}" title="${s}: ${ps} ps"><b>${s}</b><span>${ps}</span></div>`;
  const stages = Object.entries(STAGE_DELAY_PS);
  const pipeTotal = PIPELINE_CLOCK_PS * stages.length; // one instruction's trip through the pipeline
  const longest = Math.max(total, pipeTotal);
  el.innerHTML = `
    <div class="ck-row"><span class="ck-label">Single-cycle<br><small>1 clock = ${total} ps</small></span>
      <div class="ck-bar" style="width:${(total / longest) * 100}%">${stages.map(([s, ps]) => seg(s, ps)).join('')}</div></div>
    <div class="ck-row"><span class="ck-label">Pipelined<br><small>1 clock = ${PIPELINE_CLOCK_PS} ps</small></span>
      <div class="ck-bar" style="width:${(pipeTotal / longest) * 100}%">${stages.map(([s]) => seg(s, PIPELINE_CLOCK_PS)).join('')}</div></div>
    <p class="muted small">A single-cycle clock must be long enough for the slowest instruction (LW uses all five stages: ${total} ps).
      A pipelined clock only needs to fit the slowest stage (${PIPELINE_CLOCK_PS} ps), so the short stages (ID, WB) wait out the rest of their cycle.
      One instruction now takes ${pipeTotal} ps from start to end, but a new one can finish every ${PIPELINE_CLOCK_PS} ps. The price is hazards.</p>`;
}
