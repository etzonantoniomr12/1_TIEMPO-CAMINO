/**
 * Service Worker — Diagrama Tiempo-Camino PWA
 * Estrategia: Cache-First con fallback a red.
 * Todos los recursos estáticos se almacenan en caché en la primera visita.
 */

const CACHE_NAME = 'tiempo-camino-v1.0.0';

// Recursos a pre-cachear en la instalación
const PRECACHE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './lib/tailwind.js',
  './src/app.js',
  './src/parser.js',
  './src/chart.js',
  './src/ui.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

// ─── Evento: Instalación ──────────────────────────────────────────────────────
self.addEventListener('install', (event) => {
  console.log('[SW] Instalando Service Worker...');
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      console.log('[SW] Pre-cacheando recursos estáticos...');
      // Intentamos cachear todos los recursos; si alguno falla, continuamos
      return Promise.allSettled(
        PRECACHE_ASSETS.map((url) =>
          cache.add(url).catch((err) => {
            console.warn(`[SW] No se pudo cachear: ${url}`, err);
          })
        )
      );
    }).then(() => {
      console.log('[SW] Instalación completada.');
      return self.skipWaiting(); // Activa inmediatamente sin esperar recarga
    })
  );
});

// ─── Evento: Activación ───────────────────────────────────────────────────────
self.addEventListener('activate', (event) => {
  console.log('[SW] Activando Service Worker...');
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames
          .filter((name) => name !== CACHE_NAME)
          .map((name) => {
            console.log(`[SW] Eliminando caché obsoleto: ${name}`);
            return caches.delete(name);
          })
      );
    }).then(() => {
      console.log('[SW] Activación completada. Controlando todos los clientes.');
      return self.clients.claim();
    })
  );
});

// ─── Evento: Intercepción de Fetch ────────────────────────────────────────────
self.addEventListener('fetch', (event) => {
  // Solo interceptamos solicitudes GET; ignoramos POST y otros métodos
  if (event.request.method !== 'GET') return;

  // Ignoramos solicitudes a otros orígenes (chrome-extension://, etc.)
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin && !url.href.startsWith('http')) return;

  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      if (cachedResponse) {
        // Cache-First: devolvemos desde caché sin ir a la red
        return cachedResponse;
      }

      // No está en caché: intentamos desde la red y lo guardamos
      return fetch(event.request.clone()).then((networkResponse) => {
        if (
          !networkResponse ||
          networkResponse.status !== 200 ||
          networkResponse.type === 'opaque'
        ) {
          return networkResponse;
        }

        const responseToCache = networkResponse.clone();
        caches.open(CACHE_NAME).then((cache) => {
          cache.put(event.request, responseToCache);
        });

        return networkResponse;
      }).catch(() => {
        // Fallback para páginas HTML cuando no hay red ni caché
        if (event.request.destination === 'document') {
          return caches.match('./index.html');
        }
      });
    })
  );
});

// ─── Evento: Mensaje (para actualización forzada) ─────────────────────────────
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
