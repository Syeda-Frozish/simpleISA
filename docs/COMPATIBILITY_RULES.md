# SimpleISA compatibility rules (v1.0 CPUs)

> **Status of this document.** These rules describe **existing implementation
> behaviour** of the v1.0 single-cycle CPU (`src/singleCycle.js` at commit
> `fb6c51e`). They are **compatibility rules, not requirements of the ISA**.
> `docs/ISA_SPEC.md` is the ISA specification. Where the spec is silent, these
> rules record what the current code does; where the code departs from the spec,
> the departure is listed as a known issue. Another, equally correct SimpleISA
> processor could handle these cases differently.

## Why this document exists

The reference model in `tests/support/referenceModel.js` takes the meaning of
each instruction from `docs/ISA_SPEC.md`. The spec, however, says little about
errors and stops. It does not say what survives an error, where the PC stays,
how cycles are counted, or what happens on next-PC and fetch errors. The model
needs an answer for each of these cases, so it takes its error and stop
behaviour from this document.

This has one honest consequence. For rules E1–E8, agreement between the model
and the CPU shows that the CPU is still **compatible with today's behaviour**.
It does not show that today's behaviour is the right design.

Every rule below was checked by running the unchanged single-cycle CPU.

## The rules

Terms used: *the faulting instruction* is the instruction during which the CPU
stops. *Writes* are register writes and data-memory writes. A *stop* is HALT or
any error; after a stop the CPU does nothing more.

| Rule | Situation | What ISA_SPEC states | What the current single-cycle CPU does |
|---|---|---|---|
| E1 | HALT | Stops execution (§3). Nothing on where the PC stays | Nothing changes. The PC stays at the HALT instruction |
| E2 | Reserved opcode `1111` | An error; the CPU stops and reports it (§3). Nothing on what survives | Nothing changes. The PC stays at the faulting instruction |
| E3 | LW or SW whose address is outside 0–255 | An error (§3 Notes). Nothing on what survives | The faulting instruction writes nothing (no register, no memory). Writes by earlier instructions are kept. The PC stays at the faulting instruction |
| E4 | Next PC outside 0–255: falling past address 255, or a taken branch to below 0 or above 255 | Nothing | The faulting instruction's own register or memory write **is kept**, then the CPU stops. The PC stays at the faulting instruction |
| E5 | J with a target above 255 (known issue B7) | Valid targets are 0–255; upper bits must be 0 (§2). Nothing on what happens otherwise | The jump is accepted: the PC takes the target. The next fetch then fails by E6 |
| E6 | Fetch from an address outside 0–255 | Instruction memory is 256 words (§1). Nothing on a fetch outside it | Nothing changes. The PC stays at the bad address |
| E7 | Any stop | Nothing | The CPU stays stopped. The instruction during which it stopped counts as one cycle |
| E8 | R-type word whose unused bits 2..0 are not `000` (known issue B6) | The unused bits must be `000` (§2). Nothing on what happens otherwise | Accepted: the instruction runs as if the bits were `000` |

Notes on the numbers involved:

- **E3 address.** The address is `(rB + signext(imm))` kept to 16 bits, so a
  negative sum wraps to a large number. For example, `R2 = 0` and offset `-1`
  give address 65535, which is out of range.
- **E4 next PC.** For a taken branch the next PC is `PC + 1 + signext(imm)`,
  computed without wrapping, so it can be negative (for example −1).
- **E3 versus E4.** In E3 the problem is found **before** the instruction
  writes anything, so its own write never happens. In E4 the problem is found
  **after** the instruction has done its work, when the CPU tries to move on,
  so its own write is kept. In both, writes by earlier instructions are kept:
  nothing is rolled back.

## Known issues (kept unchanged in V1, decision D5)

- **B6** — R-type words with non-zero unused bits are accepted (rule E8).
- **B7** — J targets above 255 are accepted (rule E5).

## Observed in stage 1, not yet a numbered rule

- **HALT with non-zero address bits.** ISA_SPEC §2 says that for HALT the
  address field is `000000000000`. The current CPU decides the instruction from
  the opcode alone, so a word such as `0xE123` stops the CPU exactly like
  `0xE000`. This is the same kind of departure as B6. The reference model does
  the same, so the two agree. Whether to number it as a rule (for example E9)
  is left to the project owner.

## Scope

These rules describe the **single-cycle** CPU. The pipelined CPU stops at a
different point on errors (known issue B1, outside V1), so it is compared with
the single-cycle CPU only on programs that end with HALT
(`tests/crossCheck.test.js`).
