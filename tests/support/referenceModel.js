// referenceModel.js — an independent, ISA-level model of SimpleISA, used only by tests.
//
// It is written from two documents and nothing else:
//   * docs/ISA_SPEC.md            — what each instruction does;
//   * docs/COMPATIBILITY_RULES.md — what happens on errors and stops (rules E1–E8).
//
// It deliberately imports NOTHING (not from src/, not even from Node), so a bug in
// the CPU cannot also be inside the model. A test checks this file has no imports.
//
// The model works on a plain state object:
//   { pc, regs[8], imem[256], dmem[256], cycle, stopped, stopRule }
// It has no pipeline, no trace and no captions: only the architectural state
// (what a programmer can see) after each instruction.

export const MODEL_IMEM_SIZE = 256; // ISA_SPEC §1: instruction memory, 256 words
export const MODEL_DMEM_SIZE = 256; // ISA_SPEC §1: data memory, 256 words
const MASK16 = 0xffff; //              ISA_SPEC §1: 16-bit words, arithmetic wraps

// ISA_SPEC §3: opcode -> instruction. Opcode 15 is reserved.
const OPCODES = [
  'ADD', 'SUB', 'AND', 'OR', 'XOR', 'SLT', 'SLL', 'SRL',
  'ADDI', 'LW', 'SW', 'BEQ', 'BNE', 'J', 'HALT', 'RESERVED',
];

// ---------------- state ----------------

/** Build a model state. Missing words are 0; every value is kept to 16 bits; R0 is 0. */
export function makeState({ pc = 0, regs = [], imem = [], dmem = [] } = {}) {
  const fill = (size, source) => Array.from({ length: size }, (_, i) => (source[i] ?? 0) & MASK16);
  const r = fill(8, regs);
  r[0] = 0; // ISA_SPEC §1: R0 is hard-wired to 0
  return {
    pc,
    regs: r,
    imem: fill(MODEL_IMEM_SIZE, imem),
    dmem: fill(MODEL_DMEM_SIZE, dmem),
    cycle: 0,
    stopped: false,
    stopRule: null, // which rule stopped it: 'E1', 'E2', 'E3', 'E4' or 'E6'
  };
}

// ---------------- small helpers (ISA_SPEC §1 and §2) ----------------

const signed16 = (v) => ((v & MASK16) >= 0x8000 ? (v & MASK16) - 0x10000 : v & MASK16);
const signExtend6 = (bits) => (bits >= 32 ? bits - 64 : bits);

// Split a word into the fields of ISA_SPEC §2. Every format's fields are
// extracted; each instruction uses only the ones its format defines.
function fields(word) {
  return {
    opcode: (word >>> 12) & 0xf,
    f11_9: (word >>> 9) & 0x7, //  R: rd    I: rA
    f8_6: (word >>> 6) & 0x7, //   R: rs    I: rB
    f5_3: (word >>> 3) & 0x7, //   R: rt
    unused: word & 0x7, //         R: must be 000 (rule E8: not checked)
    imm: signExtend6(word & 0x3f), // I: 6-bit signed immediate
    address: word & 0xfff, //      J: 12-bit absolute address
  };
}

function writeReg(state, n, value) {
  if (n !== 0) state.regs[n] = value & MASK16; // ISA_SPEC §4: writes to R0 are discarded
}

// The R-type operations of ISA_SPEC §3, on 16-bit values.
function rTypeResult(name, a, b) {
  switch (name) {
    case 'ADD': return (a + b) & MASK16;
    case 'SUB': return (a - b) & MASK16;
    case 'AND': return a & b;
    case 'OR': return a | b;
    case 'XOR': return a ^ b;
    case 'SLT': return signed16(a) < signed16(b) ? 1 : 0; // signed compare
    case 'SLL': return (a << (b & 0xf)) & MASK16; //          shift by rt & 0xF
    case 'SRL': return (a & MASK16) >>> (b & 0xf); //         logical: fills with 0
    default: throw new Error(`model: ${name} is not R-type`);
  }
}

// ---------------- one instruction ----------------

/**
 * Execute one instruction on `state` (changed in place).
 * Returns the outcome: { rule, value, also }
 *   rule  null (normal), 'E1' halt, 'E2' reserved opcode, 'E3' data address,
 *         'E4' next PC, 'E6' fetch address  (see docs/COMPATIBILITY_RULES.md)
 *   value the address or next-PC value for E3, E4 and E6; otherwise null
 *   also  other rules that applied without stopping: 'E5' (J above 255), 'E8' (R-type unused bits)
 * Calling it on a stopped state changes nothing (rule E7) and returns null.
 */
export function stepModel(state) {
  if (state.stopped) return null; // E7: stays stopped
  state.cycle += 1; //               E7: the instruction that stops still counts as a cycle
  const also = [];
  const stop = (rule, value = null) => {
    state.stopped = true; // the PC is not changed on any stop (E1, E2, E3, E4, E6)
    state.stopRule = rule;
    return { rule, value, also };
  };

  // Fetch (E6: an address outside instruction memory stops the CPU, nothing changes)
  const pc = state.pc;
  if (!Number.isInteger(pc) || pc < 0 || pc >= MODEL_IMEM_SIZE) return stop('E6', pc);
  const word = state.imem[pc] & MASK16;
  const f = fields(word);
  const name = OPCODES[f.opcode];

  if (name === 'RESERVED') return stop('E2'); // E2: nothing changes
  if (name === 'HALT') return stop('E1'); //     E1: nothing changes (address bits ignored)
  if (name === 'J') {
    if (f.address >= MODEL_IMEM_SIZE) also.push('E5'); // E5: accepted; the next fetch fails by E6
    state.pc = f.address; // ISA_SPEC §3: PC = address
    return { rule: null, value: null, also };
  }

  let nextPc = pc + 1; // ISA_SPEC §3 Notes: PC + 1, branches count from here

  if (f.opcode <= 7) {
    // R-type: rd = rs <op> rt
    if (f.unused !== 0) also.push('E8'); // E8: unused bits are ignored
    writeReg(state, f.f11_9, rTypeResult(name, state.regs[f.f8_6], state.regs[f.f5_3]));
  } else {
    // I-type: rA = bits 11..9, rB = bits 8..6
    const rA = f.f11_9;
    const rB = f.f8_6;
    switch (name) {
      case 'ADDI':
        writeReg(state, rA, state.regs[rB] + f.imm);
        break;
      case 'LW':
      case 'SW': {
        const address = (state.regs[rB] + f.imm) & MASK16; // a 16-bit sum, so negative wraps
        if (address >= MODEL_DMEM_SIZE) return stop('E3', address); // E3: nothing written
        if (name === 'LW') writeReg(state, rA, state.dmem[address]);
        else state.dmem[address] = state.regs[rA];
        break;
      }
      case 'BEQ':
      case 'BNE': {
        const equal = state.regs[rA] === state.regs[rB];
        if (name === 'BEQ' ? equal : !equal) nextPc = pc + 1 + f.imm;
        break;
      }
      default:
        throw new Error(`model: unhandled instruction ${name}`);
    }
  }

  // E4: the instruction's own write above is kept; the PC does not move.
  if (nextPc < 0 || nextPc >= MODEL_IMEM_SIZE) return stop('E4', nextPc);
  state.pc = nextPc;
  return { rule: null, value: null, also };
}

// ---------------- a whole program ----------------

/**
 * Run until a stop or until `maxCycles` cycles have been used (same limit rule as the CPU's run()).
 * Returns { stoppedBy: 'halt' | 'error' | 'max-cycles', last } where `last` is the final outcome.
 */
export function runModel(state, maxCycles) {
  let last = null;
  while (!state.stopped && state.cycle < maxCycles) last = stepModel(state);
  let stoppedBy = 'max-cycles';
  if (state.stopped) stoppedBy = state.stopRule === 'E1' ? 'halt' : 'error';
  return { stoppedBy, last };
}
