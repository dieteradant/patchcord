// Static files plus a small room relay. No dependencies. The relay only passes player positions and
// link cable bytes; ROMs and saves never leave the player's browser.
import http from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('./public/', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.gbc': 'application/octet-stream', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png',
};
const HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-cache',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' blob: data:; worker-src 'self' blob:; connect-src 'self' ws: wss:; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'",
};
const MAX_MESSAGE = 4096, MAX_PEERS = 8, MAX_ROOMS = 2000, MAX_RATE = 3000; // messages per second

async function serveFile(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
  try {
    let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path.endsWith('/')) path += 'index.html';
    const file = normalize(join(ROOT, path));
    if (!file.startsWith(ROOT) || file.split(sep).some((p) => p.startsWith('.') && p.length > 1)) throw new Error('outside');
    const body = await readFile(file);
    res.writeHead(200, { ...HEADERS, 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch { res.writeHead(404, { ...HEADERS, 'Content-Type': 'text/plain' }).end('Not found'); }
}

// ---- minimal WebSocket (RFC 6455), text frames only ----
class Socket {
  constructor(sock) {
    this.sock = sock; this.buf = Buffer.alloc(0); this.parts = []; this.partSize = 0; this.open = true;
    this.onmessage = () => {}; this.onclose = () => {};
    sock.setNoDelay(true);
    sock.on('data', (d) => { this.buf = Buffer.concat([this.buf, d]); try { this.parse(); } catch { this.close(1002); } });
    const gone = () => { if (this.open) { this.open = false; this.onclose(); } };
    sock.on('close', gone); sock.on('error', gone); sock.on('end', () => sock.end());
  }
  parse() {
    while (this.open && this.buf.length >= 2) {
      const b = this.buf, fin = b[0] & 0x80, op = b[0] & 15;
      let len = b[1] & 127, at = 2;
      if (!(b[1] & 0x80) || b[0] & 0x70) return this.close(1002);
      if (len === 127) return this.close(1009);
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); at = 4; }
      if (len > MAX_MESSAGE) return this.close(1009);
      if (b.length < at + 4 + len) return;
      const mask = b.subarray(at, at + 4), data = Buffer.from(b.subarray(at + 4, at + 4 + len));
      for (let i = 0; i < len; i++) data[i] ^= mask[i & 3];
      this.buf = b.subarray(at + 4 + len);
      if (op === 8) return this.close(1000);
      if (op === 9) { this.frame(10, data); continue; }
      if (op === 10) { this.alive = true; continue; }
      if (op > 1) return this.close(1003);
      this.parts.push(data); this.partSize += len;
      if (this.partSize > MAX_MESSAGE) return this.close(1009);
      if (fin) { const text = Buffer.concat(this.parts).toString('utf8'); this.parts = []; this.partSize = 0; this.onmessage(text); }
    }
  }
  frame(op, data) {
    if (!this.open) return;
    const head = data.length < 126 ? Buffer.from([0x80 | op, data.length]) : Buffer.from([0x80 | op, 126, data.length >> 8, data.length & 255]);
    this.sock.write(Buffer.concat([head, data]));
  }
  send(obj) {
    if (this.sock.writableLength > 1 << 20) return this.close(1008); // reader is far too slow
    this.frame(1, Buffer.from(JSON.stringify(obj)));
  }
  close(code) {
    if (!this.open) return;
    this.frame(8, Buffer.from([code >> 8, code & 255]));
    this.open = false; this.sock.end(); this.onclose();
  }
}

/** `origins` lists other sites whose pages may open rooms here, such as https://name.github.io. */
export function createServer({ origins = [] } = {}) {
  const rooms = new Map(), sockets = new Set();
  const server = http.createServer(serveFile);
  const cleanName = (s, max = 14) => String(s ?? '').replace(/[^\p{L}\p{N} _.'-]/gu, '').trim().slice(0, max) || 'Player';

  function connect(ws) {
    let room = null, code = '', id = '', count = 0, windowStart = Date.now();
    const others = (msg) => { for (const p of room.values()) if (p.id !== id) p.ws.send(msg); };
    const me = { id: '', name: '', cart: '', ws };
    ws.alive = true; sockets.add(ws);
    ws.onclose = () => {
      sockets.delete(ws);
      if (!room) return;
      room.delete(id); others({ type: 'left', id });
      if (!room.size) rooms.delete(code);
    };
    ws.onmessage = (text) => {
      const now = Date.now();
      if (now - windowStart > 1000) { windowStart = now; count = 0; }
      if (++count > MAX_RATE) return ws.close(1008);
      let m;
      try { m = JSON.parse(text); } catch { return ws.close(1007); }
      if (!m || typeof m !== 'object') return;
      if (m.type === 'join') {
        if (room) return;
        const wanted = String(m.room ?? '').toUpperCase();
        if (!/^[A-Z0-9]{4,8}$/.test(wanted)) return ws.send({ type: 'error', text: 'Room codes are 4 to 8 letters or digits.' });
        const found = rooms.get(wanted);
        if (found && found.size >= MAX_PEERS) return ws.send({ type: 'error', text: 'That room is full.' });
        if (!found && rooms.size >= MAX_ROOMS) return ws.send({ type: 'error', text: 'The server is full. Try again later.' });
        code = wanted; id = randomUUID().slice(0, 8);
        room = found ?? new Map(); rooms.set(code, room);
        me.id = id; me.name = cleanName(m.name); me.cart = cleanName(m.cart, 28);
        ws.send({ type: 'welcome', id, room: code, peers: [...room.values()].map(({ id, name, cart }) => ({ id, name, cart })) });
        room.set(id, me);
        others({ type: 'joined', id, name: me.name, cart: me.cart });
      } else if (!room) return;
      else if (m.type === 'pos') others({ type: 'pos', id, p: m.p });
      else if (m.type === 'to') room.get(m.to)?.ws.send({ type: 'from', id, data: m.data });
    };
  }

  server.on('upgrade', (req, sock) => {
    const key = req.headers['sec-websocket-key'], origin = req.headers.origin;
    let sameSite = true;
    try { if (origin) sameSite = origins.includes(origin) || new URL(origin).host === req.headers.host; } catch { sameSite = false; }
    if (!key || !sameSite || new URL(req.url, 'http://x').pathname !== '/room') { sock.end('HTTP/1.1 400 Bad Request\r\n\r\n'); return; }
    const accept = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    connect(new Socket(sock));
  });

  const beat = setInterval(() => {
    for (const ws of sockets) { if (!ws.alive) { ws.sock.destroy(); continue; } ws.alive = false; ws.frame(9, Buffer.alloc(0)); }
  }, 20000);
  beat.unref();
  server.on('close', () => clearInterval(beat));
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 8123), host = process.env.HOST ?? '127.0.0.1';
  const origins = (process.env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  createServer({ origins }).listen(port, host, () => console.log(`Patchcord is running at http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`));
}
