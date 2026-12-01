// Service worker: caches the app shell so the page itself still loads offline.
// Live search results still need internet (they come from a real-time API) —
// this only makes the app OPEN without a blank/broken page when offline.

const CACHE_NAME = "everywhere-finder-v1";
const APP_SHELL = [
  "./",
  "./index.html",
  "./style.css",
  "./script.js",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // Only handle our own app-shell files this way; let every external request
  // (map tiles, Overpass API, Nominatim, Leaflet CDN) go straight to the network.
  if (url.origin !== self.location.origin) {
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cached) => {
      return (
        cached ||
        fetch(event.request).catch(() => {
          // If offline and not cached, fall back to the cached index page
          return caches.match("./index.html");
        })
      );
    })
  );
});
