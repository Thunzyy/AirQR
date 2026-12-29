// Vite supplies CACHE_NAME and BUILD_ASSETS for this build.
const STATIC_ASSETS = [
  '/',
  '/site.webmanifest',
  '/fonts.css',
  '/assets/fonts/manrope-400.woff2',
  '/assets/fonts/manrope-500.woff2',
  '/assets/fonts/manrope-700.woff2',
  '/assets/fonts/material-symbols.woff2',
  ...BUILD_ASSETS,
  '/favicon-32x32.png',
  '/android-chrome-192x192.png',
];

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);
const AIRQR_CACHE = /^airqr-v\d+(?:-[a-f0-9]+)?$/;
const DEV_LIKE_PORTS = new Set(['4173', '5173']);

function isLoopbackHostname(hostname) {
  return LOOPBACK_HOSTNAMES.has(hostname) || hostname.endsWith('.localhost');
}

function isIpLiteralHostname(hostname) {
  const normalized = hostname.replace(/^\[|\]$/g, '');
  if (!normalized) {
    return false;
  }

  if (normalized.includes(':')) {
    return /^[0-9a-f:]+$/i.test(normalized);
  }

  const parts = normalized.split('.');
  if (parts.length !== 4) {
    return false;
  }

  return parts.every((part) => /^\d+$/.test(part) && Number(part) >= 0 && Number(part) <= 255);
}

function shouldDisableOnThisOrigin() {
  return (
    isLoopbackHostname(self.location.hostname) ||
    isIpLiteralHostname(self.location.hostname) ||
    DEV_LIKE_PORTS.has(self.location.port)
  );
}

async function clearAirQrCaches() {
  const keys = (await caches.keys()).filter(key => AIRQR_CACHE.test(key));
  await Promise.all(keys.map((key) => caches.delete(key)));
}

async function reloadOpenClients() {
  const openClients = await self.clients.matchAll({
    type: 'window',
  });

  await Promise.all(
    openClients.map((client) =>
      'navigate' in client && client.navigate instanceof Function
        ? client.navigate(client.url)
        : Promise.resolve(client),
    ),
  );
}

if (shouldDisableOnThisOrigin()) {
  self.addEventListener('install', (event) => {
    event.waitUntil(self.skipWaiting());
  });

  self.addEventListener('activate', (event) => {
    event.waitUntil(
      (async () => {
        await clearAirQrCaches();
        await self.registration.unregister();
        await reloadOpenClients();
      })(),
    );
  });
} else {
  self.addEventListener('install', (event) => {
    event.waitUntil(
      caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)),
    );
    self.skipWaiting();
  });

  self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
      const keys = (await caches.keys()).filter(key => AIRQR_CACHE.test(key));
      const obsolete = keys.filter(key => key !== CACHE_NAME);
      await Promise.all(obsolete.map(key => caches.delete(key)));
      await self.clients.claim();
    })());
  });

  self.addEventListener('fetch', (event) => {
    const { request } = event;
    const url = new URL(request.url);

    // Skip non-GET, API calls, and WebSocket requests
    if (
      request.method !== 'GET' ||
      url.pathname.startsWith('/api') ||
      url.protocol === 'ws:' ||
      url.protocol === 'wss:'
    ) {
      return;
    }

    // Network-first for HTML pages (always get latest)
    if (request.mode === 'navigate') {
      event.respondWith(
        fetch(request).catch(() => caches.match('/', { cacheName: CACHE_NAME })),
      );
      return;
    }

    // Match the exact precache URL for build assets and fonts, even when
    // the browser sends a different Origin header for module or font requests.
    const precached = BUILD_ASSETS.includes(url.pathname) ||
      (request.destination === "font" && STATIC_ASSETS.includes(url.pathname));
    if (url.origin === self.location.origin && !url.search && precached) {
      event.respondWith(
        caches.match(url.pathname, { cacheName: CACHE_NAME }).then(cached => cached || fetch(request)),
      );
      return;
    }

    // Keep unversioned scripts and styles network-first.
    const isExecutableAsset = /\.(js|css|wasm)$/.test(url.pathname);
    if (isExecutableAsset) {
      event.respondWith(
        fetch(request)
          .then((response) => {
            if (response.ok) {
              const clone = response.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
            }
            return response;
          })
          .catch(() => caches.match(request, { cacheName: CACHE_NAME })),
      );
      return;
    }

    // Cache-first for passive assets (images/fonts) with network fill.
    event.respondWith(
      caches.match(request, { cacheName: CACHE_NAME }).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response.ok && (url.pathname.match(/\.(png|jpg|jpeg|gif|webp|svg|woff2?)$/))) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return response;
        });
      }),
    );
  });
}
