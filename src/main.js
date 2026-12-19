// main.js — connects the web page to the modules.
//
// The page has six views (start page, single-cycle, pipelined, compare, ISA reference, about),
// chosen by the URL hash (#single, #pipeline, ...), so Back works and every view can be linked.
// Assemble -> create both CPUs -> Step / Back / Auto-play / Run / Reset -> draw what happened.
// One editor is shared by the two simulator views; it is moved into whichever one is open.

import { assemble } from './assembler.js';
import { SingleCycleCPU } from './singleCycle.js';
import { Visualizer } from './visualizer.js';
import { PipelinedCPU } from './pipeline.js';
import { PipelineView } from './pipelineView.js';
import { compare } from './compare.js';
import { toSigned16, toHex } from './isa.js';
import { renderSignals } from './signalInspector.js';
import { Editor } from './editor.js';
import { highlight, escapeHtml } from './ui/highlight.js';
import { renderIsaPage } from './ui/isaPage.js';
import { renderAboutPage } from './ui/aboutPage.js';
import { renderCompare, renderClock } from './ui/compareView.js';
import { startHeroAnimation } from './ui/heroAnim.js';

const $ = (id) => document.getElementById(id);
const EXAMPLES = ['sum.asm', 'fibonacci.asm', 'array.asm'];
const NEW_PROGRAM = '# my program\n\n        LI   R1, 5\n        HALT\n';
const STORE = {
  get(key, fallback = null) { try { return localStorage.getItem('simpleisa.' + key) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem('simpleisa.' + key, value); } catch { /* private mode: not saved */ } },
};

let program = null;     // output of assemble()
let cpu = null;         // the single-cycle CPU
let lastRecord = null;  // trace record of the last single-cycle instruction
let busy = false;       // a datapath animation is running
let autoPlaying = false;
let pipe = null;        // the pipelined CPU (runs the same program on its own)
let pipeTimer = null;   // pipeline auto-play interval
let numFmt = STORE.get('numfmt', 'dec'); // 'dec' | 'hex'
let comparedFor = null; // the source text the comparison was last run for
let memoryOpenFor = null; // 'single' | 'pipeline' while the memory dialog is open
const exampleText = {}; // name -> text, filled as examples are fetched

const editor = new Editor($('source'), $('gutter'), $('backdrop'), {
  onChange: onEditorChange,
  onSubmit: () => assembleSource(),
});
const errorsEl = $('errors');
const statusEl = $('status');
const tbody = document.querySelector('#listing tbody');
const viz = new Visualizer($('datapath'), $('caption'), highlightStep);
const pipeView = new PipelineView({ stages: $('pipe-stages'), events: $('pipe-events'), grid: $('pipe-grid') });

// ---------------- buttons ----------------

$('example').addEventListener('change', () => { if ($('example').value) loadExample($('example').value); });
$('assemble-btn').addEventListener('click', () => assembleSource());
$('step-btn').addEventListener('click', () => { stopAutoPlay(); stepAnimated(); });
$('back-btn').addEventListener('click', stepBack);
$('auto-btn').addEventListener('click', toggleAutoPlay);
$('run-btn').addEventListener('click', runToEnd);
$('reset-btn').addEventListener('click', reset);
$('prev-btn').addEventListener('click', () => { stopAutoPlay(); viz.prev(); });
$('next-btn').addEventListener('click', () => { stopAutoPlay(); viz.next(); });
$('replay-btn').addEventListener('click', async () => {
  if (!lastRecord || busy) return;
  stopAutoPlay();
  busy = true;
  await viz.replay();
  busy = false;
});
$('speed').addEventListener('change', (e) => { viz.setSpeed(e.target.value); $('pipe-speed').value = e.target.value; });
$('pipe-speed').addEventListener('change', (e) => {
  $('speed').value = e.target.value;
  viz.setSpeed(e.target.value);
  if (pipeTimer) { stopPipeAuto(); togglePipeAuto(); } // restart at the new speed
});

$('pipe-step-btn').addEventListener('click', () => { stopPipeAuto(); pipeStep(); });
$('pipe-back-btn').addEventListener('click', pipeBack);
$('pipe-auto-btn').addEventListener('click', togglePipeAuto);
$('pipe-run-btn').addEventListener('click', pipeRun);
$('pipe-reset-btn').addEventListener('click', pipeReset);
$('compare-btn').addEventListener('click', () => compareAll());

$('new-btn').addEventListener('click', newProgram);
$('open-btn').addEventListener('click', () => $('file-input').click());
$('file-input').addEventListener('change', openFile);
$('save-btn').addEventListener('click', saveFile);
$('share-btn').addEventListener('click', shareLink);

$('theme-btn').addEventListener('click', toggleTheme);
$('shortcuts-btn').addEventListener('click', () => openDialog($('shortcuts-dialog')));
for (const d of document.querySelectorAll('dialog')) {
  d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
}
for (const b of document.querySelectorAll('[data-open-memory]')) b.addEventListener('click', () => openMemory(b.dataset.openMemory));
for (const b of document.querySelectorAll('[data-numfmt]')) b.addEventListener('click', () => setNumFmt(b.dataset.numfmt));
for (const b of document.querySelectorAll('[data-load-example]')) b.addEventListener('click', () => loadExample(b.dataset.loadExample, { toast: true }));
for (const h of document.querySelectorAll('[data-hint]')) {
  if (STORE.get('hint.' + h.dataset.hint) === 'hidden') h.hidden = true;
  h.querySelector('.hint-close').addEventListener('click', () => { h.hidden = true; STORE.set('hint.' + h.dataset.hint, 'hidden'); });
}
document.querySelector('.subnav').addEventListener('click', (e) => {
  const id = e.target.closest('[data-scroll]')?.dataset.scroll;
  if (id) $(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
});
setNumFmt(numFmt);
renderClock($('clock-viz'));

// ---------------- views (routes) ----------------

const ROUTES = ['home', 'single', 'pipeline', 'compare', 'isa', 'about'];
const TITLES = { home: 'SimpleISA', single: 'Single-cycle · SimpleISA', pipeline: 'Pipelined · SimpleISA', compare: 'Compare · SimpleISA', isa: 'ISA reference · SimpleISA', about: 'About · SimpleISA' };
const rendered = new Set(); // views drawn once on first visit

function currentRoute() {
  const r = location.hash.slice(1);
  return ROUTES.includes(r) ? r : 'home';
}

function applyRoute() {
  const route = currentRoute();
  if (route !== 'single') stopAutoPlay();
  if (route !== 'pipeline') stopPipeAuto();
  document.body.dataset.route = route;
  document.title = TITLES[route];
  for (const v of document.querySelectorAll('[data-view]')) v.hidden = v.dataset.view !== route;
  for (const a of document.querySelectorAll('[data-route-link]')) {
    const on = a.dataset.routeLink === route;
    a.classList.toggle('active', on);
    if (on) { a.setAttribute('aria-current', 'page'); a.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); } else a.removeAttribute('aria-current');
  }
  const slot = document.querySelector(`[data-editor-slot="${route}"]`);
  if (slot && !slot.contains($('editor-card'))) {
    slot.appendChild($('editor-card'));
    editor.refresh();
  }
  if (route === 'isa' && !rendered.has('isa')) { rendered.add('isa'); renderIsaPage($('isa-content')); }
  if (route === 'about' && !rendered.has('about')) { rendered.add('about'); renderAboutPage($('about-content')); }
  if (route === 'compare' && comparedFor !== editor.value) compareAll();
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', applyRoute);
applyRoute();
start();

// ---------------- start-up: which program to show first ----------------

async function start() {
  const shared = readSharedCode();
  const draft = STORE.get('draft');
  const draftExample = STORE.get('draft.example', '');
  if (shared !== null) {
    setSource(shared, '');
    saveDraft();
    toast('Loaded the shared program');
    assembleSource({ quiet: true });
  } else if (draft !== null && draftExample === '') {
    setSource(draft, '');
    assembleSource({ quiet: true });
  } else {
    await loadExample(EXAMPLES.includes(draftExample) ? draftExample : 'sum.asm');
  }
  // the start page: the example program and the live pipeline picture
  try {
    const sum = await fetchExample('sum.asm');
    $('home-sample').innerHTML = highlight(sum.trimEnd());
    const p = assemble(sum);
    if (p.ok) startHeroAnimation($('hero-grid'), $('hero-cycle'), p);
  } catch { /* the start page still works without them */ }
}

// ---------------- the program in the editor ----------------

function setSource(text, exampleName) {
  editor.value = text;
  $('example').value = exampleName;
  $('editor-info').textContent = exampleName ? `Example program · ${exampleName}` : 'Your program · saved in this browser';
}

let saveTimer = null;
function onEditorChange() {
  if ($('example').value !== '') {
    $('example').value = '';
    $('editor-info').textContent = 'Your program · saved in this browser';
  }
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveDraft, 400);
  // the CPUs still hold the old program until Assemble is pressed again
  if (program) $('editor-info').textContent = 'Changed · press Assemble to run the new code';
}

function saveDraft() {
  STORE.set('draft', editor.value);
  STORE.set('draft.example', $('example').value);
}

async function loadExample(name, { toast: say = false } = {}) {
  try {
    setSource(await fetchExample(name), name);
  } catch {
    setSource(`# could not load programs/${name}\n# open the page through a web server (Live Server or python -m http.server)\n`, name);
  }
  saveDraft();
  assembleSource({ quiet: true });
  if (say) toast(`Loaded ${name}`);
}

async function fetchExample(name) {
  if (!(name in exampleText)) {
    const res = await fetch(`programs/${name}`);
    if (!res.ok) throw new Error(`programs/${name}: ${res.status}`);
    exampleText[name] = await res.text();
  }
  return exampleText[name];
}

function newProgram() {
  if ($('example').value === '' && editor.value.trim() && !confirm('Replace your program with a new empty one?')) return;
  setSource(NEW_PROGRAM, '');
  saveDraft();
  assembleSource({ quiet: true });
  $('source').focus();
}

async function openFile(e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  if (file.size > 200_000) { toast('That file is too big for an assembly program', 'bad'); return; }
  setSource(await file.text(), '');
  saveDraft();
  assembleSource();
  toast(`Opened ${file.name}`);
}

function saveFile() {
  const name = ($('example').value || 'program.asm');
  const url = URL.createObjectURL(new Blob([editor.value], { type: 'text/plain' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast(`Downloaded ${name}`);
}

// A share link carries the program in the address: ?code=<base64url>#single
async function shareLink() {
  const bytes = new TextEncoder().encode(editor.value);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  const code = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const url = `${location.origin}${location.pathname}?code=${code}#${currentRoute()}`;
  try {
    await navigator.clipboard.writeText(url);
    toast('Link copied. Anyone who opens it gets this program.');
  } catch {
    prompt('Copy this link:', url);
  }
}

function readSharedCode() {
  const code = new URLSearchParams(location.search).get('code');
  if (!code) return null;
  history.replaceState(null, '', location.pathname + location.hash); // keep the address short afterwards
  try {
    const bin = atob(code.replace(/-/g, '+').replace(/_/g, '/'));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch {
    toast('That share link is broken', 'bad');
    return null;
  }
}

// ---------------- assemble ----------------

function assembleSource({ quiet = false } = {}) {
  stopAutoPlay();
  stopPipeAuto();
  program = assemble(editor.value);
  errorsEl.innerHTML = '';
  cpu = null;
  pipe = null;
  lastRecord = null;
  viz.clear();
  pipeView.reset();
  editor.setErrors(program.ok ? [] : program.errors);
  editor.setCurrentLine(null);
  comparedFor = null;

  if (!program.ok) {
    for (const e of program.errors) {
      const div = document.createElement(e.line > 0 ? 'button' : 'div');
      div.className = 'error';
      div.innerHTML = e.line > 0 ? `<b>Line ${e.line}</b> ${escapeHtml(e.message)}` : escapeHtml(e.message);
      if (e.line > 0) {
        div.type = 'button';
        div.title = 'Go to this line';
        div.addEventListener('click', () => editor.goToLine(e.line));
      }
      errorsEl.appendChild(div);
    }
    const msg = `${program.errors.length} error${program.errors.length === 1 ? '' : 's'}: fix and assemble again`;
    setStatus(statusEl, msg, 'bad');
    setStatus($('pipe-status'), msg, 'bad');
    $('editor-info').textContent = msg;
    for (const id of ['steps', 'signals', 'regs', 'dmem', 'pipe-regs']) $(id).innerHTML = '';
    $('pipe-dmem').innerHTML = '';
    $('single-stats').innerHTML = '';
    $('pipe-stats').innerHTML = '';
    tbody.innerHTML = '';
    $('cycle-title').textContent = '';
    updateButtons();
    return;
  }

  cpu = new SingleCycleCPU(program);
  pipe = new PipelinedCPU(program);
  $('editor-info').textContent = `Assembled · ${program.code.length} instruction${program.code.length === 1 ? '' : 's'}${program.data?.length ? `, ${program.data.length} data words` : ''}`;
  if (!quiet) toast('Assembled. Press Step to run it.', 'good');
  renderListing();
  render();
  renderPipe();
}

// ---------------- single-cycle actions ----------------

// One instruction, animated. Pressing Step again while it animates skips to the next one.
let animation = 0;
async function stepAnimated() {
  if (!cpu || cpu.halted) return;
  const id = ++animation;
  busy = true;
  lastRecord = cpu.step();
  render();
  await viz.play(lastRecord); // a newer play() cancels this one
  if (id === animation) busy = false;
}

// Back one instruction: the CPU is deterministic, so run it again from reset up to the cycle before.
function stepBack() {
  if (!cpu || cpu.cycle === 0) return;
  stopAutoPlay();
  viz.clear(); // cancels an animation that is still running
  busy = false;
  const target = cpu.cycle - 1;
  cpu.reset();
  lastRecord = null;
  while (cpu.cycle < target) lastRecord = cpu.step();
  render();
  if (lastRecord) viz.show(lastRecord);
}

async function toggleAutoPlay() {
  if (autoPlaying) return stopAutoPlay();
  if (!cpu || cpu.halted) return;
  autoPlaying = true;
  $('auto-btn').textContent = 'Pause';
  $('auto-btn').classList.add('on');
  while (autoPlaying && cpu && !cpu.halted) {
    if (!busy) await stepAnimated();
    else await new Promise((r) => setTimeout(r, 50));
  }
  stopAutoPlay();
}

function stopAutoPlay() {
  autoPlaying = false;
  $('auto-btn').textContent = 'Auto-play';
  $('auto-btn').classList.remove('on');
}

function runToEnd() {
  if (!cpu || cpu.halted) return;
  stopAutoPlay();
  viz.clear();
  const { trace } = cpu.run();
  lastRecord = trace.at(-1) ?? lastRecord;
  busy = false;
  render();
  if (lastRecord) viz.show(lastRecord);
}

function reset() {
  if (!cpu) return;
  stopAutoPlay();
  cpu.reset();
  lastRecord = null;
  busy = false;
  viz.clear();
  render();
}

// ---------------- drawing the single-cycle view ----------------

function renderListing() {
  tbody.innerHTML = '';
  for (const row of program.listing) {
    const tr = document.createElement('tr');
    tr.dataset.addr = row.address;
    tr.innerHTML = `<td>${row.address}</td><td>${highlight(row.source)}</td><td>${row.hex}</td><td>${row.binary}</td>`;
    tr.title = `Line ${row.line}: click to show it in the editor`;
    tr.addEventListener('click', () => editor.goToLine(row.line));
    tbody.appendChild(tr);
  }
  if (program.listing.length === 0) tbody.innerHTML = '<tr><td colspan="4" class="muted">No instructions.</td></tr>';
}

function render() {
  const s = cpu.state();

  // status line
  if (s.error) {
    setStatus(statusEl, `Stopped with an error after ${s.cycle} cycle(s): ${s.error}`, 'bad');
  } else if (s.halted) {
    const st = cpu.stats();
    setStatus(statusEl, `HALT · finished in ${st.cycles} cycles, ${st.instructions} instructions, CPI ${st.cpi}`, 'good');
  } else if (s.cycle === 0) {
    setStatus(statusEl, `Ready · ${program.code.length} instructions loaded · PC = 0`, '');
  } else {
    setStatus(statusEl, `Cycle ${s.cycle} · next PC = ${s.pc}`, 'run');
  }

  // the instruction that just ran, in the listing and in the editor
  for (const tr of tbody.querySelectorAll('tr')) {
    tr.classList.toggle('current', lastRecord !== null && Number(tr.dataset.addr) === lastRecord.pc);
    tr.classList.toggle('next', !s.halted && Number(tr.dataset.addr) === s.pc);
  }
  const current = tbody.querySelector('tr.current') ?? tbody.querySelector('tr.next');
  const wrap = tbody.closest('.table-wrap');
  if (current && wrap) wrap.scrollTop = current.offsetTop - wrap.clientHeight / 2;
  editor.setCurrentLine(lastRecord ? program.listing.find((r) => r.address === lastRecord.pc)?.line : null);

  // steps of the last cycle
  const steps = $('steps');
  steps.innerHTML = '';
  if (lastRecord) {
    $('cycle-title').textContent = `· cycle ${lastRecord.cycle}: ${lastRecord.asm ?? ''}`;
    for (const step of lastRecord.steps) {
      const li = document.createElement('li');
      const unit = document.createElement('span');
      unit.className = 'unit';
      unit.textContent = step.unit;
      const text = document.createElement('span');
      text.textContent = step.caption;
      li.append(unit, text);
      steps.appendChild(li);
    }
  } else {
    $('cycle-title').textContent = '';
    steps.innerHTML = '<li class="muted">Press Step to run one instruction.</li>';
  }

  // signals of the last cycle (read-only; empty message when there is no record)
  renderSignals($('signals'), lastRecord);

  // registers and data memory 0..15
  const changedReg = lastRecord?.changes.reg?.index;
  $('regs').innerHTML = s.regs.map((v, i) => cell(`R${i}`, v, i === changedReg)).join('');
  const changedMem = lastRecord?.changes.mem?.address;
  $('dmem').innerHTML = s.dmem.slice(0, 16).map((v, i) => cell(`[${i}]`, v, i === changedMem)).join('');

  const st = cpu.stats();
  $('single-stats').innerHTML = stat('Cycle', s.cycle) + stat('PC', s.pc) + stat('Instructions', st.instructions) + stat('CPI', st.instructions ? st.cpi.toFixed(2) : '—');
  if (memoryOpenFor === 'single') renderMemoryTable();
  updateButtons();
}

// ---------------- pipelined CPU panel ----------------

function renderPipe() {
  const s = pipe.state();
  const st = pipe.stats();
  const el = $('pipe-status');
  if (s.error) setStatus(el, `Stopped with an error at cycle ${s.cycle}: ${s.error}`, 'bad');
  else if (s.halted) setStatus(el, `HALT · ${st.cycles} cycles, ${st.instructions} instructions, CPI ${st.cpi.toFixed(2)}`, 'good');
  else if (s.cycle === 0) setStatus(el, `Ready · ${program.code.length} instructions loaded`, '');
  else setStatus(el, `Cycle ${s.cycle} · next fetch PC = ${s.pc}`, 'run');

  const last = pipeView.history.at(-1);
  const changed = last?.changes.reg?.index;
  $('pipe-regs').innerHTML = s.regs.map((v, i) => cell(`R${i}`, v, i === changed)).join('');
  const changedMem = last?.changes.mem?.address;
  $('pipe-dmem').innerHTML = s.dmem.slice(0, 16).map((v, i) => cell(`[${i}]`, v, i === changedMem)).join('');
  $('pipe-stats').innerHTML = stat('Cycle', s.cycle) + stat('Completed', st.instructions) + stat('Stalls', st.stalls, st.stalls ? 'stall' : '')
    + stat('Flushes', st.flushes, st.flushes ? 'flush' : '') + stat('CPI', st.instructions ? st.cpi.toFixed(2) : '—');
  if (memoryOpenFor === 'pipeline') renderMemoryTable();
  updateButtons();
}

function pipeStep() {
  if (!pipe || pipe.halted) return;
  pipeView.add([pipe.step()], { animate: true });
  renderPipe();
}

function pipeBack() {
  if (!pipe || pipe.cycle === 0) return;
  stopPipeAuto();
  const target = pipe.cycle - 1;
  pipe.reset();
  pipeView.reset();
  const records = [];
  while (pipe.cycle < target) records.push(pipe.step());
  pipeView.add(records);
  renderPipe();
}

function pipeRun() {
  stopPipeAuto();
  if (!pipe || pipe.halted) return;
  pipeView.add(pipe.run().trace);
  renderPipe();
}

function pipeReset() {
  stopPipeAuto();
  if (!pipe) return;
  pipe.reset();
  pipeView.reset();
  renderPipe();
}

function togglePipeAuto() {
  if (pipeTimer) return stopPipeAuto();
  if (!pipe || pipe.halted) return;
  $('pipe-auto-btn').textContent = 'Pause';
  $('pipe-auto-btn').classList.add('on');
  const ms = { slow: 1400, normal: 800, fast: 350 }[$('pipe-speed').value] ?? 800;
  pipeStep();
  pipeTimer = setInterval(() => {
    pipeStep();
    if (!pipe || pipe.halted) stopPipeAuto();
  }, ms);
  if (pipe.halted) stopPipeAuto();
}

function stopPipeAuto() {
  clearInterval(pipeTimer);
  pipeTimer = null;
  $('pipe-auto-btn').textContent = 'Auto-play';
  $('pipe-auto-btn').classList.remove('on');
}

function updateButtons() {
  const sDone = !cpu || cpu.halted;
  $('step-btn').disabled = sDone;
  $('run-btn').disabled = sDone;
  $('auto-btn').disabled = sDone && !autoPlaying;
  $('back-btn').disabled = !cpu || cpu.cycle === 0;
  $('reset-btn').disabled = !cpu || cpu.cycle === 0;
  const pDone = !pipe || pipe.halted;
  $('pipe-step-btn').disabled = pDone;
  $('pipe-run-btn').disabled = pDone;
  $('pipe-auto-btn').disabled = pDone && !pipeTimer;
  $('pipe-back-btn').disabled = !pipe || pipe.cycle === 0;
  $('pipe-reset-btn').disabled = !pipe || pipe.cycle === 0;
}

// ---------------- comparison ----------------

async function compareAll() {
  const out = $('compare-out');
  out.innerHTML = '<p class="muted">Running both CPUs…</p>';
  const rows = [];
  for (const name of EXAMPLES) {
    try {
      const p = assemble(await fetchExample(name));
      if (p.ok) rows.push({ name, ...compare(p) });
    } catch { /* example not reachable: skip it */ }
  }
  // also the program in the editor, if it assembles and is not one of the examples
  const mine = assemble(editor.value);
  if (mine.ok && mine.code.length && !EXAMPLES.some((n) => exampleText[n]?.trim() === editor.value.trim())) {
    rows.push({ name: 'your program', ...compare(mine) });
  }
  comparedFor = editor.value;
  renderCompare(out, rows);
}

// ---------------- memory viewer (all 256 words) ----------------

function openMemory(which) {
  memoryOpenFor = which;
  renderMemoryTable();
  const d = $('memory-dialog');
  d.addEventListener('close', () => { memoryOpenFor = null; }, { once: true });
  openDialog(d);
}

function renderMemoryTable() {
  const which = memoryOpenFor;
  const machine = which === 'pipeline' ? pipe : cpu;
  $('mem-title').textContent = `Data memory · ${which === 'pipeline' ? 'pipelined' : 'single-cycle'} CPU`;
  if (!machine) { $('mem-sub').textContent = 'Assemble a program first.'; $('mem-table').innerHTML = ''; return; }
  const dmem = machine.state().dmem;
  const changed = which === 'pipeline' ? pipeView.history.at(-1)?.changes.mem?.address : lastRecord?.changes.mem?.address;
  const used = dmem.filter((v) => v !== 0).length;
  $('mem-sub').textContent = `256 words, address = row + column. ${used} non-zero. Showing ${numFmt === 'hex' ? 'hex' : 'signed decimal'}; switch with Dec / Hex.`;
  let html = '<table class="mem-table"><thead><tr><th></th>';
  for (let c = 0; c < 16; c++) html += `<th>+${c.toString(16).toUpperCase()}</th>`;
  html += '</tr></thead><tbody>';
  for (let r = 0; r < 16; r++) {
    html += `<tr><th>${r * 16}</th>`;
    for (let c = 0; c < 16; c++) {
      const a = r * 16 + c;
      const v = dmem[a];
      const cls = a === changed ? 'changed' : v !== 0 ? 'nz' : '';
      html += `<td class="${cls}" title="DMem[${a}] = ${toSigned16(v)} (${toHex(v)})">${fmt(v)}</td>`;
    }
    html += '</tr>';
  }
  $('mem-table').innerHTML = html + '</tbody></table>';
}

// ---------------- small helpers ----------------

function fmt(v) {
  return numFmt === 'hex' ? toHex(v) : String(toSigned16(v));
}

function cell(label, value, changed) {
  return `<div class="cell${changed ? ' changed' : ''}${value !== 0 ? ' nz' : ''}"><span>${label}</span><b>${fmt(value)}</b></div>`;
}

function stat(label, value, cls = '') {
  return `<div class="stat ${cls}"><span>${label}</span><b>${value}</b></div>`;
}

function setStatus(el, text, kind) {
  el.textContent = text;
  el.className = 'status' + (kind ? ' ' + kind : '');
}

function setNumFmt(f) {
  numFmt = f === 'hex' ? 'hex' : 'dec';
  STORE.set('numfmt', numFmt);
  for (const b of document.querySelectorAll('[data-numfmt]')) b.setAttribute('aria-pressed', String(b.dataset.numfmt === numFmt));
  if (cpu) render();
  if (pipe) renderPipe();
  if (memoryOpenFor) renderMemoryTable();
}

function toggleTheme() {
  const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  STORE.set('theme', next);
}

function openDialog(d) {
  if (!d.open) d.showModal();
}

// Keep the "This cycle" list in sync with the animation.
function highlightStep(index) {
  $('steps').querySelectorAll('li').forEach((li, i) => li.classList.toggle('active', i === index));
}

function toast(text, kind = '') {
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.textContent = text;
  $('toasts').appendChild(t);
  setTimeout(() => t.classList.add('out'), 2600);
  setTimeout(() => t.remove(), 3000);
}

// Hover / focus tooltips for chart bars (elements with data-tip).
const tip = Object.assign(document.createElement('div'), { className: 'tooltip', role: 'tooltip' });
document.body.appendChild(tip);
function showTip(target, x, y) {
  tip.textContent = target.dataset.tip;
  tip.classList.add('on');
  const r = tip.getBoundingClientRect();
  tip.style.left = `${Math.min(window.innerWidth - r.width - 8, Math.max(8, x - r.width / 2))}px`;
  tip.style.top = `${Math.max(8, y - r.height - 12)}px`;
}
document.addEventListener('pointermove', (e) => {
  const t = e.target.closest?.('[data-tip]');
  if (t) showTip(t, e.clientX, e.clientY); else tip.classList.remove('on');
});
document.addEventListener('focusin', (e) => {
  const t = e.target.closest?.('[data-tip]');
  if (t) { const r = t.getBoundingClientRect(); showTip(t, r.left + r.width / 2, r.top); } else tip.classList.remove('on');
});
window.addEventListener('scroll', () => tip.classList.remove('on'), { passive: true });

// ---------------- keyboard ----------------
// Ignored while typing in the editor or a form field (Ctrl+Enter is handled by the editor itself).

document.addEventListener('keydown', (e) => {
  if (e.target.closest('textarea, input, select') || e.ctrlKey || e.metaKey || e.altKey) return;
  if (document.querySelector('dialog[open]')) return;
  const route = currentRoute();
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const go = { 1: 'single', 2: 'pipeline', 3: 'compare', 4: 'isa', 5: 'about', h: 'home' }[key];
  if (go) { location.hash = go; return; }
  if (key === '?') { openDialog($('shortcuts-dialog')); return; }
  if (key === 't') { toggleTheme(); return; }
  if (e.target.closest('button, a') && (key === ' ' || key === 'Enter')) return; // let buttons and links work
  if (route === 'pipeline') {
    if (key === ' ') { e.preventDefault(); stopPipeAuto(); pipeStep(); }
    else if (key === 'b') pipeBack();
    else if (key === 'p') togglePipeAuto();
    else if (key === 'r') pipeRun();
  } else if (route === 'single') {
    if (key === ' ') { e.preventDefault(); stopAutoPlay(); stepAnimated(); }
    else if (key === 'b') stepBack();
    else if (key === 'p') toggleAutoPlay();
    else if (key === 'r') runToEnd();
    else if (key === 'ArrowLeft') { stopAutoPlay(); viz.prev(); }
    else if (key === 'ArrowRight') { stopAutoPlay(); viz.next(); }
  }
});
