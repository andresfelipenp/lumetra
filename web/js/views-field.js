// Recorridos del tractor (registro, cobertura, monitor en vivo) y mapa de rendimiento por pesaje.
// Todo se guarda primero en el teléfono (IndexedDB) y sube solo a la nube cuando hay señal.
import { esc, fmt, fmt0, dateStr, dateTimeStr, num, toast, list, get, save, remove, defaults, kv, toCSV, download, pending, OPERATIONS, TRACK_EVENTS } from './core.js';
import { form, read, kpi, empty, confirmBox, on } from './ui.js';
import { Coverage, localXY, idw, idwLOOCV, quantile, stats, rgbIndices, GeoMath } from './calc.js';
import { cfg, LiveChannel, liveCode, sync } from './cloud.js';
import { LocalChannel, Fanout, pairAsTractor, pairAsMonitor } from './local-link.js';
import { geojson, ptFeature, kml, shpPolygons, shpPoints, zip } from './gis.js';
import { makeMap, locateControl } from './maps.js';

const lotPoly = (lotID) => { const l = lotID && get(lotID); return l ? JSON.parse(l.boundaryJSON || '[]').map(([lat, lon]) => ({ lat, lon })) : []; };
const hms = (s) => { s = Math.round(s || 0); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h} h ${m} min` : `${m} min ${s % 60} s`; };
const EV = Object.fromEntries(TRACK_EVENTS.map(([k, i, l]) => [k, { i, l }]));
const evIcon = (k) => L.divIcon({ className: 'evicon', html: EV[k]?.i || '📍', iconSize: [26, 26], iconAnchor: [13, 13] });

// punto compacto: [t (s desde el inicio), lat, lon, velocidad (m/s), precisión (m), trabajando 0/1]
const P = (a) => ({ t: a[0], lat: a[1], lon: a[2], v: a[3], acc: a[4], w: a[5] });

/** Recalcula cobertura y resumen de un recorrido a partir de sus puntos. */
export function computeTrack(rec) {
  const pts = JSON.parse(rec.pointsJSON || '[]');
  if (!pts.length) return null;
  const C = new Coverage(rec.implementWidthM, pts[0][1], pts[0][2]);
  pts.forEach((a) => C.add(P(a)));
  Object.assign(rec, C.summary(), { lotCoveragePct: C.lotCoverage(lotPoly(rec.lotID)) });
  return C;
}

/** Tramos continuos con el mismo estado (trabajando / tránsito) para dibujar. */
function runs(pts) {
  const out = []; let cur = null;
  for (const a of pts) {
    if (a[4] > 25) continue;
    if (!cur || cur.w !== a[5]) { const prev = cur?.ll.at(-1); cur = { w: a[5], ll: prev ? [prev] : [] }; out.push(cur); }
    cur.ll.push([a[1], a[2]]);
  }
  return out;
}
const drawRuns = (map, pts, group) => runs(pts).forEach((r) => L.polyline(r.ll, r.w ? { color: '#30d158', weight: 5, opacity: 0.9 } : { color: '#d1d1d6', weight: 3, opacity: 0.8, dashArray: '5 6' }).addTo(group || map));

// ---------- lista ----------
export async function trackList({ pid }) {
  const tr = list('track', pid).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const ha = tr.reduce((a, t) => a + t.areaWorkedHa, 0);
  const active = kv.get('activeTrack');
  return {
    title: 'Recorridos del tractor', back: `#/p/${pid}`,
    html: `<div class="kpis">${kpi('Recorridos', fmt0(tr.length))}${kpi('Área trabajada', fmt(ha, 2) + ' ha')}${kpi('Sin respaldar', fmt0(pending().filter((r) => r.kind === 'track').length))}</div>
<div class="btns"><a class="btn primary" href="#/p/${pid}/recorrido/nuevo">🚜 ${active && get(active)?.status === 'grabando' ? 'Continuar recorrido en curso' : 'Iniciar recorrido (celular del tractor)'}</a><a class="btn" href="#/monitor">📡 Monitor en vivo</a></div>
<p class="muted">Pon un celular en un soporte del tractor con esta pantalla abierta. Registra el GPS, el área trabajada con el ancho del implemento, los traslapes y los eventos. Sin señal sigue grabando y sube después.</p>
<div class="list">${tr.length ? tr.map((t) => `<a class="item" href="#/p/${pid}/recorrido/${t.id}"><b>${t.status === 'grabando' ? '🔴 ' : ''}${esc(t.name || t.operation)}</b><small>${dateTimeStr(t.startedAt)} · ${esc(t.operation)} · ${fmt(t.areaWorkedHa, 2)} ha · traslape ${fmt(t.overlapPct, 1)} % · ${fmt(t.avgSpeedKmh, 1)} km/h${t.lotID ? ' · ' + esc(get(t.lotID)?.name || '') : ''}</small>${t._synced ? '' : '<i class="dot" title="Sin respaldar"></i>'}</a>`).join('') : empty('Aún no hay recorridos.')}</div>`,
  };
}

// ---------- registrador (celular del tractor) ----------
export async function trackRecorder({ pid }) {
  const activeId = kv.get('activeTrack');
  const resume = activeId && get(activeId)?.status === 'grabando' && get(activeId).projectID === get(pid)?.projectID ? get(activeId) : null;
  const setup = { name: '', lotID: '', operation: 'Fertilización', implementWidthM: 6, sampleEveryM: 0, live: cfg.ok, device: kv.get('deviceName') || 'Tractor 1', projectID: pid };
  const F = [
    { k: 'name', l: 'Nombre del recorrido', h: 'Ej. Abonada lote 3' }, { k: 'lotID', l: 'Lote', t: 'lot' }, { k: 'operation', l: 'Labor', t: 'sel', o: OPERATIONS },
    { k: 'implementWidthM', l: 'Ancho de trabajo del implemento', t: 'num', u: 'm', h: 'Ancho efectivo: rastra, sembradora, barra de aspersión o ancho de cosecha.' },
    { k: 'device', l: 'Nombre de este equipo', h: 'Así aparece en el monitor (Tractor 1, Guadañadora…).' },
    { k: 'sampleEveryM', l: 'Foto con índices RGB cada', t: 'num', u: 'm', h: '0 = sin fotos. Con la cámara mirando al cultivo calcula cobertura, ExG y VARI.' },
    { k: 'live', l: 'Transmitir en vivo al monitor por la nube', t: 'bool', h: 'Sin internet: durante la grabación toca «📶 Monitor sin internet» y enlaza el monitor por el punto de acceso del celular con dos códigos QR.' },
  ];
  return {
    title: resume ? 'Recorrido en curso' : 'Nuevo recorrido', back: `#/p/${pid}/recorridos`, full: true,
    html: `<div data-setup ${resume ? 'hidden' : ''} style="padding:0 1rem"><form class="frm" data-f>${form(F, setup)}</form>
<div class="btns"><button class="btn primary wide" data-start>▶ Empezar a grabar</button></div>
<p class="muted">Deja la pantalla encendida y la app abierta: iPhone y Safari detienen el GPS de las páginas web en segundo plano. Conecta el celular al cargador del tractor.</p></div>
<div data-run ${resume ? '' : 'hidden'}><div class="map rec" data-map></div>
<div class="recbar"><div class="kpis k4" data-k></div>
<div class="btns"><button class="btn big" data-w>⬇ Implemento abajo</button><button class="btn" data-snap hidden>📷 Foto ahora</button><button class="btn" data-follow>🎯 Seguir</button><button class="btn" data-local>📶 Monitor sin internet</button><button class="btn danger" data-end>⏹ Terminar</button></div>
<div class="evgrid">${TRACK_EVENTS.map(([k, i, l]) => `<button class="btn" data-ev="${k}">${i} ${l}</button>`).join('')}</div>
<p class="muted" data-st></p><video data-cam playsinline muted hidden></video><canvas data-cv width="320" height="240" hidden></canvas></div></div>`,
    mount(root) {
      let rec, C, pts = [], events = [], samples = [], working = true, watch, wake, live, cam, lastStore = null, lastSampleAt = 0, follow = true, saveT, metaT, startMs, map, trail, me, accC;
      const $ = (s) => root.querySelector(s);
      const st = (m) => { $('[data-st]').innerHTML = m; };

      async function begin(r) {
        rec = r; startMs = Date.parse(rec.startedAt);
        pts = JSON.parse(rec.pointsJSON || '[]'); events = JSON.parse(rec.eventsJSON || '[]'); samples = JSON.parse(rec.samplesJSON || '[]');
        working = pts.length ? !!pts.at(-1)[5] : true;
        kv.set('activeTrack', rec.id);
        $('[data-setup]').hidden = true; $('[data-run]').hidden = false;
        map = makeMap($('[data-map]'), pts.length ? [pts.at(-1)[1], pts.at(-1)[2]] : undefined, 18); locateControl(map);
        const lp = lotPoly(rec.lotID); if (lp.length) L.polygon(lp.map((p) => [p.lat, p.lon]), { color: '#ffd60a', weight: 2, fillOpacity: 0.05 }).addTo(map);
        trail = L.layerGroup().addTo(map); drawRuns(map, pts, trail);
        events.forEach((e) => L.marker([e.lat, e.lon], { icon: evIcon(e.type) }).addTo(map));
        C = pts.length ? new Coverage(rec.implementWidthM, pts[0][1], pts[0][2]) : null; pts.forEach((a) => C.add(P(a)));
        lastStore = pts.at(-1) || null;
        setW(working);
        watch = navigator.geolocation?.watchPosition(onFix, (e) => st(`⚠️ GPS: ${esc(e.message)}. Revisa el permiso de ubicación.`), { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
        if (!navigator.geolocation) st('⚠️ Este navegador no da GPS.');
        lockScreen(); document.addEventListener('visibilitychange', onVis);
        if (rec.sampleEveryM > 0) startCam();
        if (rec.liveCode) startLive();
        saveT = setInterval(() => persist(true), 10000);
        window.addEventListener('pagehide', onHide);
        render();
      }
      const onHide = () => persist(true);
      const onVis = () => { if (document.visibilityState === 'visible') lockScreen(); else persist(true); };
      async function lockScreen() { try { wake = await navigator.wakeLock?.request('screen'); } catch {} if (!('wakeLock' in navigator)) st('⚠️ Este navegador no puede mantener la pantalla encendida: desactiva el bloqueo automático mientras grabas.'); }

      function onFix(pos) {
        const c = pos.coords, t = Math.round((pos.timestamp - startMs) / 100) / 10;
        if (!C) C = new Coverage(rec.implementWidthM, c.latitude, c.longitude);
        let v = Number.isFinite(c.speed) && c.speed !== null ? c.speed : 0;
        const a = [t, +c.latitude.toFixed(7), +c.longitude.toFixed(7), 0, Math.round(c.accuracy || 0), working ? 1 : 0];
        if (lastStore) {
          const d = GeoMath.distance({ lat: lastStore[1], lon: lastStore[2] }, { lat: a[1], lon: a[2] }), dt = t - lastStore[0];
          if (!(c.speed > 0) && dt > 0) v = d / dt;
          if (d < 1 && dt < 5 && a[5] === lastStore[5]) { moveMe(a); return; } // sin moverse: no llena la memoria
        }
        a[3] = +v.toFixed(2);
        pts.push(a); lastStore = a; C.add(P(a));
        if (pts.length > 1) { const b = pts.at(-2); if (b[4] <= 25 && a[4] <= 25) L.polyline([[b[1], b[2]], [a[1], a[2]]], a[5] && b[5] ? { color: '#30d158', weight: 5, opacity: 0.9 } : { color: '#d1d1d6', weight: 3, dashArray: '5 6' }).addTo(trail); }
        moveMe(a);
        if (rec.sampleEveryM > 0 && working && C.workDist - lastSampleAt >= rec.sampleEveryM) { lastSampleAt = C.workDist; snap(); }
        live?.emit('pos', { dev: rec.device, id: rec.id, t: Date.now(), lat: a[1], lon: a[2], v: a[3], acc: a[4], w: a[5], s: brief() });
        render();
      }
      function moveMe(a) {
        const ll = [a[1], a[2]];
        if (!me) { me = L.circleMarker(ll, { radius: 8, color: '#fff', weight: 2, fillColor: '#0a84ff', fillOpacity: 1 }).addTo(map); accC = L.circle(ll, { radius: a[4], color: '#0a84ff', weight: 1, fillOpacity: 0.1 }).addTo(map); }
        else { me.setLatLng(ll); accC.setLatLng(ll).setRadius(a[4]); }
        if (follow) map.panTo(ll, { animate: false });
      }
      const brief = () => { const s = C ? C.summary() : {}; return { ha: s.areaWorkedHa || 0, ov: s.overlapPct || 0, km: (s.distanceM || 0) / 1000, sp: s.avgSpeedKmh || 0, tt: s.durationS || 0, n: pts.length }; };
      function render() {
        const s = C ? C.summary() : { areaWorkedHa: 0, overlapPct: 0, distanceM: 0, durationS: 0, avgSpeedKmh: 0, fieldCapHaH: 0 }, a = pts.at(-1);
        $('[data-k]').innerHTML = kpi('Velocidad', fmt(a ? a[3] * 3.6 : 0, 1) + ' km/h') + kpi('Área neta', fmt(s.areaWorkedHa, 3) + ' ha') + kpi('Traslape', fmt(s.overlapPct, 1) + ' %')
          + kpi('Distancia', fmt(s.distanceM / 1000, 2) + ' km') + kpi('Tiempo', hms((Date.now() - startMs) / 1000)) + kpi('Rendimiento', fmt(s.fieldCapHaH, 2) + ' ha/h')
          + kpi('GPS', a ? '±' + a[4] + ' m' : '…', a && a[4] > 10 ? '<span class="orange">débil</span>' : '') + kpi('En vivo', live ? (liveState === 'en vivo' ? `<span class="green">${rec.liveCode}</span>` : `<span class="orange">${rec.liveCode}</span>`) : 'apagado', live ? esc(liveState) : '');
      }
      function setW(w) { working = w; const b = $('[data-w]'); b.textContent = w ? '⬇ Implemento abajo (trabajando)' : '⬆ En tránsito (no cuenta área)'; b.classList.toggle('primary', w); }

      async function persist(silent) {
        if (!rec) return;
        rec.pointsJSON = JSON.stringify(pts); rec.eventsJSON = JSON.stringify(events); rec.samplesJSON = JSON.stringify(samples);
        if (C) Object.assign(rec, C.summary());
        await save(rec, { silent });
      }

      // ---- cámara e índices RGB ----
      async function startCam() {
        try {
          cam = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 640 } }, audio: false });
          const v = $('[data-cam]'); v.srcObject = cam; await v.play(); $('[data-snap]').hidden = false;
        } catch (e) { st('⚠️ Cámara no disponible: ' + esc(e.message)); }
      }
      function snap() {
        const v = $('[data-cam]'), a = pts.at(-1); if (!cam || !a || !v.videoWidth) return;
        const cv = $('[data-cv]'), g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(v, 0, 0, cv.width, cv.height);
        const r = rgbIndices(g.getImageData(0, 0, cv.width, cv.height));
        const smp = { t: a[0], lat: a[1], lon: a[2], cover: +r.canopyCoverPct.toFixed(1), exg: +r.exg.toFixed(4), vari: +r.vari.toFixed(4) };
        samples.push(smp); live?.emit('smp', { dev: rec.device, ...smp });
        L.circleMarker([a[1], a[2]], { radius: 5, color: '#000', weight: 1, fillColor: greenRamp(smp.cover / 100), fillOpacity: 1 }).bindPopup(`Cobertura ${smp.cover} % · ExG ${smp.exg} · VARI ${smp.vari}`).addTo(map);
      }

      // ---- en vivo ----
      let liveState = '';
      // el trazado completo va al monitor cada vez que uno se conecta (nube o enlace local)
      const sendTrail = (c) => c.emit('trail', { dev: rec.device, id: rec.id, name: rec.name, op: rec.operation, width: rec.implementWidthM, lotID: rec.lotID, start: rec.startedAt, pts: pts.slice(-600), events, s: brief() });
      function ensureFan() {
        if (live) return;
        live = new Fanout();
        metaT = setInterval(() => live?.emit('meta', { dev: rec.device, id: rec.id, name: rec.name, op: rec.operation, width: rec.implementWidthM, start: rec.startedAt, s: brief() }), 30000);
      }
      function startLive() {
        ensureFan();
        const c = live.add(new LiveChannel(rec.liveCode, (ev) => { if (ev === 'hola') sendTrail(c); }, (s) => { liveState = s; render(); }));
        c.onJoin = () => sendTrail(c); // el monitor pide el trazado al conectarse («hola»)
      }
      async function startLocal() {
        if (!window.RTCPeerConnection) return toast('Este navegador no permite el enlace directo (WebRTC).');
        ensureFan();
        const c = new LocalChannel((ev) => { if (ev === 'hola') sendTrail(c); }, (s) => { liveState = s; render(); });
        c.onJoin = () => sendTrail(c);
        if (await pairAsTractor(c)) live.add(c); else c.close();
      }

      function stopAll() {
        if (watch != null) navigator.geolocation.clearWatch(watch); watch = null;
        clearInterval(saveT); clearInterval(metaT); try { wake?.release(); } catch {} cam?.getTracks().forEach((t) => t.stop()); live?.close(); live = null;
        document.removeEventListener('visibilitychange', onVis); window.removeEventListener('pagehide', onHide);
      }

      on(root, '[data-local]', 'click', () => rec && startLocal());
      on(root, '[data-start]', 'click', async () => {
        const o = { ...setup }; read($('[data-f]'), F, o);
        if (!(o.implementWidthM > 0)) return toast('Escribe el ancho de trabajo.');
        kv.set('deviceName', o.device);
        const r = defaults('track', pid);
        Object.assign(r, { name: o.name || `${o.operation} ${new Date().toLocaleDateString('es-CO')}`, lotID: o.lotID, operation: o.operation, implementWidthM: o.implementWidthM, device: o.device, sampleEveryM: o.sampleEveryM, liveCode: o.live && cfg.ok ? liveCode() : '' });
        if (o.live && !cfg.ok) toast('La nube no está conectada: graba sin transmitir.', 4000);
        await save(r, { silent: true }); begin(r);
        if (r.liveCode) toast(`Código del monitor: ${r.liveCode}`, 8000);
      });
      on(root, '[data-w]', 'click', () => { setW(!working); if (lastStore) { const a = [...lastStore]; a[0] = Math.round((Date.now() - startMs) / 100) / 10; a[5] = working ? 1 : 0; pts.push(a); lastStore = a; C?.add(P(a)); } });
      on(root, '[data-follow]', 'click', (e, b) => { follow = !follow; b.classList.toggle('primary', follow); });
      on(root, '[data-snap]', 'click', snap);
      on(root, '[data-ev]', 'click', (e, b) => {
        const a = pts.at(-1); if (!a) return toast('Esperando GPS…');
        const ev = { t: a[0], lat: a[1], lon: a[2], type: b.dataset.ev, note: '' }; events.push(ev);
        L.marker([a[1], a[2]], { icon: evIcon(ev.type) }).addTo(map); live?.emit('evt', { dev: rec.device, ...ev });
        toast(`${EV[ev.type].i} ${EV[ev.type].l} marcado`); persist(true);
      });
      on(root, '[data-end]', 'click', async () => {
        if (!(await confirmBox('¿Terminar y guardar el recorrido?', 'Terminar'))) return;
        stopAll(); await persist(true);
        computeTrack(rec); rec.status = 'terminado'; rec.endedAt = new Date().toISOString(); await save(rec);
        live?.emit?.('fin', { dev: rec.device, id: rec.id }); kv.del('activeTrack');
        sync().catch(() => {}); location.hash = `#/p/${pid}/recorrido/${rec.id}`;
      });
      if (resume) begin(structuredClone(resume));
      return () => { if (rec && rec.status === 'grabando') persist(true); stopAll(); };
    },
  };
}
const greenRamp = (f) => { f = Math.max(0, Math.min(1, f)); return `hsl(${Math.round(f * 120)},80%,45%)`; };

// ---------- detalle de un recorrido ----------
export async function trackDetail({ pid, rid }) {
  const r0 = get(rid); if (!r0) return { title: 'Recorrido', html: empty('No encontrado.') };
  if (r0.status === 'grabando' && kv.get('activeTrack') === rid) { location.hash = `#/p/${pid}/recorrido/nuevo`; return { title: '', html: '' }; }
  const rec = structuredClone(r0), pts = JSON.parse(rec.pointsJSON || '[]'), events = JSON.parse(rec.eventsJSON || '[]'), samples = JSON.parse(rec.samplesJSON || '[]');
  const evCount = TRACK_EVENTS.map(([k, i, l]) => [i, l, events.filter((e) => e.type === k).length]).filter((x) => x[2]);
  const F = [{ k: 'name', l: 'Nombre' }, { k: 'lotID', l: 'Lote', t: 'lot' }, { k: 'operation', l: 'Labor', t: 'sel', o: OPERATIONS }, { k: 'implementWidthM', l: 'Ancho de trabajo', t: 'num', u: 'm', h: 'Si lo corriges, el área y el traslape se recalculan.' }, { k: 'notes', l: 'Notas', t: 'area' }];
  return {
    title: rec.name || 'Recorrido', back: `#/p/${pid}/recorridos`,
    html: `<div class="kpis">${kpi('Área neta', fmt(rec.areaWorkedHa, 3) + ' ha', `aplicada ${fmt(rec.appliedHa, 3)} ha`)}${kpi('Traslape', fmt(rec.overlapPct, 1) + ' %')}${kpi('Cobertura del lote', rec.lotID ? fmt(rec.lotCoveragePct, 1) + ' %' : '—')}
${kpi('Distancia', fmt(rec.distanceM / 1000, 2) + ' km', `trabajando ${fmt(rec.workDistanceM / 1000, 2)} km`)}${kpi('Tiempo', hms(rec.durationS), `trabajando ${hms(rec.workTimeS)}`)}${kpi('Velocidad media', fmt(rec.avgSpeedKmh, 1) + ' km/h')}${kpi('Capacidad efectiva', fmt(rec.fieldCapHaH, 2) + ' ha/h')}${kpi('Puntos GPS', fmt0(pts.length), esc(rec.gnssSource))}</div>
<div class="map tall" data-map></div>
<p class="muted">Verde: implemento abajo · gris: tránsito. ${samples.length ? `${samples.length} fotos con índices (color = cobertura verde).` : ''}</p>
${evCount.length ? `<div class="panel"><h3>Eventos marcados</h3><p>${evCount.map(([i, l, n]) => `${i} ${l}: <b>${n}</b>`).join(' · ')}</p></div>` : ''}
<div class="panel"><h3>Cómo se calcula</h3><p class="muted">Área aplicada = distancia trabajada × ancho (${fmt(rec.implementWidthM, 2)} m). Área neta = superficie única cubierta por la franja (celdas de ${fmt(Math.max(0.25, Math.min(1, rec.implementWidthM / 8)), 2)} m). Traslape = (aplicada − neta) / aplicada. Capacidad efectiva = área neta / tiempo trabajando (ASABE EP496). Se descartan fijos GPS con precisión peor que 25 m y saltos mayores a 54 km/h. Con GPS de celular (±3–5 m) el traslape es indicativo; con RTK es medible.</p></div>
<form class="frm" data-f>${form(F, rec)}</form>
<div class="btns"><button class="btn primary" data-save>Guardar y recalcular</button><button class="btn" data-gj>GeoJSON</button><button class="btn" data-kml>KML</button><button class="btn" data-csv>CSV de puntos</button><button class="btn" data-shp>Shapefile de eventos</button><button class="btn danger ghost" data-del>Eliminar</button></div>`,
    mount(root) {
      const map = makeMap(root.querySelector('[data-map]'));
      const lp = lotPoly(rec.lotID); if (lp.length) L.polygon(lp.map((p) => [p.lat, p.lon]), { color: '#ffd60a', weight: 2, fillOpacity: 0.05 }).addTo(map);
      const g = L.featureGroup().addTo(map); drawRuns(map, pts, g);
      events.forEach((e) => L.marker([e.lat, e.lon], { icon: evIcon(e.type) }).bindPopup(`${EV[e.type]?.l || e.type}<br>${hms(e.t)} desde el inicio`).addTo(g));
      samples.forEach((s) => L.circleMarker([s.lat, s.lon], { radius: 5, color: '#000', weight: 1, fillColor: greenRamp(s.cover / 100), fillOpacity: 1 }).bindPopup(`Cobertura ${s.cover} %<br>ExG ${s.exg} · VARI ${s.vari}`).addTo(g));
      if (g.getLayers().length) setTimeout(() => { map.invalidateSize(); map.fitBounds(g.getBounds().pad(0.1)); }, 150);
      const base = (rec.name || 'recorrido').replace(/[^\w-]+/g, '_');
      const line = () => pts.filter((a) => a[4] <= 25).map((a) => ({ lat: a[1], lon: a[2] }));
      on(root, '[data-save]', 'click', async () => { read(root.querySelector('[data-f]'), F, rec); computeTrack(rec); await save(rec); toast('Recalculado'); location.reload(); });
      on(root, '[data-gj]', 'click', () => download(base + '.geojson', geojson([
        { type: 'Feature', geometry: { type: 'LineString', coordinates: line().map((p) => [p.lon, p.lat]) }, properties: { nombre: rec.name, labor: rec.operation, ancho_m: rec.implementWidthM, area_ha: +rec.areaWorkedHa.toFixed(4), traslape: +rec.overlapPct.toFixed(1) } },
        ...events.map((e) => ptFeature(e.lat, e.lon, { tipo: 'evento', evento: EV[e.type]?.l || e.type, t_s: e.t })),
        ...samples.map((s) => ptFeature(s.lat, s.lon, { tipo: 'foto', cobertura: s.cover, exg: s.exg, vari: s.vari })),
      ]), 'application/geo+json'));
      on(root, '[data-kml]', 'click', () => download(base + '.kml', kml(rec.name, events.map((e) => ({ name: EV[e.type]?.l || e.type, lat: e.lat, lon: e.lon, props: { t_s: e.t } })), [], [{ name: rec.name, pts: line() }]), 'application/vnd.google-earth.kml+xml'));
      on(root, '[data-csv]', 'click', () => download(base + '_puntos.csv', toCSV([['t_s', 'lat', 'lon', 'vel_kmh', 'precision_m', 'trabajando'], ...pts.map((a) => [a[0], a[1], a[2], (a[3] * 3.6).toFixed(2), a[4], a[5]])])));
      on(root, '[data-shp]', 'click', () => {
        const items = [...events.map((e) => ({ lat: e.lat, lon: e.lon, props: { tipo: 'evento', detalle: EV[e.type]?.l || e.type, valor: 0 } })), ...samples.map((s) => ({ lat: s.lat, lon: s.lon, props: { tipo: 'foto', detalle: 'cobertura %', valor: s.cover } }))];
        if (!items.length) return toast('Este recorrido no tiene eventos ni fotos.');
        download(base + '_eventos.zip', zip(shpPoints(base + '_eventos', items, [{ name: 'tipo', type: 'C', len: 10 }, { name: 'detalle', type: 'C', len: 30 }, { name: 'valor', type: 'N', len: 10, dec: 2 }])), 'application/zip');
      });
      on(root, '[data-del]', 'click', async () => { if (await confirmBox('¿Eliminar este recorrido?')) { await remove(get(rec.id)); location.hash = `#/p/${pid}/recorridos`; } });
    },
  };
}

// ---------- monitor en vivo (otro celular o el PC) ----------
export async function monitorView({ code }) {
  const recent = list('track').filter((t) => t.status === 'grabando' && t.liveCode);
  return {
    title: 'Monitor en vivo', back: '#/', full: true,
    html: `<div style="padding:0 1rem"><div class="toolbar"><input data-code placeholder="Código del tractor (6 letras)" value="${esc(code || '')}" maxlength="6" style="text-transform:uppercase;flex:1"><button class="btn primary" data-go>Conectar</button></div>
<div class="toolbar"><button class="btn" data-local>📶 Sin internet: leer QR del tractor</button></div>
${recent.length ? `<p class="muted">Recorridos en curso sincronizados: ${recent.map((t) => `<a href="#/monitor/${t.liveCode}">${esc(t.device || t.name)} (${t.liveCode})</a>`).join(' · ')}</p>` : ''}
${cfg.ok ? '' : '<p class="orange">Sin nube: usa «Sin internet» conectando este equipo al punto de acceso del celular del tractor.</p>'}<p class="muted" data-st>El código aparece en el celular del tractor al empezar a grabar.</p></div>
<div class="map tall" data-map></div><div style="padding:0 1rem"><div data-devs></div><div class="panel"><h3>Últimos eventos</h3><div class="list" data-evs>${empty('Sin eventos aún.')}</div></div></div>`,
    mount(root) {
      const map = makeMap(root.querySelector('[data-map]')); locateControl(map);
      const devs = new Map(); let ch, fitted = false; const evs = [];
      const st = (m) => (root.querySelector('[data-st]').innerHTML = m);
      const dev = (name) => {
        if (!devs.has(name)) { const color = ['#0a84ff', '#ff9f0a', '#bf5af2', '#ff375f', '#64d2ff'][devs.size % 5]; devs.set(name, { color, mk: null, g: L.layerGroup().addTo(map), last: null, s: {}, meta: {} }); }
        return devs.get(name);
      };
      const draw = () => {
        root.querySelector('[data-devs]').innerHTML = [...devs.entries()].map(([n, d]) => {
          const ago = d.last ? Math.round((Date.now() - d.last.t) / 1000) : null;
          return `<div class="panel"><h3><i class="sw" style="background:${d.color}"></i> ${esc(n)} ${ago !== null && ago > 60 ? `<span class="orange">· sin datos hace ${hms(ago)}</span>` : '<span class="green">· en vivo</span>'}</h3>
<p class="muted">${esc(d.meta.name || '')} · ${esc(d.meta.op || '')} · ancho ${fmt(d.meta.width, 1)} m</p>
<div class="kpis">${kpi('Velocidad', fmt((d.last?.v || 0) * 3.6, 1) + ' km/h')}${kpi('Área neta', fmt(d.s.ha || 0, 3) + ' ha')}${kpi('Traslape', fmt(d.s.ov || 0, 1) + ' %')}${kpi('Distancia', fmt(d.s.km || 0, 2) + ' km')}${kpi('Estado', d.last?.w ? 'Trabajando' : 'Tránsito')}${kpi('GPS', d.last ? '±' + d.last.acc + ' m' : '—')}</div></div>`;
        }).join('');
      };
      const place = (name, p) => {
        const d = dev(name), ll = [p.lat, p.lon];
        if (d.last) L.polyline([[d.last.lat, d.last.lon], ll], p.w ? { color: d.color, weight: 5 } : { color: '#d1d1d6', weight: 3, dashArray: '5 6' }).addTo(d.g);
        if (!d.mk) d.mk = L.circleMarker(ll, { radius: 9, color: '#fff', weight: 2, fillColor: d.color, fillOpacity: 1 }).bindTooltip(name, { permanent: true, direction: 'top', offset: [0, -8] }).addTo(map); else d.mk.setLatLng(ll);
        d.last = p; if (!fitted) { map.setView(ll, 18); fitted = true; }
      };
      const addEv = (e) => { evs.unshift(e); L.marker([e.lat, e.lon], { icon: evIcon(e.type) }).addTo(map); root.querySelector('[data-evs]').innerHTML = evs.slice(0, 30).map((x) => `<div class="item"><b>${EV[x.type]?.i || '📍'} ${esc(EV[x.type]?.l || x.type)}</b><small>${esc(x.dev)} · ${new Date().toLocaleTimeString('es-CO')}</small></div>`).join(''); };
      function connect(c) {
        ch?.close(); c = String(c || '').trim().toUpperCase(); if (!/^[A-Z0-9]{6}$/.test(c)) return toast('El código tiene 6 letras o números.');
        if (location.hash !== '#/monitor/' + c) history.replaceState(null, '', '#/monitor/' + c);
        ch = new LiveChannel(c, handle, (s) => st(`Canal ${c}: <b>${esc(s)}</b>${s === 'en vivo' ? ' · esperando posiciones del tractor…' : ''}`));
        ch.onJoin = () => ch.emit('hola', {});
      }
      function handle(ev, p) {
          if (!p) return;
          if (ev === 'pos') { place(p.dev, p); dev(p.dev).s = p.s || {}; }
          else if (ev === 'trail') { const d = dev(p.dev); d.meta = p; d.s = p.s || {}; d.g.clearLayers(); drawRuns(map, p.pts || [], d.g); const a = (p.pts || []).at(-1); if (a) { d.last = null; place(p.dev, { lat: a[1], lon: a[2], v: a[3], acc: a[4], w: a[5], t: Date.now() }); } (p.events || []).forEach((e) => L.marker([e.lat, e.lon], { icon: evIcon(e.type) }).addTo(d.g)); }
          else if (ev === 'meta') { const d = dev(p.dev); d.meta = p; d.s = p.s || {}; }
          else if (ev === 'evt') addEv(p);
          else if (ev === 'smp') L.circleMarker([p.lat, p.lon], { radius: 5, color: '#000', weight: 1, fillColor: greenRamp(p.cover / 100), fillOpacity: 1 }).bindPopup(`Cobertura ${p.cover} % · ExG ${p.exg}`).addTo(map);
          else if (ev === 'fin') { toast(`${p.dev} terminó el recorrido`); }
          draw();
      }
      root.querySelector('[data-go]').addEventListener('click', () => connect(root.querySelector('[data-code]').value));
      let lc = null;
      root.querySelector('[data-local]').addEventListener('click', async () => {
        if (!window.RTCPeerConnection) return toast('Este navegador no permite el enlace directo (WebRTC).');
        lc?.close(); lc = new LocalChannel(handle, (s) => st(`Enlace local: <b>${esc(s)}</b>`));
        lc.onJoin = () => lc.emit('hola', {});
        if (!(await pairAsMonitor(lc))) { lc.close(); lc = null; }
      });
      const tick = setInterval(draw, 5000);
      if (code) connect(code);
      return () => { ch?.close(); lc?.close(); clearInterval(tick); };
    },
  };
}

// ---------- mapa de rendimiento ----------
function hull(p) { // envolvente convexa (cadena monótona), p = [[x,y]]
  p = [...p].sort((a, b) => a[0] - b[0] || a[1] - b[1]); if (p.length < 3) return p;
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo.at(-2), lo.at(-1), q) <= 0) lo.pop(); lo.push(q); }
  for (const q of [...p].reverse()) { while (up.length >= 2 && cr(up.at(-2), up.at(-1), q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
const inPoly = (poly, x, y) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
const ramp = (f) => `hsl(${Math.round(Math.max(0, Math.min(1, f)) * 120)},85%,45%)`;

/** Valor de cada pesaje según la métrica: t/ha (con área), kg/planta (con plantas) o kg por punto. */
export function yieldMetric(rows) {
  if (rows.length && rows.every((h) => h.areaM2 > 0)) return { key: 'tha', label: 't/ha', val: (h) => h.kg / 1000 / (h.areaM2 / 1e4), dec: 2 };
  if (rows.length && rows.every((h) => h.plants > 0)) return { key: 'kgpl', label: 'kg/planta', val: (h) => h.kg / h.plants, dec: 2 };
  return { key: 'kg', label: 'kg por punto', val: (h) => h.kg, dec: 1 };
}

/** Superficie interpolada por IDW (p = 2) en una malla recortada al lote o a la envolvente de los puntos. */
export function yieldSurface(rows, lotPts, target = 60) {
  const lat0 = rows.reduce((a, h) => a + h.latitude, 0) / rows.length, lon0 = rows.reduce((a, h) => a + h.longitude, 0) / rows.length;
  const T = localXY(lat0, lon0), M = yieldMetric(rows);
  const pts = rows.map((h) => { const [x, y] = T.xy(h.latitude, h.longitude); return { x, y, v: M.val(h), h }; });
  let poly = lotPts.length >= 3 ? lotPts.map((p) => T.xy(p.lat, p.lon)) : hull(pts.map((p) => [p.x, p.y]));
  if (poly.length < 3) { const r = 10; poly = pts.length ? [[pts[0].x - r, pts[0].y - r], [pts[0].x + r, pts[0].y - r], [pts[0].x + r, pts[0].y + r], [pts[0].x - r, pts[0].y + r]] : []; }
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const cell = Math.max(1, Math.ceil(Math.max(x1 - x0, y1 - y0) / target));
  const nx = Math.max(1, Math.ceil((x1 - x0) / cell)), ny = Math.max(1, Math.ceil((y1 - y0) / cell));
  const cells = [], gv = new Float32Array(nx * ny).fill(NaN);
  for (let ix = 0; ix < nx; ix++) for (let iy = 0; iy < ny; iy++) {
    const x = x0 + ix * cell, y = y0 + iy * cell, cx = x + cell / 2, cy = y + cell / 2; if (!inPoly(poly, cx, cy)) continue;
    const c = { x, y, v: idw(pts, cx, cy), k: (ny - 1 - iy) * nx + ix }; cells.push(c); gv[c.k] = c.v;
  }
  const sorted = cells.map((c) => c.v).filter(Number.isFinite).sort((a, b) => a - b);
  const q1 = quantile(sorted, 1 / 3), q2 = quantile(sorted, 2 / 3);
  cells.forEach((c) => (c.z = c.v < q1 ? 0 : c.v < q2 ? 1 : 2));
  const zones = [0, 1, 2].map((z) => { const cz = cells.filter((c) => c.z === z); return { z, n: cz.length, ha: cz.length * cell * cell / 1e4, mean: cz.length ? cz.reduce((a, c) => a + c.v, 0) / cz.length : 0 }; });
  const corners = (c) => [[c.x, c.y], [c.x + cell, c.y], [c.x + cell, c.y + cell], [c.x, c.y + cell]].map(([x, y]) => { const [lat, lon] = T.ll(x, y); return { lat, lon }; });
  // malla alineada a lat/lon (fila 0 = norte) para guardarla como mapa de zonas
  const [s0, w0] = T.ll(x0, y0), [n0, e0] = T.ll(x0 + nx * cell, y0 + ny * cell);
  const grid = { w: nx, h: ny, bounds: [[s0, w0], [n0, e0]], vals: gv, cls: Int8Array.from(gv, () => -1) };
  cells.forEach((c) => (grid.cls[c.k] = c.z));
  const cvPts = pts.length > 1500 ? pts.filter((_, i) => i % Math.ceil(pts.length / 1500) === 0) : pts; // validación cruzada en máx. 1500 puntos
  return { M, pts, cells, cell, q1, q2, zones, corners, grid, cv: idwLOOCV(cvPts), min: sorted[0], max: sorted.at(-1) };
}

/**
 * Importa puntos de un monitor de cosecha o de cualquier tabla con coordenadas.
 * Columnas reconocidas: lat/latitud/y, lon/longitud/x, y una de rendimiento (t/ha, kg/ha, yield, rend, valor).
 */
async function importYieldCSV(pid, lotID) {
  const { pickFiles, parseCSV, saveMany } = await import('./core.js');
  const [f] = await pickFiles('.csv,.txt'); if (!f) return;
  const rows = parseCSV(await f.text()); if (rows.length < 2) return toast('El archivo está vacío.');
  const H = rows[0].map((h) => h.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim());
  const find = (...ks) => H.findIndex((h) => ks.some((k) => h === k || h.startsWith(k)));
  const iLat = find('lat', 'latitud', 'y'), iLon = find('lon', 'lng', 'long', 'longitud', 'x'), iV = find('t_ha', 't/ha', 'kg_ha', 'kg/ha', 'yield', 'rend', 'produccion', 'valor', 'vry');
  if (iLat < 0 || iLon < 0 || iV < 0) return toast('Necesito columnas de latitud, longitud y rendimiento (t/ha o kg/ha).', 5000);
  const kgHa = /kg/.test(H[iV]), vals = rows.slice(1).map((r) => num(r[iV])).filter((v) => v > 0);
  const asT = !kgHa && vals.length && quantile([...vals].sort((a, b) => a - b), 0.5) < 100; // si la mediana es < 100 se asume t/ha
  const recs = [];
  for (const r of rows.slice(1)) {
    const lat = num(r[iLat]), lon = num(r[iLon]), v = num(r[iV]);
    if (!lat || !lon || !(v > 0) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    const h = defaults('harvest', pid); Object.assign(h, { lotID, product: 'Monitor de cosecha', amount: asT ? v * 1000 : v, unit: 'kg', unitKg: 1, areaM2: 10000, latitude: lat, longitude: lon, notes: 'Importado de ' + f.name });
    recs.push(h);
  }
  if (!recs.length) return toast('No encontré filas válidas.');
  await saveMany(recs); toast(`Importados ${recs.length} puntos (${asT ? 't/ha' : 'kg/ha'})`); location.reload();
}

export async function yieldView({ pid }) {
  const lots = list('lot', pid), all = list('harvest', pid).filter((h) => h.latitude && h.longitude && h.kg > 0);
  const lotSel = kv.get('yieldLot_' + pid) || '';
  const rows = lotSel ? all.filter((h) => h.lotID === lotSel) : all;
  const lp = lotPoly(lotSel);
  const S = rows.length >= 3 ? yieldSurface(rows, lp) : null;
  const st = S ? stats(S.pts.map((p) => p.v)) : null;
  const ZN = ['Baja', 'Media', 'Alta'];
  return {
    title: 'Mapa de rendimiento', back: `#/p/${pid}`,
    html: `<div class="toolbar"><select data-lot><option value="">Todos los lotes</option>${lots.map((l) => `<option value="${l.id}" ${l.id === lotSel ? 'selected' : ''}>${esc(l.name || 'Lote')}</option>`).join('')}</select><a class="btn primary" href="#/p/${pid}/e/harvest/nuevo">⚖️ Nuevo pesaje</a><a class="btn" href="#/p/${pid}/l/harvest">Ver pesajes</a><button class="btn" data-imp>📥 Importar datos de cosechadora (CSV)</button></div>
${S ? `<div class="kpis">${kpi('Pesajes', fmt0(st.n))}${kpi('Media', fmt(st.mean, S.M.dec) + ' ' + S.M.label)}${kpi('CV', fmt(st.cv, 1) + ' %', st.cv > 30 ? '<span class="orange">variabilidad alta: vale la pena manejar por zonas</span>' : 'variabilidad baja a media')}${kpi('Rango', `${fmt(st.min, S.M.dec)}–${fmt(st.max, S.M.dec)}`)}${kpi('Error de interpolación', S.cv ? fmt(S.cv.rmse, S.M.dec) : '—', 'RMSE validación cruzada')}${kpi('Total cosechado', fmt(rows.reduce((a, h) => a + h.kg, 0) / 1000, 3) + ' t')}</div>
<div class="map tall" data-map></div>
<div class="legend"><span>${fmt(S.min, S.M.dec)}</span><i style="background:linear-gradient(90deg,${ramp(0)},${ramp(0.5)},${ramp(1)})"></i><span>${fmt(S.max, S.M.dec)} ${S.M.label}</span></div>
<div class="seg"><button class="on" data-v="v">Rendimiento</button><button data-v="z">Zonas de manejo</button></div>
<div class="panel"><h3>Zonas de manejo (terciles)</h3><table class="tbl"><tr><th>Zona</th><th>Área</th><th>Media</th></tr>${S.zones.map((z) => `<tr><td><i class="sw" style="background:${ramp(z.z / 2)}"></i> ${ZN[z.z]}</td><td>${fmt(z.ha, 3)} ha</td><td>${fmt(z.mean, S.M.dec)} ${S.M.label}</td></tr>`).join('')}</table>
<p class="muted">Interpolación IDW (p = 2) en celdas de ${S.cell} m, recortada ${lp.length ? 'al lote' : 'a la envolvente de los pesajes'}. Métrica: ${S.M.label}${S.M.key === 'kg' ? ' (agrega el área o las plantas de cada pesaje para obtener t/ha o kg/planta comparables)' : ''}. Con pocos puntos el mapa es orientativo: apunta a 1 pesaje cada 0,1–0,25 ha y revisa el RMSE frente a la media.</p></div>
<div class="btns"><button class="btn" data-gj>GeoJSON de zonas</button><button class="btn" data-shp>Shapefile de zonas</button><button class="btn" data-csv>CSV de pesajes</button>${lotSel ? '<button class="btn primary" data-usez>Usar como zonas de manejo del lote</button>' : ''}</div>`
  : empty(`Se necesitan al menos 3 pesajes con GPS${lotSel ? ' en este lote' : ''} para el mapa (hay ${rows.length}). Registra cada pesaje donde se cosechó: sin señal también funciona.`)}`,
    mount(root) {
      on(root, '[data-lot]', 'change', (e, t) => { kv.set('yieldLot_' + pid, t.value); location.reload(); });
      on(root, '[data-imp]', 'click', () => importYieldCSV(pid, lotSel));
      if (!S) return;
      on(root, '[data-usez]', 'click', async () => {
        const { saveZoneMap } = await import('./views-sat.js');
        const lo = Math.min(...S.cells.map((c) => c.v)), hi = Math.max(...S.cells.map((c) => c.v));
        await saveZoneMap(pid, lotSel, S.grid, S.grid.vals, S.grid.cls, { source: 'rendimiento', label: `Rendimiento (${S.M.label}) ${new Date().getFullYear()}`, lo, hi: hi > lo ? hi : lo + 1, unit: S.M.label });
        toast('Zonas guardadas: úsalas para dosis variable y muestreo'); location.hash = `#/p/${pid}/sat/${lotSel}`;
      });
      const map = makeMap(root.querySelector('[data-map]'));
      if (lp.length) L.polygon(lp.map((p) => [p.lat, p.lon]), { color: '#ffd60a', weight: 2, fill: false }).addTo(map);
      const layer = L.layerGroup().addTo(map), span = (S.max - S.min) || 1;
      const paint = (mode) => { layer.clearLayers(); S.cells.forEach((c) => L.polygon(S.corners(c).map((p) => [p.lat, p.lon]), { stroke: false, fillColor: mode === 'z' ? ramp(c.z / 2) : ramp((c.v - S.min) / span), fillOpacity: 0.7 }).addTo(layer)); };
      paint('v');
      const pg = L.featureGroup().addTo(map);
      S.pts.forEach((p) => L.circleMarker([p.h.latitude, p.h.longitude], { radius: 4, color: '#000', weight: 1, fillColor: '#fff', fillOpacity: 1 }).bindPopup(`${fmt(p.v, S.M.dec)} ${S.M.label}<br>${fmt(p.h.kg, 1)} kg · ${dateStr(p.h.date)}${p.h.picker ? '<br>' + esc(p.h.picker) : ''}`).addTo(pg));
      setTimeout(() => { map.invalidateSize(); map.fitBounds(pg.getBounds().pad(0.2)); }, 150);
      on(root, '[data-v]', 'click', (e, b) => { root.querySelectorAll('[data-v]').forEach((x) => x.classList.toggle('on', x === b)); paint(b.dataset.v); });
      const ZN = ['Baja', 'Media', 'Alta'], feats = () => S.cells.map((c) => ({ pts: S.corners(c), props: { valor: +c.v.toFixed(3), zona: ZN[c.z] } }));
      on(root, '[data-gj]', 'click', () => download('rendimiento_zonas.geojson', geojson(feats().map((f) => { const r = f.pts.map((p) => [p.lon, p.lat]); r.push(r[0]); return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [r] }, properties: { ...f.props, unidad: S.M.label } }; })), 'application/geo+json'));
      on(root, '[data-shp]', 'click', () => download('rendimiento_zonas.zip', zip(shpPolygons('rendimiento_zonas', feats(), [{ name: 'valor', type: 'N', len: 12, dec: 3 }, { name: 'zona', type: 'C', len: 6 }])), 'application/zip'));
      on(root, '[data-csv]', 'click', () => download('pesajes.csv', toCSV([['fecha', 'lote', 'producto', 'cantidad', 'unidad', 'kg', 'area_m2', 'plantas', 'recolector', 'lat', 'lon', 'precision_m', S.M.label], ...rows.map((h) => [h.date.slice(0, 10), get(h.lotID)?.name || '', h.product, h.amount, h.unit, h.kg, h.areaM2, h.plants, h.picker, h.latitude, h.longitude, h.accuracyM, S.M.val(h).toFixed(3)])])));
    },
  };
}
