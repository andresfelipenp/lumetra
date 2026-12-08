// Service worker: la app abre al instante aunque no haya señal o la señal sea muy débil.
// Archivos propios: caché primero, sin mezclar versiones (la versión nueva llega completa con el
// service worker nuevo, que se instala con todos los archivos frescos). Teselas de mapa: caché primero.
const V = 'lumetra-__BUILD__';
const CORE = ['./', 'index.html', 'manifest.webmanifest', 'css/app.css', 'js/app.js', 'js/core.js', 'js/calc.js', 'js/cloud.js', 'js/config.js', 'js/plans.js', 'js/advisor.js', 'js/gis.js', 'js/viewer.js', 'js/ui.js', 'js/maps.js', 'js/views-project.js', 'js/views-tools.js', 'js/views-field.js', 'js/views-sat.js', 'js/zones.js', 'js/exif.js', 'js/views-stones.js', 'js/views-soil.js', 'js/views-map.js', 'js/views-agro.js', 'js/views-compare.js', 'js/views-ia.js', 'js/views-hub.js', 'js/drone.js', 'js/views-drone.js', 'js/civil.js', 'js/views-civil.js', 'js/agri.js', 'js/views-agri.js', 'js/lidar.js', 'js/alometria.js', 'js/gnss.js', 'js/views-geo.js', 'js/views-team.js', 'js/views-inv.js', 'js/views-office.js', 'js/views-carbon.js', 'js/views-kit.js', 'js/xlsx.js', 'js/carbon.js', 'js/views-sig.js', 'js/sig/proj.js', 'js/sig/formats.js', 'js/sig/geo.js', 'js/sig/analysis.js', 'js/sig/geotiff.js', 'js/sig/print.js', 'js/sig/dem.js', 'css/sig.css', 'lib/polygon-clipping.js', 'lib/sqljs/sql-wasm.js', 'lib/sqljs/sql-wasm.wasm', 'lib/tfjs/tf.min.js', 'modelos/modelos.json', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'icons/logo.png', 'icons/favicon.png', 'lib/leaflet/leaflet.js', 'lib/leaflet/leaflet.css', 'lib/leaflet/images/layers.png', 'lib/leaflet/images/layers-2x.png', 'lib/leaflet/images/marker-icon.png', 'lib/three/three.module.js', 'lib/three/OrbitControls.js', 'js/sat-free.js', 'js/sat-cog.js', 'js/boundary.js', 'js/local-link.js', 'lib/qr/qrcode.js', 'lib/qr/jsQR.js', 'js/ia-filtro.js', 'js/gemelo.js', 'js/views-gemelo.js', 'js/imagen.js', 'js/views-imagen.js', 'js/telemetria.js', 'js/teledet.js', 'js/views-teledet.js', 'js/solar.js', 'js/views-entorno.js'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(V).then((c) => c.addAll(CORE.map((u) => new Request(u, { cache: 'reload' }))))); self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('lumetra-') && k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
let puts = 0;
const trim = (c) => c.keys().then((ks) => { if (ks.length > 4000) ks.slice(0, ks.length - 3500).forEach((k) => c.delete(k)); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  // «Compartir → Lumetra» (Android/PC): guarda los archivos y abre la importación de fotos
  if (e.request.method === 'POST' && u.pathname.endsWith('/compartir')) {
    e.respondWith((async () => {
      const fd = await e.request.formData(), c = await caches.open('lumetra-compartido');
      for (const f of fd.getAll('archivos')) if (f && f.name) await c.put(new Request('./compartido/' + encodeURIComponent(f.name)), new Response(f, { headers: { 'Content-Type': f.type || 'application/octet-stream' } }));
      return Response.redirect('./#/compartido', 303);
    })());
    return;
  }
  if (e.request.method !== 'GET') return;
  // datos en vivo: nunca desde caché
  if (/supabase\.co|open-meteo|dataspace\.copernicus|api\.github/.test(u.hostname)) return;
  const tiles = /arcgisonline|tile\.openstreetmap|opentopomap/.test(u.hostname);
  // catálogo de modelos de IA: red primero (con 6 s de espera), para que los cultivos nuevos aparezcan sin reinstalar
  if (u.origin === location.origin && u.pathname.endsWith('/modelos/modelos.json')) {
    e.respondWith(caches.open(V).then((c) => Promise.race([fetch(e.request, { cache: 'no-store' }), new Promise((_, rej) => setTimeout(rej, 6000))])
      .then((r) => { if (r.ok) c.put('modelos/modelos.json', r.clone()); return r; })
      .catch(() => c.match('modelos/modelos.json', { ignoreSearch: true }))));
    return;
  }
  if (u.origin === location.origin) {
    // con señal débil un fetch puede tardar minutos: se responde desde la caché de esta versión
    e.respondWith(caches.open(V).then((c) => c.match(e.request, { ignoreSearch: true }).then((hit) => hit ||
      fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; })
        .catch(() => c.match('index.html')))));
  } else if (tiles) {
    const cacheName = 'mapas-lumetra';
    // una tesela guardada «opaca» no sirve a una petición CORS (impresión de mapas del SIG): se pide de nuevo
    e.respondWith(caches.open(cacheName).then((c) => c.match(e.request).then((hit) => (hit && !(hit.type === 'opaque' && e.request.mode === 'cors') ? hit : null) || fetch(e.request).then((r) => { if (r.ok || r.type === 'opaque') { c.put(e.request, r.clone()); if (tiles && ++puts % 50 === 0) trim(c); } return r; }))));
  }
});

// Avisos push (cuenta nueva por aprobar, para el administrador). Los manda la Edge Function «avisos».
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Lumetra', { body: d.body || '', icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: d.tag || 'lumetra', data: { url: d.url || './' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || './', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    for (const c of cs) if (c.url.startsWith(self.registration.scope)) { c.navigate(url).catch(() => {}); return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
