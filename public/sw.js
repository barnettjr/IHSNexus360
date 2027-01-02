const CACHE_NAME = 'ihs-nexus-360-v1.11.0';
const APP_SHELL = ['./manifest.json', './icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Never intercept local loopback LLM servers, Google OAuth/Drive APIs, or SermonIndex streaming/v2 API
  if (
    url.hostname === '127.0.0.1' ||
    url.hostname === 'localhost' ||
    url.hostname.endsWith('googleapis.com') ||
    url.hostname.endsWith('google.com') ||
    url.hostname.endsWith('sermonindex.net') ||
    url.hostname.endsWith('b-cdn.net') ||
    url.hostname.endsWith('archive.org')
  ) {
    return;
  }

  // Network-first for HTML navigations & mutable research JSONs (people/synchronology/timeline)
  // so updated deployments always load fresh data immediately while falling back to cache offline!
  const isHtmlNav = req.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('.html');
  const isMutableData =
    url.pathname.endsWith('/data/people.json') ||
    url.pathname.endsWith('/data/synchronology.json') ||
    url.pathname.endsWith('/data/timeline.json') ||
    url.pathname.endsWith('/data/study_sections.json') ||
    url.pathname.endsWith('/data/book_overviews.json') ||
    url.pathname.endsWith('/data/bible_dictionary.json');
  if (isHtmlNav || isMutableData) {
    event.respondWith(
      fetch(req)
        .then((resp) => {
          if (resp && resp.status === 200 && url.origin === self.location.origin) {
            const clone = resp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          }
          return resp;
        })
        .catch(() => caches.match(req).then((c) => c || new Response('Offline', { status: 503 })))
    );
    return;
  }

  // Cache-first for static hashed JS/CSS bundles and offline Bible/research JSON datasets
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req)
        .then((resp) => {
          if (resp && resp.status === 200 && url.origin === self.location.origin) {
            const clone = resp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          }
          return resp;
        })
        .catch(() => cached || new Response('Offline', { status: 503 }));
    })
  );
});
