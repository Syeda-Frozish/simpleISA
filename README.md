# SimpleISA

Custom 16-bit ISA toolchain: assembler, single-cycle & pipelined CPU simulators, and a step-by-step datapath visualizer.

CS-339 Computer Architecture — semester project.

## Status

| Part | Status |
|---|---|
| ISA specification (`docs/ISA_SPEC.md`) | ✅ v1.0 |
| Assembler (`src/assembler.js`) | ✅ working, tested |
| Single-cycle CPU (`src/singleCycle.js`) | ✅ working, tested |
| Visualizer (`src/visualizer.js`) | ✅ single-cycle datapath animation |
| Signal-level datapath (O2 V1) | ✅ named signals and muxes, signal record, real wires, signal inspector |
| Pipelined CPU (`src/pipeline.js`) | ✅ 5 stages, stalls, flushes, tested |
| Comparison (`src/compare.js`) | ✅ cycles, CPI, stalls, flushes, execution time |
| Report + GitHub Pages | ⬜ next |

## Folder structure

```
simpleISA/
├── index.html          the web page (open with Live Server)
├── css/style.css       page styling
├── src/
│   ├── isa.js          opcodes, formats, encode/decode — shared by all modules
│   ├── assembler.js    assembly text -> machine code
│   ├── components.js   ALU, register file, memory, control unit
│   ├── datapath.js     mux() and the list of datapath signals (names, meanings)
│   ├── singleCycle.js  single-cycle CPU (produces the trace)
│   ├── visualizer.js   draws the datapath and animates the trace
│   ├── signalInspector.js  the read-only "Signals" table
│   ├── pipeline.js     5-stage pipelined CPU (stall + flush)
│   ├── pipelineView.js draws the stage cards and pipeline diagram
│   ├── compare.js      runs a program on both CPUs and compares them
│   ├── editor.js       the assembly editor (syntax colours, line numbers, error lines)
│   ├── main.js         connects the page to the modules (views, buttons, keyboard)
│   └── ui/
│       ├── highlight.js    syntax colouring for assembly
│       ├── isaPage.js      the ISA reference page and the encoder / decoder
│       ├── compareView.js  charts and table of the comparison page
│       ├── aboutPage.js    the About page (team names are in TEAM at the top)
│       └── heroAnim.js     the live pipeline picture on the start page
├── programs/           example assembly programs (*.asm)
├── tests/              automated tests (npm test); tests/support/ and tests/fixtures/ hold helpers and the golden master
├── tools/
│   ├── asm.js          command-line assembler
│   ├── run.js          run a program on the single-cycle CPU
│   ├── pipe.js         run a program on the pipelined CPU
│   ├── compare.js      comparison table for all programs (--csv for Sheets)
│   └── record-golden-master.js  recorded the golden master once, before the CPU changes
└── docs/
    ├── ISA_SPEC.md     the instruction set specification
    ├── DATAPATH.md     the signal-level single-cycle datapath: signals, muxes, control, wires
    ├── COMPATIBILITY_RULES.md  how the CPUs behave on errors and stops (not part of the ISA)
    ├── PIPELINE.md     pipeline design, hazards, results
    └── TRACE_FORMAT.md what the CPU gives the visualizer
```

## Signal-level datapath (O2 V1)

The single-cycle CPU is built from named signals and multiplexers (muxes), as described in
`docs/DATAPATH.md`. Each instruction's trace record (`docs/TRACE_FORMAT.md`) now also holds:

- `signals`: the 25 data signals (PC, the instruction fields, register ports, ALU, memory, next PC)
  and the 13 control signals, with the values the CPU actually used; `null` means "not produced
  in this cycle";
- `from` on each animation step: the unit or units its input really came from. The animation
  follows the real wire from that unit.

**Signal inspector.** In the page, the single-cycle panel has a **Signals** box under
**This cycle**. Press **Step** (or **Run to end**) and it lists every signal of the instruction
that just ran, grouped as Fetch, Fields, Registers, Execute, Memory, Next PC and Control, with its
value and a one-line meaning:

- 16-bit values are shown as signed decimal and hex, e.g. `-1 (0xFFFF)`; instruction fields as
  unsigned numbers, e.g. `13 (0xD)`; register numbers as `3 (R3)`; addresses as plain numbers
  (a branch target can be `-1`);
- true/false and select names (`imm`, `F8_6`, `ADD`) are shown as words, and an empty value as `—`;
- rows such as "ALU input A (same as ReadData1)" show a value that is stored once under its own name.

The box is read-only: it only formats `record.signals` and calculates nothing. It is cleared by
**Reset** and by a new **Assemble**, and shows a short message when there is no record.

**Tests added for O2 V1** (all run by `npm test`):

| File | Checks |
|---|---|
| `goldenMaster.test.js` | the CPU still matches a recording made before any change |
| `referenceModel.test.js` | the CPU agrees with an independent model of the ISA |
| `crossCheck.test.js` | the single-cycle and pipelined CPUs agree on random programs |
| `control.test.js` | the 13 control signals for every instruction |
| `datapath.test.js` | every mux and the selection each instruction makes |
| `signals.test.js` | the signal record: hand-checked values, empty values, signals vs. state |
| `routes.test.js` | every animation step has a real wire, and every drawn wire is real |
| `inspector.test.js` | every row of the Signals box equals the record, formatting, empty values |
| `frontend.test.js` | syntax colouring keeps every character; encoder / decoder match the spec's example encodings |

## How to run

**In the browser:** open the folder in VS Code, right-click `index.html` → **Open with Live Server**
(or run `python -m http.server` in the folder and open http://localhost:8000). No build step and no Node.js needed.

The page has six views, chosen from the top bar (the address changes too, e.g. `#pipeline`):

| View | What it does |
|---|---|
| Home | start page: the two modes, how it works, an example program |
| Single-cycle | editor, animated datapath, "This cycle" steps, signal inspector, registers, data memory |
| Pipelined | editor, five stage cards with pipeline registers, pipeline diagram with stall and flush causes |
| Compare | both CPUs on every example (and your program): speedup, time, cycles and CPI charts, table |
| ISA reference | the spec on one page, instruction table with filters, encoder / decoder |
| About | team, what we built, how the code fits together, links to the docs |

Editor: syntax colours, **Ctrl+Enter** assembles, **Tab / Shift+Tab** indent, **Ctrl+/** comments lines.
Your program is saved in the browser; you can also open and download `.asm` files or copy a share link.
Simulators: **Step**, **Back** (one instruction or cycle back), **Auto-play**, **Run to end**, **Reset**,
Dec / Hex switch, and **All 256 words** for the whole data memory. Press **?** for every keyboard shortcut,
and use the sun / moon button for the light or dark theme.

**Assemble a file in the terminal:**
```
node tools/asm.js programs/sum.asm
```

**Run a program on the CPU:**
```
node tools/run.js programs/sum.asm
node tools/run.js programs/sum.asm --trace
```

**Run a program on the pipelined CPU:**
```
node tools/pipe.js programs/sum.asm
node tools/pipe.js programs/sum.asm --events
```

**Compare both CPUs on every program:**
```
node tools/compare.js
node tools/compare.js --csv
```

**Run the tests:**
```
npm test
```
