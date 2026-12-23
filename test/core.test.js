import test from 'node:test';
import assert from 'node:assert/strict';
import { GameBoy } from '../public/js/gb.js';
import { buildDemo } from '../tools/build-demo.js';
import { assemble, finishHeader } from '../tools/asm.js';

const cart = (src, opt) => { const rom = new Uint8Array(0x10000); assemble(` org $150\n${src}`, rom); return finishHeader(rom, { title: 'T', ...opt }); };
const cpu = () => new GameBoy(cart('Loop: jr Loop'));

test('DAA corrects every BCD addition and subtraction', () => {
  const gb = cpu(), bcd = (n) => (Math.floor(n / 10) << 4) | n % 10;
  for (let a = 0; a < 100; a++) for (let b = 0; b < 100; b++) for (const c of [0, 1]) {
    gb.r[7] = bcd(a); gb.f = c ? 0x10 : 0; gb.alu(1, bcd(b)); gb.exec(0x27);
    assert.equal(gb.r[7], bcd((a + b + c) % 100)); assert.equal(!!(gb.f & 0x10), a + b + c > 99);
    gb.r[7] = bcd(a); gb.f = c ? 0x10 : 0; gb.alu(3, bcd(b)); gb.exec(0x27);
    assert.equal(gb.r[7], bcd((a - b - c + 200) % 100)); assert.equal(!!(gb.f & 0x10), a - b - c < 0);
  }
});

test('instruction timings match the published cycle table', () => {
  // machine cycles, conditional branches not taken; 0 = skipped (stop, halt, prefix, undefined)
  const T = [
    1,3,2,2,1,1,2,1,5,2,2,2,1,1,2,1, 0,3,2,2,1,1,2,1,3,2,2,2,1,1,2,1, 2,3,2,2,1,1,2,1,2,2,2,2,1,1,2,1, 2,3,2,2,3,3,3,1,2,2,2,2,1,1,2,1,
    ...Array.from({ length: 128 }, (_, i) => (i === 0x36 ? 0 : (i & 7) === 6 || (i < 64 && (i >> 3) === 6) ? 2 : 1)),
    2,3,3,4,3,4,2,4,2,4,3,0,3,6,2,4, 2,3,3,0,3,4,2,4,2,4,3,0,3,0,2,4, 3,3,2,0,0,4,2,4,4,1,4,0,0,0,2,4, 3,3,2,1,0,4,2,4,3,2,4,1,0,0,2,4,
  ];
  for (let op = 0; op < 256; op++) {
    if (!T[op]) continue;
    const gb = cpu();
    const cc = (op >> 3) & 3; // choose flags so the condition fails
    gb.f = cc === 0 ? 0x80 : cc === 2 ? 0x10 : 0;
    gb.pc = 0xc000; gb.sp = 0xc800; gb.hl = 0xc900; gb.wram[0] = op; gb.if = 0; gb.lcdc = 0;
    gb.step();
    assert.equal(gb.clock / 4, T[op], `opcode ${op.toString(16)}`);
  }
});

test('interrupts, timer and halt cooperate', () => {
  const rom = new Uint8Array(0x10000);
  assemble(` org $50\n inc b\n reti\n org $150\n ld sp,$c0ff\n ld b,0\n ld a,$f0\n ldh [$06],a\n ldh [$05],a\n ld a,5\n ldh [$07],a\n ld a,4\n ldh [$ff],a\n xor a\n ldh [$0f],a\n ei\nLoop: halt\n nop\n jr Loop`, rom);
  const gb = new GameBoy(finishHeader(rom, { title: 'T' }));
  gb.runUntil(256 * 100 + 200);
  assert.ok(Math.abs(gb.r[0] - 100) <= 1, `ticks: ${gb.r[0]}`);
});

test('one frame lasts 70224 clocks', () => {
  const gb = new GameBoy(buildDemo());
  gb.runFrame(); gb.runFrame();
  const f = gb.frame, c = gb.clock;
  gb.runUntil(c + 70224 * 60);
  assert.equal(gb.frame - f, 60);
});

test('Meadow: walking, collision, and saving', () => {
  const gb = new GameBoy(buildDemo());
  const run = (n) => { for (let i = 0; i < n; i++) gb.runFrame(); };
  const pos = () => [gb.peek(0xda03), gb.peek(0xda02)];
  run(20);
  assert.deepEqual(pos(), [6, 8]);
  assert.ok(new Set(gb.front).size > 8, 'draws a colourful frame');
  gb.setButton('right', true); run(9); gb.setButton('right', false); run(12);
  assert.ok(pos()[0] > 6);
  gb.setButton('down', true); run(120); gb.setButton('down', false); run(12);
  assert.ok(pos()[1] <= 13, 'the tree line stops the player');
  const again = new GameBoy(buildDemo(), { save: gb.cart.exportSave() });
  for (let i = 0; i < 20; i++) again.runFrame();
  assert.deepEqual([again.peek(0xda03), again.peek(0xda02)], pos());
});

test('cartridge clock survives a save and keeps counting', () => {
  let t = 1_000_000_000_000;
  const rom = cart('Loop: jr Loop', { type: 0x10 });
  const a = new GameBoy(rom, { now: () => t });
  a.cart.write(0, 10); a.cart.write(0x4000, 10); a.cart.writeRam(0xa000, 7); // 07:00
  const save = a.cart.exportSave();
  assert.equal(save.length, 0x8000 + 48);
  t += (3600 * 25 + 61) * 1000;
  const b = new GameBoy(rom, { save, now: () => t });
  assert.deepEqual(b.cart.clockRegs(), [1, 1, 8, 1, 0]);
});

test('rejects files that are not ROMs', () => {
  assert.throws(() => new GameBoy(new Uint8Array(100)), /too small/);
  assert.throws(() => new GameBoy(new Uint8Array(0x8000).fill(3)), /header checksum/);
});
