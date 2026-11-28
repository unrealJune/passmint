/*
 * Passmint service worker. Keeps the app shell and its hashed assets on the device so the
 * installed app opens instantly; everything that carries account data stays network-only.
 *
 * - /assets/* is content-hashed: cache first, kept forever (old versions pruned on activate).
 * - Page navigations: network first, so sign-in redirects and fresh builds always win; the
 *   last good shell is the offline fallback.
 * - Icons, manifest, fonts at the root: stale-while-revalidate.
 * - /api, /auth, /oauth, /d, /u, /mcp and /.well-known are never touched.
 */
const VERSION = "passmint-v1";
const SHELL = `${VERSION}-shell`;
const ASSETS = `${VERSION}-assets`;
const NETWORK_ONLY = /^\/(api|auth|oauth|d|u|mcp|\.well-known)(\/|$)/;

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || NETWORK_ONLY.test(url.pathname)) return;

  if (req.mode === "navigate") {
    event.respondWith(navigation(req));
  } else if (url.pathname.startsWith("/assets/")) {
    event.respondWith(cacheFirst(req));
  } else {
    event.respondWith(staleWhileRevalidate(req));
  }
});

async function navigation(req) {
  const cache = await caches.open(SHELL);
  try {
    const res = await fetch(req);
    // A redirect means sign-in is needed: never cache that as the shell.
    if (res.ok && !res.redirected && res.type === "basic") {
      await cache.put("/", res.clone());
      pruneAssets(res.clone());
    }
    return res;
  } catch {
    const cached = await cache.match("/");
    if (cached) return cached;
    return new Response(
      "<!doctype html><meta name=viewport content='width=device-width'><title>Passmint</title>" +
        "<body style='font:16px system-ui;background:#0a161e;color:#cfd9ca;display:grid;place-items:center;min-height:100vh;margin:0'>" +
        "<p>You're offline. Passmint needs a connection to sign in.</p>",
      { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } },
    );
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(ASSETS);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) await cache.put(req, res.clone());
  return res;
}

async function staleWhileRevalidate(req) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(req);
  const update = fetch(req)
    .then(async (res) => {
      if (res.ok && res.type === "basic") await cache.put(req, res.clone());
      return res;
    })
    .catch(() => hit);
  return hit ?? update;
}

/** Drop hashed assets the current shell no longer references. */
async function pruneAssets(res) {
  const html = await res.text();
  const live = new Set(html.match(/\/assets\/[^"'\s>]+/g) ?? []);
  if (!live.size) return;
  const cache = await caches.open(ASSETS);
  for (const req of await cache.keys()) {
    const path = new URL(req.url).pathname;
    // Lazily loaded chunks are not in the HTML; keep anything fetched since the last deploy
    // by only pruning entries whose name shares an entry stem with a live file.
    const stem = path.replace(/-[\w-]{8,}(\.\w+)$/, "$1");
    const replaced = [...live].some(
      (l) => l !== path && l.replace(/-[\w-]{8,}(\.\w+)$/, "$1") === stem,
    );
    if (replaced) await cache.delete(req);
  }
}
