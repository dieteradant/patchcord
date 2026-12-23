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

export class FlatScreen {
  /** `huds` are the two canvases for battle status boxes: the foe's and the player's. */
  constructor(canvas, huds = []) {
    this.huds = huds; this.canvas = canvas; this.g = canvas.getContext('2d');
    this.base = new Uint32Array(W * H); this.mid = new Uint32Array(W * H * 4); this.big = new Uint32Array(W * H * 16);
    this.lut = Uint32Array.from({ length: 0x8000 }, (_, v) => { const c = (s) => Math.round(((v >> s) & 31) * 255 / 31); return (0xff000000 | (c(10) << 16) | (c(5) << 8) | c(0)) >>> 0; });
  }
  /** `battle` shows only the names, bars and text of a battle. */
  draw(gb, { textOnly, smooth, battle = null }) {
    const { base, lut } = this, { front, frontMeta } = gb;
    if (battle) {
      for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) base[i] = battle.mask[(y >> 3) * 20 + (x >> 3)] ? lut[front[i]] : 0;
      for (const hud of battle.huds) {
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
      const box = battle?.huds.find((b) => b.who === who && !b.covered);
      hud.hidden = !box; hud.classList.toggle('crisp', !smooth);
      if (!box) return;
      const [x, y, r, b] = box, bw = (r + 1 - x) * k, bh = (b + 1 - y) * k;
      if (hud.width !== bw || hud.height !== bh) { hud.width = bw; hud.height = bh; }
      hud.getContext('2d').putImageData(image, -x * k, -y * k, x * k, y * k, bw, bh);
      this.g.clearRect(x * k, y * k, bw, bh);
      const c = this.lut[gb.bgPal[16] | ((gb.bgPal[17] & 0x7f) << 8)]; // the boxes' own paper colour, for the padding
      hud.style.background = `rgb(${c & 255} ${(c >> 8) & 255} ${(c >> 16) & 255})`;
    });
  }
}
