// Cartridge: header parsing, bank switching (ROM only, MBC1, MBC3 with clock, MBC5) and battery RAM.
const RAM_SIZES = [0, 0x800, 0x2000, 0x8000, 0x20000, 0x10000];

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return ((c ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0');
}

export function parseHeader(rom) {
  if (rom.length < 0x8000) throw new Error('This file is too small to be a Game Boy ROM.');
  let sum = 0;
  for (let i = 0x134; i <= 0x14c; i++) sum = (sum - rom[i] - 1) & 0xff;
  if (sum !== rom[0x14d]) throw new Error('This file is not a Game Boy ROM, or it is damaged (header checksum mismatch).');
  const cgb = rom[0x143] & 0x80;
  let title = '';
  for (let i = 0x134; i < (cgb ? 0x13f : 0x144) && rom[i]; i++) title += String.fromCharCode(rom[i]);
  const type = rom[0x147];
  const mbc = type === 0 || type === 8 || type === 9 ? 0
    : type <= 3 ? 1
    : type >= 0x0f && type <= 0x13 ? 3
    : type >= 0x19 && type <= 0x1e ? 5 : -1;
  if (mbc < 0) throw new Error(`This cartridge type (0x${type.toString(16)}) is not supported.`);
  return {
    title: title.trim(), cgb: !!cgb, type, mbc,
    rtc: type === 0x0f || type === 0x10,
    battery: [3, 9, 0x0f, 0x10, 0x13, 0x1b, 0x1e].includes(type),
    ramSize: RAM_SIZES[rom[0x149]] ?? 0,
    code: cgb ? String.fromCharCode(...rom.subarray(0x13f, 0x143)).replace(/[^A-Z0-9]/g, '') : '',
  };
}

export class Cart {
  constructor(rom, { save = null, now = () => Date.now() } = {}) {
    this.rom = rom;
    this.header = parseHeader(rom);
    this.banks = Math.max(2, rom.length >> 14);
    this.ram = new Uint8Array(this.header.ramSize);
    this.now = now;
    this.romBank = 1; this.ramBank = 0; this.ramOn = false; this.mode = 0; this.hi = 0;
    this.dirty = false;
    this.latched = new Uint8Array(5);
    this.latchPrev = 0xff;
    this.rtc = { seconds: 0, stamp: now(), halted: false, carry: false };
    if (save) this.importSave(save);
  }

  // The .sav layout is raw RAM followed by the common 48-byte clock footer, so files move between emulators.
  exportSave() {
    if (!this.header.rtc) return this.ram.slice();
    const out = new Uint8Array(this.ram.length + 48), v = new DataView(out.buffer);
    out.set(this.ram);
    const live = this.clockRegs();
    for (let i = 0; i < 5; i++) {
      v.setUint32(this.ram.length + i * 4, live[i], true);
      v.setUint32(this.ram.length + 20 + i * 4, this.latched[i], true);
    }
    v.setBigUint64(this.ram.length + 40, BigInt(Math.floor(this.now() / 1000)), true);
    return out;
  }

  importSave(bytes) {
    this.ram.set(bytes.subarray(0, this.ram.length));
    const extra = bytes.length - this.ram.length;
    if (!this.header.rtc || (extra !== 44 && extra !== 48)) return;
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length), o = this.ram.length;
    const reg = (i) => v.getUint32(o + i * 4, true) & 0xff;
    const days = reg(3) | ((reg(4) & 1) << 8);
    const stamp = extra === 48 ? Number(v.getBigUint64(o + 40, true)) : v.getUint32(o + 40, true);
    this.rtc = {
      seconds: reg(0) + reg(1) * 60 + reg(2) * 3600 + days * 86400,
      stamp: stamp * 1000, halted: !!(reg(4) & 0x40), carry: !!(reg(4) & 0x80),
    };
  }

  syncClock() {
    const t = this.now(), r = this.rtc;
    if (!r.halted) {
      const add = Math.max(0, Math.floor((t - r.stamp) / 1000));
      r.seconds += add; r.stamp += add * 1000;
    } else r.stamp = t;
    if (r.seconds >= 512 * 86400) { r.carry = true; r.seconds %= 512 * 86400; }
  }

  clockRegs() {
    this.syncClock();
    const s = this.rtc.seconds, d = Math.floor(s / 86400);
    return [s % 60, Math.floor(s / 60) % 60, Math.floor(s / 3600) % 24, d & 0xff,
      ((d >> 8) & 1) | (this.rtc.halted ? 0x40 : 0) | (this.rtc.carry ? 0x80 : 0)];
  }

  writeClock(i, v) {
    const c = this.clockRegs();
    c[i] = v; this.latched[i] = v;
    this.rtc.halted = !!(c[4] & 0x40); this.rtc.carry = !!(c[4] & 0x80);
    this.rtc.seconds = c[0] + c[1] * 60 + c[2] * 3600 + (c[3] | ((c[4] & 1) << 8)) * 86400;
    this.rtc.stamp = this.now();
    this.dirty = true;
  }

  read(a) {
    if (a < 0x4000) {
      if (this.header.mbc === 1 && this.mode) return this.rom[((this.hi << 5) % this.banks) * 0x4000 + a];
      return this.rom[a];
    }
    return this.rom[(this.romBank % this.banks) * 0x4000 + (a & 0x3fff)] ?? 0xff;
  }

  peek(bank, a) { return this.rom[a < 0x4000 ? a : (bank % this.banks) * 0x4000 + (a & 0x3fff)] ?? 0xff; }

  readRam(a) {
    if (!this.ramOn) return 0xff;
    if (this.header.mbc === 3 && this.ramBank >= 8) return this.latched[this.ramBank - 8] ?? 0xff;
    if (!this.ram.length) return 0xff;
    return this.ram[(this.ramBank * 0x2000 + (a & 0x1fff)) % this.ram.length];
  }

  writeRam(a, v) {
    if (!this.ramOn) return;
    if (this.header.mbc === 3 && this.ramBank >= 8) { if (this.ramBank <= 12) this.writeClock(this.ramBank - 8, v); return; }
    if (!this.ram.length) return;
    this.ram[(this.ramBank * 0x2000 + (a & 0x1fff)) % this.ram.length] = v;
    this.dirty = true;
  }

  write(a, v) {
    const m = this.header.mbc;
    if (m === 0) return;
    if (a < 0x2000) { this.ramOn = (v & 0x0f) === 0x0a; return; }
    if (m === 1) {
      if (a < 0x4000) this.lo = (v & 0x1f) || 1;
      else if (a < 0x6000) this.hi = v & 3;
      else this.mode = v & 1;
      this.romBank = (this.hi << 5) | (this.lo || 1);
      this.ramBank = this.mode ? this.hi : 0;
    } else if (m === 3) {
      if (a < 0x4000) this.romBank = (v & 0x7f) || 1;
      else if (a < 0x6000) this.ramBank = v & 0x0f;
      else { if (this.latchPrev === 0 && v === 1) this.latched.set(this.clockRegs()); this.latchPrev = v; }
    } else {
      if (a < 0x3000) this.romBank = (this.romBank & 0x100) | v;
      else if (a < 0x4000) this.romBank = (this.romBank & 0xff) | ((v & 1) << 8);
      else if (a < 0x6000) this.ramBank = v & 0x0f;
    }
  }
}
