// isaPage.js — the "ISA reference" page: the spec at a glance, the formats, every instruction,
// pseudo-instructions, and an encoder / decoder that uses the real assembler and decoder.

import { INSTRUCTIONS, decode, disassemble, toHex, IMEM_SIZE, DMEM_SIZE, NUM_REGS, IMM_MIN, IMM_MAX } from '../isa.js';
import { assemble } from '../assembler.js';
import { highlightLine, escapeHtml as esc } from './highlight.js';

// What each instruction does, in words, with one example (encodings from docs/ISA_SPEC.md section 5).
export const INSTRUCTION_INFO = {
  ADD:  { syntax: 'ADD rd, rs, rt',    op: 'rd = rs + rt',                         example: 'ADD R1, R2, R3',  desc: 'Add two registers.' },
  SUB:  { syntax: 'SUB rd, rs, rt',    op: 'rd = rs − rt',                         example: 'SUB R4, R5, R6',  desc: 'Subtract rt from rs.' },
  AND:  { syntax: 'AND rd, rs, rt',    op: 'rd = rs & rt',                         example: 'AND R1, R2, R3',  desc: 'Bitwise AND.' },
  OR:   { syntax: 'OR rd, rs, rt',     op: 'rd = rs | rt',                         example: 'OR R1, R2, R3',   desc: 'Bitwise OR.' },
  XOR:  { syntax: 'XOR rd, rs, rt',    op: 'rd = rs ^ rt',                         example: 'XOR R1, R2, R3',  desc: 'Bitwise exclusive OR.' },
  SLT:  { syntax: 'SLT rd, rs, rt',    op: 'rd = (rs < rt) ? 1 : 0',               example: 'SLT R3, R1, R2',  desc: 'Set if less than (signed).' },
  SLL:  { syntax: 'SLL rd, rs, rt',    op: 'rd = rs << (rt & 15)',                 example: 'SLL R1, R2, R3',  desc: 'Shift left logical.' },
  SRL:  { syntax: 'SRL rd, rs, rt',    op: 'rd = rs >>> (rt & 15)',                example: 'SRL R1, R2, R3',  desc: 'Shift right logical, fills with 0.' },
  ADDI: { syntax: 'ADDI rA, rB, imm',  op: 'rA = rB + signext(imm)',               example: 'ADDI R2, R2, -1', desc: 'Add a 6-bit signed constant.' },
  LW:   { syntax: 'LW rA, imm(rB)',    op: 'rA = DMem[rB + imm]',                  example: 'LW R1, 4(R2)',    desc: 'Load a word from data memory.' },
  SW:   { syntax: 'SW rA, imm(rB)',    op: 'DMem[rB + imm] = rA',                  example: 'SW R1, 4(R2)',    desc: 'Store a word to data memory.' },
  BEQ:  { syntax: 'BEQ rA, rB, label', op: 'if rA == rB: PC = PC + 1 + imm',       example: 'BEQ R1, R2, 3',   desc: 'Branch if equal (PC-relative).' },
  BNE:  { syntax: 'BNE rA, rB, label', op: 'if rA != rB: PC = PC + 1 + imm',       example: 'BNE R2, R0, -3',  desc: 'Branch if not equal (PC-relative).' },
  J:    { syntax: 'J label',           op: 'PC = address',                         example: 'J 5',             desc: 'Jump to an absolute address.' },
  HALT: { syntax: 'HALT',              op: 'stop the CPU',                         example: 'HALT',            desc: 'Stop execution.' },
};

// Bit fields of each format, most significant first: [name, high bit, low bit, css class].
const FIELDS = {
  R: [['opcode', 15, 12, 'f-op'], ['rd', 11, 9, 'f-r1'], ['rs', 8, 6, 'f-r2'], ['rt', 5, 3, 'f-r3'], ['unused', 2, 0, 'f-x']],
  I: [['opcode', 15, 12, 'f-op'], ['rA', 11, 9, 'f-r1'], ['rB', 8, 6, 'f-r2'], ['imm', 5, 0, 'f-imm']],
  J: [['opcode', 15, 12, 'f-op'], ['address', 11, 0, 'f-addr']],
  X: [['opcode', 15, 12, 'f-op'], ['unused', 11, 0, 'f-x']],
};

function fieldsOf(word) {
  const d = decode(word);
  if (d.name === 'HALT' || d.name === 'RESERVED') return FIELDS.X;
  return FIELDS[d.format] ?? FIELDS.X;
}

/** The 16 bits of a word as boxes grouped by field, with the field names and values underneath. */
export function bitsHtml(word, fields = fieldsOf(word), { values = true } = {}) {
  const bits = (word & 0xffff).toString(2).padStart(16, '0');
  return `<div class="bitrow">${fields.map(([name, hi, lo, cls]) => {
    const slice = bits.slice(15 - hi, 16 - lo);
    const n = parseInt(slice, 2);
    let val = '';
    if (values) {
      if (name === 'opcode') val = `${n} → ${decode(word).name}`;
      else if (/^r/.test(name)) val = `R${n}`;
      else if (name === 'imm') val = String(n & 0x20 ? n - 64 : n);
      else if (name === 'address') val = String(n);
    }
    return `<div class="bitfield ${cls}" style="flex:${hi - lo + 1}">
      <div class="bits">${[...slice].map((b) => `<span>${b}</span>`).join('')}</div>
      <div class="bf-name">${name} <i>${hi === lo ? hi : `${hi}–${lo}`}</i></div>
      ${values ? `<div class="bf-val">${esc(val)}</div>` : ''}
    </div>`;
  }).join('')}</div>`;
}

/** Encode one line of assembly. Returns { ok, word, hex, error }. */
export function encodeLine(text) {
  const line = text.trim();
  if (!line) return { ok: false, error: 'Type an instruction, e.g. ADDI R1, R0, 5' };
  const p = assemble(line);
  if (!p.ok) return { ok: false, error: p.errors[0]?.message ?? 'Cannot assemble this line' };
  if (p.listing.length === 0) return { ok: false, error: 'That line has no instruction' };
  const word = p.listing[0].word;
  return { ok: true, word, hex: toHex(word) };
}

/** Decode hex (0x8205, 8205) or binary (0b1000..., or 16 digits of 0/1). Returns { ok, word, asm, error }. */
export function decodeText(text) {
  const t = text.trim().replace(/[\s_]/g, '');
  let word;
  if (/^0b[01]{1,16}$/i.test(t)) word = parseInt(t.slice(2), 2);
  else if (/^[01]{16}$/.test(t)) word = parseInt(t, 2);
  else if (/^(0x)?[0-9a-f]{1,4}$/i.test(t)) word = parseInt(t.replace(/^0x/i, ''), 16);
  else return { ok: false, error: 'Enter a 16-bit word: hex like 0x8205, or 16 binary digits' };
  return { ok: true, word, hex: toHex(word), asm: disassemble(word), name: decode(word).name };
}

export function renderIsaPage(root, { onTry } = {}) {
  const typeName = { R: 'Register', I: 'Immediate', J: 'Jump' };
  const rows = Object.entries(INSTRUCTIONS).map(([name, { opcode, format }]) => {
    const info = INSTRUCTION_INFO[name];
    return `<tr data-format="${format}" data-name="${name}">
      <td class="mono">${opcode.toString(2).padStart(4, '0')}</td>
      <td class="mono">${opcode.toString(16).toUpperCase()}</td>
      <td><b>${name}</b></td>
      <td><span class="pill pill-${format}">${format}</span></td>
      <td class="mono code-cell">${highlightLine(info.syntax)}</td>
      <td class="mono">${esc(info.op)}</td>
      <td class="desc">${esc(info.desc)}</td>
      <td><button type="button" class="link-btn" data-try="${esc(info.example)}" title="Encode ${esc(info.example)}">Try</button></td>
    </tr>`;
  }).join('');

  root.innerHTML = `
  <section class="isa-sec" id="isa-glance">
    <h2>At a glance</h2>
    <div class="glance">
      <div class="g-tile"><b>16-bit</b><span>fixed-length instructions and data words</span></div>
      <div class="g-tile"><b>${NUM_REGS}</b><span>registers R0–R7; R0 is always 0</span></div>
      <div class="g-tile"><b>${IMEM_SIZE}</b><span>words of instruction memory</span></div>
      <div class="g-tile"><b>${DMEM_SIZE}</b><span>words of data memory (separate)</span></div>
      <div class="g-tile"><b>PC + 1</b><span>word-addressed; PC starts at 0</span></div>
      <div class="g-tile"><b>${IMM_MIN}…${IMM_MAX}</b><span>6-bit signed immediates</span></div>
    </div>
    <div class="regs-strip">${Array.from({ length: NUM_REGS }, (_, i) => `<div class="reg-chip${i === 0 ? ' zero' : ''}"><b>R${i}</b><span>${i === 0 ? 'always 0' : 'general'}</span></div>`).join('')}</div>
  </section>

  <section class="isa-sec" id="isa-formats">
    <h2>Instruction formats</h2>
    <p class="muted">Every instruction is exactly 16 bits. Bit 15 is the most significant. The opcode is always the top 4 bits.</p>
    <div class="formats">
      <div class="fmt-card"><div class="fmt-title"><span class="pill pill-R">R</span> Register: ALU operations on two registers</div>${bitsHtml(0, FIELDS.R, { values: false })}</div>
      <div class="fmt-card"><div class="fmt-title"><span class="pill pill-I">I</span> Immediate: ADDI, loads, stores and branches</div>${bitsHtml(0x8000, FIELDS.I, { values: false })}</div>
      <div class="fmt-card"><div class="fmt-title"><span class="pill pill-J">J</span> Jump: J and HALT</div>${bitsHtml(0xd000, FIELDS.J, { values: false })}</div>
    </div>
  </section>

  <section class="isa-sec" id="isa-instr">
    <div class="sec-head">
      <h2>Instructions</h2>
      <div class="filters">
        <div class="seg" role="group" aria-label="Filter by format">
          <button type="button" data-filter="all" aria-pressed="true">All</button>
          <button type="button" data-filter="R" aria-pressed="false">R</button>
          <button type="button" data-filter="I" aria-pressed="false">I</button>
          <button type="button" data-filter="J" aria-pressed="false">J</button>
        </div>
        <input type="search" id="isa-search" placeholder="Search, e.g. branch" aria-label="Search instructions" />
      </div>
    </div>
    <div class="table-wrap">
      <table class="isa-table">
        <thead><tr><th>Opcode</th><th>Hex</th><th>Name</th><th>Type</th><th>Syntax</th><th>Operation</th><th>What it does</th><th></th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    <p class="muted small">Opcode <span class="mono">1111</span> (F) is reserved: executing it stops the CPU with an error.
      Branch offsets count from the next instruction (PC + 1), range −32…+31. Memory addresses must be 0–255.
      Arithmetic is 16-bit two's complement and wraps on overflow.</p>
  </section>

  <section class="isa-sec" id="isa-pseudo">
    <h2>Pseudo-instructions and syntax</h2>
    <div class="three">
      <div class="card flat">
        <h3>Pseudo-instructions</h3>
        <table class="mini"><tbody>
          <tr><td class="mono">${highlightLine('NOP')}</td><td class="mono">${highlightLine('ADD R0, R0, R0')}</td></tr>
          <tr><td class="mono">${highlightLine('MOV rd, rs')}</td><td class="mono">${highlightLine('ADD rd, rs, R0')}</td></tr>
          <tr><td class="mono">${highlightLine('LI rd, imm')}</td><td class="mono">${highlightLine('ADDI rd, R0, imm')}</td></tr>
        </tbody></table>
      </div>
      <div class="card flat">
        <h3>Other comparisons</h3>
        <table class="mini"><tbody>
          <tr><td>a &lt; b</td><td class="mono">${highlightLine('SLT t, a, b')} → ${highlightLine('BNE t, R0, L')}</td></tr>
          <tr><td>a ≥ b</td><td class="mono">${highlightLine('SLT t, a, b')} → ${highlightLine('BEQ t, R0, L')}</td></tr>
          <tr><td>a &gt; b</td><td class="mono">${highlightLine('SLT t, b, a')} → ${highlightLine('BNE t, R0, L')}</td></tr>
          <tr><td>a ≤ b</td><td class="mono">${highlightLine('SLT t, b, a')} → ${highlightLine('BEQ t, R0, L')}</td></tr>
        </tbody></table>
      </div>
      <div class="card flat">
        <h3>Syntax</h3>
        <ul class="tight">
          <li>Labels end with <code>:</code>, comments start with <code>#</code> or <code>;</code></li>
          <li>Numbers: <code>5</code>, <code>-3</code> or <code>0x1F</code>; case does not matter</li>
          <li><code>.data</code> / <code>.text</code> switch sections</li>
          <li><code>nums: .word 4, 7, 1</code> puts values in data memory from address 0</li>
        </ul>
      </div>
    </div>
  </section>

  <section class="isa-sec" id="isa-tool">
    <h2>Encoder / decoder</h2>
    <p class="muted">Uses the project's real assembler and decoder. Press <b>Try</b> on any instruction above to fill it in.</p>
    <div class="tool-grid">
      <div class="card flat">
        <label class="tool-label" for="enc-in">Assembly → machine code</label>
        <input id="enc-in" class="mono-input" value="ADDI R1, R0, 5" spellcheck="false" autocomplete="off" />
        <div id="enc-out" class="tool-out"></div>
      </div>
      <div class="card flat">
        <label class="tool-label" for="dec-in">Machine code → assembly</label>
        <input id="dec-in" class="mono-input" value="0xC43D" spellcheck="false" autocomplete="off" />
        <div id="dec-out" class="tool-out"></div>
      </div>
    </div>
  </section>`;

  // filters and search
  const table = root.querySelector('.isa-table tbody');
  let format = 'all';
  const search = root.querySelector('#isa-search');
  const applyFilter = () => {
    const q = search.value.trim().toLowerCase();
    for (const tr of table.rows) {
      const okFmt = format === 'all' || tr.dataset.format === format;
      const okText = !q || tr.textContent.toLowerCase().includes(q) || (q.startsWith('branch') && /BEQ|BNE|J\b/.test(tr.dataset.name));
      tr.hidden = !(okFmt && okText);
    }
  };
  for (const b of root.querySelectorAll('[data-filter]')) {
    b.addEventListener('click', () => {
      format = b.dataset.filter;
      for (const o of root.querySelectorAll('[data-filter]')) o.setAttribute('aria-pressed', String(o === b));
      applyFilter();
    });
  }
  search.addEventListener('input', applyFilter);

  // encoder / decoder
  const encIn = root.querySelector('#enc-in');
  const decIn = root.querySelector('#dec-in');
  const encOut = root.querySelector('#enc-out');
  const decOut = root.querySelector('#dec-out');
  const runEnc = () => {
    const r = encodeLine(encIn.value);
    encOut.innerHTML = r.ok
      ? `<div class="tool-result"><span class="big mono">${r.hex}</span><button type="button" class="link-btn" data-to-decoder="${r.hex}">Decode it →</button></div>${bitsHtml(r.word)}`
      : `<p class="tool-err">${esc(r.error)}</p>`;
    encIn.classList.toggle('invalid', !r.ok);
  };
  const runDec = () => {
    const r = decodeText(decIn.value);
    decOut.innerHTML = r.ok
      ? `<div class="tool-result"><span class="big mono">${highlightLine(r.asm)}</span>${r.name === 'RESERVED' ? '<span class="pill pill-bad">reserved opcode</span>' : ''}</div>${bitsHtml(r.word)}`
      : `<p class="tool-err">${esc(r.error)}</p>`;
    decIn.classList.toggle('invalid', !r.ok);
  };
  encIn.addEventListener('input', runEnc);
  decIn.addEventListener('input', runDec);
  encOut.addEventListener('click', (e) => {
    const hex = e.target.closest('[data-to-decoder]')?.dataset.toDecoder;
    if (hex) { decIn.value = hex; runDec(); decIn.focus(); }
  });
  root.addEventListener('click', (e) => {
    const ex = e.target.closest('[data-try]')?.dataset.try;
    if (!ex) return;
    encIn.value = ex;
    runEnc();
    onTry?.();
    root.querySelector('#isa-tool').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  runEnc();
  runDec();
}
