// Cheese Shop Lite: keeps the page on the phone or PC so it opens with no internet.
// The page is one file; this caches it with its manifest and icon, and refreshes them when online.
var CACHE = "cheeseshop-lite-v1", FILES = ["lite.html", "lite.webmanifest", "icons/cheeseshop.png"];
self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k.indexOf("cheeseshop-lite-") === 0 && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
// network first (the newest page when online), the saved copy when offline
self.addEventListener("fetch", function (e) {
  var u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;   // Claude's API calls go straight out
  var name = u.pathname.split("/").pop() || "lite.html";
  if (FILES.indexOf(name) < 0 && u.pathname.indexOf("/icons/") < 0) return;
  e.respondWith(fetch(e.request).then(function (r) {
    if (r.ok) { var copy = r.clone(); caches.open(CACHE).then(function (c) { c.put(e.request, copy); }); }
    return r;
  }).catch(function () { return caches.match(e.request, {ignoreSearch: true}); }));
});
