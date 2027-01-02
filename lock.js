/* The sign-in page. The password never leaves this device: it is turned into a key here, and the key either opens the files or it doesn't. */
if (self !== top) { document.documentElement.textContent = ''; throw Error('framed'); } // another site may not show this page inside its own and collect the password
const $ = id => document.getElementById(id), te = new TextEncoder(), un = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const say = (t, ok) => { $('note').textContent = t; $('note').className = ok ? 'ok' : ''; };
const tidy = s => s.normalize('NFKC').trim().toLowerCase().replace(/[\s_.\-–—]+/g, '-');
function keep(v) { return new Promise((ok, no) => { const r = indexedDB.open('voxhold-lock', 1); r.onupgradeneeded = () => r.result.createObjectStore('k'); r.onerror = () => no(r.error); r.onsuccess = () => { const d = r.result, t = d.transaction('k', 'readwrite'); t.objectStore('k').put(v, 'key'); t.oncomplete = () => { d.close(); ok(); }; t.onerror = () => no(t.error); }; }); }
async function open(pass) {
  const r = await fetch('lock.json', { cache: 'no-cache' }); if (!r.ok) throw Error('offline'); const l = await r.json();
  const raw = await crypto.subtle.importKey('raw', te.encode(tidy(pass)), 'PBKDF2', false, ['deriveKey']);
  const mine = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: un(l.salt), iterations: l.it }, raw, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  for (const w of l.keys) { try { const b = un(w), k = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.subarray(0, 12), additionalData: te.encode('k:' + l.id) }, mine, b.subarray(12)); return { id: l.id, key: await crypto.subtle.importKey('raw', k, 'AES-GCM', false, ['decrypt']) }; } catch (e) {} }
  return null;
}
async function worker() {
  await navigator.serviceWorker.register('sw.js'); const reg = await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) await new Promise(ok => { navigator.serviceWorker.addEventListener('controllerchange', ok, { once: true }); setTimeout(ok, 5000); });
  await new Promise(ok => { const c = new MessageChannel(); c.port1.onmessage = ok; reg.active.postMessage('signed-in', [c.port2]); setTimeout(ok, 1500); });
}
$('s').onchange = () => { $('p').type = $('s').checked ? 'text' : 'password'; };
$('f').onsubmit = async e => {
  e.preventDefault(); $('b').disabled = true; say('Checking…', true);
  try {
    const k = await open($('p').value); if (!k) { say("That password doesn't work. Check it with whoever shared the game with you."); $('p').select(); return; }
    say('Opening the game. The first time takes a little longer.', true); await keep(k); await worker(); location.reload(); return;
  } catch (x) { say(x.message === 'offline' || x instanceof TypeError ? "Couldn't reach the site. Check the internet connection and try again." : "This browser won't store what the game needs. Private windows usually don't; try a normal one."); } finally { $('b').disabled = false; }
};
if (!('serviceWorker' in navigator) || !self.crypto || !crypto.subtle || !self.indexedDB || !self.DecompressionStream) { say('This browser is too old for the game, or this is a private window. Use an up-to-date Chrome, Edge or Safari in a normal window.'); $('b').disabled = true; }
