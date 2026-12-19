// editor.js — the assembly editor.
// A plain <textarea> sits on top of a "backdrop" that draws the same text with syntax colours,
// one block per line, plus the line marks: red for assembler errors, yellow for the instruction
// that just ran. The textarea's own text is transparent, so you see the coloured copy behind it
// but still type, select and copy in a normal textarea. A gutter on the left shows line numbers.

import { highlightLine, escapeHtml } from './ui/highlight.js';

export class Editor {
  /**
   * @param {HTMLTextAreaElement} textarea
   * @param {HTMLElement} gutter    line numbers
   * @param {HTMLElement} backdrop  coloured text and line marks, behind the textarea
   * @param {{onChange?: (text:string)=>void, onSubmit?: ()=>void}} [hooks]
   */
  constructor(textarea, gutter, backdrop, hooks = {}) {
    this.ta = textarea;
    this.gutter = gutter;
    this.backdrop = backdrop;
    this.hooks = hooks;
    this.errorLines = new Map(); // line number (1-based) -> message
    this.currentLine = null;

    this.ta.addEventListener('input', () => {
      // the text changed, so old marks may point at the wrong lines
      this.errorLines.clear();
      this.currentLine = null;
      this.refresh();
      this.hooks.onChange?.(this.ta.value);
    });
    this.ta.addEventListener('scroll', () => this.#syncScroll());
    this.ta.addEventListener('keydown', (e) => this.#onKey(e));
    this.refresh();
  }

  get value() { return this.ta.value; }
  set value(text) {
    this.ta.value = text;
    this.errorLines.clear();
    this.currentLine = null;
    this.ta.scrollTop = 0;
    this.refresh();
  }

  /** errors: [{ line, message }] from assemble(); line 0 means "whole program". */
  setErrors(errors) {
    this.errorLines.clear();
    for (const e of errors) if (e.line > 0 && !this.errorLines.has(e.line)) this.errorLines.set(e.line, e.message);
    this.refresh();
  }

  /** Mark the source line that just ran (null to clear) and keep it in view. */
  setCurrentLine(line) {
    this.currentLine = line ?? null;
    this.refresh();
    if (this.currentLine) this.#scrollIntoView(this.currentLine);
  }

  /** Put the cursor on a line, select it and scroll it into view. */
  goToLine(line) {
    const lines = this.ta.value.split('\n');
    let pos = 0;
    for (let i = 0; i < line - 1 && i < lines.length; i++) pos += lines[i].length + 1;
    this.ta.focus();
    this.ta.setSelectionRange(pos, pos + (lines[line - 1]?.length ?? 0));
    this.#scrollIntoView(line, true);
  }

  refresh() {
    const lines = this.ta.value.split('\n');
    let nums = '';
    let body = '';
    lines.forEach((text, i) => {
      const n = i + 1;
      const err = this.errorLines.has(n);
      const cls = err ? 'err' : n === this.currentLine ? 'cur' : '';
      const title = err ? ` title="${escapeHtml(this.errorLines.get(n))}"` : '';
      nums += `<div class="${cls}"${title}>${n}</div>`;
      body += `<div class="${cls}">${highlightLine(text) || ' '}</div>`;
    });
    this.gutter.innerHTML = nums;
    this.backdrop.innerHTML = body;
    this.#syncScroll();
  }

  // ---------------- keys ----------------

  #onKey(e) {
    const ta = this.ta;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key === 'Enter') {              // Ctrl+Enter: assemble
      e.preventDefault();
      this.hooks.onSubmit?.();
    } else if (e.key === 'Tab' && !mod) {        // Tab / Shift+Tab: indent, unindent
      e.preventDefault();
      if (e.shiftKey) this.#editLines((l) => l.replace(/^ {1,4}/, ''));
      else if (ta.selectionStart !== ta.selectionEnd && ta.value.slice(ta.selectionStart, ta.selectionEnd).includes('\n')) this.#editLines((l) => '    ' + l);
      else this.#insert('    ');
    } else if (mod && e.key === '/') {           // Ctrl+/: comment or uncomment the lines
      e.preventDefault();
      const lines = this.#selectedLines().text.split('\n');
      const allCommented = lines.every((l) => /^\s*#/.test(l) || l.trim() === '');
      this.#editLines((l) => (allCommented ? l.replace(/^(\s*)# ?/, '$1') : l.trim() === '' ? l : '# ' + l));
    } else if (e.key === 'Enter' && !mod && !e.shiftKey && !e.altKey) { // keep the indentation
      const start = ta.value.lastIndexOf('\n', ta.selectionStart - 1) + 1;
      const indent = /^\s*/.exec(ta.value.slice(start, ta.selectionStart))[0];
      const label = /^[A-Za-z_]\w*:\s*/.exec(ta.value.slice(start, ta.selectionStart));
      const pad = label ? ' '.repeat(label[0].length) : indent;
      if (pad) { e.preventDefault(); this.#insert('\n' + pad); }
    }
  }

  #insert(text) {
    const { selectionStart: s, selectionEnd: end } = this.ta;
    this.ta.setRangeText(text, s, end, 'end');
    this.ta.dispatchEvent(new Event('input'));
  }

  #selectedLines() {
    const v = this.ta.value;
    const start = v.lastIndexOf('\n', this.ta.selectionStart - 1) + 1;
    let end = v.indexOf('\n', this.ta.selectionEnd - (this.ta.selectionEnd > this.ta.selectionStart ? 1 : 0));
    if (end < 0) end = v.length;
    return { start, end, text: v.slice(start, end) };
  }

  #editLines(fn) {
    const { start, end, text } = this.#selectedLines();
    const next = text.split('\n').map(fn).join('\n');
    this.ta.setRangeText(next, start, end, 'select');
    this.ta.dispatchEvent(new Event('input'));
  }

  // ---------------- scrolling ----------------

  #lineHeight() {
    return parseFloat(getComputedStyle(this.ta).lineHeight) || 21;
  }

  #scrollIntoView(line, center = false) {
    const lh = this.#lineHeight();
    const top = (line - 1) * lh;
    const view = this.ta.clientHeight - 24;
    if (center || top < this.ta.scrollTop || top + lh > this.ta.scrollTop + view) {
      this.ta.scrollTop = Math.max(0, top - view / 2);
    }
    this.#syncScroll();
  }

  #syncScroll() {
    this.gutter.scrollTop = this.ta.scrollTop;
    this.backdrop.style.transform = `translate(${-this.ta.scrollLeft}px, ${-this.ta.scrollTop}px)`;
  }
}
