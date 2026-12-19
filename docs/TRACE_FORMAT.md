# Trace format (CPU → Visualizer)

Every time the CPU runs one cycle, `step()` returns a **trace record**.
The visualizer reads these records and animates them. Both CPUs must produce this shape.

## Single-cycle trace record

```js
{
  cycle: 3,                       // cycle number, starting at 1
  pc: 2,                          // address of the instruction that ran
  word: 0x0250,                   // the 16-bit instruction
  hex: '0x0250',
  asm: 'ADD R1, R1, R2',          // disassembled text
  name: 'ADD',                    // mnemonic
  control: { regWrite: true, regDst: 'rd', aluSrc: 'reg', aluOp: 'ADD',
             memRead: false, memWrite: false, memToReg: false,
             branch: null, branchNE: false, jump: false, halt: false,
             reg1Sel: 'F8_6', reg2Sel: 'F5_3' },   // 13 control signals (docs/DATAPATH.md §5)
  steps: [                        // units used, IN ORDER — one marker stop each
    { unit: 'PC',      caption: 'PC = 2: address of the next instruction', values: { pc: 2 },     from: [] },
    { unit: 'IMEM',    caption: 'Fetch IMEM[2] = 0x0250 → ADD R1, R1, R2', values: { ... },       from: ['PC'] },
    { unit: 'CONTROL', caption: 'Opcode 0000 = ADD: RegWrite, ALUOp=ADD',   values: { ... },       from: ['IMEM'] },
    { unit: 'REGFILE', caption: 'Read R1 = 0, R2 = 5',                      values: { R1: 0, R2: 5 }, from: ['IMEM'] },
    { unit: 'ALU',     caption: '0 + 5 = 5',                                values: { op, a, b, result, zero }, from: ['REGFILE'] },
    { unit: 'WB',      caption: 'Write 5 into R1 (from ALU)',               values: { reg: 1, value: 5 }, from: ['ALU'] },
    { unit: 'NEXTPC',  caption: 'PC = 2 + 1 = 3',                           values: { to: 3 },     from: ['PC'] }
  ],                              // `from`: O2 V1 stage 8, see "Each step's from" below
  changes: {
    reg: { index: 1, old: 0, new: 5 },   // or null
    mem: null                            // or { address, old, new }
  },
  nextPc: 3,
  halted: false,
  error: null,                    // message if the CPU stopped with an error
  signals: { pc: 2, instruction: 0x0250, pcPlus1: 3, ... , nextPc: 3,
             control: { regWrite: true, ... } }   // O2 V1: see "The signals field" below
}
```

## The `signals` field (single-cycle only)

Since O2 V1 stage 7, every single-cycle record has `signals`: the value on every wire of the
datapath during that cycle, as designed in `docs/DATAPATH.md` (sections 4, 6, 11 and 12). `step()`
computes each signal once, uses that same value to update the registers, memory and PC, and copies
it here. Nothing is calculated a second time for the record.

`signals` has the 25 data signals below, in this order, and `control`, a copy of the 13 control
signals (the same values as `record.control`).

| Key | Signal | Value |
|---|---|---|
| `pc` | PC | address of this instruction (same as `record.pc`) |
| `instruction` | Instruction | IMEM[PC] (same as `record.word`) |
| `pcPlus1` | PCPlus1 | PC + 1 |
| `opcode` | Opcode | bits 15–12 |
| `f11_9`, `f8_6`, `f5_3` | F11_9, F8_6, F5_3 | bits 11–9, 8–6, 5–3 (register-number fields) |
| `imm6` | Imm6 | bits 5–0, unsigned (0–63) |
| `addr12` | Addr12 | bits 11–0, unsigned (0–4095); also the jump target |
| `readReg1`, `readData1` | ReadReg1, ReadData1 | register number and value on read port 1 (Reg1Sel mux); ReadData1 is ALU input A |
| `readReg2`, `readData2` | ReadReg2, ReadData2 | register number and value on read port 2 (Reg2Sel mux); ReadData2 is SW's store data |
| `writeReg` | WriteReg | destination register, F11_9 |
| `writeData` | WriteData | value written (MemToReg mux) |
| `writeEffective` | WriteEffective | true if a register really changes: RegWrite = 1 and WriteReg ≠ 0 |
| `signExtImm` | SignExtImm | Imm6 sign-extended, as a raw 16-bit value (−3 is 65533) |
| `aluInB` | ALUInB | ALU input B (ALUSrc mux) |
| `aluResult`, `zero` | ALUResult, Zero | ALU result (16 bits; also the data memory address) and ALUResult = 0 |
| `memReadData` | MemReadData | DMem[ALUResult], read only by LW |
| `branchTarget` | BranchTarget | PCPlus1 + SignExtImm (signed) |
| `taken` | Taken | Branch and (Zero xor BranchNE) |
| `pcAfterBranch` | PCAfterBranch | PCSrc mux: PCPlus1 or BranchTarget |
| `nextPc` | NextPC | Jump mux (Addr12 or PCAfterBranch), or PC itself when Halt = 1 |

Value conventions: data values are raw 16-bit numbers (0–65535); `pc`, `pcPlus1`, `addr12`,
`branchTarget`, `pcAfterBranch` and `nextPc` are plain integers, not cut to 16 bits, so an
out-of-range target such as −1 appears as −1; `zero`, `taken` and `writeEffective` are true/false;
selects are names (`'reg'`, `'imm'`, `'F8_6'`, …).

**`null` means the signal was not produced in this cycle** (decision D4):

- Always-on parts always have a value when the instruction was fetched and decoded: `pcPlus1`, the
  six fields, `signExtImm`, `branchTarget`, `taken`, `pcAfterBranch` and `nextPc`.
- Gated parts are `null` when switched off: `aluInB`, `aluResult` and `zero` for J and HALT;
  `memReadData` for every instruction except LW; `writeReg` and `writeData` when RegWrite = 0
  (SW, BEQ, BNE, J, HALT), and then `writeEffective` is false.
- A read port is `null` when its select is don't care: `readReg1`/`readData1` for J and HALT;
  `readReg2`/`readData2` for ADDI, LW, J and HALT.
- After an error, the signals before the failing point are filled and the rest are `null`
  (rules in `docs/COMPATIBILITY_RULES.md`):
  - fetch outside 0–255 (E6): only `pc` and `pcPlus1`; `control` is `null`;
  - reserved opcode (E2): also `instruction` and the six fields; `control` is `null`;
  - data address outside 0–255 (E3): everything up to the ALU, plus `signExtImm` and
    `branchTarget`; `memReadData`, the write signals, `writeEffective`, `taken`, `pcAfterBranch`
    and `nextPc` are `null`;
  - next PC outside 0–255 (E4): every signal the instruction normally has; `nextPc` holds the
    out-of-range value, while `record.nextPc` stays `null` as before.

`signals` is an addition: no existing field changed. The golden master
(`tests/fixtures/golden-master.json`) does not record it; `tests/signals.test.js` checks it. The
pipelined CPU's records have no `signals`.

## Each step's `from` (single-cycle only)

Since O2 V1 stage 8, every single-cycle step has `from`: the unit or units its input really came
from in the hardware (`docs/DATAPATH.md` section 13). The visualizer moves the marker along the
wire from the **first** unit listed (`ROUTES['<from[0]>><unit>']` in `src/visualizer.js`) and lights
up the wires from the others at the same time. `unit`, `caption` and `values` are unchanged.

| Step | `from` |
|---|---|
| `PC` | `[]` (no input inside the cycle; the marker starts on the PC) |
| `IMEM` | `['PC']` |
| `CONTROL`, `REGFILE`, `SIGNEXT` | `['IMEM']` (opcode, register numbers, immediate bits) |
| `ALU` | `['REGFILE']` when ALUSrc = `'reg'`; `['REGFILE', 'SIGNEXT']` when `'imm'` |
| `DMEM` | LW `['ALU']` (address); SW `['ALU', 'REGFILE']` (address, store data) |
| `WB` | `['ALU']`, or `['DMEM']` when MemToReg = 1 |
| `NEXTPC` | HALT `['CONTROL']`; J `['IMEM', 'CONTROL']`; BEQ/BNE `['ALU', 'SIGNEXT', 'PC']`; all others `['PC']` |

A step without `from` (a record made before stage 8) is animated as before: the marker travels from
the previous step's unit. Where that rule needs one of the three paths removed from the diagram in
stage 8 (`REGFILE>SIGNEXT`, `DMEM>NEXTPC`, `WB>NEXTPC`), the visualizer uses `LEGACY_ROUTES`: the same
old paths, drawn hidden and shown only while such a record uses them. Steps with `from` never use
them. Note that J's NEXTPC step also has a value named `from` inside `values`
(the old PC); that is a different thing and is unchanged.

## Unit IDs

| Unit | Datapath component | Used by |
|---|---|---|
| `PC` | Program counter | all |
| `IMEM` | Instruction memory | all |
| `CONTROL` | Control unit | all |
| `REGFILE` | Register file (read) | all except J, HALT |
| `SIGNEXT` | Sign-extend | ADDI, LW, SW, BEQ, BNE |
| `ALU` | ALU | all except J, HALT |
| `DMEM` | Data memory | LW, SW |
| `WB` | Write-back mux → register file | R-type, ADDI, LW |
| `NEXTPC` | Next-PC logic (PC+1 / branch / jump) | all |

The visualizer gives each unit an SVG element with a matching `id`, and moves the marker
through `steps` in order, showing each `caption`.

Values in `values` are raw 16-bit numbers (0..65535). Use `toSigned16()` from `isa.js` to display negatives.

## Run result

`cpu.run()` returns `{ trace: [...records], stats, stoppedBy }`:

- `stats`: `{ cycles, instructions, cpi, stalls, flushes }`
- `stoppedBy`: `'halt'`, `'error'` or `'max-cycles'`

## Pipelined trace record

`PipelinedCPU.step()` returns one record per clock cycle:

```js
{
  cycle: 4,
  stages: {                         // what each stage holds THIS cycle
    IF:  { id: 3, pc: 3, asm: 'ADDI R2, R2, -1', status: 'stall', note: '' },
    ID:  { id: 2, pc: 2, asm: 'ADD R1, R1, R2',  status: 'stall', note: 'waits for R2' },
    EX:  { id: 1, pc: 1, asm: 'ADDI R2, R0, 5',  status: 'ok',    note: '' },
    MEM: { id: 0, pc: 0, asm: 'ADDI R1, R0, 0',  status: 'ok',    note: '' },
    WB:  null                       // null = empty, { bubble: true, ... } = bubble
  },
  events: [                         // what happened, in stage order WB -> IF
    { stage: 'ID', text: 'ADD R1, R1, R2: STALL, needs R2 but ADDI R2, R0, 5 (in EX) has not written it yet' }
  ],
  changes: { reg: null, mem: null },// same shape as single-cycle
  stall: true,                      // ID stalled this cycle
  stallCause: { id: 1, pc: 1, asm: 'ADDI R2, R0, 5', reg: 2, stage: 'EX' }, // what ID waits for, or null
  flushed: 0,                       // instructions flushed this cycle
  nextPc: 3,
  halted: false,
  error: null
}
```

- `id` is a number given to every fetched instruction, in fetch order. The pipeline diagram
  uses it as the row.
- `status`: `'ok'`, `'stall'` (held in place this cycle) or `'flushed'` (wrong path, discarded).
- `stallCause`: on a stall cycle, the older instruction that has not written the register yet
  (`reg`) and the stage it is in (`EX` or `MEM`); `null` on every other cycle. The page uses it to
  mark the producer in the stage boxes and in the pipeline diagram.

`run()` returns `{ trace, stats, stoppedBy }` like the single-cycle CPU. Pipelined `stats`:
`{ cycles, instructions, cpi, stalls, flushes }`. `stalls` counts stall cycles, `flushes`
counts flushed instructions. See docs/PIPELINE.md for the design.
