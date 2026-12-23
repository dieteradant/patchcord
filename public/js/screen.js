// The flat picture: whole frames, or only the text boxes and menus that float over the 3D world.
const W = 160, H = 144;

/** Edge-aware doubling (EPX): rounds diagonal steps without inventing colours. */
export function epx(src, w, h, out) {
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, p = src[i], a = y ? src[i - w] : p, d = y < h - 1 ? src[i + w] : p, c = x ? src[i - 1] : p, b = x < w - 1 ? src[i + 1] : p, o = y * 2 * w * 2 + x * 2;
    out[o] = c === a && c !== d && a !== b ? a : p; out[o + 1] = a === b && a !== c && b !== d ? b : p;
    out[o + w * 2] = d === c && d !== b && c !== a ? c : p; out[o + w * 2 + 1] = b === d && b !== a && d !== c ? d : p;
  }
}

const css = (c) => `rgb(${c & 255} ${(c >> 8) & 255} ${(c >> 16) & 255})`;

export class FlatScreen {
  /** `huds` are two canvases for parts shown away from the rest: battle status boxes, or the name under the bag or a creature. */
  constructor(canvas, huds = []) {
    this.huds = huds; this.canvas = canvas; this.g = canvas.getContext('2d');
    this.base = new Uint32Array(W * H); this.mid = new Uint32Array(W * H * 4); this.big = new Uint32Array(W * H * 16);
    this.lut = Uint32Array.from({ length: 0x8000 }, (_, v) => { const c = (s) => Math.round(((v >> s) & 31) * 255 / 31); return (0xff000000 | (c(10) << 16) | (c(5) << 8) | c(0)) >>> 0; });
  }
  /** `over` is a battle or a menu, and shows only the parts that lie over its 3D scene. */
  draw(gb, { textOnly, smooth, over = null }) {
    const { base, lut } = this, { front, frontMeta } = gb;
    if (over) {
      const src = over.under ? gb.frontUnder : front; // menus leave out the creatures, which stand in the scene
      for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) base[i] = over.mask[(y >> 3) * 20 + (x >> 3)] ? lut[src[i]] : 0;
      const paper = (pal) => lut[gb.bgPal[pal * 8] | ((gb.bgPal[pal * 8 + 1] & 0x7f) << 8)];
      this.canvas.style.setProperty('--paper', css(paper(0)));
      if (over.slide) {
        const { clear, take, by } = over.slide, each = ([c0, r0, c1, r1], fn) => { for (let y = r0 * 8; y < (r1 + 1) * 8; y++) for (let x = c0 * 8; x < (c1 + 1) * 8; x++) fn(y * W + x); };
        each(clear, (i) => { base[i] = paper(0); });
        for (const part of take) each(part, (i) => { base[i - by * 8] = lut[src[i]]; });
      }
      for (const hud of over.huds) {
        if (hud.pal !== undefined) continue; // drawn by label()
        const [c0, r0, c1, r1] = hud, L = c0 * 8, T = r0 * 8, R = c1 * 8 + 7, B = r1 * 8 + 7;
        if (!hud.covered && !hud.sprites) for (let y = T; y <= B; y++) for (let x = L; x <= R; x++) if (base[y * W + x]) base[y * W + x] = lut[gb.frontUnder[y * W + x]];
        if (hud.covered) for (let j = 0; j < 4; j++) for (let k = 0; k < [4, 2, 1, 1][j]; k++) for (const x of [L + k, R - k]) for (const y of [T + j, B - j]) base[y * W + x] = 0;
      }
    } else for (let i = 0; i < base.length; i++) base[i] = textOnly && (frontMeta[i] & 7) !== 7 ? 0 : lut[front[i]];
    let px = base, w = W, h = H;
    if (smooth) { epx(base, W, H, this.mid); epx(this.mid, W * 2, H * 2, this.big); px = this.big; w = W * 4; h = H * 4; }
    if (this.canvas.width !== w) { this.canvas.width = w; this.canvas.height = h; }
    const image = new ImageData(new Uint8ClampedArray(px.buffer), w, h), k = w / W * 8;
    this.g.putImageData(image, 0, 0);
    this.huds.forEach((hud, who) => {
      const box = over?.huds.find((b) => b.who === who && !b.covered);
      hud.hidden = !box; hud.classList.toggle('crisp', !smooth);
      if (!box) return;
      hud.style.setProperty('--wide', (box[2] + 1 - box[0]) * 8);
      const [x, y, r, b] = box, bw = (r + 1 - x) * k, bh = (b + 1 - y) * k;
      if (hud.width !== bw || hud.height !== bh) { hud.width = bw; hud.height = bh; }
      if (box.pal !== undefined) { this.label(hud, gb, box, smooth); return; }
      hud.getContext('2d').putImageData(image, -x * k, -y * k, x * k, y * k, bw, bh);
      this.g.clearRect(x * k, y * k, bw, bh);
      hud.style.background = css(this.lut[gb.bgPal[16] | ((gb.bgPal[17] & 0x7f) << 8)]); // the boxes' own paper colour, for the padding
    });
  }

  /** A part of the frame on a canvas of its own. Rows in `skip` are left out, and cells in `hide` stay empty. */
  label(hud, gb, box, smooth) {
    const [c0, r0, c1, r1] = box, [h0, v0, h1, v1] = box.hide ?? [99, 99, 0, 0], rows = [];
    for (let r = r0; r <= r1; r++) if (!box.skip?.includes(r)) rows.push(r);
    const w = (c1 + 1 - c0) * 8, h = rows.length * 8, px = new Uint32Array(w * h).fill(this.lut[gb.frontUnder[r0 * 8 * W + c0 * 8]]);
    rows.forEach((r, n) => { for (let c = c0; c <= c1; c++) if (c < h0 || c > h1 || r < v0 || r > v1) for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) px[(n * 8 + y) * w + (c - c0) * 8 + x] = this.lut[gb.frontUnder[(r * 8 + y) * W + c * 8 + x]]; });
    let out = px, k = 1;
    if (smooth) { const mid = new Uint32Array(w * h * 4); out = new Uint32Array(w * h * 16); epx(px, w, h, mid); epx(mid, w * 2, h * 2, out); k = 4; }
    if (hud.width !== w * k || hud.height !== h * k) { hud.width = w * k; hud.height = h * k; }
    hud.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(out.buffer), w * k, h * k), 0, 0);
    hud.style.background = css(px[0]);
  }
}
