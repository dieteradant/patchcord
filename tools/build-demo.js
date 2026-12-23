// Builds "Meadow", an original homebrew cartridge. It gives visitors something to play without a ROM,
// and gives the tests a known world. All art, map and code here are made for this project.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { assemble, finishHeader } from './asm.js';
import { LAMPSNAIL, TEAPOT, PARTY, PORTRAITS, BAGS } from './creatures.js';

export const MAP = [
  'TTTTTTTTTTTTTTTT',
  'TTTTTTTTTTTTTTTT',
  'TTCCCCCCCCGGHHTT',
  'TTGGGGFGGGGHHHTT',
  'TTRRRRGGGGGHHHTT',
  'TTRRRRGFGGGGHHTT',
  'TTVVDVGGWWWWGGTT',
  'TTGGPGGGWWWWWGTT',
  'TTGGPPPPPWWWWGTT',
  'TTGFGGGGPGWWGGTT',
  'TTGGGRRRPGGGFGTT',
  'TTLLLRRRPLLLLGTT',
  'TTGGGVDVPGGGGGTT',
  'TTGGGGPPPGGGGGTT',
  'TTTTTTTTTTTTTTTT',
  'TTTTTTTTTTTTTTTT',
];

// ---- tiles: 8 rows of 8 digits, 0 (light) to 3 (dark) ----
const art = (s) => s.trim().split(/\s+/);
const from = (fn) => Array.from({ length: 8 }, (_, y) => Array.from({ length: 8 }, (_, x) => fn(x, y)).join(''));
const flip = (t) => t.map((r) => [...r].reverse().join(''));
const TREE_TL = art('00000022 00002211 00022111 00221112 02211121 02111211 22112112 21121122');
const TREE_BL = art('22112122 32221222 03222223 00333232 00003333 00000332 00000332 00003333');
const TILES = {
  grass: [2, art('00000000 01000000 00000010 00000000 00010000 00000000 01000001 00000000')],
  flower: [2, art('00000000 00330000 03003000 03003000 00330020 00020200 00022000 00020000')],
  path: [4, art('00000000 00001000 00000000 01000000 00000001 00000000 00010000 00000000')],
  treeTL: [2, TREE_TL], treeTR: [2, flip(TREE_TL)], treeBL: [2, TREE_BL], treeBR: [2, flip(TREE_BL)],
  tall: [2, art('00200020 02200220 02120212 21122112 20122012 02020202 22222222 12121212')],
  water: [3, art('11111111 11001111 10110011 11111111 11111111 11110011 11001100 11111111')],
  roof: [6, from((x, y) => (y % 4 === 3 ? 3 : (x + (y > 3 ? 4 : 0)) % 8 === 0 ? 2 : 1))],
  wall: [1, art('00000000 00000000 11111111 00000000 00000000 00000000 11111111 00000000')],
  window: [1, art('00000000 03333330 03122130 03122130 03333330 03122130 03333330 00000000')],
  doorL: [5, from((x, y) => (x === 0 || y === 0 ? 3 : x === 7 ? 2 : 1))],
  doorR: [5, from((x, y) => (x === 7 || y === 0 ? 3 : x === 1 && y === 4 ? 0 : 1))],
  rockT: [5, art('00000000 01111110 11111111 11111111 11111121 12111111 11111111 22222222')],
  rockB: [5, art('12112112 22122122 12112212 22122122 32232232 22322322 33233233 33333333')],
  ledgeT: [2, from((x, y) => (y === 7 ? 2 : 0))],
  ledgeB: [5, art('11111111 11111111 22222222 22222222 23222322 33333333 33333333 00000000')],
};
export const CELLS = { // [top-left, top-right, bottom-left, bottom-right, collision]
  G: ['grass', 'grass', 'grass', 'grass', 0x00],
  F: ['flower', 'grass', 'grass', 'flower', 0x00],
  P: ['path', 'path', 'path', 'path', 0x00],
  T: ['treeTL', 'treeTR', 'treeBL', 'treeBR', 0x07],
  H: ['tall', 'tall', 'tall', 'tall', 0x18],
  W: ['water', 'water', 'water', 'water', 0x29],
  R: ['roof', 'roof', 'roof', 'roof', 0x07],
  V: ['wall', 'window', 'wall', 'wall', 0x07],
  D: ['doorL', 'doorR', 'doorL', 'doorR', 0x71],
  C: ['rockT', 'rockT', 'rockB', 'rockB', 0x07],
  L: ['ledgeT', 'ledgeT', 'ledgeB', 'ledgeB', 0xa3],
};

// A plain hooded walker, front, back and side
const FIG_TL = art('00000333 00003222 00032222 00032222 00031111 00031131 00031131 00003111');
const FIG_BL = art('00033222 00311222 00312222 00033222 00003222 00003113 00003113 00003330');
const BACK_TL = art('00000333 00003222 00032222 00032222 00032222 00032222 00032222 00003222');
const SIDE_L = art('00000333 00003222 00032222 00031122 00311112 00313112 00313111 00031111');
const SIDE_R = art('33000000 22300000 22230000 22230000 22230000 22230000 12300000 13000000');
const HEART = art('00000000 03303300 32232230 32222230 32222230 03222300 00323000 00030000');
const DROP = art('00033000 00033000 00311300 00311300 03101230 03112230 03222230 00333300');
const OBJ_TILES = [FIG_TL, flip(FIG_TL), FIG_BL, flip(FIG_BL), BACK_TL, flip(BACK_TL), SIDE_L, SIDE_R, HEART, DROP];

// 5x5 letters, two hex digits per row
const FONT = {
  A: '0e111f1111', B: '1e111e111e', C: '0f1010100f', D: '1e1111111e', E: '1f101e101f', H: '11111f1111', I: '0e0404040e', L: '101010101f', M: '111b151111',
  N: '1119151311', O: '0e1111110e', P: '1e111e1010', R: '1e111e1211', S: '0f100e011e', T: '1f04040404', U: '111111110e', W: '1111151b11', ':': '0004000400',
  F: '1f101e1010', G: '0f1013110f', J: '070202120c', K: '11121c1211', Q: '0e1115120d', V: '1111110a04', X: '110a040a11', Y: '110a040404', Z: '1f0204081f',
  0: '0e1111110e', 1: '040c04040e', 2: '1e010e101f', 3: '1e010e011e', 4: '11111f0101', 5: '1f101e011e', 6: '0e101e110e', 7: '1f01020404', 8: '0e110e110e', 9: '0e110f010e',
  '/': '0102040810', '.': '0000000c0c', '-': '00000e0000', '▶': '10181c1810', '◀': '0103070301',
};
// Character codes as in Gold and Silver, so that text can be recognised the same way
const code = (ch) => (ch === ' ' ? 0x7f : ch >= 'A' && ch <= 'Z' ? 0x80 + ch.charCodeAt(0) - 65 : ch >= '0' && ch <= '9' ? 0xf6 + +ch : { ':': 0x9c, '-': 0xe3, '.': 0xe8, '/': 0xf3, '▶': 0xed, '◀': 0xef }[ch]);
const glyph = (ch) => from((x, y) => (FONT[ch] && y > 0 && y < 6 && x > 0 && x < 6
  && (parseInt(FONT[ch].slice((y - 1) * 2, y * 2), 16) >> (5 - x)) & 1 ? 3 : 0));

const encode = (t) => t.flatMap((row) => {
  let lo = 0, hi = 0;
  for (const c of row) { lo = (lo << 1) | (c & 1); hi = (hi << 1) | (c >> 1); }
  return [lo, hi];
});
const rgb = (hex) => {
  const n = parseInt(hex, 16), v = (n >> 19) | (((n >> 11) & 31) << 5) | (((n >> 3) & 31) << 10);
  return [v & 255, v >> 8];
};
const db = (label, bytes) => {
  let s = `${label}:\n`;
  for (let i = 0; i < bytes.length; i += 16) s += ` db ${bytes.slice(i, i + 16).join(',')}\n`;
  return s;
};

// ---- the battle screen, laid out the way Gold and Silver do it ----
const cut = (pic, n) => Array.from({ length: n * n }, (_, i) => pic.slice((i % n) * 8, (i % n) * 8 + 8).map((r) => r.slice(Math.floor(i / n) * 8, Math.floor(i / n) * 8 + 8)));
const corner = (fx, fy) => from((x, y) => { const X = fx ? 7 - x : x, Y = fy ? 7 - y : y, a = fx ? 4 : 3, b = fy ? 4 : 3; return (X === a && Y > b) || (Y === b && X > a) || (X === a + 1 && Y === b + 1) ? 3 : 0; });
const HP_FULL = from((x, y) => (y === 2 || y === 5 ? 3 : y > 2 && y < 5 ? 1 : 0)), HP_NONE = from((x, y) => (y === 2 || y === 5 ? 3 : 0));
const HP = 0x60; // empty, full

const lines = (fill) => Array.from({ length: 18 }, () => new Array(32).fill(fill));
const write = (tiles, c, r, s) => [...s].forEach((ch, i) => { tiles[r][c + i] = code(ch); });
function textBox(tiles, top) {
  for (let c = 1; c < 19; c++) tiles[top][c] = tiles[17][c] = 0x7a;
  for (let r = top + 1; r < 17; r++) tiles[r][0] = tiles[r][19] = 0x7c;
  tiles[top][0] = 0x79; tiles[top][19] = 0x7b; tiles[17][0] = 0x7d; tiles[17][19] = 0x7e;
}

// ---- the party list and the bag, also laid out the way Gold and Silver do it ----
const HEALTH = [24, 9, 21, 17, 30].map((hp, i) => [hp, [24, 28, 21, 19, 30][i]]);
const bar = (px) => from((x, y) => (y === 2 || y === 5 ? 3 : y > 2 && y < 5 && x < px ? 1 : 0));
const BAR_TILES = [from((x, y) => +glyph('H')[y][x]), from((x, y) => +glyph('P')[y][x]), ...Array.from({ length: 9 }, (_, i) => bar(i)), from((x, y) => (x === 0 && y > 1 && y < 6 ? 3 : 0))];
function partyScreen() {
  const tiles = lines(0x7f), pals = lines(2);
  PARTY.forEach(({ name }, i) => {
    const [hp, max] = HEALTH[i], r = 1 + i * 2, px = Math.round(hp / max * 48);
    write(tiles, 3, r, name); write(tiles, 13, r, `${String(hp).padStart(3)}/${String(max).padStart(3)}`); write(tiles, 8, r + 1, `L${5 + i}`);
    tiles[r + 1].splice(11, 9, 0x60, 0x61, ...Array.from({ length: 6 }, (_, n) => 0x62 + Math.max(0, Math.min(8, px - n * 8))), 0x6b);
  });
  write(tiles, 1, 1 + PARTY.length * 2, 'CANCEL'); textBox(tiles, 14); write(tiles, 1, 16, 'CHOOSE A FRIEND');
  for (let r = 14; r < 18; r++) pals[r].fill(7);
  return { tiles: tiles.flat(), pals: pals.flat() };
}

const POCKETS = [
  ['SNACK', ['PLUM TART', 'OAT BAR', 'MINT TEA', 'HONEY'], 'SOMETHING TO EAT'], ['TOOLS', ['LANTERN', 'ROPE', 'KITE', 'WHISTLE'], 'FOR THE LONG WAY'],
  ['KEYS', ['BRASS KEY', 'ODD COG', 'RED THREAD', 'SEED'], 'DO NOT LOSE THESE'], ['NOTES', ['MAP', 'SONG', 'RECIPE', 'LETTER'], 'PAPER OF ALL KINDS'],
];
const HEADER = [...' SATCHEL   ◀▶ POCKET'].map((ch) => glyph(ch).map((row) => row.replace(/./g, (c) => (c === '3' ? '0' : '2'))));
const WEAVE = from((x, y) => ((x + y) % 4 === 0 || (x - y + 8) % 4 === 0 ? 1 : 0));
function bagScreen([name, items, about]) {
  const tiles = lines(0x7f), pals = lines(0), area = (c0, r0, w, h, p) => { for (let r = r0; r < r0 + h; r++) for (let c = c0; c < c0 + w; c++) pals[r][c] = p; };
  for (let c = 0; c < 20; c++) tiles[0][c] = 0x28 + c;
  for (let r = 1; r < 12; r++) for (let c = 0; c < 5; c++) tiles[r][c] = 0x24;
  for (let i = 0; i < 15; i++) tiles[3 + Math.floor(i / 5)][i % 5] = 0x50 + i;
  for (let r = 7; r < 10; r++) tiles[r].fill(0x7f, 0, 5);
  write(tiles, 0, 8, name);
  [...items, 'CANCEL'].forEach((item, i) => write(tiles, 8, 2 + i * 2, item));
  textBox(tiles, 12); write(tiles, 1, 14, about);
  area(0, 0, 10, 1, 1); area(10, 0, 10, 1, 2); area(7, 2, 1, 9, 3); area(0, 7, 5, 3, 4); area(0, 3, 5, 3, 5);
  return { tiles: tiles.flat(), pals: pals.flat() };
}
// ---- a creature's stats and the boxes, laid out the same way too ----
const square = (big) => (x, y) => { const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5)); return d > (big ? 7 : 4) ? 0 : d > (big ? 6 : 3) ? 3 : big ? 2 : 1; };
const four = (fn) => [[0, 0], [8, 0], [0, 8], [8, 8]].map(([X, Y]) => from((x, y) => fn(x + X, y + Y)));
const PAGE_TILES = { // by tile number
  0x31: from((x) => (x === 3 ? 3 : 0)), 0x40: from((x, y) => (x === 7 && y > 1 && y < 6 ? 3 : 0)), 0x41: BAR_TILES[11],
  ...Object.fromEntries([...four(square(false)), ...four(square(true))].map((t, i) => [0x36 + i, t])), ...Object.fromEntries(BAR_TILES.map((t, i) => [0x60 + i, t])),
  0x6e: art('00000000 03000000 03000000 03000000 03000000 03333000 00000000 00000000'), 0x71: glyph('◀'), 0x74: art('00000000 30030000 33030330 33033003 30333003 30330330 30030000 00000333'),
};
const ABOUT = [ // type, thing carried, moves with their uses, five numbers
  ['KITCHEN', 'OAT BAR', [['POUR TEA', 25], ['WHISTLE', 30], ['STEEP', 10]], [12, 14, 9, 11, 13]], ['LIGHT', 'LANTERN', [['GLOW', 20], ['SLOW ROLL', 35]], [10, 16, 6, 14, 12]],
  ['FOREST', 'MINT TEA', [['SPORE PUFF', 15], ['BOUNCE', 25], ['NAP', 10]], [11, 12, 10, 13, 15]], ['LIGHT', 'RED THREAD', [['FLICKER', 30], ['DRIP', 25]], [9, 8, 17, 16, 10]],
  ['SOUND', 'BRASS KEY', [['RING', 20], ['LOW NOTE', 15], ['ECHO', 5], ['SWING', 25]], [18, 19, 7, 12, 14]],
];
const trim = (rows) => rows.flatMap((r) => r.slice(0, 20));
const numeral = (n, w) => String(n).padStart(w);
function statsScreen(i, page) {
  const tiles = lines(0x7f), text = (c, r, s) => write(tiles, c, r, s), [type, item, moves, numbers] = ABOUT[i], [hp, max] = HEALTH[i], level = 5 + i;
  const fill = (c, r, n, px) => { for (let k = 0; k < n; k++) tiles[r][c + k] = 0x62 + Math.max(0, Math.min(8, px - k * 8)); };
  for (let c = 0; c < 7; c++) for (let r = 0; r < 7; r++) tiles[r][c] = (6 - c) * 7 + r; // mirrored, as the games do here
  tiles[0][8] = 0x74; text(9, 0, `.00${i + 1}`); tiles[0][14] = 0x6e; text(15, 0, String(level)); text(8, 2, PARTY[i].name); text(9, 4, `/${PARTY[i].name}`);
  tiles[7].fill(0x62, 0, 20); tiles[6][12] = 0x71; tiles[6][19] = 0xed;
  for (let p = 0; p < 3; p++) for (let k = 0; k < 4; k++) tiles[5 + (k >> 1)][13 + p * 2 + (k & 1)] = (p === page ? 0x3a : 0x36) + k;
  if (page === 0) {
    tiles[9].splice(0, 2, 0x60, 0x61); fill(2, 9, 6, Math.round(hp / max * 48)); tiles[9][8] = 0x41; text(1, 10, `${numeral(hp, 3)}/${numeral(max, 3)}`);
    text(0, 12, 'STATUS/'); text(6, 13, 'OK'); text(0, 14, 'TYPE/'); text(1, 15, type);
    text(10, 9, 'EXP POINTS'); text(13, 10, numeral(level ** 3 + 20, 7)); text(10, 12, 'LEVEL UP'); text(13, 13, numeral((level + 1) ** 3 - level ** 3 - 20, 7)); text(14, 14, 'TO'); tiles[14][17] = 0x6e; text(18, 14, String(level + 1).slice(-2));
    tiles[16][10] = 0x40; fill(11, 16, 8, 14 + i * 9); tiles[16][19] = 0x41;
  } else if (page === 1) {
    text(0, 8, 'ITEM'); text(6, 8, item); text(0, 10, 'MOVE');
    for (let k = 0; k < 4; k++) { const [name, uses] = moves[k] ?? ['-']; text(8, 10 + k * 2, name); text(12, 11 + k * 2, uses ? `PP ${uses}/${uses}` : '--'); }
  } else {
    text(0, 9, 'ID.'); text(2, 10, `0${4210 + i}`); text(0, 12, 'OT/'); text(2, 13, 'WALKER');
    ['ATTACK', 'DEFENSE', 'SPEED', 'WIT', 'CARE'].forEach((name, k) => { text(11, 8 + k * 2, name); text(16, 9 + k * 2, numeral(numbers[k], 3)); });
  }
  if (page !== 1) for (let r = 8; r < 18; r++) tiles[r][page ? 10 : 9] = 0x31;
  return trim(tiles);
}
function statsPalettes() {
  const pals = lines(0);
  for (let r = 0; r < 8; r++) pals[r].fill(1);
  pals[16].fill(2, 10, 20);
  for (let p = 0; p < 3; p++) for (let r = 5; r < 7; r++) pals[r].fill(3 + p, 13 + p * 2, 15 + p * 2);
  return trim(pals);
}
const frameBox = (tiles, c0, r0, c1, r1) => {
  for (let c = c0; c <= c1; c++) tiles[r0][c] = tiles[r1][c] = 0x7a;
  for (let r = r0 + 1; r < r1; r++) tiles[r][c0] = tiles[r][c1] = 0x7c;
  tiles[r0][c0] = 0x79; tiles[r0][c1] = 0x7b; tiles[r1][c0] = 0x7d; tiles[r1][c1] = 0x7e;
};
const STORED = [1, 2, 3, 4]; // the last line is CANCEL
function boxScreen(line) {
  const tiles = lines(0x7f), who = STORED[line];
  frameBox(tiles, 8, 0, 19, 2); write(tiles, 10, 1, 'BOX 1'); frameBox(tiles, 8, 2, 19, 13); tiles[2][8] = 0x7d; tiles[2][19] = 0x7e;
  [...STORED.map((i) => PARTY[i].name), 'CANCEL'].forEach((name, i) => write(tiles, 9, 4 + i * 2, name));
  frameBox(tiles, 0, 15, 19, 17); write(tiles, 1, 16, 'CHOOSE A FRIEND');
  if (who !== undefined) {
    for (let c = 0; c < 7; c++) for (let r = 0; r < 7; r++) tiles[4 + r][1 + c] = c * 7 + r;
    tiles[12][1] = 0x6e; write(tiles, 2, 12, String(12 + who * 3)); write(tiles, 1, 14, PARTY[who].name);
  }
  return trim(tiles);
}
const boxPalettes = () => { const pals = lines(0); for (let r = 4; r < 11; r++) pals[r].fill(1, 1, 8); return trim(pals); };
// The frame around the chosen line: corners and edges, upper and lower half
const RING = [0, 1, 2, 3, 4, 5].map((n) => { const low = n > 2, side = n % 3; return from((x, y) => { const Y = low ? 7 - y : y, X = side === 0 ? x : side === 2 ? 7 - x : 9; return (Y < 1 && X > 0) || (X < 1 && Y > 0) ? 3 : Y === 1 && X > 0 ? 2 : 0; }); });

/** Tiles of a picture in reading order. */
const inRows = (pic) => Array.from({ length: pic.length / 8 }, (_, r) => Array.from({ length: pic[0].length / 8 }, (_, c) => pic.slice(r * 8, r * 8 + 8).map((row) => row.slice(c * 8, c * 8 + 8)))).flat();

function battleScreen() {
  const tiles = lines(0x7f), pals = lines(2);
  for (let c = 0; c < 7; c++) for (let r = 0; r < 7; r++) tiles[r][12 + c] = c * 7 + r;
  for (let c = 0; c < 6; c++) for (let r = 0; r < 6; r++) tiles[6 + r][2 + c] = 0x31 + c * 6 + r;
  const text = (c, r, s) => write(tiles, c, r, s);
  text(1, 0, 'LAMPSNAIL'); text(2, 2, 'HP'); text(11, 7, 'TEAPOT'); text(10, 9, 'HP');
  for (let i = 0; i < 6; i++) tiles[2][4 + i] = tiles[9][12 + i] = HP + 1;
  textBox(tiles, 12);
  text(2, 14, 'A: POUR TEA'); text(2, 16, 'B: RUN');
  for (let r = 0; r < 18; r++) for (let c = 0; c < 20; c++) pals[r][c] = r > 11 ? 7 : c < 10 ? (r < 4 ? 2 : 0) : r < 7 ? 1 : r === 11 && c < 19 ? 4 : 3;
  return { tiles: tiles.flat(), pals: pals.flat() };
}

export function buildDemo() {
  const rom = new Uint8Array(0x10000);
  const names = Object.keys(TILES), id = Object.fromEntries(names.map((n, i) => [n, i + 1]));
  const tileData = [new Array(16).fill(0), ...names.map((n) => encode(TILES[n][1]))].flat();
  const pals = [7, ...names.map((n) => TILES[n][0])];
  const palMap = Array.from({ length: 64 }, (_, i) => (pals[i * 2] ?? 0) | ((pals[i * 2 + 1] ?? 0) << 4));

  // Blocks are 2x2 cells (4x4 tiles), deduplicated from the map.
  const blocks = ['TTTT'], blockIds = [];
  for (let by = 0; by < 8; by++) for (let bx = 0; bx < 8; bx++) {
    const key = MAP[by * 2].slice(bx * 2, bx * 2 + 2) + MAP[by * 2 + 1].slice(bx * 2, bx * 2 + 2);
    if (!blocks.includes(key)) blocks.push(key);
    blockIds.push(blocks.indexOf(key));
  }
  const metatiles = blocks.flatMap((k) => {
    const rows = [[], [], [], []];
    [...k].forEach((c, i) => {
      const t = CELLS[c].slice(0, 4).map((n) => id[n]), r = (i >> 1) * 2;
      rows[r].push(t[0], t[1]); rows[r + 1].push(t[2], t[3]);
    });
    return rows.flat();
  });
  const collisions = blocks.flatMap((k) => [...k].map((c) => CELLS[c][4]));
  const mapBuf = Array.from({ length: 196 }, (_, i) => {
    const x = (i % 14) - 3, y = Math.floor(i / 14) - 3;
    return x >= 0 && x < 8 && y >= 0 && y < 8 ? blockIds[y * 8 + x] : 0;
  });
  const bgMap = [], bgAttr = [];
  for (let ty = 0; ty < 32; ty++) for (let tx = 0; tx < 32; tx++) {
    const name = CELLS[MAP[ty >> 1][tx >> 1]][(ty & 1) * 2 + (tx & 1)];
    bgMap.push(id[name]); bgAttr.push(TILES[name][0]);
  }
  const tall = [...MAP.join('')].map((c) => (c === 'H' ? 1 : 0));
  const solid = [...MAP.join('')].map((c) => ([0x00, 0x18].includes(CELLS[c][4]) ? 0 : c === 'D' ? 2 : 1));

  const fontData = new Array(128 * 16).fill(0);
  for (const c of Object.keys(FONT)) encode(glyph(c)).forEach((b, i) => { fontData[(code(c) - 0x80) * 16 + i] = b; });
  const win = [' MEADOW TEST CART', ' A: SEND A HEART', ' B: BAG START: TEAM', ' A AT A DOOR: BOXES'].flatMap((s) => [...s.padEnd(20)].map(code));

  const screen = battleScreen(), party = partyScreen(), bags = POCKETS.map(bagScreen);
  const bagPals = [
    'f8f8f8', 'b8a890', '806850', '302018', 'f8f8f8', 'e8b878', 'a85830', '402018', 'f8f8f8', 'e8b878', 'a85830', '402018',
    'f8f8f8', 'f8a080', 'd05030', 'c03018', 'f8f8f8', 'e8b878', 'a85830', '402018', 'f8ecd0', 'e8b068', 'a86030', '402018',
  ].flatMap(rgb);
  const pics = [...cut(LAMPSNAIL, 7), ...cut(TEAPOT, 6)].flatMap(encode);
  const boxTiles = [corner(0, 0), from((x, y) => (y === 3 ? 3 : 0)), corner(1, 0), from((x) => (x === 3 ? 3 : 0)), corner(0, 1), corner(1, 1), from(() => 0)];
  const battlePals = [
    'f8f8f8', '98c8f8', '4070c0', '101830', 'f8f8f8', 'f8c058', 'b86030', '301010',
    'f8f8f8', '50c858', '606060', '181818', 'f8f8f8', '50c858', '606060', '181818', 'f8f8f8', '58a0f0', '606060', '181818',
  ].flatMap(rgb);

  const bgPals = [
    'f8f8f8', 'b0b0b0', '686868', '181818', 'f8f0e0', 'd8b898', 'a05848', '402028',
    'a8e070', '68c050', '308848', '184830', 'c8e8f8', '68a8f0', '4078d0', '203870',
    'f0dca0', 'd8b878', 'a88048', '584020', 'e8d0a8', 'b89068', '886040', '382818',
    'f8b0a0', 'e07058', 'a83c40', '481828', 'f8f8f8', 'b0b0c0', '585870', '101020',
  ].flatMap(rgb);
  const objPals = [
    'ffffff', 'f8c8a0', '3878d8', '181830', 'ffffff', 'f8c8a0', 'd86830', '301818',
    'ffffff', 'f8a0b0', 'f04868', '781830', 'ffffff', 'b8e8f8', '58a8f0', '103868',
    'ffffff', 'f8e8a8', 'e8a838', '583010', 'ffffff', 'f8b8b0', 'd84848', '501018', 'ffffff', 'f8d088', 'd08038', '482008', 'ffffff', 'a8d8f8', '4888d0', '102848',
  ].flatMap(rgb);

  // The third bank holds the stats pages and the boxes.
  const third = {}; let free = 0xc000;
  const store = (name, bytes) => { third[name] = 0x4000 + free - 0xc000; rom.set(bytes, free); free += bytes.length; if (free > 0x10000) throw new Error('Meadow no longer fits its banks'); };
  const spare = Array.from({ length: 0x75 - 0x31 }, (_, i) => PAGE_TILES[0x31 + i] ?? from(() => 0));
  store('PageTiles', spare.flatMap(encode)); store('Ring', RING.flatMap(encode)); store('StatsAttr', statsPalettes()); store('BoxAttr', boxPalettes());
  store('PagePals', ['f8f8f8', '50c858', '606060', '181818', 'f8f8f8', 'b0b0b0', '686868', '181818', 'f8f8f8', '58a0f0', '4070c0', '181818', 'f8f8f8', 'f8b8d8', 'f078b0', '181818', 'f8f8f8', 'b8e890', '70c848', '181818', 'f8f8f8', 'a0d8f8', '50a8f0', '181818'].flatMap(rgb));
  store('RingObjs', [0, 1].flatMap((low) => Array.from({ length: 10 }, (_, i) => [43 + low * 8, 79 + i * 8, 0x40 + low * 3 + (i === 0 ? 0 : i === 9 ? 2 : 1), 2]).flat()));
  PORTRAITS.forEach((pic, i) => store(`Face${i}`, cut(pic, 7).flatMap(encode)));
  const table = [];
  for (let page = 0; page < 3; page++) for (let i = 0; i < 5; i++) { store(`Page${page}${i}`, statsScreen(i, page)); table.push(third[`Page${page}${i}`]); }
  for (let i = 0; i < 5; i++) { store(`Box${i}`, boxScreen(i)); table.push(third[`Box${i}`]); }
  store('Screens', table.flatMap((v) => [v & 255, v >> 8])); store('Faces', PORTRAITS.flatMap((_, i) => [third[`Face${i}`] & 255, third[`Face${i}`] >> 8]));

  rom.set(palMap, 0x8000); rom.set(metatiles, 0x9000); rom.set(collisions, 0xa000);

  const copy = (src, dst, n) => ` ld hl,${src}\n ld de,${dst}\n ld bc,${n}\n call Copy\n`;
  const set = (addr, v) => ` ld a,${v}\n ld [${addr}],a\n`;
  const io = (reg, v) => ` ld a,${v}\n ldh [${reg}],a\n`;
  const put = (...vals) => vals.map((v) => ` ld a,${v}\n ld [hl+],a\n`).join('');

  const labels = assemble(`
 org $40
 jp VBlank
 org $48
 jp Stat
 org $58
 jp Serial
 org $150
Start:
 di
 ld sp,$c0ff
 xor a
 ldh [$40],a
 ld hl,$c100
 ld bc,$1e00
Clear: xor a
 ld [hl+],a
 dec bc
 ld a,b
 or c
 jr nz,Clear
${io('$6a', '$80')} ld hl,ObjPals
 ld b,64
.obj: ld a,[hl+]
 ldh [$6b],a
 dec b
 jr nz,.obj
${copy('Font', '$8800', fontData.length)}
${copy('ObjTiles', '$8000', OBJ_TILES.length * 16)}${copy('Icons', '$8100', PARTY.length * 128)} call LoadWorld
 ld hl,Win
 ld de,$9c00
 ld a,4
.winrow: push af
 ld bc,20
 call Copy
 ld a,e
 add 12
 ld e,a
 pop af
 dec a
 jr nz,.winrow
${io('$4f', 1)} ld hl,$9c00
 ld b,128
 ld a,7
.wattr: ld [hl+],a
 dec b
 jr nz,.wattr
${io('$4f', 0)}
${set('wMapHeight', 8)}${set('wMapWidth', 8)}${set('wEnvironment', 1)}${set('wMapGroup', 1)}${set('wMapNumber', 4)}
${set('wPartyCount', PARTY.length)}${set('wBlocksBank', 2)}${set('wCollBank', 2)}${set('wBlocksAddr+1', '$50')}${set('wCollAddr+1', '$60')}${set('wPalettes+1', '$40')}
 ; the position is saved in battery RAM behind a marker byte
${set('$0000', 10)} ld a,[$a000]
 cp $5a
 jr nz,.fresh
 ld a,[$a001]
 ld [wX],a
 ld a,[$a002]
 ld [wY],a
 jr .placed
.fresh:
${set('wX', 6)}${set('wY', 8)}
.placed: call SetScroll
${set('vWin', 144)}${io('$4a', 144)}${io('$4b', 7)}${io('$40', '$e3')}${io('$01', 0)}${io('$02', '$80')}
${io('$45', 56)}${io('$24', '$77')}${io('$25', '$22')}${io('$ff', 11)}${io('$0f', 0)} ei
Main: ld a,[vTick]
 and a
 jr z,.idle
 xor a
 ld [vTick],a
 call Pad
 ld a,[wBattleMode]
 and a
 jr nz,.fight
 ld a,[vMenu]
 and a
 jr nz,.menu
 call Walk
 ld a,[vMenu]
 ld b,a
 ld a,[wBattleMode]
 or b
 call z,Sprites
 jr Main
.menu: call Menu
 jr Main
.fight: call Battle
 jr Main
.idle: halt
 nop
 jr Main

LoadWorld:
${io('$68', '$80')} ld hl,BgPals
 ld b,64
.bg: ld a,[hl+]
 ldh [$69],a
 dec b
 jr nz,.bg
${copy('Tiles', '$9000', tileData.length)}${copy('BgMap', '$9800', 1024)}${io('$4f', 1)}${copy('BgAttr', '$9800', 1024)}${io('$4f', 0)}${copy('MapBuf', 'wBlocks', 196)} ret

SetScroll: ld a,[wX]
 sub 4
 swap a
 and $f0
 ld [vScx],a
 ld a,[wY]
 sub 4
 swap a
 and $f0
 ld [vScy],a
 ret

LcdOff: ldh a,[$44]
 cp 145
 jr nz,LcdOff
${io('$40', 0)} ld hl,$c300
 ld b,160
 xor a
.oam: ld [hl+],a
 dec b
 jr nz,.oam
 ret

; the fourth step in tall grass starts a battle, which reuses the map's memory and tiles as the real games do
StartBattle: call LcdOff
${set('wBattleMode', 1)}${set('vHp', 6)}${set('vAnim', 0)}${set('vOver', 0)}${set('vScx', 0)}${set('vScy', 0)}${set('vWin', 144)}
 ld hl,wBlocks
 ld b,196
 ld a,$a5
.wreck: ld [hl+],a
 dec b
 jr nz,.wreck
${io('$68', '$80')} ld hl,BattlePals
 ld b,40
.pal: ld a,[hl+]
 ldh [$69],a
 dec b
 jr nz,.pal
${copy('Pics', '$9000', pics.length)}${copy('HpTiles', `$${(0x9000 + HP * 16).toString(16)}`, 32)}${copy('BoxTiles', '$9790', 112)}${copy('BattleMap', '$9800', 576)}
${io('$4f', 1)}${copy('BattleAttr', '$9800', 576)}${io('$4f', 0)}${io('$42', 0)}${io('$43', 0)}${io('$41', '$40')}${io('$0f', 0)}${io('$40', '$e3')} ret

EndBattle: call LcdOff
${io('$41', 0)}${set('wBattleMode', 0)}${set('vSteps', 0)}${set('vMenu', 0)} call LoadWorld
 call SetScroll
 call Sprites
${io('$0f', 0)}${io('$40', '$e3')} ret

; ---- party list and bag ----
MenuPals: ; b colours bytes from hl
${io('$68', '$80')}.pal: ld a,[hl+]
 ldh [$69],a
 dec b
 jr nz,.pal
 ret
MenuOn:
${set('vScx', 0)}${set('vScy', 0)}${set('vWin', 144)}${io('$42', 0)}${io('$43', 0)}${io('$4a', 144)}${io('$0f', 0)}${io('$40', '$e3')} ret

OpenParty:
${set('vCur', 0)}PartyAgain: call LcdOff
${set('vMenu', 1)}${set('vBase', '$20')} ld hl,BattlePals
 ld b,40
 call MenuPals
${copy('BarTiles', '$9600', BAR_TILES.length * 16)}${copy('BoxTiles', '$9790', 112)}${copy('PartyMap', '$9800', 576)}
${io('$4f', 1)}${copy('PartyAttr', '$9800', 576)}${io('$4f', 0)} ld a,$ed
 call PutCursor
 call PartyDraw
 jp MenuOn

OpenBag: call LcdOff
${set('vMenu', 2)}${set('vCur', 0)}${set('vBase', '$47')} ld hl,BagPals
 ld b,${bagPals.length}
 call MenuPals
${copy('Weave', '$9240', 16)}${copy('Header', '$9280', 320)}${copy('BoxTiles', '$9790', 112)}
${io('$4f', 1)}${copy('BagAttr', '$9800', 576)}${io('$4f', 0)} ld a,[vPocket]
 add a
 add a
 ld e,a
 ld d,0
 ld hl,Pockets
 add hl,de
 ld a,[hl+]
 ld c,a
 ld a,[hl+]
 ld b,a
 ld a,[hl+]
 ld e,a
 ld a,[hl]
 ld d,a
 push de
 ld h,b
 ld l,c
 ld de,$9800
 ld bc,576
 call Copy
 pop hl
 ld de,$9500
 ld bc,240
 call Copy
 ld a,$ed
 call PutCursor
 jp MenuOn

; ---- stats pages and boxes, from the third bank ----
OpenStats: call LcdOff
${set('vMenu', 3)} call ThirdOn
 ld a,[vCur]
 call Face
 ld hl,$9000 ; the stats show it mirrored
 ld bc,784
.flip: ld a,[hl]
 ld e,8
.bit: srl a
 rl d
 dec e
 jr nz,.bit
 ld a,d
 ld [hl+],a
 dec bc
 ld a,b
 or c
 jr nz,.flip
 ld a,[vPage]
 ld b,a
 add a
 add a
 add b
 ld b,a
 ld a,[vCur]
 add b
 ld hl,${third.StatsAttr}
 jr ShowThird

OpenBox: call LcdOff
${set('vMenu', 4)} call ThirdOn
 ld a,[vCur]
 inc a
 cp 5
 call nz,Face
${copy(third.Ring, '$8400', 96)} ld a,[vCur]
 swap a
 ld c,a
 ld hl,${third.RingObjs}
 ld de,$c300
 ld b,20
.ring: ld a,[hl+]
 add c
 ld [de],a
 inc de
 ld a,[hl+]
 ld [de],a
 inc de
 ld a,[hl+]
 ld [de],a
 inc de
 ld a,[hl+]
 ld [de],a
 inc de
 dec b
 jr nz,.ring
 ld a,[vCur]
 add 15
 ld hl,${third.BoxAttr}

ShowThird: ; screen a, with the colours at hl
 push af
${io('$4f', 1)} call Rows
${io('$4f', 0)} pop af
 ld hl,${third.Screens}
 call Entry
 call Rows
${set('$2000', 1)}${copy('BoxTiles', '$9790', 112)} jp MenuOn

ThirdOn:
${set('$2000', 3)} ld hl,${third.PagePals}
 ld b,48
 call MenuPals
${copy(third.PageTiles, '$9310', spare.length * 16)} ret

Entry: ; hl = word number a of the table at hl
 add a
 ld e,a
 ld d,0
 add hl,de
 ld a,[hl+]
 ld h,[hl]
 ld l,a
 ret

Face: ; the picture and colours of creature a
 push af
 ld hl,${third.Faces}
 call Entry
 ld de,$9000
 ld bc,784
 call Copy
${io('$68', '$88')} pop af
 ld b,a
 ld a,7
 sub b
 add a
 add a
 add a
 ld e,a
 ld d,0
 ld hl,ObjPals
 add hl,de
 ld b,8
 jp MenuPals.pal

Rows: ld de,$9800
 ld a,18
.row: push af
 ld bc,20
 call Copy
 ld a,e
 add 12
 ld e,a
 jr nc,.same
 inc d
.same: pop af
 dec a
 jr nz,.row
 ret

InStats: bit 1,a
 jp nz,PartyAgain
 bit 0,a
 jr nz,.right
 bit 4,a
 jr nz,.right
 bit 5,a
 jr nz,.left
 bit 7,a
 jr nz,.next
 bit 6,a
 ret z
 ld a,[vCur]
 and a
 ret z
 dec a
 jr .turn
.next: ld a,[vCur]
 cp ${PARTY.length - 1}
 ret z
 inc a
.turn: ld [vCur],a
 jp OpenStats
.right: ld a,[vPage]
 inc a
 cp 3
 jr nz,.page
 ld a,[vNew]
 bit 0,a
 jp nz,PartyAgain
 xor a
 jr .page
.left: ld a,[vPage]
 dec a
 cp $ff
 jr nz,.page
 ld a,2
.page: ld [vPage],a
 jp OpenStats

InBox: bit 1,a
 jp nz,EndBattle
 bit 0,a
 jr nz,.take
 bit 7,a
 jr nz,.next
 bit 6,a
 ret z
 ld a,[vCur]
 and a
 ret z
 dec a
 jr .turn
.next: ld a,[vCur]
 cp 4
 ret z
 inc a
.turn: ld [vCur],a
 jp OpenBox
.take: ld a,[vCur]
 cp 4
 ret nz
 jp EndBattle

Menu: ld hl,vTime
 inc [hl]
 ld a,[vMenu]
 cp 3
 ld a,[vNew]
 jp z,InStats
 ld a,[vMenu]
 cp 4
 ld a,[vNew]
 jp z,InBox
 bit 1,a
 jp nz,EndBattle
 ld a,[vMenu]
 dec a
 jr nz,.bag
 ld c,${PARTY.length}
 call Pick
 jp z,EndBattle
 ld a,[vNew]
 bit 0,a
 jr z,.draw
${set('vPage', 0)} jp OpenStats
.draw: jp PartyDraw
.bag: ld a,[vNew]
 bit 4,a
 jr nz,.next
 bit 5,a
 jr nz,.back
 ld c,4
 call Pick
 jp z,EndBattle
 ret
.next: ld a,[vPocket]
 inc a
 jr .turn
.back: ld a,[vPocket]
 dec a
.turn: and 3
 ld [vPocket],a
 jp OpenBag

Pick: ; moves the cursor over lines 0 to c; returns z when A is pressed on the last one
 ld a,[vCur]
 ld b,a
 ld a,[vNew]
 bit 0,a
 jr z,.move
 ld a,b
 cp c
 ret
.move: bit 7,a
 jr nz,.down
 bit 6,a
 jr z,.no
 ld a,b
 and a
 jr nz,.up
 ld b,c
 inc b
.up: dec b
 jr .go
.down: ld a,b
 cp c
 jr nz,.inc
 ld b,$ff
.inc: inc b
.go: push bc
 ld a,$7f
 call PutCursor
 pop bc
 ld a,b
 ld [vCur],a
 ld a,$ed
 call PutCursor
.no: ld a,1
 and a
 ret

PutCursor: ld e,a
 ld a,[vCur]
 ld l,a
 ld h,0
${' add hl,hl\n'.repeat(6)} ld a,[vBase]
 ld c,a
 ld b,$98
 add hl,bc
 ld a,e
 ld [hl],a
 ret

PartyDraw: ld hl,$c300
 ld b,0
.one: ld a,b
 swap a
 add 20
 ld d,a
 ld e,8
 ld a,[vCur]
 cp b
 jr nz,.still
 ld e,16
 ld a,[vTime]
 bit 4,a
 jr z,.still
 dec d
 dec d
.still: ld a,[vTime]
 and 8
 srl a
 ld c,a
 ld a,b
 add a
 add a
 add a
 add c
 add 16
 ld c,a
 call .part
 ld a,e
 add 8
 ld e,a
 call .part
 ld a,d
 add 8
 ld d,a
 ld a,e
 sub 8
 ld e,a
 call .part
 ld a,e
 add 8
 ld e,a
 call .part
 inc b
 ld a,b
 cp ${PARTY.length}
 jr nz,.one
 ret
.part: ld a,d
 ld [hl+],a
 ld a,e
 ld [hl+],a
 ld a,c
 ld [hl+],a
 inc c
 ld a,7
 sub b
 ld [hl+],a
 ret

Stat: push af
 xor a
 ldh [$43],a
 pop af
 reti

Battle: ld a,[vOver]
 and a
 jr z,.on
 dec a
 ld [vOver],a
 jp z,EndBattle
 ret
.on: ld a,[vAnim]
 and a
 jr nz,.anim
 ld a,[vNew]
 bit 1,a
 jp nz,EndBattle
 bit 0,a
 ret z
${set('vAnim', 40)}${io('$16', '$80')}${io('$17', '$a2')}${io('$18', '$06')}${io('$19', '$87')} ret
.anim: dec a
 ld [vAnim],a
 cp 16
 jr c,.shake
 ; the drop flies from (48,72) towards (120,24)
 ld b,a
 ld a,40
 sub b
 ld c,a
 ld hl,$c300
 add a
 ld b,a
 ld a,88
 sub b
 ld [hl+],a
 ld a,c
 add a
 add c
 add 56
 ld [hl+],a
${put(9, 3)} ret
.shake: ld b,a
 xor a
 ld [$c300],a
 ld a,b
 and 2
 dec a
 ld [vScx],a
 ld a,b
 and a
 ret nz
 ld [vScx],a
 ld a,[vHp]
 sub 2
 ld [vHp],a
 ld l,a
 ld h,0
 ld de,$9844
 add hl,de
${put(HP, HP)} ld a,[vHp]
 and a
 ret nz
${set('vOver', 50)} ld hl,$980c
 ld c,7
.gone: ld b,7
 ld a,$7f
.cell: ld [hl+],a
 dec b
 jr nz,.cell
 ld de,25
 add hl,de
 dec c
 jr nz,.gone
 ret

Copy: ld a,[hl+]
 ld [de],a
 inc de
 dec bc
 ld a,b
 or c
 jr nz,Copy
 ret

VBlank: push af
${io('$46', '$c3')} ld a,[vScx]
 ldh [$43],a
 ld a,[vScy]
 ldh [$42],a
 ld a,[vWin]
 ldh [$4a],a
${set('vTick', 1)} pop af
 reti

Serial: push af
 ldh a,[$01]
 cp $55
 jr nz,.no
${set('vHeart', 90)}
.no:
${io('$01', 0)}${io('$02', '$80')} pop af
 reti

Pad: ; vKeys = held, vNew = just pressed; high nybble down up left right, low nybble start select b a
${io('$00', '$20')} ldh a,[$00]
 ldh a,[$00]
 cpl
 and 15
 swap a
 ld b,a
${io('$00', '$10')} ldh a,[$00]
 ldh a,[$00]
 cpl
 and 15
 or b
 ld b,a
${io('$00', '$30')} ld a,[vKeys]
 cpl
 and b
 ld [vNew],a
 ld a,b
 ld [vKeys],a
 ret

Walk: ld a,[vNew]
 bit 2,a
 jr z,.noSelect
 ld a,[vWin]
 cp 144
 ld a,112
 jr z,.setWin
 ld a,144
.setWin: ld [vWin],a
.noSelect: ld a,[vNew]
 bit 0,a
 jr z,.noHeart
 ; at a door, A opens the boxes
 ld a,[wFacing]
 cp 4
 jr nz,.heart
 ld a,[wY]
 dec a
 swap a
 ld l,a
 ld a,[wX]
 add l
 ld l,a
 ld h,hi(Solid)
 ld a,[hl]
 cp 2
 jr nz,.heart
${set('vCur', 0)} jp OpenBox
.heart:
${io('$01', '$55')}${io('$02', '$81')}
${io('$16', '$80')}${io('$17', '$a2')}${io('$18', '$06')}${io('$19', '$87')}
.noHeart: ld a,[vHeart]
 and a
 jr z,.heartDone
 dec a
 ld [vHeart],a
.heartDone: ld a,[vStep]
 and a
 jp nz,.move
 ld a,[vNew]
 bit 3,a
 jp nz,OpenParty
 bit 1,a
 jp nz,OpenBag
 ld a,[vKeys]
 and $f0
 ret z
 ld bc,0
 ld d,0
 bit 7,a
 jr nz,.down
 bit 6,a
 jr nz,.up
 bit 5,a
 jr nz,.left
 ld c,1
 ld d,12
 jr .try
.down: ld b,1
 jr .try
.up: ld b,$ff
 ld d,4
 jr .try
.left: ld c,$ff
 ld d,8
.try: ld a,d
 ld [wFacing],a
 ld a,[wY]
 add b
 ld e,a
 swap a
 ld l,a
 ld a,[wX]
 add c
 ld d,a
 add l
 ld l,a
 ld h,hi(Solid)
 ld a,[hl]
 and a
 ret nz
 ld a,d
 ld [wX],a
 ld [$a001],a
 ld a,e
 ld [wY],a
 ld [$a002],a
${set('$a000', '$5a')} ld a,c
 add a
 ld [vDx],a
 ld a,b
 add a
 ld [vDy],a
${set('vStep', 8)} ld h,hi(Tall)
 ld a,[wY]
 swap a
 ld l,a
 ld a,[wX]
 add l
 ld l,a
 ld a,[hl]
 ld [vTall],a
.move: ld a,[vStep]
 dec a
 ld [vStep],a
 ld a,[vDx]
 ld b,a
 ld a,[vScx]
 add b
 ld [vScx],a
 ld a,[vDy]
 ld b,a
 ld a,[vScy]
 add b
 ld [vScy],a
 ld a,[vStep]
 and a
 ret nz
 ld a,[vTall]
 and a
 ret z
 ld a,[vSteps]
 inc a
 ld [vSteps],a
 cp 4
 ret nz
 jp StartBattle

Sprites: ld a,[wFacing]
 srl a
 srl a
 ld e,a
 add a
 add e
 ld e,a
 ld d,0
 ld hl,FaceTab
 add hl,de
 ld a,[hl+]
 ld b,a
 ld a,[hl+]
 ld c,a
 ld a,[hl]
 ld d,a
 ld hl,$c300
${put(76, 72, 'b', 'd', 76, 80, 'c', 'd', 84, 72, 2, 0, 84, 80, 3, 0)}
 ; a neighbour stands at cell (6,3)
 ld a,[vScx]
 ld b,a
 ld a,104
 sub b
 ld b,a
 ld a,[vScy]
 ld c,a
 ld a,60
 sub c
 ld c,a
${put('c', 'b', 0, 1, 'c')} ld a,b
 add 8
 ld [hl+],a
${put(1, 1)} ld a,c
 add 8
 ld [hl+],a
${put('b', 2, 1)} ld a,c
 add 8
 ld [hl+],a
 ld a,b
 add 8
 ld [hl+],a
${put(3, 1)} ld a,[vHeart]
 and a
 jr z,.hide
 ld a,64
.hide: ld [hl+],a
${put(76, 8, 2)} ret

FaceTab: db 0,1,0, 4,5,0, 6,7,0, 7,6,$20
${db('BgPals', bgPals)}${db('ObjPals', objPals)}${db('Tiles', tileData)}
${db('ObjTiles', OBJ_TILES.flatMap(encode))}${db('BgMap', bgMap)}${db('BgAttr', bgAttr)}${db('Win', win)}${db('MapBuf', mapBuf)}
Pockets:
${bags.map((_, i) => ` db lo(BagMap${i}),hi(BagMap${i}),lo(BagPic${i}),hi(BagPic${i})\n`).join('')}End0:
 org $3e00
${db('Tall', tall)}
 org $3f00
${db('Solid', solid)}
 org $4000
${db('Pics', pics)}${db('BoxTiles', boxTiles.flatMap(encode))}${db('HpTiles', [HP_NONE, HP_FULL].flatMap(encode))}${db('BattleMap', screen.tiles)}${db('BattleAttr', screen.pals)}${db('BattlePals', battlePals)}
${db('Font', fontData)}${db('Icons', PARTY.flatMap((p) => p.frames.flatMap(inRows)).flatMap(encode))}${db('BarTiles', BAR_TILES.flatMap(encode))}${db('PartyMap', party.tiles)}${db('PartyAttr', party.pals)}
${db('BagPals', bagPals)}${db('Weave', encode(WEAVE))}${db('Header', HEADER.flatMap(encode))}${db('BagAttr', bags[0].pals)}
${bags.map((b, i) => db(`BagMap${i}`, b.tiles) + db(`BagPic${i}`, inRows(BAGS[i]).flatMap(encode))).join('')}End1:
`, rom, {
    equ: {
      wBlocks: 0xc700, wEnvironment: 0xd083, wMapHeight: 0xd087, wMapWidth: 0xd088,
      wBlocksBank: 0xd0c5, wBlocksAddr: 0xd0c6, wCollBank: 0xd0c8, wCollAddr: 0xd0c9, wPalettes: 0xd0cf,
      wFacing: 0xd205, wMapGroup: 0xda00, wMapNumber: 0xda01, wY: 0xda02, wX: 0xda03,
      vTick: 0xc100, vScx: 0xc101, vScy: 0xc102, vWin: 0xc103, vKeys: 0xc104, vNew: 0xc105,
      wBattleMode: 0xd116, vHp: 0xc10a, vAnim: 0xc10b, vOver: 0xc10c, vTall: 0xc10d, vSteps: 0xc10e,
      wPartyCount: 0xda22, vMenu: 0xc10f, vCur: 0xc110, vPocket: 0xc111, vBase: 0xc112, vTime: 0xc113, vPage: 0xc114,
      vStep: 0xc106, vDx: 0xc107, vDy: 0xc108, vHeart: 0xc109,
    },
  });
  if (labels.End0 > 0x3e00 || labels.End1 > 0x8000) throw new Error('Meadow no longer fits its banks');
  return finishHeader(rom, { title: 'MEADOW' });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = new URL('../public/demo/', import.meta.url);
  mkdirSync(out, { recursive: true });
  writeFileSync(new URL('meadow.gbc', out), buildDemo());
  console.log('Wrote public/demo/meadow.gbc');
}
