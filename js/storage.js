// ROMs and saves stay in this browser's IndexedDB. Nothing here talks to the network.
let opening;
const db = () => (opening ??= new Promise((ok, fail) => {
  const r = indexedDB.open('patchcord', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('roms'); r.result.createObjectStore('saves'); };
  r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error);
}));
async function run(store, mode, fn) {
  const d = await db();
  return new Promise((ok, fail) => { const t = d.transaction(store, mode), r = fn(t.objectStore(store)); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => fail(t.error); });
}
export const get = (store, key) => run(store, 'readonly', (s) => s.get(key));
export const put = (store, key, value) => run(store, 'readwrite', (s) => s.put(value, key));
export const remove = (store, key) => run(store, 'readwrite', (s) => s.delete(key));
