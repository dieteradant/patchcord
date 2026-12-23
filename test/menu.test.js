import test from 'node:test';
import assert from 'node:assert/strict';
import { GameBoy } from '../public/js/gb.js';
import { Scene } from '../public/js/scene.js';
import { KIND } from '../public/js/world.js';
import { buildArena } from '../public/js/battle.js';
import { cutOut, labelOf, PIC_W } from '../public/js/cutout.js';
import { FlatScreen } from '../public/js/screen.js';
import { buildDemo } from '../tools/build-demo.js';
import { PARTY, BAGS } from '../tools/creatures.js';

const ROM = buildDemo();
function start() {
  const gb = new GameBoy(ROM), scene = new Scene(gb), { world: w, battle: b, menu: m } = scene, seen = [];
  const run = (n) => { for (let i = 0; i < n; i++) { gb.runFrame(); scene.update(); seen.push(scene.view || 'flat'); } };
  const press = (k, n = 1) => { for (let i = 0; i < n; i++) { gb.setButton(k, true); run(4); gb.setButton(k, false); run(12); } if (m.fresh) m.read(); };
  run(30); seen.length = 0; // past the blank start-up frames
  return { gb, w, b, m, run, press, seen };
}
const count = (a) => a.reduce((n, v) => n + (v ? 1 : 0), 0);

test('the party opens in 3D with every creature cut out, and closes back to the map', () => {
  const { gb, w, m, press, run, seen } = start(), before = [w.px, w.py];
  press('start');
  assert.equal(m.active && m.kind, 'party'); assert.equal(m.figures.length, PARTY.length);
  assert.deepEqual(m.figures.map((f) => f.selected), [true, false, false, false, false]);
  for (const { slot, box } of m.figures) {
    const art = PARTY[slot].frames; let drawn = 0;
    for (let y = box[1]; y < box[3]; y++) for (let x = box[0]; x < box[2]; x++) drawn += m.solid[0][y * PIC_W + x];
    const ink = art.map((f) => count([...f.join('')].map(Number)));
    assert.ok(drawn >= Math.min(...ink), `${PARTY[slot].name} keeps all it is drawn with`);
  }
  press('b'); run(20);
  assert.equal(m.active, false); assert.ok(w.visible); assert.deepEqual([w.px, w.py], before);
  assert.ok(!seen.includes('flat'), 'opening and closing never drops to 2D');
  assert.equal(gb.peek(0xd116), 0);
});

test('the selected creature follows the cursor, and none is selected on the last line', () => {
  const { m, press } = start(), chosen = () => m.figures.filter((f) => f.selected).map((f) => f.slot);
  press('start'); press('down', 2); assert.deepEqual(chosen(), [2]);
  press('up', 3); assert.deepEqual(chosen(), []);
  press('a'); assert.equal(m.active, false);
});

test('the party stays recognised under an action menu or a message', () => {
  const { gb, m, run, press } = start(), put = (c, r, id) => { gb.vram[0x1800 + r * 32 + c] = id; };
  press('start');
  for (let r = 4; r < 18; r++) for (let c = 6; c < 20; c++) put(c, r, 0x7f);
  run(20); assert.ok(m.active, 'with a menu over the right side');
  for (let r = 11; r < 18; r++) for (let c = 0; c < 20; c++) put(c, r, 0x7f);
  put(11, 2, 0x60); put(12, 2, 0x61);
  run(20); assert.ok(m.active, 'with a message over the last line');
  gb.vram.fill(0x7f, 0x1800, 0x1c00); put(5, 5, 0x80);
  run(20); assert.equal(m.active, false, 'another screen falls back to 2D');
});

test('the bag is cut out of its frame, and turns when another pocket opens', () => {
  const { gb, m, press, run, seen } = start();
  press('b');
  assert.equal(m.active && m.kind, 'bag'); assert.equal(m.figures.length, 1);
  const at = (x, y) => m.solid[0][y * PIC_W + x];
  assert.equal(at(0, 0), 0); assert.equal(at(39, 12), 0, 'frame'); assert.equal(at(4, 4), 0, 'background'); assert.equal(at(20, 14), 1);
  assert.deepEqual([m.huds.length, m.huds[0].pal], [1, 4]);
  assert.equal(m.slide.from, 5, 'the list is kept and the flat bag left out');
  const { turns, opened } = m;
  press('right'); assert.equal(m.turns, turns + 1); assert.equal(m.opened, opened, 'still the same visit');
  press('down'); assert.equal(m.turns, turns + 1);
  press('b'); run(20); assert.equal(m.active, false);
  assert.ok(!seen.includes('flat')); assert.equal(gb.cart.dirty, false);
});

test('a frame is only taken off when there is one', () => {
  const shades = Uint8Array.from(BAGS[0].join(''), Number), framed = labelOf(shades, 40, 24);
  assert.equal(framed[0], 0); assert.ok(count([...framed].map((v) => v === 2)) > 200);
  const open = shades.map((v, i) => (i % 40 < 3 || i % 40 > 36 || i < 80 || i >= 880 ? 0 : v)), l = labelOf(open, 40, 24);
  assert.equal(count(l), 960);
  const box = (label) => cutOut(label, 40, 24, new Uint8Array(960), new Uint8Array(960));
  assert.deepEqual(box(framed), box(l));
});

test('opening a menu during a battle does not start the battle again', () => {
  const { gb, b, m, press, run } = start();
  press('up', 3); press('right', 7);
  for (let i = 0; i < 8 && !b.active; i++) press(i & 1 ? 'right' : 'left');
  assert.ok(b.active); assert.equal(b.started, 1);
  const map = gb.vram.slice(0x1800, 0x1c00), text = 'CANCEL'.split('').map((c) => 0x80 + c.charCodeAt(0) - 65);
  gb.vram.fill(0x7f, 0x1800, 0x1c00); gb.vram.set(text, 0x1800 + 11 * 32 + 1); gb.vram[0x1800] = 0x7a;
  gb.wram[0x300] = 20; gb.wram[0x301] = 8; gb.wram[0x302] = 16; // one creature, copied to the hardware by the game itself
  run(12); assert.equal(m.kind, 'party'); assert.equal(b.active, false);
  gb.vram.set(map, 0x1800); gb.wram.fill(0, 0x300, 0x303);
  run(12); assert.equal(m.active, false); assert.ok(b.active); assert.equal(b.started, 1);
});

test('tall grass is kept away from the menu scene', () => {
  const { w, press } = start();
  press('up', 3); press('right', 5);
  assert.ok(w.snap);
  const g = w.snap.grid, x = Math.round(w.snap.px / 16) + g.border, y = Math.round(w.snap.py / 16) + g.border;
  g.kinds[y * g.cw + x] = KIND.GRASS;
  const near = (a) => { let n = 0; for (let j = -3; j < 3; j++) for (let i = -3; i < 3; i++) if (a.kinds[(j + a.border) * a.cw + i + a.border] === KIND.GRASS) n++; return n; };
  assert.equal(near(buildArena(w.snap, { clear: true })), 0); assert.ok(near(buildArena(w.snap)) > 0);
});

test('the panel shows the list without the flat bag, the pocket name or the creatures', () => {
  globalThis.ImageData ??= class { constructor(data, width, height) { Object.assign(this, { data, width, height }); } };
  const canvas = () => { const c = { style: { setProperty() {} }, classList: { toggle() {} }, width: 0, height: 0, getContext: () => ({ putImageData: (i) => { c.image = new Uint32Array(i.data.buffer); }, clearRect() {} }) }; return c; };
  const { gb, m, press } = start(), hud = canvas(), other = canvas(), panel = canvas(), screen = new FlatScreen(panel, [hud, other]);
  const draw = () => screen.draw(gb, { textOnly: true, smooth: false, over: m }), at = (x, y) => panel.image[y * 160 + x], paper = () => screen.lut[gb.bgPal[0] | (gb.bgPal[1] << 8)];
  const inked = (x0, y0, x1, y1) => { let n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (at(x, y) !== paper()) n++; return n; };
  press('b'); draw();
  assert.equal(inked(0, 8, 32, 96), 0, 'nothing left of the list'); assert.ok(inked(32, 16, 120, 24) > 20, 'the first item, moved to the middle');
  assert.equal(hud.hidden, false); assert.equal(hud.width, 40); assert.ok(new Set(hud.image).size > 1, 'the name has its own label'); assert.equal(other.hidden, true);
  press('b'); press('start'); draw();
  assert.equal(inked(8, 0, 24, 88), 0, 'no creatures on the list'); assert.ok(inked(0, 8, 8, 16) > 0, 'the cursor stays'); assert.equal(hud.hidden, true);
});
