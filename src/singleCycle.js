// singleCycle.js — the single-cycle CPU.
// Every instruction does ALL of its work in one clock cycle:
//   fetch -> decode/control -> read registers -> ALU -> memory -> write back -> next PC
//
// Each call to step() runs one instruction and returns a TRACE RECORD describing
// which units were used, in order, with the values that passed through them.
// The visualizer animates these records. (Format: docs/TRACE_FORMAT.md)

import { IMEM_SIZE, DMEM_SIZE, decode, disassemble, toHex, toSigned16 } from './isa.js';
import { RegisterFile, Memory, alu, control, CPUError, ALU_SYMBOL } from './components.js';
import { mux } from './datapath.js';

// Unit IDs used in trace steps. The visualizer maps each one to a box in the datapath SVG.
export const UNITS = {
  PC: 'PC',
  IMEM: 'IMEM',
  CONTROL: 'CONTROL',
  REGFILE: 'REGFILE',
  SIGNEXT: 'SIGNEXT',
  ALU: 'ALU',
  DMEM: 'DMEM',
  WB: 'WB',
  NEXTPC: 'NEXTPC',
};

export class SingleCycleCPU {
  /** @param {{code: number[], data: number[]}} program  output of assemble() */
  constructor(program) {
    this.program = program;
    this.reset();
  }

  reset() {
    this.pc = 0;
    this.regs = new RegisterFile();
    this.imem = new Memory(IMEM_SIZE, 'Instruction memory', this.program.code);
    this.dmem = new Memory(DMEM_SIZE, 'Data memory', this.program.data ?? []);
    this.cycle = 0;
    this.halted = false;
    this.error = null;
  }

  /** Run one instruction. Returns its trace record (or null if already stopped). */
  step() {
    if (this.halted) return null;

    this.cycle++;
    const pc = this.pc;
    const steps = [];
    // Each step names the unit or units its input really came from (`from`, DATAPATH.md section 13).
    // The first one is the wire the animation follows; the others light up at the same time.
    const add = (unit, caption, values, from) => steps.push({ unit, caption, values, from });
    const record = {
      cycle: this.cycle,
      pc,
      word: null,
      hex: null,
      asm: null,
      name: null,
      control: null,
      steps,
      changes: { reg: null, mem: null },
      nextPc: null,
      halted: false,
      error: null,
      signals: null, // stage 7: filled in the finally block below
    };

    // The 25 data signals (DATAPATH.md section 6) and the control signals. Each is set once,
    // where its unit produces it, and the register, memory and PC updates below use these same
    // variables. A signal the instruction does not produce (a gated unit that is off, a port whose
    // select is don't care), or does not reach because of an error, stays null (sections 11 and
    // 12). The finally block copies them into record.signals; nothing is calculated again there.
    let instruction = null;
    let pcPlus1 = null;
    let opcode = null;
    let f11_9 = null;
    let f8_6 = null;
    let f5_3 = null;
    let imm6 = null;
    let addr12 = null;
    let readReg1 = null;
    let readReg2 = null;
    let readData1 = null;
    let readData2 = null;
    let writeReg = null;
    let writeData = null;
    let writeEffective = null;
    let signExtImm = null;
    let aluInB = null;
    let aluResult = null;
    let zero = null;
    let memReadData = null;
    let branchTarget = null;
    let taken = null;
    let pcAfterBranch = null;
    let nextPc = null;
    let c = null; // the control signals

    try {
      // 1. FETCH. The PC + 1 adder is always on: PCPlus1 exists even if the fetch fails (E6).
      add(UNITS.PC, `PC = ${pc}: address of the next instruction`, { pc }, []);
      pcPlus1 = pc + 1;
      const word = this.imem.read(pc);
      instruction = word;
      const d = decode(word);
      // Field split (always on; in hardware only wiring), DATAPATH.md section 6.
      opcode = (word >> 12) & 0xf;
      f11_9 = (word >> 9) & 7; // rd (R-type) or rA (I-type)
      f8_6 = (word >> 6) & 7; // rs (R-type) or rB (I-type)
      f5_3 = (word >> 3) & 7; // rt (R-type)
      imm6 = word & 0x3f; // unsigned, 0-63
      addr12 = word & 0xfff; // unsigned, 0-4095
      record.word = word;
      record.hex = toHex(word);
      record.asm = disassemble(word);
      record.name = d.name;
      add(UNITS.IMEM, `Fetch IMEM[${pc}] = ${toHex(word)} → ${record.asm}`, { address: pc, word }, [UNITS.PC]);

      // 2. DECODE + CONTROL
      c = control(d.name); // throws on reserved opcode
      record.control = c;
      // The CONTROL step keeps showing only the ten original signals, exactly as before
      // stage 3, so the trace does not change. All 13 signals are in record.control.
      const { branchNE, reg1Sel, reg2Sel, ...originalSignals } = c;
      add(UNITS.CONTROL, `Opcode ${opcode.toString(2).padStart(4, '0')} = ${d.name}: ${describeControl(c)}`, {
        opcode,
        signals: originalSignals,
      }, [UNITS.IMEM]);

      // ALWAYS-ON UNITS (DATAPATH.md section 8, step 3). They produce a value for every decoded
      // instruction, used or not, so these signals are filled even if a later unit stops the CPU.
      //   Sign-extend:  SignExtImm = Imm6 widened to a raw 16-bit value (e.g. -3 -> 65533)
      //   Branch adder: BranchTarget = PCPlus1 + SignExtImm, a separate adder that adds the offset
      //                 as a signed number and is not cut to 16 bits, so a target such as -1
      //                 reaches the range check unchanged
      signExtImm = imm6 & 0x20 ? imm6 | 0xffc0 : imm6;
      branchTarget = pcPlus1 + toSigned16(signExtImm);

      // From stage 5, J and HALT no longer leave step() here: every instruction goes through the
      // same datapath, and the gates below (register read, ALU, memory, write-back) keep the units
      // that J and HALT do not use switched off. Their next PC comes from the next-PC logic (step 8).

      // 3. READ REGISTERS: two read ports (DATAPATH.md section 9). The register file is used only
      //    by instructions that read a register, i.e. Reg1Sel is set; J and HALT read none
      //    (section 11). Each port's register number comes from its own mux:
      //      Reg1Sel mux: 'F8_6' -> F8_6, 'F11_9' -> F11_9                       gives ReadReg1
      //      Reg2Sel mux: 'F5_3' -> F5_3, 'F8_6' -> F8_6, 'F11_9' -> F11_9        gives ReadReg2
      //    Port 2 has its own enable: it reads only when Reg2Sel is set (R-type, SW, BEQ, BNE), so
      //    ReadReg2 and ReadData2 are null for ADDI, LW, J and HALT. For SW, port 2 reads rA
      //    (Reg2Sel = F11_9): ReadData2 is the value to store. R0 always reads 0.
      if (c.reg1Sel !== null) {
        readReg1 = mux(c.reg1Sel, [['F8_6', f8_6], ['F11_9', f11_9]], 'Reg1Sel');
        readData1 = this.regs.read(readReg1);
        if (c.reg2Sel !== null) {
          readReg2 = mux(c.reg2Sel, [['F5_3', f5_3], ['F8_6', f8_6], ['F11_9', f11_9]], 'Reg2Sel');
          readData2 = this.regs.read(readReg2);
        }

        // The trace step lists port 1, then port 2, with the same caption and values as before
        // stage 6. For SW, port 2's register is marked "(value to store)".
        const reads = [`R${readReg1} = ${toSigned16(readData1)}`];
        const regValues = { [`R${readReg1}`]: readData1 };
        if (readReg2 !== null) {
          reads.push(`R${readReg2} = ${toSigned16(readData2)}${c.memWrite ? ' (value to store)' : ''}`);
          regValues[`R${readReg2}`] = readData2;
        }
        add(UNITS.REGFILE, `Read ${reads.join(', ')}`, regValues, [UNITS.IMEM]);
      }

      // 4. SIGN-EXTEND: SignExtImm was produced above (always on). The trace step is shown only
      //    for instructions that use it, at the same place and with the same words as before.
      if (c.aluSrc === 'imm') {
        add(UNITS.SIGNEXT, `Sign-extend immediate ${d.imm} to 16 bits`, { imm: d.imm }, [UNITS.IMEM]);
      } else if (c.branch) {
        add(UNITS.SIGNEXT, `Sign-extend branch offset ${d.imm}`, { imm: d.imm }, [UNITS.IMEM]);
      }

      // 5. ALU (gated: runs only when ALUOp is set). Input A is ReadData1; input B comes
      //    from the ALUSrc mux: 'reg' -> ReadData2, 'imm' -> SignExtImm.
      if (c.aluOp !== null) {
        aluInB = mux(c.aluSrc, [['reg', readData2], ['imm', signExtImm]], 'ALUSrc');
        ({ result: aluResult, zero } = alu(c.aluOp, readData1, aluInB));
        // ALU inputs: A from register port 1; B from the ALUSrc mux (register port 2 or sign-extend)
        add(UNITS.ALU, aluCaption(c, readData1, aluInB, aluResult, zero), { op: c.aluOp, a: readData1, b: aluInB, result: aluResult, zero },
          c.aluSrc === 'imm' ? [UNITS.REGFILE, UNITS.SIGNEXT] : [UNITS.REGFILE]);
      }

      // 6. DATA MEMORY (gated: read only when MemRead, written only when MemWrite).
      //    The address is ALUResult. MemReadData stays null unless memory is read.
      //    The store data is ReadData2: for SW, read port 2 reads rA (Reg2Sel = F11_9).
      if (c.memRead) {
        memReadData = this.dmem.read(aluResult);
        add(UNITS.DMEM, `Load DMEM[${aluResult}] = ${toSigned16(memReadData)}`, { address: aluResult, value: memReadData }, [UNITS.ALU]);
      } else if (c.memWrite) {
        const old = this.dmem.read(aluResult); // trace bookkeeping for changes.mem.old, not a datapath signal
        this.dmem.write(aluResult, readData2);
        record.changes.mem = { address: aluResult, old, new: readData2 };
        // address from the ALU, store data from register port 2
        add(UNITS.DMEM, `Store ${toSigned16(readData2)} into DMEM[${aluResult}]`, { address: aluResult, value: readData2 }, [UNITS.ALU, UNITS.REGFILE]);
      }

      // 7. WRITE BACK (gated: only when RegWrite). WriteReg is F11_9: both destination fields,
      //    rd (R-type) and rA (I-type), are bits 11-9, so RegDst has no effect and is not a mux
      //    (decision D3; control() still outputs regDst because the pipelined CPU reads it).
      //    WriteData comes from the MemToReg mux: false -> ALUResult, true -> MemReadData.
      //    WriteEffective: the write really changes a register (RegWrite = 1 and WriteReg is not
      //    R0); false when RegWrite = 0.
      if (c.regWrite) {
        writeReg = f11_9;
        writeData = mux(c.memToReg, [[false, aluResult], [true, memReadData]], 'MemToReg');
        writeEffective = writeReg !== 0;
        const old = this.regs.read(writeReg); // trace bookkeeping for changes.reg.old, not a read port
        this.regs.write(writeReg, writeData);
        const wbFrom = c.memToReg ? [UNITS.DMEM] : [UNITS.ALU]; // the MemToReg mux's selected input
        if (writeReg === 0) {
          add(UNITS.WB, `Write to R0 ignored (R0 is always 0)`, { reg: 0, value: writeData }, wbFrom);
        } else {
          record.changes.reg = { index: writeReg, old, new: writeData & 0xffff };
          add(UNITS.WB, `Write ${toSigned16(writeData)} into R${writeReg} (from ${c.memToReg ? 'memory' : 'ALU'})`, {
            reg: writeReg,
            value: writeData,
          }, wbFrom);
        }
      } else {
        writeEffective = false;
      }

      // 8. NEXT PC (DATAPATH.md section 10). All of this is always on. BranchTarget was produced
      //    by the branch adder above.
      //   Taken         = Branch and (Zero xor BranchNE)
      //   PCAfterBranch = PCSrc mux:  false -> PCPlus1,       true -> BranchTarget
      //   Jump mux                    false -> PCAfterBranch, true -> Addr12
      //   Halt switches off the PC write, so NextPC = PC (Halt is not a mux, DATAPATH.md section 7)
      taken = c.branch !== null && zero !== c.branchNE;
      pcAfterBranch = mux(taken, [[false, pcPlus1], [true, branchTarget]], 'PCSrc');
      const jumpMuxOut = mux(c.jump, [[false, pcAfterBranch], [true, addr12]], 'Jump');
      nextPc = c.halt ? pc : jumpMuxOut;

      // The trace step: one NEXTPC step per instruction, with the same captions and values as before.
      // Its sources: HALT only the Halt control line; J the jump address (Addr12) and Jump; a branch
      // Zero from the ALU, the offset into the branch adder, and the PC into the PC + 1 adder;
      // every other instruction only the PC (PC + 1).
      if (c.halt) {
        add(UNITS.NEXTPC, 'HALT: the CPU stops', { pc }, [UNITS.CONTROL]);
      } else if (c.jump) {
        add(UNITS.NEXTPC, `Jump: PC = ${nextPc}`, { from: pc, to: nextPc }, [UNITS.IMEM, UNITS.CONTROL]);
      } else if (c.branch && taken) {
        add(UNITS.NEXTPC, `Branch taken: PC = ${pc} + 1 + (${d.imm}) = ${nextPc}`, { taken, to: nextPc }, [UNITS.ALU, UNITS.SIGNEXT, UNITS.PC]);
      } else if (c.branch) {
        add(UNITS.NEXTPC, `Branch not taken: PC = ${pc} + 1 = ${nextPc}`, { taken, to: nextPc }, [UNITS.ALU, UNITS.SIGNEXT, UNITS.PC]);
      } else {
        add(UNITS.NEXTPC, `PC = ${pc} + 1 = ${nextPc}`, { to: nextPc }, [UNITS.PC]);
      }

      // Range check (rule E4), after this instruction's own register or memory write. As before,
      // HALT is not checked (its PC does not change) and J is not checked: a J target above 255 is
      // accepted and the next fetch fails instead (rules E5 and E6, known issue B7, kept by D5).
      if (!c.halt && !c.jump && (nextPc < 0 || nextPc >= IMEM_SIZE)) {
        throw new CPUError(`Next PC ${nextPc} is outside instruction memory`);
      }
      if (c.halt) {
        this.halted = true; // PC write disabled: the PC keeps its value
        record.halted = true;
      } else {
        this.pc = nextPc;
      }
      record.nextPc = nextPc;
      return record;
    } catch (e) {
      if (!(e instanceof CPUError)) throw e;
      this.halted = true;
      this.error = e.message;
      record.halted = true;
      record.error = e.message;
      return record;
    } finally {
      // Stage 7: copy the signals into the record, in the order of DATAPATH.md section 6, plus the
      // 13 control signals (null when the control unit was not reached: E6, E2).
      record.signals = {
        pc,
        instruction,
        pcPlus1,
        opcode,
        f11_9,
        f8_6,
        f5_3,
        imm6,
        addr12,
        readReg1,
        readReg2,
        readData1,
        readData2,
        writeReg,
        writeData,
        writeEffective,
        signExtImm,
        aluInB,
        aluResult,
        zero,
        memReadData,
        branchTarget,
        taken,
        pcAfterBranch,
        nextPc,
        control: c === null ? null : { ...c },
      };
    }
  }

  /** Run until HALT, an error, or maxCycles (protects against infinite loops). */
  run(maxCycles = 10000) {
    const trace = [];
    while (!this.halted && this.cycle < maxCycles) trace.push(this.step());
    let stoppedBy = 'halt';
    if (this.error) stoppedBy = 'error';
    else if (!this.halted) stoppedBy = 'max-cycles';
    return { trace, stats: this.stats(), stoppedBy };
  }

  /** Performance numbers for the comparison table. */
  stats() {
    const instructions = this.cycle; // single-cycle: exactly one instruction per cycle
    return { cycles: this.cycle, instructions, cpi: instructions ? this.cycle / instructions : 0, stalls: 0, flushes: 0 };
  }

  state() {
    return { pc: this.pc, regs: this.regs.snapshot(), dmem: this.dmem.snapshot(), halted: this.halted, error: this.error, cycle: this.cycle };
  }
}

// ---------------- caption helpers ----------------

function describeControl(c) {
  const on = [];
  if (c.regWrite) on.push('RegWrite');
  if (c.aluSrc === 'imm') on.push('ALUSrc=imm');
  if (c.memRead) on.push('MemRead');
  if (c.memWrite) on.push('MemWrite');
  if (c.memToReg) on.push('MemToReg');
  if (c.branch) on.push(`Branch=${c.branch}`);
  if (c.jump) on.push('Jump');
  if (c.halt) on.push('Halt');
  if (c.aluOp) on.push(`ALUOp=${c.aluOp}`);
  return on.join(', ') || 'no signals';
}

function aluCaption(c, a, b, result, zero) {
  const sa = toSigned16(a);
  const sb = toSigned16(b);
  if (c.branch) {
    return `Compare: ${sa} - ${sb} = ${toSigned16(result)} → zero = ${zero}`;
  }
  if (c.memRead || c.memWrite) return `Address = ${sa} + ${sb} = ${result}`;
  if (c.aluOp === 'SLT') return `${sa} < ${sb} ? → ${result}`;
  return `${sa} ${ALU_SYMBOL[c.aluOp]} ${sb} = ${toSigned16(result)}`;
}
