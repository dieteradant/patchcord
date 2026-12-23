// Texture packs: an atlas PNG with 16 tiles per row plus a JSON list naming each tile by a hash of its pixels.
// People export the tiles they have seen, repaint the PNG at any whole-number scale, and load the pair back.
import { crc32 } from './cart.js';
const SIZE = 64, PER_ROW = 16;

const surface = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

export async function loadPack(files) {
  const json = files.find((f) => /\.json$/i.test(f.name)), png = files.find((f) => /\.(png|webp)$/i.test(f.name));
  if (!json || !png) throw new Error('Choose both files of the pack: the .json and the .png.');
  let list;
  try { list = JSON.parse(await json.text()).tiles; } catch { throw new Error('The pack’s .json file could not be read.'); }
  if (!Array.isArray(list) || !list.length || list.length > 2048 || !list.every((h) => typeof h === 'string')) throw new Error('The pack’s .json file has no usable tile list.');
  const image = await createImageBitmap(png), scale = image.width / (PER_ROW * 8);
  if (scale < 1 || !Number.isInteger(scale)) throw new Error('The atlas width must be a whole multiple of 128 pixels.');
  if (image.height < Math.ceil(list.length / PER_ROW) * 8 * scale) throw new Error('The atlas image is shorter than its tile list.');
  const c = surface(SIZE, SIZE), g = c.getContext('2d', { willReadFrequently: true }), step = 8 * scale;
  g.imageSmoothingEnabled = scale > 8;
  const images = list.map((_, i) => {
    g.clearRect(0, 0, SIZE, SIZE);
    g.drawImage(image, (i % PER_ROW) * step, Math.floor(i / PER_ROW) * step, step, step, 0, 0, SIZE, SIZE);
    return g.getImageData(0, 0, SIZE, SIZE);
  });
  const layers = new Map(list.map((h, i) => [h, i]));
  return { images, count: list.length, layerFor: (bytes) => layers.get(crc32(bytes)) };
}

/** Collects the tiles used on the current map and by the sprites on screen, coloured with live palettes. */
export async function exportPack(gb, world) {
  const found = new Map();
  const add = (bytes, pal, obj) => { const h = crc32(bytes); if (!found.has(h)) found.set(h, { bytes: bytes.slice(), pal, obj }); };
  if (world.grid) world.grid.tiles.forEach((id, i) => { const t = (id < 128 ? 256 + id : id) * 16; add(gb.vram.subarray(t, t + 16), gb.bgPal.slice(world.grid.pals[i] * 8, world.grid.pals[i] * 8 + 8), false); });
  for (const g of world.sprites()) for (const s of g.parts) { const t = s.id * 16 + (s.attr & 8 ? 0x2000 : 0), p = (s.attr & 7) * 8; add(gb.vram.subarray(t, t + 16), gb.objPal.slice(p, p + 8), true); }
  const tiles = [...found], c = surface(PER_ROW * 8, Math.ceil(tiles.length / PER_ROW) * 8), g = c.getContext('2d');
  tiles.forEach(([, t], i) => {
    const img = g.createImageData(8, 8);
    for (let p = 0; p < 64; p++) {
      const y = p >> 3, b = 7 - (p & 7), k = ((t.bytes[y * 2] >> b) & 1) | (((t.bytes[y * 2 + 1] >> b) & 1) << 1), v = t.pal[k * 2] | (t.pal[k * 2 + 1] << 8);
      img.data.set([(v & 31) * 255 / 31, ((v >> 5) & 31) * 255 / 31, ((v >> 10) & 31) * 255 / 31, t.obj && !k ? 0 : 255], p * 4);
    }
    g.putImageData(img, (i % PER_ROW) * 8, Math.floor(i / PER_ROW) * 8);
  });
  return { json: JSON.stringify({ tiles: tiles.map(([h]) => h) }, null, 1), png: await new Promise((ok) => c.toBlob(ok, 'image/png')), count: tiles.length };
}
