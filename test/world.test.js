import test from 'node:test';
import assert from 'node:assert/strict';
import { GameBoy } from '../public/js/gb.js';
import { World, KIND } from '../public/js/world.js';
import { buildScene, FLOATS } from '../public/js/models.js';
import { buildDemo, MAP } from '../tools/build-demo.js';

const boot = () => { const gb = new GameBoy(buildDemo()), w = new World(gb); for (let i = 0; i < 20; i++) { gb.runFrame(); w.update(); } return { gb, w }; };
const EXPECT = { G: KIND.FLOOR, F: KIND.FLOOR, P: KIND.FLOOR, T: KIND.TREE, H: KIND.GRASS, W: KIND.WATER, R: KIND.SOLID, V: KIND.SOLID, D: KIND.DOOR, C: KIND.SOLID, L: KIND.LEDGE };

test('the map in memory is recognised cell by cell', () => {
  const { w } = boot();
  assert.ok(w.visible);
  MAP.forEach((row, y) => [...row].forEach((c, x) => assert.equal(w.grid.kinds[(y + 6) * w.grid.cw + x + 6], EXPECT[c], `${c} at ${x},${y}`)));
});

test('the camera follows walking smoothly and settles on the cell', () => {
  const { gb, w } = boot();
  let prev = w.px, biggest = 0;
  gb.setButton('right', true);
  for (let i = 0; i < 30; i++) { gb.runFrame(); w.update(); biggest = Math.max(biggest, Math.abs(w.px - prev)); prev = w.px; assert.ok(w.visible); }
  gb.setButton('right', false);
  for (let i = 0; i < 20; i++) { gb.runFrame(); w.update(); }
  assert.ok(biggest <= 4, `largest jump ${biggest}px`);
  assert.equal(w.px, gb.peek(0xda03) * 16);
});

test('the player and neighbour are found; a text box keeps the 3D view', () => {
  const { gb, w } = boot();
  const s = w.sprites();
  assert.equal(s.length, 2);
  const p = s.find((g) => g.player);
  assert.deepEqual([p.wx, p.wz], [6.5, 8.5]);
  const n = s.find((g) => !g.player);
  assert.deepEqual([n.wx, n.wz], [6.5, 3.5]);
  gb.setButton('select', true); gb.runFrame(); gb.runFrame(); gb.setButton('select', false);
  for (let i = 0; i < 30; i++) { gb.runFrame(); w.update(); }
  assert.ok(w.visible && gb.wy === 112);
});

test('a screen that is not the map falls back to 2D', () => {
  const { gb, w } = boot();
  gb.vram.fill(3, 0x1800, 0x1c00);
  for (let i = 0; i < 20; i++) { gb.runFrame(); w.update(); }
  assert.equal(w.visible, false);
});

test('scene geometry is finite and has a tree per tree cell', () => {
  const { w } = boot();
  const s = buildScene(w.grid);
  assert.equal(s.trees.length / 4, [...w.grid.kinds].filter((k) => k === KIND.TREE).length);
  assert.equal(s.mesh.length % (FLOATS * 3), 0);
  assert.ok(s.mesh.every(Number.isFinite));
});

test('a game saved at the edge of the map starts in 3D', () => {
  const rom = buildDemo(), old = new GameBoy(rom);
  for (const [x, y] of [[12, 3], [2, 7], [13, 12]]) {
    old.cart.ram.set([0x5a, x, y]);
    const gb = new GameBoy(rom, { save: old.cart.exportSave() }), w = new World(gb);
    for (let i = 0; i < 20; i++) { gb.runFrame(); w.update(); }
    assert.ok(w.visible, `at ${x},${y}`); assert.deepEqual([w.px, w.py], [x * 16, y * 16]);
  }
});
