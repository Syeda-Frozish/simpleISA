// Route tests (O2 V1 stage 8). Run with:  npm test
//
// Since stage 8 every single-cycle trace step has `from`: the unit or units its input really
// came from (docs/DATAPATH.md section 13, docs/TRACE_FORMAT.md). The visualizer moves the marker
// along the wire from the first of them and lights up the others. These tests check that:
//   1. the drawn wires are exactly the 16 of decision D8 (3 removed, 6 added, the rest kept), and
//      only the two control lines are dashed;
//   2. every instruction's steps have exactly the `from` of DATAPATH.md section 13;
//   3. every source of every step, on random runs, has a wire (every source has a wire);
//   4. every drawn wire is a real source path or the documented control line Control -> Registers
//      (no fake wires);
//   5. every wire starts and ends on its units' edges, uses only horizontal and vertical segments,
//      never passes through a unit box, and does not run along a wire from another unit;
//   6. the visualizer follows `from` (which wires light up, where the marker stops), and a record
//      whose steps have no `from` is animated exactly as before stage 8;
//   7. (revision 2) such an old record still travels the three removed paths, which are kept as
//      hidden LEGACY_ROUTES: shown only while an old record uses them, never for a record with `from`.
// The visualizer is driven in Node with a tiny stand-in for the browser's SVG functions.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LAYOUT, ROUTES, DASHED, LEGACY_ROUTES, Visualizer } from '../src/visualizer.js';
import { SingleCycleCPU, UNITS } from '../src/singleCycle.js';
import { INSTRUCTIONS, encodeR, encodeI, encodeJ } from '../src/isa.js';
import { createRng, randomInstructionCase, randomPrograms, SINGLE_STEP_SEED, PROGRAM_SEED } from './support/randomPrograms.js';

const op = (name) => INSTRUCTIONS[name].opcode;
const KEPT = ['PC>IMEM', 'IMEM>CONTROL', 'CONTROL>REGFILE', 'CONTROL>NEXTPC', 'REGFILE>ALU',
  'SIGNEXT>ALU', 'ALU>DMEM', 'ALU>WB', 'ALU>NEXTPC', 'DMEM>WB'];
const ADDED = ['IMEM>REGFILE', 'IMEM>SIGNEXT', 'IMEM>NEXTPC', 'REGFILE>DMEM', 'SIGNEXT>NEXTPC', 'PC>NEXTPC'];
const REMOVED = ['REGFILE>SIGNEXT', 'DMEM>NEXTPC', 'WB>NEXTPC'];

function runOne(word, regs = {}) {
  const cpu = new SingleCycleCPU({ code: [word], data: [] });
  for (const [r, v] of Object.entries(regs)) cpu.regs.write(Number(r), v);
  return cpu.step();
}

// ---------------- 1. the wire set ----------------

test('wires: exactly the 16 of decision D8 (10 kept, 6 added, 3 removed); only the control lines are dashed', () => {
  assert.deepEqual(Object.keys(LAYOUT).sort(), Object.values(UNITS).sort(), 'one box per trace unit');
  assert.deepEqual(Object.keys(ROUTES).sort(), [...KEPT, ...ADDED].sort());
  for (const key of REMOVED) assert.equal(key in ROUTES, false, `${key} removed`);
  assert.deepEqual([...DASHED].sort(), ['CONTROL>NEXTPC', 'CONTROL>REGFILE']);
  for (const key of Object.keys(ROUTES)) {
    const [a, b] = key.split('>');
    assert.ok(a in LAYOUT && b in LAYOUT, `${key}: both ends are units`);
  }
});

// ---------------- 2. from, per instruction (DATAPATH.md section 13) ----------------

const P = [UNITS.PC], I = [UNITS.IMEM];
const FROM_TABLE = {
  R: [['PC', []], ['IMEM', P], ['CONTROL', I], ['REGFILE', I], ['ALU', ['REGFILE']], ['WB', ['ALU']], ['NEXTPC', P]],
  ADDI: [['PC', []], ['IMEM', P], ['CONTROL', I], ['REGFILE', I], ['SIGNEXT', I], ['ALU', ['REGFILE', 'SIGNEXT']], ['WB', ['ALU']], ['NEXTPC', P]],
  LW: [['PC', []], ['IMEM', P], ['CONTROL', I], ['REGFILE', I], ['SIGNEXT', I], ['ALU', ['REGFILE', 'SIGNEXT']], ['DMEM', ['ALU']], ['WB', ['DMEM']], ['NEXTPC', P]],
  SW: [['PC', []], ['IMEM', P], ['CONTROL', I], ['REGFILE', I], ['SIGNEXT', I], ['ALU', ['REGFILE', 'SIGNEXT']], ['DMEM', ['ALU', 'REGFILE']], ['NEXTPC', P]],
  BR: [['PC', []], ['IMEM', P], ['CONTROL', I], ['REGFILE', I], ['SIGNEXT', I], ['ALU', ['REGFILE']], ['NEXTPC', ['ALU', 'SIGNEXT', 'PC']]],
  J: [['PC', []], ['IMEM', P], ['CONTROL', I], ['NEXTPC', ['IMEM', 'CONTROL']]],
  HALT: [['PC', []], ['IMEM', P], ['CONTROL', I], ['NEXTPC', ['CONTROL']]],
};

test('from: every instruction\'s steps have exactly the sources of DATAPATH.md section 13', () => {
  const cases = [
    ...['ADD', 'SUB', 'AND', 'OR', 'XOR', 'SLT', 'SLL', 'SRL'].map((n) => [n, encodeR(op(n), 1, 2, 3), 'R']),
    ['ADDI', encodeI(op('ADDI'), 1, 2, 3), 'ADDI'], ['LW', encodeI(op('LW'), 1, 2, 3), 'LW'],
    ['SW', encodeI(op('SW'), 1, 2, 3), 'SW'],
    ['BEQ taken', encodeI(op('BEQ'), 1, 2, 3), 'BR'], ['BNE not taken', encodeI(op('BNE'), 1, 2, 3), 'BR'],
    ['BEQ not taken', encodeI(op('BEQ'), 1, 3, 3), 'BR'], ['BNE taken', encodeI(op('BNE'), 1, 3, 3), 'BR'],
    ['ADD to R0', encodeR(op('ADD'), 0, 2, 3), 'R'], ['LW to R0', encodeI(op('LW'), 0, 2, 3), 'LW'],
    ['J', encodeJ(op('J'), 5), 'J'], ['HALT', encodeJ(op('HALT'), 0), 'HALT'],
  ];
  for (const [label, word, kind] of cases) {
    const record = runOne(word, { 1: 4, 2: 4, 3: 7 });
    assert.equal(record.error, null, `${label}: no error`);
    assert.deepEqual(record.steps.map((s) => [s.unit, s.from]), FROM_TABLE[kind], label);
    for (const s of record.steps) assert.deepEqual(Object.keys(s), ['unit', 'caption', 'values', 'from'], `${label}: step fields`);
  }
  // J's NEXTPC step keeps its value named `from` (the old PC); the step's own `from` is separate
  const j = runOne(encodeJ(op('J'), 5));
  assert.deepEqual(j.steps.at(-1).values, { from: 0, to: 5 });
  assert.deepEqual(j.steps.at(-1).from, ['IMEM', 'CONTROL']);
});

// ---------------- 3 and 4. every source has a wire; no fake wires ----------------

test('every source has a wire, and every drawn wire is a real source path or a documented control line', () => {
  const used = new Set();
  const check = (record) => {
    for (const s of record.steps) {
      assert.ok(Array.isArray(s.from), `${record.hex} ${s.unit}: from is a list`);
      for (const src of s.from) {
        const key = `${src}>${s.unit}`;
        assert.ok(key in ROUTES, `${record.hex} ${record.asm ?? ''}: no wire for ${key}`);
        used.add(key);
      }
    }
  };
  const rng = createRng(SINGLE_STEP_SEED);
  for (let i = 0; i < 30000; i++) {
    const k = randomInstructionCase(rng);
    const cpu = new SingleCycleCPU({ code: k.imem, data: k.dmem });
    for (let r = 1; r < 8; r++) cpu.regs.write(r, k.regs[r] ?? 0);
    cpu.pc = k.pc;
    check(cpu.step());
  }
  for (const program of randomPrograms(PROGRAM_SEED, 300)) {
    const cpu = new SingleCycleCPU(program);
    while (!cpu.halted && cpu.cycle < 2000) check(cpu.step());
  }
  // every drawn wire is used as a source path, except the documented control line RegWrite
  assert.deepEqual([...used, 'CONTROL>REGFILE'].sort(), Object.keys(ROUTES).sort());
});

// ---------------- 5. geometry ----------------

// The ALU is drawn as a polygon (same points as Visualizer #draw); every other unit as a rectangle.
const aluPolygon = ({ x, y, w, h }) => [[x, y], [x + w, y + 30], [x + w, y + h - 30], [x, y + h], [x, y + 75], [x + 15, y + 60], [x, y + 45]];
const edges = (poly) => poly.map((p, i) => [p, poly[(i + 1) % poly.length]]);
const distToSegment = ([px, py], [[ax, ay], [bx, by]]) => {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
};
function onBorder(p, id) {
  const u = LAYOUT[id];
  if (u.shape === 'alu') return edges(aluPolygon(u)).some((e) => distToSegment(p, e) <= 0.5);
  const [x, y] = p;
  const inX = x >= u.x && x <= u.x + u.w, inY = y >= u.y && y <= u.y + u.h;
  return (inX && (y === u.y || y === u.y + u.h)) || (inY && (x === u.x || x === u.x + u.w));
}
function inside(p, id) {
  const u = LAYOUT[id];
  if (u.shape === 'alu') {
    const poly = aluPolygon(u);
    if (edges(poly).some((e) => distToSegment(p, e) <= 0.5)) return false; // on the outline
    let hit = false;
    for (const [[ax, ay], [bx, by]] of edges(poly)) {
      if ((ay > p[1]) !== (by > p[1]) && p[0] < ((bx - ax) * (p[1] - ay)) / (by - ay) + ax) hit = !hit;
    }
    return hit;
  }
  return p[0] > u.x && p[0] < u.x + u.w && p[1] > u.y && p[1] < u.y + u.h;
}

test('geometry: wires start and end on their units, are horizontal or vertical, and never cross a box', () => {
  for (const [key, points] of Object.entries(ROUTES)) {
    const [a, b] = key.split('>');
    assert.ok(points.length >= 2, `${key}: at least two points`);
    assert.ok(onBorder(points[0], a), `${key}: starts on the edge of ${a}`);
    assert.ok(onBorder(points.at(-1), b), `${key}: ends on the edge of ${b}`);
    for (let k = 1; k < points.length; k++) {
      const [[x0, y0], [x1, y1]] = [points[k - 1], points[k]];
      assert.ok((x0 === x1) !== (y0 === y1), `${key}: segment ${k} is horizontal or vertical, not a point`);
      const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
      for (let s = 0; s <= n; s++) {
        const p = [x0 + ((x1 - x0) * s) / n, y0 + ((y1 - y0) * s) / n];
        for (const id of Object.keys(LAYOUT)) assert.ok(!inside(p, id), `${key}: point ${p} is inside ${id}`);
      }
      for (const [x, y] of [points[k - 1], points[k]]) assert.ok(x >= 0 && x <= 880 && y >= 0 && y <= 400, `${key}: inside the drawing`);
    }
  }
});

test('geometry: a wire never runs along a wire from another unit (only branches of one source may share)', () => {
  const segs = Object.entries(ROUTES).flatMap(([key, pts]) => pts.slice(1).map((p, k) => ({ key, src: key.split('>')[0], a: pts[k], b: p })));
  const overlap = (s, t) => {
    const hor = (g) => g.a[1] === g.b[1];
    if (hor(s) !== hor(t)) return false;
    if (hor(s) ? s.a[1] !== t.a[1] : s.a[0] !== t.a[0]) return false;
    const i = hor(s) ? 0 : 1;
    const [s0, s1] = [Math.min(s.a[i], s.b[i]), Math.max(s.a[i], s.b[i])];
    const [t0, t1] = [Math.min(t.a[i], t.b[i]), Math.max(t.a[i], t.b[i])];
    return Math.min(s1, t1) - Math.max(s0, t0) > 0;
  };
  for (const s of segs) for (const t of segs) {
    if (s.src !== t.src && s.key < t.key) assert.ok(!overlap(s, t), `${s.key} runs along ${t.key}`);
  }
});

// ---------------- 6. the visualizer ----------------

// A tiny stand-in for the browser's SVG elements: attributes, classes, children, style, text.
class FakeElement {
  constructor(tag) { this.tag = tag; this.attrs = {}; this.children = []; this.style = {}; this.textContent = ''; this._cls = new Set();
    const cls = this._cls;
    this.classList = {
      add: (...c) => c.forEach((x) => cls.add(x)), remove: (...c) => c.forEach((x) => cls.delete(x)),
      contains: (c) => cls.has(c), toggle: (c, on = !cls.has(c)) => (on ? cls.add(c) : cls.delete(c), on),
    };
  }
  setAttribute(k, v) { if (k === 'class') { this._cls.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => this._cls.add(c)); } else this.attrs[k] = String(v); }
  getAttribute(k) { return k === 'class' ? [...this._cls].join(' ') : this.attrs[k]; }
  append(...nodes) { this.children.push(...nodes); }
  appendChild(node) { this.children.push(node); }
}
globalThis.document ??= { createElementNS: (ns, tag) => new FakeElement(tag) };

function makeViz() {
  const viz = new Visualizer(new FakeElement('div'), { innerHTML: '' });
  const wiresWith = (cls) => Object.entries(viz.wires).filter(([, w]) => w.classList.contains(cls)).map(([k]) => k).sort();
  const marker = () => [Number(viz.marker.getAttribute('cx')), Number(viz.marker.getAttribute('cy'))];
  // old paths (revision 2): which carry a class, and which are shown
  const legacyWith = (cls) => Object.entries(viz.legacyWires).filter(([, w]) => w.classList.contains(cls)).map(([k]) => k).sort();
  const legacyShown = () => Object.entries(viz.legacyWires).filter(([, w]) => w.style.display !== 'none').map(([k]) => k).sort();
  return { viz, wiresWith, marker, legacyWith, legacyShown };
}
const center = (id) => [LAYOUT[id].x + LAYOUT[id].w / 2, LAYOUT[id].y + LAYOUT[id].h / 2];
const wiresOf = (step) => step.from.map((src) => `${src}>${step.unit}`);

test('visualizer: each step lights the wires from its sources, and the marker stops at the end of the first', () => {
  const { viz, wiresWith, marker } = makeViz();
  assert.deepEqual(Object.keys(viz.wires).sort(), Object.keys(ROUTES).sort(), 'one drawn wire per route');
  assert.ok(viz.wires['CONTROL>REGFILE'].classList.contains('dashed'), 'Control -> Registers is drawn dashed');
  assert.ok(!viz.wires['IMEM>REGFILE'].classList.contains('dashed'), 'data wires are solid');
  const words = [encodeI(op('ADDI'), 1, 2, 3), encodeI(op('SW'), 1, 2, 3), encodeI(op('LW'), 1, 2, 3),
    encodeI(op('BEQ'), 1, 2, 3), encodeJ(op('J'), 5), encodeJ(op('HALT'), 0), encodeR(op('ADD'), 1, 2, 3)];
  for (const word of words) {
    const record = runOne(word, { 2: 4 });
    let visited = new Set();
    record.steps.forEach((step, i) => {
      viz.show(record, i);
      const tag = `${record.asm}, step ${i} (${step.unit})`;
      assert.deepEqual(wiresWith('active'), wiresOf(step).sort(), `${tag}: active wires`);
      wiresOf(step).forEach((k) => visited.add(k));
      assert.deepEqual(wiresWith('visited'), [...visited].sort(), `${tag}: visited wires`);
      assert.deepEqual(marker(), step.from.length ? ROUTES[wiresOf(step)[0]].at(-1) : center(step.unit), `${tag}: marker`);
      for (const k of REMOVED) assert.equal(k in viz.wires, false);
    });
  }
});

test('visualizer: a record whose steps have no `from` is animated as before stage 8 (previous step -> this step)', () => {
  const { viz, wiresWith, marker, legacyWith } = makeViz();
  for (const word of [encodeR(op('ADD'), 1, 2, 3), encodeI(op('ADDI'), 1, 2, 3), encodeJ(op('J'), 5)]) {
    const record = runOne(word, { 2: 4 });
    record.steps.forEach((s) => delete s.from);
    record.steps.forEach((step, i) => {
      viz.show(record, i);
      const key = i > 0 ? `${record.steps[i - 1].unit}>${step.unit}` : null;
      // revision 2: the old rule also uses the three old paths, as before stage 8
      const hop = key && (key in ROUTES || key in LEGACY_ROUTES) ? key : null;
      const path = hop && (ROUTES[hop] ?? LEGACY_ROUTES[hop]);
      assert.deepEqual([...wiresWith('active'), ...legacyWith('active')], hop ? [hop] : [], `${record.asm} step ${i}: old rule`);
      assert.deepEqual(marker(), hop ? path.at(-1) : center(step.unit), `${record.asm} step ${i}: marker`);
    });
  }
  // the old rule on today's wires: ADD goes CONTROL -> REGFILE along the dashed line, as before
  const add = runOne(encodeR(op('ADD'), 1, 2, 3));
  add.steps.forEach((s) => delete s.from);
  viz.show(add, 3);
  assert.deepEqual(wiresWith('active'), ['CONTROL>REGFILE']);
});

test('visualizer: play() runs a whole record along the `from` wires and ends with the PC loop', async () => {
  globalThis.requestAnimationFrame ??= (f) => setImmediate(() => f(performance.now() + 1000));
  const { viz, wiresWith, marker } = makeViz();
  viz.speed = { hop: 1, pause: 0 };
  // SW has extra sources in the middle of the record; BEQ (taken) and J have them on the last step.
  const records = {
    SW: runOne(encodeI(op('SW'), 1, 2, 3), { 1: 7, 2: 10 }),
    'BEQ taken': runOne(encodeI(op('BEQ'), 1, 2, 3)),
    J: runOne(encodeJ(op('J'), 5)),
  };
  for (const [name, record] of Object.entries(records)) {
    await viz.play(record);
    const expected = new Set(record.steps.flatMap(wiresOf));
    assert.deepEqual(wiresWith('visited'), [...expected].sort(), `${name}: every source wire visited`);
    assert.deepEqual(wiresWith('active'), [], `${name}: nothing left active`);
    assert.equal(viz.index, record.steps.length - 1);
    assert.ok(viz.pcLoop.classList.contains('visited'), `${name}: PC loop shown`);
    assert.deepEqual(marker(), [50, 170], `${name}: marker back at the PC`);
  }
});

// ---------------- 7. old records on the three removed paths (revision 2) ----------------

// Coordinates of the three removed paths before stage 8 (the Stage 7 ROUTES).
const STAGE7_REMOVED = {
  'REGFILE>SIGNEXT': [[340, 270], [340, 310]],
  'DMEM>NEXTPC': [[700, 150], [700, 80]],
  'WB>NEXTPC': [[795, 170], [795, 55], [740, 55]],
};
const oldRecord = (word, regs) => {
  const record = runOne(word, regs);
  record.steps.forEach((s) => delete s.from);
  return record;
};
// Stage 7's wires: the 10 kept wires plus the three removed ones.
const STAGE7_KEYS = new Set([...KEPT, ...REMOVED]);

test('old paths: exactly the 3 removed wires at their old coordinates, kept out of the diagram and hidden', () => {
  assert.deepEqual(LEGACY_ROUTES, STAGE7_REMOVED);
  const { viz, legacyShown } = makeViz();
  assert.deepEqual(Object.keys(viz.legacyWires).sort(), [...REMOVED].sort());
  for (const k of REMOVED) {
    assert.equal(k in ROUTES, false, `${k} is not a datapath wire`);
    assert.equal(k in viz.wires, false, `${k} is not in viz.wires`);
    assert.ok(viz.legacyWires[k].classList.contains('legacy'), `${k} is marked legacy`);
  }
  assert.deepEqual(legacyShown(), [], 'hidden when nothing is shown');
  // a record with `from` never uses or shows an old path, at any step (every instruction kind)
  const words = [encodeR(op('ADD'), 1, 2, 3), encodeI(op('ADDI'), 1, 2, 3), encodeI(op('LW'), 1, 2, 3),
    encodeI(op('SW'), 1, 2, 3), encodeI(op('BEQ'), 1, 2, 3), encodeI(op('BNE'), 1, 2, 3), encodeJ(op('J'), 5), encodeJ(op('HALT'), 0)];
  for (const word of words) {
    const record = runOne(word, { 2: 4 });
    record.steps.forEach((_, i) => {
      viz.show(record, i);
      assert.deepEqual(legacyShown(), [], `${record.asm} step ${i}: no old path shown`);
    });
  }
});

test('old records: each removed path is travelled again, shown only while lit, and hidden for the next record', () => {
  const { viz, wiresWith, marker, legacyWith, legacyShown } = makeViz();
  // REGFILE>SIGNEXT: ADDI and SW; DMEM>NEXTPC: SW; WB>NEXTPC: ADD and LW
  const cases = [
    ['ADDI', encodeI(op('ADDI'), 1, 2, 3), ['REGFILE>SIGNEXT', 'WB>NEXTPC']],
    ['SW', encodeI(op('SW'), 1, 2, 3), ['REGFILE>SIGNEXT', 'DMEM>NEXTPC']],
    ['ADD', encodeR(op('ADD'), 1, 2, 3), ['WB>NEXTPC']],
    ['LW', encodeI(op('LW'), 1, 2, 3), ['REGFILE>SIGNEXT', 'WB>NEXTPC']],
  ];
  const covered = new Set();
  for (const [name, word, expectedLegacy] of cases) {
    const record = oldRecord(word, { 2: 4 });
    const lit = new Set();
    record.steps.forEach((step, i) => {
      viz.show(record, i);
      const key = i > 0 ? `${record.steps[i - 1].unit}>${step.unit}` : null;
      if (key in LEGACY_ROUTES) {
        lit.add(key); covered.add(key);
        assert.deepEqual(legacyWith('active'), [key], `${name} step ${i}: old path ${key} active`);
        assert.deepEqual(wiresWith('active'), [], `${name} step ${i}: no datapath wire active`);
        assert.deepEqual(marker(), LEGACY_ROUTES[key].at(-1), `${name} step ${i}: marker at the end of ${key}`);
      }
      assert.deepEqual(legacyShown(), [...lit].sort(), `${name} step ${i}: only old paths used so far are shown`);
    });
    assert.deepEqual([...lit].sort(), [...expectedLegacy].sort(), `${name}: old paths used`);
  }
  assert.deepEqual([...covered].sort(), [...REMOVED].sort(), 'all three removed paths covered');
  // the next record (with `from`) hides them again, and so does clear()
  viz.show(runOne(encodeR(op('ADD'), 1, 2, 3)), 6);
  assert.deepEqual(legacyShown(), []);
  viz.show(oldRecord(encodeI(op('SW'), 1, 2, 3)), 7);
  assert.notDeepEqual(legacyShown(), []);
  viz.clear();
  assert.deepEqual(legacyShown(), []);
});

test('old records: play() travels the old paths; on random old records every Stage 7 wire is followed', async () => {
  globalThis.requestAnimationFrame ??= (f) => setImmediate(() => f(performance.now() + 1000));
  const { viz, wiresWith, marker, legacyWith, legacyShown } = makeViz();
  viz.speed = { hop: 1, pause: 0 };
  for (const word of [encodeI(op('ADDI'), 1, 2, 3), encodeI(op('SW'), 1, 2, 3), encodeR(op('ADD'), 1, 2, 3)]) {
    const record = oldRecord(word, { 2: 4 });
    await viz.play(record);
    const keys = record.steps.slice(1).map((s, i) => `${record.steps[i].unit}>${s.unit}`).filter((k) => STAGE7_KEYS.has(k));
    assert.deepEqual([...wiresWith('visited'), ...legacyWith('visited')].sort(), [...new Set(keys)].sort(), `${record.asm}: the Stage 7 wires visited`);
    assert.deepEqual([...wiresWith('active'), ...legacyWith('active')], [], `${record.asm}: nothing left active`);
    assert.deepEqual(legacyShown(), keys.filter((k) => k in LEGACY_ROUTES).sort(), `${record.asm}: used old paths stay shown`);
    assert.deepEqual(marker(), [50, 170], `${record.asm}: marker back at the PC`);
  }
  // 30,000 random single instructions as old records: wherever Stage 7 had a wire for
  // previous -> this, that path is lit and the marker stops at its end.
  const rng = createRng(SINGLE_STEP_SEED);
  let hops = 0, legacyHops = 0;
  for (let n = 0; n < 30000; n++) {
    const k = randomInstructionCase(rng);
    const cpu = new SingleCycleCPU({ code: k.imem, data: k.dmem });
    for (let r = 1; r < 8; r++) cpu.regs.write(r, k.regs[r] ?? 0);
    cpu.pc = k.pc;
    const record = cpu.step();
    record.steps.forEach((s) => delete s.from);
    const i = record.steps.length - 1;
    if (i < 1) continue;
    viz.show(record, i);
    const key = `${record.steps[i - 1].unit}>${record.steps[i].unit}`;
    if (!STAGE7_KEYS.has(key)) continue;
    hops++; if (key in LEGACY_ROUTES) legacyHops++;
    assert.deepEqual([...wiresWith('active'), ...legacyWith('active')], [key], `${record.hex}: ${key} lit`);
    assert.deepEqual(marker(), (ROUTES[key] ?? LEGACY_ROUTES[key]).at(-1), `${record.hex}: marker`);
  }
  assert.ok(hops > 20000 && legacyHops > 5000, `enough cases (${hops} hops, ${legacyHops} on old paths)`);
});
