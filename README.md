# SimpleISA

SimpleISA is a small computer architecture project. It has:

- its own 16-bit instruction set (ISA), with 15 instructions,
- an assembler that turns text programs into machine code,
- a single-cycle CPU simulator,
- a 5-stage pipelined CPU simulator,
- a visualizer that shows the datapath and pipeline step by step,
- a comparison of the two CPUs.

CS-339 Computer Architecture, semester project.

## What you can do

- Write a program in assembly and assemble it into machine code.
- Run it step by step on the single-cycle CPU and watch the datapath.
- Run the same program on the pipelined CPU and see stages, stalls and flushes.
- Compare both CPUs: cycles, speed and stalls.
- Look up the ISA, and encode or decode instructions by hand.

## Status

| Part | Status |
|---|---|
| ISA specification (`docs/ISA_SPEC.md`) | Done (version 1.1) |
| Assembler (`src/assembler.js`) | Done, tested |
| Single-cycle CPU (`src/singleCycle.js`) | Done, tested |
| Pipelined CPU (`src/pipeline.js`) | Done, tested |
| Datapath visualizer (`src/visualizer.js`) | Done |
| Signal-level datapath and Signals box | Done |
| Comparison (`src/compare.js`) | Done |
| Web page with six views | Done |
| Tests | 120 tests, all passing |
| Report | Next |
| GitHub Pages link | Next |

## Quick start

### Option 1: the web page (no install)

1. Open the project folder in VS Code.
2. Right-click `index.html` and choose **Open with Live Server**.

You can also run `python -m http.server` in the folder and open http://localhost:8000.

### Option 2: the terminal (needs Node.js)

Run these commands in the project folder:

```
node tools/asm.js programs/sum.asm
node tools/run.js programs/sum.asm
node tools/run.js programs/sum.asm --trace
node tools/pipe.js programs/sum.asm
node tools/pipe.js programs/sum.asm --events
node tools/compare.js
node tools/compare.js --csv
npm test
```

| Command | What it does |
|---|---|
| `asm.js` | Turns a program into machine code and shows the labels |
| `run.js` | Runs a program on the single-cycle CPU. `--trace` shows every step |
| `pipe.js` | Runs a program on the pipelined CPU. `--events` explains each stall, flush and write |
| `compare.js` | Compares both CPUs on every example. `--csv` makes a file for Google Sheets |
| `npm test` | Runs all 120 tests |

## The web page

The page has six views. Pick one from the top bar. The address changes too, for example `#pipeline`.

| View | What you see |
|---|---|
| Home | The start page: the two modes, how it works, and an example program |
| Single-cycle | The editor, the animated datapath, the step list, the Signals box, registers and data memory |
| Pipelined | The editor, five stage cards, the pipeline rules, and the pipeline diagram with stalls and flushes |
| Compare | Both CPUs on every example: summary numbers, three bar charts, a full table, and a picture of the clock periods |
| ISA reference | The whole spec on one page, an instruction table you can filter by format or search, and an encoder/decoder |
| About | The team, what we built, how the code fits together, and links to the docs |

### Using the editor

- **Assemble:** press **Ctrl+Enter** or click **Assemble**.
- **Indent:** **Tab** indents and **Shift+Tab** removes indentation.
- **Comment:** **Ctrl+/** comments or uncomments the selected lines.
- **Open or save:** open an `.asm` file, or download your program as `.asm`.
- **Share:** copy a link that opens the same program.
- **Saved automatically:** your program stays in the browser when you come back.

### Running a program

- **Step:** run one instruction (single-cycle) or one clock cycle (pipelined).
- **Back:** go back one step. The CPU runs again from the start up to that point.
- **Auto-play:** run steps one after another. Use the speed menu to change the pace.
- **Run to end:** run until the program reaches HALT.
- **Reset:** go back to cycle 0.
- **Dec / Hex:** show register and memory values as decimal or hex.
- **All 256 words:** open the full data memory.

### The Signals box

In the single-cycle view, the **Signals** box lists every signal of the instruction that just ran. Signals are grouped as Fetch, Fields, Registers, Execute, Memory, Next PC and Control. Each row shows the value and what it means. There are 25 data signals and 13 control signals.

The box only displays values from the CPU. It does not calculate anything. Press **Reset** or **Assemble** to clear it.

### Keyboard shortcuts

| Key | What it does |
|---|---|
| **Space** | Step one instruction or one cycle |
| **B** | Step back |
| **P** | Auto-play or pause |
| **R** | Run to the end |
| **← / →** | Previous or next animation step (single-cycle only) |
| **1** to **5** | Go to Single-cycle, Pipelined, Compare, ISA reference or About |
| **H** | Go to the home page |
| **T** | Switch light and dark theme |
| **?** | Show all shortcuts |

## How the CPUs work

### The ISA

- Every instruction is 16 bits.
- There are 8 registers, R0 to R7. R0 is always 0.
- Instruction memory and data memory each hold 256 words.
- There are three formats:
  - **R-type:** three registers (ADD, SUB, AND, OR, XOR, SLT, SLL, SRL).
  - **I-type:** two registers and a 6-bit number from -32 to 31 (ADDI, LW, SW, BEQ, BNE).
  - **J-type:** a 12-bit address (J, HALT).
- Pseudo-instructions the assembler accepts: `NOP`, `MOV rd, rs` and `LI rd, imm`.

The full details are in `docs/ISA_SPEC.md`.

### The assembler

- It reads the program in two passes, so a branch can jump forward to a label.
- It supports labels, comments (`#` or `;`), hex numbers, and a `.data` section with `.word`.
- Errors show the line number. The editor highlights the line and the page lists the error.

### The single-cycle CPU

Each instruction runs in one clock cycle, from fetch to write-back. The clock is 800 ps long, because the slowest instruction (LW) uses all five stages. Every cycle creates a trace record, which the visualizer and the Signals box use.

### The pipelined CPU

The five stages are IF (fetch), ID (decode), EX (execute), MEM (memory) and WB (write back). A new instruction starts every cycle, and up to five run at once. The clock is 200 ps long.

- **Data hazards:** there is no forwarding. If an instruction needs a register that an older instruction has not written yet, it **stalls** in ID until the value is ready.
- **Branches (BEQ, BNE):** decided in EX. The CPU assumes "not taken". If the branch is taken, the two instructions fetched after it are **flushed** (cost: 2 cycles).
- **Jumps (J):** decided in ID. One instruction is flushed (cost: 1 cycle).
- **HALT:** stops fetching. The CPU finishes when HALT reaches WB.

## Results

From `node tools/compare.js`. Both CPUs give the same final registers and memory for every program.

| Program | Instructions | Single-cycle cycles | Pipelined cycles | Stalls | Flushes | Speedup |
|---|---|---|---|---|---|---|
| sum.asm | 19 | 19 | 43 | 12 | 8 | 1.77× |
| fibonacci.asm | 75 | 75 | 128 | 31 | 9 | 2.34× |
| array.asm | 45 | 45 | 92 | 31 | 12 | 1.96× |

The pipeline needs more cycles, but each cycle is four times shorter (200 ps against 800 ps). So programs still finish sooner. The ideal speedup is 4×. Stalls and flushes reduce it.

Details are in `docs/PIPELINE.md`.

## Tests

Run `npm test` in the project folder. All 120 tests pass.

| Test file | What it checks |
|---|---|
| `assembler.test.js` | The assembler, including error messages |
| `singleCycle.test.js` | The single-cycle CPU |
| `pipeline.test.js` | The pipelined CPU: stalls, flushes and results |
| `goldenMaster.test.js` | The CPUs still give the same results as a saved recording |
| `referenceModel.test.js` | The CPUs match a separate, simple model of the ISA |
| `crossCheck.test.js` | Both CPUs give the same results on random programs |
| `control.test.js` | The control signals for every instruction |
| `datapath.test.js` | Every mux, and the choice each instruction makes |
| `signals.test.js` | The signal record: values, empty values and state |
| `routes.test.js` | Every animation step follows a real wire |
| `inspector.test.js` | The Signals box shows the same values as the record |
| `frontend.test.js` | Syntax colours, and the encoder and decoder against the spec's examples |

## Folder structure

```
simpleISA/
├── index.html              the web page (open with Live Server)
├── css/style.css           page styling
├── src/
│   ├── isa.js              opcodes, formats, encode and decode
│   ├── assembler.js        assembly text -> machine code
│   ├── components.js       ALU, register file, memory, control unit
│   ├── datapath.js         mux() and the list of datapath signals
│   ├── singleCycle.js      single-cycle CPU (makes the trace)
│   ├── visualizer.js       draws the datapath and animates the trace
│   ├── signalInspector.js  the Signals box
│   ├── pipeline.js         pipelined CPU (stalls and flushes)
│   ├── pipelineView.js     draws the stage cards and the pipeline diagram
│   ├── compare.js          runs both CPUs and compares them
│   ├── editor.js           the assembly editor
│   ├── main.js             connects the page to the code
│   └── ui/
│       ├── highlight.js    syntax colours
│       ├── isaPage.js      ISA reference page and encoder/decoder
│       ├── compareView.js  charts and table on the Compare page
│       ├── aboutPage.js    the About page (team names are at the top)
│       └── heroAnim.js     the animation on the start page
├── programs/               example programs: sum, fibonacci, array
├── tests/                  automated tests (helpers in support/, saved results in fixtures/)
├── tools/                  command-line tools: asm, run, pipe, compare
└── docs/
    ├── ISA_SPEC.md             the instruction set
    ├── DATAPATH.md             the single-cycle datapath: signals, muxes, control, wires
    ├── COMPATIBILITY_RULES.md  how both CPUs behave on errors and stops
    ├── PIPELINE.md             pipeline design, hazards and results
    └── TRACE_FORMAT.md         what the CPUs give the visualizer
```

## Documentation

- Start with `docs/ISA_SPEC.md` for the instructions.
- Read `docs/DATAPATH.md` for the datapath and the signals.
- Read `docs/PIPELINE.md` for the pipeline and the results.
- Read `docs/TRACE_FORMAT.md` if you want to know what the CPUs record.
