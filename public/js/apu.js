// Four-channel Game Boy sound unit. Runs lazily in small batches and box-filters down to the output rate.
const DUTY = [0b00000001, 0b10000001, 0b10000111, 0b01111110];
const READ_MASK = [
  0x80, 0x3f, 0x00, 0xff, 0xbf, 0xff, 0x3f, 0x00, 0xff, 0xbf, 0x7f, 0xff, 0x9f, 0xff, 0xbf,
  0xff, 0xff, 0x00, 0x00, 0xbf, 0x00, 0x00, 0x70,
];
const NOISE_DIV = [8, 16, 32, 48, 64, 80, 96, 112];

const channel = () => ({
  on: false, dac: false, timer: 0, period: 0, pos: 0, len: 0, lenOn: false,
  vol: 0, envTimer: 0, freq: 0, sweepTimer: 0, sweepOn: false, shadow: 0, lfsr: 0x7fff,
});

export class APU {
  constructor(sampleRate = 48000) {
    this.regs = new Uint8Array(0x17);
    this.wave = new Uint8Array(16);
    this.ch = [channel(), channel(), channel(), channel()];
    this.power = true;
    this.seq = 0;
    this.seqTimer = 8192;
    this.pending = 0;
    this.setRate(sampleRate);
    this.accL = 0; this.accR = 0; this.accT = 0;
    this.capL = 0; this.capR = 0;
    this.out = new Float32Array(16384); // interleaved stereo, drained by the host
    this.outLen = 0;
    this.regs[0x14] = 0x77; this.regs[0x15] = 0xf3;
  }

  setRate(rate) { this.cyclesPerSample = 4194304 / rate; }

  add(cycles) {
    this.pending += cycles;
    if (this.pending >= 32) this.flush();
  }

  flush() {
    let left = this.pending;
    this.pending = 0;
    while (left > 0) {
      const n = Math.min(left, 32);
      this.run(n);
      left -= n;
    }
  }

  run(cycles) {
    if (this.power) {
      this.seqTimer -= cycles;
      if (this.seqTimer <= 0) { this.seqTimer += 8192; this.clockSequencer(); }
    }
    const [a, b, w, n] = this.ch;
    for (const c of [a, b]) {
      if (!c.on) continue;
      c.timer -= cycles;
      while (c.timer <= 0) { c.timer += (2048 - c.freq) * 4; c.pos = (c.pos + 1) & 7; }
    }
    if (w.on) {
      w.timer -= cycles;
      while (w.timer <= 0) { w.timer += (2048 - w.freq) * 2; w.pos = (w.pos + 1) & 31; }
    }
    if (n.on) {
      n.timer -= cycles;
      const r = this.regs[0x12];
      const period = NOISE_DIV[r & 7] << (r >> 4);
      while (n.timer <= 0) {
        n.timer += period;
        const bit = (n.lfsr ^ (n.lfsr >> 1)) & 1;
        n.lfsr = (n.lfsr >> 1) | (bit << 14);
        if (r & 8) n.lfsr = (n.lfsr & ~0x40) | (bit << 6);
      }
    }
    this.mix(cycles);
  }

  mix(cycles) {
    const r = this.regs;
    let left = 0, right = 0;
    if (this.power) {
      const pan = r[0x15];
      for (let i = 0; i < 4; i++) {
        const c = this.ch[i];
        if (!c.dac) continue;
        let v = 0;
        if (c.on) {
          if (i < 2) v = (DUTY[r[i * 5 + 1] >> 6] >> c.pos) & 1 ? c.vol : 0;
          else if (i === 2) {
            const s = this.wave[c.pos >> 1];
            const shift = (r[0x0c] >> 5) & 3;
            v = shift ? ((c.pos & 1 ? s & 15 : s >> 4) >> (shift - 1)) : 0;
          } else v = c.lfsr & 1 ? 0 : c.vol;
        }
        const level = v / 7.5 - 1;
        if (pan & (0x10 << i)) left += level;
        if (pan & (1 << i)) right += level;
      }
      left *= (((r[0x14] >> 4) & 7) + 1) / 32;
      right *= ((r[0x14] & 7) + 1) / 32;
    }
    this.accL += left * cycles; this.accR += right * cycles; this.accT += cycles;
    if (this.accT >= this.cyclesPerSample) {
      const l = this.accL / this.accT, rr = this.accR / this.accT;
      this.accT -= this.cyclesPerSample;
      this.accL = left * this.accT; this.accR = right * this.accT;
      // DC blocker, like the output capacitor on the real board
      const ol = l - this.capL, or = rr - this.capR;
      this.capL = l - ol * 0.996; this.capR = rr - or * 0.996;
      if (this.outLen + 2 > this.out.length) this.outLen = 0;
      this.out[this.outLen++] = ol;
      this.out[this.outLen++] = or;
    }
  }

  clockSequencer() {
    const s = this.seq;
    this.seq = (s + 1) & 7;
    if (!(s & 1)) for (const c of this.ch) if (c.lenOn && c.len > 0 && --c.len === 0) c.on = false;
    if (s === 2 || s === 6) this.clockSweep();
    if (s === 7) {
      for (const i of [0, 1, 3]) {
        const c = this.ch[i], env = this.regs[i * 5 + 2], p = env & 7;
        if (!p) continue;
        if (--c.envTimer <= 0) {
          c.envTimer = p;
          if (env & 8) { if (c.vol < 15) c.vol++; } else if (c.vol > 0) c.vol--;
        }
      }
    }
  }

  sweepTarget() {
    const c = this.ch[0], r = this.regs[0], d = c.shadow >> (r & 7);
    const f = r & 8 ? c.shadow - d : c.shadow + d;
    if (f > 2047) c.on = false;
    return f;
  }

  clockSweep() {
    const c = this.ch[0], r = this.regs[0], period = (r >> 4) & 7;
    if (--c.sweepTimer > 0) return;
    c.sweepTimer = period || 8;
    if (!c.sweepOn || !period) return;
    const f = this.sweepTarget();
    if (f <= 2047 && r & 7) { c.shadow = c.freq = f; this.sweepTarget(); }
  }

  trigger(i) {
    const c = this.ch[i], r = this.regs, env = r[i * 5 + 2];
    c.on = c.dac;
    if (!c.len) c.len = i === 2 ? 256 : 64;
    if (i !== 2) { c.vol = env >> 4; c.envTimer = env & 7 || 8; }
    if (i < 2) c.timer = (2048 - c.freq) * 4;
    if (i === 2) { c.pos = 0; c.timer = (2048 - c.freq) * 2; }
    if (i === 3) { c.lfsr = 0x7fff; c.timer = NOISE_DIV[r[0x12] & 7] << (r[0x12] >> 4); }
    if (i === 0) {
      c.shadow = c.freq;
      c.sweepTimer = (r[0] >> 4) & 7 || 8;
      c.sweepOn = !!(r[0] & 0x77);
      if (r[0] & 7) this.sweepTarget();
    }
  }

  read(addr) {
    this.flush();
    if (addr >= 0xff30) return this.wave[addr - 0xff30];
    const i = addr - 0xff10;
    if (i === 0x16) {
      let v = this.power ? 0xf0 : 0x70;
      this.ch.forEach((c, n) => { if (c.on) v |= 1 << n; });
      return v;
    }
    return i < 0x16 ? this.regs[i] | READ_MASK[i] : 0xff;
  }

  write(addr, v) {
    this.flush();
    if (addr >= 0xff30) { this.wave[addr - 0xff30] = v; return; }
    const i = addr - 0xff10;
    if (i === 0x16) {
      const on = !!(v & 0x80);
      if (this.power && !on) { this.regs.fill(0); this.ch = this.ch.map(channel); }
      if (!this.power && on) this.seq = 0;
      this.power = on;
      return;
    }
    if (!this.power || i > 0x16) return;
    this.regs[i] = v;
    if (i >= 0x14) return;
    const n = Math.floor(i / 5), c = this.ch[n];
    switch (i % 5) {
      case 0: if (n === 2) { c.dac = !!(v & 0x80); if (!c.dac) c.on = false; } break;
      case 1: c.len = n === 2 ? 256 - v : 64 - (v & 63); break;
      case 2: if (n !== 2) { c.dac = !!(v & 0xf8); if (!c.dac) c.on = false; } break;
      case 3: c.freq = (c.freq & 0x700) | v; break;
      case 4:
        c.freq = (c.freq & 0xff) | ((v & 7) << 8);
        c.lenOn = !!(v & 0x40);
        if (v & 0x80) this.trigger(n);
    }
  }
}
