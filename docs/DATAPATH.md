# Single-cycle datapath — signal-level design

Code: `src/singleCycle.js`, `src/components.js` · Instruction set: `docs/ISA_SPEC.md` ·
Error behaviour: `docs/COMPATIBILITY_RULES.md` · Trace records: `docs/TRACE_FORMAT.md`

This document describes the single-cycle CPU as hardware: the units, the wires between them,
the multiplexers (muxes) that choose between wires, and the control signals that drive the
muxes. It is the design for the O2 V1 work. Stages 3–9 build exactly what is written here
(section 15), and the CPU's results must stay identical: the instruction set, the trace
records, the captions and every program's results do not change.

The pipelined CPU (`docs/PIPELINE.md`) is not described here. It shares the control unit,
the ALU, the register file and the memories, and it never reads the three new control signals.

---

## 1. Words used in this document

| Word | Meaning |
|---|---|
| **Unit** | A hardware block: PC, instruction memory, control unit, register file, sign-extend, ALU, data memory, write-back mux, next-PC logic |
| **Signal** | A value on a wire during one clock cycle, for example `ALUResult` |
| **Control signal** | A setting produced by the control unit from the opcode, for example `RegWrite` or `ALUSrc` |
| **Mux** | A switch with several inputs and one output. A control signal (the *select*) decides which input passes through |
| **Always on** | A unit that computes its output for every instruction, whether or not it is needed (in hardware it cannot do otherwise) |
| **Gated** | A unit that only acts when a control signal enables it, for example data memory with `MemRead` |
| **Don't care** | A control signal whose value has no effect for this instruction, so any value would give the same result |
| **null** | An empty signal value: the signal was not produced in this cycle (section 11) |

---

## 2. The datapath at a glance

Each line is one wire (or a group of wires), from where a value is produced to where it is used.

```
PC ─────────────► instruction memory ──Instruction──► field split
PC ─────────────► PC + 1 adder ──PCPlus1──► PCSrc mux, branch adder
field split ──Opcode──────────► control unit ──13 control signals──► muxes and enables
field split ──F11_9, F8_6──────► Reg1Sel mux ──ReadReg1──► register file, read port 1
field split ──F11_9, F8_6, F5_3► Reg2Sel mux ──ReadReg2──► register file, read port 2
field split ──Imm6─────────────► sign-extend ──SignExtImm──► ALUSrc mux, branch adder
field split ──Addr12───────────► Jump mux
field split ──F11_9────────────► register file, write register (WriteReg)
register file ──ReadData1─────► ALU input A
register file ──ReadData2─────► ALUSrc mux; data memory write data (SW)
ALUSrc mux ──ALUInB───────────► ALU input B
ALU ──ALUResult───────────────► data memory address; MemToReg mux
ALU ──Zero────────────────────► Taken gate
data memory ──MemReadData─────► MemToReg mux
MemToReg mux ──WriteData──────► register file write data (written when RegWrite = 1)
branch adder ──BranchTarget───► PCSrc mux
Taken gate ──Taken────────────► PCSrc mux select
PCSrc mux ──PCAfterBranch─────► Jump mux
Jump mux ──NextPC─────────────► PC (written unless Halt = 1)
```

Section 13 lists the same connections as the boxes and wires of the animated drawing.

---

## 3. Units

| Unit | Trace unit ID | What it does | Always on or gated |
|---|---|---|---|
| PC | `PC` | Holds the address of the current instruction | Always on |
| Instruction memory | `IMEM` | Reads the 16-bit instruction at address PC | Always on |
| Field split | (part of `IMEM`/`CONTROL`) | Cuts the instruction into its bit fields. In hardware this is only wiring | Always on |
| Control unit | `CONTROL` | Turns the opcode into the 13 control signals | Always on |
| Register file | `REGFILE` | Two read ports (each returns one register) and one write port | Reads: only for ports the instruction uses (section 11). Write: gated by `RegWrite` |
| Sign-extend | `SIGNEXT` | Widens the 6-bit immediate to 16 bits, copying its sign bit | Always on |
| ALU | `ALU` | ADD, SUB, AND, OR, XOR, SLT, SLL, SRL on two 16-bit inputs; also gives Zero | Gated: runs only when `ALUOp` is set |
| Data memory | `DMEM` | 256 words. Read when `MemRead`, written when `MemWrite` | Gated |
| Write-back mux | `WB` | Chooses the value written to the register file (the MemToReg mux) | Used when `RegWrite` = 1 |
| Next-PC logic | `NEXTPC` | PC + 1 adder, branch adder, Taken gate, PCSrc mux, Jump mux, and the PC write enable | Always on |

The ALU and data memory stay gated, exactly as today. Running them for every instruction would
create new errors on programs that work now, for example a data-memory address error for an
instruction that never touches memory.

---

## 4. Signal values and names

- **Names.** This document uses hardware-style names such as `ReadData1`. The trace record
  (from stage 7, `record.signals`) uses the same names starting with a small letter:
  `readData1`. Control signals keep the names `control()` already uses: `regWrite`, `aluSrc`, …
- **Data values** are raw 16-bit numbers, 0–65535, the same convention the trace already uses.
  For example −1 is 65535 (`0xFFFF`).
- **Addresses are the exception.** `PC`, `PCPlus1`, `Addr12`, `BranchTarget`, `PCAfterBranch`
  and `NextPC` are plain integers and are not cut to 16 bits. A branch target can be below 0 or
  above 255 (for example −1). Such a value is what the next-PC check (rule E4) catches. Keeping it
  as a plain integer keeps today's error message, "Next PC -1 is outside instruction memory".
- **Yes/no values** are `true` or `false`: `Zero`, `Taken`, `WriteEffective`, and the on/off
  control signals.
- **Selects** are names, not numbers: `'reg'`/`'imm'` for ALUSrc, `'F8_6'`/`'F11_9'`/`'F5_3'`
  for the register selects, `'EQ'`/`'NE'` for Branch.
- **null** means the signal was not produced in this cycle (section 11).

---

## 5. Control signals

The control unit (`control(name)` in `src/components.js`) produces 13 control signals. The
first ten exist today and do not change, because the pipelined CPU reads them. Stage 3 adds the
last three.

| Signal | Field in `control()` | Values | Meaning |
|---|---|---|---|
| RegWrite | `regWrite` | true / false | Write a register at the end of the cycle |
| RegDst | `regDst` | `'rd'`, `'rA'`, null | Which field names the destination. **Has no effect** (see below) |
| ALUSrc | `aluSrc` | `'reg'`, `'imm'` | ALU input B: ReadData2 or SignExtImm |
| ALUOp | `aluOp` | operation name, or null | The ALU operation; null means the ALU does not run |
| MemRead | `memRead` | true / false | Read data memory (LW) |
| MemWrite | `memWrite` | true / false | Write data memory (SW) |
| MemToReg | `memToReg` | true / false | Write-back value: from memory (true) or from the ALU (false) |
| Branch | `branch` | `'EQ'`, `'NE'`, null | This is a branch (any value except null), and which kind |
| Jump | `jump` | true / false | Next PC = Addr12 |
| Halt | `halt` | true / false | Stop: the PC is not written |
| **BranchNE** (new) | `branchNE` | true / false | true only for BNE: take the branch when Zero is false |
| **Reg1Sel** (new) | `reg1Sel` | `'F8_6'`, `'F11_9'`, null | Which bits give the register number for read port 1 |
| **Reg2Sel** (new) | `reg2Sel` | `'F5_3'`, `'F8_6'`, `'F11_9'`, null | Which bits give the register number for read port 2 |

### Exact values the control unit outputs

This is what `control()` will return from stage 3. ISA_SPEC §4 shows the same table, with "—"
where a value is don't care. The value shown here in *italics* is the default the control unit
still outputs for a don't-care signal: it is never used.

| Instr | regWrite | regDst | aluSrc | aluOp | memRead | memWrite | memToReg | branch | branchNE | jump | halt | reg1Sel | reg2Sel |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| ADD … SRL (R-type) | true | `'rd'` | `'reg'` | the instruction's name | false | false | false | *null* | *false* | false | false | `'F8_6'` | `'F5_3'` |
| ADDI | true | `'rA'` | `'imm'` | `'ADD'` | false | false | false | *null* | *false* | false | false | `'F8_6'` | *null* |
| LW | true | `'rA'` | `'imm'` | `'ADD'` | true | false | true | *null* | *false* | false | false | `'F8_6'` | *null* |
| SW | false | *null* | `'imm'` | `'ADD'` | false | true | *false* | *null* | *false* | false | false | `'F8_6'` | `'F11_9'` |
| BEQ | false | *null* | `'reg'` | `'SUB'` | false | false | *false* | `'EQ'` | false | false | false | `'F11_9'` | `'F8_6'` |
| BNE | false | *null* | `'reg'` | `'SUB'` | false | false | *false* | `'NE'` | true | false | false | `'F11_9'` | `'F8_6'` |
| J | false | *null* | *`'reg'`* | *null* | false | false | *false* | *null* | *false* | true | false | *null* | *null* |
| HALT | false | *null* | *`'reg'`* | *null* | false | false | *false* | *null* | *false* | false | true | *null* | *null* |
| reserved (1111) | — | — | — | — | — | — | — | — | — | — | — | — | — |

For the reserved opcode the control unit produces no signals: it stops the CPU with an error
(rule E2 in `docs/COMPATIBILITY_RULES.md`).

**Why RegDst has no effect.** In a MIPS-style CPU, RegDst chooses between two different
destination fields. In SimpleISA both destination fields, `rd` (R-type) and `rA` (I-type), are the
same bits, 11–9. So the write register is always F11_9, and a RegDst mux would choose between two
identical inputs. RegDst is kept, and documented as having no effect, because the pipelined CPU
reads it and the ten existing fields must not change.

**Why BranchNE is added although Branch already says 'EQ' or 'NE'.** The two carry the same
information. The existing `branch` field stays as it is, because the pipelined CPU reads it.
BranchNE is the one-bit form that the Taken gate uses (section 10).

---

## 6. Data signals

There are 25 data signals. "Null when" lists the cases where the signal has no value; the
error cases are explained in section 12.

| Signal | Record key | Produced by | Value | Null when |
|---|---|---|---|---|
| PC | `pc` | PC | Address of this instruction | never |
| Instruction | `instruction` | instruction memory | IMEM[PC] | fetch error (E6) |
| PCPlus1 | `pcPlus1` | PC + 1 adder | PC + 1 | never |
| Opcode | `opcode` | field split | bits 15–12 | E6 |
| F11_9 | `f11_9` | field split | bits 11–9: `rd` or `rA` | E6 |
| F8_6 | `f8_6` | field split | bits 8–6: `rs` or `rB` | E6 |
| F5_3 | `f5_3` | field split | bits 5–3: `rt` | E6 |
| Imm6 | `imm6` | field split | bits 5–0, unsigned (0–63) | E6 |
| Addr12 | `addr12` | field split | bits 11–0, unsigned (0–4095) | E6 |
| ReadReg1 | `readReg1` | Reg1Sel mux | register number for port 1 | Reg1Sel is don't care (J, HALT); E6, E2 |
| ReadReg2 | `readReg2` | Reg2Sel mux | register number for port 2 | Reg2Sel is don't care (ADDI, LW, J, HALT); E6, E2 |
| ReadData1 | `readData1` | register file port 1 | R[ReadReg1] | same as ReadReg1 |
| ReadData2 | `readData2` | register file port 2 | R[ReadReg2] | same as ReadReg2 |
| WriteReg | `writeReg` | field split (F11_9) | destination register number | RegWrite = 0 (SW, BEQ, BNE, J, HALT); E6, E2, E3 |
| WriteData | `writeData` | MemToReg mux | value written to the register | same as WriteReg |
| WriteEffective | `writeEffective` | write port | true if a register really changes: RegWrite = 1 and WriteReg ≠ 0 | E6, E2, E3 |
| SignExtImm | `signExtImm` | sign-extend | Imm6 sign-extended, as a raw 16-bit value | E6, E2 |
| ALUInB | `aluInB` | ALUSrc mux | ALU input B | ALU off (J, HALT); E6, E2 |
| ALUResult | `aluResult` | ALU | result, 16 bits | ALU off (J, HALT); E6, E2 |
| Zero | `zero` | ALU | ALUResult = 0 | ALU off (J, HALT); E6, E2 |
| MemReadData | `memReadData` | data memory | DMem[ALUResult] | MemRead = 0 (every instruction except LW); E6, E2, E3 |
| BranchTarget | `branchTarget` | branch adder | PCPlus1 + SignExtImm (signed) | E6, E2 |
| Taken | `taken` | Taken gate | Branch and (Zero xor BranchNE) | E6, E2, E3 |
| PCAfterBranch | `pcAfterBranch` | PCSrc mux | PCPlus1 or BranchTarget | E6, E2, E3 |
| NextPC | `nextPc` | Jump mux and PC write enable | the PC for the next cycle | E6, E2, E3 |

**Signals that are not stored twice (aliases).** Some wires carry a value that already has a
name. ALU input A is ReadData1; the data memory address is ALUResult; the store data is
ReadData2; the jump target is Addr12. The record stores each value once, and the inspector
(stage 9) shows these rows by reading the one stored value.

---

## 7. The muxes

| Mux | Select | Inputs | Output | Used by |
|---|---|---|---|---|
| Reg1Sel mux (2-way) | Reg1Sel | `'F8_6'` → F8_6, `'F11_9'` → F11_9 | ReadReg1 | all except J, HALT |
| Reg2Sel mux (3-way) | Reg2Sel | `'F5_3'` → F5_3, `'F8_6'` → F8_6, `'F11_9'` → F11_9 | ReadReg2 | R-type, SW, BEQ, BNE |
| ALUSrc mux | ALUSrc | `'reg'` → ReadData2, `'imm'` → SignExtImm | ALUInB | whenever the ALU runs |
| MemToReg mux (write-back) | MemToReg | false → ALUResult, true → MemReadData | WriteData | whenever RegWrite = 1 |
| PCSrc mux | Taken | false → PCPlus1, true → BranchTarget | PCAfterBranch | every instruction |
| Jump mux | Jump | false → PCAfterBranch, true → Addr12 | NextPC (unless Halt) | every instruction |

Two choices are deliberately **not** muxes:

- **RegDst**: both of its inputs would be F11_9 (section 5), so WriteReg is simply F11_9.
- **Halt**: it switches off the PC write. With Halt = 1 the PC keeps its value, so NextPC = PC.
  That is why HALT's trace record has `nextPc` equal to its own PC.

In code (from stage 4), a mux is the small function `mux(select, inputs)` in `src/datapath.js`.
It returns the input named by the select, and it stops with an error if the select names no
input, so a wrong select can't pass silently.

---

## 8. One instruction, step by step

`step()` will compute each signal once, in this order, store it in one named variable, and do
every register, memory and PC update from those same variables (stages 4–7). The record copies
the variables at the end (stage 7); nothing is calculated a second time.

1. **Fetch.** `PCPlus1 = PC + 1` (PC + 1 adder). `Instruction = IMEM[PC]`. A PC outside 0–255
   stops here (E6).
2. **Decode.** Split `Instruction` into Opcode, F11_9, F8_6, F5_3, Imm6 and Addr12. The control
   unit turns Opcode into the 13 control signals. A reserved opcode stops here (E2).
3. **Always-on units.** `SignExtImm = signext(Imm6)`. `BranchTarget = PCPlus1 + SignExtImm`
   (the branch adder, which is separate from the ALU and adds a signed offset).
4. **Register read.** If Reg1Sel is set: `ReadReg1 = mux(Reg1Sel)` and `ReadData1 = R[ReadReg1]`.
   If Reg2Sel is set: `ReadReg2 = mux(Reg2Sel)` and `ReadData2 = R[ReadReg2]`. R0 always reads 0.
5. **ALU** (only if ALUOp is set). `ALUInB = mux(ALUSrc)`. `ALUResult = ReadData1 <ALUOp> ALUInB`,
   kept to 16 bits. `Zero = (ALUResult = 0)`.
6. **Data memory** (only if MemRead or MemWrite). An address ALUResult outside 0–255 stops here
   (E3), before anything is written. If MemRead: `MemReadData = DMem[ALUResult]`. If MemWrite:
   `DMem[ALUResult] = ReadData2`.
7. **Write-back** (only if RegWrite). `WriteReg = F11_9`. `WriteData = mux(MemToReg)`.
   `R[WriteReg] = WriteData`; a write to R0 is ignored, so `WriteEffective = (WriteReg ≠ 0)`.
   When RegWrite = 0, `WriteEffective` is false.
8. **Next PC.** `Taken = Branch and (Zero xor BranchNE)`. `PCAfterBranch = mux(Taken)`.
   `NextPC = mux(Jump)`, or PC itself when Halt = 1. For an instruction that is neither J nor
   HALT, a NextPC outside 0–255 stops here (E4); the register or memory write from steps 6–7 has
   already happened and is kept. Otherwise the PC becomes NextPC.

J is not range-checked: a target above 255 is accepted, and the next fetch fails instead
(rules E5 and E6, known issue B7). This is today's behaviour and is kept (decision D5).

For SW, today's CPU also reads the old memory word before storing, only to fill
`record.changes.mem.old` for the trace. That read is bookkeeping for the trace, not a datapath
signal, so MemReadData stays null for SW.

---

## 9. Register read ports

The register file has two read ports. Each takes a register number and returns that register's
value in the same cycle. Which instruction bits supply each number depends on the instruction
type; that choice is what Reg1Sel and Reg2Sel make.

| Instruction | Port 1 reads (Reg1Sel) | Port 2 reads (Reg2Sel) | ALU input A | ALU input B (ALUSrc) | Port 2's value is used for | Register written |
|---|---|---|---|---|---|---|
| R-type (8) | bits 8–6 = `rs` (F8_6) | bits 5–3 = `rt` (F5_3) | ReadData1 | ReadData2 (`'reg'`) | second ALU operand | bits 11–9 = `rd` |
| ADDI | bits 8–6 = `rB` (F8_6) | none (null) | ReadData1 | SignExtImm (`'imm'`) | — | bits 11–9 = `rA` |
| LW | bits 8–6 = `rB`, the base address (F8_6) | none (null) | ReadData1 | SignExtImm (`'imm'`) | — | bits 11–9 = `rA` |
| SW | bits 8–6 = `rB`, the base address (F8_6) | bits 11–9 = `rA`, the value to store (F11_9) | ReadData1 | SignExtImm (`'imm'`) | store data, sent to data memory | none |
| BEQ / BNE | bits 11–9 = `rA` (F11_9) | bits 8–6 = `rB` (F8_6) | ReadData1 (`rA`) | ReadData2 (`'reg'`) | second value compared | none |
| J, HALT | none (null) | none (null) | — (ALU off) | — | — | none |
| reserved | stops before any read (E2) | — | — | — | — | none |

**Why SimpleISA needs these two muxes.** In RISC-V, the second source register always sits in
the same bits, so its read port needs no mux. In SimpleISA, the register that port 2 must read
sits in three different places: bits 5–3 (R-type), 8–6 (branches) and 11–9 (SW). So port 2 needs
a three-way mux. Port 1 reads bits 8–6 for every instruction except the branches, which read
bits 11–9, so port 1 needs a two-way mux. Branches keep today's comparison order (`rA` on
port 1, `rB` on port 2; decision D1), which is why port 1 keeps its mux.

**The one architectural correction.** Today, SW reads its store value through a separate,
third register read. From stage 6 it comes through read port 2 (Reg2Sel = F11_9), as in real
hardware with two read ports. The value is the same register, `rA`, so no result changes.

---

## 10. Next-PC logic

```
Taken         = Branch and (Zero xor BranchNE)
PCAfterBranch = Taken ? BranchTarget : PCPlus1        (PCSrc mux)
NextPC        = Halt ? PC : (Jump ? Addr12 : PCAfterBranch)   (Jump mux, PC write enable)
```

Here "Branch" means the `branch` field is not null. The ALU computes rA − rB for both branches,
so Zero is true exactly when the two registers are equal:

| Instruction | rA = rB (Zero = true) | rA ≠ rB (Zero = false) |
|---|---|---|
| BEQ (BranchNE = false) | Taken: true xor false = **true** | not taken: false xor false = **false** |
| BNE (BranchNE = true) | not taken: true xor true = **false** | Taken: false xor true = **true** |
| any other instruction (Branch off) | Taken = false | Taken = false |

The branch adder is separate from the ALU, because the ALU is busy comparing the registers in
the same cycle. It is modelled as an integer adder, not cut to 16 bits, so a target such as −1
reaches the range check unchanged (section 4).

---

## 11. Empty (null) values

Decision D4 follows what hardware does:

- **Always-on units always have a value**, even when nothing uses it: PC + 1, the field split,
  sign-extend, the branch adder, the Taken gate, and the PCSrc and Jump muxes. An ADD therefore
  shows a branch target that nothing uses, which is honest about the hardware.
- **Gated units are null when switched off.** If the ALU doesn't run (J, HALT), ALUInB,
  ALUResult and Zero are null. If memory isn't read, MemReadData is null. If RegWrite = 0,
  WriteReg and WriteData are null (and WriteEffective is false).
- **A register read is null when its select is don't care.** J and HALT read no register, so
  both ports are null; ADDI and LW use only port 1.
- **After an error**, the signals computed before the failing point are filled and the rest
  are null (section 12).

Null pattern for the signals that can be empty, per instruction (✓ = has a value):

| Signal | R-type | ADDI | LW | SW | BEQ / BNE | J | HALT |
|---|---|---|---|---|---|---|---|
| ReadReg1, ReadData1 | ✓ | ✓ | ✓ | ✓ | ✓ | null | null |
| ReadReg2, ReadData2 | ✓ | null | null | ✓ | ✓ | null | null |
| ALUInB, ALUResult, Zero | ✓ | ✓ | ✓ | ✓ | ✓ | null | null |
| MemReadData | null | null | ✓ | null | null | null | null |
| WriteReg, WriteData | ✓ | ✓ | ✓ | null | null | null | null |
| WriteEffective | ✓ | ✓ | ✓ | false | false | false | false |

The other 14 signals have a value for every instruction that is fetched and decoded.

---

## 12. Errors: order and filled signals

The checks happen in this order, the same as today: fetch → reserved opcode → data address →
next PC. The rules for what survives each error are in `docs/COMPATIBILITY_RULES.md`. They
describe the existing implementation's behaviour and are not part of the ISA.

| Error | Rule | Stops at step (section 8) | Signals filled | Writes kept |
|---|---|---|---|---|
| Fetch address outside 0–255 | E6 | 1 | PC, PCPlus1 | none by this instruction |
| Reserved opcode | E2 | 2 | PC, PCPlus1, Instruction, the six fields | none by this instruction |
| Data address outside 0–255 | E3 | 6 | everything up to the ALU (steps 1–5) | none by this instruction |
| Next PC outside 0–255 | E4 | 8 | every signal the instruction normally has (section 11). NextPC holds the out-of-range value that failed the check | this instruction's own register or memory write |

In every case, writes by earlier instructions are kept, and the PC stays at the instruction that
stopped. The existing record fields keep today's values: on an error, `record.nextPc` stays null,
and `record.error` holds the same message as today.

---

## 13. Wires in the animated drawing

The animated drawing (`src/visualizer.js`) shows the units of section 3 as boxes. Today the
marker always travels from the previous step's box to the next one, so some of its wires don't
exist in hardware. From stage 8, each trace step names the unit or units its input really came
from (`from`), and the marker follows that real wire. The order of steps, the captions and the
step values do not change.

**Wires changed in stage 8 (decision D8):**

- **Removed** (no such wire in the hardware): Registers → Sign-extend; Data memory → Next PC;
  Write-back → Next PC.
- **Added:** Instruction memory → Registers (register numbers); Instruction memory → Sign-extend
  (immediate bits); Instruction memory → Next PC (jump address); Registers → Data memory (store
  data); Sign-extend → Next PC (offset into the branch adder); PC → Next PC (into the PC + 1 adder).
- **Unchanged:** PC → Instruction memory; Instruction memory → Control; Registers → ALU;
  Sign-extend → ALU; ALU → Data memory; ALU → Write-back; ALU → Next PC (Zero); Data memory →
  Write-back; the write-back wire (Write-back → Registers); the PC loop (Next PC → PC); and the
  dashed control lines Control → Registers (RegWrite) and Control → Next PC (Branch, BranchNE,
  Jump, Halt). Control → Registers stays dashed but is no longer a marker path.

**Where each step's input comes from.** The first source listed is the wire the marker travels
along; the others light up at the same time.

| Unit | R-type | ADDI | LW | SW | BEQ / BNE | J | HALT |
|---|---|---|---|---|---|---|---|
| IMEM | PC | PC | PC | PC | PC | PC | PC |
| CONTROL | IMEM | IMEM | IMEM | IMEM | IMEM | IMEM | IMEM |
| REGFILE | IMEM | IMEM | IMEM | IMEM | IMEM | — | — |
| SIGNEXT | — | IMEM | IMEM | IMEM | IMEM | — | — |
| ALU | REGFILE | REGFILE, SIGNEXT | REGFILE, SIGNEXT | REGFILE, SIGNEXT | REGFILE | — | — |
| DMEM | — | — | ALU | ALU, REGFILE | — | — | — |
| WB | ALU | ALU | DMEM | — | — | — | — |
| NEXTPC | PC | PC | PC | PC | ALU, SIGNEXT, PC | IMEM, CONTROL | CONTROL |

A "—" means the instruction has no step for that unit, exactly as in today's trace.

---

## 14. Worked examples

All values below are the signals each instruction produces, with all other registers and
memory words 0. The examples are hand-checkable, and they are the starting point for the
stage 7 signal tests. Data values are decimal raw 16-bit numbers.

| Signal | `ADD R1, R2, R3` | `LW R1, 4(R2)` | `SW R1, 3(R2)` | `BEQ R1, R2, +3` | `BNE R2, R0, -3` | `J 5` | `HALT` |
|---|---|---|---|---|---|---|---|
| Starting state | PC 0; R2 = 5, R3 = 7 | PC 3; R2 = 10, DMem[14] = 42 | PC 5; R1 = 7, R2 = 10 | PC 2; R1 = 4, R2 = 4 | PC 4; R2 = 0 | PC 1 | PC 6 |
| Instruction | `0x0298` | `0x9284` | `0xA283` | `0xB283` | `0xC43D` | `0xD005` | `0xE000` |
| PCPlus1 | 1 | 4 | 6 | 3 | 5 | 2 | 7 |
| Opcode | 0 | 9 | 10 | 11 | 12 | 13 | 14 |
| F11_9, F8_6, F5_3 | 1, 2, 3 | 1, 2, 0 | 1, 2, 0 | 1, 2, 0 | 2, 0, 7 | 0, 0, 0 | 0, 0, 0 |
| Imm6 | 24 | 4 | 3 | 3 | 61 | 5 | 0 |
| Addr12 | 664 | 644 | 643 | 643 | 1085 | 5 | 0 |
| ReadReg1 → ReadData1 | R2 → 5 | R2 → 10 | R2 → 10 | R1 → 4 | R2 → 0 | null | null |
| ReadReg2 → ReadData2 | R3 → 7 | null | R1 → 7 | R2 → 4 | R0 → 0 | null | null |
| SignExtImm | 24 | 4 | 3 | 3 | 65533 (−3) | 5 | 0 |
| ALUInB | 7 | 4 | 3 | 4 | 0 | null | null |
| ALUResult, Zero | 12, false | 14, false | 13, false | 0, true | 0, true | null | null |
| MemReadData | null | 42 | null | null | null | null | null |
| WriteReg, WriteData | 1, 12 | 1, 42 | null | null | null | null | null |
| WriteEffective | true | true | false | false | false | false | false |
| BranchTarget | 25 | 8 | 9 | 6 | 2 | 7 | 7 |
| Taken | false | false | false | true | false | false | false |
| PCAfterBranch | 1 | 4 | 6 | 6 | 5 | 2 | 7 |
| NextPC | 1 | 4 | 6 | 6 | 5 | 5 | 6 (Halt) |
| What changes | R1 = 12 | R1 = 42 | DMem[13] = 7 | PC → 6 | PC → 5 | PC → 5 | CPU stops |

Points to notice:

- **ADD** shows a BranchTarget of 25 that nothing uses. The branch adder is always on, and for an
  R-type instruction its "offset" bits are really `rt` and the unused bits.
- **SW**: ReadData2 = 7 comes through port 2 (Reg2Sel = F11_9), and it is the store data. The
  ALU adds the base address and the immediate, 10 + 3 = 13.
- **BEQ**: the ALU computes 4 − 4 = 0, so Zero is true. BEQ has BranchNE = false, so Taken is
  true and the PC goes to 2 + 1 + 3 = 6.
- **BNE**: R2 = 0 = R0, so Zero is true. BNE has BranchNE = true, so Taken is false and the PC
  goes to 5. This is the last pass of the loop in the ISA_SPEC §7 example.
- **J** and **HALT** run no ALU and read no register, so those signals are null. The always-on
  units still produce PCPlus1, BranchTarget and PCAfterBranch.

---

## 15. Where each part is built

| Part | Stage |
|---|---|
| This document; the control table in ISA_SPEC §4 | 2 |
| `control()` gains `branchNE`, `reg1Sel`, `reg2Sel` (the ten existing fields unchanged) | 3 |
| `src/datapath.js` with `mux()`; ALUSrc and MemToReg as muxes; ALU and memory gating made explicit | 4 |
| Next-PC logic: PC + 1 adder, branch adder, Taken, PCSrc and Jump muxes, Halt as "PC not written" | 5 |
| Register read ports: Reg1Sel and Reg2Sel muxes; SW's store data through port 2 | 6 |
| `record.signals`: the 25 data signals and the 13 control signals, copied from the values used | 7 |
| Each step's `from`; the visualizer follows real wires (section 13) | 8 |
| Read-only signal inspector beside "This cycle" | 9 |

---

## 16. What does not change

- **The instruction set**: every instruction, encoding and result in ISA_SPEC.
- **The trace record**: every existing field (`cycle`, `pc`, `word`, `hex`, `asm`, `name`,
  `control`, `steps`, `changes`, `nextPc`, `halted`, `error`), and the steps' units, order,
  captions and values. V1 only adds: `record.signals`, each step's `from`, and three fields in
  `control()`.
- **Error behaviour**: the same message, at the same moment, with the same partial state
  (`docs/COMPATIBILITY_RULES.md`).
- **The pipelined CPU**: it is not edited, and it never reads the three new control fields.

The golden master (`tests/goldenMaster.test.js`) checks all of this after every stage, against
a recording of the original CPU.

---

## 17. Known limits of this design

- **Departures from ISA_SPEC that are kept** (decision D5): R-type words with non-zero unused
  bits run as if the bits were 000 (B6, rule E8); a J target above 255 is accepted (B7, rule E5);
  a HALT with non-zero address bits still halts (an observation in `COMPATIBILITY_RULES.md`). The
  control unit decides from the opcode alone and does not check these bits.
- **RegDst has no effect** (section 5) and is kept for compatibility.
- **Branch and BranchNE overlap** (section 5); both are kept.
- **Single-cycle only.** The pipelined CPU keeps its own design (`docs/PIPELINE.md`).
