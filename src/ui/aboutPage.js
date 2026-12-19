// aboutPage.js — the "About" page: the project, the team, how the code fits together, and the docs.

import { escapeHtml as esc } from './highlight.js';

// The team. Edit this list to change the names shown on the About page.
export const TEAM = [
  { name: 'Maheen Munir' },
  { name: 'Arooj Ghaffar' },
  { name: 'Frozish Batool' },
  { name: 'Hafsa Bibi' },
];

const REPO = 'https://github.com/Syeda-Frozish/simpleISA';

const DOCS = [
  ['ISA_SPEC.md', 'The instruction set specification: formats, opcodes, syntax, encodings.'],
  ['DATAPATH.md', 'The signal-level single-cycle datapath: signals, muxes, control and wires.'],
  ['PIPELINE.md', 'The 5-stage pipeline: hazards, stalls, flushes and results.'],
  ['TRACE_FORMAT.md', 'What the CPUs give the visualizer, one record per cycle.'],
  ['COMPATIBILITY_RULES.md', 'How both CPUs behave on errors and stops.'],
];

const MODULES = [
  ['assembler.js', 'Assembly text → 16-bit machine code, in two passes'],
  ['singleCycle.js', 'Runs one instruction per cycle and records every signal'],
  ['pipeline.js', '5 stages, stall on data hazards, flush on taken branches'],
  ['compare.js', 'Runs both CPUs and compares cycles, CPI and time'],
  ['visualizer.js', 'Draws the datapath and animates each instruction'],
  ['pipelineView.js', 'Stage cards and the pipeline diagram'],
];

function initials(name) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
}

export function renderAboutPage(root) {
  root.innerHTML = `
  <section class="about-sec">
    <h2>The team</h2>
    <div class="team">
      ${TEAM.map((m, i) => `<div class="member"><span class="avatar av-${i % 4}" aria-hidden="true">${esc(initials(m.name))}</span>
        <div><b>${esc(m.name)}</b>${m.role ? `<span>${esc(m.role)}</span>` : ''}</div></div>`).join('')}
    </div>
  </section>

  <section class="about-sec">
    <h2>What we built</h2>
    <div class="built">
      <div class="built-step"><span class="b-n">1</span><h3>An instruction set</h3><p>15 instructions in three 16-bit formats, eight registers and separate instruction and data memories.</p></div>
      <div class="built-step"><span class="b-n">2</span><h3>An assembler</h3><p>Two passes, labels, a data section, pseudo-instructions, and errors with line numbers.</p></div>
      <div class="built-step"><span class="b-n">3</span><h3>Two CPUs</h3><p>A single-cycle CPU built from named signals and muxes, and a 5-stage pipelined CPU with hazard detection.</p></div>
      <div class="built-step"><span class="b-n">4</span><h3>This visualizer</h3><p>Animations, a signal inspector, a pipeline diagram and a performance comparison, all in the browser.</p></div>
    </div>
  </section>

  <section class="about-sec">
    <h2>How the code fits together</h2>
    <div class="flowchart" role="img" aria-label="Assembly text goes into the assembler, which makes machine code for the single-cycle and pipelined CPUs; their trace records drive the datapath view and the pipeline view.">
      <div class="fc-node">Assembly text</div><div class="fc-arrow">→</div>
      <div class="fc-node accent">assembler.js</div><div class="fc-arrow">→</div>
      <div class="fc-col"><div class="fc-node">singleCycle.js</div><div class="fc-node">pipeline.js</div></div><div class="fc-arrow">→</div>
      <div class="fc-node muted-node">trace records</div><div class="fc-arrow">→</div>
      <div class="fc-col"><div class="fc-node accent">visualizer.js</div><div class="fc-node accent">pipelineView.js</div></div>
    </div>
    <div class="modules">
      ${MODULES.map(([f, d]) => `<a class="module" href="${REPO}/blob/main/src/${f}" target="_blank" rel="noopener"><code>src/${f}</code><span>${esc(d)}</span></a>`).join('')}
    </div>
    <p class="muted small">Every part is tested: run <code>npm test</code> with Node.js installed. The page itself needs no build step;
      open <code>index.html</code> with Live Server or any static web server.</p>
  </section>

  <section class="about-sec">
    <h2>Documentation</h2>
    <div class="docs">
      ${DOCS.map(([f, d]) => `<a class="doc" href="${REPO}/blob/main/docs/${f}" target="_blank" rel="noopener"><b>${f}</b><span>${esc(d)}</span><i aria-hidden="true">↗</i></a>`).join('')}
    </div>
  </section>

  <footer class="footer">
    <span>SimpleISA · CS-339 Computer Architecture semester project</span>
    <span><a href="${REPO}" target="_blank" rel="noopener">Source code on GitHub</a></span>
  </footer>`;
}
