import { GameBoy, CLOCK_RATE, FRAME_CLOCKS } from './gb.js';
import { crc32, parseHeader } from './cart.js';
import { Scene } from './scene.js';
import { Renderer3D, BATTLE_HOME, MENU_HOME } from './render3d.js';
import { FlatScreen } from './screen.js';
import { Speaker } from './audio.js';
import { Room, relayUrl } from './net.js';
import { loadPack, exportPack } from './pack.js';
import * as store from './storage.js';

const $ = (id) => document.getElementById(id);
const canvas = $('world'), flat = new FlatScreen($('flat'), [$('hud-foe'), $('hud-mine')]), speaker = new Speaker(), room = new Room(relayUrl(location, document.querySelector('[name=patchcord-relay]').content));
const COATS = [[0.95, 0.45, 0.24], [0.2, 0.62, 0.6], [0.55, 0.4, 0.85], [0.9, 0.7, 0.2], [0.3, 0.5, 0.9], [0.85, 0.35, 0.55], [0.45, 0.68, 0.3], [0.5, 0.5, 0.58]];
const coatOf = (id) => COATS[[...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % COATS.length];
const css = (c) => `rgb(${c.map((v) => Math.round(v * 255)).join(' ')})`;

let gb = null, world = null, battle = null, menu = null, scene = null, session = null, renderer = null, view = 'new', fast = false, shown = null, saveTimer = 0, loading = 0;
try { renderer = new Renderer3D(canvas); } catch (e) { console.error(e); view = 'flat'; }

const prefs = (() => { try { return JSON.parse(localStorage.getItem('patchcord') ?? '{}'); } catch { return {}; } })();
const remember = (k, v) => { prefs[k] = v; try { localStorage.setItem('patchcord', JSON.stringify(prefs)); } catch { /* private mode */ } };

let noteTimer;
function note(text) { if (!text) return; $('note').textContent = text; $('note').classList.add('on'); clearTimeout(noteTimer); noteTimer = setTimeout(() => $('note').classList.remove('on'), 3500); }

// ---- cartridges and saves ----

const NAMES = { POKEMON_GLD: 'Gold', POKEMON_SLV: 'Silver', MEADOW: 'Meadow (test cartridge)' };
/** Gold and Silver share their maps, so their players can see each other. */
const worldOf = (title) => (title === 'POKEMON_GLD' || title === 'POKEMON_SLV' ? 'gs' : title);

async function insert(rom, { demo = false } = {}) {
  const turn = ++loading, header = parseHeader(rom), key = crc32(rom);
  const save = await store.get('saves', key).catch(() => null);
  if (turn !== loading) return;
  await saveNow();
  room.unplug();
  boot(rom, save ?? null, { key, title: header.title, name: NAMES[header.title] ?? (header.title || 'Untitled cartridge'), demo, world: worldOf(header.title), battery: header.battery });
}

function boot(rom, save, next) {
  gb = new GameBoy(rom, { save, sampleRate: speaker.rate });
  session = next; room.gb = gb;
  scene = new Scene(gb); ({ world, battle, menu } = scene);
  gb.onFrame = () => scene.update();
  owed = 0;
  if (session.demo) for (let i = 0; i < 20; i++) gb.runFrame(); // skip its blank start-up frames
  $('cart-name').textContent = session.name;
  $('save-state').textContent = session.battery ? 'Saves are kept in this browser. Download a copy to be safe.' : 'This cartridge has no save memory.';
}

async function saveNow() {
  clearTimeout(saveTimer); saveTimer = 0;
  if (!gb || !session?.battery || !gb.cart.dirty) return;
  gb.cart.dirty = false;
  try { await store.put('saves', session.key, gb.cart.exportSave()); }
  catch { $('save-state').textContent = 'This browser could not store your save. Download it before you leave.'; note('Your save could not be stored. Download it from the menu.'); }
}

async function openRom(file) {
  $('error').textContent = '';
  try {
    if (file.size > 8 * 1024 * 1024) throw new Error('This file is too large to be a Game Boy ROM.');
    const rom = new Uint8Array(await file.arrayBuffer());
    await insert(rom);
    store.put('roms', 'last', { rom, name: session.name }).catch(() => {});
    enter();
  } catch (e) { $('error').textContent = e.message; }
}

function enter() {
  document.body.classList.remove('landing');
  speaker.start(); gb.apu.setRate(speaker.rate);
  resetCamera();
  if (new URLSearchParams(location.hash.slice(1)).get('room')) openPanel(true);
  canvas.focus?.();
}

async function toLanding() {
  room.leave(); openPanel(false); await saveNow();
  document.body.classList.add('landing');
  await insert(await demoRom(), { demo: true });
  await offerResume();
}
let demoBytes;
const demoRom = async () => (demoBytes ??= new Uint8Array(await (await fetch('demo/meadow.gbc')).arrayBuffer()));
async function offerResume() {
  const last = await store.get('roms', 'last').catch(() => null);
  $('resume').hidden = !last;
  if (last) { $('resume').textContent = `Continue ${last.name}`; $('resume').onclick = async () => { try { await insert(last.rom); enter(); } catch (e) { $('error').textContent = e.message; } }; }
}

const download = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
const fileName = () => session.name.replace(/[^\w-]+/g, '-').toLowerCase();

$('rom').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) openRom(f); };
for (const type of ['dragover', 'dragleave', 'drop']) addEventListener(type, (e) => {
  e.preventDefault(); $('drop').classList.toggle('over', type === 'dragover');
  if (type === 'drop' && e.dataTransfer.files[0] && document.body.classList.contains('landing')) openRom(e.dataTransfer.files[0]);
});
$('play-demo').onclick = enter;
$('eject').onclick = toLanding;
$('export-save').onclick = () => download(new Blob([gb.cart.exportSave()]), `${fileName()}.sav`);
$('import-save').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  const bytes = new Uint8Array(await f.arrayBuffer()), size = gb.cart.ram.length;
  if (!size || bytes.length < size || bytes.length > size + 64) { note('That save does not fit this cartridge.'); return; }
  if (!confirm('Replace the current save and restart the game?')) return;
  room.unplug();
  boot(gb.cart.rom, bytes, session); gb.cart.dirty = true; await saveNow(); note('Save loaded.');
};

// ---- main loop ----

let owed = 0, last = performance.now();
function advance(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (!gb) return dt;
  owed = Math.min(owed + dt * CLOCK_RATE * (fast && !room.cable ? 4 : 1), FRAME_CLOCKS * (fast ? 16 : 5));
  const from = gb.clock;
  if (room.cable) room.cable.advance(from + owed); else gb.runUntil(from + owed);
  owed = gb.stalled || room.cable?.following ? 0 : owed - (gb.clock - from);
  if (fast || document.body.classList.contains('landing')) gb.apu.outLen = 0; else speaker.play(gb.apu);
  if (gb.cart.dirty && !saveTimer) saveTimer = setTimeout(saveNow, 1000);
  if (world.visible) room.sendPosition(world.position, session.world, now);
  return dt;
}

// Lower the 3D resolution when drawing holds the frame rate back. If that does not help, the limit is
// something else (a 30 Hz display, a busy machine), so go back to full detail and leave it alone.
const auto = { detail: 1, last: 0, sum: 0, n: 0, before: 0, done: false };
function quality(now) {
  const gap = now - auto.last; auto.last = now;
  if (auto.done || gap > 250) return auto.detail;
  auto.sum += gap;
  if (++auto.n < 90) return auto.detail;
  const avg = auto.sum / auto.n; auto.sum = auto.n = 0;
  if (auto.before && avg > auto.before * 0.9) { auto.detail = Math.min(1, auto.detail / 0.75); auto.done = true; }
  else if (avg > 22 && auto.detail > 0.5) { auto.before = avg; auto.detail *= 0.75; }
  else auto.before = 0;
  return auto.detail;
}

/** The part of the view the menu panel leaves free, as [left, top, right, bottom] from 0 to 1. */
function freeRoom() {
  const all = canvas.getBoundingClientRect(), panel = $('flat').getBoundingClientRect(), name = $('hud-foe');
  const left = (panel.left - all.left) / all.width, top = (panel.top - all.top) / all.height, low = name.hidden ? 0 : name.getBoundingClientRect().height / all.height + 0.02;
  const pad = document.querySelector('.cross').getBoundingClientRect(), floor = pad.height ? (pad.top - all.top) / all.height : 0.97; // above the touch buttons
  return left > top ? [0, 0.06, left, floor - low] : [0, 0.05, 1, top - 0.01 - low];
}

/** Keeps the name just below the bag or the creature. */
function placeName() {
  const name = $('hud-foe'), at = renderer.project(0, 0, 1);
  if (!name.hidden && at) name.style.setProperty('--foot', `${at[1] * canvas.clientHeight}px`);
}

const labels = new Map();
function drawLabels(friends) {
  const seen = new Set();
  for (const f of friends) {
    const at = renderer.project(f.x, 1.35, f.z);
    if (!at) continue;
    seen.add(f.id);
    let el = labels.get(f.id);
    if (!el) { el = document.createElement('span'); el.textContent = f.name; $('labels').append(el); labels.set(f.id, el); }
    el.style.transform = `translate(${at[0] * canvas.clientWidth}px, ${at[1] * canvas.clientHeight}px) translate(-50%, -100%)`;
  }
  for (const [id, el] of labels) if (!seen.has(id)) { el.remove(); labels.delete(id); }
}

function frame(now) {
  requestAnimationFrame(frame);
  pollGamepad();
  const dt = advance(now);
  if (!gb) return;
  const deep = view !== 'flat' && renderer ? scene.view : '', over = { menu, battle }[deep] ?? null;
  document.body.classList.toggle('flat', !deep); document.body.classList.toggle('beside', deep === 'menu');
  $('flat').classList.toggle('crisp', view !== 'new');
  // While a menu gives way to another screen its last picture stays up.
  if ((shown !== gb.frame || deep !== frame.deep) && (deep !== 'menu' || menu.fresh)) { over?.read(); flat.draw(gb, { textOnly: !!deep, smooth: view === 'new', over }); shown = gb.frame; frame.deep = deep; }
  const friends = room.friendsOn(world.map, session.world, dt).map((p) => ({ ...p, coat: coatOf(p.id) }));
  if (!deep) { drawLabels([]); return; }
  const scale = Math.min(devicePixelRatio, 2) * quality(now), w = Math.round(canvas.clientWidth * scale), h = Math.round(canvas.clientHeight * scale);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (deep === 'battle') { renderer.renderBattle(gb, battle, { time: now / 1000, still }); drawLabels([]); return; }
  if (deep === 'menu') { renderer.renderMenu(menu, { time: now / 1000, still, room: freeRoom() }); drawLabels([]); placeName(); return; }
  if (document.body.classList.contains('landing') && !still) { renderer.cam.yaw = Math.sin(now / 9000) * 0.5; renderer.cam.tilt = 0.7; renderer.cam.dist = 13; }
  renderer.render(gb, world, { friends, figures: $('figures').checked, coat: coatOf(room.id || 'me'), time: now / 1000 });
  drawLabels(friends);
}

// A hidden tab gets no animation frames. A worker timer keeps a linked partner from waiting on us.
const ticker = new Worker(URL.createObjectURL(new Blob(['setInterval(()=>postMessage(0),16)'], { type: 'text/javascript' })));
ticker.onmessage = () => { if (document.hidden && room.cable) advance(performance.now()); };
document.addEventListener('visibilitychange', () => { if (document.hidden) { releaseAll(); saveNow(); } });
addEventListener('pagehide', saveNow);

// ---- input ----

const KEYS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', KeyX: 'a', KeyZ: 'b', Enter: 'start', ShiftLeft: 'select', ShiftRight: 'select', Backspace: 'select' };
const held = new Map(); // button name -> set of sources holding it
function press(name, source, down) {
  const s = held.get(name) ?? held.set(name, new Set()).get(name), was = s.size > 0;
  if (down) s.add(source); else s.delete(source);
  if (gb && was !== s.size > 0) gb.setButton(name, s.size > 0);
}
function releaseAll() { for (const [name, s] of held) if (s.size) { s.clear(); gb?.setButton(name, false); } fast = false; }
const playing = (e) => !document.body.classList.contains('landing') && !e.target.closest?.('input:not([type=radio]):not([type=checkbox]), #panel button, #panel .button, #ask');
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !document.body.classList.contains('landing')) { openPanel($('panel').hidden); return; }
  if (!playing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.code === 'Space') { fast = true; e.preventDefault(); return; }
  if (KEYS[e.code]) { press(KEYS[e.code], e.code, true); e.preventDefault(); }
});
addEventListener('keyup', (e) => { if (e.code === 'Space') fast = false; if (KEYS[e.code]) press(KEYS[e.code], e.code, false); });
addEventListener('blur', releaseAll);

for (const b of $('pad').querySelectorAll('button')) {
  b.onpointerdown = (e) => { e.preventDefault(); b.setPointerCapture(e.pointerId); speaker.start(); press(b.dataset.key, 'touch', true); };
  b.onpointerup = b.onpointercancel = () => press(b.dataset.key, 'touch', false);
}
const PAD = { 0: 'a', 1: 'b', 2: 'b', 8: 'select', 9: 'start', 12: 'up', 13: 'down', 14: 'left', 15: 'right' };
function pollGamepad() {
  const g = [...(navigator.getGamepads?.() ?? [])].find(Boolean);
  if (!g || document.body.classList.contains('landing')) return;
  for (const [i, name] of Object.entries(PAD)) press(name, `pad${i}`, !!g.buttons[i]?.pressed);
  press('left', 'stick', g.axes[0] < -0.5); press('right', 'stick', g.axes[0] > 0.5); press('up', 'stick', g.axes[1] < -0.5); press('down', 'stick', g.axes[1] > 0.5);
}

const HOME = { yaw: 0, tilt: 0.86, dist: 11.5 };
function resetCamera() { if (renderer) { Object.assign(renderer.cam, HOME); Object.assign(renderer.battleCam, BATTLE_HOME); Object.assign(renderer.menuCam, MENU_HOME); } }
/** The camera in use, with its limits: to the side, lowest, highest, nearest, farthest. */
const camera = () => (scene?.view === 'menu' ? [renderer.menuCam, 0.9, 0.12, 0.9, 0.7, 1.5] : scene?.view === 'battle' ? [renderer.battleCam, 0.75, 0.12, 0.8, 7.5, 14] : [renderer.cam, 1.1, 0.42, 1.45, 6, 24]);
canvas.onpointerdown = (e) => { canvas.setPointerCapture(e.pointerId); speaker.start(); };
canvas.onpointermove = (e) => {
  if (!renderer || !canvas.hasPointerCapture(e.pointerId)) return;
  const [c, side, low, high] = camera();
  c.yaw = Math.max(-side, Math.min(side, c.yaw - e.movementX * 0.005)); c.tilt = Math.max(low, Math.min(high, c.tilt + e.movementY * 0.004));
};
canvas.addEventListener('wheel', (e) => { e.preventDefault(); if (!renderer) return; const [c, , , , near, far] = camera(); c.dist = Math.max(near, Math.min(far, c.dist * Math.exp(e.deltaY * 0.001))); }, { passive: false });
canvas.ondblclick = resetCamera;

// ---- panel ----

function openPanel(open) { $('panel').hidden = !open; document.body.classList.toggle('panel', open); $('menu').textContent = open ? 'Close' : 'Menu'; $('menu').setAttribute('aria-expanded', open); if (!open) document.activeElement?.blur?.(); }
$('menu').onclick = () => openPanel($('panel').hidden);
for (const r of document.querySelectorAll('[name=view]')) r.onchange = () => { setView(r.value); r.blur(); };
function setView(v) {
  view = renderer ? v : 'flat'; shown = null; renderer?.setOptions({ smooth: view === 'new' }); remember('view', view);
  document.querySelector(`[name=view][value=${view}]`).checked = true;
}
$('figures').onchange = () => { remember('figures', $('figures').checked); $('figures').blur(); };
$('volume').oninput = () => { speaker.setVolume(+$('volume').value); remember('volume', speaker.volume); };
$('pack').onchange = async (e) => {
  const files = [...e.target.files]; e.target.value = '';
  if (!files.length || !renderer) return;
  try { const pack = await loadPack(files); renderer.setOptions({ pack }); $('pack-state').textContent = `Pack loaded: ${pack.count} tiles.`; } catch (err) { $('pack-state').textContent = err.message; }
};
$('export-pack').onclick = async () => {
  if (battle.mode || menu.active) { $('pack-state').textContent = `${menu.active ? 'Close the menu' : 'Finish the battle'} first. Tiles are exported from the map.`; return; }
  const p = await exportPack(gb, world);
  if (!p.count) { $('pack-state').textContent = 'There are no map tiles to export on this screen.'; return; }
  download(p.png, `${fileName()}-tiles.png`); download(new Blob([p.json], { type: 'application/json' }), `${fileName()}-tiles.json`);
  $('pack-state').textContent = `Exported ${p.count} tiles. Repaint the PNG at any whole-number scale, then load both files.`;
};

// ---- rooms ----

$('join').onsubmit = async (e) => {
  e.preventDefault();
  const name = $('name').value.trim(); remember('name', name);
  try { await room.join($('room').value.trim().toUpperCase(), name, session.name); } catch (err) { note(err.message); }
};
$('create').onclick = () => {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  $('room').value = [...crypto.getRandomValues(new Uint8Array(6))].map((n) => letters[n % 32]).join('');
  $('join').requestSubmit();
};
$('leave').onclick = () => { room.leave(); history.replaceState(null, '', location.pathname); };
$('copy').onclick = async () => { const link = `${location.origin}${location.pathname}#room=${room.code}`; try { await navigator.clipboard.writeText(link); note('Invite link copied.'); } catch { prompt('Copy this link:', link); } };
room.addEventListener('change', (e) => {
  note(e.detail);
  $('join').hidden = !room.url || !!room.code; $('in-room').hidden = !room.code; $('code').textContent = room.code;
  if (asking && !room.peers.has(asking)) { asking = ''; $('ask').hidden = true; }
  $('peers').replaceChildren(...[...room.peers.values()].map((p) => {
    const li = document.createElement('li'), who = document.createElement('span'), dot = document.createElement('i'), b = document.createElement('button');
    dot.style.background = css(coatOf(p.id)); who.append(dot, `${p.name}${p.cart ? `, ${p.cart}` : ''}`);
    if (room.partner === p.id) { b.textContent = 'Unplug'; b.onclick = () => room.unplug(); }
    else { b.textContent = room.asked === p.id ? 'Asking…' : 'Plug in cable'; b.disabled = !!room.asked || !!room.cable; b.onclick = () => room.ask(p.id); }
    li.append(who, b); return li;
  }));
  $('cable-hint').textContent = room.cable ? 'The cable is connected. In the game, both players now talk to the link attendants upstairs in a Center to trade or battle.'
    : room.peers.size ? 'Friends on the same map appear in your world. Plug in the cable to trade or battle.' : 'Waiting for someone to join.';
});
let asking = '';
room.addEventListener('ask', (e) => { asking = e.detail.id; $('ask-text').textContent = `${e.detail.name} wants to plug in the cable.`; $('ask').hidden = false; });
$('ask-yes').onclick = () => { $('ask').hidden = true; room.answer(asking, true); asking = ''; };
$('ask-no').onclick = () => { $('ask').hidden = true; room.answer(asking, false); asking = ''; };

// ---- start ----

if (prefs.view) setView(prefs.view); else if (!renderer) setView('flat');
$('figures').checked = !!prefs.figures; $('name').value = prefs.name ?? '';
if (prefs.volume !== undefined) { $('volume').value = prefs.volume; speaker.setVolume(prefs.volume); }
$('room').value = (new URLSearchParams(location.hash.slice(1)).get('room') ?? '').replace(/[^a-z0-9]/gi, '').slice(0, 8);
$('join').hidden = !room.url; $('no-relay').hidden = !!room.url;
if (!renderer) note('3D needs WebGL 2, which this browser does not offer. Games play in 2D.');
try { await insert(await demoRom(), { demo: true }); } catch (e) { $('error').textContent = `The test cartridge did not load. ${e.message}`; }
await offerResume();
requestAnimationFrame((t) => { last = t; frame(t); });
