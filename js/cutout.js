// Turns a flat drawing into a solid: separates it from its background and works out how thick each pixel is.
export const PIC_W = 160, PIC_H = 96;

/** Labels a picture for `cutOut` from its shades (0 light to 3 dark). A dark frame drawn along the edge is not part of it. */
export function labelOf(shades, W, H) {
  const l = Uint8Array.from(shades, (v) => (v ? 2 : 1)), queue = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!x || !y || x === W - 1 || y === H - 1) queue.push(y * W + x);
  if (queue.filter((i) => shades[i] === 3).length < queue.length * 0.9) return l;
  for (const i of queue) l[i] = 0;
  for (let n = 0; n < queue.length; n++) {
    const i = queue[n], x = i % W;
    for (const j of [x ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < W * H && l[j] && shades[j] === 3) { l[j] = 0; queue.push(j); }
  }
  return l;
}

/**
 * `l` holds 0 where there is no picture, 1 for the lightest colour and 2 for anything darker. The lightest
 * colour is both background and body, so background is what can be reached from outside. With `gaps`, small
 * openings in the outline do not let the background in. Fills `solid` and `bulge`; returns the bounds or null.
 */
export function cutOut(l, W, H, solid, bulge, { openBottom = false, gaps = true, round = 11 } = {}) {
  const N = W * H, far = new Float32Array(N), out = new Uint8Array(N), queue = [];
  const at = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : l[y * W + x]);
  const tight = (x, y) => { if (gaps) for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) if (at(x + i, y + j) === 2) return true; return false; };
  const edge = (x, y) => !at(x - 1, y) || !at(x + 1, y) || !at(x, y - 1) || (!openBottom && !at(x, y + 1));
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (at(x, y) === 1 && !tight(x, y) && edge(x, y)) { out[y * W + x] = 1; queue.push(y * W + x); }
  for (let n = 0; n < queue.length; n++) {
    const i = queue[n], x = i % W, y = (i - x) / W;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (at(x + dx, y + dy) === 1 && !out[i + dx + dy * W] && !tight(x + dx, y + dy)) { out[i + dx + dy * W] = 1; queue.push(i + dx + dy * W); }
  }
  if (gaps) for (const around of [[-1, -1, 0, -1, 1, -1, -1, 0, 1, 0, -1, 1, 0, 1, 1, 1], [0, -1, -1, 0, 1, 0, 0, 1]]) { // back up to the outline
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
  bulge.fill(0);
  if (x1 < 0) return null;

  // Distance to the outline, then a round profile.
  const d = (x, y) => (y >= H && openBottom ? 99 : x < 0 || y < 0 || x >= W || y >= H ? 0 : far[y * W + x]);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (solid[y * W + x]) far[y * W + x] = Math.min(d(x - 1, y) + 1, d(x, y - 1) + 1, d(x - 1, y - 1) + 1.41, d(x + 1, y - 1) + 1.41);
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) if (solid[y * W + x]) far[y * W + x] = Math.min(far[y * W + x], d(x + 1, y) + 1, d(x, y + 1) + 1, d(x + 1, y + 1) + 1.41, d(x - 1, y + 1) + 1.41);
  let h = Float32Array.from(far, (v) => { const k = 1 - Math.min(v, round) / round; return Math.sqrt(1 - k * k); });
  for (let pass = 0; pass < 3; pass++) {
    const next = new Float32Array(N);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (solid[y * W + x]) {
      let sum = 0, n = 0;
      for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) { const X = x + i, Y = Math.min(H - 1, y + j); if (X < 0 || Y < 0 || X >= W) continue; sum += h[Y * W + X]; n++; }
      next[y * W + x] = sum / n;
    }
    h = next;
  }
  for (let i = 0; i < N; i++) bulge[i] = h[i] * 255;
  return [x0, y0, x1 + 1, y1 + 1];
}
