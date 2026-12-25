/* 📲 La Lista de la compra guardada en el dispositivo (service worker)
   - La página se sirve al momento desde la copia guardada y, a la vez, se mira en GitHub Pages si hay una versión nueva.
     Si la hay, se guardan primero sus archivos y después la página (nunca queda a medias) y se avisa a la app.
   - Los datos (Supabase) y las fotos no pasan por aquí. */
var CACHE = 'lista-compra-v1';
var BASE = new URL('./', self.location.href).href;
var ARCHIVOS = /(?:src|href)="((?:supabase|servidor|arranque)\.js[^"]*|icon\.svg|manifest\.json)"/g;
var numero = function (t) { var m = t.match(/\/\*build:(\d+)\*\//); return m ? m[1] : ''; };

function actualiza() {
  return Promise.all([fetch(BASE, { cache: 'no-cache' }), caches.open(CACHE)]).then(function (x) {
    var r = x[0], c = x[1];
    if (!r.ok) return;
    return Promise.all([r.clone().text(), c.match(BASE).then(function (g) { return g ? g.text() : ''; })]).then(function (t) {
      if (!numero(t[0]) || numero(t[0]) === numero(t[1])) return;
      var urls = [], m; ARCHIVOS.lastIndex = 0; while ((m = ARCHIVOS.exec(t[0]))) urls.push(new URL(m[1], BASE).href);
      return Promise.all(urls.map(function (u) {
        return c.match(u).then(function (ya) {
          if (ya && u.indexOf('?v=') > 0) return;
          return fetch(u, { cache: 'no-cache' }).then(function (n) { if (!n.ok) throw new Error(u); return c.put(u, n); });
        });
      })).then(function () { return c.put(BASE, r); }).then(function () { return c.keys(); }).then(function (ks) {
        return Promise.all(ks.filter(function (k) { return k.url !== BASE && urls.indexOf(k.url) < 0; }).map(function (k) { return c.delete(k); }));
      }).then(function () {
        if (t[1]) return self.clients.matchAll({ type: 'window' }).then(function (cs) { cs.forEach(function (w) { w.postMessage({ tipo: 'nueva' }); }); });
      });
    });
  });
}

self.addEventListener('install', function (e) { self.skipWaiting(); e.waitUntil(actualiza()); });
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k.indexOf('lista-compra-') === 0 && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.href.indexOf(BASE) !== 0) return;
  var resto = url.pathname.slice(new URL(BASE).pathname.length);
  if (resto === '' || resto === 'index.html') {
    if (url.searchParams.has('v')) return;                                   // pruebas: siempre de la red
    var nueva = actualiza().catch(function () {});
    e.waitUntil(nueva);
    e.respondWith(caches.open(CACHE).then(function (c) { return c.match(BASE); }).then(function (g) { return g || fetch(req); }));
  } else if (/^(supabase|servidor|arranque)\.js$|^icon\.svg$|^manifest\.json$/.test(resto)) {
    e.respondWith(caches.open(CACHE).then(function (c) { return c.match(req); }).then(function (g) { return g || fetch(req); }));
  }
});
