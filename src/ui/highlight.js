// highlight.js — colours SimpleISA assembly for the editor and the code samples.
// highlightLine(text) returns HTML for one line: every character of the input is kept, in order,
// only wrapped in <span class="tok-..."> tags, so the coloured text lines up with the textarea.

import { INSTRUCTIONS, PSEUDO_INSTRUCTIONS } from '../isa.js';

const MNEMONICS = new Set([...Object.keys(INSTRUCTIONS), ...PSEUDO_INSTRUCTIONS]);

/** Split one line into tokens: { type, text }. Types: comment, label, op, reg, num, dir, ident, punct, space. */
export function tokenize(line) {
  const tokens = [];
  let rest = line;
  const hash = rest.search(/[#;]/); // comments start with # or ;
  let comment = '';
  if (hash >= 0) { comment = rest.slice(hash); rest = rest.slice(0, hash); }

  const re = /(\s+)|([A-Za-z_][A-Za-z0-9_]*\s*:)|(\.[A-Za-z]+)|(-?0x[0-9A-Fa-f]+|-?\d+)|([A-Za-z_][A-Za-z0-9_]*)|([^\sA-Za-z0-9_.#-]+|[-.])/gy;
  let m;
  let seenOp = false;
  while (re.lastIndex < rest.length && (m = re.exec(rest))) {
    const [text, space, label, dir, num, word] = m;
    if (space) tokens.push({ type: 'space', text });
    else if (label) tokens.push({ type: 'label', text });
    else if (dir) tokens.push({ type: 'dir', text });
    else if (num) tokens.push({ type: 'num', text });
    else if (word) {
      if (/^R[0-7]$/i.test(word)) tokens.push({ type: 'reg', text });
      else if (!seenOp && MNEMONICS.has(word.toUpperCase())) { tokens.push({ type: 'op', text }); seenOp = true; }
      else tokens.push({ type: 'ident', text });
    } else tokens.push({ type: 'punct', text });
  }
  if (re.lastIndex < rest.length) tokens.push({ type: 'punct', text: rest.slice(re.lastIndex) });
  if (comment) tokens.push({ type: 'comment', text: comment });
  return tokens;
}

export function highlightLine(line) {
  return tokenize(line)
    .map((t) => (t.type === 'space' || t.type === 'punct' ? escapeHtml(t.text) : `<span class="tok-${t.type}">${escapeHtml(t.text)}</span>`))
    .join('');
}

export function highlight(text) {
  return text.split('\n').map(highlightLine).join('\n');
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
