// The flat picture: whole frames, or only the text boxes and menus that float over the 3D world.
const W = 160, H = 144;

/** Edge-aware doubling (EPX): rounds diagonal steps without inventing colours. */
function epx(src, w, h, out) {
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, p = src[i], a = y ? src[i - w] : p, d = y < h - 1 ? src[i + w] : p, c = x ? src[i - 1] : p, b = x < w - 1 ? src[i + 1] : p, o = y * 2 * w * 2 + x * 2;
    out[o] = c === a && c !== d && a !== b ? a : p; out[o + 1] = a === b && a !== c && b !== d ? b : p;
    out[o + w * 2] = d === c && d !== b && c !== a ? c : p; out[o + w * 2 + 1] = b === d && b !== a && d !== c ? d : p;
  }
}

export class FlatScreen {
  constructor(canvas) {
    this.canvas = canvas; this.g = canvas.getContext('2d');
    this.base = new Uint32Array(W * H); this.mid = new Uint32Array(W * H * 4); this.big = new Uint32Array(W * H * 16);
    this.lut = Uint32Array.from({ length: 0x8000 }, (_, v) => { const c = (s) => Math.round(((v >> s) & 31) * 255 / 31); return (0xff000000 | (c(10) << 16) | (c(5) << 8) | c(0)) >>> 0; });
  }
  draw(gb, { textOnly, smooth }) {
    const { base, lut } = this, { front, frontMeta } = gb;
    for (let i = 0; i < base.length; i++) base[i] = textOnly && (frontMeta[i] & 7) !== 7 ? 0 : lut[front[i]];
    let px = base, w = W, h = H;
    if (smooth) { epx(base, W, H, this.mid); epx(this.mid, W * 2, H * 2, this.big); px = this.big; w = W * 4; h = H * 4; }
    if (this.canvas.width !== w) { this.canvas.width = w; this.canvas.height = h; }
    this.g.putImageData(new ImageData(new Uint8ClampedArray(px.buffer), w, h), 0, 0);
  }
}
