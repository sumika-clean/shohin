"use strict";
// 電波が無くても画面が開くように、画面の部品だけを端末に残す
const CACHE = "shohin-4";
const FILES = ["./", "style.css", "config.js", "parse.js", "app.js", "manifest.webmanifest", "icon-192.png", "icon-180.png"];

self.addEventListener("install", (e) => {
    e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
    e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
    const url = new URL(e.request.url);
    if (e.request.method !== "GET" || url.origin !== location.origin) return;
    e.respondWith((async () => {
        const cache = await caches.open(CACHE);
        const saved = await cache.match(e.request, { ignoreSearch: true });
        // 古い部品と新しい部品が混ざらないよう、毎回新しいか確かめる
        const fresh = fetch(e.request, { cache: "no-cache" }).then((r) => {
            if (r.ok) cache.put(url.pathname, r.clone());
            return r;
        });
        if (!saved) return fresh;
        // 新しい画面を優先し、3秒待っても来なければ残してある画面を出す
        const wait = new Promise((ok) => setTimeout(() => ok(saved), 3000));
        return Promise.race([fresh.catch(() => saved), wait]);
    })());
});
