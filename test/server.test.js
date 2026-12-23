import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { createServer } from '../server.js';

const listen = () => new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => ok(s)); });
function client(port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/room`), inbox = [], waiters = [];
  ws.onmessage = (e) => { const m = JSON.parse(e.data); const w = waiters.shift(); if (w) w(m); else inbox.push(m); };
  return {
    ws, next: () => (inbox.length ? Promise.resolve(inbox.shift()) : new Promise((ok) => waiters.push(ok))),
    send: (m) => ws.send(JSON.stringify(m)), ready: new Promise((ok) => { ws.onopen = ok; }),
    closed: new Promise((ok) => { ws.onclose = (e) => ok(e.code); }),
  };
}

test('rooms relay positions and cable bytes', async () => {
  const s = await listen(), { port } = s.address();
  const a = client(port), b = client(port);
  await Promise.all([a.ready, b.ready]);
  a.send({ type: 'join', room: 'abcd', name: '<b>Ann</b>', cart: 'MEADOW' });
  const wa = await a.next();
  assert.equal(wa.room, 'ABCD'); assert.deepEqual(wa.peers, []);
  b.send({ type: 'join', room: 'ABCD', name: 'Ben' });
  const wb = await b.next(), joined = await a.next();
  assert.equal(wb.peers[0].name, 'bAnnb'); assert.equal(joined.name, 'Ben');
  a.send({ type: 'pos', p: { x: 1 } });
  assert.deepEqual(await b.next(), { type: 'pos', id: wa.id, p: { x: 1 } });
  b.send({ type: 'to', to: wa.id, data: { k: 'x' } });
  assert.deepEqual(await a.next(), { type: 'from', id: wb.id, data: { k: 'x' } });
  b.ws.close();
  assert.deepEqual(await a.next(), { type: 'left', id: wb.id });
  a.send({ type: 'pos', p: 'x'.repeat(5000) });
  assert.equal(await a.closed, 1009);
  s.close();
});

test('files outside public are not served, and other sites cannot open rooms', async () => {
  const s = await listen(), { port } = s.address();
  const raw = (text) => new Promise((ok) => { let r = ''; const c = net.connect(port, '127.0.0.1', () => c.write(text)); c.on('data', (d) => { r += d; c.end(); }); c.on('close', () => ok(r)); });
  assert.match(await raw('GET /../package.json HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'), /404/);
  assert.match(await raw('GET /%2e%2e%2fserver.js HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'), /404/);
  assert.match(await raw('GET /room HTTP/1.1\r\nHost: x\r\nOrigin: http://evil.test\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: abc\r\n\r\n'), /400/);
  assert.equal((await fetch(`http://127.0.0.1:${port}/js/gb.js`)).status, 200);
  s.close();
});
