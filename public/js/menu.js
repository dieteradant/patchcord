// Recognises the bag, the party list, a creature's stats and the PC boxes, and lifts the bag or the creatures
// out of them. The lists, numbers and text stay the game's own and are shown on a panel beside the scene.
// Works from the finished frame, so it does not matter how the game scrolled it into place. The addresses are
// for the English Gold and Silver.
import { PIC_W, PIC_H, cutOut, labelOf } from './cutout.js';

const COLS = 20, ROWS = 18, PARTY_COUNT = 0xda22;
const HEADER = 0x28, BAG = 0x50, CANCEL = [0x82, 0x80, 0x8d, 0x82, 0x84], BAR = 0x60, CURSOR = 0xed, HOLLOW = 0xec;
const DIVIDER = 0x62, EMPTY = 0x7f, FRAME = [[8, 0, 0x79], [19, 0, 0x7b], [8, 2, 0x7d], [19, 2, 0x7e], [0, 15, 0x79], [0, 17, 0x7d], [19, 17, 0x7e]];
const PIC = 56, PIC_AT = { stats: [0, 0], box: [1, 4] }; // the 7x7 tile picture, and the cell it starts at
const BOX_LIST = 0xc700, BOX_SCROLL = 0xca2a, BOX_CURSOR = 0xca2b, BOX_GENES = 0xd020, COLOURS = [2, 0x6d3d], GAMES = ['AAUE', 'AAXE'], ORANGE = 0x1ff;
const HOLD_FRAMES = 4, BLANK_FRAMES = 40, SETTLE_FRAMES = 4, PICK_FRAMES = 20;
const CELL = 24, STEP = 26, MARGIN = 4; // room around each 16x16 creature
export const BAG_SIZE = [40, 24];

export class Menu {
  constructor(gb, world) {
    this.gb = gb; this.world = world; this.active = false; this.fresh = false; this.kind = ''; this.bad = 99; this.opened = 0;
    this.good = 0; this.next = ''; this.art = new Uint8Array(PIC * PIC); this.tint = null; this.seen = 0; this.same = 0; this.shape = 0; this.pick = 0; this.picked = 0;
    this.version = 0; this.key = 0; this.turns = 0; this.bagKey = 0;
    this.mask = new Uint8Array(COLS * ROWS).fill(1); this.huds = []; this.under = true; this.slide = null; this.figures = [];
    this.colour = [new Uint16Array(PIC_W * PIC_H)]; this.solid = [new Uint8Array(PIC_W * PIC_H)]; this.bulge = [new Uint8Array(PIC_W * PIC_H)];
  }

  /** Call once per frame. Returns true while the 3D menu can be trusted; `fresh` tells whether this very frame shows it. */
  update() {
    const found = this.world.snap ? this.detect() : '', kind = found && this.blank() ? '' : found;
    if (kind) { this.good = kind === this.next ? this.good + 1 : 1; this.next = kind; this.bad = 0; } else { this.bad++; this.good = 0; }
    // One menu may open another. The first stays up until the second can be trusted.
    if (this.good >= 2 && (!this.active || kind !== this.kind)) { this.active = true; this.kind = kind; this.opened++; this.forget(); }
    this.fresh = this.active && kind === this.kind;
    if (this.active && this.bad > (this.blank() ? BLANK_FRAMES : HOLD_FRAMES)) this.active = false;
    if (!this.active && !kind) this.kind = this.next = '';
    if (this.fresh && PIC_AT[kind]) this.watch();
    return this.active;
  }

  /** Nothing but one colour: the game is between two screens. */
  blank() { const { front } = this.gb; for (let i = 1; i < front.length; i++) if (front[i] !== front[0]) return false; return true; }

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
    n = 0;
    for (let c = 0; c < COLS; c++) if (this.tile(c, 7) === DIVIDER) n++;
    if (n === COLS && this.picture(0, 0)) return 'stats';
    if (FRAME.every(([c, r, id]) => this.tile(c, r) === id) && this.picture(1, 4)) return 'box';
    const count = this.count = gb.peek(PARTY_COUNT);
    if (count < 1 || count > 6 || !(gb.lcdc & 2) || !this.parts(count).length) return '';
    if (CANCEL.every((id, i) => this.tile(1 + i, 1 + count * 2) === id)) return 'party';
    if (this.kind !== 'party') return '';
    for (let i = 0; i < count; i++) if (this.tile(11, 2 + i * 2) === BAR && this.tile(12, 2 + i * 2) === BAR + 1) return 'party'; // a message covers the last line
    return '';
  }

  /** Whether a creature's picture is at a place: 'full', 'none' while that place is empty, or '' for anything else. The stats show it mirrored. */
  picture(c0, r0) {
    let plain = 0, mirrored = 0, none = 0;
    for (let c = 0; c < 7; c++) for (let r = 0; r < 7; r++) {
      const id = this.tile(c0 + c, r0 + r);
      if (id === c * 7 + r) plain++;
      if (id === (6 - c) * 7 + r) mirrored++;
      if (id === EMPTY) none++;
    }
    return Math.max(plain, mirrored) >= 40 ? 'full' : none >= 45 ? 'none' : '';
  }

  forget() { this.seen = this.shape = this.same = this.picked = this.pick = 0; this.tint = null; this.art.fill(0); }

  /** Follows the picture. The game loads a new one piece by piece, so it only counts once it stops changing. */
  watch() {
    const { gb } = this, [c0, r0] = PIC_AT[this.kind];
    if (this.picture(c0, r0) === 'none') { this.seen = this.shape = 0; return; }
    let seen = 7;
    for (let y = 0; y < PIC; y++) for (let x = 0, i = (r0 * 8 + y) * 160 + c0 * 8; x < PIC; x++, i++) seen = (Math.imul(seen, 31) + (gb.frontCells[i] >> 10)) | 0;
    this.same = seen === this.seen ? this.same + 1 : 0; this.seen = seen;
    const pick = this.kind === 'box' ? gb.peek(BOX_CURSOR) + gb.peek(BOX_SCROLL) + 1 : 0;
    this.picked = pick === this.pick ? this.picked + 1 : 0; this.pick = pick;
    const fresh = this.same >= SETTLE_FRAMES && seen !== this.shape;
    if (fresh) {
      this.shape = seen; this.turns++;
      for (let y = 0; y < PIC; y++) for (let x = 0; x < PIC; x++) this.art[y * PIC + x] = gb.frontCells[(r0 * 8 + y) * 160 + c0 * 8 + x] >> 10;
    }
    if (fresh || this.picked === PICK_FRAMES) this.tint = this.ownColours(); // two alike may still differ in colour
  }

  /** Boxes show every creature in orange until it is picked. Its own two colours are in the cartridge. */
  ownColours() {
    const { gb } = this, { cart } = gb;
    if (this.kind !== 'box' || !GAMES.includes(cart.header.code)) return null;
    const species = gb.peek(BOX_LIST + (gb.peek(BOX_SCROLL) + gb.peek(BOX_CURSOR)) * 3), a = gb.peek(BOX_GENES), b = gb.peek(BOX_GENES + 1);
    if (!species || species === 0xff) return null;
    const rare = a & 0x20 && (a & 15) === 10 && b === 0xaa, at = COLOURS[1] + species * 8 + (rare ? 4 : 0), v = (i) => (cart.peek(COLOURS[0], at + i) | (cart.peek(COLOURS[0], at + i + 1) << 8)) & 0x7fff;
    return [0x7fff, v(0), v(2), 0];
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
    this.mask.fill(1); this.huds = []; this.slide = null; this.under = this.kind !== 'box'; // the boxes' cursor is made of sprites
    if (this.kind === 'bag') this.readBag(); else if (this.kind === 'party') this.readParty(); else this.readOne();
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
    this.slide = { clear: [0, 1, 19, 11], take: [[5, 1, 19, 11]], by: 3 };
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

  /** The one creature of a stats page or a box. What was beside it on the screen moves to the middle of the panel. */
  readOne() {
    const { bgPal } = this.gb, live = [0, 1, 2, 3].map((i) => bgPal[8 + i * 2] | ((bgPal[9 + i * 2] & 0x7f) << 8));
    if (this.kind === 'stats') this.slide = { clear: [0, 0, 19, 6], take: [[8, 0, 19, 6]], by: 4 };
    else {
      const asking = this.tile(16, 15) !== 0x7a; // a yes or no box joins the list to the text below it
      this.slide = { clear: [0, 0, 19, 14], take: [[8, 0, 19, 13], [11, 14, 19, 14]], by: asking ? 0 : 4 };
      let last = 0;
      for (let r = 12; r < 15; r++) for (let c = 1; c < (r < 14 ? 8 : 11); c++) if (this.tile(c, r) !== EMPTY) last = Math.max(last, c);
      if (last) this.huds = [Object.assign([1, 12, last, 14], { who: 0, covered: false, sprites: false, pal: 0, hide: [8, 12, 10, 13], skip: [13] })];
    }
    const colours = live[0] === ORANGE && this.tint ? this.tint : live;
    if (this.changed(this.art, colours)) this.one = this.shape ? this.place(labelOf(this.art, PIC, PIC), Uint16Array.from(this.art, (v) => colours[v]), PIC, PIC, 0) : null;
    this.figures = this.one && this.shape ? [{ slot: 0, box: this.one, anchor: [PIC / 2, PIC], selected: false }] : [];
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
