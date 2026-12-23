import test from 'node:test';
import assert from 'node:assert/strict';
import { GameBoy } from '../public/js/gb.js';
import { World, KIND } from '../public/js/world.js';
import { Battle, buildArena } from '../public/js/battle.js';
import { PIC_W } from '../public/js/cutout.js';
import { buildScene } from '../public/js/models.js';
import { buildDemo } from '../tools/build-demo.js';
import { LAMPSNAIL } from '../tools/creatures.js';

const ROM = buildDemo();
/** Boots Meadow and walks through the tall grass until a battle starts. */
function fight() {
  const gb = new GameBoy(ROM), w = new World(gb), b = new Battle(gb, w);
  const run = (n) => { for (let i = 0; i < n; i++) { gb.runFrame(); if (b.update()) w.suspend(); else w.update(); } };
  const press = (k, n = 1) => { for (let i = 0; i < n; i++) { gb.setButton(k, true); run(4); gb.setButton(k, false); run(12); } };
  run(20); press('up', 3); press('right', 7);
  assert.equal(b.active, false); assert.ok(w.visible);
  for (let i = 0; i < 8 && !b.active; i++) press(i & 1 ? 'right' : 'left');
  assert.ok(b.active, 'a battle started');
  b.read();
  return { gb, w, b, run, press };
}
const count = (a) => a.reduce((n, v) => n + (v ? 1 : 0), 0);

test('a battle is recognised, and running away returns to the map', () => {
  const { gb, w, b, run, press } = fight();
  assert.equal(w.visible, false);
  press('b'); run(10);
  assert.equal(gb.peek(0xd116), 0); assert.equal(b.active, false); assert.ok(w.visible);
  assert.equal(w.px, gb.peek(0xda03) * 16); assert.equal(w.py, gb.peek(0xda02) * 16);
});

test('creatures are cut out with their pale insides, without the background', () => {
  const { b } = fight(), at = (x, y) => b.solid[0][y * PIC_W + 96 + x];
  assert.equal(at(33, 24), 1, 'the white of the lantern is part of the body');
  assert.equal(at(1, 1), 0); assert.equal(at(54, 10), 0);
  LAMPSNAIL.forEach((row, y) => [...row].forEach((c, x) => { if (c !== '0') assert.equal(at(x, y), 1, `drawn pixel ${x},${y}`); }));
  assert.ok(count(b.solid[1]) > 900);
  assert.ok(b.bulge[0][24 * PIC_W + 96 + 33] > b.bulge[0][24 * PIC_W + 96 + 15], 'thicker in the middle than at the rim');
});

test('the overlay keeps names, bars and text, and fills menu boxes', () => {
  const { b, gb } = fight(), shown = (c, r) => b.mask[r * 20 + c];
  assert.equal(b.huds.length, 2);
  assert.ok(shown(1, 0) && shown(12, 9) && shown(5, 15)); assert.ok(!shown(14, 3) && !shown(3, 8));
  const put = (c, r, id) => { gb.vram[0x1800 + r * 32 + c] = id; };
  for (let c = 4; c < 16; c++) { put(c, 4, 0x7a); put(c, 10, 0x7a); }
  for (let r = 4; r <= 10; r++) for (let c = 4; c < 16; c++) if (r > 4 && r < 10) put(c, r, c === 4 || c === 15 ? 0x7c : 0x7f);
  b.detect(); b.read();
  assert.ok(shown(8, 5), 'inside of a menu box'); assert.ok(!shown(2, 5), 'outside of it');
  assert.equal(b.huds.find((h) => h.who === 1).covered, true); assert.equal(b.huds.find((h) => h.who === 0).covered, false);
});

test('attack effects fly in the scene, and picture parts drawn with sprites join the picture', () => {
  const { b, gb, run } = fight();
  gb.setButton('a', true); run(3); gb.setButton('a', false); run(6); b.read();
  assert.equal(b.effects.length, 1); assert.equal(b.effects[0].tile, 9);
  const row = Array.from({ length: 6 }, (_, i) => [16 + 80, 8 + 96 + i * 8, 9, 0]).flat();
  gb.oam.fill(0); gb.oam.set(row); b.read();
  assert.equal(b.effects.length, 0, 'a party counter stays on its status box'); assert.ok(b.huds.find((h) => h.who === 1).sprites);
  const before = count(b.solid[1]);
  gb.vram.set(gb.vram.subarray(0x1000 + 0x40 * 16, 0x1000 + 0x41 * 16), 60 * 16); // the game copies a picture tile for a sprite
  gb.oam.fill(0); gb.oam.set([16 + 40, 8 + 24, 60, 0]);
  b.read();
  assert.equal(b.effects.length, 0); assert.notEqual(count(b.solid[1]), before);
});

test('beating the foe removes its picture and the battle stays 3D until it is over', () => {
  const { b, run, gb } = fight();
  for (let i = 0; i < 3; i++) { gb.setButton('a', true); run(3); gb.setButton('a', false); run(42); }
  b.read();
  assert.ok(b.active); assert.equal(b.box[0], null); assert.ok(b.box[1]);
  run(60); assert.equal(b.active, false);
});

test('other full screens during a battle fall back to 2D', () => {
  const { b, gb, run } = fight();
  gb.vram.fill(0x7f, 0x1800, 0x1c00); run(12);
  assert.equal(gb.peek(0xd116), 1); assert.equal(b.active, false);
});

test('the arena reuses the last good map, not the overwritten one', () => {
  const { w, gb } = fight();
  assert.equal(gb.wram[0x700], 0xa5, 'the battle overwrote the map in memory');
  assert.ok([...w.snap.grid.kinds].includes(KIND.WATER));
  const a = buildArena(w.snap), s = buildScene(a), mid = a.kinds[a.border * a.cw + a.border];
  assert.ok([KIND.FLOOR, KIND.GRASS].includes(mid)); assert.ok(s.trees.length > 100); assert.ok(s.tufts.length > 100);
  assert.ok(s.mesh.every(Number.isFinite));
});
