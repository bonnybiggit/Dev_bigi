// Only bundled brand artwork. Change the version and integrity hashes together.
// Keep normal worker activation so updates never replace a running session.
const prefix = "bigischool-public-icons-";
const version = prefix + "v1";
const icons = new Map([
  [
    "/icons/bigischool-180.png",
    "sha256-5Y4OdTpVstWgStJDDgMKc5DSxxQkjYxb4SxiReSaruk=",
  ],
  [
    "/icons/bigischool-192.png",
    "sha256-sNfMVWhpD79Z2fmDSwDW0kOXqIn0HXLda55eY/cUptg=",
  ],
  [
    "/icons/bigischool-512.png",
    "sha256-+cezlYZU8gbAIw4vOSx8av81Cq9fZJul6iNnGVJu/XY=",
  ],
]);

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(version).then((cache) =>
      cache.addAll(
        Array.from(
          icons,
          ([path, integrity]) =>
            new Request(path, {
              credentials: "omit",
              mode: "same-origin",
              redirect: "error",
              cache: "no-store",
              integrity,
            }),
        ),
      ),
    ),
  );
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(prefix) && key !== version)
            .map((key) => caches.delete(key)),
        ),
      ),
  );
});
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (
    request.method !== "GET" ||
    request.destination !== "image" ||
    request.headers.has("Authorization") ||
    request.headers.has("Range")
  )
    return;
  const url = new URL(request.url);
  if (
    url.origin !== self.location.origin ||
    url.search ||
    !icons.has(url.pathname)
  )
    return;
  // Never write incoming requests or runtime responses to Cache Storage.
  event.respondWith(
    caches
      .match(url.href, { cacheName: version })
      .catch(() => undefined)
      .then((hit) => hit || fetch(request)),
  );
});
