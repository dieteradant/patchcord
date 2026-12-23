// A link cable that works over a slow network.
//
// On a real cable the side that starts a transfer drives the clock and the other side answers
// within the same millisecond. Online the answer takes a round trip, so:
//   - the side driving the clock freezes its emulated time until the answer arrives;
//   - the other side ("following") never lets its emulated time pass the driver's.
// Both games therefore see correct cable timing, and network delay only makes a transfer slower.
import { FRAME_CLOCKS } from './gb.js';

const ARM_GRACE = 4096;             // how long to wait for a follower that is still re-arming its port
const FOLLOW_IDLE = FRAME_CLOCKS * 30; // release the follower after this much cable silence

export class LinkCable {
  constructor(gb, send) {
    this.gb = gb; this.send = send;
    this.following = false;
    this.offset = 0; this.lastTransfer = 0;
    this.seq = 0; this.waiting = 0; this.transfers = 0;
    gb.onTransfer = (byte, end) => {
      this.following = false;
      this.waiting = ++this.seq;
      send({ k: 'x', n: this.waiting, t: end, b: byte });
      return true;
    };
  }

  /** Called by the host loop instead of gb.runUntil. */
  advance(target) {
    if (this.following) return;
    this.gb.runUntil(target);
    if (!this.following) this.send({ k: 't', t: this.gb.clock });
  }

  receive(m) {
    if (m.k === 'r') {
      if (m.n !== this.waiting) return;
      this.waiting = 0; this.transfers++;
      this.gb.finishTransfer(m.b & 255);
    } else if (m.k === 't') {
      if (!this.following) return;
      if (m.t - this.lastTransfer > FOLLOW_IDLE) this.following = false;
      this.catchUp(m.t + this.offset);
    } else if (m.k === 'x') this.answer(m);
  }

  catchUp(target) {
    // Bound the work a single message can cause.
    this.gb.runUntil(Math.min(target, this.gb.clock + FRAME_CLOCKS * 20));
  }

  answer(m) {
    const { gb } = this;
    const busy = () => gb.serialRemote; // we are driving the clock too: both sides read garbage
    if (!busy()) {
      if (!this.following) this.offset = gb.clock - m.t;
      this.catchUp(m.t + this.offset);
      const limit = gb.clock + ARM_GRACE;
      while (!gb.serialArmed && !gb.stalled && !busy() && gb.clock < limit) gb.step();
    }
    if (busy() || !gb.serialArmed) { this.send({ k: 'r', n: m.n, b: 0xff }); return; }
    this.following = true; this.lastTransfer = m.t; this.transfers++;
    this.send({ k: 'r', n: m.n, b: gb.clockIn(m.b & 255) });
  }

  unplug() {
    this.gb.onTransfer = null;
    this.following = false;
    if (this.gb.serialRemote) this.gb.finishTransfer(0xff);
  }
}
