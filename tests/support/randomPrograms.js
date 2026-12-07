// randomPrograms.js — seeded random test inputs, used only by tests and by the golden-master recorder.
//
// Everything here is generated directly as 16-bit machine-code words from a fixed seed,
// so the same seed always gives exactly the same programs, on every computer.
// No assembler, no files, no clock and no Math.random are involved.
//
// It imports nothing, like the reference model.

/** Bump this if the generator ever changes; the golden master records which version made it. */
export const GENERATOR_VERSION = 1;

/** The fixed seeds used by the tests. */
export const PROGRAM_SEED = 20261204;
export const SINGLE_STEP_SEED = 4122026;

// ---------------- seeded random numbers ----------------

/** mulberry32: a small, well-known 32-bit pseudo-random generator. Returns a function giving [0, 1). */
export function createRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const int = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1)); // inclusive
const pick = (rng, list) => list[Math.floor(rng() * list.length)];

// ---------------- encoding (ISA_SPEC §2) ----------------

const R_OPS = { ADD: 0, SUB: 1, AND: 2, OR: 3, XOR: 4, SLT: 5, SLL: 6, SRL: 7 };
const I_OPS = { ADDI: 8, LW: 9, SW: 10, BEQ: 11, BNE: 12 };
const OP_J = 13;
const OP_HALT = 14;
const OP_RESERVED = 15;

const rWord = (op, rd, rs, rt, unused = 0) => ((op << 12) | (rd << 9) | (rs << 6) | (rt << 3) | unused) & 0xffff;
const iWord = (op, rA, rB, imm) => ((op << 12) | (rA << 9) | (rB << 6) | (imm & 0x3f)) & 0xffff;
const jWord = (op, address) => ((op << 12) | (address & 0xfff)) & 0xffff;

// ---------------- whole random programs (golden master, cross-check) ----------------

/**
 * One random program: { code, data }, the same shape as the assembler's output.
 * The mix is chosen so that most programs end with HALT, and every kind of ending
 * appears: HALT, reserved opcode, data address out of range, next PC out of range,
 * fetch out of range (after a J above 255) and the cycle limit (loops).
 */
export function randomProgram(rng) {
  const length = int(rng, 3, 32);
  const code = [];
  for (let i = 0; i < length - 1; i++) code.push(randomProgramWord(rng, i, length));
  code.push(rng() < 0.93 ? jWord(OP_HALT, 0) : randomProgramWord(rng, length - 1, length));

  const data = [];
  const dataLength = int(rng, 0, 16);
  for (let i = 0; i < dataLength; i++) {
    const r = rng();
    data.push(r < 0.75 ? int(rng, 0, 31) : r < 0.95 ? int(rng, 0, 255) : int(rng, 0, 0xffff));
  }
  return { code, data };
}

function randomProgramWord(rng, i, length) {
  const reg = () => int(rng, 0, 7);
  const r = rng();
  if (r < 0.3) {
    const unused = rng() < 0.05 ? int(rng, 1, 7) : 0; // rule E8 / bug B6, now and then
    return rWord(pick(rng, Object.values(R_OPS)), reg(), reg(), reg(), unused);
  }
  if (r < 0.5) {
    const source = rng() < 0.5 ? 0 : reg(); // often R0, to load small constants
    return iWord(I_OPS.ADDI, reg(), source, int(rng, -32, 31));
  }
  if (r < 0.7) {
    const op = rng() < 0.5 ? I_OPS.LW : I_OPS.SW;
    const imm = rng() < 0.85 ? int(rng, 0, 31) : int(rng, -32, 31);
    return iWord(op, reg(), reg(), imm);
  }
  if (r < 0.85) {
    const op = rng() < 0.5 ? I_OPS.BEQ : I_OPS.BNE;
    const s = rng();
    const offset = s < 0.75 ? int(rng, 0, 5) : s < 0.9 ? int(rng, -6, -1) : int(rng, -32, 31);
    return iWord(op, reg(), reg(), offset);
  }
  if (r < 0.9) {
    const s = rng();
    const target = s < 0.7 ? int(rng, Math.min(i + 1, length - 1), length - 1)
      : s < 0.95 ? int(rng, 0, i)
      : int(rng, 256, 0xfff); // rule E5 / bug B7, then E6
    return jWord(OP_J, target);
  }
  if (r < 0.905) return jWord(OP_RESERVED, int(rng, 0, 0xfff)); // rule E2
  if (r < 0.985) return jWord(OP_HALT, 0); // an early HALT
  return int(rng, 0, 0xffff); // any word at all
}

/** `count` programs from `seed`. The same arguments always give the same programs. */
export function randomPrograms(seed, count) {
  const rng = createRng(seed);
  return Array.from({ length: count }, () => randomProgram(rng));
}

// ---------------- single-instruction cases (reference-model test) ----------------

/** The 17 kinds of instruction a single-step case can start with. */
export const CASE_CATEGORIES = [
  ...Object.keys(R_OPS), ...Object.keys(I_OPS), 'J', 'HALT', 'RESERVED', 'RANDOM_WORD',
];

const EDGE_VALUES = [0, 1, 15, 16, 31, 0x7fff, 0x8000, 0xffff];
const EDGE_IMMEDIATES = [-32, -1, 0, 1, 31];

/**
 * One random starting state for a single instruction:
 * { category, word, pc, regs[8], imem[256], dmem[256] }  (all plain numbers).
 * The instruction word is placed at imem[pc] (when pc is inside instruction memory).
 */
export function randomInstructionCase(rng) {
  const category = pick(rng, CASE_CATEGORIES);
  const reg = () => int(rng, 0, 7);
  const imm = () => (rng() < 0.4 ? pick(rng, EDGE_IMMEDIATES) : int(rng, -32, 31));

  let word;
  if (category in R_OPS) {
    const unused = rng() < 0.1 ? int(rng, 1, 7) : 0; // rule E8
    word = rWord(R_OPS[category], reg(), reg(), reg(), unused);
  } else if (category in I_OPS) {
    word = iWord(I_OPS[category], reg(), reg(), imm());
  } else if (category === 'J') {
    word = jWord(OP_J, rng() < 0.8 ? int(rng, 0, 255) : int(rng, 256, 0xfff)); // E5 now and then
  } else if (category === 'HALT') {
    word = jWord(OP_HALT, rng() < 0.8 ? 0 : int(rng, 1, 0xfff)); // address bits ignored
  } else if (category === 'RESERVED') {
    word = jWord(OP_RESERVED, int(rng, 0, 0xfff));
  } else {
    word = int(rng, 0, 0xffff);
  }

  // Register values: edge values, small values (so LW/SW addresses are often valid) and any value.
  const regs = [0];
  for (let i = 1; i < 8; i++) {
    const r = rng();
    regs.push(r < 1 / 3 ? pick(rng, EDGE_VALUES) : r < 2 / 3 ? int(rng, 0, 255) : int(rng, 0, 0xffff));
  }

  // Start PC: anywhere, plus extra cases at the two ends and outside (rule E6).
  const p = rng();
  const pc = p < 0.86 ? int(rng, 0, 255) : p < 0.91 ? 255 : p < 0.95 ? int(rng, 0, 3) : int(rng, 256, 300);

  const imem = Array.from({ length: 256 }, () => int(rng, 0, 0xffff));
  if (pc < 256) imem[pc] = word;
  const dmem = Array.from({ length: 256 }, () => int(rng, 0, 0xffff));
  return { category, word, pc, regs, imem, dmem };
}
