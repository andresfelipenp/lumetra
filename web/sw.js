// Service worker: la app abre al instante aunque no haya señal o la señal sea muy débil.
// Archivos propios: caché primero, sin mezclar versiones (la versión nueva llega completa con el
// service worker nuevo, que se instala con todos los archivos frescos). Teselas de mapa: caché primero.
const V = 'lumetra-__BUILD__';
<<<<<<< HEAD
const CORE = ['./', 'index.html', 'manifest.webmanifest', 'css/app.css', 'js/app.js', 'js/core.js', 'js/calc.js', 'js/cloud.js', 'js/sat-free.js', 'js/config.js', 'js/advisor.js', 'js/gis.js', 'js/viewer.js', 'js/ui.js', 'js/maps.js', 'js/views-project.js', 'js/views-tools.js', 'js/views-field.js', 'js/views-sat.js', 'js/zones.js', 'js/exif.js', 'js/views-stones.js', 'js/views-soil.js', 'js/views-map.js', 'js/views-agro.js', 'js/local-link.js', 'lib/qr/qrcode.js', 'lib/qr/jsQR.js', 'js/views-compare.js', 'js/views-ia.js', 'lib/tfjs/tf.min.js', 'modelos/modelos.json', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'icons/logo.png', 'icons/favicon.png', 'lib/leaflet/leaflet.js', 'lib/leaflet/leaflet.css', 'lib/leaflet/images/layers.png', 'lib/leaflet/images/layers-2x.png', 'lib/leaflet/images/marker-icon.png', 'lib/three/three.module.js', 'lib/three/OrbitControls.js'];
=======
const CORE = ['./', 'index.html', 'manifest.webmanifest', 'css/app.css', 'js/app.js', 'js/core.js', 'js/calc.js', 'js/cloud.js', 'js/config.js', 'js/advisor.js', 'js/gis.js', 'js/viewer.js', 'js/ui.js', 'js/maps.js', 'js/views-project.js', 'js/views-tools.js', 'js/views-field.js', 'js/views-sat.js', 'js/zones.js', 'js/exif.js', 'js/views-stones.js', 'js/views-soil.js', 'js/views-map.js', 'js/views-agro.js', 'js/views-compare.js', 'js/views-ia.js', 'js/views-hub.js', 'js/civil.js', 'js/views-civil.js', 'js/agri.js', 'js/views-agri.js', 'lib/tfjs/tf.min.js', 'modelos/modelos.json', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'icons/logo.png', 'icons/favicon.png', 'lib/leaflet/leaflet.js', 'lib/leaflet/leaflet.css', 'lib/leaflet/images/layers.png', 'lib/leaflet/images/layers-2x.png', 'lib/leaflet/images/marker-icon.png', 'lib/three/three.module.js', 'lib/three/OrbitControls.js'];
>>>>>>> origin/main
self.addEventListener('install', (e) => { e.waitUntil(caches.open(V).then((c) => c.addAll(CORE.map((u) => new Request(u, { cache: 'reload' }))))); self.skipWaiting(); });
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
    // con señal débil un fetch puede tardar minutos: se responde desde la caché de esta versión
    e.respondWith(caches.open(V).then((c) => c.match(e.request, { ignoreSearch: true }).then((hit) => hit ||
      fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; })
        .catch(() => c.match('index.html')))));
  } else if (tiles) {
    const cacheName = 'mapas-lumetra';
    e.respondWith(caches.open(cacheName).then((c) => c.match(e.request).then((hit) => hit || fetch(e.request).then((r) => { if (r.ok || r.type === 'opaque') { c.put(e.request, r.clone()); if (tiles && ++puts % 50 === 0) trim(c); } return r; }))));
  }
});
