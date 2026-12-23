// Original art for the test cartridge, drawn from simple shapes into four shades: a snail with a lantern for a
// shell (from the front) and a walking teapot (from behind) for battles, five creatures for the party,
// small and large, and a bag.
const ell = (cx, cy, rx, ry, o = {}) => ({ ...o, hit: (x, y) => { const u = (x - cx) / rx, v = (y - cy) / ry, d = u * u + v * v; return d <= 1 ? [u, v, Math.sqrt(1 - d)] : null; } });
const box = (cx, cy, rx, ry, o = {}) => ({ ...o, hit: (x, y) => { const u = (x - cx) / rx, v = (y - cy) / ry, d = u ** 4 + v ** 4; return d <= 1 ? [u, v, Math.sqrt(1 - d)] : null; } });
const tube = (pts, r, o = {}) => ({ ...o, hit: (x, y) => { // a thick bent line, thinning towards its end
  let best = null, low = 1;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1], dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    const R = r[0] + (r[1] - r[0]) * ((i + t) / (pts.length - 1)), u = (x - ax - dx * t) / R, v = (y - ay - dy * t) / R, d = u * u + v * v;
    if (d <= low) { low = d; best = [u, v, Math.sqrt(1 - d)]; }
  }
  return best;
} });

function paint(size, shapes, { height = size, squash = 0 } = {}) {
  const at = (x, y) => { for (let i = shapes.length - 1; i >= 0; i--) { const h = shapes[i].hit(x + 0.5, (y + 0.5 - squash) * height / (height - squash)); if (h) return [i, h]; } return null; };
  return Array.from({ length: height }, (_, y) => Array.from({ length: size }, (_, x) => {
    const p = at(x, y);
    if (!p) return 0;
    const [i, [u, v, w]] = p, s = shapes[i];
    if (s.flat !== undefined) return s.flat;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (y + dy >= height) continue; // cut off by the edge of the picture, not an outline
      const q = at(x + dx, y + dy);
      if (!q || (q[0] < i && shapes[q[0]].flat === undefined)) return 3;
    }
    const lit = -u * 0.5 - v * 0.6 + w * 0.6 + (s.tone ?? 0) + ((x + y) & 1 ? 0.07 : -0.07);
    return lit > 0.72 ? 0 : lit > 0.12 ? 1 : 2;
  }).join(''));
}

export const LAMPSNAIL = paint(56, [
  tube([[46, 50], [54, 53]], [5, 1.5]),
  ell(29, 49, 23, 6.5),
  ell(33, 27, 19, 20, { tone: -0.25 }), ell(33, 27, 12.5, 13.5, { tone: 0.35 }), ell(33, 28, 6, 7.5, { flat: 0 }),
  ell(33, 30, 3, 4.5, { flat: 1 }),
  tube([[26, 8], [33, 2], [40, 8]], [2.2, 2.2], { tone: -0.3 }),
  tube([[12, 50], [10, 40], [12, 33]], [7.5, 6.5]),
  tube([[8, 30], [4, 21]], [2, 1.7]), tube([[15, 29], [17, 19]], [2, 1.7]),
  ell(4, 19, 3.6, 3.8), ell(17, 17, 3.6, 3.8), ell(3.5, 19.5, 1.5, 2, { flat: 3 }), ell(16.5, 17.5, 1.5, 2, { flat: 3 }),
  tube([[6, 40], [9, 42], [13, 41]], [0.8, 0.8], { flat: 3 }),
]);

export const TEAPOT = paint(48, [
  tube([[38, 34], [44, 31], [43, 20], [36, 21]], [2.8, 2.4], { tone: -0.2 }),
  tube([[12, 36], [4, 30], [3, 18]], [5, 2.6]),
  ell(24, 37, 18.5, 18), ell(24, 41, 9, 11, { tone: -0.35 }), ell(24, 40, 5.5, 7, { tone: 0.3 }),
  ell(24, 19.5, 11.5, 5, { tone: 0.15 }), ell(24, 12.5, 3.6, 3.6, { tone: 0.1 }),
]);

const eyes = (x, y, gap) => [ell(x, y, 0.8, 1.1, { flat: 3 }), ell(x + gap, y, 0.8, 1.1, { flat: 3 })];
/** The party: a name and two 16x16 frames each, standing and squashed. */
export const PARTY = [
  ['TEAPOT', [tube([[11, 8], [14.5, 8], [13.5, 12], [11, 12]], [1.2, 1.1]), tube([[4, 11], [1.5, 7]], [2, 1.2]), ell(7.5, 10, 5.5, 5.4), ell(7.5, 5, 3.6, 1.8), ell(7.5, 2.8, 1.3, 1.3), ...eyes(5.5, 10, 4)]],
  ['LAMPSNAIL', [ell(8, 14, 7, 2), ell(9.5, 8, 5.6, 6), ell(9.5, 8, 3, 3.4, { flat: 0 }), tube([[3.5, 13.5], [3, 9]], [2.6, 2.2]), tube([[2.2, 8], [1.4, 4]], [0.9, 0.9]), tube([[4, 8], [4.6, 4]], [0.9, 0.9]), ...eyes(2.2, 9.5, 2.2)]],
  ['CAPLET', [ell(8, 11.5, 3.8, 4.4, { tone: 0.3 }), ell(8, 5.5, 7.4, 4.8, { tone: -0.2 }), ell(5, 4.5, 1.4, 1.2, { flat: 0 }), ell(10.5, 5.5, 1.6, 1.3, { flat: 0 }), ...eyes(6.6, 12, 2.8)]],
  ['WICKLE', [ell(8, 14, 6.5, 1.9, { tone: -0.3 }), tube([[8, 13], [8, 8]], [3.4, 3.2], { tone: 0.2 }), ell(8, 3.6, 2.2, 3.2, { tone: -0.1 }), ell(8, 4.4, 0.9, 1.5, { flat: 0 }), ...eyes(6.6, 10, 2.8)]],
  ['BELLOW', [ell(5, 14.5, 1.8, 1.4), ell(11, 14.5, 1.8, 1.4), ell(8, 12, 7, 2.4, { tone: -0.2 }), ell(8, 8, 5, 5.6), ell(8, 2, 1.7, 1.7), ...eyes(6, 8, 4)]],
].map(([name, shapes]) => ({ name, frames: [0, 1].map((squash) => paint(16, shapes, { squash })) }));

const look = (x, y, gap, r = 2) => [x, x + gap].flatMap((cx) => [ell(cx, y, r, r * 1.35, { flat: 3 }), ell(cx - r * 0.3, y - r * 0.5, r * 0.4, r * 0.5, { flat: 0 })]);
/** The same five from the front, 56x56, for their stats and the boxes. */
export const PORTRAITS = [
  paint(56, [
    tube([[43, 28], [53, 27], [52, 42], [42, 43]], [3, 2.6], { tone: -0.2 }), tube([[13, 40], [5, 32], [3, 20]], [6, 2.8]),
    ell(28, 37, 20, 18.5), ell(28, 19, 13, 5.5, { tone: 0.15 }), ell(28, 11, 4, 4, { tone: 0.1 }),
    ...look(21, 35, 14, 2.4), tube([[24, 43], [28, 45], [32, 43]], [0.9, 0.9], { flat: 3 }),
  ]),
  LAMPSNAIL,
  paint(56, [
    ell(20, 52, 6, 3.6, { tone: -0.2 }), ell(36, 52, 6, 3.6, { tone: -0.2 }), box(28, 40, 12.5, 13, { tone: 0.3 }),
    ell(28, 21, 26, 18, { tone: -0.2 }), ell(28, 34, 19, 4, { tone: -0.7 }),
    ell(16, 16, 5, 4.2, { flat: 0 }), ell(36, 13, 6, 4.6, { flat: 0 }), ell(46, 25, 3.4, 3.6, { flat: 0 }), ell(26, 26, 3.2, 2.6, { flat: 0 }),
    ...look(22, 42, 12), tube([[26, 47], [28, 48], [30, 47]], [0.8, 0.8], { flat: 3 }),
  ]),
  paint(56, [
    tube([[44, 47], [53, 44], [51, 37], [44, 40]], [2.4, 2.2], { tone: -0.3 }), ell(28, 49, 21, 6, { tone: -0.3 }), ell(28, 46.5, 16, 3.6, { tone: -0.8 }),
    box(28, 34, 11, 14, { tone: 0.2 }), tube([[18, 24], [17, 31]], [2.6, 2.2], { tone: 0.35 }), tube([[37, 24], [38, 35]], [2.6, 2.4], { tone: 0.35 }),
    tube([[28, 22], [28, 17]], [1, 1], { flat: 3 }), tube([[28, 14], [29, 1.5]], [6.4, 1.2], { tone: -0.1 }), tube([[28, 15], [28.5, 8]], [3, 1], { flat: 0 }),
    ...look(23, 33, 10), tube([[26, 40], [28, 41], [30, 40]], [0.8, 0.8], { flat: 3 }),
  ]),
  paint(56, [
    ell(17, 52, 6, 3.8, { tone: -0.2 }), ell(39, 52, 6, 3.8, { tone: -0.2 }), ell(28, 43, 24, 8, { tone: -0.25 }), ell(28, 41, 19, 4, { tone: -0.7 }),
    ell(28, 28, 17, 18), ell(28, 6, 5.5, 5, { tone: 0.1 }), ell(28, 6, 2.2, 2.2, { flat: 3 }),
    tube([[13, 40], [28, 43], [43, 40]], [1.6, 1.6], { tone: 0.4 }), ...look(21, 27, 14, 2.4), tube([[23, 35], [28, 33.5], [33, 35]], [0.9, 0.9], { flat: 3 }),
  ]),
];

/** The bag, once for each pocket, in a dark frame. */
export const BAGS = [0, 1, 2, 3].map((open) => {
  const tone = (n) => ({ tone: n === open ? -0.9 : -0.12 });
  const bag = paint(40, [
    tube([[14, 6], [15, 3.4], [25, 3.4], [26, 6]], [1.4, 1.4], { tone: -0.6 }),
    box(8, 16, 4, 5, tone(0)), box(32, 16, 4, 5, tone(1)),
    box(20, 13.5, 11, 8.2, { tone: -0.12 }), box(20, 17.6, 7, 3.2, tone(3)), box(20, 8.8, 11.6, 4.6, tone(2)),
    box(20, 13, 1.6, 2.4, { flat: 0 }), box(20, 13.4, 0.6, 1, { flat: 3 }),
  ], { height: 24 });
  return bag.map((row, y) => [...row].map((c, x) => (x < 2 || x > 37 || y < 1 || y > 22 || ((x < 3 || x > 36) && (y < 2 || y > 21)) ? 3 : c)).join(''));
});
