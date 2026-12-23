// Recognises a battle screen and takes it apart: the two pictures become solid shapes, attack effects become
// billboards between them, and everything else (names, health bars, text) stays a flat overlay.
// Working from the finished picture means slides, shakes, flashes and faints carry over from the game.
// Layout and address are for the English Gold and Silver.
import { KIND } from './world.js';

export const PIC_W = 160, PIC_H = 96;
const COLS = 20, ROWS = 18, BLANK = 0x7f, FOE_TILES = 0x31, PIC_TILES = 0x55, MODE = 0xd116;
const HOLD_FRAMES = 6;
const FOE = 0, MINE = 1;
/** Where the pictures stand on the 160x144 screen: middle of the feet. */
export const ANCHOR = [[124, 56], [40, 96]];
const HUDS = [[1, 0, 11, 3], [9, 7, 19, 11]]; // left, top, right, bottom in tiles

/** Palette the game gives each part of a battle screen. */
function areaPalette(c, r) {
  if (r >= 12) return 7;
  if (c < 10) return r < 4 ? 2 : 0;
  if (r < 7) return 1;
  return r === 11 && c < 19 ? 4 : 3;
}

export class Battle {
  constructor(gb, world) {
    this.gb = gb; this.world = world; this.active = false; this.good = 0; this.bad = 99; this.version = 0; this.started = 0;
    this.tiles = new Uint8Array(COLS * ROWS); this.pals = new Uint8Array(COLS * ROWS); this.mask = new Uint8Array(COLS * ROWS);
    this.label = [0, 1].map(() => new Uint8Array(PIC_W * PIC_H)); this.colour = [0, 1].map(() => new Uint16Array(PIC_W * PIC_H));
    this.solid = [0, 1].map(() => new Uint8Array(PIC_W * PIC_H)); this.bulge = [0, 1].map(() => new Uint8Array(PIC_W * PIC_H));
    this.box = [null, null]; this.key = 0; this.picBytes = new Uint8Array(PIC_TILES * 16).fill(1); this.picIndex = new Map(); this.effects = []; this.huds = [];
  }

  /** Call once per frame, before the world is read. Returns true while the 3D battle can be trusted. */
  update() {
    const ok = this.detect();
    if (ok) { this.good++; this.bad = 0; } else { this.bad++; this.good = 0; }
    if (!this.active && this.good >= 2) { this.active = true; this.started++; }
    if (this.active && (this.bad > HOLD_FRAMES || !this.mode)) this.active = false;
    return this.active;
  }

  detect() {
    const { gb, tiles, pals } = this;
    this.mode = this.world.snap ? gb.peek(MODE) : 0;
    if (this.mode !== 1 && this.mode !== 2) { this.mode = 0; return false; }
    if (!gb.cgb || !(gb.lcdc & 0x80) || gb.lcdc & 0x10) return false;
    const inWindow = gb.lcdc & 0x20 && gb.wy < 8 && gb.wx <= 7, map = gb.lcdc & (inWindow ? 0x40 : 8) ? 0x1c00 : 0x1800;
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) { const at = map + r * 32 + c; tiles[r * COLS + c] = gb.vram[at]; pals[r * COLS + c] = gb.vram[0x2000 + at] & 7; }
    const t = (c, r) => tiles[r * COLS + c];
    // The text box is always there. A menu may cover one of its corners.
    if ([t(0, 12), t(19, 12), t(0, 17), t(19, 17)].filter((id) => id >= 0x79 && id <= 0x7e).length < 3) return false;
    let foe = 0, mine = 0, same = 0, total = 0;
    for (let c = 0; c < 7; c++) for (let r = 0; r < 7; r++) if (t(12 + c, r) === c * 7 + r) foe++;
    for (let c = 0; c < 6; c++) for (let r = 0; r < 6; r++) if (t(2 + c, 6 + r) === FOE_TILES + c * 6 + r) mine++;
    if (foe >= 25 || mine >= 18) return true;
    // Between two creatures neither picture is up, but the colour areas stay.
    for (let r = 0; r < 12; r++) for (let c = 0; c < COLS; c++) { const p = pals[r * COLS + c]; if (p === 7) continue; total++; if (p === areaPalette(c, r)) same++; }
    return total >= 100 && same / total >= 0.9;
  }

  /** Takes the current frame apart. Call before drawing. */
  read() {
    this.readMask(); this.indexPictures();
    const { gb } = this, { frontCells, frontUnder } = gb;
    let key = 0;
    this.label[0].fill(0); this.label[1].fill(0);
    for (let i = 0; i < PIC_W * PIC_H; i++) {
      const v = frontCells[i], tile = (v & 1023) - 256;
      if (tile < 0 || tile >= PIC_TILES) continue;
      const who = tile < FOE_TILES ? FOE : MINE;
      this.label[who][i] = v >> 10 ? 2 : 1; this.colour[who][i] = frontUnder[i];
    }
    this.readSprites();
    for (const who of [FOE, MINE]) { const l = this.label[who], c = this.colour[who]; for (let i = 0; i < l.length; i++) if (l[i]) key = (Math.imul(key, 31) + (i << 3) + l[i] + (c[i] << 9) + who) | 0; }
    if (key === this.key) return;
    this.key = key; this.version++;
    for (const who of [FOE, MINE]) this.shape(who);
  }

  /** Which screen cells belong to the flat overlay. */
  readMask() {
    const { tiles, mask } = this, open = [], seen = new Uint8Array(COLS * 12);
    const empty = (i) => tiles[i] === BLANK || tiles[i] < PIC_TILES;
    mask.fill(1);
    for (let i = 0; i < COLS * 12; i++) mask[i] = empty(i) ? 0 : 1;
    // Blank cells fenced in by a box border belong to that box.
    for (let s = 0; s < seen.length; s++) {
      if (seen[s] || !empty(s)) continue;
      const group = [s]; let outside = false; seen[s] = 1;
      for (let n = 0; n < group.length; n++) {
        const i = group[n], c = i % COLS, r = (i - c) / COLS;
        if (tiles[i] < PIC_TILES || c === 0 || c === COLS - 1 || r === 0) outside = true;
        for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const C = c + dc, R = r + dr, j = R * COLS + C;
          if (C < 0 || R < 0 || C >= COLS || R >= 12 || seen[j] || !empty(j)) continue;
          seen[j] = 1; group.push(j);
        }
      }
      if (!outside) open.push(...group);
    }
    for (const i of open) mask[i] = 1;
    this.huds = HUDS.map((area, who) => Object.assign([...area], { who, covered: false, sprites: false })).filter((hud) => {
      const [x0, y0, x1, y1] = hud;
      let ink = 0;
      for (let r = y0; r <= y1; r++) for (let c = x0; c <= x1; c++) { const id = tiles[r * COLS + c]; if (!empty(r * COLS + c)) ink++; if (id >= 0x79 && id <= 0x7e) hud.covered = true; } // a menu lies over it
      if (ink < 3) return false;
      for (let r = y0; r <= y1; r++) for (let c = x0; c <= x1; c++) if (tiles[r * COLS + c] >= PIC_TILES) mask[r * COLS + c] = 1;
      return true;
    });
  }

  /** The game sometimes draws parts of the pictures with sprites, so remember what each picture tile looks like. */
  indexPictures() {
    const now = this.gb.vram.subarray(0x1000, 0x1000 + PIC_TILES * 16), old = this.picBytes;
    let same = true;
    for (let i = 0; i < old.length; i++) if (old[i] !== now[i]) { same = false; break; }
    if (same) return;
    old.set(now); this.picIndex.clear();
    for (let t = PIC_TILES - 1; t >= 0; t--) { const b = now.subarray(t * 16, t * 16 + 16); if (b.some(Boolean)) this.picIndex.set(b.join(), t); }
  }

  readSprites() {
    const { gb } = this, tall = gb.lcdc & 4, { vram, oam } = gb;
    this.effects = [];
    const inHuds = [];
    if (!(gb.lcdc & 2)) return;
    for (let i = 156; i >= 0; i -= 4) {
      const y0 = oam[i] - 16, x = oam[i + 1] - 8, attr = oam[i + 3], id = oam[i + 2];
      for (let n = 0; n < (tall ? 2 : 1); n++) {
        const y = y0 + n * 8, tile = (tall ? (id & 0xfe) | (attr & 0x40 ? 1 - n : n) : id) + (attr & 8 ? 512 : 0);
        if (y <= -8 || y >= 144 || x <= -8 || x >= 160) continue;
        const bytes = vram.subarray(tile * 16, tile * 16 + 16);
        if (!bytes.some(Boolean)) continue;
        const pic = this.picIndex.get(bytes.join());
        if (pic !== undefined) { this.stamp(pic < FOE_TILES ? FOE : MINE, bytes, x, y, attr); continue; }
        const c = Math.max(0, Math.min(COLS - 1, (x + 4) >> 3)), r = Math.max(0, Math.min(ROWS - 1, (y + 4) >> 3));
        const hud = this.huds.find((h) => !h.covered && c >= h[0] && r >= h[1] && c <= h[2] && r <= h[3]);
        if (hud) inHuds.push({ hud, x, y, tile, attr });
        else if (!this.mask[r * COLS + c]) this.effects.push({ x, y, tile, attr });
      }
    }
    // A row of sprites on a status box is the party counter. Anything else there is an attack passing by.
    for (const s of inHuds) {
      if (inHuds.filter((o) => o.hud === s.hud && o.y === s.y).length >= 4) s.hud.sprites = true;
      else this.effects.push({ x: s.x, y: s.y, tile: s.tile, attr: s.attr });
    }
  }

  stamp(who, bytes, x0, y0, attr) {
    const pal = (attr & 7) * 8, { objPal } = this.gb;
    for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) {
      const x = x0 + u, y = y0 + v, i = y * PIC_W + x;
      if (x < 0 || x >= PIC_W || y < 0 || y >= PIC_H) continue;
      const row = (attr & 0x40 ? 7 - v : v) * 2, bit = attr & 0x20 ? u : 7 - u, ci = ((bytes[row] >> bit) & 1) | (((bytes[row + 1] >> bit) & 1) << 1);
      if (!ci && this.label[who][i]) continue;
      this.label[who][i] = ci ? 2 : 1; this.colour[who][i] = objPal[pal + ci * 2] | ((objPal[pal + ci * 2 + 1] & 0x7f) << 8);
    }
  }

  /**
   * Cuts a picture out of its background and gives it a rounded thickness. The lightest colour is both
   * background and body, so background is what can be reached from outside without squeezing through a gap
   * in the outline.
   */
  shape(who) {
    const l = this.label[who], solid = this.solid[who], W = PIC_W, H = PIC_H, N = W * H;
    const far = new Float32Array(N), out = new Uint8Array(N), queue = [];
    const at = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : l[y * W + x]);
    const tight = (x, y) => { for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) if (at(x + i, y + j) === 2) return true; return false; };
    // The player's picture is cut off at the bottom, so nothing gets in from below.
    const edge = (x, y) => !at(x - 1, y) || !at(x + 1, y) || !at(x, y - 1) || (who === FOE && !at(x, y + 1));
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (at(x, y) === 1 && !tight(x, y) && edge(x, y)) { out[y * W + x] = 1; queue.push(y * W + x); }
    for (let n = 0; n < queue.length; n++) {
      const i = queue[n], x = i % W, y = (i - x) / W;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (at(x + dx, y + dy) === 1 && !out[i + dx + dy * W] && !tight(x + dx, y + dy)) { out[i + dx + dy * W] = 1; queue.push(i + dx + dy * W); }
    }
    for (const around of [[-1, -1, 0, -1, 1, -1, -1, 0, 1, 0, -1, 1, 0, 1, 1, 1], [0, -1, -1, 0, 1, 0, 0, 1]]) { // back up to the outline
      const add = [];
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (l[i] !== 1 || out[i]) continue;
        if (edge(x, y)) { add.push(i); continue; }
        for (let k = 0; k < around.length; k += 2) { const X = x + around[k], Y = y + around[k + 1]; if (X >= 0 && Y >= 0 && X < W && Y < H && out[Y * W + X]) { add.push(i); break; } }
      }
      for (const i of add) out[i] = 1;
    }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x; solid[i] = l[i] && !out[i] ? 1 : 0;
      if (solid[i]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    }
    this.box[who] = x1 < 0 ? null : [x0, y0, x1 + 1, y1 + 1];
    if (x1 < 0) return;

    // Distance to the outline, then a round profile.
    const d = (x, y) => (y >= H && who === MINE ? 99 : x < 0 || y < 0 || x >= W || y >= H ? 0 : far[y * W + x]);
    const D = 11;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (solid[y * W + x]) far[y * W + x] = Math.min(d(x - 1, y) + 1, d(x, y - 1) + 1, d(x - 1, y - 1) + 1.41, d(x + 1, y - 1) + 1.41);
    for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) if (solid[y * W + x]) far[y * W + x] = Math.min(far[y * W + x], d(x + 1, y) + 1, d(x, y + 1) + 1, d(x + 1, y + 1) + 1.41, d(x - 1, y + 1) + 1.41);
    let h = Float32Array.from(far, (v) => { const k = 1 - Math.min(v, D) / D; return Math.sqrt(1 - k * k); });
    for (let pass = 0; pass < 3; pass++) {
      const next = new Float32Array(N);
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (solid[y * W + x]) {
        let sum = 0, n = 0;
        for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) { const X = x + i, Y = Math.min(H - 1, y + j); if (X < 0 || Y < 0 || X >= W) continue; sum += h[Y * W + X]; n++; }
        next[y * W + x] = sum / n;
      }
      h = next;
    }
    for (let i = 0; i < N; i++) this.bulge[who][i] = h[i] * 255;
  }

  /** 1 normally, lower while the game darkens or inverts the screen for an attack. */
  get brightness() { const p = this.gb.bgPal, v = p[16] | (p[17] << 8), l = ((v & 31) + ((v >> 5) & 31) * 2 + ((v >> 10) & 31)) / 124; return Math.min(1, 0.3 + l * 0.75); }
}

// ---- the place where the battle happens ----

export const ARENA = 18; // cells from the middle to the edge
const roll = (x, y, n) => { const s = Math.sin(x * 91.7 + y * 233.1 + n * 57.3) * 43758.5453; return s - Math.floor(s); };

/** A clearing made of the ground the player was standing on and the trees or rock around it. */
export function buildArena(snap) {
  const g = snap.grid, cx = Math.round(snap.px / 16) + g.border, cy = Math.round(snap.py / 16) + g.border;
  const here = g.kinds[cy * g.cw + cx] ?? KIND.FLOOR, cells = [];
  for (let y = 0; y < g.ch; y++) for (let x = 0; x < g.cw; x++) cells.push({ x, y, k: g.kinds[y * g.cw + x], d: Math.hypot(x - cx, y - cy) });
  const id = ({ x, y }) => { const i = y * 2 * g.tw + x * 2; return [g.tiles[i], g.tiles[i + 1], g.tiles[i + g.tw], g.tiles[i + g.tw + 1], g.pals[i]].join(); };
  const usual = (list) => { // the look that is most common nearby
    const n = new Map(); let best = null, top = 0;
    for (const c of list) { const k = id(c), v = (n.get(k) ?? 0) + 1 / (4 + c.d); n.set(k, v); if (v > top) { top = v; best = c; } }
    return best;
  };
  const of = (kind) => usual(cells.filter((c) => c.k === kind));
  const natural = cells.filter((c) => c.k === KIND.FLOOR && !g.indoor && g.pals[c.y * 2 * g.tw + c.x * 2] === 2);
  const floor = here === KIND.WATER ? { x: cx, y: cy, k: here } : usual(natural) ?? of(KIND.FLOOR) ?? { x: cx, y: cy, k: here };
  const grass = here === KIND.GRASS ? { x: cx, y: cy, k: here } : null;
  const cave = [4, 7].includes(snap.environment);
  const rock = cave ? usual(cells.filter((c) => c.k === KIND.SOLID && !g.roof[c.y * 2 * g.tw + c.x * 2])) : null;
  const wall = g.indoor ? rock : of(KIND.TREE);

  const size = ARENA * 2, tw = size * 2;
  const a = { cw: size, ch: size, tw, th: tw, border: ARENA, indoor: g.indoor, tiles: new Uint8Array(tw * tw), pals: new Uint8Array(tw * tw), roof: new Uint8Array(tw * tw), coll: new Uint8Array(size * size), kinds: new Uint8Array(size * size) };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const wx = x - ARENA + 0.5, wz = y - ARENA + 0.5, ring = Math.hypot(wx * 0.85, wz) + roll(x, y, 1) * 1.6;
    let from = floor;
    if (wall && wz < 5 && ring > (cave ? 9.5 : 8)) from = cave || ring > 10 || roll(x, y, 2) < 0.7 ? wall : floor;
    else if (grass && roll(x >> 1, y >> 1, 3) + roll(x, y, 4) * 0.35 > 0.62) from = grass;
    a.kinds[y * size + x] = from.k; a.coll[y * size + x] = g.coll[from.y * g.cw + from.x];
    for (let q = 0; q < 4; q++) {
      const to = (y * 2 + (q >> 1)) * tw + x * 2 + (q & 1), src = (from.y * 2 + (q >> 1)) * g.tw + from.x * 2 + (q & 1);
      a.tiles[to] = g.tiles[src]; a.pals[to] = g.pals[src]; a.roof[to] = g.roof[src];
    }
  }
  return a;
}
