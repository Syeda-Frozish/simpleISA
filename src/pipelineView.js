// pipelineView.js — draws the pipelined CPU on the page.
//
//  1. Five stage cards (IF ID EX MEM WB) with the pipeline registers between them, showing what is
//     in each stage THIS cycle. Instructions slide from card to card when the clock ticks.
//  2. A list of what happened this cycle (stalls, flushes, writes).
//  3. The classic pipeline diagram: one row per instruction, one column per cycle.
// It only reads trace records from PipelinedCPU (docs/TRACE_FORMAT.md); it never changes the CPU.

import { STAGES } from './pipeline.js';
import { escapeHtml as escape } from './ui/highlight.js';

const STAGE_NAMES = { IF: 'Fetch', ID: 'Decode', EX: 'Execute', MEM: 'Memory', WB: 'Write back' };
const PIPE_REGS = ['IF/ID', 'ID/EX', 'EX/MEM', 'MEM/WB'];

export class PipelineView {
  /** @param {{stages:HTMLElement, events:HTMLElement, grid:HTMLElement}} els */
  constructor(els) {
    this.els = els;
    this.reset();
  }

  reset() {
    this.history = []; // every trace record so far
    this.#renderStages(null);
    this.els.events.innerHTML = '<li class="muted">Press <b>Step cycle</b> to clock the pipeline.</li>';
    this.els.grid.innerHTML = '<p class="empty-note">The diagram fills in one column per clock cycle.</p>';
  }

  /**
   * Add one or more new trace records and redraw.
   * @param {object[]} records
   * @param {{animate?: boolean}} [opts]  animate: slide instructions from their old stage
   */
  add(records, { animate = false } = {}) {
    const before = animate ? this.#instrRects() : null;
    for (const r of records) if (r) this.history.push(r);
    const last = this.history.at(-1) ?? null;
    this.#renderStages(last);
    this.#renderEvents(last);
    this.#renderGrid();
    if (before) this.#animate(before);
  }

  // ---------------- animation ----------------

  #instrRects() {
    const rects = new Map(); // instruction id -> where it was drawn
    for (const el of this.els.stages.querySelectorAll('.stage-instr[data-id]')) rects.set(el.dataset.id, el.getBoundingClientRect());
    return rects;
  }

  #animate(before) {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    for (const el of this.els.stages.querySelectorAll('.stage-instr[data-id]')) {
      const stage = el.closest('.stage');
      const old = before.get(el.dataset.id);
      if (!old) {
        el.animate([{ opacity: 0, transform: 'translateY(-10px)' }, { opacity: 1, transform: 'none' }], { duration: 380, easing: 'ease-out' });
        continue;
      }
      const now = el.getBoundingClientRect();
      const dx = old.left - now.left;
      const dy = old.top - now.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) {
        if (stage.classList.contains('stall')) stage.animate([{ boxShadow: '0 0 0 0 var(--stall-glow)' }, { boxShadow: '0 0 0 10px transparent' }], { duration: 750 });
        continue;
      }
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 480, easing: 'cubic-bezier(.3,.7,.3,1)' });
    }
    for (const stage of this.els.stages.querySelectorAll('.stage.flushed')) {
      stage.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-4px)' }, { transform: 'translateX(4px)' }, { transform: 'translateX(0)' }], { duration: 300, delay: 300 });
    }
  }

  // ---------------- 1. stage cards ----------------

  #renderStages(record) {
    const cause = record?.stallCause ?? null;
    const cards = STAGES.map((s) => {
      const slot = record?.stages[s] ?? null;
      let cls = 'empty';
      let text = 'empty';
      let meta = '';
      let note = '';
      let id = '';
      let badge = '';
      if (slot?.bubble) {
        cls = 'bubble';
        text = 'bubble';
        note = 'no instruction (a NOP put in by a stall)';
      } else if (slot) {
        cls = slot.status; // ok | stall | flushed
        text = slot.asm;
        id = slot.id;
        meta = `PC ${slot.pc}`;
        if (slot.status === 'stall') note = s === 'ID' && cause ? `Stalled: waits for R${cause.reg} from ${cause.asm} (in ${cause.stage})` : `Stalled: ${slot.note || 'waiting'}`;
        else if (slot.status === 'flushed') note = 'Flushed: fetched on the wrong path';
        if (cause && slot.id === cause.id) {
          cls += ' cause';
          badge = `<span class="stage-badge">writes R${cause.reg} · blocks ID</span>`;
        }
      }
      return `<div class="stage ${cls}" data-stage="${s}">
        <div class="stage-top"><span class="stage-abbr">${s}</span><span class="stage-name">${STAGE_NAMES[s]}</span></div>
        <div class="stage-instr"${id !== '' ? ` data-id="${id}"` : ''}>${escape(text)}</div>
        <div class="stage-meta">${escape(meta)}</div>
        ${note ? `<div class="stage-note">${escape(note)}</div>` : ''}${badge}
      </div>`;
    });
    let html = '';
    cards.forEach((c, i) => { html += c + (i < PIPE_REGS.length ? `<div class="pipe-reg" title="Pipeline register ${PIPE_REGS[i]}"><span>${PIPE_REGS[i]}</span></div>` : ''); });
    this.els.stages.innerHTML = html;
  }

  // ---------------- 2. events of the last cycle ----------------

  #renderEvents(record) {
    if (!record) return;
    const items = record.events.map((e) => {
      const kind = /STALL/.test(e.text) ? 'stall' : /TAKEN|jump/.test(e.text) ? 'flushed' : '';
      return `<li class="${kind}"><span class="unit">${escape(e.stage)}</span><span>${escape(e.text)}</span></li>`;
    });
    if (record.error) items.push(`<li class="error"><span class="unit">ERROR</span><span>${escape(record.error)}</span></li>`);
    this.els.events.innerHTML = items.join('') || '<li class="muted">Nothing special this cycle: every stage passes its instruction on.</li>';
  }

  // ---------------- 3. pipeline diagram ----------------

  #renderGrid() {
    const rows = new Map(); // id -> { pc, asm, cells: Map(cycle -> cell) }
    for (const rec of this.history) {
      const cause = rec.stallCause ?? null;
      for (const s of STAGES) {
        const slot = rec.stages[s];
        if (!slot || slot.bubble) continue;
        if (!rows.has(slot.id)) rows.set(slot.id, { pc: slot.pc, asm: slot.asm, cells: new Map() });
        rows.get(slot.id).cells.set(rec.cycle, {
          stage: s,
          status: slot.status,
          waitsFor: s === 'ID' && slot.status === 'stall' ? cause : null,
          blocks: cause && slot.id === cause.id ? cause : null,
        });
      }
    }
    const cycles = this.history.length;
    if (cycles === 0) { this.els.grid.innerHTML = '<p class="empty-note">The diagram fills in one column per clock cycle.</p>'; return; }
    const ids = [...rows.keys()].sort((a, b) => a - b);

    let html = '<table class="pipe-grid"><thead><tr><th class="sticky">Instruction</th>';
    for (let c = 1; c <= cycles; c++) html += `<th class="${c === cycles ? 'now' : ''}">${c}</th>`;
    html += '</tr></thead><tbody>';
    for (const id of ids) {
      const row = rows.get(id);
      const flushed = [...row.cells.values()].some((x) => x.status === 'flushed');
      html += `<tr class="${flushed ? 'row-flushed' : ''}"><th class="sticky"><span class="pc">${row.pc}</span>${escape(row.asm)}</th>`;
      for (let c = 1; c <= cycles; c++) {
        const cell = row.cells.get(c);
        const now = c === cycles ? ' now' : '';
        if (!cell) { html += `<td class="${now.trim()}"></td>`; continue; }
        const label = cell.status === 'stall' ? `${cell.stage}*` : cell.status === 'flushed' ? '✕' : cell.stage;
        let title = `Cycle ${c}: ${row.asm} in ${cell.stage}`;
        if (cell.waitsFor) title = `Cycle ${c}: stalled, waits for R${cell.waitsFor.reg} from ${cell.waitsFor.asm} (now in ${cell.waitsFor.stage})`;
        else if (cell.blocks) title = `Cycle ${c}: causes a stall, R${cell.blocks.reg} is not written back yet`;
        else if (cell.status === 'flushed') title = `Cycle ${c}: flushed (wrong path)`;
        html += `<td class="c-${cell.status} s-${cell.stage}${cell.blocks ? ' c-cause' : ''}${now}" title="${escape(title)}">${label}</td>`;
      }
      html += '</tr>';
    }
    html += '</tbody></table>';
    this.els.grid.innerHTML = html;
    this.els.grid.scrollLeft = this.els.grid.scrollWidth; // keep the newest cycle in view
  }
}
