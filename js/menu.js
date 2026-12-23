// Recognises the bag and the party list, and lifts the bag or the creatures out of them. The lists, numbers
// and text stay the game's own and are shown on a panel beside the scene.
// Works from the finished frame, so it does not matter how the game scrolled it into place. The party size
// address is for the English Gold and Silver.
import { PIC_W, PIC_H, cutOut, labelOf } from './cutout.js';

const COLS = 20, ROWS = 18, PARTY_COUNT = 0xda22;
const HEADER = 0x28, BAG = 0x50, CANCEL = [0x82, 0x80, 0x8d, 0x82, 0x84], BAR = 0x60, CURSOR = 0xed, HOLLOW = 0xec;
const HOLD_FRAMES = 4, BLANK_FRAMES = 40;
const CELL = 24, STEP = 26, MARGIN = 4; // room around each 16x16 creature
export const BAG_SIZE = [40, 24];

export class Menu {
  constructor(gb, world) {
    this.gb = gb; this.world = world; this.active = false; this.fresh = false; this.kind = ''; this.good = 0; this.bad = 99; this.opened = 0;
    this.version = 0; this.key = 0; this.turns = 0; this.bagKey = 0;
    this.mask = new Uint8Array(COLS * ROWS).fill(1); this.huds = []; this.under = true; this.slide = null; this.figures = [];
    this.colour = [new Uint16Array(PIC_W * PIC_H)]; this.solid = [new Uint8Array(PIC_W * PIC_H)]; this.bulge = [new Uint8Array(PIC_W * PIC_H)];
  }

  /** Call once per frame. Returns true while the 3D menu can be trusted; `fresh` tells whether this very frame shows it. */
  update() {
    const kind = this.world.snap ? this.detect() : '';
    this.fresh = !!kind;
    if (kind) {
      this.good = kind === this.kind ? this.good + 1 : 1; this.bad = 0;
      if (kind !== this.kind) { this.kind = kind; this.active = false; }
    } else { this.bad++; this.good = 0; }
    if (!this.active && this.good >= 2) { this.active = true; this.opened++; }
    if (this.active && this.bad > (this.blank() ? BLANK_FRAMES : HOLD_FRAMES)) this.active = false;
    if (!this.active && !kind) this.kind = '';
    return this.active;
  }

  /** Nothing but one colour: the game is between two screens. */
  blank() { const { front } = this.gb; for (let i = 97; i < front.length; i += 97) if (front[i] !== front[0]) return false; return true; }

  /** Tile number at a screen cell, as the game writes it, or -1. */
  tile(c, r) { const v = this.gb.frontCells[(r * 160 + c) * 8] & 1023; return v & 512 || v < 128 ? -1 : v >= 256 ? v - 256 : v; }

  detect() {
    const { gb } = this;
    if (!gb.cgb || !(gb.lcdc & 0x80)) return '';
    let n = 0;
    for (let c = 0; c < COLS; c++) if (this.tile(c, 0) === HEADER + c) n++;
    if (n >= 16) {
      n = 0;
      for (let i = 0; i < 15; i++) if (this.tile(i % 5, 3 + Math.floor(i / 5)) === BAG + i) n++;
      return n >= 12 ? 'bag' : '';
    }
    const count = this.count = gb.peek(PARTY_COUNT);
    if (count < 1 || count > 6 || !(gb.lcdc & 2) || !this.parts(count).length) return '';
    if (CANCEL.every((id, i) => this.tile(1 + i, 1 + count * 2) === id)) return 'party';
    if (this.kind !== 'party') return '';
    for (let i = 0; i < count; i++) if (this.tile(11, 2 + i * 2) === BAR && this.tile(12, 2 + i * 2) === BAR + 1) return 'party'; // a message covers the last line
    return '';
  }

  /** Hardware sprites that belong to the creatures, with the line each stands on. Last drawn first. */
  parts(count) {
    const { gb } = this, tall = gb.lcdc & 4, out = [];
    for (let i = 156; i >= 0; i -= 4) for (let n = 0; n < (tall ? 2 : 1); n++) {
      const y = gb.oam[i] - 16 + n * 8, x = gb.oam[i + 1] - 8, id = gb.oam[i + 2], attr = gb.oam[i + 3], slot = y >> 4;
      if (x < 0 || x > 16 || slot < 0 || slot >= count) continue;
      out.push({ slot, x, y, attr, tile: (tall ? (id & 0xfe) | (attr & 0x40 ? 1 - n : n) : id) + (attr & 8 ? 512 : 0) });
    }
    return out;
  }

  /** Takes the current frame apart. Call before drawing, while `fresh`. */
  read() {
    this.mask.fill(1); this.huds = []; this.slide = null;
    if (this.kind === 'bag') this.readBag(); else this.readParty();
  }

  /** Writes one cut-out into the shared picture. */
  place(label, colour, w, h, atX, options) {
    const solid = new Uint8Array(w * h), bulge = new Uint8Array(w * h), box = cutOut(label, w, h, solid, bulge, options);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, o = y * PIC_W + atX + x;
      this.solid[0][o] = solid[i]; this.bulge[0][o] = bulge[i]; this.colour[0][o] = colour[i];
    }
    return box && [box[0] + atX, box[1], box[2] + atX, box[3]];
  }

  changed(...arrays) {
    let key = this.kind.length;
    for (const a of arrays) for (let i = 0; i < a.length; i++) key = (Math.imul(key, 31) + a[i]) | 0;
    if (key === this.key) return false;
    this.key = key; this.version++; this.solid[0].fill(0); this.bulge[0].fill(0);
    return true;
  }

  readBag() {
    const { frontCells, frontUnder } = this.gb, [w, h] = BAG_SIZE, shades = new Uint8Array(w * h), colour = new Uint16Array(w * h);
    // The bag and the pocket's name leave a gap on the left, so the list moves over to the middle.
    this.slide = { area: [0, 1, 19, 11], from: 5, by: 3 };
    this.huds = [Object.assign([0, 7, 4, 9], { who: 0, covered: false, sprites: false, pal: 4 })];
    let shape = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, from = (y + 24) * 160 + x;
      shades[i] = frontCells[from] >> 10; colour[i] = frontUnder[from]; shape = (Math.imul(shape, 31) + shades[i]) | 0;
    }
    if (shape !== this.bagKey) { this.bagKey = shape; this.turns++; } // another pocket
    if (this.changed(shades, colour)) this.bag = this.place(labelOf(shades, w, h), colour, w, h, 0, { round: 9 });
    this.figures = this.bag ? [{ slot: 0, box: this.bag, anchor: [w / 2, this.bag[3]], selected: false }] : [];
  }

  readParty() {
    const { gb } = this, { count } = this, parts = this.parts(count), paper = gb.bgPal[0] | ((gb.bgPal[1] & 0x7f) << 8);
    const cells = Array.from({ length: count }, () => ({ label: new Uint8Array(CELL * CELL), colour: new Uint16Array(CELL * CELL).fill(paper), left: 99 }));
    for (const p of parts) cells[p.slot].left = Math.min(cells[p.slot].left, p.x);
    for (const p of parts) {
      const { label, colour, left } = cells[p.slot], pal = (p.attr & 7) * 8;
      for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) {
        const x = p.x - left + MARGIN + u, y = p.y - p.slot * 16 - 4 + MARGIN + v, i = y * CELL + x;
        if (x < 0 || y < 0 || x >= CELL || y >= CELL) continue;
        const at = p.tile * 16 + (p.attr & 0x40 ? 7 - v : v) * 2, bit = p.attr & 0x20 ? u : 7 - u, ci = ((gb.vram[at] >> bit) & 1) | (((gb.vram[at + 1] >> bit) & 1) << 1);
        if (ci) { label[i] = 2; colour[i] = gb.objPal[pal + ci * 2] | ((gb.objPal[pal + ci * 2 + 1] & 0x7f) << 8); } else if (!label[i]) label[i] = 1;
      }
    }
    if (this.changed(...cells.flatMap((c) => [c.label, c.colour]))) this.boxes = cells.map((c, i) => this.place(c.label, c.colour, CELL, CELL, i * STEP, { gaps: false, round: 6 }));
    this.figures = cells.map((_, slot) => ({ slot, box: this.boxes[slot], anchor: [slot * STEP + CELL / 2, MARGIN + 16], selected: [CURSOR, HOLLOW].includes(this.tile(0, 1 + slot * 2)) })).filter((f) => f.box);
  }
}
