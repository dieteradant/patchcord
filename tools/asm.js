// A small two-pass assembler for the test cartridges. Supports the instructions they need, one per line.
const R8 = { b: 0, c: 1, d: 2, e: 3, h: 4, l: 5, '[hl]': 6, a: 7 };
const R16 = { bc: 0, de: 1, hl: 2, sp: 3 };
const RP = { bc: 0, de: 1, hl: 2, af: 3 };
const CC = { nz: 0, z: 1, nc: 2, c: 3 };
const ALU = { add: 0, adc: 1, sub: 2, sbc: 3, and: 4, xor: 5, or: 6, cp: 7 };
const CB = { rlc: 0, rrc: 1, rl: 2, rr: 3, sla: 4, sra: 5, swap: 6, srl: 7 };
const PLAIN = {
  nop: 0, halt: 0x76, stop: 0x10, di: 0xf3, ei: 0xfb, ret: 0xc9, reti: 0xd9, daa: 0x27, cpl: 0x2f,
  scf: 0x37, ccf: 0x3f, rlca: 7, rrca: 0xf, rla: 0x17, rra: 0x1f,
};

export function assemble(source, rom, { equ = {} } = {}) {
  const labels = { ...equ };
  for (const pass of [1, 2]) {
    let pc = 0, parent = '';
    const evalExpr = (text) => {
      const m = /^(lo|hi)\((.+)\)$/.exec(text);
      if (m) { const v = evalExpr(m[2]); return m[1] === 'lo' ? v & 255 : v >> 8; }
      return text.split(/(?=[+-])/).reduce((sum, term) => {
        const neg = term[0] === '-', t = term.replace(/^[+-]/, '').trim();
        let v;
        if (/^\$[0-9a-f]+$/i.test(t)) v = parseInt(t.slice(1), 16);
        else if (/^\d+$/.test(t)) v = parseInt(t, 10);
        else {
          v = labels[t[0] === '.' ? parent + t : t];
          if (v === undefined) { if (pass === 2) throw new Error(`Unknown symbol ${t}`); v = 0; }
        }
        return sum + (neg ? -v : v);
      }, 0);
    };
    const emit = (...bytes) => { for (const b of bytes) { if (pass === 2) rom[pc] = b & 255; pc++; } };
    const word = (v) => [v & 255, (v >> 8) & 255];
    const mem = (s) => /^\[(.+)\]$/.exec(s ?? '')?.[1];

    for (const raw of source.split('\n')) {
      let line = raw.replace(/;.*/, '').trim();
      if (!line) continue;
      const lab = /^([.\w]+):/.exec(line);
      if (lab) {
        const name = lab[1][0] === '.' ? parent + lab[1] : lab[1];
        if (lab[1][0] !== '.') parent = lab[1];
        labels[name] = pc;
        line = line.slice(lab[0].length).trim();
        if (!line) continue;
      }
      const [, op, rest = ''] = /^(\w+)\s*(.*)$/.exec(line);
      const args = rest ? rest.split(',').map((s) => s.trim()) : [];
      const [a, b] = args;
      const encodeOp = () => {
        if (op === 'org') { pc = evalExpr(a); return true; }
        if (op === 'db') { emit(...args.map(evalExpr)); return true; }
        if (op in PLAIN && !(op === 'ret' && a)) { emit(PLAIN[op]); if (op === 'stop') emit(0); return true; }
        if (op in ALU) {
          if (op === 'add' && a === 'hl') { emit(0x09 | (R16[b] << 4)); return true; }
          const v = b ?? a;
          if (v in R8) emit(0x80 | (ALU[op] << 3) | R8[v]); else emit(0xc6 | (ALU[op] << 3), evalExpr(v));
          return true;
        }
        if (op in CB) { emit(0xcb, (CB[op] << 3) | R8[a]); return true; }
        if (op === 'bit' || op === 'res' || op === 'set') {
          emit(0xcb, { bit: 0x40, res: 0x80, set: 0xc0 }[op] | (evalExpr(a) << 3) | R8[b]); return true;
        }
        if (op === 'inc' || op === 'dec') {
          if (a in R8) emit((op === 'inc' ? 4 : 5) | (R8[a] << 3)); else emit((op === 'inc' ? 3 : 0xb) | (R16[a] << 4));
          return true;
        }
        if (op === 'push' || op === 'pop') { emit((op === 'push' ? 0xc5 : 0xc1) | (RP[a] << 4)); return true; }
        if (op === 'ret') { emit(0xc0 | (CC[a] << 3)); return true; }
        if (op === 'jr') {
          const d = evalExpr(b ?? a) - (pc + 2);
          if (pass === 2 && (d < -128 || d > 127)) throw new Error('jr out of range');
          emit(b ? 0x20 | (CC[a] << 3) : 0x18, d); return true;
        }
        if (op === 'jp') {
          if (a === 'hl') emit(0xe9); else emit(b ? 0xc2 | (CC[a] << 3) : 0xc3, ...word(evalExpr(b ?? a)));
          return true;
        }
        if (op === 'call') { emit(b ? 0xc4 | (CC[a] << 3) : 0xcd, ...word(evalExpr(b ?? a))); return true; }
        if (op === 'ldh') { if (a === 'a') emit(0xf0, evalExpr(mem(b))); else emit(0xe0, evalExpr(mem(a))); return true; }
        if (op !== 'ld') return false;
        if (a in R8 && b in R8) { emit(0x40 | (R8[a] << 3) | R8[b]); return true; }
        if (a in R16 && !mem(b)) {
          if (a === 'sp' && b === 'hl') emit(0xf9); else emit(0x01 | (R16[a] << 4), ...word(evalExpr(b)));
          return true;
        }
        const ind = { '[bc]': 0x02, '[de]': 0x12, '[hl+]': 0x22, '[hl-]': 0x32 };
        if (a in ind) { emit(ind[a]); return true; }
        if (b in ind) { emit(ind[b] | 8); return true; }
        if (a in R8 && !mem(b)) { emit(0x06 | (R8[a] << 3), evalExpr(b)); return true; }
        if (a === 'a') { emit(0xfa, ...word(evalExpr(mem(b)))); return true; }
        if (b === 'a') { emit(0xea, ...word(evalExpr(mem(a)))); return true; }
        return false;
      };
      try {
        if (!encodeOp()) throw new Error('unknown instruction');
      } catch (e) { throw new Error(`${e.message}: "${raw.trim()}"`); }
    }
  }
  return labels;
}

export function finishHeader(rom, { title, type = 0x13, ram = 3, cgb = 0x80 }) {
  rom.set([0x00, 0xc3, 0x50, 0x01], 0x100);
  rom.fill(0, 0x134, 0x150);
  for (let i = 0; i < Math.min(11, title.length); i++) rom[0x134 + i] = title.charCodeAt(i);
  rom[0x143] = cgb; rom[0x147] = type; rom[0x149] = ram;
  rom[0x148] = Math.log2(rom.length / 0x8000);
  let h = 0;
  for (let i = 0x134; i <= 0x14c; i++) h = (h - rom[i] - 1) & 255;
  rom[0x14d] = h;
  let g = 0;
  rom.forEach((v, i) => { if (i !== 0x14e && i !== 0x14f) g = (g + v) & 0xffff; });
  rom[0x14e] = g >> 8; rom[0x14f] = g & 255;
  return rom;
}
