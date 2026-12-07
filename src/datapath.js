// datapath.js — small shared pieces of the signal-level datapath (O2 V1).
// Design: docs/DATAPATH.md. This file holds no CPU logic; singleCycle.js uses it.

// A MuxError means the CPU's own code is wrong (a select that names no input, or a
// badly written input list). It is deliberately NOT a CPUError: step() turns CPUErrors
// into a normal "the program stopped with an error" record, but lets any other error
// escape, so a wiring mistake can never pass silently as a program error.
export class MuxError extends Error {
  constructor(message) {
    super(message);
    this.name = 'MuxError';
  }
}

// A multiplexer (mux): a switch with several inputs and one output. The select decides
// which input passes through (DATAPATH.md section 7).
//
//   mux(select, inputs, name)
//     select  the control value, for example c.aluSrc ('reg' or 'imm') or c.memToReg (false or true)
//     inputs  a list of [selectValue, inputValue] pairs, one pair per input wire, e.g.
//               [['reg', readData2], ['imm', signExtImm]]
//               [[false, aluResult], [true, memReadData]]
//     name    the mux's name, used only in error messages (e.g. 'ALUSrc')
//
// It returns the input value whose selectValue is exactly equal (===) to the select, so
// 'true' never matches true and 0 never matches false. The value is returned unchanged,
// even if it is null. If no input matches, it throws a MuxError instead of guessing.
export function mux(select, inputs, name = 'mux') {
  if (!Array.isArray(inputs) || inputs.length === 0) {
    throw new MuxError(`${name}: inputs must be a non-empty list of [select, value] pairs`);
  }
  const seen = [];
  for (const pair of inputs) {
    if (!Array.isArray(pair) || pair.length !== 2) {
      throw new MuxError(`${name}: each input must be a [select, value] pair`);
    }
    if (seen.includes(pair[0])) {
      throw new MuxError(`${name}: two inputs have the same select ${show(pair[0])}`);
    }
    seen.push(pair[0]);
  }
  for (const [key, value] of inputs) {
    if (key === select) return value;
  }
  throw new MuxError(`${name}: select ${show(select)} names no input (inputs: ${seen.map(show).join(', ')})`);
}

// Shows a select value in an error message: strings in quotes, everything else as written.
function show(v) {
  return typeof v === 'string' ? `'${v}'` : String(v);
}

// ---------------- the signal list (stage 9) ----------------
// Every signal in record.signals (DATAPATH.md sections 5 and 6), grouped as in the plan's section 5,
// in the record's own order, with its hardware name and a one-line meaning. The signal inspector
// (src/signalInspector.js) shows these rows; this list is data only.
//   key    the record key (record.signals[key], or record.signals.control[key] in the Control group)
//   alias  instead of key: a row that shows a value already stored under another key (DATAPATH.md
//          section 6, "not stored twice"), e.g. ALU input A is ReadData1
//   kind   how the value is shown: 'data' a 16-bit value, 'bits' raw instruction bits,
//          'reg' a register number, 'addr' an address (a plain integer), 'bool' true/false,
//          'name' a select or operation name
export const SIGNAL_GROUPS = [
  { group: 'Fetch', signals: [
    { key: 'pc', name: 'PC', kind: 'addr', meaning: 'Address of this instruction' },
    { key: 'instruction', name: 'Instruction', kind: 'bits', meaning: 'The instruction word, IMEM[PC]' },
    { key: 'pcPlus1', name: 'PCPlus1', kind: 'addr', meaning: 'PC + 1, from the PC + 1 adder' },
  ] },
  { group: 'Fields', signals: [
    { key: 'opcode', name: 'Opcode', kind: 'bits', meaning: 'Bits 15-12: the operation' },
    { key: 'f11_9', name: 'F11_9', kind: 'bits', meaning: 'Bits 11-9: rd or rA' },
    { key: 'f8_6', name: 'F8_6', kind: 'bits', meaning: 'Bits 8-6: rs or rB' },
    { key: 'f5_3', name: 'F5_3', kind: 'bits', meaning: 'Bits 5-3: rt' },
    { key: 'imm6', name: 'Imm6', kind: 'bits', meaning: 'Bits 5-0, unsigned (0-63)' },
    { key: 'addr12', name: 'Addr12', kind: 'bits', meaning: 'Bits 11-0, unsigned (0-4095)' },
  ] },
  { group: 'Registers', signals: [
    { key: 'readReg1', name: 'ReadReg1', kind: 'reg', meaning: 'Register number for read port 1 (Reg1Sel mux)' },
    { key: 'readReg2', name: 'ReadReg2', kind: 'reg', meaning: 'Register number for read port 2 (Reg2Sel mux)' },
    { key: 'readData1', name: 'ReadData1', kind: 'data', meaning: 'R[ReadReg1], from read port 1' },
    { key: 'readData2', name: 'ReadData2', kind: 'data', meaning: 'R[ReadReg2], from read port 2' },
    { key: 'writeReg', name: 'WriteReg', kind: 'reg', meaning: 'Destination register (F11_9)' },
    { key: 'writeData', name: 'WriteData', kind: 'data', meaning: 'Value written to the register (MemToReg mux)' },
    { key: 'writeEffective', name: 'WriteEffective', kind: 'bool', meaning: 'A register really changes: RegWrite = 1 and WriteReg is not R0' },
  ] },
  { group: 'Execute', signals: [
    { alias: 'readData1', name: 'ALU input A', kind: 'data', meaning: 'ALU input A' },
    { key: 'signExtImm', name: 'SignExtImm', kind: 'data', meaning: 'Imm6 sign-extended to 16 bits' },
    { key: 'aluInB', name: 'ALUInB', kind: 'data', meaning: 'ALU input B (ALUSrc mux: ReadData2 or SignExtImm)' },
    { key: 'aluResult', name: 'ALUResult', kind: 'data', meaning: 'ALU result, 16 bits' },
    { key: 'zero', name: 'Zero', kind: 'bool', meaning: 'ALUResult = 0' },
  ] },
  { group: 'Memory', signals: [
    { alias: 'aluResult', name: 'Memory address', kind: 'data', meaning: 'Data memory address' },
    { alias: 'readData2', name: 'Store data', kind: 'data', meaning: 'Value SW writes to memory' },
    { key: 'memReadData', name: 'MemReadData', kind: 'data', meaning: 'DMem[ALUResult], read by LW' },
  ] },
  { group: 'Next PC', signals: [
    { key: 'branchTarget', name: 'BranchTarget', kind: 'addr', meaning: 'PCPlus1 + SignExtImm (branch adder)' },
    { key: 'taken', name: 'Taken', kind: 'bool', meaning: 'Branch and (Zero xor BranchNE)' },
    { key: 'pcAfterBranch', name: 'PCAfterBranch', kind: 'addr', meaning: 'PCSrc mux: PCPlus1 or BranchTarget' },
    { alias: 'addr12', name: 'Jump target', kind: 'addr', meaning: 'Next PC for J' },
    { key: 'nextPc', name: 'NextPC', kind: 'addr', meaning: 'The PC for the next cycle (Jump mux, PC write enable)' },
  ] },
  { group: 'Control', control: true, signals: [
    { key: 'regWrite', name: 'RegWrite', kind: 'bool', meaning: 'Write a register at the end of the cycle' },
    { key: 'regDst', name: 'RegDst', kind: 'name', meaning: 'Which field names the destination (has no effect)' },
    { key: 'aluSrc', name: 'ALUSrc', kind: 'name', meaning: 'ALU input B: reg = ReadData2, imm = SignExtImm' },
    { key: 'aluOp', name: 'ALUOp', kind: 'name', meaning: 'The ALU operation; empty means the ALU does not run' },
    { key: 'memRead', name: 'MemRead', kind: 'bool', meaning: 'Read data memory (LW)' },
    { key: 'memWrite', name: 'MemWrite', kind: 'bool', meaning: 'Write data memory (SW)' },
    { key: 'memToReg', name: 'MemToReg', kind: 'bool', meaning: 'Write-back value: from memory (true) or the ALU (false)' },
    { key: 'branch', name: 'Branch', kind: 'name', meaning: 'This is a branch, and which kind (EQ or NE)' },
    { key: 'branchNE', name: 'BranchNE', kind: 'bool', meaning: 'Take the branch when Zero is false (BNE)' },
    { key: 'jump', name: 'Jump', kind: 'bool', meaning: 'Next PC = Addr12' },
    { key: 'halt', name: 'Halt', kind: 'bool', meaning: 'Stop: the PC is not written' },
    { key: 'reg1Sel', name: 'Reg1Sel', kind: 'name', meaning: 'Which bits give the register number for read port 1' },
    { key: 'reg2Sel', name: 'Reg2Sel', kind: 'name', meaning: 'Which bits give the register number for read port 2' },
  ] },
];
