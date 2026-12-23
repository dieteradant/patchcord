// Room membership, friends' positions, and the handshake for plugging in the cable.
import { LinkCable } from './link.js';
const num = (v, lo, hi) => (Number.isFinite(v) && v >= lo && v <= hi ? v : null);

/** Where rooms are hosted, or '' when this page has no relay (GitHub Pages only serves files). */
export function relayUrl(page, configured = '') {
  if (configured) return configured;
  if (page.hostname.endsWith('.github.io')) return '';
  return `${page.protocol === 'https:' ? 'wss' : 'ws'}://${page.host}/room`;
}

export class Room extends EventTarget {
  constructor(url) { super(); this.url = url; this.peers = new Map(); this.ws = null; this.code = ''; this.id = ''; this.cable = null; this.partner = ''; this.asked = ''; this.lastPos = ''; this.lastSent = 0; }
  changed(note) { this.dispatchEvent(new CustomEvent('change', { detail: note })); }

  join(code, name, cart) {
    this.leave();
    return new Promise((ok, fail) => {
      const ws = this.ws = new WebSocket(this.url);
      ws.onopen = () => ws.send(JSON.stringify({ type: 'join', room: code, name, cart }));
      ws.onerror = () => fail(new Error('Could not reach the room server.'));
      ws.onclose = () => { if (this.ws !== ws) return; const had = this.code; this.reset(); this.changed(had ? 'The connection to the room was lost.' : ''); };
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data);
        if (m.type === 'error') { this.ws = null; ws.close(); fail(new Error(m.text)); return; }
        if (m.type === 'welcome') { this.id = m.id; this.code = m.room; for (const p of m.peers) this.addPeer(p); this.changed(); ok(); return; }
        this.handle(m);
      };
    });
  }
  leave() { this.unplug(); const ws = this.ws; this.ws = null; ws?.close(); this.reset(); this.changed(); }
  reset() { this.dropCable(); this.ws = null; this.code = ''; this.id = ''; this.asked = ''; this.peers.clear(); }
  addPeer({ id, name, cart }) { this.peers.set(id, { id, name, cart, seen: false, x: 0, z: 0, tx: 0, tz: 0, facing: 0, map: '', world: '', walk: 0 }); this.lastPos = ''; }

  handle(m) {
    const p = this.peers.get(m.id);
    if (m.type === 'joined') { this.addPeer(m); this.changed(`${m.name} joined.`); }
    else if (!p) return;
    else if (m.type === 'left') {
      this.peers.delete(m.id);
      if (this.asked === m.id) this.asked = '';
      if (this.partner === m.id) this.dropCable();
      this.changed(`${p.name} left.`);
    } else if (m.type === 'pos') {
      const q = m.p ?? {}, x = num(q.x, -20, 600), z = num(q.z, -20, 600);
      if (x === null || z === null) return;
      const jump = !p.seen || p.map !== q.m || Math.abs(x - p.x) + Math.abs(z - p.z) > 4;
      Object.assign(p, { seen: true, tx: x, tz: z, facing: (q.f | 0) & 3, map: String(q.m), world: String(q.w) });
      if (jump) { p.x = x; p.z = z; }
    } else if (m.type === 'from') this.control(p, m.data ?? {});
  }

  control(p, d) {
    if (d.c === 'bits') { if (this.partner === p.id && d.m) this.cable?.receive(d.m); }
    else if (d.c === 'ask') { if (this.cable) this.to(p.id, { c: 'no' }); else if (this.asked === p.id) { this.to(p.id, { c: 'yes' }); this.plug(p.id); } else this.dispatchEvent(new CustomEvent('ask', { detail: p })); }
    else if (d.c === 'yes') { if (this.asked === p.id) this.plug(p.id); }
    else if (d.c === 'no') { if (this.asked === p.id) { this.asked = ''; this.changed(`${p.name} can’t connect right now.`); } }
    else if (d.c === 'unplug') { if (this.partner === p.id) { this.dropCable(); this.changed(`${p.name} unplugged the cable.`); } }
  }
  to(id, data) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify({ type: 'to', to: id, data })); }
  ask(id) { this.asked = id; this.to(id, { c: 'ask' }); this.changed(); }
  answer(id, yes) { this.to(id, { c: yes ? 'yes' : 'no' }); if (yes) this.plug(id); }
  plug(id) {
    this.asked = ''; this.partner = id;
    this.cable = new LinkCable(this.gb, (m) => this.to(id, { c: 'bits', m }));
    this.changed(`Cable connected to ${this.peers.get(id)?.name}.`);
  }
  unplug() { if (this.partner) { this.to(this.partner, { c: 'unplug' }); this.dropCable(); this.changed(); } }
  dropCable() { this.cable?.unplug(); this.cable = null; this.partner = ''; }

  sendPosition(pos, world, now) {
    if (!this.peers.size || now - this.lastSent < 66) return;
    const p = { m: pos.map, x: Math.round(pos.x * 16) / 16, z: Math.round(pos.z * 16) / 16, f: pos.f, w: world }, text = JSON.stringify(p);
    if (text === this.lastPos) return;
    this.lastPos = text; this.lastSent = now;
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify({ type: 'pos', p }));
  }
  friendsOn(map, world, dt) {
    const out = [];
    for (const p of this.peers.values()) {
      if (!p.seen) continue;
      const k = 1 - Math.exp(-dt * 14), dx = (p.tx - p.x) * k, dz = (p.tz - p.z) * k;
      p.x += dx; p.z += dz;
      p.walk = Math.abs(p.tx - p.x) + Math.abs(p.tz - p.z) > 0.03 ? p.walk + (Math.abs(dx) + Math.abs(dz)) * 16 : 0;
      if (p.map === map && p.world === world) out.push(p);
    }
    return out;
  }
}
