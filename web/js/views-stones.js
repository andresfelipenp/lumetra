// Piedras y obstáculos: detección de puntos calientes en fotos térmicas de dron (al atardecer la piedra guarda el calor
// y el suelo húmedo se enfría), revisión en el mapa, registro sin señal y ruta de recolección.
import { esc, fmt, fmt0, dateStr, toast, list, get, save, saveMany, defaults, toCSV, download, pickFiles, getGPS, kv } from './core.js';
import { kpi, empty, on, confirmBox } from './ui.js';
import { GeoMath } from './calc.js';
import { kml, shpPoints, zip } from './gis.js';
import { makeMap, locateControl } from './maps.js';
import { readPhotoMeta, hfovFrom35, pixelToGround } from './exif.js';

/**
 * Detección de manchas calientes:
 * 1) luminancia L (paleta «blanco caliente» o hierro; «negro caliente» se invierte),
 * 2) residuo = L − media local (ventana ≈ 3 m, imagen integral) para quitar gradientes del terreno,
 * 3) umbral: residuo > k·σ, con σ robusto = 1,4826·MAD del residuo,
 * 4) componentes conexas (8 vecinos) con diámetro equivalente entre dMin y dMax (m).
 */
export function detectHot(im, { gsd, k = 3, dMin = 0.12, dMax = 1.5, invert = false, border = 0.02 }) {
  const { width: w, height: h, data } = im, n = w * h, L = new Float32Array(n);
  for (let i = 0; i < n; i++) { const v = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]; L[i] = invert ? 255 - v : v; }
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) { let s = 0; for (let x = 0; x < w; x++) { s += L[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + s; } }
  const R = Math.max(7, Math.round(1.5 / gsd)), res = new Float32Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const x0 = Math.max(0, x - R), x1 = Math.min(w, x + R + 1), y0 = Math.max(0, y - R), y1 = Math.min(h, y + R + 1);
    const mean = (I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
    res[y * w + x] = L[y * w + x] - mean;
  }
  const smp = []; for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 50000))) smp.push(res[i]);
  smp.sort((a, b) => a - b); const med = smp[smp.length >> 1];
  const mad = smp.map((v) => Math.abs(v - med)).sort((a, b) => a - b)[smp.length >> 1];
  const sigma = Math.max(1, 1.4826 * mad), thr = med + k * sigma;
  const lab = new Int32Array(n), blobs = [], bx = Math.round(w * border), by = Math.round(h * border);
  for (let y = by; y < h - by; y++) for (let x = bx; x < w - bx; x++) {
    const s = y * w + x; if (lab[s] || res[s] <= thr) continue;
    const id = blobs.length + 1, st = [s]; lab[s] = id; let cnt = 0, sx = 0, sy = 0, sr = 0, mx = 0;
    while (st.length) {
      const q = st.pop(), qx = q % w, qy = (q - qx) / w; cnt++; sx += qx; sy += qy; sr += res[q]; mx = Math.max(mx, res[q]);
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const xx = qx + a, yy = qy + b; if (xx < bx || yy < by || xx >= w - bx || yy >= h - by) continue; const t = yy * w + xx; if (!lab[t] && res[t] > thr) { lab[t] = id; st.push(t); } }
    }
    const d = 2 * Math.sqrt(cnt / Math.PI) * gsd;
    blobs.push({ x: sx / cnt, y: sy / cnt, px: cnt, d, dL: sr / cnt, score: sr / cnt / sigma, peak: mx / sigma, ok: d >= dMin && d <= dMax });
  }
  return { blobs: blobs.filter((b) => b.ok), rejected: blobs.length - blobs.filter((b) => b.ok).length, sigma, R };
}

/** Ruta de recolección: vecino más cercano desde el inicio + mejora 2-opt (distancias en m). */
export function pickupRoute(pts, start) {
  if (!pts.length) return { order: [], dist: 0 };
  const D = (a, b) => GeoMath.distance(a, b), left = pts.map((_, i) => i), order = [];
  let cur = start || pts[0];
  while (left.length) { let bi = 0, bd = Infinity; left.forEach((i, k) => { const d = D(cur, pts[i]); if (d < bd) { bd = d; bi = k; } }); const i = left.splice(bi, 1)[0]; order.push(i); cur = pts[i]; }
  const P = (k) => (k < 0 ? start || pts[order[0]] : pts[order[k]]);
  for (let it = 0, imp = true; imp && it < 50; it++) {
    imp = false;
    for (let i = 0; i < order.length - 2; i++) for (let j = i + 2; j < order.length; j++) {
      const a = P(i - 1), b = P(i), c = P(j), d = j + 1 < order.length ? P(j + 1) : null;
      const before = D(a, b) + (d ? D(c, d) : 0), after = D(a, c) + (d ? D(b, d) : 0);
      if (after < before - 0.01) { order.splice(i, j - i + 1, ...order.slice(i, j + 1).reverse()); imp = true; }
    }
  }
  let dist = 0, c0 = start || pts[order[0]]; order.forEach((i) => { dist += D(c0, pts[i]); c0 = pts[i]; });
  return { order, dist };
}

/** Tipos de hallazgo térmico: el mismo motor de detección con parámetros propios. */
export const THERMAL = {
  piedra: { i: '🪨', l: 'Piedras', one: 'Piedra', pre: 'P', dMin: 0.12, dMax: 1.5, invert: false, k: 3.5, done: 'Recogida',
    tip: 'Vuela al atardecer o en la primera hora de la noche, con el suelo arado o húmedo: la tierra se enfría rápido y la piedra conserva el calor del día. 30–50 m de altura dan 4–8 cm por píxel en una térmica de 640 px.' },
  panel: { i: '☀️', l: 'Paneles solares', one: 'Falla de panel', pre: 'S', dMin: 0.08, dMax: 2.5, invert: false, k: 3, done: 'Reparada',
    tip: 'Vuela con sol pleno (irradiancia ≥ 600 W/m² en el plano del panel, como pide la IEC TS 62446-3), cielo despejado y poco viento, a 20–30 m. Celda o diodo con falla = punto caliente; un módulo entero caliente suele ser una cadena o conector abierto. Escribe la escala de temperatura de la foto para clasificar por ΔT.' },
  fuga: { i: '💧', l: 'Fugas y humedad', one: 'Zona húmeda', pre: 'F', dMin: 0.4, dMax: 25, invert: true, k: 3, done: 'Reparada',
    tip: 'Busca puntos fríos: el agua evapora y enfría el suelo. Vuela a media mañana o en la tarde, cuando el suelo seco ya se calentó, sobre tuberías, goteros, canales y reservorios.' },
  animal: { i: '🐄', l: 'Animales', one: 'Animal', pre: 'A', dMin: 0.3, dMax: 3, invert: false, k: 3.5, done: 'Revisado',
    tip: 'De noche o al amanecer el animal se ve mucho más caliente que el pasto. Sirve para contar ganado o ubicar animales perdidos; vuela alto (60–100 m) para cubrir más área.' },
};
/** Severidad orientativa para paneles por ΔT respecto a celdas vecinas (práctica usual de O&M; confírmala con la ficha del fabricante). */
export const panelSeverity = (dT) => (!(dT > 0) ? '' : dT < 10 ? 'Leve (< 10 °C)' : dT < 20 ? 'Moderada (10–20 °C)' : dT < 40 ? 'Grave (20–40 °C)' : 'Crítica (> 40 °C)');
const typeOf = (s) => s.type || 'piedra';
const stones = (pid, t) => list('stone', pid).filter((s) => !t || typeOf(s) === t);

export async function stonesView({ pid }) {
  const T = kv.get('thermType') || 'piedra', TY = THERMAL[T];
  const all = stones(pid, T), pend = all.filter((s) => !s.picked), lots = list('lot', pid);
  const trEv = T !== 'piedra' ? [] : list('track', pid).flatMap((t) => JSON.parse(t.eventsJSON || '[]').filter((e) => e.type === 'piedra').map((e) => ({ ...e, track: t.name })));
  return {
    title: 'Inspección térmica', back: `#/p/${pid}`,
    html: `<div class="chips">${Object.entries(THERMAL).map(([k, v]) => `<button class="chip ${k === T ? 'on' : ''}" data-ty="${k}">${v.i} ${v.l} <small>${stones(pid, k).length}</small></button>`).join('')}</div>
<div class="kpis">${kpi('Pendientes', fmt0(pend.length))}${kpi(TY.done + 's', fmt0(all.length - pend.length))}${T === 'piedra' ? kpi('Marcadas desde el tractor', fmt0(trEv.length)) : ''}${T === 'panel' ? kpi('Graves o críticas', fmt0(pend.filter((x) => x.deltaT >= 20).length)) : ''}</div>
<div class="map tall" data-map></div>
<div class="btns"><button class="btn primary" data-photos>🌡️ Analizar fotos térmicas del dron</button><button class="btn" data-here>📍 Marcar aquí (GPS)</button><button class="btn" data-route>🧭 Ruta para visitarlas</button></div>
<div class="panel" data-det hidden></div>
<details class="panel"><summary><b>Cómo volar: ${esc(TY.l.toLowerCase())}</b></summary><p class="muted">${esc(TY.tip)} Usa la paleta «blanco caliente» o «hierro», cámara recta hacia abajo (−90°) y altura constante. La app lee el GPS, la altura y el rumbo que guardan los drones DJI en cada foto; con otras cámaras escribe esos datos a mano. Los residuos de cosecha, animales y charcos tibios también calientan: revisa los candidatos antes de guardarlos.</p></details>
<h3>${esc(TY.l)} registrados</h3><div class="list" data-list>${all.length ? all.sort((a, b) => (a.picked - b.picked) || (b.deltaT || 0) - (a.deltaT || 0) || b.createdAt.localeCompare(a.createdAt)).map((s) => `<div class="item"><b>${s.picked ? '✅' : TY.i} ${esc(s.code || TY.one)} · ${s.sizeM ? '~' + fmt(s.sizeM, 2) + ' m' : ''}${s.deltaT ? ` · ΔT ${fmt(s.deltaT, 1)} °C` : ''}${s.severity ? ` · ${esc(s.severity)}` : ''}</b><small>${esc(s.source)} · ${dateStr(s.createdAt)}${s.lotID ? ' · ' + esc(get(s.lotID)?.name || '') : ''}</small><div class="btns"><button class="btn" data-pick="${s.id}">${s.picked ? 'Desmarcar' : TY.done}</button><button class="btn ghost" data-go="${s.latitude},${s.longitude}">Ver</button></div></div>`).join('') : empty('Aún no hay registros de este tipo.')}</div>
${all.length ? '<div class="btns"><button class="btn" data-kml>KML</button><button class="btn" data-shp>Shapefile</button><button class="btn" data-csv>CSV</button></div>' : ''}`,
    mount(root) {
      const $ = (s) => root.querySelector(s);
      const map = makeMap($('[data-map]')); locateControl(map);
      const g = L.featureGroup().addTo(map), cand = L.layerGroup().addTo(map), routeL = L.layerGroup().addTo(map);
      lots.forEach((l) => { const p = JSON.parse(l.boundaryJSON || '[]'); if (p.length >= 3) L.polygon(p, { color: '#ffd60a', weight: 2, fill: false }).addTo(g); });
      const icon = (t) => L.divIcon({ className: 'evicon', html: t, iconSize: [26, 26], iconAnchor: [13, 13] });
      all.forEach((s) => L.marker([s.latitude, s.longitude], { icon: icon(s.picked ? '✅' : TY.i) }).bindPopup(`${esc(s.code)}<br>${esc(s.source)}`).addTo(g));
      trEv.forEach((e) => L.marker([e.lat, e.lon], { icon: icon('⚠️') }).bindPopup(`Marcada desde el tractor<br>${esc(e.track)}`).addTo(g));
      setTimeout(() => { map.invalidateSize(); if (g.getLayers().length) map.fitBounds(g.getBounds().pad(0.15)); }, 120);
      const lotOf = (lat, lon) => lots.find((l) => { const p = JSON.parse(l.boundaryJSON || '[]').map(([a, b]) => ({ lat: a, lon: b })); return p.length >= 3 && GeoMath.contains(p, { lat, lon }); })?.id || '';
      const nextCode = (() => { let n = all.length; return () => TY.pre + String(++n).padStart(3, '0'); })();
      on(root, '[data-ty]', 'click', (e, b) => { kv.set('thermType', b.dataset.ty); location.reload(); });

      on(root, '[data-pick]', 'click', async (e, b) => { const s = structuredClone(get(b.dataset.pick)); s.picked = !s.picked; s.pickedAt = s.picked ? new Date().toISOString() : ''; await save(s); location.reload(); });
      on(root, '[data-go]', 'click', (e, b) => { const [a, c] = b.dataset.go.split(',').map(Number); map.setView([a, c], 20); window.scrollTo({ top: 0, behavior: 'smooth' }); });
      on(root, '[data-here]', 'click', async () => {
        try { const p = await getGPS(); const s = defaults('stone', pid); Object.assign(s, { type: T, code: nextCode(), latitude: p.lat, longitude: p.lon, source: `GPS del celular ±${Math.round(p.acc)} m`, lotID: lotOf(p.lat, p.lon) }); await save(s); toast(`${TY.one} marcada (se guarda sin señal)`); location.reload(); } catch (e) { toast(e.message); }
      });
      on(root, '[data-route]', 'click', async () => {
        const p = stones(pid, T).filter((s) => !s.picked).map((s) => ({ lat: s.latitude, lon: s.longitude, code: s.code }));
        if (!p.length) return toast('No hay pendientes de este tipo.');
        let start = null; try { const gp = await getGPS(8000); start = { lat: gp.lat, lon: gp.lon }; } catch {}
        const r = pickupRoute(p, start); routeL.clearLayers();
        const ll = (start ? [[start.lat, start.lon]] : []).concat(r.order.map((i) => [p[i].lat, p[i].lon]));
        L.polyline(ll, { color: '#0a84ff', weight: 4, dashArray: '8 6' }).addTo(routeL);
        r.order.forEach((i, k) => L.marker([p[i].lat, p[i].lon], { icon: icon(String(k + 1)) }).addTo(routeL));
        map.fitBounds(L.latLngBounds(ll).pad(0.15));
        toast(`Ruta de ${r.order.length} puntos: ${fmt(r.dist, 0)} m${start ? ' desde tu posición' : ''}`, 5000);
      });

      // ---- análisis de fotos térmicas ----
      let found = [];
      on(root, '[data-photos]', 'click', async () => {
        const files = await pickFiles('image/jpeg,image/png,.jpg,.jpeg,.png', true); if (!files.length) return;
        const box = $('[data-det]'); box.hidden = false; box.innerHTML = '<p class="muted">⏳ Leyendo fotos…</p>';
        const photos = [];
        for (const f of files) {
          const m = await readPhotoMeta(f), bmp = await createImageBitmap(f);
          const sc = Math.min(1, 1280 / bmp.width), w = Math.round(bmp.width * sc), h = Math.round(bmp.height * sc);
          const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const c = cv.getContext('2d', { willReadFrequently: true }); c.drawImage(bmp, 0, 0, w, h);
          photos.push({ f, m, cv, w, h, ow: bmp.width, oh: bmp.height });
        }
        const p0 = photos[0].m, need = photos.some((p) => !(p.m.lat && (p.m.relAlt > 0)));
        box.innerHTML = `<h3>${photos.length} foto${photos.length > 1 ? 's' : ''}</h3>
<p class="muted">${need ? '⚠️ Alguna foto no trae GPS o altura del dron: escribe los datos de vuelo (se usan para las que no los traen).' : '✅ GPS, altura y rumbo leídos de las fotos.'}${photos.some((p) => p.m.pitch !== undefined && Math.abs(p.m.pitch + 90) > 10) ? ' <span class="orange">Hay fotos inclinadas (cámara no a −90°): sus posiciones tendrán error.</span>' : ''}</p>
<div class="grid3"><label class="fld"><span>Altura sobre el suelo (m)</span><input type="number" step="any" data-alt value="${p0.relAlt || 40}"></label><label class="fld"><span>Campo de visión horizontal (°)</span><input type="number" step="any" data-hfov value="${p0.f35 ? fmt(hfovFrom35(p0.f35, photos[0].ow, photos[0].oh), 1).replace(',', '.') : 50}"></label><label class="fld"><span>Rumbo de la cámara (°)</span><input type="number" step="any" data-yaw value="${p0.yaw ?? 0}"></label>
<label class="fld"><span>Latitud del centro (si falta)</span><input type="number" step="any" data-lat value="${p0.lat || ''}"></label><label class="fld"><span>Longitud del centro (si falta)</span><input type="number" step="any" data-lon value="${p0.lon || ''}"></label>
<label class="fld"><span>Buscar</span><select data-pal><option value="0" ${TY.invert ? '' : 'selected'}>Puntos calientes (paleta blanco caliente / hierro)</option><option value="1" ${TY.invert ? 'selected' : ''}>Puntos fríos (o paleta negro caliente)</option></select></label>
<label class="fld"><span>Sensibilidad (k·σ, menor = más candidatos)</span><input type="range" min="2" max="6" step="0.5" value="${TY.k}" data-k></label><label class="fld"><span>Tamaño mínimo (m)</span><input type="number" step="any" data-dmin value="${TY.dMin}"></label><label class="fld"><span>Tamaño máximo (m)</span><input type="number" step="any" data-dmax value="${TY.dMax}"></label>
<label class="fld"><span>Escala de la foto: mínimo (°C, opcional)</span><input type="number" step="any" data-tmin placeholder="ej. 25"></label><label class="fld"><span>Escala de la foto: máximo (°C, opcional)</span><input type="number" step="any" data-tmax placeholder="ej. 75"></label></div>
<p class="muted">Con la escala (los grados que muestra la barra de la foto) la app estima ΔT = (brillo de la mancha − brillo del entorno) / 255 × (máx − mín). Es aproximado: para temperaturas exactas usa el software radiométrico del fabricante.</p>
<button class="btn primary" data-run>Detectar piedras</button><div data-res></div>`;
        const run = () => {
          const hf = +$('[data-hfov]').value, k = +$('[data-k]').value, inv = $('[data-pal]').value === '1', t0 = parseFloat($('[data-tmin]').value), t1 = parseFloat($('[data-tmax]').value), span = Number.isFinite(t0) && t1 > t0 ? t1 - t0 : 0;
          cand.clearLayers(); found = []; let rej = 0, html = '';
          photos.forEach((ph, pi) => {
            const meta = { lat: ph.m.lat || +$('[data-lat]').value, lon: ph.m.lon || +$('[data-lon]').value, alt: ph.m.relAlt > 0 ? ph.m.relAlt : +$('[data-alt]').value, yaw: ph.m.yaw ?? +$('[data-yaw]').value, hfov: ph.m.f35 ? hfovFrom35(ph.m.f35, ph.ow, ph.oh) : hf };
            if (!meta.lat || !meta.lon || !(meta.alt > 0)) { html += `<p class="red">${esc(ph.f.name)}: falta posición o altura.</p>`; return; }
            const gsd = pixelToGround(meta, ph.w, ph.h, 0, 0).gsd;
            const r = detectHot(ph.cv.getContext('2d').getImageData(0, 0, ph.w, ph.h), { gsd, k, dMin: +$('[data-dmin]').value, dMax: +$('[data-dmax]').value, invert: inv });
            rej += r.rejected;
            const ov = document.createElement('canvas'); ov.width = ph.w; ov.height = ph.h; const c = ov.getContext('2d'); c.drawImage(ph.cv, 0, 0); c.strokeStyle = '#00e5ff'; c.lineWidth = 2;
            r.blobs.forEach((b) => { const gp = pixelToGround(meta, ph.w, ph.h, b.x, b.y); found.push({ ...b, ...gp, dT: span ? b.dL / 255 * span : 0, photo: ph.f.name, use: true }); c.beginPath(); c.arc(b.x, b.y, Math.max(6, b.d / gsd), 0, 7); c.stroke(); });
            html += `<p><b>${esc(ph.f.name)}</b> · ${fmt(gsd * 100, 1)} cm/píxel · ${r.blobs.length} candidatos</p><img src="${ov.toDataURL('image/jpeg', 0.8)}" style="width:100%;border-radius:8px">`;
          });
          found.forEach((s, i) => L.circleMarker([s.lat, s.lon], { radius: 7, color: '#00e5ff', weight: 2, fillColor: '#ff9f0a', fillOpacity: 0.9 }).bindPopup(`Candidato ${i + 1}<br>~${fmt(s.d, 2)} m · contraste ${fmt(s.score, 1)}σ${s.dT ? ` · ΔT ≈ ${fmt(s.dT, 1)} °C` : ''}${T === 'panel' && s.dT ? '<br>' + panelSeverity(s.dT) : ''}<br><label><input type="checkbox" data-use="${i}" checked> guardar</label>`).addTo(cand));
          if (found.length) map.fitBounds(L.latLngBounds(found.map((s) => [s.lat, s.lon])).pad(0.3));
          $('[data-res]').innerHTML = `<div class="kpis">${kpi('Candidatos', fmt0(found.length))}${kpi('Descartados por tamaño', fmt0(rej))}</div>${html}${found.length ? `<p class="muted">Toca un candidato en el mapa para quitarlo si es un falso positivo. Precisión de la posición: la del GPS del dron (±1–3 m sin RTK).</p><div class="btns"><button class="btn primary" data-savec>Guardar ${found.length} (${esc(TY.l.toLowerCase())})</button></div>` : '<p class="muted">Sin candidatos: baja la sensibilidad o revisa la paleta.</p>'}`;
        };
        box.querySelector('[data-run]').onclick = run; run();
      });
      document.addEventListener('change', onUse);
      function onUse(e) { const i = e.target.dataset?.use; if (i !== undefined && found[i]) found[i].use = e.target.checked; }
      on(root, '[data-savec]', 'click', async () => {
        const sel = found.filter((s) => s.use); if (!sel.length) return toast('No hay candidatos seleccionados.');
        await saveMany(sel.map((s) => Object.assign(defaults('stone', pid), { type: T, code: nextCode(), latitude: s.lat, longitude: s.lon, sizeM: +s.d.toFixed(2), score: +s.score.toFixed(1), deltaT: s.dT ? +s.dT.toFixed(1) : 0, severity: T === 'panel' ? panelSeverity(s.dT) : '', source: 'Térmica de dron · ' + s.photo, lotID: lotOf(s.lat, s.lon) })));
        toast(`${sel.length} guardados`); location.reload();
      });
      const rows = () => stones(pid, T).map((s) => ({ lat: s.latitude, lon: s.longitude, props: { codigo: s.code, tipo: typeOf(s), estado: s.picked ? TY.done.toLowerCase() : 'pendiente', tam_m: s.sizeM || 0, dt_c: s.deltaT || 0 } }));
      const fname = 'termica_' + T;
      on(root, '[data-kml]', 'click', () => download(fname + '.kml', kml(TY.l, rows().map((r) => ({ name: r.props.codigo, lat: r.lat, lon: r.lon, props: r.props }))), 'application/vnd.google-earth.kml+xml'));
      on(root, '[data-shp]', 'click', () => download(fname + '.zip', zip(shpPoints(fname, rows(), [{ name: 'codigo', type: 'C', len: 10 }, { name: 'tipo', type: 'C', len: 8 }, { name: 'estado', type: 'C', len: 10 }, { name: 'tam_m', type: 'N', len: 8, dec: 2 }, { name: 'dt_c', type: 'N', len: 8, dec: 1 }])), 'application/zip'));
      on(root, '[data-csv]', 'click', () => download(fname + '.csv', toCSV([['codigo', 'tipo', 'estado', 'tam_m', 'dt_c', 'severidad', 'lat', 'lon', 'origen'], ...stones(pid, T).map((s) => [s.code, typeOf(s), s.picked ? TY.done.toLowerCase() : 'pendiente', s.sizeM || '', s.deltaT || '', s.severity || '', s.latitude, s.longitude, s.source])])));
      return () => document.removeEventListener('change', onUse);
    },
  };
}
