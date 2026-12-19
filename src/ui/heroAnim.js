// heroAnim.js — the small live pipeline diagram on the start page.
// It runs a real program on the real PipelinedCPU and reveals the diagram one cycle at a time, in a loop.

import { PipelinedCPU, STAGES } from '../pipeline.js';

const ROWS = 6;
const COLS = 11;

export function startHeroAnimation(gridEl, cycleEl, program) {
  const cpu = new PipelinedCPU(program);
  const trace = cpu.run(COLS).trace;
  // first ROWS instructions, their stage in each cycle
  const rows = new Map();
  for (const rec of trace) {
    for (const s of STAGES) {
      const slot = rec.stages[s];
      if (!slot || slot.bubble) continue;
      if (!rows.has(slot.id)) rows.set(slot.id, { asm: slot.asm, cells: new Map() });
      rows.get(slot.id).cells.set(rec.cycle, { stage: s, status: slot.status });
    }
  }
  const ids = [...rows.keys()].sort((a, b) => a - b).slice(0, ROWS);

  let html = '<div class="hg-row hg-head"><span class="hg-asm"></span>';
  for (let c = 1; c <= COLS; c++) html += `<span class="hg-c">${c}</span>`;
  html += '</div>';
  for (const id of ids) {
    const r = rows.get(id);
    html += `<div class="hg-row"><span class="hg-asm">${r.asm}</span>`;
    for (let c = 1; c <= COLS; c++) {
      const cell = r.cells.get(c);
      html += cell
        ? `<span class="hg-c on st-${cell.status}" data-c="${c}">${cell.status === 'flushed' ? '✕' : cell.stage}</span>`
        : `<span class="hg-c" data-c="${c}"></span>`;
    }
    html += '</div>';
  }
  gridEl.innerHTML = html;

  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let cycle = reduced ? COLS : 0;
  const show = () => {
    for (const el of gridEl.querySelectorAll('[data-c]')) {
      const c = Number(el.dataset.c);
      el.classList.toggle('shown', c <= cycle);
      el.classList.toggle('now', c === cycle);
    }
    cycleEl.textContent = String(Math.max(cycle, 1));
  };
  show();
  if (reduced) return () => {};
  const timer = setInterval(() => {
    if (!gridEl.isConnected) return;
    cycle = cycle >= COLS + 2 ? 0 : cycle + 1; // hold the full picture for two ticks, then start again
    show();
  }, 750);
  return () => clearInterval(timer);
}
