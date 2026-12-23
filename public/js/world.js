// Reads the map a running game has loaded, checks it against what is on screen, and describes it as a 3D scene.
// Addresses are for the English Gold and Silver (both use the same layout). If the check fails the
// caller shows the normal 2D picture, so an unknown game or version degrades instead of breaking.
export const LAYOUT = {
  blocks: 0xc700, environment: 0xd083, height: 0xd087, width: 0xd088,
  blocksBank: 0xd0c5, blocksAddr: 0xd0c6, collBank: 0xd0c8, collAddr: 0xd0c9,
  palettes: 0xd0cf, palettesBank: 2, groupPalettes: 0x45d7,
  objects: 0xd1fd, objectSize: 0x28, objectCount: 13, facing: 0xd205,
  group: 0xda00, number: 0xda01, y: 0xda02, x: 0xda03,
};
const BORDER = 6;           // cells of surroundings the game keeps around a map
const INDOOR = new Set([3, 4, 5, 6, 7]);
const HOLD_FRAMES = 15;     // keep showing 3D through short fades

export const KIND = { FLOOR: 0, WATER: 1, SOLID: 2, TREE: 3, GRASS: 4, LEDGE: 5, DOOR: 6 };
const signed = (v) => (v << 24) >> 24;

export function kindOf(coll) {
  const hi = coll >> 4;
  if ([0x12, 0x15, 0x1a, 0x1d].includes(coll)) return KIND.TREE;
  if (coll === 0x07 || hi === 9) return KIND.SOLID;
  if ([0x10, 0x14, 0x18, 0x1c].includes(coll) || hi === 4 && (coll & 15) >= 8) return KIND.GRASS;
  if (hi === 2 && coll !== 0x23 && coll !== 0x2b || hi === 3 || hi === 12) return KIND.WATER;
  if (hi === 10) return KIND.LEDGE;
  if ([0x71, 0x75, 0x79, 0x7b, 0x7d, 0x74].includes(coll)) return KIND.DOOR;
  return KIND.FLOOR;
}

export class World {
  constructor(gb) {
    this.gb = gb; this.key = ''; this.grid = null; this.version = 0;
    this.px = 0; this.py = 0; this.scx = 0; this.scy = 0; this.still = 0;
    this.good = 0; this.bad = 99; this.visible = false;
    this.snap = null; this.palSeen = new Uint8Array(128); this.palAge = 0;
  }

  /** Call once per frame. Returns true while the 3D view can be trusted. */
  update() {
    const { gb } = this, p = (a) => gb.peek(a), w16 = (a) => p(a) | (p(a + 1) << 8);
    const L = LAYOUT;
    if (!(gb.lcdc & 0x80) || !gb.cgb) return this.judge(false);
    const w = p(L.width), h = p(L.height), stride = w + 6, size = stride * (h + 6);
    const src = { blocksBank: p(L.blocksBank), blocks: w16(L.blocksAddr), collBank: p(L.collBank), coll: w16(L.collAddr), pal: w16(L.palettes) };
    const banked = (a) => a >= 0x4000 && a < 0x8000;
    if (!w || !h || size > 1300 || !banked(src.blocks) || !banked(src.coll) || !banked(src.pal)) return this.judge(false);

    const map = `${p(L.group)}.${p(L.number)}`;
    let hash = 0;
    for (let i = 0; i < size; i++) hash = (Math.imul(hash, 31) + gb.wram[L.blocks - 0xc000 + i]) | 0;
    const key = [map, w, h, hash, ...Object.values(src)].join();
    const changedMap = this.map !== map;
    if (key !== this.key) { this.key = key; this.grid = this.readGrid(w, h, src, map); this.version++; }
    this.map = map;

    const cx = p(L.x) * 16, cy = p(L.y) * 16;
    const dx = signed(gb.scx - this.scx), dy = signed(gb.scy - this.scy);
    this.scx = gb.scx; this.scy = gb.scy;
    if (changedMap || Math.abs(dx) > 8 || Math.abs(dy) > 8) { this.px = cx; this.py = cy; } else { this.px += dx; this.py += dy; }
    this.still = dx || dy ? 0 : this.still + 1;
    let score = this.match(this.px, this.py);
    if (this.px !== cx || this.py !== cy) {
      const other = this.match(cx, cy);
      if (score < 0.7 && other > score || this.still > 30 && other >= score) { this.px = cx; this.py = cy; score = other; }
    }
    this.facing = (p(L.facing) >> 2) & 3;
    if (score >= 0.7) this.remember();
    return this.judge(score >= 0.7);
  }

  /** Battles overwrite the map's memory, tiles and colours, so keep the last good ones to stage them in. */
  remember() {
    const { gb } = this, s = this.snap ??= { vram: new Uint8Array(0x4000), bgPal: gb.bgPal.slice(), objPal: gb.objPal.slice() };
    const pal = (i) => (i < 64 ? gb.bgPal[i] : gb.objPal[i - 64]);
    let same = true;
    for (let i = 0; i < 128; i++) if (this.palSeen[i] !== pal(i)) { same = false; this.palSeen[i] = pal(i); }
    this.palAge = same ? this.palAge + 1 : 0;
    if (this.palAge >= 20) { s.bgPal.set(gb.bgPal); s.objPal.set(gb.objPal); } // not the flashes that announce a battle
    s.vram.set(gb.vram);
    Object.assign(s, { grid: this.grid, px: this.px, py: this.py, environment: gb.peek(LAYOUT.environment) });
  }

  /** Something else owns the screen. */
  suspend() { this.good = 0; this.bad = 99; this.visible = false; }

  judge(ok) {
    if (ok) { this.good++; this.bad = 0; } else { this.bad++; this.good = 0; }
    if (this.good >= 2) this.visible = true;
    if (this.bad > HOLD_FRAMES) this.visible = false;
    return this.visible;
  }

  /** Share of on-screen map tiles that agree with the map in memory, ignoring text boxes. */
  match(px, py) {
    const { gb, grid } = this, { vram } = gb;
    const bg = gb.lcdc & 8 ? 0x1c00 : 0x1800, win = gb.lcdc & 0x40 ? 0x1c00 : 0x1800;
    const left = Math.floor((px - 64) / 8) + BORDER * 2, top = Math.floor((py - 64) / 8) + BORDER * 2;
    let same = 0, total = 0;
    for (let r = 1; r < 17; r++) for (let c = 1; c < 19; c++) {
      const inWin = gb.lcdc & 0x20 && r * 8 + 4 >= gb.wy && c * 8 + 4 >= gb.wx - 7;
      const cell = inWin
        ? win + ((r * 8 + 4 - gb.wy) >> 3) * 32 + ((c * 8 + 4 - gb.wx + 7) >> 3)
        : bg + (((gb.scy >> 3) + r) & 31) * 32 + (((gb.scx >> 3) + c) & 31);
      if ((vram[0x2000 + cell] & 7) === 7) continue;
      const gx = left + c, gy = top + r;
      if (gx < 0 || gy < 0 || gx >= grid.tw || gy >= grid.th) continue;
      total++;
      if (grid.tiles[gy * grid.tw + gx] === vram[cell]) same++;
    }
    return total < 40 ? 0 : same / total;
  }

  readGrid(w, h, src, map) {
    const { gb } = this, L = LAYOUT, stride = w + 6, rows = h + 6;
    const cw = stride * 2, ch = rows * 2, tw = cw * 2, th = ch * 2;
    const tiles = new Uint8Array(tw * th), pals = new Uint8Array(tw * th), roof = new Uint8Array(tw * th), coll = new Uint8Array(cw * ch);
    const groupPal = gb.peek(L.groupPalettes + ((parseInt(map, 10) - 1) & 255), L.palettesBank) & 7;
    for (let by = 0; by < rows; by++) for (let bx = 0; bx < stride; bx++) {
      const b = gb.wram[L.blocks - 0xc000 + by * stride + bx];
      for (let i = 0; i < 16; i++) {
        const id = gb.peek(src.blocks + b * 16 + i, src.blocksBank), at = (by * 4 + (i >> 2)) * tw + bx * 4 + (i & 3);
        const pair = gb.peek(src.pal + (id >> 1), L.palettesBank), n = id & 1 ? pair >> 4 : pair & 15;
        tiles[at] = id;
        pals[at] = n & 8 ? groupPal || 6 : n;
        roof[at] = n & 8 || n === 6 ? 1 : 0;
      }
      for (let i = 0; i < 4; i++) coll[(by * 2 + (i >> 1)) * cw + bx * 2 + (i & 1)] = gb.peek(src.coll + b * 4 + i, src.collBank);
    }
    const indoor = INDOOR.has(gb.peek(L.environment));
    const kinds = new Uint8Array(cw * ch);
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
      let k = kindOf(coll[y * cw + x]);
      if (k === KIND.SOLID && !indoor && coll[y * cw + x] === 7) {
        const t = (y * 2) * tw + x * 2;
        const green = [t, t + 1, t + tw, t + tw + 1].filter((i) => pals[i] === 2 && !roof[i]).length;
        if (green >= 3) k = KIND.TREE;
      }
      if (k === KIND.DOOR && !(y && [KIND.SOLID, KIND.DOOR].includes(kinds[(y - 1) * cw + x]))) k = KIND.FLOOR;
      kinds[y * cw + x] = k;
    }
    return { cw, ch, tw, th, tiles, pals, roof, coll, kinds, indoor, border: BORDER };
  }

  /** Groups the 8x8 hardware sprites back into characters standing in the world. */
  sprites() {
    const { gb } = this, tall = gb.lcdc & 4, groups = [];
    if (!(gb.lcdc & 2)) return groups;
    for (let i = 0; i < 160; i += 4) {
      const oy = gb.oam[i], ox = gb.oam[i + 1];
      if (!oy) continue; // parked off screen
      // Positions wrap, so a character half above the screen has parts near 255: keep those whole.
      const y = (oy >= 232 ? oy - 256 : oy) - 16, x = (ox >= 240 ? ox - 256 : ox) - 8, attr = gb.oam[i + 3], id = gb.oam[i + 2];
      if (y >= 144 || x >= 160) continue;
      const parts = tall
        ? [0, 1].map((n) => ({ x, y: y + n * 8, id: (id & 0xfe) | (attr & 0x40 ? 1 - n : n), attr }))
        : [{ x, y, id, attr }];
      for (const part of parts) {
        let g = groups.find((g) => Math.max(g.x1, x) - Math.min(g.x0, x) <= 8 && Math.max(g.y1, part.y) - Math.min(g.y0, part.y) <= 8
          && !g.parts.some((o) => o.x === x && o.y === part.y));
        if (!g) groups.push(g = { x0: x, x1: x, y0: part.y, y1: part.y, parts: [] });
        g.x0 = Math.min(g.x0, x); g.x1 = Math.max(g.x1, x); g.y0 = Math.min(g.y0, part.y); g.y1 = Math.max(g.y1, part.y);
        g.parts.push(part);
      }
    }
    for (const g of groups) { g.foot = g.y1 + 8; g.lift = 0; g.player = g.x0 === 64 && g.y0 === 60 && g.y1 === 68; }
    for (const g of groups) { // hearts, emotes and shadows belong to the character they float over
      if (g.y1 !== g.y0) continue;
      const owner = groups.find((o) => o.y1 !== o.y0 && Math.abs(o.x0 - g.x0) <= 12 && g.foot <= o.foot && g.foot >= o.y0 - 12);
      if (owner) { g.lift = (owner.foot - g.foot) / 16; g.foot = owner.foot; g.front = true; }
    }
    return groups.map((g) => ({
      ...g, wx: (g.x0 + 8 - 64 + this.px) / 16, wz: (g.foot + 4 - 64 + this.py) / 16 - 0.5,
    }));
  }

  get position() { return { map: this.map, x: this.px / 16 + 0.5, z: this.py / 16 + 0.5, f: this.facing }; }
}
