/* The locked site's service worker. The site holds only scrambled files; once you have signed in on this device, this opens them as the game asks
   for them, and keeps the scrambled copies so the game works offline. Made into the site by tools/lock/build.mjs. Version 63. */
const ROOT = new URL('./', self.location.href), STORE = 'voxhold-files-1', MINI = 'wh40k-tabletop-minis-2', VERSION = 63;
const OPEN = new Set(['lock.js', 'lock.json', 'm.bin', 'sw.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'robots.txt']); // not secret: fetched as they are
const TYPE = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', wasm: 'application/wasm', mp4: 'video/mp4', glb: 'model/gltf-binary', woff2: 'font/woff2', txt: 'text/plain; charset=utf-8' };
const te = new TextEncoder(), td = new TextDecoder();

/* the key lives in this browser's own storage, in a form that can be used but not read out */
function db() { return new Promise((ok, no) => { const r = indexedDB.open('voxhold-lock', 1); r.onupgradeneeded = () => r.result.createObjectStore('k'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); }
async function kv(mode, f) { const d = await db(); try { return await new Promise((ok, no) => { const t = d.transaction('k', mode), q = f(t.objectStore('k')); t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => no(t.error); }); } finally { d.close(); } }
let K = null, M = null;
const key = async () => K || (K = await kv('readonly', s => s.get('key')) || null);
async function forget() { K = M = null; await kv('readwrite', s => s.delete('key')); await caches.delete(STORE); await caches.delete(MINI); }
const unseal = (k, buf, aad) => { const b = new Uint8Array(buf); return crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.subarray(0, 12), additionalData: te.encode(aad) }, k.key, b.subarray(12)); };
const soon = (url, ms) => { const a = new AbortController(), t = setTimeout(() => a.abort(), ms); return fetch(url, { cache: 'no-cache', signal: a.signal }).finally(() => clearTimeout(t)); };

/* the list of files. fresh: ask the site for a newer one, and fall back to the one kept here */
async function list(fresh) {
  const k = await key(); if (!k) return null; if (M && !fresh) return M;
  const store = await caches.open(STORE), at = new URL('m.bin', ROOT).href;
  if (fresh) try {
    const r = await soon(at, 6000);
    if (r.ok) {
      const buf = await r.arrayBuffer(); let m = null; try { m = JSON.parse(td.decode(await unseal(k, buf, 'm:' + k.id))); } catch (e) {}
      if (m) { await store.put(at, new Response(buf)); return M = m; }
      const l = await (await soon(new URL('lock.json', ROOT).href, 6000)).json(); if (l.id && l.id !== k.id) { await forget(); return null; } // the lock was changed: sign in again
    }
  } catch (e) {}
  if (M) return M;
  const c = await store.match(at); return c ? M = JSON.parse(td.decode(await unseal(k, await c.arrayBuffer(), 'm:' + k.id))) : null;
}
let last = null; // a film is asked for in many small pieces: keep the one file open
async function bytes(path, f, keep) {
  if (last && last.n === f.n) return last.b;
  const k = await key(), u = new URL('v/' + f.n, ROOT).href, store = await caches.open(STORE); let c = await store.match(u), buf;
  if (c) buf = await c.arrayBuffer();
  else { const r = await fetch(u); if (!r.ok) return null; buf = await r.arrayBuffer(); }
  let b = await unseal(k, buf, 'f:' + path); if (!c && keep !== false) try { await store.put(u, new Response(buf)); } catch (e) { /* storage full: it still plays online */ }
  if (f.z) b = await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  if (path.endsWith('.mp4')) last = { n: f.n, b }; return b;
}
async function answer(req, path, url) {
  const nav = req.mode === 'navigate';
  if (nav && url.searchParams.has('signout')) { await forget(); return Response.redirect(ROOT.href, 302); }
  const home = path === 'index.html', m = await list(nav && home).catch(() => null);
  if (!m) return fetch(nav ? new Request(home ? ROOT.href : req.url, { cache: 'no-cache' }) : req); // not signed in: the sign-in page
  if (path.startsWith('assets/miniatures/tts/')) { const c = await (await caches.open(MINI)).match(new URL(path, ROOT).href); if (c) return c; }
  const f = Object.hasOwn(m.files, path) ? m.files[path] : null, b = f && await bytes(path, f, !req.headers.has('x-keep')); if (!b) return new Response('Not found', { status: 404 });
  const H = { 'Content-Type': TYPE[path.split('.').pop().toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff' };
  const g = /^bytes=(\d+)-(\d*)$/.exec(req.headers.get('range') || ''), n = b.byteLength;
  if (g && +g[1] < n) { const a = +g[1], z = g[2] ? Math.min(+g[2], n - 1) : n - 1; return new Response(b.slice(a, z + 1), { status: 206, headers: { ...H, 'Content-Range': `bytes ${a}-${z}/${n}`, 'Content-Length': String(z - a + 1) } }); }
  return new Response(b, { headers: { ...H, 'Content-Length': String(n) } });
}
/* after the page is up: fetch what it needs offline, and drop scrambled files no longer used */
async function stock() {
  const m = await list(); if (!m) return; const store = await caches.open(STORE), want = new Set(Object.values(m.files).map(f => new URL('v/' + f.n, ROOT).href)), have = new Set();
  for (const r of await store.keys()) { if (/\/v\/[^/]+$/.test(r.url) && !want.has(r.url)) await store.delete(r); else have.add(r.url); }
  const q = m.pre.map(p => m.files[p]).filter(Boolean).map(f => new URL('v/' + f.n, ROOT).href).filter(u => !have.has(u));
  await Promise.all(Array.from({ length: 4 }, async () => { while (q.length) { const u = q.shift(); try { const r = await fetch(u); if (r.ok) await store.put(u, r); } catch (e) { return; } } }));
}
self.addEventListener('install', e => e.waitUntil(self.skipWaiting()));
self.addEventListener('activate', e => e.waitUntil((async () => { for (const k of await caches.keys()) if (/^wh40k-tabletop-(v\d+|minis-tts)$/.test(k)) await caches.delete(k); await self.clients.claim(); })())); // the old, unlocked site's copies
self.addEventListener('message', e => { if (e.data === 'signed-in') { K = M = null; if (e.ports[0]) e.ports[0].postMessage(VERSION); } });
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url); if (e.request.method !== 'GET' || url.origin !== ROOT.origin || !url.pathname.startsWith(ROOT.pathname)) return;
  let path; try { path = decodeURIComponent(url.pathname.slice(ROOT.pathname.length)); } catch (x) { return; }
  if (path === '' || path === 'wh40k-tabletop.html') path = 'index.html'; if (OPEN.has(path) || path.startsWith('v/')) return;
  e.respondWith(answer(e.request, path, url)); if (e.request.mode === 'navigate' && path === 'index.html') e.waitUntil(new Promise(r => setTimeout(r, 4000)).then(stock).catch(() => {}));
});
