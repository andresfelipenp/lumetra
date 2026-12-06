// Service worker: la app abre sin internet. Archivos propios: red primero (para recibir versiones nuevas)
// con respaldo en caché; librerías y teselas de mapa: caché primero.
const V = 'lumetra-__BUILD__';
const CORE = ['./', 'index.html', 'manifest.webmanifest', 'css/app.css', 'js/app.js', 'js/core.js', 'js/calc.js', 'js/cloud.js', 'js/config.js', 'js/advisor.js', 'js/gis.js', 'js/viewer.js', 'js/ui.js', 'js/maps.js', 'js/views-project.js', 'js/views-tools.js', 'js/views-field.js', 'js/views-sat.js', 'js/zones.js', 'js/exif.js', 'js/views-stones.js', 'js/views-soil.js', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'icons/logo.png', 'icons/favicon.png', 'lib/leaflet/leaflet.js', 'lib/leaflet/leaflet.css', 'lib/leaflet/images/layers.png', 'lib/leaflet/images/layers-2x.png', 'lib/leaflet/images/marker-icon.png', 'lib/three/three.module.js', 'lib/three/OrbitControls.js'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(V).then((c) => c.addAll(CORE))); self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('lumetra-') && k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
let puts = 0;
const trim = (c) => c.keys().then((ks) => { if (ks.length > 4000) ks.slice(0, ks.length - 3500).forEach((k) => c.delete(k)); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // datos en vivo: nunca desde caché
  if (/supabase\.co|open-meteo|dataspace\.copernicus|api\.github/.test(u.hostname)) return;
  const tiles = /arcgisonline|tile\.openstreetmap|opentopomap/.test(u.hostname);
  if (u.origin === location.origin) {
    e.respondWith(fetch(e.request).then((r) => { if (r.ok) { const c = r.clone(); caches.open(V).then((ca) => ca.put(e.request, c)); } return r; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))));
  } else if (tiles) {
    const cacheName = 'mapas-lumetra';
    e.respondWith(caches.open(cacheName).then((c) => c.match(e.request).then((hit) => hit || fetch(e.request).then((r) => { if (r.ok || r.type === 'opaque') { c.put(e.request, r.clone()); if (tiles && ++puts % 50 === 0) trim(c); } return r; }))));
  }
});
