// Game Boy Color core: CPU, memory map, picture unit, timers and the serial port.
// Every memory access advances the rest of the machine by one CPU cycle (4 clocks).
import { APU } from './apu.js';
import { Cart } from './cart.js';

export const FRAME_CLOCKS = 70224;
export const CLOCK_RATE = 4194304;
export const BUTTONS = { right: 0, left: 1, up: 2, down: 3, a: 4, b: 5, select: 6, start: 7 };

const FZ = 0x80, FN = 0x40, FH = 0x20, FC = 0x10;
const TIMER_PERIOD = [1024, 16, 64, 256];
const DMG_SHADES = [0x7fff, 0x5294, 0x294a, 0x0000];

export class GameBoy {
  constructor(rom, { save = null, now, sampleRate = 48000 } = {}) {
    this.cart = new Cart(rom, { save, now });
    this.apu = new APU(sampleRate);
    this.cgb = this.cart.header.cgb;

    this.r = new Uint8Array(8); // B C D E H L - A
    this.f = 0; this.sp = 0xfffe; this.pc = 0x100;
    this.ime = false; this.eiDelay = 0; this.halted = false; this.haltBug = false;

    this.vram = new Uint8Array(0x4000);
    this.wram = new Uint8Array(0x8000);
    this.oam = new Uint8Array(0xa0);
    this.hram = new Uint8Array(0x7f);
    this.bgPal = new Uint8Array(64).fill(0xff);
    this.objPal = new Uint8Array(64).fill(0xff);
    this.vbk = 0; this.svbk = 1; this.bcps = 0; this.ocps = 0;
    this.key1 = 0; this.dbl = false;
    this.ie = 0; this.if = 1;

    this.div = 0x1ea0; this.tima = 0; this.tma = 0; this.tac = 0; this.timerAcc = 0;
    this.joyp = 0x30; this.keys = 0; // bit set = pressed

    this.sb = 0; this.sc = 0;
    this.serialLeft = 0;      // CPU clocks until our own (internal clock) transfer ends
    this.serialReply = -1;    // byte that came back from the other side
    this.serialRemote = false;// a cable is plugged in and will answer
    this.stalled = false;     // frozen until the other side answers
    this.onFrame = null;      // called at the start of each vertical blank, while state matches the picture
    this.onTransfer = null;   // (byte, endClock) => boolean: true when a cable will answer

    this.lcdc = 0x91; this.stat = 0; this.scy = 0; this.scx = 0; this.ly = 0; this.lyc = 0;
    this.bgp = 0xfc; this.obp0 = 0xff; this.obp1 = 0xff; this.wy = 0; this.wx = 0; this.dma = 0;
    this.mode = 2; this.dot = 0; this.winLine = 0; this.statLine = false;
    this.hdmaSrc = 0; this.hdmaDst = 0; this.hdmaLeft = 0; this.hdmaOn = false;

    this.clock = 0; this.frame = 0; this.offDots = 0;
    this.fb = new Uint16Array(160 * 144);   // colour (15-bit) being drawn
    this.meta = new Uint8Array(160 * 144);  // bits 0-2 background palette, 3 window, 4 sprite on top
    this.front = new Uint16Array(160 * 144);
    this.frontMeta = new Uint8Array(160 * 144);
    // For taking a picture apart: background colour under any sprite, and the tile (bits 0-9) and shade (10-11) it came from.
    this.under = new Uint16Array(160 * 144); this.cells = new Uint16Array(160 * 144);
    this.frontUnder = new Uint16Array(160 * 144); this.frontCells = new Uint16Array(160 * 144);
    this.bgIdx = new Uint8Array(160);
    this.bgPri = new Uint8Array(160);

    if (this.cgb) { this.r.set([0, 0, 0xff, 0x56, 0, 0x0d, 0, 0x11]); this.f = 0x80; }
    else {
      this.r.set([0, 0x13, 0, 0xd8, 1, 0x4d, 0, 0x01]); this.f = 0xb0;
      this.syncDmgPalettes();
    }
  }

  // ---- host interface ----

  setButton(name, down) {
    const bit = 1 << BUTTONS[name];
    const before = this.keys;
    this.keys = down ? before | bit : before & ~bit;
    if (down && !(before & bit)) this.if |= 0x10;
  }

  /** Run until `target` clocks, or until the serial port has to wait for the other player. */
  runUntil(target) {
    while (this.clock < target && !this.stalled) this.step();
  }

  runFrame() { this.runUntil(this.clock + FRAME_CLOCKS); }

  /** The other side answered the transfer we started. */
  finishTransfer(byte) {
    this.serialReply = byte;
    if (this.stalled) { this.stalled = false; this.endTransfer(); }
  }

  get serialArmed() { return (this.sc & 0x81) === 0x80; }

  /** The other side drives the clock: swap bytes. */
  clockIn(byte) {
    const out = this.sb;
    this.sb = byte; this.sc &= 0x7f; this.if |= 8;
    return out;
  }

  endTransfer() {
    this.sb = this.serialReply < 0 ? 0xff : this.serialReply;
    this.serialReply = -1; this.serialRemote = false;
    this.sc &= 0x7f; this.if |= 8;
  }

  /** Read without side effects or timing, for the renderer and tests. WRAM bank 1 unless given. */
  peek(a, bank = 1) {
    if (a < 0x8000) return this.cart.peek(bank, a);
    if (a < 0xa000) return this.vram[a - 0x8000];
    if (a >= 0xc000 && a < 0xd000) return this.wram[a - 0xc000];
    if (a >= 0xd000 && a < 0xe000) return this.wram[bank * 0x1000 + a - 0xd000];
    if (a >= 0xff80 && a < 0xffff) return this.hram[a - 0xff80];
    return 0xff;
  }

  // ---- timing ----

  tick() {
    const c = this.dbl ? 2 : 4;
    this.clock += c;
    this.div = (this.div + 4) & 0xffff;
    if (this.tac & 4) {
      this.timerAcc += 4;
      const p = TIMER_PERIOD[this.tac & 3];
      if (this.timerAcc >= p) {
        this.timerAcc -= p;
        if (this.tima === 0xff) { this.tima = this.tma; this.if |= 4; } else this.tima++;
      }
    }
    if (this.serialLeft > 0) {
      this.serialLeft -= 4;
      if (this.serialLeft <= 0) {
        this.serialLeft = 0;
        if (this.serialRemote && this.serialReply < 0) this.stalled = true;
        else this.endTransfer();
      }
    }
    this.apu.add(c);
    if (this.lcdc & 0x80) this.tickLcd(c);
    else {
      this.offDots += c;
      if (this.offDots >= FRAME_CLOCKS) { this.offDots -= FRAME_CLOCKS; this.fb.fill(0x7fff); this.under.fill(0x7fff); this.meta.fill(0); this.cells.fill(0); this.present(); }
    }
  }

  present() {
    this.front.set(this.fb);
    this.frontMeta.set(this.meta); this.frontUnder.set(this.under); this.frontCells.set(this.cells);
    this.frame++;
    if (this.onFrame) this.onFrame();
  }

  tickLcd(c) {
    this.dot += c;
    if (this.mode === 2) {
      if (this.dot >= 80) { this.mode = 3; this.updateStat(); }
    } else if (this.mode === 3) {
      if (this.dot >= 252) {
        this.renderLine();
        this.mode = 0; this.updateStat();
        if (this.hdmaOn) this.hdmaBlock();
      }
    }
    if (this.dot >= 456) {
      this.dot -= 456;
      this.ly++;
      if (this.ly === 144) { this.mode = 1; this.if |= 1; this.present(); }
      else if (this.ly === 154) { this.ly = 0; this.mode = 2; this.winLine = 0; }
      else if (this.ly < 144) this.mode = 2;
      this.updateStat();
    }
  }

  updateStat() {
    const s = this.stat;
    const line = !!((s & 0x40 && this.ly === this.lyc) || (s & 0x20 && this.mode === 2)
      || (s & 0x10 && this.mode === 1) || (s & 0x08 && this.mode === 0));
    if (line && !this.statLine) this.if |= 2;
    this.statLine = line;
  }

  hdmaBlock() {
    for (let i = 0; i < 16; i++) {
      this.vram[this.vbk * 0x2000 + (this.hdmaDst & 0x1fff)] = this.busRead(this.hdmaSrc);
      this.hdmaSrc = (this.hdmaSrc + 1) & 0xffff; this.hdmaDst = (this.hdmaDst + 1) & 0x1fff;
    }
    if (--this.hdmaLeft < 0) { this.hdmaOn = false; this.hdmaLeft = 0x7f; }
  }

  // ---- picture ----

  renderLine() {
    const ly = this.ly, row = ly * 160, { vram, fb, meta, under, cells, bgIdx, bgPri, lcdc, cgb } = this;
    const bgOn = cgb || lcdc & 1;
    const signed = !(lcdc & 0x10);
    const winOn = (lcdc & 0x20) && (cgb || lcdc & 1) && ly >= this.wy && this.wx < 167;
    const winX = winOn ? this.wx - 7 : 160;
    const pal = this.bgPal;

    const span = (from, to, map, px0, py, isWin) => {
      for (let x = from; x < to; x++) {
        const px = (px0 + x) & 255;
        const cell = map + ((py >> 3) << 5) + (px >> 3);
        const id = vram[cell], attr = cgb ? vram[0x2000 + cell] : 0;
        const fy = attr & 0x40 ? 7 - (py & 7) : py & 7;
        const base = (signed ? 0x1000 + ((id << 24) >> 24) * 16 : id * 16) + (attr & 8 ? 0x2000 : 0) + fy * 2;
        const bit = attr & 0x20 ? px & 7 : 7 - (px & 7);
        const ci = ((vram[base] >> bit) & 1) | (((vram[base + 1] >> bit) & 1) << 1);
        const p = (attr & 7) * 8 + ci * 2;
        bgIdx[x] = ci; bgPri[x] = attr & 0x80;
        fb[row + x] = under[row + x] = pal[p] | ((pal[p + 1] & 0x7f) << 8);
        cells[row + x] = (base >> 4) | (ci << 10);
        meta[row + x] = (attr & 7) | (isWin ? 8 : 0);
      }
    };

    if (bgOn) span(0, Math.max(0, Math.min(160, winX)), lcdc & 8 ? 0x1c00 : 0x1800, this.scx, (this.scy + ly) & 255, false);
    else { bgIdx.fill(0); bgPri.fill(0); fb.fill(0x7fff, row, row + 160); meta.fill(0, row, row + 160); cells.fill(0, row, row + 160); }
    if (winOn && winX < 160) {
      span(Math.max(0, winX), 160, lcdc & 0x40 ? 0x1c00 : 0x1800, -winX, this.winLine, true);
      this.winLine++;
    }
    if (lcdc & 2) this.renderSprites(ly, row);
  }

  renderSprites(ly, row) {
    const { oam, vram, fb, meta, bgIdx, bgPri, lcdc, cgb } = this;
    const h = lcdc & 4 ? 16 : 8;
    const list = [];
    for (let i = 0; i < 160 && list.length < 10; i += 4) {
      const y = oam[i] - 16;
      if (ly >= y && ly < y + h) list.push(i);
    }
    if (!cgb) list.sort((a, b) => oam[a + 1] - oam[b + 1] || a - b);
    for (let n = list.length - 1; n >= 0; n--) {
      const i = list[n], sx = oam[i + 1] - 8, attr = oam[i + 3];
      let line = ly - (oam[i] - 16);
      if (attr & 0x40) line = h - 1 - line;
      const tile = h === 16 ? oam[i + 2] & 0xfe : oam[i + 2];
      const base = tile * 16 + line * 2 + (cgb && attr & 8 ? 0x2000 : 0);
      const p0 = (cgb ? attr & 7 : (attr >> 4) & 1) * 8;
      for (let k = 0; k < 8; k++) {
        const x = sx + k;
        if (x < 0 || x >= 160) continue;
        const bit = attr & 0x20 ? k : 7 - k;
        const ci = ((vram[base] >> bit) & 1) | (((vram[base + 1] >> bit) & 1) << 1);
        if (!ci) continue;
        const master = !cgb || lcdc & 1;
        if (master && bgIdx[x] && (attr & 0x80 || bgPri[x])) continue;
        fb[row + x] = this.objPal[p0 + ci * 2] | ((this.objPal[p0 + ci * 2 + 1] & 0x7f) << 8);
        meta[row + x] |= 16;
      }
    }
  }

  syncDmgPalettes() {
    const put = (pal, n, reg) => {
      for (let i = 0; i < 4; i++) {
        const c = DMG_SHADES[(reg >> (i * 2)) & 3];
        pal[n * 8 + i * 2] = c & 255; pal[n * 8 + i * 2 + 1] = c >> 8;
      }
    };
    put(this.bgPal, 0, this.bgp); put(this.objPal, 0, this.obp0); put(this.objPal, 1, this.obp1);
  }

  // ---- memory ----

  rd(a) { this.tick(); return this.busRead(a); }
  wr(a, v) { this.tick(); this.busWrite(a, v & 255); }

  busRead(a) {
    if (a < 0x8000) return this.cart.read(a);
    if (a < 0xa000) return this.vram[this.vbk * 0x2000 + a - 0x8000];
    if (a < 0xc000) return this.cart.readRam(a);
    if (a >= 0xe000 && a < 0xfe00) a -= 0x2000;
    if (a < 0xd000) return this.wram[a - 0xc000];
    if (a < 0xe000) return this.wram[this.svbk * 0x1000 + a - 0xd000];
    if (a < 0xfea0) return this.oam[a - 0xfe00];
    if (a < 0xff00) return 0;
    if (a >= 0xff80 && a < 0xffff) return this.hram[a - 0xff80];
    if (a === 0xffff) return this.ie;
    if (a >= 0xff10 && a < 0xff40) return this.apu.read(a);
    return this.readIo(a & 0xff);
  }

  busWrite(a, v) {
    if (a < 0x8000) return this.cart.write(a, v);
    if (a < 0xa000) { this.vram[this.vbk * 0x2000 + a - 0x8000] = v; return; }
    if (a < 0xc000) return this.cart.writeRam(a, v);
    if (a >= 0xe000 && a < 0xfe00) a -= 0x2000;
    if (a < 0xd000) { this.wram[a - 0xc000] = v; return; }
    if (a < 0xe000) { this.wram[this.svbk * 0x1000 + a - 0xd000] = v; return; }
    if (a < 0xfea0) { this.oam[a - 0xfe00] = v; return; }
    if (a < 0xff00) return;
    if (a >= 0xff80 && a < 0xffff) { this.hram[a - 0xff80] = v; return; }
    if (a === 0xffff) { this.ie = v; return; }
    if (a >= 0xff10 && a < 0xff40) return this.apu.write(a, v);
    this.writeIo(a & 0xff, v);
  }

  readIo(p) {
    switch (p) {
      case 0x00: {
        let v = 0x0f;
        if (!(this.joyp & 0x10)) v &= ~(this.keys & 0x0f);
        if (!(this.joyp & 0x20)) v &= ~(this.keys >> 4);
        return 0xc0 | (this.joyp & 0x30) | (v & 0x0f);
      }
      case 0x01: return this.sb;
      case 0x02: return this.sc | (this.cgb ? 0x7c : 0x7e);
      case 0x04: return this.div >> 8;
      case 0x05: return this.tima;
      case 0x06: return this.tma;
      case 0x07: return this.tac | 0xf8;
      case 0x0f: return this.if | 0xe0;
      case 0x40: return this.lcdc;
      case 0x41: return 0x80 | (this.stat & 0x78) | (this.ly === this.lyc ? 4 : 0) | (this.lcdc & 0x80 ? this.mode : 0);
      case 0x42: return this.scy;
      case 0x43: return this.scx;
      case 0x44: return this.ly;
      case 0x45: return this.lyc;
      case 0x46: return this.dma;
      case 0x47: return this.bgp;
      case 0x48: return this.obp0;
      case 0x49: return this.obp1;
      case 0x4a: return this.wy;
      case 0x4b: return this.wx;
    }
    if (!this.cgb) return 0xff;
    switch (p) {
      case 0x4d: return (this.dbl ? 0x80 : 0) | 0x7e | (this.key1 & 1);
      case 0x4f: return 0xfe | this.vbk;
      case 0x55: return (this.hdmaOn ? 0 : 0x80) | (this.hdmaLeft & 0x7f);
      case 0x68: return this.bcps | 0x40;
      case 0x69: return this.bgPal[this.bcps & 63];
      case 0x6a: return this.ocps | 0x40;
      case 0x6b: return this.objPal[this.ocps & 63];
      case 0x70: return 0xf8 | this.svbk;
    }
    return 0xff;
  }

  writeIo(p, v) {
    switch (p) {
      case 0x00: this.joyp = v & 0x30; return;
      case 0x01: this.sb = v; return;
      case 0x02: this.writeSc(v); return;
      case 0x04: this.div = 0; this.timerAcc = 0; return;
      case 0x05: this.tima = v; return;
      case 0x06: this.tma = v; return;
      case 0x07: this.tac = v & 7; return;
      case 0x0f: this.if = v & 0x1f; return;
      case 0x40: {
        const was = this.lcdc & 0x80;
        this.lcdc = v;
        if (was && !(v & 0x80)) { this.ly = 0; this.dot = 0; this.mode = 0; this.offDots = 0; this.statLine = false; }
        if (!was && v & 0x80) { this.ly = 0; this.dot = 0; this.mode = 2; this.winLine = 0; this.updateStat(); }
        return;
      }
      case 0x41: this.stat = v & 0x78; if (this.lcdc & 0x80) this.updateStat(); return;
      case 0x42: this.scy = v; return;
      case 0x43: this.scx = v; return;
      case 0x45: this.lyc = v; if (this.lcdc & 0x80) this.updateStat(); return;
      case 0x46: this.dma = v; for (let i = 0; i < 160; i++) this.oam[i] = this.busRead((v << 8) + i); return;
      case 0x47: this.bgp = v; if (!this.cgb) this.syncDmgPalettes(); return;
      case 0x48: this.obp0 = v; if (!this.cgb) this.syncDmgPalettes(); return;
      case 0x49: this.obp1 = v; if (!this.cgb) this.syncDmgPalettes(); return;
      case 0x4a: this.wy = v; return;
      case 0x4b: this.wx = v; return;
    }
    if (!this.cgb) return;
    switch (p) {
      case 0x4d: this.key1 = v & 1; return;
      case 0x4f: this.vbk = v & 1; return;
      case 0x51: this.hdmaSrc = (this.hdmaSrc & 0xff) | (v << 8); return;
      case 0x52: this.hdmaSrc = (this.hdmaSrc & 0xff00) | (v & 0xf0); return;
      case 0x53: this.hdmaDst = (this.hdmaDst & 0xff) | ((v & 0x1f) << 8); return;
      case 0x54: this.hdmaDst = (this.hdmaDst & 0x1f00) | (v & 0xf0); return;
      case 0x55:
        if (this.hdmaOn && !(v & 0x80)) { this.hdmaOn = false; return; }
        this.hdmaLeft = v & 0x7f;
        if (v & 0x80) { this.hdmaOn = true; return; }
        for (let n = this.hdmaLeft; n >= 0; n--) {
          this.hdmaBlock();
          for (let i = this.dbl ? 16 : 8; i > 0; i--) this.tick();
        }
        this.hdmaOn = false; this.hdmaLeft = 0x7f;
        return;
      case 0x68: this.bcps = v & 0xbf; return;
      case 0x69: this.bgPal[this.bcps & 63] = v; if (this.bcps & 0x80) this.bcps = 0x80 | ((this.bcps + 1) & 63); return;
      case 0x6a: this.ocps = v & 0xbf; return;
      case 0x6b: this.objPal[this.ocps & 63] = v; if (this.ocps & 0x80) this.ocps = 0x80 | ((this.ocps + 1) & 63); return;
      case 0x70: this.svbk = (v & 7) || 1; return;
    }
  }

  writeSc(v) {
    this.sc = v & (this.cgb ? 0x83 : 0x81);
    this.serialLeft = 0; this.serialReply = -1; this.serialRemote = false;
    if ((v & 0x81) !== 0x81) return;
    this.serialLeft = this.cgb && v & 2 ? 128 : 4096;
    if (this.onTransfer) this.serialRemote = this.onTransfer(this.sb, this.clock + this.serialLeft / (this.dbl ? 2 : 1));
  }

  // ---- processor ----

  get hl() { return (this.r[4] << 8) | this.r[5]; }
  set hl(v) { this.r[4] = v >> 8; this.r[5] = v; }

  imm() { const v = this.rd(this.pc); this.pc = (this.pc + 1) & 0xffff; return v; }
  imm16() { const lo = this.imm(); return lo | (this.imm() << 8); }
  get8(i) { return i === 6 ? this.rd(this.hl) : this.r[i]; }
  set8(i, v) { if (i === 6) this.wr(this.hl, v); else this.r[i] = v; }
  get16(i) { return i === 3 ? this.sp : (this.r[i * 2] << 8) | this.r[i * 2 + 1]; }
  set16(i, v) { if (i === 3) this.sp = v & 0xffff; else { this.r[i * 2] = v >> 8; this.r[i * 2 + 1] = v; } }
  push(v) {
    this.tick();
    this.sp = (this.sp - 1) & 0xffff; this.wr(this.sp, v >> 8);
    this.sp = (this.sp - 1) & 0xffff; this.wr(this.sp, v);
  }
  pop() {
    const lo = this.rd(this.sp); this.sp = (this.sp + 1) & 0xffff;
    const hi = this.rd(this.sp); this.sp = (this.sp + 1) & 0xffff;
    return (hi << 8) | lo;
  }
  cond(i) { return i === 0 ? !(this.f & FZ) : i === 1 ? !!(this.f & FZ) : i === 2 ? !(this.f & FC) : !!(this.f & FC); }

  step() {
    if (this.halted) {
      this.tick();
      if (this.ie & this.if & 0x1f) this.halted = false;
      else return;
    }
    if (this.eiDelay && --this.eiDelay === 0) this.ime = true;
    const pending = this.ie & this.if & 0x1f;
    if (this.ime && pending) {
      this.ime = false; this.eiDelay = 0;
      this.tick();
      this.push(this.pc);
      const n = 31 - Math.clz32(pending & -pending);
      this.if &= ~(1 << n);
      this.pc = 0x40 + n * 8;
      this.tick();
      return;
    }
    const op = this.imm();
    if (this.haltBug) { this.haltBug = false; this.pc = (this.pc - 1) & 0xffff; }
    this.exec(op);
  }

  alu(kind, v) {
    const a = this.r[7], carry = this.f & FC ? 1 : 0;
    let res, f = 0;
    switch (kind) {
      case 0: case 1: {
        const c = kind ? carry : 0;
        res = a + v + c;
        if ((a & 15) + (v & 15) + c > 15) f |= FH;
        if (res > 255) f |= FC;
        break;
      }
      case 2: case 3: case 7: {
        const c = kind === 3 ? carry : 0;
        res = a - v - c; f = FN;
        if ((a & 15) - (v & 15) - c < 0) f |= FH;
        if (res < 0) f |= FC;
        break;
      }
      case 4: res = a & v; f = FH; break;
      case 5: res = a ^ v; break;
      default: res = a | v;
    }
    res &= 255;
    if (!res) f |= FZ;
    this.f = f;
    if (kind !== 7) this.r[7] = res;
  }

  exec(op) {
    const x = op >> 6, y = (op >> 3) & 7, z = op & 7, r = this.r;
    if (x === 1) {
      if (op !== 0x76) { this.set8(y, this.get8(z)); return; }
      if (!this.ime && !this.eiDelay && this.ie & this.if & 0x1f) this.haltBug = true;
      else this.halted = true;
      return;
    }
    if (x === 2) { this.alu(y, this.get8(z)); return; }
    if (x === 0) {
      const p = y >> 1;
      switch (z) {
        case 0:
          if (y === 0) return;
          if (y === 1) { const a = this.imm16(); this.wr(a, this.sp & 255); this.wr((a + 1) & 0xffff, this.sp >> 8); return; }
          if (y === 2) { // STOP: only the speed switch matters here
            this.pc = (this.pc + 1) & 0xffff;
            if (this.key1 & 1) { this.dbl = !this.dbl; this.key1 = 0; }
            this.div = 0;
            return;
          }
          { const d = (this.imm() << 24) >> 24; if (y === 3 || this.cond(y - 4)) { this.tick(); this.pc = (this.pc + d) & 0xffff; } }
          return;
        case 1:
          if (!(y & 1)) { this.set16(p, this.imm16()); return; }
          {
            const a = this.hl, b = this.get16(p), s = a + b;
            this.tick();
            this.f = (this.f & FZ) | ((a & 0xfff) + (b & 0xfff) > 0xfff ? FH : 0) | (s > 0xffff ? FC : 0);
            this.hl = s & 0xffff;
          }
          return;
        case 2: {
          const a = p < 2 ? this.get16(p) : this.hl;
          if (y & 1) r[7] = this.rd(a); else this.wr(a, r[7]);
          if (p === 2) this.hl = (a + 1) & 0xffff;
          if (p === 3) this.hl = (a - 1) & 0xffff;
          return;
        }
        case 3: this.tick(); this.set16(p, (this.get16(p) + (y & 1 ? -1 : 1)) & 0xffff); return;
        case 4: { const v = (this.get8(y) + 1) & 255; this.f = (this.f & FC) | (v ? 0 : FZ) | (v & 15 ? 0 : FH); this.set8(y, v); return; }
        case 5: { const v = (this.get8(y) - 1) & 255; this.f = (this.f & FC) | FN | (v ? 0 : FZ) | ((v & 15) === 15 ? FH : 0); this.set8(y, v); return; }
        case 6: this.set8(y, this.imm()); return;
        case 7: this.accOp(y); return;
      }
    }
    switch (z) {
      case 0:
        if (y < 4) { this.tick(); if (this.cond(y)) { this.pc = this.pop(); this.tick(); } return; }
        if (y === 4) { this.wr(0xff00 + this.imm(), r[7]); return; }
        if (y === 6) { r[7] = this.rd(0xff00 + this.imm()); return; }
        {
          const d = this.imm(), s = (d << 24) >> 24;
          const f = ((this.sp & 15) + (d & 15) > 15 ? FH : 0) | ((this.sp & 255) + d > 255 ? FC : 0);
          this.tick();
          if (y === 5) { this.tick(); this.sp = (this.sp + s) & 0xffff; } else this.hl = (this.sp + s) & 0xffff;
          this.f = f;
        }
        return;
      case 1:
        if (!(y & 1)) {
          const v = this.pop(), p = y >> 1;
          if (p === 3) { r[7] = v >> 8; this.f = v & 0xf0; } else this.set16(p, v);
          return;
        }
        if (y === 1 || y === 3) { this.pc = this.pop(); this.tick(); if (y === 3) this.ime = true; return; }
        if (y === 5) { this.pc = this.hl; return; }
        this.tick(); this.sp = this.hl; return;
      case 2:
        if (y < 4) { const a = this.imm16(); if (this.cond(y)) { this.tick(); this.pc = a; } return; }
        if (y === 4) { this.wr(0xff00 + r[1], r[7]); return; }
        if (y === 6) { r[7] = this.rd(0xff00 + r[1]); return; }
        { const a = this.imm16(); if (y === 5) this.wr(a, r[7]); else r[7] = this.rd(a); }
        return;
      case 3:
        if (y === 0) { const a = this.imm16(); this.tick(); this.pc = a; return; }
        if (y === 1) { this.execCb(this.imm()); return; }
        if (y === 6) { this.ime = false; this.eiDelay = 0; return; }
        if (y === 7) { if (!this.ime && !this.eiDelay) this.eiDelay = 2; return; }
        break;
      case 4:
        if (y < 4) { const a = this.imm16(); if (this.cond(y)) { this.push(this.pc); this.pc = a; } return; }
        break;
      case 5:
        if (!(y & 1)) { const p = y >> 1; this.push(p === 3 ? (r[7] << 8) | this.f : this.get16(p)); return; }
        if (y === 1) { const a = this.imm16(); this.push(this.pc); this.pc = a; return; }
        break;
      case 6: this.alu(y, this.imm()); return;
      case 7: this.push(this.pc); this.pc = y * 8; return;
    }
    // Undefined opcode: real hardware locks up.
    this.pc = (this.pc - 1) & 0xffff;
  }

  accOp(y) {
    const r = this.r, a = r[7];
    switch (y) {
      case 0: r[7] = (a << 1) | (a >> 7); this.f = a & 0x80 ? FC : 0; return;
      case 1: r[7] = (a >> 1) | (a << 7); this.f = a & 1 ? FC : 0; return;
      case 2: r[7] = (a << 1) | (this.f & FC ? 1 : 0); this.f = a & 0x80 ? FC : 0; return;
      case 3: r[7] = (a >> 1) | (this.f & FC ? 0x80 : 0); this.f = a & 1 ? FC : 0; return;
      case 4: { // DAA
        let adj = 0, c = this.f & FC;
        if (this.f & FH || (!(this.f & FN) && (a & 15) > 9)) adj |= 6;
        if (c || (!(this.f & FN) && a > 0x99)) { adj |= 0x60; c = FC; }
        r[7] = this.f & FN ? a - adj : a + adj;
        this.f = (this.f & FN) | c | (r[7] ? 0 : FZ);
        return;
      }
      case 5: r[7] = ~a; this.f |= FN | FH; return;
      case 6: this.f = (this.f & FZ) | FC; return;
      case 7: this.f = (this.f & FZ) | (this.f & FC ? 0 : FC);
    }
  }

  execCb(op) {
    const x = op >> 6, y = (op >> 3) & 7, z = op & 7;
    let v = this.get8(z);
    if (x === 1) { this.f = (this.f & FC) | FH | (v & (1 << y) ? 0 : FZ); return; }
    if (x === 2) { this.set8(z, v & ~(1 << y)); return; }
    if (x === 3) { this.set8(z, v | (1 << y)); return; }
    const old = this.f & FC ? 1 : 0;
    let c;
    switch (y) {
      case 0: c = v >> 7; v = (v << 1) | c; break;
      case 1: c = v & 1; v = (v >> 1) | (c << 7); break;
      case 2: c = v >> 7; v = (v << 1) | old; break;
      case 3: c = v & 1; v = (v >> 1) | (old << 7); break;
      case 4: c = v >> 7; v <<= 1; break;
      case 5: c = v & 1; v = (v >> 1) | (v & 0x80); break;
      case 6: c = 0; v = (v >> 4) | (v << 4); break;
      default: c = v & 1; v >>= 1;
    }
    v &= 255;
    this.f = (v ? 0 : FZ) | (c ? FC : 0);
    this.set8(z, v);
  }
}
