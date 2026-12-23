import test from 'node:test';
import assert from 'node:assert/strict';
import { GameBoy } from '../public/js/gb.js';
import { Scene } from '../public/js/scene.js';
import { KIND } from '../public/js/world.js';
import { buildArena } from '../public/js/battle.js';
import { cutOut, labelOf, PIC_W } from '../public/js/cutout.js';
import { FlatScreen } from '../public/js/screen.js';
import { buildDemo } from '../tools/build-demo.js';
import { PARTY, PORTRAITS, BAGS } from '../tools/creatures.js';

const ROM = buildDemo();
function start() {
  const gb = new GameBoy(ROM), scene = new Scene(gb), { world: w, battle: b, menu: m } = scene, seen = [];
  const run = (n) => { for (let i = 0; i < n; i++) { gb.runFrame(); scene.update(); seen.push(scene.view || 'flat'); } };
  const press = (k, n = 1) => { for (let i = 0; i < n; i++) { gb.setButton(k, true); run(4); gb.setButton(k, false); run(12); } if (m.fresh) m.read(); };
  run(30); seen.length = 0; // past the blank start-up frames
  return { gb, w, b, m, run, press, seen };
}
const count = (a) => a.reduce((n, v) => n + (v ? 1 : 0), 0);

/** The panel and the two labels, drawn without a browser. */
function panelOf(gb, m) {
  globalThis.ImageData ??= class { constructor(data, width, height) { Object.assign(this, { data, width, height }); } };
  const canvas = () => { const c = { style: { setProperty() {} }, classList: { toggle() {} }, width: 0, height: 0, getContext: () => ({ putImageData: (i) => { c.image = new Uint32Array(i.data.buffer); }, clearRect() {} }) }; return c; };
  const hud = canvas(), other = canvas(), panel = canvas(), screen = new FlatScreen(panel, [hud, other]);
  const draw = () => screen.draw(gb, { textOnly: true, smooth: false, over: m }), at = (x, y) => panel.image[y * 160 + x], paper = () => screen.lut[gb.bgPal[0] | (gb.bgPal[1] << 8)];
  const inked = (x0, y0, x1, y1) => { let n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (at(x, y) !== paper()) n++; return n; };
  return { hud, other, draw, inked };
}
/** Walks to the door of the first house and opens the boxes. */
function atBoxes() { const s = start(); s.press('left', 2); s.press('up', 2); s.press('a'); return s; }
const stands = (m, i) => { // the cut-out is exactly the drawn creature, mirrored on the stats page
  let same = 0, ink = 0;
  for (let y = 0; y < 56; y++) for (let x = 0; x < 56; x++) { const v = +PORTRAITS[i][y][m.kind === 'stats' ? 55 - x : x]; if (v) { ink++; if (m.solid[0][y * PIC_W + x] && m.art[y * 56 + x] === v) same++; } }
  return same === ink;
};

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
  assert.equal(m.slide.take[0][0], 5, 'the list is kept and the flat bag left out');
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
  const { gb, m, press } = start(), { hud, other, draw, inked } = panelOf(gb, m);
  press('b'); draw();
  assert.equal(inked(0, 8, 32, 96), 0, 'nothing left of the list'); assert.ok(inked(32, 16, 120, 24) > 20, 'the first item, moved to the middle');
  assert.equal(hud.hidden, false); assert.equal(hud.width, 40); assert.ok(new Set(hud.image).size > 1, 'the name has its own label'); assert.equal(other.hidden, true);
  press('b'); press('start'); draw();
  assert.equal(inked(8, 0, 24, 88), 0, 'no creatures on the list'); assert.ok(inked(0, 8, 8, 16) > 0, 'the cursor stays'); assert.equal(hud.hidden, true);
});

test('the stats page shows the creature in 3D, on every page and for every creature', () => {
  const { m, w, press, run, seen } = start();
  press('start'); press('down'); press('a');
  assert.equal(m.active && m.kind, 'stats'); assert.equal(m.figures.length, 1); assert.ok(stands(m, 1));
  const { turns, version, opened } = m;
  press('right', 2); assert.ok(stands(m, 1)); assert.deepEqual([m.turns, m.version, m.opened], [turns, version, opened], 'another page leaves the creature alone');
  for (const i of [2, 3, 4]) { press('down'); assert.ok(stands(m, i), PARTY[i].name); }
  assert.equal(m.turns, turns + 3);
  press('b'); assert.equal(m.active && m.kind, 'party'); assert.equal(m.figures.length, 5); assert.ok(m.figures[4].selected);
  press('b'); run(20); assert.equal(m.active, false); assert.ok(w.visible); assert.ok(!seen.includes('flat'));
});

test('the boxes show the chosen creature in 3D, and nobody on the last line', () => {
  const { m, w, press, run, seen } = atBoxes();
  assert.equal(m.active && m.kind, 'box'); assert.ok(stands(m, 1)); assert.equal(m.under, false, 'the cursor stays on the list');
  press('down'); assert.ok(stands(m, 2)); assert.deepEqual([...m.huds[0]], [1, 12, 6, 14], 'the name is as wide as it needs to be');
  press('down', 3); assert.equal(m.active, true); assert.equal(m.figures.length, 0); assert.equal(m.huds.length, 0);
  press('up'); assert.ok(stands(m, 4));
  press('b'); run(20); assert.equal(m.active, false); assert.ok(w.visible); assert.ok(!seen.includes('flat'));
});

test('a picture that loads piece by piece only counts once it is complete', () => {
  const { gb, m, run } = atBoxes(), { turns, version } = m, next = gb.vram.slice(0x1000, 0x1000 + 784).reverse();
  for (let i = 0; i < 784; i += 128) { gb.vram.set(next.subarray(i, i + 128), 0x1000 + i); run(1); m.read(); assert.equal(m.version, version); assert.equal(m.turns, turns); }
  run(8); m.read(); assert.equal(m.turns, turns + 1); assert.equal(m.version, version + 1);
});

test('creatures in a box get their own colours where the game paints them orange', () => {
  const { gb, m, run } = atBoxes(), rom = gb.cart.rom.slice(), orange = [0xff, 0x01, 0x97, 0x01, 0xef, 0x00, 0, 0], colours = () => { run(30); m.read(); return new Set([...m.colour[0]].filter((_, i) => m.solid[0][i])); };
  gb.bgPal.set(orange, 8); assert.ok(colours().has(0x1ff), 'any other cartridge is shown as it is');
  gb.cart.rom = rom; gb.cart.header.code = 'AAUE'; gb.wram[0x700 + 3] = 25; gb.wram[0xa2b] = 1; gb.wram[0xa2a] = 0;
  const table = 2 * 0x4000 + 0x2d3d + 25 * 8; rom.set([0x34, 0x12, 0x78, 0x56, 0x11, 0x11, 0x22, 0x22], table);
  assert.deepEqual([...colours()].sort((a, b) => a - b), [0, 0x1234, 0x5678, 0x7fff]);
  gb.wram[0x1020] = 0x2a; gb.wram[0x1021] = 0xaa; gb.wram[0x700 + 0] = 25; gb.wram[0xa2b] = 0;
  assert.ok(colours().has(0x2222), 'and a rare one its rare colours');
  gb.bgPal.set([0xff, 0x7f, 1, 0, 2, 0, 0, 0], 8); assert.ok(colours().has(1), 'once picked, the game knows best');
});

test('the panel keeps the stats and the box list whole', () => {
  const s = start(), stats = panelOf(s.gb, s.m);
  s.press('start'); s.press('a'); stats.draw();
  assert.equal(stats.inked(0, 0, 32, 56), 0); assert.ok(stats.inked(32, 16, 100, 24) > 20, 'the name, moved to the middle'); assert.equal(stats.inked(128, 0, 160, 56), 0); assert.ok(stats.inked(0, 56, 160, 64) >= 320, 'the line below spans the panel'); assert.equal(stats.hud.hidden, true);
  const { gb, m, run } = atBoxes(), box = panelOf(gb, m), put = (c, r, ...ids) => gb.vram.set(ids, 0x1800 + r * 32 + c);
  box.draw();
  assert.equal(box.inked(0, 0, 32, 112), 0); assert.ok(box.inked(39, 32, 48, 40) > 0, 'the cursor'); assert.equal(box.inked(128, 0, 160, 112), 0); assert.equal(box.inked(0, 112, 160, 120), 0, 'the name is not on the list');
  assert.equal(box.hud.hidden, false); assert.deepEqual([box.hud.width, box.hud.height], [72, 16], 'level and name, without the empty row between them');
  put(14, 11, 0x79, 0x7a, 0x7a, 0x7a, 0x7a, 0x7b); for (const r of [12, 13, 14]) put(14, r, 0x7c, 0x7f, 0x7f, 0x7f, 0x7f, 0x7c); put(14, 15, 0x7d, 0x7a, 0x7a, 0x7a, 0x7a, 0x7e); put(16, 15, 0x7f);
  run(4); m.read(); assert.equal(m.active && m.kind, 'box'); assert.equal(m.slide.by, 0, 'a question over the text box stays in one piece');
});
