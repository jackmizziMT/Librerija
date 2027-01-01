// Opens the app without a connection. Bump VERSION whenever a listed file changes.
const VERSION = 'library-1.7';
const FILES = ['./', 'index.html', 'manifest.webmanifest', 'css/app.css', 'js/app.js', 'js/isbn.js', 'js/text.js', 'js/store.js', 'js/csv.js',
  'js/sources.js', 'js/claude.js', 'js/camera.js', 'js/spine.js', 'js/version.js', 'js/pack.js', 'js/malta.js', 'data/malta.tsv', 'vendor/anthropic.js', 'vendor/zxing.min.js', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'fonts/schibsted-grotesk-latin-wght-normal.woff2', 'fonts/schibsted-grotesk-latin-ext-wght-normal.woff2',
  'fonts/archivo-narrow-latin-600-normal.woff2', 'fonts/archivo-narrow-latin-ext-600-normal.woff2',
  'fonts/libre-bodoni-latin-600-normal.woff2', 'fonts/libre-bodoni-latin-ext-600-normal.woff2'];
const COVERS = 'covers', MAX_COVERS = 1500;

self.addEventListener('install', e => e.waitUntil(
  caches.open(VERSION).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== VERSION && k !== COVERS && k.startsWith('library-')) await caches.delete(k);
  await self.clients.claim();
})()));

async function cover(req) {
  const c = await caches.open(COVERS), hit = await c.match(req);
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok || r.type === 'opaque') {
    await c.put(req, r.clone());
    const keys = await c.keys();
    if (keys.length > MAX_COVERS) await c.delete(keys[0]);
  }
  return r;
}

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const u = new URL(e.request.url);
  if (u.origin === location.origin) e.respondWith(caches.open(VERSION).then(c => c.match(e.request, { ignoreSearch: true })).then(r => r || fetch(e.request)));
  else if (e.request.destination === 'image') e.respondWith(cover(e.request));
});
