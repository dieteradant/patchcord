// Original low-poly models and the builder that turns a map grid into geometry.
// Colours come from the game's live palettes (palette + shade), so day, evening and night carry over.
import { KIND } from './world.js';

export const MAT = { TILE: 0, SHADE: 1, SPRITE: 2, RGB: 3, LEAF: 4, BLADE: 5 };
export const FLOATS = 12; // position 3, normal 3, uv 2, (tile, palette, shade, material)
const V = { sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] };
const norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((c) => c / l); };

export class Mesh {
  constructor() { this.data = []; }
  vert(p, n, uv, d) { this.data.push(p[0], p[1], p[2], n[0], n[1], n[2], uv[0], uv[1], d[0], d[1], d[2], d[3]); }
  /** Corners in order top-left, top-right, bottom-right, bottom-left as seen from the front. */
  quad(a, b, c, d, info, uv = [0, 0, 1, 1]) {
    const n = norm(V.cross(V.sub(d, a), V.sub(b, a)));
    const [u0, v0, u1, v1] = uv, U = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], P = [a, b, c, d];
    for (const i of [0, 3, 2, 0, 2, 1]) this.vert(P[i], n, U[i], info);
  }
  tri(a, b, c, info) { const n = norm(V.cross(V.sub(b, a), V.sub(c, a))); for (const p of [a, b, c]) this.vert(p, n, [0, 0], info); }
  box(x0, y0, z0, x1, y1, z1, info, uv) {
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y0, z1], [x0, y0, z1], info, uv);
    this.quad([x1, y1, z0], [x0, y1, z0], [x0, y0, z0], [x1, y0, z0], info, uv);
    this.quad([x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [x0, y0, z0], info, uv);
    this.quad([x1, y1, z1], [x1, y1, z0], [x1, y0, z0], [x1, y0, z1], info, uv);
    this.quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], info, uv);
  }
  /** A faceted, slightly lumpy ball. */
  blob(cx, cy, cz, rx, ry, info, { rings = 5, segs = 8, lump = 0.12, seed = 1, uv = [0, 0] } = {}) {
    const at = (i, j) => {
      const a = (i / rings) * Math.PI, b = ((j % segs) / segs) * Math.PI * 2;
      const k = 1 + (i > 0 && i < rings ? Math.sin(i * 12.9 + (j % segs) * 78.2 + seed * 37.7) * lump : 0);
      return [cx + Math.sin(a) * Math.cos(b) * rx * k, cy + Math.cos(a) * ry * k, cz + Math.sin(a) * Math.sin(b) * rx * k];
    };
    const face = (a, b, c) => {
      const n0 = norm(V.cross(V.sub(b, a), V.sub(c, a)));
      for (const p of [a, b, c]) {
        const s = norm([(p[0] - cx) / rx, (p[1] - cy) / ry, (p[2] - cz) / rx]);
        this.vert(p, norm([n0[0] + s[0] * 1.5, n0[1] + s[1] * 1.5, n0[2] + s[2] * 1.5]), uv, info);
      }
    };
    for (let i = 0; i < rings; i++) for (let j = 0; j < segs; j++) {
      if (i > 0) face(at(i, j), at(i, j + 1), at(i + 1, j));
      if (i < rings - 1) face(at(i, j + 1), at(i + 1, j + 1), at(i + 1, j));
    }
  }
  array() { return new Float32Array(this.data); }
}

const shade = (pal, s, mat = MAT.SHADE) => [-1, pal, s, mat];

export function treeModel() {
  const m = new Mesh(), bark = shade(5, 2.3);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2, b = ((i + 1) / 6) * Math.PI * 2, p = (t, r, y) => [Math.cos(t) * r, y, Math.sin(t) * r];
    m.quad(p(b, 0.09, 0.6), p(a, 0.09, 0.6), p(a, 0.15, 0), p(b, 0.15, 0), bark);
  }
  m.blob(0, 0.72, 0, 0.56, 0.36, shade(2, 2.3, MAT.LEAF), { seed: 1 });
  m.blob(0.05, 1.08, -0.03, 0.45, 0.33, shade(2, 1.8, MAT.LEAF), { seed: 2 });
  m.blob(-0.03, 1.42, 0.02, 0.28, 0.27, shade(2, 1.3, MAT.LEAF), { seed: 3, segs: 7 });
  return m.array();
}

export function tuftModel() {
  const m = new Mesh();
  for (let i = 0; i < 9; i++) {
    const a = i * 2.4, r = 0.05 + (i % 3) * 0.05, x = Math.cos(a) * r, z = Math.sin(a) * r;
    const lean = 0.13, h = 0.34 + ((i * 7) % 5) * 0.035, wx = Math.cos(a + 1.57) * 0.035, wz = Math.sin(a + 1.57) * 0.035;
    const tip = [x + Math.cos(a) * lean, h, z + Math.sin(a) * lean], s = shade(2, 1.1 + (i % 3) * 0.45, MAT.BLADE);
    m.tri([x - wx, 0, z - wz], [x + wx, 0, z + wz], tip, s); m.tri([x + wx, 0, z + wz], [x - wx, 0, z - wz], tip, s);
  }
  return m.array();
}

/** A small hooded traveller. The coat colour is chosen per player; faces +z. */
export function figureModel(coat) {
  const m = new Mesh(), c = (r, g, b) => [r, g, b];
  const part = (rgb, fn) => { const start = m.data.length; fn([0, 0, 0, MAT.RGB]); for (let i = start; i < m.data.length; i += FLOATS) { m.data[i + 6] = rgb[0]; m.data[i + 7] = rgb[1]; m.data[i + 10] = rgb[2]; } };
  const dark = coat.map((v) => v * 0.55), pale = coat.map((v) => v * 0.5 + 0.5);
  part(c(0.16, 0.15, 0.22), (i) => { m.box(-0.15, 0, -0.07, -0.03, 0.17, 0.09, i); m.box(0.03, 0, -0.07, 0.15, 0.17, 0.09, i); });
  part(coat, (i) => m.blob(0, 0.36, 0, 0.23, 0.26, i, { lump: 0 }));
  part(dark, (i) => { m.blob(-0.25, 0.36, 0.02, 0.075, 0.13, i, { lump: 0, segs: 6, rings: 4 }); m.blob(0.25, 0.36, 0.02, 0.075, 0.13, i, { lump: 0, segs: 6, rings: 4 }); });
  part(coat, (i) => m.blob(0, 0.78, -0.03, 0.27, 0.27, i, { lump: 0, segs: 10, rings: 6 }));
  part(c(0.93, 0.74, 0.6), (i) => m.blob(0, 0.75, 0.09, 0.19, 0.18, i, { lump: 0, segs: 10, rings: 6 }));
  part(c(0.12, 0.1, 0.16), (i) => { m.box(-0.09, 0.73, 0.25, -0.05, 0.81, 0.285, i); m.box(0.05, 0.73, 0.25, 0.09, 0.81, 0.285, i); });
  part(pale, (i) => { m.box(-0.18, 0.51, -0.12, 0.18, 0.58, 0.16, i); m.box(0.06, 0.32, 0.14, 0.14, 0.55, 0.23, i); });
  return m.array();
}

const tileIndex = (id) => (id < 128 ? 256 + id : id);
const jitter = (x, y, n) => { const s = Math.sin(x * 127.1 + y * 311.7 + n * 74.7) * 43758.5453; return s - Math.floor(s); };

/**
 * Structures are drawn in the game as roof rows above wall rows. Reading each 8-pixel column from top to
 * bottom recovers the building: wall rows become the upright front, roof rows the slope above it.
 */
export function buildScene(grid, { models = true } = {}) {
  const { cw, ch, tw, tiles, pals, roof, kinds, border, indoor, coll } = grid;
  const m = new Mesh(), treeSpots = [], tufts = [];
  const K = (x, y) => (x < 0 || y < 0 || x >= cw || y >= ch ? -1 : kinds[y * cw + x]);
  const info = (tx, ty) => { const i = ty * tw + tx; return [tileIndex(tiles[i]), pals[i], 0, MAT.TILE]; };
  const wall = (k) => k === KIND.SOLID || k === KIND.DOOR || (!models && k === KIND.TREE);

  // ground: tile, palette, flags (1 water, 2 natural surface that may be smoothed)
  const ground = new Uint8Array(tw * grid.th * 4), votes = new Map();
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) if (K(x, y) === KIND.FLOOR) {
    const i = y * 2 * tw + x * 2, key = tiles[i] | (pals[i] << 8);
    votes.set(key, (votes.get(key) ?? 0) + (pals[i] === 2 && !indoor ? 3 : 1));
  }
  const common = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? tiles[0] | (pals[0] << 8);
  for (let ty = 0; ty < grid.th; ty++) for (let tx = 0; tx < tw; tx++) {
    const k = K(tx >> 1, ty >> 1), i = ty * tw + tx, o = i * 4;
    const covered = [KIND.SOLID, KIND.TREE, KIND.DOOR, KIND.LEDGE, KIND.GRASS].includes(k) && !(indoor && k !== KIND.SOLID);
    const id = covered ? common & 255 : tiles[i];
    ground[o] = tileIndex(id) & 255; ground[o + 1] = tileIndex(id) >> 8;
    ground[o + 2] = covered ? common >> 8 : pals[i];
    ground[o + 3] = (k === KIND.WATER ? 1 : 0) | (!indoor && [2, 4, 5].includes(ground[o + 2]) ? 2 : 0);
  }

  const segments = [];
  for (let tx = 0; tx < tw; tx++) {
    segments.push([]);
    for (let y = 0; y < ch; y++) {
      if (!wall(K(tx >> 1, y))) continue;
      let end = y;
      while (wall(K(tx >> 1, end + 1))) end++;
      let top = y * 2;
      const last = end * 2 + 1, isRoof = (ty) => roof[ty * tw + tx];
      for (let ty = top; ty <= last; ty++) {
        if (ty === last || (!isRoof(ty) && isRoof(ty + 1))) {
          let r = 0;
          for (let q = top; q <= ty; q++) if (isRoof(q)) r = q - top + 1;
          segments[tx].push({ t0: top, t1: ty + 1, r });
          top = ty + 1;
        }
      }
      y = end;
    }
  }
  const same = (a, tx) => segments[tx]?.find((b) => b.t0 === a.t0 && b.t1 === a.t1 && b.r === a.r);
  for (let tx = 0; tx < tw; tx++) for (const s of segments[tx]) {
    const n = s.t1 - s.t0, pitched = s.r > 0 && s.r < n;
    let trees = !models;
    for (let ty = s.t0; ty < s.t1 && trees; ty += 2) trees = K(tx >> 1, ty >> 1) === KIND.TREE;
    const front = trees ? 1 : pitched ? n - s.r : s.r ? Math.min(3, n) : Math.min(Math.ceil(n / 2), 4);
    const x0 = tx / 2 - border, x1 = x0 + 0.5, z0 = s.t0 / 2 - border, z1 = s.t1 / 2 - border, h = front * 0.5;
    const plain = info(tx, s.t1 - 1); plain[2] = 1.6; plain[3] = MAT.SHADE;
    for (let i = 0; i < front; i++) {
      const y1 = h - i * 0.5;
      m.quad([x0, y1, z1], [x1, y1, z1], [x1, y1 - 0.5, z1], [x0, y1 - 0.5, z1], info(tx, s.t1 - front + i));
    }
    const rows = Math.max(1, n - front);
    if (pitched) {
      const rise = Math.min(1, s.r * 0.22), zr = (z0 + z1) / 2, eave = 0.14, y0 = h - 0.05;
      for (let i = 0; i < s.r; i++) {
        const a = i / s.r, b = (i + 1) / s.r, P = (t, x) => [x, h + rise - (h + rise - y0) * t, zr + (z1 + eave - zr) * t];
        m.quad(P(a, x0), P(a, x1), P(b, x1), P(b, x0), info(tx, s.t0 + i));
        m.quad([x1, h + rise - (h + rise - y0) * a, zr - (zr - z0 + eave) * a], [x0, h + rise - (h + rise - y0) * a, zr - (zr - z0 + eave) * a],
          [x0, h + rise - (h + rise - y0) * b, zr - (zr - z0 + eave) * b], [x1, h + rise - (h + rise - y0) * b, zr - (zr - z0 + eave) * b], info(tx, s.t0 + i));
      }
      for (const [x, side] of [[x0, -1], [x1, 1]]) if (!same(s, tx + side)) {
        const g = side < 0 ? [[x, h, z0], [x, h, z1], [x, h + rise, zr]] : [[x, h, z1], [x, h, z0], [x, h + rise, zr]];
        m.tri(...g, plain);
      }
    } else {
      for (let i = 0; i < rows; i++) {
        const a = z0 + ((z1 - z0) * i) / rows, b = z0 + ((z1 - z0) * (i + 1)) / rows;
        m.quad([x0, h, a], [x1, h, a], [x1, h, b], [x0, h, b], info(tx, s.t0 + i));
      }
    }
    m.quad([x1, h, z0], [x0, h, z0], [x0, 0, z0], [x1, 0, z0], plain);
    if (!same(s, tx - 1)) m.quad([x0, h, z0], [x0, h, z1], [x0, 0, z1], [x0, 0, z0], plain);
    if (!same(s, tx + 1)) m.quad([x1, h, z1], [x1, h, z0], [x1, 0, z0], [x1, 0, z1], plain);
  }

  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const k = K(x, y), wx = x - border, wz = y - border;
    if (k === KIND.TREE && models) {
      treeSpots.push(wx + 0.5 + (jitter(x, y, 1) - 0.5) * 0.16, wz + 0.55 + (jitter(x, y, 2) - 0.5) * 0.16, jitter(x, y, 3) * 6.28, 0.92 + jitter(x, y, 4) * 0.26);
    } else if (k === KIND.GRASS) {
      for (let i = 0; i < 7; i++) tufts.push(wx + (i % 3 + 0.25 + jitter(x, y, i) * 0.5) / 3, wz + ((i / 7) + jitter(x, y, i + 9) * 0.14), jitter(x, y, i + 20) * 6.28, 0.85 + jitter(x, y, i + 30) * 0.5);
    } else if (k === KIND.LEDGE) {
      const dir = coll[y * cw + x] & 7, h = 0.26, side = dir === 0 ? [0.5, 1] : dir === 1 ? [0, 0.5] : null;
      for (let q = 0; q < 2; q++) {
        if (side) {
          const X0 = wx + side[0], X1 = wx + side[1], t = info(x * 2 + (dir === 0 ? 1 : 0), y * 2 + q);
          m.box(X0, 0, wz + q / 2, X1, h, wz + q / 2 + 0.5, t);
        } else {
          const X0 = wx + q / 2, X1 = X0 + 0.5, top = info(x * 2 + q, y * 2), low = info(x * 2 + q, y * 2 + 1);
          m.quad([X0, h, wz + 0.35], [X1, h, wz + 0.35], [X1, h, wz + 0.8], [X0, h, wz + 0.8], top);
          m.quad([X0, h, wz + 0.8], [X1, h, wz + 0.8], [X1, 0, wz + 0.92], [X0, 0, wz + 0.92], low);
          m.quad([X0, 0, wz], [X1, 0, wz], [X1, h, wz + 0.35], [X0, h, wz + 0.35], top);
        }
      }
    }
  }
  return { mesh: m.array(), trees: new Float32Array(treeSpots), tufts: new Float32Array(tufts), ground };
}
