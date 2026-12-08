// Lumetra · Sol, sombras, viento y entorno del lote (reel «deja de usar solo Google Maps para analizar tu terreno»:
// recorrido solar tipo suncalc, sombras tipo shademap con el relieve real, viento tipo ventusky con rosa de vientos
// histórica, mapa abierto de OpenStreetMap y un análisis del sitio que junta todo).
import { esc, fmt, fmt0, dateStr, toast, list, get, save, defaults, kv, download, nowISO } from './core.js';
import { kpi, empty, card, lineChart, barChart } from './ui.js';
import { makeMap, locateControl } from './maps.js';
import { gridImage } from './zones.js';
import * as SO from './solar.js';

const TZ = -300; // Colombia, UTC−5 sin horario de verano
const lotPts = (l) => JSON.parse(l?.boundaryJSON || '[]'); // [[lat, lon]]
const lotsOk = (pid) => list('lot', pid).filter((l) => lotPts(l).length >= 3);
const centroid = (p) => [p.reduce((a, q) => a + q[0], 0) / p.length, p.reduce((a, q) => a + q[1], 0) / p.length];
const hhmm = (ms) => (ms == null ? '—' : new Date(ms + TZ * 6e4).toISOString().slice(11, 16));
const todayLocal = () => new Date(Date.now() + TZ * 6e4).toISOString().slice(0, 10);
const atLocal = (d, h) => Date.parse(d + 'T00:00:00Z') - TZ * 6e4 + h * 36e5;
const dest = ([la, lo], az, m) => [la + m * Math.cos(az * Math.PI / 180) / 110574, lo + m * Math.sin(az * Math.PI / 180) / (111320 * Math.cos(la * Math.PI / 180))];
const inRing = ([y, x], r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [yi, xi] = r[i], [yj, xj] = r[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; };
async function fetchT(url, opt = {}, ms = 45000, what = 'El servicio') {
  const ac = new AbortController(), to = setTimeout(() => ac.abort(), ms);
  try { const r = await fetch(url, { ...opt, signal: ac.signal }); if (!r.ok) throw new Error(`${what}: error ${r.status}`); return r; }
  catch (e) { throw new Error(ac.signal.aborted ? `${what} tardó más de ${Math.round(ms / 1000)} s: revisa la señal y vuelve a intentar.` : /error \d/.test(e.message) ? e.message : `Sin conexión: ${what.toLowerCase()} necesita señal la primera vez.`); }
  finally { clearTimeout(to); }
}
const errBox = (e, attr) => `<div class="err">Error: ${esc(e.message || e)} <button class="btn" ${attr}>Reintentar</button></div>`;

// ---------------- viento: Open-Meteo histórico (ERA5) ----------------
export async function windHistory(lat, lon, { refresh = false } = {}) {
  const key = `viento_${lat.toFixed(3)}_${lon.toFixed(3)}`, c = kv.get(key);
  if (c && !refresh && Date.now() - Date.parse(c.at) < 30 * 864e5) return c;
  const end = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10), start = new Date(Date.now() - 372 * 864e5).toISOString().slice(0, 10);
  const q = new URLSearchParams({ latitude: lat.toFixed(4), longitude: lon.toFixed(4), start_date: start, end_date: end, hourly: 'wind_speed_10m,wind_direction_10m,wind_gusts_10m', wind_speed_unit: 'ms', timezone: 'America/Bogota' });
  let r, last;
  for (let i = 0; i < 3; i++) { try { r = await fetchT('https://archive-api.open-meteo.com/v1/archive?' + q, {}, 60000, 'El histórico de viento'); break; } catch (e) { last = e; await new Promise((s) => setTimeout(s, 1500 * (i + 1))); } }
  if (!r) throw last;
  const j = await r.json(), H = j.hourly || {};
  if (!H.time?.length) throw new Error('El histórico de viento llegó vacío.');
  const out = { at: nowISO(), start, end, time: H.time, v: H.wind_speed_10m, d: H.wind_direction_10m, g: H.wind_gusts_10m };
  kv.set(key, out); return out;
}
// ---------------- entorno: OpenStreetMap por Overpass ----------------
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
export async function osmAround(center, radKm, { refresh = false } = {}) {
  const key = `osm_${center[0].toFixed(4)}_${center[1].toFixed(4)}_${radKm}`, c = kv.get(key);
  if (c && !refresh) return c;
  const dLa = radKm * 1000 / 110574, dLo = radKm * 1000 / (111320 * Math.cos(center[0] * Math.PI / 180));
  const body = 'data=' + encodeURIComponent(SO.overpassQuery([center[0] - dLa, center[1] - dLo, center[0] + dLa, center[1] + dLo]));
  let last;
  for (let pass = 0; pass < 2; pass++) for (const u of OVERPASS) { // los servidores públicos dan 429/504 cuando están llenos: dos vueltas
    try { const r = await fetchT(u, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body }, 75000, 'OpenStreetMap'); const j = await r.json(); const out = { at: nowISO(), radKm, elements: j.elements || [] }; kv.set(key, out); return out; }
    catch (e) { last = e; if (pass || u !== OVERPASS.at(-1)) await new Promise((s) => setTimeout(s, 2500)); }
  }
  if (radKm > 2) { const o = await osmAround(center, 2, { refresh }); return { ...o, reducido: radKm }; }
  throw last;
}

const COL = { vias: '#e85d04', agua: '#1e90ff', poblados: '#c9184a', construcciones: '#6c757d', energia: '#ffd60a', servicios: '#9d4edd', uso: '#52b788' };
const NOMBRE = { vias: 'Vías', agua: 'Agua', poblados: 'Poblados', construcciones: 'Construcciones', energia: 'Energía', servicios: 'Servicios', uso: 'Uso del suelo' };

/** Rosa de vientos en SVG. */
function roseSVG(R) {
  const S = 300, c = S / 2, maxT = Math.max(...R.tot, 1e-9), cols = ['#bde0fe', '#74c0fc', '#339af0', '#1c7ed6', '#0b3d91'];
  const wedge = (s, r0, r1) => { const a0 = (s * 22.5 - 10) * Math.PI / 180, a1 = (s * 22.5 + 10) * Math.PI / 180, P = (r, a) => `${(c + r * Math.sin(a)).toFixed(1)},${(c - r * Math.cos(a)).toFixed(1)}`; return `M${P(r0, a0)} L${P(r1, a0)} A${r1},${r1} 0 0 1 ${P(r1, a1)} L${P(r0, a1)} A${r0},${r0} 0 0 0 ${P(r0, a0)}Z`; };
  let paths = '';
  R.pct.forEach((row, s) => { let acc = 0; row.forEach((p, b) => { if (p <= 0) return; const r0 = 12 + acc / maxT * (c - 34), r1 = 12 + (acc + p) / maxT * (c - 34); paths += `<path d="${wedge(s, r0, r1)}" fill="${cols[b]}" stroke="#fff" stroke-width=".5"/>`; acc += p; }); });
  const rings = [0.25, 0.5, 0.75, 1].map((f) => `<circle cx="${c}" cy="${c}" r="${12 + f * (c - 34)}" fill="none" class="grid"/><text x="${c + 3}" y="${c - 12 - f * (c - 34) + 10}" font-size="9">${fmt(f * maxT, 0)} %</text>`).join('');
  const lab = ['N', 'E', 'S', 'O'].map((t, i) => `<text x="${c + (c - 12) * Math.sin(i * Math.PI / 2)}" y="${c - (c - 12) * Math.cos(i * Math.PI / 2) + 4}" text-anchor="middle" font-weight="700">${t}</text>`).join('');
  const leg = R.bins.map((b, i) => `${i ? R.bins[i - 1] : R.bins[0] > 0.5 ? '0,5' : 0}–${b}`).concat(`> ${R.bins.at(-1)}`).map((t, i) => `<span><i class="sw" style="background:${cols[i]}"></i>${t} m/s</span>`).join(' ');
  return `<svg class="chart rose" viewBox="0 0 ${S} ${S}" style="max-width:320px">${rings}${paths}<circle cx="${c}" cy="${c}" r="12" fill="#fff" stroke="#999"/><text x="${c}" y="${c + 3}" text-anchor="middle" font-size="8">${fmt(R.calmPct, 0)}%</text>${lab}</svg><p class="muted small">${leg} · en el centro, % de calmas (&lt; 0,5 m/s). Cada pétalo dice <b>de dónde viene</b> el viento.</p>`;
}

export async function entornoView({ pid, lid }) {
  if (!lid) {
    const lots = lotsOk(pid);
    return { title: '☀️ Sol, viento y entorno', back: `#/p/${pid}`, html: `<p class="muted">Recorrido del sol, sombras del relieve, rosa de vientos de 12 meses, vías, agua y poblados de OpenStreetMap, y un análisis del sitio para cada lote.</p><div class="cards">${lots.map((l) => card(`#/p/${pid}/entorno/${l.id}`, '☀️', l.name || 'Lote', `${esc(l.crop || '')} · ${fmt(l.areaHa, 2)} ha`)).join('') || empty('Dibuja primero el borde de un lote.')}</div>` };
  }
  const lot = get(lid); if (!lot) return { title: 'Lote', html: empty('No encontré el lote.') };
  const pts = lotPts(lot), C = centroid(pts), d0 = kv.get('entorno_fecha') || todayLocal();
  const saved = list('entorno', pid).filter((r) => r.lotID === lid).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  return {
    title: `☀️ Sol y entorno · ${lot.name || 'Lote'}`, back: `#/p/${pid}/lote/${lid}`,
    html: `<div class="seg" data-tabs><button class="on" data-tab="sol">☀️ Sol</button><button data-tab="sombra">🌗 Sombras</button><button data-tab="viento">🌬️ Viento</button><button data-tab="entorno">🗺️ Entorno</button><button data-tab="informe">📋 Análisis</button></div>
<div class="mapbox" data-map style="height:320px"></div>
<div class="two"><label class="fld"><span>Fecha</span><input type="date" data-date value="${d0}"></label><label class="fld"><span>Hora: <b data-hl></b></span><input type="range" min="5" max="19" step="0.25" value="${kv.get('entorno_hora') ?? 9}" data-hour></label></div>
<section data-p="sol"><div data-out="sol"></div></section>
<section data-p="sombra" hidden><p class="muted">Sombras reales del relieve (Copernicus GLO-30, 30 m) alrededor del lote. Árboles y casas no están en el modelo: para eso usa un DEM de dron en el SIG.</p><div class="btns"><button class="btn primary" data-sh>Sombras a esta hora</button><button class="btn" data-shd>Horas de sol del día</button></div><div data-out="sombra"></div></section>
<section data-p="viento" hidden><p class="muted">Viento horario de los últimos 12 meses (reanálisis ERA5 por Open-Meteo, 10 m de altura). Sirve para orientar barreras rompevientos, planear fumigaciones y ubicar el secadero o la compostera.</p><button class="btn primary" data-wind>Rosa de vientos del lote</button><div data-out="viento"></div></section>
<section data-p="entorno" hidden><p class="muted">Mapa abierto (OpenStreetMap): vías, quebradas y ríos, poblados, construcciones, redes eléctricas y servicios cerca del lote, con la distancia a cada uno.</p><div class="two"><label class="fld"><span>Radio alrededor</span><select data-rad><option value="1">1 km</option><option value="2" selected>2 km</option><option value="5">5 km</option></select></label><button class="btn primary" data-osm>Buscar en OpenStreetMap</button></div><div data-out="entorno"></div></section>
<section data-p="informe" hidden><p class="muted">Junta lo que ya calculaste (sol, sombras, viento y entorno) en un análisis del sitio con recomendaciones. Lo que falte se calcula solo.</p><button class="btn primary" data-inf>Hacer el análisis del sitio</button><div data-out="informe"></div>
${saved.length ? `<h3>Guardados</h3><ul class="list">${saved.map((r) => `<li><b>${dateStr(r.date)}</b> · ${esc(r.summary || '')}</li>`).join('')}</ul>` : ''}</section>`,
    mount(root) {
      const $ = (s) => root.querySelector(s), out = (k) => root.querySelector(`[data-out="${k}"]`);
      const map = makeMap($('[data-map]')); locateControl(map);
      const poly = L.polygon(pts, { color: '#ffd60a', weight: 2, fillOpacity: 0.05 }).addTo(map);
      setTimeout(() => map.fitBounds(poly.getBounds().pad(0.6)), 100);
      const sunLayer = L.layerGroup().addTo(map), ovl = L.layerGroup().addTo(map), osmLayer = L.layerGroup().addTo(map);
      const st = { sh: null, hours: null, wind: null, osm: null };
      const date = () => $('[data-date]').value || todayLocal(), hour = () => +$('[data-hour]').value;
      const radius = () => { const b = poly.getBounds(); return Math.max(120, 0.75 * map.distance(b.getSouthWest(), b.getNorthEast())); };

      // ---------- Sol ----------
      function drawSun() {
        const t = atLocal(date(), hour()), T = SO.sunTimes(t, C[0], C[1], TZ), P = SO.sunPosition(t, C[0], C[1]), path = SO.sunPath(t, C[0], C[1], 10, TZ), R = radius();
        $('[data-hl]').textContent = hhmm(t);
        sunLayer.clearLayers();
        L.polyline(path.map((p) => dest(C, p.az, R * Math.cos(Math.max(0, p.alt) * Math.PI / 180))), { color: '#f59f00', weight: 4, opacity: 0.9 }).addTo(sunLayer);
        if (T.rise) { L.polyline([C, dest(C, SO.sunPosition(T.rise, C[0], C[1]).az, R)], { color: '#ffd43b', weight: 3 }).bindTooltip('Amanecer ' + hhmm(T.rise)).addTo(sunLayer); L.polyline([C, dest(C, SO.sunPosition(T.set, C[0], C[1]).az, R)], { color: '#e8590c', weight: 3 }).bindTooltip('Atardecer ' + hhmm(T.set)).addTo(sunLayer); }
        if (P.alt > 0) { const sp = dest(C, P.az, R * Math.cos(P.alt * Math.PI / 180)); L.polyline([C, sp], { color: '#d00000', weight: 3, dashArray: '6 4' }).addTo(sunLayer); L.circleMarker(sp, { radius: 9, color: '#d00000', fillColor: '#ffd60a', fillOpacity: 1 }).bindTooltip(`Sol ${hhmm(t)}`).addTo(sunLayer); L.polyline([C, dest(C, (P.az + 180) % 360, Math.min(R, 10 / Math.tan(P.alt * Math.PI / 180)))], { color: '#222', weight: 5, opacity: 0.6 }).bindTooltip('Sombra de un poste de 10 m').addTo(sunLayer); }
        const yr = Array.from({ length: 12 }, (_, m) => { const tt = Date.UTC(+date().slice(0, 4), m, 15, 17); const s = SO.sunTimes(tt, C[0], C[1], TZ); return [m + 1, s.dayH, s.noonAlt]; });
        const shadow10 = P.alt > 0 ? 10 / Math.tan(P.alt * Math.PI / 180) : Infinity;
        out('sol').innerHTML = `<div class="kpis">${kpi('Amanecer', hhmm(T.rise), 'azimut ' + (T.rise ? fmt0(SO.sunPosition(T.rise, C[0], C[1]).az) + '° ' + SO.rumbo(SO.sunPosition(T.rise, C[0], C[1]).az) : ''))}${kpi('Atardecer', hhmm(T.set), T.set ? 'azimut ' + fmt0(SO.sunPosition(T.set, C[0], C[1]).az) + '° ' + SO.rumbo(SO.sunPosition(T.set, C[0], C[1]).az) : '')}${kpi('Horas de luz', fmt(T.dayH, 2) + ' h', 'mediodía solar ' + hhmm(T.noon))}${kpi('Sol al mediodía', fmt(T.noonAlt, 1) + '°', T.noonAlt > 0 ? 'por el ' + (SO.sunPosition(T.noon, C[0], C[1]).az > 90 && SO.sunPosition(T.noon, C[0], C[1]).az < 270 ? 'sur' : 'norte') : '')}${kpi('Sol a las ' + hhmm(t), P.alt > 0 ? `${fmt(P.alt, 1)}° de altura` : 'bajo el horizonte', P.alt > 0 ? `azimut ${fmt0(P.az)}° (${SO.rumbo(P.az)}) · sombra de 10 m: ${fmt(shadow10, 1)} m` : '')}${kpi('Radiación fuera de la atmósfera', fmt(SO.raDaily(t, C[0]), 1) + ' MJ/m²', 'Ra (FAO-56)')}</div>
<p class="muted">Mapa: arco naranja = recorrido del sol hoy (más cerca del centro = más alto) · amarillo = amanecer · rojo oscuro = atardecer · punto = sol a la hora elegida · línea negra = sombra de un poste de 10 m.</p>
<h3>Durante el año</h3>${lineChart([{ name: 'Horas de luz', color: '#f59f00', pts: yr.map((r) => [r[0], r[1]]), dots: true }], { h: 150, yLabel: 'horas de luz por mes', xFmt: (m) => ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'][m - 1] })}
${lineChart([{ name: 'Altura al mediodía', color: '#d00000', pts: yr.map((r) => [r[0], r[2]]), dots: true }], { h: 150, yLabel: 'altura del sol al mediodía (°)', xFmt: (m) => ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'][m - 1] })}
<p><b>Surcos:</b> ${esc(SO.rowAdvice(C[0]))}</p>`;
      }
      // ---------- Sombras ----------
      let terrain = null;
      async function getTerrain() { if (terrain) return terrain; const { loadTerrain } = await import('./views-gemelo.js'); const G = await loadTerrain(lot, 1, 'glo30'); const { cellMeters } = await import('./gemelo.js'); terrain = { G, ...cellMeters(G) }; return terrain; }
      const lotMask = (G) => { const m = new Uint8Array(G.w * G.h); for (let i = 0; i < G.h; i++) for (let j = 0; j < G.w; j++) if (inRing([G.oy - (i + 0.5) * G.py, G.ox + (j + 0.5) * G.px], pts)) m[i * G.w + j] = 1; return m; };
      const bounds = (G) => [[G.oy - G.h * G.py, G.ox], [G.oy, G.ox + G.w * G.px]];
      async function doShadow() {
        const o = out('sombra'); o.innerHTML = '<p class="muted">Bajando el relieve y calculando…</p>';
        try {
          const { G, dx, dy } = await getTerrain(), t = atLocal(date(), hour()), P = SO.sunPosition(t, C[0], C[1]);
          const m = SO.shadowMask(G.Z, G.w, G.h, dx, dy, P.az, P.alt), LM = lotMask(G); let n = 0, s = 0, s2 = 0, nAll = 0, sAll = 0;
          for (let k = 0; k < m.length; k++) { if (Number.isFinite(G.Z[k])) { nAll++; if (m[k]) sAll++; } if (LM[k]) { n++; if (m[k] === 1) s++; else if (m[k] === 2) s2++; } }
          ovl.clearLayers(); L.imageOverlay(gridImage(G, (k) => (m[k] === 1 ? [20, 20, 60, 170] : m[k] === 2 ? [60, 60, 90, 110] : null)), bounds(G), { opacity: 0.9 }).addTo(ovl);
          st.sh = { at: hhmm(t), pct: n ? 100 * (s + s2) / n : 0, alt: P.alt };
          o.innerHTML = `<div class="kpis">${kpi('Lote en sombra a las ' + hhmm(t), P.alt > 0 ? fmt(n ? 100 * (s + s2) / n : 0, 0) + ' %' : 'de noche', P.alt > 0 ? `${fmt(n ? 100 * s / n : 0, 0)} % por montañas · ${fmt(n ? 100 * s2 / n : 0, 0)} % ladera de espaldas` : '')}${kpi('Zona alrededor en sombra', fmt(nAll ? 100 * sAll / nAll : 0, 0) + ' %', `${fmt0(G.w * dx / 1000 * 1000)} × ${fmt0(G.h * dy)} m`)}${kpi('Sol', P.alt > 0 ? `${fmt(P.alt, 1)}° · ${fmt0(P.az)}° ${SO.rumbo(P.az)}` : 'bajo el horizonte')}</div><p class="muted">Azul oscuro: sombra que proyecta el relieve · gris azulado: ladera que da la espalda al sol. Mueve la hora y vuelve a tocar «Sombras a esta hora». ${terrain.G.cached ? 'Relieve guardado en el teléfono (funciona sin señal).' : ''}</p>`;
        } catch (e) { o.innerHTML = errBox(e, 'data-sh'); }
      }
      async function doHours() {
        const o = out('sombra'); o.innerHTML = '<p class="muted">Calculando el sol cada 20 minutos del día…</p>';
        try {
          const { G, dx, dy } = await getTerrain(), t = atLocal(date(), 12);
          const R = SO.sunHours(G.Z, G.w, G.h, dx, dy, t, C[0], C[1], { stepMin: 20, tzMin: TZ }), LM = lotMask(G);
          let n = 0, sum = 0, lo = 0, mn = Infinity, mx = -Infinity;
          for (let k = 0; k < R.H.length; k++) if (LM[k]) { n++; sum += R.H[k]; if (R.H[k] < 0.8 * R.possible) lo++; mn = Math.min(mn, R.H[k]); mx = Math.max(mx, R.H[k]); }
          const ramp = (f) => { f = Math.max(0, Math.min(1, f)); return [Math.round(30 + 225 * f), Math.round(30 + 190 * f), Math.round(90 - 70 * f), 190]; };
          ovl.clearLayers(); L.imageOverlay(gridImage(G, (k) => (Number.isFinite(G.Z[k]) ? ramp(R.H[k] / Math.max(R.possible, 1e-9)) : null)), bounds(G), { opacity: 0.85 }).addTo(ovl);
          st.hours = { date: date(), mean: n ? sum / n : NaN, possible: R.possible, lowPct: n ? 100 * lo / n : 0, min: mn, max: mx };
          o.innerHTML = `<div class="kpis">${kpi('Sol directo en el lote', fmt(st.hours.mean, 1) + ' h', `de ${fmt(R.possible, 1)} h posibles el ${dateStr(date() + 'T12:00:00')}`)}${kpi('Rango dentro del lote', `${fmt(mn, 1)} – ${fmt(mx, 1)} h`)}${kpi('Lote con < 80 % del sol', fmt(st.hours.lowPct, 0) + ' %', st.hours.lowPct > 20 ? '<span class="orange">las montañas le quitan sol</span>' : 'casi sin sombra del relieve')}</div><p class="muted">Amarillo = todo el sol del día · azul = poca luz directa (sombra de montañas o ladera de espaldas al sol). Cultivos de sol pleno (maíz, arroz, frutales) prefieren las zonas amarillas; café y cacao toleran las de media sombra.</p>`;
        } catch (e) { o.innerHTML = errBox(e, 'data-shd'); }
      }
      // ---------- Viento ----------
      async function doWind(refresh = false) {
        const o = out('viento'); o.innerHTML = '<p class="muted">Bajando 12 meses de viento hora por hora…</p>';
        try {
          const W = await windHistory(C[0], C[1], { refresh }), R = SO.windRose(W.d, W.v, { calm: 0.5, bins: [2, 4, 6, 8] });
          const byH = Array.from({ length: 24 }, () => [0, 0]); W.time.forEach((t, k) => { const h = +t.slice(11, 13), v = W.v[k]; if (!Number.isFinite(v)) return; byH[h][1]++; if (v >= 0.8 && v <= 3.3) byH[h][0]++; });
          const okH = byH.map((r, h) => [h, r[1] ? 100 * r[0] / r[1] : 0]), best = okH.filter((r) => r[0] >= 5 && r[0] <= 18).sort((a, b) => b[1] - a[1]).slice(0, 3).map((r) => r[0]).sort((a, b) => a - b);
          const strong = W.v.filter((v) => v > 4.2).length / Math.max(1, R.n) * 100, gmax = Math.max(...(W.g || []).filter(Number.isFinite));
          const months = Array.from({ length: 12 }, (_, m) => { const ii = W.time.map((t, k) => (+t.slice(5, 7) === m + 1 ? k : -1)).filter((k) => k >= 0); const r = SO.windRose(ii.map((k) => W.d[k]), ii.map((k) => W.v[k])); return [['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'][m], r.meanV, SO.RUMBOS[r.prevail]]; });
          st.wind = { prevail: SO.RUMBOS[R.prevail], prevailDeg: R.prevailDeg, pct: R.tot[R.prevail], meanV: R.meanV, calm: R.calmPct, strong, best, barrier: SO.barrierBearing(R.prevailDeg), n: R.n };
          ovl.clearLayers(); const L0 = radius(); L.polyline([dest(C, R.prevailDeg, L0), C], { color: '#1c7ed6', weight: 5 }).bindTooltip(`Viento dominante del ${st.wind.prevail}`).addTo(ovl); L.circleMarker(dest(C, R.prevailDeg, L0), { radius: 7, color: '#1c7ed6', fillOpacity: 1 }).addTo(ovl);
          const bb = st.wind.barrier; L.polyline([dest(C, bb, L0 * 0.8), dest(C, (bb + 180) % 360, L0 * 0.8)], { color: '#2b8a3e', weight: 6, dashArray: '2 8' }).bindTooltip('Barrera rompevientos sugerida').addTo(ovl);
          o.innerHTML = `<div class="kpis">${kpi('Viento dominante', `del ${st.wind.prevail}`, `${fmt(st.wind.pct, 0)} % de las horas · ${fmt0(R.prevailDeg)}°`)}${kpi('Velocidad media', fmt(R.meanV, 1) + ' m/s', fmt(R.meanV * 3.6, 0) + ' km/h')}${kpi('Calmas', fmt(R.calmPct, 0) + ' %', '< 0,5 m/s')}${kpi('Horas con > 15 km/h', fmt(strong, 0) + ' %', Number.isFinite(gmax) ? `ráfaga máx. ${fmt0(gmax * 3.6)} km/h` : '')}</div>
<div class="center">${roseSVG(R)}</div>
<h3>Mejor hora para fumigar</h3><p class="muted">% de días con viento entre 3 y 12 km/h (sin calma que deje la deriva suspendida, sin viento que la arrastre) a cada hora. Mejores horas: <b>${best.map((h) => h + ':00').join(', ') || '—'}</b>.</p>${barChart(okH.filter((r) => r[0] >= 5 && r[0] <= 18).map((r) => [r[0] + 'h', r[1], best.includes(r[0]) ? '#2b8a3e' : undefined]), { h: 150, fmtV: (v) => fmt0(v) })}
<h3>Por mes</h3><table class="tbl"><tr><th>Mes</th><th>Media</th><th>Dominante</th></tr>${months.map((r) => `<tr><td>${r[0]}</td><td>${fmt(r[1], 1)} m/s</td><td>${r[2]}</td></tr>`).join('')}</table>
<p><b>Barrera rompevientos:</b> siémbrala en línea ${fmt0(bb)}°–${fmt0(bb + 180)}° (perpendicular al viento del ${st.wind.prevail}) en el borde ${st.wind.prevail} del lote; protege unas 10 a 15 veces su altura a sotavento. <b>Secadero, compostera y corrales:</b> a sotavento (lado ${SO.rumbo((R.prevailDeg + 180) % 360)}) de la casa.</p>
<p class="muted">Datos: ${W.start} a ${W.end}, ${fmt0(R.n)} horas (ERA5, ~25 km de celda: en cañones y laderas el viento local puede cambiar). <button class="btn small" data-windr>Actualizar</button></p>`;
        } catch (e) { o.innerHTML = errBox(e, 'data-wind'); }
      }
      // ---------- Entorno ----------
      async function doOsm(refresh = false) {
        const o = out('entorno'), rad = +$('[data-rad]').value || 2; o.innerHTML = '<p class="muted">Consultando OpenStreetMap…</p>';
        try {
          const D = await osmAround(C, rad, { refresh }), S = SO.osmSummary(D.elements, C), rad2 = D.radKm;
          osmLayer.clearLayers();
          for (const f of S.feats) {
            if (f.layer === 'uso') continue;
            const style = { color: COL[f.layer], weight: f.layer === 'vias' ? (f.paved ? 4 : 2) : f.layer === 'agua' ? 3 : 1, fillOpacity: 0.35 };
            const tip = `${f.label}${f.name ? ' · ' + f.name : ''} · ${f.d < 1000 ? fmt0(f.d) + ' m' : fmt(f.d / 1000, 1) + ' km'}`;
            (f.geom.length === 1 ? L.circleMarker(f.geom[0], { radius: 6, ...style, fillOpacity: 0.9 }) : f.closed && f.layer !== 'vias' ? L.polygon(f.geom, style) : L.polyline(f.geom, style)).bindTooltip(tip).addTo(osmLayer);
          }
          st.osm = { rad: rad2, via: S.via && { label: S.via.label, name: S.via.name, d: S.via.d }, viaPav: S.viaPav && { label: S.viaPav.label, name: S.viaPav.name, d: S.viaPav.d }, agua: S.agua && { label: S.agua.label, name: S.agua.name, d: S.agua.d }, poblado: S.poblado && { label: S.poblado.label, name: S.poblado.name, d: S.poblado.d }, energia: S.energia && { d: S.energia.d }, servicio: S.servicio && { label: S.servicio.label, name: S.servicio.name, d: S.servicio.d }, nConstr: S.nConstr, kmVias: S.kmVias, n: S.feats.length };
          const dd = (x) => (x ? (x.d < 1000 ? fmt0(x.d) + ' m' : fmt(x.d / 1000, 1) + ' km') : `> ${rad2} km`), nm = (x) => (x ? esc(x.label + (x.name ? ' · ' + x.name : '')) : 'no hay en el radio');
          const counts = {}; S.feats.forEach((f) => { counts[f.layer] = (counts[f.layer] || 0) + 1; });
          o.innerHTML = `<div class="kpis">${kpi('Vía más cercana', dd(S.via), nm(S.via))}${kpi('Vía pavimentada', dd(S.viaPav), nm(S.viaPav))}${kpi('Agua más cercana', dd(S.agua), nm(S.agua))}${kpi('Poblado', dd(S.poblado), nm(S.poblado))}${kpi('Red eléctrica', dd(S.energia))}${kpi('Servicio', dd(S.servicio), nm(S.servicio))}</div>
<p class="muted">${Object.entries(counts).map(([k, v]) => `<span><i class="sw" style="background:${COL[k]}"></i>${NOMBRE[k]} ${v}</span>`).join(' · ')} · ${fmt(S.kmVias, 1)} km de vías en ${rad2} km a la redonda. Distancias en línea recta desde el centro del lote.</p>
<div class="btns"><button class="btn" data-osmsig>➕ Agregar al SIG</button><button class="btn" data-osmgj>⬇️ GeoJSON</button><button class="btn small" data-osmr>Actualizar</button></div>
${D.reducido ? `<p class="orange">OpenStreetMap estaba saturado con ${D.reducido} km: se muestra el entorno de ${rad2} km.</p>` : ''}<p class="muted small">© colaboradores de OpenStreetMap (ODbL). En zonas rurales de Colombia faltan carreteables y quebradas: lo que no aparezca puedes digitalizarlo en el SIG.</p>`;
          st.osmFeats = S.feats;
        } catch (e) { o.innerHTML = errBox(e, 'data-osm'); }
      }
      // ---------- Análisis ----------
      async function doInforme() {
        const o = out('informe'); o.innerHTML = '<p class="muted">Juntando sol, sombras, viento y entorno…</p>';
        const fallas = [];
        if (!st.hours) await doHours().catch(() => {}); if (!st.hours) fallas.push('sombras (relieve)');
        if (!st.wind) await doWind().catch(() => {}); if (!st.wind) fallas.push('viento');
        if (!st.osm) await doOsm().catch(() => {}); if (!st.osm) fallas.push('entorno');
        const T = SO.sunTimes(atLocal(date(), 12), C[0], C[1], TZ), rec = [];
        const lines = [`Lote ${lot.name || ''} (${fmt(lot.areaHa, 2)} ha), centro ${C[0].toFixed(5)}, ${C[1].toFixed(5)}. Fecha de análisis ${dateStr(date() + 'T12:00:00')}.`];
        lines.push(`Sol: amanece ${hhmm(T.rise)} y se oculta ${hhmm(T.set)} (${fmt(T.dayH, 1)} h de luz); al mediodía el sol sube a ${fmt(T.noonAlt, 0)}°.`);
        if (st.hours) { lines.push(`Sombras del relieve: el lote recibe en promedio ${fmt(st.hours.mean, 1)} h de sol directo de ${fmt(st.hours.possible, 1)} posibles; ${fmt(st.hours.lowPct, 0)} % del lote recibe menos del 80 %.`); if (st.hours.lowPct > 20) rec.push('Parte del lote pierde sol por las montañas: deja esas zonas para cultivos de media sombra (café, cacao) o pastos, y no pongas allí el secadero solar.'); }
        if (st.wind) { lines.push(`Viento: dominante del ${st.wind.prevail} (${fmt(st.wind.pct, 0)} % de las horas), media ${fmt(st.wind.meanV * 3.6, 0)} km/h, ${fmt(st.wind.calm, 0)} % de calmas, ${fmt(st.wind.strong, 0)} % de horas con más de 15 km/h.`); rec.push(`Fumiga preferiblemente a las ${st.wind.best.map((h) => h + ':00').join(', ')} y empieza por el lado ${st.wind.prevail} del lote (el viento se lleva la deriva hacia lo ya aplicado).`); if (st.wind.strong > 15) rec.push(`Viento fuerte frecuente: barrera rompevientos en el borde ${st.wind.prevail}, en línea ${fmt0(st.wind.barrier)}°.`); }
        if (st.osm) { const x = st.osm; lines.push(`Entorno (OpenStreetMap, ${x.rad} km): vía más cercana ${x.via ? fmt0(x.via.d) + ' m (' + x.via.label + ')' : 'no registrada'}; pavimentada ${x.viaPav ? fmt(x.viaPav.d / 1000, 1) + ' km' : 'fuera del radio'}; agua ${x.agua ? fmt0(x.agua.d) + ' m (' + x.agua.label + (x.agua.name ? ' ' + x.agua.name : '') + ')' : 'no registrada'}; poblado ${x.poblado ? fmt(x.poblado.d / 1000, 1) + ' km (' + (x.poblado.name || x.poblado.label) + ')' : 'fuera del radio'}; red eléctrica ${x.energia ? fmt0(x.energia.d) + ' m' : 'no registrada'}; ${x.nConstr} construcciones.`);
          if (x.agua && x.agua.d < 30) rec.push(`El agua (${x.agua.label}) pasa a menos de 30 m: respeta la ronda hídrica (en Colombia, hasta 30 m a cada lado, Decreto 1076 de 2015) y no apliques agroquímicos en esa franja.`);
          if (!x.viaPav || x.viaPav.d > 5000) rec.push('La vía pavimentada está lejos: suma el flete en el costo por lote (Costos) y planea la cosecha en verano.');
          if (x.agua && x.agua.d < 500) rec.push(`Fuente de agua a ${fmt0(x.agua.d)} m: revisa el diseño de riego (bloque Análisis → Riego) y la concesión de aguas ante la CAR.`); }
        rec.push(SO.rowAdvice(C[0]));
        rec.push('Riesgo por agua (encharcamiento, quebradas y crecientes): ábrelo en el Gemelo 3D del lote.');
        const txt = `ANÁLISIS DEL SITIO · LUMETRA\n\n${lines.join('\n')}\n\nRecomendaciones:\n${rec.map((r) => '• ' + r).join('\n')}${fallas.length ? `\n\nSin calcular (sin señal): ${fallas.join(', ')}.` : ''}`;
        st.txt = txt;
        o.innerHTML = `<div class="card-like"><p>${lines.map(esc).join('<br>')}</p><h3>Recomendaciones</h3><ul>${rec.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>${fallas.length ? `<p class="orange">Sin calcular por falta de señal: ${esc(fallas.join(', '))}.</p>` : ''}</div><div class="btns"><button class="btn primary" data-infsave>💾 Guardar</button><button class="btn" data-inftxt>⬇️ Texto</button><a class="btn" href="#/p/${pid}/gemelo/${lid}">🏞️ Gemelo 3D (agua)</a></div>`;
      }

      // ---------- eventos ----------
      const tabs = () => root.querySelectorAll('[data-tabs] button');
      root.addEventListener('click', async (e) => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.tab) { tabs().forEach((x) => x.classList.toggle('on', x === b)); root.querySelectorAll('[data-p]').forEach((s) => { s.hidden = s.dataset.p !== b.dataset.tab; }); kv.set('entorno_tab', b.dataset.tab); return; }
        if ('sh' in b.dataset) return doShadow();
        if ('shd' in b.dataset) return doHours();
        if ('wind' in b.dataset) return doWind();
        if ('windr' in b.dataset) return doWind(true);
        if ('osm' in b.dataset) return doOsm();
        if ('osmr' in b.dataset) return doOsm(true);
        if ('inf' in b.dataset) return doInforme();
        if ('osmgj' in b.dataset && st.osmFeats) return download(`entorno_${(lot.name || 'lote').replace(/\W+/g, '_')}.geojson`, JSON.stringify(SO.osmGeoJSON(st.osmFeats)), 'application/geo+json');
        if ('osmsig' in b.dataset && st.osmFeats) {
          const { newRec, storeVector } = await import('./views-sig.js'), fs = SO.osmGeoJSON(st.osmFeats).features.filter((f) => f.properties.capa !== 'uso');
          const r = newRec(pid, `Entorno OSM · ${lot.name || 'Lote'}`, 'vector', { source: 'OpenStreetMap (Overpass)', style: { mode: 'cat', field: 'capa', cats: { ...COL }, color: '#e85d04', weight: 2, radius: 5, fillOpacity: 0.3 }, labels: {} });
          await storeVector(r, fs); toast(`Capa con ${fs.length} elementos en el SIG`); b.textContent = '✅ En el SIG'; return;
        }
        if ('inftxt' in b.dataset && st.txt) return download(`analisis_sitio_${(lot.name || 'lote').replace(/\W+/g, '_')}.txt`, st.txt, 'text/plain');
        if ('infsave' in b.dataset) {
          const r = Object.assign(defaults('entorno', pid), { lotID: lid, date: nowISO(), latitude: C[0], longitude: C[1], solDate: date(), datosJSON: JSON.stringify({ sombras: st.hours, viento: st.wind, entorno: st.osm }), texto: st.txt || '', summary: [st.wind && `viento del ${st.wind.prevail}`, st.hours && `${fmt(st.hours.mean, 1)} h de sol`, st.osm?.agua && `agua a ${fmt0(st.osm.agua.d)} m`].filter(Boolean).join(' · ') });
          await save(r); toast('Análisis guardado'); b.textContent = '✅ Guardado'; return;
        }
      });
      $('[data-date]').addEventListener('change', () => { kv.set('entorno_fecha', date()); drawSun(); });
      $('[data-hour]').addEventListener('input', () => { kv.set('entorno_hora', hour()); drawSun(); });
      drawSun();
      const t0 = kv.get('entorno_tab'); if (t0 && t0 !== 'sol') root.querySelector(`[data-tab="${t0}"]`)?.click();
      window.__entorno = st;
      return () => { delete window.__entorno; };
    },
  };
}
