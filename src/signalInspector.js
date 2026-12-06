// signalInspector.js — the read-only "Signals" box (O2 V1 stage 9).
// It shows record.signals, the 25 data signals and 13 control signals of the instruction that just
// ran (docs/TRACE_FORMAT.md, docs/DATAPATH.md sections 5 and 6), as a table: signal, value, meaning.
// It only reads and formats: it calculates no signal and never changes the record.
//   signalRows(record)        the rows, as plain objects (tested without a browser)
//   signalTableHtml(record)   the rows as an HTML table, or a short message when there are no signals
//   renderSignals(el, record) puts that HTML into the page

import { SIGNAL_GROUPS } from './datapath.js';
import { toSigned16, toHex } from './isa.js';

// One value as text. null (the signal was not produced this cycle, DATAPATH.md section 11) is "—".
export function formatSignal(value, kind) {
  if (value === null || value === undefined) return '—';
  switch (kind) {
    case 'data': return `${toSigned16(value)} (${toHex(value)})`;           // -1 (0xFFFF)
    case 'bits': return `${value} (0x${value.toString(16).toUpperCase()})`; // 13 (0xD)
    case 'reg': return `${value} (R${value})`;                               // 3 (R3)
    case 'addr': return String(value);                                       // 5, -1: a plain number
    default: return String(value);                                           // true/false, 'imm', 'ADD', ...
  }
}

// The rows for one record: { group, name, key, value, text, meaning }. key is where the value is
// stored (for an alias row, the key it is the same as). No rows when the record has no signals
// (no record yet, a record from before stage 7, a pipelined CPU record).
export function signalRows(record) {
  const signals = record?.signals;
  if (!signals || typeof signals !== 'object') return [];
  const rows = [];
  for (const { group, control, signals: list } of SIGNAL_GROUPS) {
    const source = control ? signals.control : signals; // control is null when the control unit was not reached
    for (const s of list) {
      const key = s.alias ?? s.key;
      const value = source == null ? null : source[key];
      const name = s.alias ? `${s.name} (same as ${nameOf(s.alias)})` : s.name;
      rows.push({ group, name, key, value, text: formatSignal(value, s.kind), meaning: s.meaning });
    }
  }
  return rows;
}

export function signalTableHtml(record) {
  const rows = signalRows(record);
  if (rows.length === 0) {
    return `<p class="muted small">${record ? 'This record has no signals.' : 'Press Step to see the signals of one instruction.'}</p>`;
  }
  let html = '<table class="signals"><thead><tr><th>Signal</th><th>Value</th><th>Meaning</th></tr></thead><tbody>';
  let group = null;
  for (const r of rows) {
    if (r.group !== group) {
      group = r.group;
      html += `<tr class="sig-group"><td colspan="3">${escape(group)}</td></tr>`;
    }
    html += `<tr><td>${escape(r.name)}</td><td${r.value === null || r.value === undefined ? ' class="sig-empty"' : ''}>${escape(r.text)}</td>` +
      `<td class="sig-meaning">${escape(r.meaning)}</td></tr>`;
  }
  return html + '</tbody></table>';
}

export function renderSignals(el, record) {
  el.innerHTML = signalTableHtml(record);
}

function nameOf(key) {
  for (const { signals } of SIGNAL_GROUPS) for (const s of signals) if (s.key === key) return s.name;
  return key;
}

function escape(text) {
  return String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}
