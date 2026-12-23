import test from 'node:test';
import assert from 'node:assert/strict';
import { GameBoy } from '../public/js/gb.js';
import { LinkCable } from '../public/js/link.js';
import { buildDemo } from '../tools/build-demo.js';
import { assemble, finishHeader } from '../tools/asm.js';

// Negotiates who drives the clock (the way two-player games of the era do), then swaps 256 bytes.
function exchangeRom(seed, delay) {
  const rom = new Uint8Array(0x10000);
  assemble(`
 org $58
 jp Serial
 org $150
 ld sp,$dfff
 ld a,$ff
 ld [$c000],a
 xor a
 ld [$c001],a
 ld [$c002],a
 ld [$c003],a
 ldh [$0f],a
 ld a,8
 ldh [$ff],a
 ei
Try: ld a,2
 ldh [$01],a
 ld a,$80
 ldh [$02],a
 call Wait
 ld a,[$c000]
 inc a
 jr nz,Go
 ld a,1
 ldh [$01],a
 ld a,$81
 ldh [$02],a
 call Wait
 ld a,[$c000]
 inc a
 jr z,Try
Go: ld a,[$c000]
 cp 2
 jr z,Drive
Follow: halt
 nop
 ld a,[$c002]
 and a
 jr z,Follow
 jr Done
Drive: call Wait
 call Wait
.next: xor a
 ld [$c003],a
 ld a,[$c001]
 xor ${seed}
 ldh [$01],a
 ld a,$81
 ldh [$02],a
.got: halt
 nop
 ld a,[$c003]
 and a
 jr z,.got
 ld b,60
.gap: dec b
 jr nz,.gap
 ld a,[$c002]
 and a
 jr z,.next
Done: jr Done
Wait: ld de,${delay}
.w: dec de
 ld a,d
 or e
 jr nz,.w
 ret
Serial: push af
 push hl
 ld a,[$c000]
 inc a
 jr nz,.data
 ldh a,[$01]
 cp 1
 jr z,.ext
 cp 2
 jr nz,.end
 ld [$c000],a
 jr .end
.ext: ld [$c000],a
 ld a,${seed}
 ldh [$01],a
 ld a,$80
 ldh [$02],a
 jr .end
.data: ld a,[$c001]
 ld l,a
 ld h,$c1
 ldh a,[$01]
 ld [hl],a
 inc l
 ld a,l
 ld [$c001],a
 jr nz,.more
 ld a,1
 ld [$c002],a
.more: ld a,1
 ld [$c003],a
 ld a,[$c000]
 cp 1
 jr nz,.end
 ld a,l
 xor ${seed}
 ldh [$01],a
 ld a,$80
 ldh [$02],a
.end: pop hl
 pop af
 reti
`, rom);
  return finishHeader(rom, { title: 'EXCHANGE' });
}

/** Two machines on one virtual timeline with one-way delay and jitter (in order, like TCP). */
function network(a, b, delayMs, jitterMs = 0) {
  let now = 0, rnd = 7;
  const queue = [], last = [0, 0];
  const random = () => (rnd = (rnd * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const cables = [];
  const sender = (to) => (m) => {
    last[to] = Math.max(last[to], now + delayMs + random() * jitterMs);
    queue.push({ at: last[to], to, m: structuredClone(m) });
  };
  cables[0] = new LinkCable(a, sender(1)); cables[1] = new LinkCable(b, sender(0));
  const bases = [a.clock, b.clock];
  return {
    cables,
    run(ms, until = () => false) {
      const end = now + ms;
      let frame = now;
      while (frame < end && !until()) {
        frame += 1000 / 60;
        for (;;) {
          queue.sort((x, y) => x.at - y.at);
          if (!queue.length || queue[0].at > frame) break;
          const q = queue.shift(); now = Math.max(now, q.at); cables[q.to].receive(q.m);
        }
        now = frame;
        [a, b].forEach((gb, i) => {
          bases[i] = Math.max(bases[i] + 70224, gb.clock - 70224 * 2);
          if (gb.stalled) bases[i] = gb.clock;
          cables[i].advance(Math.min(bases[i], gb.clock + 70224 * 2));
        });
      }
      return now;
    },
  };
}

for (const [delay, jitter] of [[0, 0], [2, 1], [25, 10], [90, 40]]) {
  test(`negotiates and swaps 256 bytes at ${delay} ms one-way delay`, () => {
    const a = new GameBoy(exchangeRom(0x35, 2503)), b = new GameBoy(exchangeRom(0xc2, 2911));
    const net = network(a, b, delay, jitter);
    const done = (g) => g.peek(0xc002) === 1;
    const ms = net.run(180000, () => done(a) && done(b));
    assert.ok(done(a) && done(b), 'both sides finished');
    assert.deepEqual([a.peek(0xc000), b.peek(0xc000)].sort(), [1, 2], 'one side drives, one follows');
    for (let i = 0; i < 256; i++) {
      assert.equal(a.peek(0xc100 + i), i ^ 0xc2); assert.equal(b.peek(0xc100 + i), i ^ 0x35);
    }
    console.log(`# ${delay} ms one-way: ${(ms / 1000).toFixed(1)} s of play time`);
  });
}

test('a heart sent in Meadow arrives on the other side', () => {
  const a = new GameBoy(buildDemo()), b = new GameBoy(buildDemo());
  const net = network(a, b, 30, 5);
  net.run(500);
  a.setButton('a', true); net.run(100); a.setButton('a', false); net.run(300);
  assert.ok(b.peek(0xc109) > 0); assert.equal(a.peek(0xc109), 0);
});

test('unplugging mid-transfer lets the game continue', () => {
  const a = new GameBoy(exchangeRom(1, 2500));
  const cable = new LinkCable(a, () => {});
  a.runUntil(70224 * 10);
  assert.ok(a.stalled);
  cable.unplug();
  const c = a.clock; a.runFrame();
  assert.ok(a.clock > c && !a.stalled);
});
