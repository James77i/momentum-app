/* ============================================================
   MOMENTUM — service-worker.js
   ------------------------------------------------------------
   Pages are personalized now (the server injects who's logged in
   into every HTML response), so they must NEVER be served
   cache-first — a stale cached app.html could show one person's
   dashboard to whoever opens the browser next on a shared device.

   Only genuinely static, non-personalized assets (CSS, JS, icons,
   manifest) are precached and served cache-first. HTML pages and
   the API are always fetched fresh from the network; if the
   network is unavailable, they simply fail rather than risk
   serving the wrong person's cached content.
   ============================================================ */
const CACHE_NAME = 'momentum-cache-v2';
const PRECACHE_URLS = [
  'css/style.css',
  'js/app.js',
  'js/auth.js',
  'js/blog.js',
  'js/community.js',
  'js/contact.js',
  'js/login.js',
  'js/nav.js',
  'js/signup.js',
  'manifest.json',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/maskable-512.png',
  'icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  const isPage = req.mode === 'navigate' || url.pathname.endsWith('.html');
  const isApi = url.pathname.startsWith('/api/');

  // Personalized / dynamic — always go to the network, never cache.
  if (isPage || isApi) {
    event.respondWith(fetch(req));
    return;
  }

  // Static assets — cache-first, refresh the cache in the background.
  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req)
        .then((response) => {
          if (response && response.status === 200 && response.type === 'basic') {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          }
          return response;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
