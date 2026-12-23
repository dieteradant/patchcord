// Builds "Meadow", an original homebrew cartridge. It gives visitors something to play without a ROM,
// and gives the tests a known world. All art, map and code here are made for this project.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { assemble, finishHeader } from './asm.js';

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
const OBJ_TILES = [FIG_TL, flip(FIG_TL), FIG_BL, flip(FIG_BL), BACK_TL, flip(BACK_TL), SIDE_L, SIDE_R, HEART];

// 5x5 letters, two hex digits per row
const FONT = {
  A: '0e111f1111', C: '0f1010100f', D: '1e1111111e', E: '1f101e101f', H: '11111f1111', M: '111b151111',
  N: '1119151311', O: '0e1111110e', R: '1e111e1211', S: '0f100e011e', T: '1f04040404', W: '1111151b11', ':': '0004000400',
};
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
  const solid = [...MAP.join('')].map((c) => ([0x00, 0x18].includes(CELLS[c][4]) ? 0 : 1));

  const chars = [' ', ...Object.keys(FONT)];
  const fontData = chars.flatMap((c) => encode(glyph(c)));
  const win = ['', ' MEADOW TEST CART', ' A: SEND A HEART', ''].flatMap((s) => [...s.padEnd(20)].map((c) => 0x80 + chars.indexOf(c)));

  const bgPals = [
    'f8f8f8', 'b0b0b0', '686868', '181818', 'f8f0e0', 'd8b898', 'a05848', '402028',
    'a8e070', '68c050', '308848', '184830', 'c8e8f8', '68a8f0', '4078d0', '203870',
    'f0dca0', 'd8b878', 'a88048', '584020', 'e8d0a8', 'b89068', '886040', '382818',
    'f8b0a0', 'e07058', 'a83c40', '481828', 'f8f8f8', 'b0b0c0', '585870', '101020',
  ].flatMap(rgb);
  const objPals = [
    'ffffff', 'f8c8a0', '3878d8', '181830', 'ffffff', 'f8c8a0', 'd86830', '301818',
    'ffffff', 'f8a0b0', 'f04868', '781830',
  ].flatMap(rgb);

  rom.set(palMap, 0x8000); rom.set(metatiles, 0x9000); rom.set(collisions, 0xa000);

  const copy = (src, dst, n) => ` ld hl,${src}\n ld de,${dst}\n ld bc,${n}\n call Copy\n`;
  const set = (addr, v) => ` ld a,${v}\n ld [${addr}],a\n`;
  const io = (reg, v) => ` ld a,${v}\n ldh [${reg}],a\n`;
  const put = (...vals) => vals.map((v) => ` ld a,${v}\n ld [hl+],a\n`).join('');

  assemble(`
 org $40
 jp VBlank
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
${io('$68', '$80')} ld hl,BgPals
 ld b,64
.bg: ld a,[hl+]
 ldh [$69],a
 dec b
 jr nz,.bg
${io('$6a', '$80')} ld hl,ObjPals
 ld b,24
.obj: ld a,[hl+]
 ldh [$6b],a
 dec b
 jr nz,.obj
${copy('Tiles', '$9000', tileData.length)}${copy('Font', '$8800', fontData.length)}
${copy('ObjTiles', '$8000', OBJ_TILES.length * 16)}${copy('BgMap', '$9800', 1024)}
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
${io('$4f', 1)}${copy('BgAttr', '$9800', 1024)} ld hl,$9c00
 ld b,128
 ld a,7
.wattr: ld [hl+],a
 dec b
 jr nz,.wattr
${io('$4f', 0)}${copy('MapBuf', 'wBlocks', 196)}
${set('wMapHeight', 8)}${set('wMapWidth', 8)}${set('wEnvironment', 1)}${set('wMapGroup', 1)}${set('wMapNumber', 4)}
${set('wBlocksBank', 2)}${set('wCollBank', 2)}${set('wBlocksAddr+1', '$50')}${set('wCollAddr+1', '$60')}${set('wPalettes+1', '$40')}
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
.placed: ld a,[wX]
 sub 4
 swap a
 ld [vScx],a
 ld a,[wY]
 sub 4
 swap a
 ld [vScy],a
${set('vWin', 144)}${io('$4a', 144)}${io('$4b', 7)}${io('$40', '$e3')}${io('$01', 0)}${io('$02', '$80')}
${io('$24', '$77')}${io('$25', '$22')}${io('$ff', 9)}${io('$0f', 0)} ei
Main: ld a,[vTick]
 and a
 jr z,.idle
 xor a
 ld [vTick],a
 call Pad
 call Walk
 call Sprites
 jr Main
.idle: halt
 nop
 jr Main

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
${set('vStep', 8)}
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
 ret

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
${db('BgPals', bgPals)}${db('ObjPals', objPals)}${db('Tiles', tileData)}${db('Font', fontData)}
${db('ObjTiles', OBJ_TILES.flatMap(encode))}${db('BgMap', bgMap)}${db('BgAttr', bgAttr)}${db('Win', win)}${db('MapBuf', mapBuf)}
 org $3f00
${db('Solid', solid)}
`, rom, {
    equ: {
      wBlocks: 0xc700, wEnvironment: 0xd083, wMapHeight: 0xd087, wMapWidth: 0xd088,
      wBlocksBank: 0xd0c5, wBlocksAddr: 0xd0c6, wCollBank: 0xd0c8, wCollAddr: 0xd0c9, wPalettes: 0xd0cf,
      wFacing: 0xd205, wMapGroup: 0xda00, wMapNumber: 0xda01, wY: 0xda02, wX: 0xda03,
      vTick: 0xc100, vScx: 0xc101, vScy: 0xc102, vWin: 0xc103, vKeys: 0xc104, vNew: 0xc105,
      vStep: 0xc106, vDx: 0xc107, vDy: 0xc108, vHeart: 0xc109,
    },
  });
  return finishHeader(rom, { title: 'MEADOW' });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = new URL('../public/demo/', import.meta.url);
  mkdirSync(out, { recursive: true });
  writeFileSync(new URL('meadow.gbc', out), buildDemo());
  console.log('Wrote public/demo/meadow.gbc');
}
