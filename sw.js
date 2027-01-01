const BUILD_ID = "2027-01-01.13"; // bump on every release (release script/test replaces this)
const CACHE_NAME = "buget-familie-" + BUILD_ID;
const ASSETS = [
  "./", "./index.html", "./manifest.json", "./icons/icon.svg", "./css/styles.css",
  "./js/conflict-ack-core.js", "./js/conflict-ack-ui.js", "./js/defaults.js", "./js/ledger.js", "./js/importer.js", "./js/store.js", "./js/sheets-api.js",
  "./js/transaction-save.js", "./js/transaction-order.js", "./js/inline-category.js", "./js/recurrences-ui.js", "./js/review-banner.js", "./js/manual-bills.js", "./js/recurrence-match.js", "./js/update-fix.js", "./js/insights.js", "./js/charts.js", "./js/report-ui.js", "./js/excel.js", "./js/app.js", "./js/person-tags.js", "./js/period.js", "./js/fix-20261219.js",
  "./js/account-visibility-core.js", "./js/account-visibility-ui.js", "./js/duplicate-guard.js", "./js/duplicate-guard-ui.js"
];

// Install: fill the NEW cache straight from the network (cache:"reload" bypasses the browser HTTP cache),
// so a release can never copy old HTTP-cached files into the new cache. All-or-nothing: if any file fails, install fails
// and the previous version keeps running.
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      // Cache-busting query (?v=BUILD_ID) so the CDN cannot hand back stale bytes from an earlier build; stored under the plain URL.
      Promise.all(ASSETS.map(async (u) => {
        const bust = u + (u.includes("?") ? "&" : "?") + "v=" + BUILD_ID;
        const res = await fetch(bust, { cache: "reload" });
        if (!res.ok) throw new Error("asset " + u + " HTTP " + res.status);
        await cache.put(new Request(u), res);
      }))
    )
  );
  // No skipWaiting here: the new version waits until the user taps "Actualizează" (no reload under pending edits).
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
  if (event.data && event.data.type === "BF_PUSH_CONFIG" && event.data.webAppUrl && event.data.pin) {
    cfgSet({ webAppUrl: event.data.webAppUrl, pin: event.data.pin });
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k.startsWith("buget-familie-") && k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// Fetch: same-origin GET served from the versioned cache (one consistent set per release); network only as fallback.
self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return; // never touch Apps Script calls
  event.respondWith(
    caches.open(CACHE_NAME).then((cache) =>
      cache.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req))
    )
  );
});

// ---- Config pentru digestul de seară, trimis de aplicație după conectare ----
const CFG_DB = "bf-push", CFG_STORE = "cfg", CFG_KEY = "conn";

function cfgDb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(CFG_DB, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(CFG_STORE)) r.result.createObjectStore(CFG_STORE); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
function cfgGet() {
  return cfgDb().then((db) => new Promise((res) => {
    const g = db.transaction(CFG_STORE, "readonly").objectStore(CFG_STORE).get(CFG_KEY);
    g.onsuccess = () => res(g.result || null); g.onerror = () => res(null);
  })).catch(() => null);
}
function cfgSet(v) {
  return cfgDb().then((db) => new Promise((res) => {
    const t = db.transaction(CFG_STORE, "readwrite");
    t.objectStore(CFG_STORE).put(v, CFG_KEY);
    t.oncomplete = () => res(true); t.onerror = () => res(false);
  })).catch(() => false);
}
// Doar numele și categoria. Fără sume: notificarea se vede pe ecranul de blocare (decizie 27 dec 2026).
function digestBody(d) {
  return (d.items || []).map((i) => {
    const parts = [];
    if (i.name) parts.push(i.name);
    if (i.label) parts.push(String(i.label).split(" (")[0]);
    return parts.join(" · ");
  }).join("\n");
}
function fetchDigest() {
  return Promise.race([
    cfgGet().then((cfg) => {
      if (!cfg || !cfg.webAppUrl || !cfg.pin) return null;
      return fetch(cfg.webAppUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action: "pushDigest", pin: cfg.pin })
      }).then((r) => r.json()).then((j) => (j && j.ok && j.digest && j.digest.count > 0) ? j.digest : null);
    }),
    new Promise((res) => setTimeout(() => res(null), 6000))
  ]).catch(() => null);
}

// Closed-app reminder. The relay sends an empty push; the text is composed here from the day's due recurrences.
self.addEventListener("push", (event) => {
  event.waitUntil((async () => {
    let title = "Cheltuieli Împreună", body = "Ai scadențe recurente de verificat.";
    try {
      const d = await fetchDigest();
      if (d) { title = d.title || title; body = digestBody(d) || body; }
    } catch (e) {}
    await self.registration.showNotification(title, {
      body, tag: "rr-due", icon: "./icons/icon.svg", badge: "./icons/icon.svg",
      data: { url: "./?view=recurrences" }
    });
  })());
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || "./?view=recurrences", self.registration.scope).href;
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) { if (c.url.startsWith(self.registration.scope) && "navigate" in c) return c.navigate(target).then((x) => x && x.focus()); }
    return self.clients.openWindow(target);
  }));
});
