// Frontend helper tests: the syntax colouring and the ISA page's encoder / decoder.
// Run with:  npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tokenize, highlightLine } from '../src/ui/highlight.js';
import { encodeLine, decodeText, INSTRUCTION_INFO } from '../src/ui/isaPage.js';
import { INSTRUCTIONS } from '../src/isa.js';

test('highlight: every character of every example line is kept, in order', () => {
  for (const name of ['sum.asm', 'fibonacci.asm', 'array.asm']) {
    const text = readFileSync(new URL(`../programs/${name}`, import.meta.url), 'utf8');
    for (const line of text.split(/\r?\n/)) assert.equal(tokenize(line).map((t) => t.text).join(''), line, `${name}: ${line}`);
  }
  for (const odd of ['a<b>&"c', '  ;; comment # x', 'x:y:ADD R1,R2,R3', '-', '.', '@@@']) {
    assert.equal(tokenize(odd).map((t) => t.text).join(''), odd);
  }
});

test('highlight: token types and escaping', () => {
  const types = (l) => tokenize(l).filter((t) => t.type !== 'space' && t.type !== 'punct').map((t) => t.type);
  assert.deepEqual(types('loop: ADD R1, R1, R2 # sum'), ['label', 'op', 'reg', 'reg', 'reg', 'comment']);
  assert.deepEqual(types('nums: .word 4, -7, 0x1F'), ['label', 'dir', 'num', 'num', 'num']);
  assert.deepEqual(types('LW R3, count(R0) ; load'), ['op', 'reg', 'ident', 'reg', 'comment']);
  assert.ok(!highlightLine('<b>').includes('<b>'));
});

test('encoder / decoder: the example encodings of ISA_SPEC.md section 5', () => {
  const examples = [
    ['ADD R1, R2, R3', '0x0298'], ['SUB R4, R5, R6', '0x1970'], ['SLT R3, R1, R2', '0x5650'],
    ['ADDI R1, R0, 5', '0x8205'], ['ADDI R2, R2, -1', '0x84BF'], ['LW R1, 4(R2)', '0x9284'],
    ['SW R1, 4(R2)', '0xA284'], ['BEQ R1, R2, 3', '0xB283'], ['BNE R2, R0, -3', '0xC43D'],
    ['J 5', '0xD005'], ['HALT', '0xE000'], ['NOP', '0x0000'],
  ];
  for (const [asm, hex] of examples) {
    const e = encodeLine(asm);
    assert.ok(e.ok, asm);
    assert.equal(e.hex, hex, asm);
    const d = decodeText(hex);
    assert.ok(d.ok, hex);
    assert.equal(d.word, e.word);
  }
  assert.equal(decodeText('1000001000000101').hex, '0x8205');
  assert.equal(decodeText('0b1000001000000101').hex, '0x8205');
  assert.equal(decodeText('F000').name, 'RESERVED');
  assert.equal(encodeLine('ADD R1, R2').ok, false);
  assert.equal(encodeLine('').ok, false);
  assert.equal(decodeText('hello').ok, false);
  assert.equal(decodeText('0x12345').ok, false);
});

test('ISA page: every instruction has a description whose example assembles to that instruction', () => {
  assert.deepEqual(Object.keys(INSTRUCTION_INFO).sort(), Object.keys(INSTRUCTIONS).sort());
  for (const [name, info] of Object.entries(INSTRUCTION_INFO)) {
    const e = encodeLine(info.example);
    assert.ok(e.ok, `${name}: ${info.example}`);
    assert.equal(e.word >> 12, INSTRUCTIONS[name].opcode, name);
  }
});
