// editor.js — the assembly editor: a plain <textarea> with a line-number gutter and a highlight
// layer behind the text. Lines with assembler errors are marked red; the source line of the
// instruction that just ran is marked like the current row of the listing.
// It never changes the text, it only draws around it.

export class Editor {
  /**
   * @param {HTMLTextAreaElement} textarea
   * @param {HTMLElement} gutter    line numbers
   * @param {HTMLElement} backdrop  highlight bands, behind the textarea
   */
  constructor(textarea, gutter, backdrop) {
    this.ta = textarea;
    this.gutter = gutter;
    this.backdrop = backdrop;
    this.errorLines = new Map(); // line number (1-based) -> message
    this.currentLine = null;
    this.lineCount = 0;
    this.ta.addEventListener('input', () => {
      // the text changed, so old error marks may point at the wrong lines
      this.errorLines.clear();
      this.currentLine = null;
      this.refresh();
    });
    this.ta.addEventListener('scroll', () => this.#syncScroll());
    this.ta.addEventListener('keydown', (e) => {
      // Tab inserts spaces instead of leaving the editor
      if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        const { selectionStart: s, selectionEnd: end, value } = this.ta;
        this.ta.value = value.slice(0, s) + '    ' + value.slice(end);
        this.ta.selectionStart = this.ta.selectionEnd = s + 4;
        this.ta.dispatchEvent(new Event('input'));
      }
    });
    this.refresh();
  }

  get value() { return this.ta.value; }
  set value(text) {
    this.ta.value = text;
    this.errorLines.clear();
    this.currentLine = null;
    this.refresh();
  }

  /** errors: [{ line, message }] from assemble(); line 0 means "whole program". */
  setErrors(errors) {
    this.errorLines.clear();
    for (const e of errors) if (e.line > 0 && !this.errorLines.has(e.line)) this.errorLines.set(e.line, e.message);
    this.refresh();
  }

  /** Mark the source line that just ran (null to clear). */
  setCurrentLine(line) {
    this.currentLine = line ?? null;
    this.refresh();
  }

  /** Put the cursor on a line and scroll it into view. */
  goToLine(line) {
    const lines = this.ta.value.split('\n');
    let pos = 0;
    for (let i = 0; i < line - 1 && i < lines.length; i++) pos += lines[i].length + 1;
    this.ta.focus();
    this.ta.setSelectionRange(pos, pos + (lines[line - 1]?.length ?? 0));
    const lh = parseFloat(getComputedStyle(this.ta).lineHeight) || 21;
    this.ta.scrollTop = Math.max(0, (line - 3) * lh);
    this.#syncScroll();
  }

  refresh() {
    const count = this.ta.value.split('\n').length;
    let nums = '';
    let bands = '';
    for (let i = 1; i <= count; i++) {
      const err = this.errorLines.has(i);
      const cls = err ? 'err' : i === this.currentLine ? 'cur' : '';
      const title = err ? ` title="${escape(this.errorLines.get(i))}"` : '';
      nums += `<div class="${cls}"${title}>${i}</div>`;
      bands += `<div class="${cls}"></div>`;
    }
    this.gutter.innerHTML = nums;
    this.backdrop.innerHTML = bands;
    this.lineCount = count;
    this.#syncScroll();
  }

  #syncScroll() {
    this.gutter.scrollTop = this.ta.scrollTop;
    this.backdrop.style.transform = `translate(${-this.ta.scrollLeft}px, ${-this.ta.scrollTop}px)`;
  }
}

function escape(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}
