const CACHE_NAME = "speakeasy-app-v9";

const ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./audio-processor.js",
  "./manifest.webmanifest",
  "./lib/access.js",
  "./lib/access-trial.js",
  "./lib/payhip-license.js",
  "./lib/platform.js",
  "./lib/store-unlock.js",
  "./lib/build-config.js",
  "./lib/open-external-url.js",
  "./assets/ff-gold-emblem.png",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
  "./fonts/space-grotesk-500.woff2",
  "./fonts/space-grotesk-700.woff2",
  "./fonts/barlow-condensed-600.woff2",
  "./fonts/chakra-petch-500.woff2",
  "./fonts/jetbrains-mono-400.woff2",
  "./vendor/transformers/transformers.min.js",
  "./vendor/transformers/ort-wasm.wasm",
  "./vendor/transformers/ort-wasm-threaded.wasm",
  "./vendor/transformers/ort-wasm-simd.wasm",
  "./vendor/transformers/ort-wasm-simd-threaded.wasm",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request)
        .then((res) => {
          try {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {});
          } catch {
            /* ignore */
          }
          return res;
        })
        .catch(() => {
          if (request.mode === "navigate") return caches.match("./index.html");
          return Response.error();
        });
    }),
  );
});