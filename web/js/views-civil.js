// Lumetra · Bloque 6 «Obra civil»: topografía y MDT, corte y relleno, vías (rasante y cunetas),
// hidrología, bitácora de obra con foto y GPS, fisuras con la cámara, agregados y concreto,
// laboratorio de suelos (INV E-123, E-125/126, E-141/142) e historial con comparación.
// Todo se guarda en el teléfono (IndexedDB) y sube solo a Supabase cuando hay señal.
import { esc, fmt, fmt0, num, dateStr, isoDay, nowISO, toast, list, get, save, remove, defaults, getGPS, permissionHelp, toCSV, download, getFile } from './core.js';
import { kpi, empty, on, lineChart, barChart, confirmBox } from './ui.js';
import { makeMap, locateControl } from './maps.js';
import { localXY, GeoMath, MANNING_N } from './calc.js';
import { loadFile } from './cloud.js';
import { cameraButtons, storePhoto, fileToJpeg } from './views-agro.js';
import * as C from './civil.js';

// ---------------------------------------------------------------- utilidades de interfaz
const ni = (k, l, v, u = '', h = '') => `<label class="fld"><span>${esc(l)}</span><div class="inp"><input type="number" inputmode="decimal" step="any" data-k="${k}" value="${v ?? ''}">${u ? `<span class="unit">${esc(u)}</span>` : ''}</div>${h ? `<small>${esc(h)}</small>` : ''}</label>`;
const ti = (k, l, v, ph = '') => `<label class="fld"><span>${esc(l)}</span><div class="inp"><input data-k="${k}" value="${esc(v ?? '')}" placeholder="${esc(ph)}"></div></label>`;
const ta = (k, l, v) => `<label class="fld wide"><span>${esc(l)}</span><textarea data-k="${k}" rows="3">${esc(v ?? '')}</textarea></label>`;
const sel = (k, l, opts, v) => `<label class="fld"><span>${esc(l)}</span><select data-k="${k}">${opts.map((o) => { const [val, lab] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(val)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(lab)}</option>`; }).join('')}</select></label>`;
const di = (k, l, v) => `<label class="fld"><span>${esc(l)}</span><input type="date" data-k="${k}" value="${isoDay(v)}"></label>`;
/** Lee los [data-k] del contenedor al registro (números donde el input es numérico). */
function readInto(root, rec) {
  root.querySelectorAll('[data-k]').forEach((i) => {
    const k = i.dataset.k; if (i.closest('[data-ignore]')) return;
    if (i.type === 'number') rec[k] = num(i.value); else if (i.type === 'date') rec[k] = i.value ? new Date(i.value + 'T12:00:00').toISOString() : rec[k];
    else if (i.type === 'checkbox') rec[k] = i.checked; else rec[k] = i.value;
  });
  return rec;
}
const J = (s, d) => { try { return JSON.parse(s || '') ?? d; } catch { return d; } };
const f2 = (v, d = 2) => (Number.isFinite(v) ? fmt(v, d) : '—');
const W = (h) => `<div class="panel result">${h}</div>`;
/** Guarda y, si el registro era nuevo, deja la dirección con su id (sin volver a dibujar la pantalla). */
async function persist(rec) { await save(rec); const h = location.hash; if (/\/nuevo(\?.*)?$/.test(h)) history.replaceState(null, '', h.replace(/\/nuevo(\?.*)?$/, '/' + rec.id)); }

/** Gráfico XY con eje x opcional logarítmico (curvas granulométricas, Proctor, carta de Casagrande). */
function xyChart(series, { h = 230, xlog = false, xl = '', yl = '', xMin, xMax, yMin, yMax, rev = false } = {}) {
  const all = series.flatMap((s) => s.pts).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]) && (!xlog || p[0] > 0)); if (!all.length) return '';
  const tx = (x) => (xlog ? Math.log10(x) : x);
  let x0 = xMin ?? Math.min(...all.map((p) => p[0])), x1 = xMax ?? Math.max(...all.map((p) => p[0]));
  let y0 = yMin ?? Math.min(...all.map((p) => p[1])), y1 = yMax ?? Math.max(...all.map((p) => p[1]));
  if (y1 === y0) { y0 -= 1; y1 += 1; } if (x1 === x0) { x1 = x0 + 1; }
  const Wd = 600, H = h, L = 46, B = 30, T = 12, R = 12, X0 = tx(x0), X1 = tx(x1);
  const X = (x) => { const f = (tx(x) - X0) / (X1 - X0); return L + (rev ? 1 - f : f) * (Wd - L - R); }, Y = (y) => T + (1 - (y - y0) / (y1 - y0)) * (H - T - B);
  const yt = [0, 0.25, 0.5, 0.75, 1].map((f) => y0 + f * (y1 - y0));
  const xt = xlog ? [0.075, 0.425, 2, 4.75, 19, 75].filter((v) => v >= x0 && v <= x1) : [0, 0.25, 0.5, 0.75, 1].map((f) => x0 + f * (x1 - x0));
  const dp = (v) => (Math.abs(y1 - y0) < 5 ? 2 : Math.abs(y1 - y0) < 50 ? 1 : 0);
  return `<svg class="chart" viewBox="0 0 ${Wd} ${H}" preserveAspectRatio="none">
${yt.map((t) => `<line x1="${L}" x2="${Wd - R}" y1="${Y(t)}" y2="${Y(t)}" class="grid"/><text x="${L - 4}" y="${Y(t) + 4}" text-anchor="end">${t.toFixed(dp())}</text>`).join('')}
${xt.map((t) => `<line y1="${T}" y2="${H - B}" x1="${X(t)}" x2="${X(t)}" class="grid"/><text x="${X(t)}" y="${H - B + 14}" text-anchor="middle">${+t.toFixed(3)}</text>`).join('')}
${series.map((s) => (s.line === false ? '' : `<polyline fill="none" stroke="${s.color}" stroke-width="${s.w || 2}" ${s.dash ? 'stroke-dasharray="6 4"' : ''} points="${s.pts.filter((p) => Number.isFinite(p[1]) && (!xlog || p[0] > 0)).map((p) => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(' ')}"/>`) + (s.dots ? s.pts.filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]) && (!xlog || p[0] > 0)).map((p) => `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="4" fill="${s.color}"/>`).join('') : '')).join('')}
<text x="${Wd - R}" y="${H - 4}" text-anchor="end">${esc(xl)}</text><text x="${L + 4}" y="${T + 10}">${esc(yl)}</text>
${series.filter((s) => s.name).map((s, i) => `<text x="${L + 8 + i * 150}" y="${H - 4}" fill="${s.color}">■ ${esc(s.name)}</text>`).join('')}</svg>`;
}

/** Lecturas GPS durante «seg» segundos y su promedio ponderado (mejora el ruido, no el sesgo). */
function sampleGPS(seg = 20, onTick) {
  return new Promise((res, rej) => {
    if (!navigator.geolocation) return rej(new Error('Este navegador no da ubicación.'));
    const fixes = [], t0 = Date.now();
    const id = navigator.geolocation.watchPosition((p) => {
      fixes.push({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, alt: p.coords.altitude, altAcc: p.coords.altitudeAccuracy });
      onTick?.(fixes.length, Math.round((Date.now() - t0) / 1000), p.coords.accuracy);
    }, (e) => { navigator.geolocation.clearWatch(id); rej(new Error(e.code === 1 ? permissionHelp('ubicación') : 'Sin señal GPS. Sal a cielo abierto.')); }, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
    setTimeout(() => { navigator.geolocation.clearWatch(id); fixes.length ? res(C.averageFixes(fixes)) : rej(new Error('No llegó ninguna lectura GPS.')); }, seg * 1000);
  });
}

async function showPhotos(el, names) {
  if (!el) return; el.innerHTML = names.length ? '' : '<p class="muted">Sin fotos.</p>';
  for (const n of names) { try { const b = await loadFile(n); const u = URL.createObjectURL(b); el.insertAdjacentHTML('beforeend', `<a href="${u}" target="_blank"><img src="${u}" alt="foto"></a>`); } catch { el.insertAdjacentHTML('beforeend', '<span class="muted">(foto en la nube)</span>'); } }
}
/** Foto + GPS en cualquier registro civil: guarda en el teléfono y sube cuando haya señal. */
function wirePhotos(root, rec, folder) {
  const th = root.querySelector('[data-thumbs]'); showPhotos(th, J(rec.photosJSON, []));
  root.addEventListener('lumetra-photo', async (e) => {
    const b = await fileToJpeg(e.detail), names = J(rec.photosJSON, []), name = `${folder}/${rec.id}_${names.length + 1}.jpg`;
    await storePhoto(name, b); names.push(name); readInto(root, rec); rec.photosJSON = JSON.stringify(names); await persist(rec); toast('Foto guardada (sube sola con señal)'); showPhotos(th, names);
    root.dispatchEvent(new CustomEvent('civil-photo', { detail: b }));
  });
}
const photoPanel = (label = 'Tomar foto') => `<div class="panel"><h3>📷 Fotos</h3>${cameraButtons(label)}<div class="thumbs" data-thumbs></div></div>`;
async function gpsInto(rec, set) { toast('Buscando GPS…'); try { const g = await getGPS(); Object.assign(rec, { latitude: g.lat, longitude: g.lon, accuracyM: Math.round(g.acc) }); set?.(); toast(`GPS ±${fmt0(g.acc)} m`); } catch (e) { toast(e.message, 5000); } }
const gpsLine = (r) => (r.latitude ? `📍 ${fmt(r.latitude, 6)}, ${fmt(r.longitude, 6)} (±${fmt0(r.accuracyM)} m)` : '📍 Sin GPS');

// ---------------------------------------------------------------- catálogo del bloque
export const SEG = { survey: 'topo', earthwork: 'corte', road: 'via', hydro: 'hidro', civlog: 'bitacora', crack: 'fisura', aggregate: 'agregado', lab: 'lab' };
const KIND = Object.fromEntries(Object.entries(SEG).map(([k, s]) => [s, k]));
export const CIVIL_INFO = {
  survey: ['📐', 'Topografía y MDT', (r) => r.name || 'Levantamiento', (r) => `${J(r.pointsJSON, []).length} puntos · ${r.source}`],
  earthwork: ['🚧', 'Corte y relleno', (r) => r.name || 'Movimiento de tierras', (r) => `Corte ${fmt0(r.cut)} m³ · relleno ${fmt0(r.fill)} m³`],
  road: ['🛣️', 'Vías: rasante y cunetas', (r) => r.name || 'Vía', (r) => `V = ${r.speed} km/h · ${J(r.pivsJSON, []).length} PIV`],
  hydro: ['🌧️', 'Hidrología: cuenca y caudal', (r) => r.name || 'Cuenca', (r) => `A = ${fmt(r.areaKm2, 3)} km² · Q = ${fmt(r.qM3s, 2)} m³/s (T ${r.T} años)`],
  civlog: ['📒', 'Bitácora de obra', (r) => r.activity || 'Entrada de bitácora', (r) => `${dateStr(r.date)} · ${r.front || ''} · avance ${fmt0(r.progressPct)} %${J(r.photosJSON, []).length ? ' · 📷' : ''}`],
  crack: ['🔍', 'Fisuras con cámara', (r) => `${r.code || 'Fisura'} · ${r.element || ''}`, (r) => `${dateStr(r.date)} · ${fmt(r.widthMm, 2)} mm · ${C.crackClass(r.widthMm, r.exposure).cls}`],
  aggregate: ['🪨', 'Agregados y concreto', (r) => r.name || r.material, (r) => `${fmt(r.volumeM3, 2)} m³ · ${fmt(r.massT, 1)} t · ${r.trips} viajes`],
  lab: ['🧪', 'Laboratorio de suelos', (r) => `${LAB[r.testType]?.[1] || 'Ensayo'} · ${r.sampleCode || 's/c'}`, (r) => `${dateStr(r.date)} · ${r.summary || ''}`],
};
const LAB = { granulometria: ['📊', 'Granulometría INV E-123'], atterberg: ['💧', 'Límites INV E-125/126'], proctor: ['🔨', 'Proctor INV E-141/142'] };

/** Herramientas del bloque 6 (projectBlocks). */
export const civilItems = (pid, c) => [
  [`#/p/${pid}/civil/topo`, '📐', 'Topografía y MDT', c('survey')], [`#/p/${pid}/civil/corte`, '🚧', 'Corte y relleno', c('earthwork')],
  [`#/p/${pid}/civil/via`, '🛣️', 'Vías: rasante y cunetas', c('road')], [`#/p/${pid}/civil/hidro`, '🌧️', 'Hidrología y caudal', c('hydro')],
  [`#/p/${pid}/civil/bitacora`, '📒', 'Bitácora de obra', c('civlog')], [`#/p/${pid}/civil/fisura`, '🔍', 'Fisuras con cámara', c('crack')],
  [`#/p/${pid}/civil/agregado`, '🪨', 'Agregados y concreto', c('aggregate')], [`#/p/${pid}/civil/lab`, '🧪', 'Laboratorio de suelos', c('lab')],
  [`#/p/${pid}/civil/historial`, '📈', 'Historial y comparación'],
  [`#/p/${pid}/nativa/acopio`, '⛰️', 'Acopio con LiDAR', c('stockpile'), 1], [`#/p/${pid}/nativa/seccion`, '🌊', 'Sección con LiDAR', c('section'), 1],
];

// ---------------------------------------------------------------- listas
export async function civilList({ pid, seg }) {
  const kind = KIND[seg]; if (!kind) return { title: 'Obra civil', back: '#/b/6', html: empty('Herramienta no encontrada.') };
  const [ic, title, name, sub] = CIVIL_INFO[kind];
  const rows = list(kind, pid).sort((a, b) => (b.date || b.createdAt || '').localeCompare(a.date || a.createdAt || ''));
  const newBtns = kind === 'lab' ? Object.entries(LAB).map(([k, [i, t]]) => `<a class="btn ${k === 'granulometria' ? 'primary' : ''}" href="#/p/${pid}/civil/lab/nuevo?t=${k}">${i} ${t}</a>`).join('') : `<a class="btn primary" href="#/p/${pid}/civil/${seg}/nuevo">＋ Nuevo</a>`;
  let extra = '';
  if (kind === 'civlog' && rows.length > 1) { const pts = rows.filter((r) => r.progressPct > 0).map((r) => [new Date(r.date).getTime(), r.progressPct]).sort((a, b) => a[0] - b[0]); if (pts.length > 1) extra = `<div class="panel"><h3>Avance de obra</h3>${lineChart([{ color: '#ff9f0a', pts, dots: true }], { yMin: 0, yMax: 100, yLabel: '%', xFmt: (x) => new Date(x).toLocaleDateString('es-CO') })}</div>`; }
  if (kind === 'crack' && rows.length) { const codes = [...new Set(rows.map((r) => r.code))]; extra = `<div class="panel"><h3>Fisuras vigiladas</h3><div class="list">${codes.map((cd) => { const s = rows.filter((r) => r.code === cd), t = C.crackTrend(s), last = s[0]; return `<div class="item"><b>${esc(cd || 's/c')} · ${fmt(last.widthMm, 2)} mm</b><small class="${t.active ? 'red' : ''}">${s.length} mediciones${t.n > 1 ? ` · ${t.growth >= 0 ? '+' : ''}${fmt(t.growth, 2)} mm (${fmt(t.rate, 3)} mm/mes)${t.active ? ' · ⚠️ ACTIVA: crece' : ' · estable'}` : ''}</small></div>`; }).join('')}</div></div>`; }
  return {
    title: `${ic} ${title}`, back: '#/b/6',
    html: `${HELP[kind] ? `<p class="muted">${HELP[kind]}</p>` : ''}<div class="toolbar">${newBtns}<button class="btn" data-csv>CSV</button></div>${extra}
<div class="list">${rows.length ? rows.map((r) => `<a class="item" href="#/p/${pid}/civil/${seg}/${r.id}"><b>${esc(name(r))}</b><small>${esc(sub(r))}</small>${r._synced ? '' : '<i class="dot" title="Sin respaldar"></i>'}</a>`).join('') : empty('Aún no hay registros. Toca «＋ Nuevo».')}</div>`,
    mount(root) {
      on(root, '[data-csv]', 'click', () => {
        if (!rows.length) return toast('No hay registros.');
        const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((k) => !k.startsWith('_') && !/JSON$/.test(k));
        download(`lumetra_${seg}.csv`, toCSV([keys, ...rows.map((r) => keys.map((k) => r[k]))]), 'text/csv');
      });
    },
  };
}
const HELP = {
  survey: 'Levanta puntos con el GPS del teléfono (promediando lecturas) o importa el CSV del dron, la estación total o el GNSS RTK. La app arma el modelo del terreno (TIN), las curvas de nivel y los perfiles.',
  earthwork: 'Volúmenes entre el terreno y una plataforma o entre dos levantamientos (antes y después), por cuadrícula, o por secciones con el diagrama de masas.',
  road: 'Rasante con curvas verticales y chequeo de longitud mínima (INVÍAS 2008), corte y relleno por abscisa y capacidad de cunetas.',
  hydro: 'Área, forma y pendiente de la cuenca, tiempo de concentración, intensidad con las curvas IDF regionales (o las de tu estación IDEAM) y caudal por el método racional o NRCS.',
  civlog: 'Diario de obra con foto, GPS, fecha, clima, personal, equipo y avance. Funciona sin señal.',
  crack: 'Mide el ancho de la fisura en la foto con una tarjeta o regla de referencia y compárala en el tiempo con el mismo código (ACI 224R-01).',
  aggregate: 'Volumen y masa de pilas de agregado, viajes de volqueta y cantidades de concreto por dosificación.',
  lab: 'Ensayos de suelos con gráficas automáticas y clasificación USCS.',
};

// ---------------------------------------------------------------- detalle: router
export async function civilDetail({ pid, seg, rid, q = '' }) {
  const kind = KIND[seg]; if (!kind) return { title: 'Obra civil', back: '#/b/6', html: empty('No encontrado.') };
  let rec = rid === 'nuevo' ? defaults(kind, pid) : get(rid);
  if (!rec) return { title: 'Obra civil', back: `#/p/${pid}/civil/${seg}`, html: empty('Registro no encontrado.') };
  if (rid === 'nuevo' && kind === 'lab') rec.testType = new URLSearchParams(q).get('t') || 'granulometria';
  const view = await { survey: surveyView, earthwork: earthworkView, road: roadView, hydro: hydroView, civlog: logView, crack: crackView, aggregate: aggregateView, lab: labView }[kind]({ pid, rec, isNew: rid === 'nuevo' });
  const back = `#/p/${pid}/civil/${seg}`;
  const mount0 = view.mount;
  return {
    title: view.title, back,
    html: view.html + `<div class="btns sticky"><button class="btn primary" data-save>Guardar</button>${rid === 'nuevo' ? '' : '<button class="btn danger ghost" data-del>Eliminar</button>'}</div>`,
    mount(root) {
      const c = mount0?.(root);
      on(root, '[data-save]', 'click', async () => {
        readInto(root, rec); try { view.beforeSave?.(rec); } catch (e) { return toast(e.message, 5000); }
        await save(rec); toast('Guardado en el teléfono' + (navigator.onLine ? '' : ' (sube con señal)'));
        if (rid === 'nuevo') location.hash = `${back}/${rec.id}`;
      });
      on(root, '[data-del]', 'click', async () => { if (await confirmBox('¿Eliminar este registro?')) { await remove(rec); location.hash = back; } });
      return c;
    },
  };
}

// ======================================================================
// 1. Topografía: levantamiento, MDT (TIN), curvas de nivel y perfiles
// ======================================================================
const SOURCES = [['gps', 'GPS del teléfono'], ['rtk', 'GNSS RTK / PPK'], ['estacion', 'Estación total'], ['dron', 'Dron (fotogrametría o LiDAR)'], ['lidar', 'LiDAR del iPhone']];
/** Convierte los puntos de un levantamiento a XY locales y arma el TIN. */
export function surveyModel(rec) {
  const P = J(rec.pointsJSON, []).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.z));
  if (P.length < 3) return { P, tin: null };
  const lat0 = P.reduce((a, p) => a + p.lat, 0) / P.length, lon0 = P.reduce((a, p) => a + p.lon, 0) / P.length, prj = localXY(lat0, lon0);
  const pts = P.map((p) => { const [x, y] = prj.xy(p.lat, p.lon); return { x, y, z: p.z }; });
  const tin = C.buildTIN(pts, { maxEdge: rec.maxEdgeM > 0 ? rec.maxEdgeM : Infinity });
  return { P, pts, tin, prj };
}
function surveyView({ pid, rec }) {
  const P = J(rec.pointsJSON, []), m = surveyModel(rec);
  const gpsWarn = rec.source === 'gps' ? `<p class="orange">⚠️ GPS del teléfono: ±3–5 m en planta y ±5–15 m en altura. Sirve para un croquis o curvas gruesas, no para cubicar ni diseñar: en la simulación de la app, el error del volumen pasa del 15 % (con RTK es < 1 %). Para obra usa RTK, estación total o dron con puntos de control (GCP) e importa el CSV.</p>` : '';
  return {
    title: '📐 ' + (rec.name || 'Levantamiento'),
    html: `<div class="frm grid3">${ti('name', 'Nombre', rec.name, 'ej. Lote 3 – vía interna')}${sel('source', 'Fuente', SOURCES, rec.source)}${ni('contourM', 'Curvas cada', rec.contourM, 'm')}${ni('maxEdgeM', 'Arista máx. del TIN', rec.maxEdgeM || '', 'm', 'Vacío = todo. Evita triángulos falsos en bordes cóncavos')}</div>${gpsWarn}
<div class="map" data-map style="height:340px"></div><p class="muted" data-maplbl></p>
<div class="panel" data-ignore><h3>Tomar puntos</h3><div class="grid3">${ti('pcode', 'Código del punto', '', 'ej. EJE, BORDE, BM')}${ni('pz', 'Cota manual (si el GPS no la da)', '', 'm')}${sel('pseg', 'Promediar', [[5, '5 s'], [20, '20 s'], [60, '1 min']], 20)}</div>
<div class="btns"><button class="btn primary" data-take>📡 Tomar punto aquí</button><button class="btn" data-imp>📥 Importar CSV</button><button class="btn" data-prof>✏️ Trazar perfil</button><button class="btn" data-exp>⬇️ Exportar</button></div>
<p class="muted">CSV: lat,lon,cota[,código] o E,N,cota[,código] en Origen Nacional EPSG 9377 (se detecta solo). El promedio de lecturas baja el ruido del GPS pero no su sesgo.</p></div>
<div data-res>${m.tin ? '' : W(empty('Toma o importa al menos 3 puntos con cota para generar el modelo del terreno.'))}</div><div data-prof-out></div>
<details class="panel"><summary>Puntos (${P.length})</summary><table class="tbl"><thead><tr><th>#</th><th>Código</th><th>Lat</th><th>Lon</th><th>Cota</th><th>±m</th><th></th></tr></thead><tbody>${P.map((p, i) => `<tr><td>${i + 1}</td><td>${esc(p.code || '')}</td><td>${fmt(p.lat, 6)}</td><td>${fmt(p.lon, 6)}</td><td>${f2(p.z, 2)}</td><td>${f2(p.acc, 1)}</td><td><button class="btn ghost" data-delp="${i}">✕</button></td></tr>`).join('')}</tbody></table></details>
${ta('notes', 'Notas', rec.notes)}`,
    mount(root) {
      const map = makeMap(root.querySelector('[data-map]')); locateControl(map);
      const g = L.featureGroup().addTo(map), lbl = root.querySelector('[data-maplbl]');
      let profPts = null, profLayer = null;
      const draw = () => {
        g.clearLayers(); const pts = J(rec.pointsJSON, []), mm = surveyModel(rec);
        pts.forEach((p, i) => L.circleMarker([p.lat, p.lon], { radius: 4, color: '#fff', weight: 1, fillColor: '#ffd60a', fillOpacity: 1 }).bindTooltip(`${i + 1} ${p.code || ''} · ${f2(p.z, 2)} m`).addTo(g));
        const res = root.querySelector('[data-res]');
        if (mm.tin) {
          const cs = C.contours(mm.tin, rec.contourM || 1);
          cs.forEach((c) => L.polyline(c.segs.map(([x1, y1, x2, y2]) => [mm.prj.ll(x1, y1), mm.prj.ll(x2, y2)]), { color: c.major ? '#ff9f0a' : '#ffd60acc', weight: c.major ? 2.2 : 1 }).bindTooltip(`${fmt(c.z, 1)} m`, { sticky: true }).addTo(g));
          const b = mm.tin.bbox; let area = 0; for (const [i, j, k] of mm.tin.tris) { const A = mm.pts[i], B = mm.pts[j], Cc = mm.pts[k]; area += Math.abs((B.x - A.x) * (Cc.y - A.y) - (Cc.x - A.x) * (B.y - A.y)) / 2; }
          rec.areaM2 = area; rec.zMin = b.minZ; rec.zMax = b.maxZ; rec.slopePct = C.meanSlope(mm.tin);
          res.innerHTML = W(`<div class="kpis">${kpi('Puntos', fmt0(mm.pts.length))}${kpi('Triángulos', fmt0(mm.tin.tris.length))}${kpi('Área del MDT', fmt(area, 0) + ' m²', fmt(area / 1e4, 3) + ' ha')}${kpi('Cota mín – máx', `${fmt(b.minZ, 2)} – ${fmt(b.maxZ, 2)} m`)}${kpi('Desnivel', fmt(b.maxZ - b.minZ, 2) + ' m')}${kpi('Pendiente media', fmt(rec.slopePct, 1) + ' %')}${kpi('Curvas', fmt0(cs.length), `cada ${fmt(rec.contourM || 1, 2)} m (índice cada 5)`)}</div><p class="muted">MDT por triangulación de Delaunay (TIN) con interpolación lineal; curvas de nivel por interpolación en las aristas de cada triángulo.</p>`);
        }
        if (g.getLayers().length) map.fitBounds(g.getBounds().pad(0.15));
      };
      draw();
      const addPoint = async (pt) => { const pts = J(rec.pointsJSON, []); pts.push(pt); rec.pointsJSON = JSON.stringify(pts); readInto(root, rec); await persist(rec); draw(); };
      on(root, '[data-take]', 'click', async (e, b) => {
        const v = Object.fromEntries([...root.querySelectorAll('[data-k=pcode],[data-k=pz],[data-k=pseg]')].map((i) => [i.dataset.k, i.value]));
        b.disabled = true;
        try {
          const a = await sampleGPS(+v.pseg || 20, (n, s, acc) => (b.textContent = `📡 ${n} lecturas · ${s} s · ±${fmt0(acc)} m`));
          const z = v.pz !== '' ? num(v.pz) : a.alt;
          if (!Number.isFinite(z) || z === null) { toast('El GPS no dio altura: escribe la cota manual.', 5000); return; }
          await addPoint({ lat: a.lat, lon: a.lon, z, acc: a.acc, accZ: a.accZ, code: v.pcode, n: a.n, t: nowISO() });
          toast(`Punto ${J(rec.pointsJSON, []).length} · ±${fmt(a.acc, 1)} m (${a.n} lecturas)`);
        } catch (err) { toast(err.message, 5000); } finally { b.disabled = false; b.textContent = '📡 Tomar punto aquí'; }
      });
      on(root, '[data-imp]', 'click', () => {
        const i = document.createElement('input'); i.type = 'file'; i.accept = '.csv,.txt,text/csv';
        i.onchange = async () => {
          const f = i.files[0]; if (!f) return; const txt = await f.text(); const pts = J(rec.pointsJSON, []); let n = 0;
          for (const line of txt.split(/\r?\n/)) {
            const c = line.split(/[;,\t ]+/).map((s) => s.trim()).filter(Boolean); if (c.length < 3) continue;
            const a = num(c[0]), bb = num(c[1]), z = num(c[2]); if (!Number.isFinite(+c[0].replace(',', '.')) || !z && c[2] !== '0') continue;
            let lat, lon;
            if (Math.abs(a) > 1000 && Math.abs(bb) > 1000) { const ll = C.fromOrigenNacional(a > 3e6 ? a : bb, a > 3e6 ? bb : a); lat = ll.lat; lon = ll.lon; } // E, N (o N, E)
            else if (Math.abs(a) <= 90 && Math.abs(bb) <= 180) { lat = a; lon = bb; } else continue;
            pts.push({ lat, lon, z, code: c[3] || '', acc: rec.source === 'gps' ? 4 : 0.03 }); n++;
          }
          rec.pointsJSON = JSON.stringify(pts); readInto(root, rec); await persist(rec); toast(`Importados ${n} puntos`); draw();
        };
        i.click();
      });
      on(root, '[data-delp]', 'click', async (e, b) => { const pts = J(rec.pointsJSON, []); pts.splice(+b.dataset.delp, 1); rec.pointsJSON = JSON.stringify(pts); await persist(rec); b.closest('tr').remove(); draw(); });
      on(root, '[data-prof]', 'click', (e, b) => {
        if (!surveyModel(rec).tin) return toast('Primero genera el modelo (3+ puntos).');
        if (profPts) { // terminar
          const mm = surveyModel(rec), line = profPts.map(([la, lo]) => mm.prj.xy(la, lo)), pr = C.profile(mm.tin, line, Math.max(0.5, (rec.contourM || 1) / 2)).filter((p) => Number.isFinite(p.z));
          root.querySelector('[data-prof-out]').innerHTML = pr.length > 1 ? W(`<h3>Perfil del terreno</h3>${lineChart([{ color: '#ffd60a', pts: pr.map((p) => [p.s, p.z]) }], { yLabel: 'cota (m)', xFmt: (x) => fmt(x, 0) + ' m' })}<p class="muted">Longitud ${fmt(pr.at(-1).s, 1)} m · desnivel ${fmt(Math.max(...pr.map((p) => p.z)) - Math.min(...pr.map((p) => p.z)), 2)} m · pendiente media ${fmt((pr.at(-1).z - pr[0].z) / pr.at(-1).s * 100, 2)} %</p>`) : W('<p class="orange">El trazo quedó fuera del modelo.</p>');
          profPts = null; b.textContent = '✏️ Trazar perfil'; lbl.textContent = ''; return;
        }
        profPts = []; b.textContent = '✅ Terminar perfil'; lbl.textContent = 'Toca el mapa para marcar el eje del perfil; luego «Terminar perfil».';
      });
      map.on('click', (e) => { if (!profPts) return; profPts.push([e.latlng.lat, e.latlng.lng]); profLayer?.remove(); profLayer = L.polyline(profPts, { color: '#0a84ff', weight: 3 }).addTo(map); });
      on(root, '[data-exp]', 'click', () => {
        const pts = J(rec.pointsJSON, []); if (!pts.length) return toast('Sin puntos.');
        const rows = [['n', 'codigo', 'lat', 'lon', 'E_9377', 'N_9377', 'cota', 'precision_m']];
        pts.forEach((p, i) => { const o = C.toOrigenNacional(p.lat, p.lon); rows.push([i + 1, p.code || '', p.lat, p.lon, o.x.toFixed(3), o.y.toFixed(3), p.z, p.acc ?? '']); });
        download(`${(rec.name || 'levantamiento').replace(/\W+/g, '_')}_puntos.csv`, toCSV(rows), 'text/csv');
        const mm = surveyModel(rec); if (mm.tin) {
          const feats = C.contours(mm.tin, rec.contourM || 1).map((c) => ({ type: 'Feature', properties: { cota: c.z, indice: c.major }, geometry: { type: 'MultiLineString', coordinates: c.segs.map(([x1, y1, x2, y2]) => [mm.prj.ll(x1, y1).reverse(), mm.prj.ll(x2, y2).reverse()]) } }));
          download(`${(rec.name || 'levantamiento').replace(/\W+/g, '_')}_curvas.geojson`, JSON.stringify({ type: 'FeatureCollection', features: feats }), 'application/geo+json');
        }
      });
      root.addEventListener('change', (e) => { if (e.target.matches('[data-k=contourM],[data-k=maxEdgeM]')) { readInto(root, rec); draw(); } });
      return () => map.remove();
    },
  };
}

// ======================================================================
// 2. Corte y relleno
// ======================================================================
function earthworkView({ pid, rec }) {
  const surveys = list('survey', pid), st = J(rec.stationsJSON, []);
  return {
    title: '🚧 ' + (rec.name || 'Corte y relleno'),
    html: `<div class="frm grid3">${ti('name', 'Nombre', rec.name, 'ej. Explanación bodega')}${sel('mode', 'Método', [['cuadricula', 'Cuadrícula entre superficies'], ['secciones', 'Secciones (áreas extremas)']], rec.mode)}${ni('swell', 'Factor de abundamiento', rec.swell, '', 'Corte suelto / en banco (1,10–1,40)')}${ni('shrink', 'Factor de contracción', rec.shrink, '', 'Compactado / en banco (0,85–0,95)')}</div>
<section data-m="cuadricula" ${rec.mode === 'cuadricula' ? '' : 'hidden'}>
<div class="panel grid3">${sel('surveyID', 'Terreno existente', [['', '— elige un levantamiento —'], ...surveys.map((s) => [s.id, s.name || 'Levantamiento'])], rec.surveyID)}
${sel('designType', 'Superficie de diseño', [['plano', 'Plataforma (plano con pendientes)'], ['superficie', 'Otro levantamiento (después)']], rec.designType)}
${sel('surveyBID', 'Levantamiento final', [['', '—'], ...surveys.map((s) => [s.id, s.name || 'Levantamiento'])], rec.surveyBID)}
${ni('z0', 'Cota de la plataforma (en el centro)', rec.z0, 'm')}${ni('sxPct', 'Pendiente este–oeste', rec.sxPct, '%')}${ni('syPct', 'Pendiente norte–sur', rec.syPct, '%')}${ni('cell', 'Tamaño de celda', rec.cell, 'm')}</div>
<div class="map" data-map style="height:320px"></div><p class="muted">Toca el mapa para limitar el área (polígono). Sin polígono se usa todo el modelo. <button class="btn ghost" data-clr>Borrar polígono</button></p>
<div class="btns"><button class="btn primary" data-calc>Calcular volúmenes</button><button class="btn" data-bal>⚖️ Cota de equilibrio</button></div></section>
<section data-m="secciones" ${rec.mode === 'secciones' ? '' : 'hidden'}><div class="panel"><h3>Secciones transversales</h3><table class="tbl" data-st><thead><tr><th>Abscisa (m)</th><th>Área corte (m²)</th><th>Área relleno (m²)</th><th></th></tr></thead><tbody>${(st.length ? st : [{ s: 0, cut: 0, fill: 0 }, { s: 20, cut: 0, fill: 0 }]).map((r) => stRow(r)).join('')}</tbody></table>
<div class="btns"><button class="btn" data-addst>＋ Sección</button><button class="btn primary" data-calcst>Calcular</button></div><p class="muted">V = (A₁ + A₂)/2 · L entre secciones. El diagrama de masas acumula corte × contracción − relleno: subidas = sobra material, bajadas = falta.</p></div></section>
<div data-res></div>${ta('notes', 'Notas', rec.notes)}`,
    beforeSave(r) { if (r.mode === 'secciones') r.stationsJSON = JSON.stringify(readStations(document.querySelector('[data-st]'))); },
    mount(root) {
      const res = root.querySelector('[data-res]');
      const show = (v, extra = '') => {
        Object.assign(rec, { cut: v.cut, fill: v.fill, net: v.net, areaM2: v.area ?? rec.areaM2, calcAt: nowISO() });
        res.innerHTML = W(`<div class="kpis">${kpi('Corte (en banco)', fmt(v.cut, 1) + ' m³')}${kpi('Relleno (compactado)', fmt(v.fill, 1) + ' m³')}${kpi('Neto', fmt(v.net, 1) + ' m³', v.net >= 0 ? 'sobra corte' : 'falta material')}${kpi('Corte suelto a botar/acarrear', fmt(v.cut * rec.swell, 1) + ' m³', `×${fmt(rec.swell, 2)}`)}${kpi('Préstamo necesario', fmt(Math.max(0, v.fill / rec.shrink - v.cut), 1) + ' m³', 'en banco, si no se reutiliza corte: ' + fmt(v.fill / rec.shrink, 1))}${v.area ? kpi('Área', fmt(v.area, 0) + ' m²') : ''}${kpi('Viajes de volqueta 6 m³', fmt0(C.trips(v.cut * rec.swell, 6)), 'para retirar todo el corte')}</div>${extra}`);
      };
      const model = () => {
        readInto(root, rec); const A = rec.surveyID ? surveyModel(get(rec.surveyID) || {}) : {};
        if (!A.tin) { toast('Elige un levantamiento con modelo del terreno (3+ puntos).'); return null; }
        let design;
        if (rec.designType === 'superficie') { const B = surveyModel(get(rec.surveyBID) || {}); if (!B.tin) { toast('Elige el levantamiento final.'); return null; } design = (x, y) => { const [la, lo] = A.prj.ll(x, y), [bx, by] = B.prj.xy(la, lo); return B.tin.z(bx, by); }; }
        else { const b = A.tin.bbox; design = C.planeSurface({ z0: rec.z0, x0: (b.minX + b.maxX) / 2, y0: (b.minY + b.maxY) / 2, sx: rec.sxPct / 100, sy: rec.syPct / 100 }); }
        const poly = J(rec.polyJSON, []).map(([la, lo]) => A.prj.xy(la, lo));
        let bbox = A.tin.bbox; if (poly.length >= 3) bbox = { minX: Math.min(...poly.map((p) => p[0])), maxX: Math.max(...poly.map((p) => p[0])), minY: Math.min(...poly.map((p) => p[1])), maxY: Math.max(...poly.map((p) => p[1])) };
        const cell = Math.max(0.25, rec.cell || 1), n = (bbox.maxX - bbox.minX) * (bbox.maxY - bbox.minY) / cell / cell;
        if (n > 250000) { toast('Celda muy pequeña para el área: súbela.'); return null; }
        return { A, design, poly: poly.length >= 3 ? poly : null, bbox, cell };
      };
      if (rec.mode === 'cuadricula') {
        const map = makeMap(root.querySelector('[data-map]')); locateControl(map);
        const g = L.featureGroup().addTo(map), heat = L.layerGroup().addTo(map);
        const drawBase = () => {
          g.clearLayers(); const s = get(rec.surveyID); if (s) J(s.pointsJSON, []).forEach((p) => L.circleMarker([p.lat, p.lon], { radius: 3, color: '#ffd60a', weight: 1 }).addTo(g));
          const poly = J(rec.polyJSON, []); if (poly.length) L.polygon(poly, { color: '#0a84ff', weight: 2, fillOpacity: 0.05 }).addTo(g);
          if (g.getLayers().length) map.fitBounds(g.getBounds().pad(0.15));
        };
        drawBase();
        map.on('click', (e) => { const poly = J(rec.polyJSON, []); poly.push([e.latlng.lat, e.latlng.lng]); rec.polyJSON = JSON.stringify(poly); drawBase(); });
        on(root, '[data-clr]', 'click', () => { rec.polyJSON = '[]'; drawBase(); });
        on(root, '[data-calc]', 'click', () => {
          const m = model(); if (!m) return;
          const v = C.cutFill(m.A.tin.z, m.design, { bbox: m.bbox, poly: m.poly, cell: m.cell, sub: 2, swell: rec.swell, shrink: rec.shrink });
          if (!v.area) return toast('El área no tiene modelo del terreno.');
          heat.clearLayers(); const hmax = Math.max(...v.cells.map((c) => Math.abs(c.h)), 0.01), step = Math.max(1, Math.ceil(v.cells.length / 4000));
          v.cells.forEach((c, i) => { if (i % step) return; const h = m.cell / 2; const col = c.h > 0 ? `rgba(255,69,58,${0.15 + 0.7 * c.h / hmax})` : `rgba(10,132,255,${0.15 + 0.7 * -c.h / hmax})`; L.rectangle([m.A.prj.ll(c.x - h, c.y - h), m.A.prj.ll(c.x + h, c.y + h)], { stroke: false, fillColor: col, fillOpacity: 1 }).addTo(heat); });
          show(v, `<p class="muted">🟥 corte · 🟦 relleno (más intenso = más altura, máx. ${fmt(hmax, 2)} m). Cuadrícula de ${fmt(m.cell, 2)} m con 4 submuestras por celda.</p>`);
        });
        on(root, '[data-bal]', 'click', () => {
          const m = model(); if (!m || rec.designType !== 'plano') return toast('La cota de equilibrio aplica a una plataforma.');
          const b = m.A.tin.bbox, f = (z0) => { const d = C.planeSurface({ z0, x0: (b.minX + b.maxX) / 2, y0: (b.minY + b.maxY) / 2, sx: rec.sxPct / 100, sy: rec.syPct / 100 }); const v = C.cutFill(m.A.tin.z, d, { bbox: m.bbox, poly: m.poly, cell: m.cell, sub: 1 }); return v.cut * rec.shrink - v.fill; };
          let lo = b.minZ - 1, hi = b.maxZ + 1; for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (f(mid) > 0) lo = mid; else hi = mid; }
          rec.z0 = Math.round((lo + hi) / 2 * 1000) / 1000; root.querySelector('[data-k=z0]').value = rec.z0; toast(`Cota de equilibrio: ${fmt(rec.z0, 3)} m (corte compactado = relleno)`); root.querySelector('[data-calc]').click();
        });
        return () => map.remove();
      }
      const tb = root.querySelector('[data-st] tbody');
      on(root, '[data-addst]', 'click', () => { const r = readStations(root.querySelector('[data-st]')); tb.insertAdjacentHTML('beforeend', stRow({ s: (r.at(-1)?.s || 0) + 20, cut: 0, fill: 0 })); });
      on(root, '[data-delst]', 'click', (e, b) => b.closest('tr').remove());
      on(root, '[data-calcst]', 'click', () => {
        readInto(root, rec); const s = readStations(root.querySelector('[data-st]')); if (s.length < 2) return toast('Mínimo 2 secciones.');
        rec.stationsJSON = JSON.stringify(s); const v = C.endAreaVolumes(s, { swell: rec.swell, shrink: rec.shrink });
        show(v, `<h3>Diagrama de masas</h3>${lineChart([{ color: '#bf5af2', pts: v.rows.map((r) => [r.s, r.mass]), dots: true }], { yLabel: 'm³', xFmt: (x) => 'K' + fmt(x, 0) })}
<table class="tbl"><thead><tr><th>Abscisa</th><th>L</th><th>V corte</th><th>V relleno</th><th>Masa acum.</th></tr></thead><tbody>${v.rows.map((r) => `<tr><td>${fmt(r.s, 1)}</td><td>${r.L ? fmt(r.L, 1) : ''}</td><td>${fmt(r.vc, 1)}</td><td>${fmt(r.vf, 1)}</td><td>${fmt(r.mass, 1)}</td></tr>`).join('')}</tbody></table>`);
      });
      if (st.length >= 2) root.querySelector('[data-calcst]').click();
    },
  };
}
const stRow = (r) => `<tr><td><input type="number" step="any" value="${r.s}"></td><td><input type="number" step="any" value="${r.cut}"></td><td><input type="number" step="any" value="${r.fill}"></td><td><button class="btn ghost" data-delst>✕</button></td></tr>`;
const readStations = (t) => (t ? [...t.querySelectorAll('tbody tr')].map((tr) => { const [s, c, f] = [...tr.querySelectorAll('input')].map((i) => num(i.value)); return { s, cut: c, fill: f }; }).sort((a, b) => a.s - b.s) : []);

// ======================================================================
// 3. Vías: rasante, curvas verticales, corte/relleno por abscisa y cunetas
// ======================================================================
const SPEEDS = [30, 40, 50, 60, 70, 80, 90, 100, 110, 120];
function roadView({ pid, rec }) {
  const pivs = J(rec.pivsJSON, []), surveys = list('survey', pid);
  return {
    title: '🛣️ ' + (rec.name || 'Vía'),
    html: `<div class="frm grid3">${ti('name', 'Nombre', rec.name, 'ej. Vía interna finca')}${sel('speed', 'Velocidad de diseño', SPEEDS.map((v) => [v, v + ' km/h']), rec.speed)}${ni('maxGradePct', 'Pendiente máxima admitida', rec.maxGradePct, '%', 'Según la categoría de la vía (INVÍAS 2008, tabla 4.1)')}${ni('crownM', 'Ancho de banca', rec.crownM, 'm', 'Para estimar volumen = área del perfil × banca')}</div>
<div class="panel"><h3>Puntos de inflexión vertical (PIV)</h3><table class="tbl" data-piv><thead><tr><th>Abscisa (m)</th><th>Cota (m)</th><th>L curva (m)</th><th></th></tr></thead><tbody>${(pivs.length ? pivs : [{ s: 0, z: 100, L: 0 }, { s: 200, z: 106, L: 80 }, { s: 400, z: 102, L: 0 }]).map(pivRow).join('')}</tbody></table>
<div class="btns"><button class="btn" data-addpiv>＋ PIV</button><button class="btn primary" data-calc>Calcular rasante</button></div></div>
<div class="panel"><h3>Perfil del terreno (opcional)</h3><div class="grid3">${sel('surveyID', 'Desde un levantamiento', [['', '— pegar abajo o trazar —'], ...surveys.map((s) => [s.id, s.name || 'Levantamiento'])], rec.surveyID)}</div>
<div class="map" data-map style="height:260px" ${rec.surveyID ? '' : 'hidden'}></div><p class="muted" data-maplbl>${rec.surveyID ? 'Toca el mapa para trazar el eje (desde la abscisa 0).' : ''}</p>
${ta('groundCSV', 'O pega abscisa,cota (una por línea)', rec.groundCSV)}</div>
<div data-res></div>
<div class="panel"><h3>Cuneta triangular</h3><div class="grid3">${ni('dz1', 'Talud lado vía z₁ (H:V)', rec.dz1)}${ni('dz2', 'Talud lado corte z₂ (H:V)', rec.dz2)}${ni('dy', 'Profundidad', rec.dy, 'm')}${ni('dS', 'Pendiente longitudinal (vacío = rasante)', rec.dS || '', '%')}${sel('dn', 'Revestimiento (n de Manning)', [...MANNING_N.map(([l, v]) => [v, `${l} (${v})`]), [0.016, 'Concreto rugoso (0,016)']], rec.dn)}${sel('dVmax', 'Material (velocidad máx.)', C.V_MAX.map(([l, v]) => [v, `${l} (${v} m/s)`]), rec.dVmax)}
${ni('dWidth', 'Ancho aferente (media calzada + talud)', rec.dWidth, 'm')}${ni('dC', 'Coeficiente C', rec.dC)}${ni('dI', 'Intensidad de diseño', rec.dI, 'mm/h', 'De Hidrología (tc ≈ 5–10 min en cunetas)')}${ni('dL', 'Longitud entre descoles', rec.dL, 'm')}</div><div data-ditch></div></div>
${ta('notes', 'Notas', rec.notes)}`,
    beforeSave(r) { r.pivsJSON = JSON.stringify(readPivs(document.querySelector('[data-piv]'))); },
    mount(root) {
      const res = root.querySelector('[data-res]'); let traced = J(rec.alignJSON, []), map, line;
      const ground = () => {
        if (rec.surveyID && traced.length >= 2) { const m = surveyModel(get(rec.surveyID) || {}); if (m.tin) return C.profile(m.tin, traced.map(([la, lo]) => m.prj.xy(la, lo)), 5).filter((p) => Number.isFinite(p.z)).map((p) => ({ s: p.s, z: p.z })); }
        return (rec.groundCSV || '').split(/\r?\n/).map((l) => l.split(/[;,\t ]+/).map(num)).filter((c) => c.length >= 2 && Number.isFinite(c[1]) && c[1] !== 0).map(([s, z]) => ({ s, z })).sort((a, b) => a.s - b.s);
      };
      const calc = () => {
        readInto(root, rec); const P = readPivs(root.querySelector('[data-piv]')); if (P.length < 2) return toast('Mínimo 2 PIV.');
        rec.pivsJSON = JSON.stringify(P); const r = C.grade(P), V = +rec.speed, Dp = C.stoppingSight(V).table;
        const gOK = r.grades.map((g) => Math.abs(g * 100) <= rec.maxGradePct + 1e-9);
        const rows = r.curves.map((c) => { const mn = C.verticalCurveMin(c.type, c.A, V); const ok = c.L >= mn.Lmin - 1e-6; return `<tr class="${ok ? '' : 'red'}"><td>K${fmt(c.s, 1)}</td><td>${c.type}</td><td>${fmt(c.g1 * 100, 2)} → ${fmt(c.g2 * 100, 2)} %</td><td>${fmt(c.A, 2)}</td><td>${fmt(c.L, 1)}</td><td>${fmt(mn.Lmin, 1)}</td><td>${c.L ? fmt(c.K, 1) : '—'}</td><td>${fmt(c.E, 3)}</td><td>${c.sV ? `K${fmt(c.sV, 1)} / ${fmt(c.zV, 3)}` : '—'}</td><td>${ok ? '✅' : '❌ alargar'}</td></tr>`; }).join('');
        const G = ground(), s0 = r.pivs[0].s, s1 = r.pivs.at(-1).s, stations = []; for (let s = s0; s <= s1 + 1e-9; s += 20) stations.push(s);
        const gz = (s) => { for (let i = 0; i < G.length - 1; i++) if (s >= G[i].s && s <= G[i + 1].s) return G[i].z + (G[i + 1].z - G[i].z) * (s - G[i].s) / (G[i + 1].s - G[i].s || 1); return NaN; };
        const ab = G.length >= 2 ? C.areaBetween(G.filter((p) => p.s >= s0 && p.s <= s1), r.z) : null;
        rec.cut = ab ? ab.cut * rec.crownM : 0; rec.fill = ab ? ab.fill * rec.crownM : 0;
        const prof = []; for (let s = s0; s <= s1 + 1e-9; s += Math.max(1, (s1 - s0) / 200)) prof.push([s, r.z(s)]);
        res.innerHTML = W(`<div class="kpis">${kpi('Dist. visibilidad de parada', fmt0(Dp) + ' m', `V = ${V} km/h (INVÍAS 2008)`)}${kpi('Radio mínimo en planta', Number.isFinite(C.radiusMin(V)) ? fmt0(C.radiusMin(V)) + ' m' : '—', 'e = 8 %, f_T máx INVÍAS')}${kpi('Longitud', fmt(s1 - s0, 1) + ' m')}${ab ? kpi('Corte ≈', fmt(rec.cut, 0) + ' m³', `${fmt(ab.cut, 1)} m² × ${fmt(rec.crownM, 1)} m`) + kpi('Relleno ≈', fmt(rec.fill, 0) + ' m³') : ''}</div>
${lineChart([{ name: 'Rasante', color: '#30d158', pts: prof }, ...(G.length ? [{ name: 'Terreno', color: '#a2845e', pts: G.map((p) => [p.s, p.z]) }] : [])], { yLabel: 'cota (m)', xFmt: (x) => 'K' + fmt(x, 0) })}
<p class="muted">🟩 rasante ${G.length ? '· 🟫 terreno' : ''}. Pendientes: ${r.grades.map((g, i) => `<b class="${gOK[i] ? '' : 'red'}">${fmt(g * 100, 2)} %</b>`).join(' · ')}${gOK.every(Boolean) ? '' : ' (❌ supera la máxima)'}</p>
${rows ? `<table class="tbl"><thead><tr><th>PIV</th><th>Tipo</th><th>Pendientes</th><th>A %</th><th>L</th><th>L mín</th><th>K</th><th>Externa</th><th>Punto alto/bajo</th><th></th></tr></thead><tbody>${rows}</tbody></table><p class="muted">L mín = máx(visibilidad, 0,6·V). Convexa: L = A·Dp²/658 (ojo 1,08 m, objeto 0,60 m); cóncava: L = A·Dp²/(120 + 3,5·Dp) — Manual de Diseño Geométrico INVÍAS 2008, cap. 4.</p>` : ''}
<h3>Cartera de rasante cada 20 m</h3><table class="tbl"><thead><tr><th>Abscisa</th><th>Cota rasante</th><th>Cota terreno</th><th>Corte (+) / relleno (−)</th></tr></thead><tbody>${stations.map((s) => { const z = r.z(s), t = gz(s); return `<tr><td>K${fmt(s, 0)}</td><td>${fmt(z, 3)}</td><td>${f2(t, 3)}</td><td class="${t - z >= 0 ? '' : 'blue'}">${Number.isFinite(t) ? fmt(t - z, 3) : '—'}</td></tr>`; }).join('')}</tbody></table>`);
        ditch(r);
      };
      const ditch = (r) => {
        readInto(root, rec); const S = rec.dS > 0 ? rec.dS / 100 : Math.max(0.005, Math.max(...(r?.grades || [0.01]).map(Math.abs)));
        const d = C.ditch({ z1: rec.dz1, z2: rec.dz2, y: rec.dy, S, n: +rec.dn }), A = rec.dL * rec.dWidth / 1e6, Qd = C.rational(rec.dC, rec.dI, A), Lmax = Qd > 0 ? d.Q / Qd * rec.dL : Infinity;
        const okQ = d.Q >= Qd, okV = d.V <= +rec.dVmax;
        root.querySelector('[data-ditch]').innerHTML = W(`<div class="kpis">${kpi('Capacidad', fmt(d.Q * 1000, 1) + ' L/s', `S = ${fmt(S * 100, 2)} %`)}${kpi('Caudal que llega', fmt(Qd * 1000, 1) + ' L/s', 'Q = C·i·A/3,6')}${kpi('Velocidad', fmt(d.V, 2) + ' m/s', okV ? 'no erosiona' : '❌ erosiona: revestir o bajar S')}${kpi('Espaciamiento máx. de descoles', Number.isFinite(Lmax) ? fmt0(Lmax) + ' m' : '—')}${kpi('Ancho superficial', fmt(d.T, 2) + ' m')}${kpi('Froude', fmt(d.Fr, 2))}</div><p class="${okQ && okV ? 'green' : 'red'}">${okQ ? '✅ La cuneta lleva el caudal.' : '❌ No alcanza: profundizar, revestir o poner descoles/alcantarillas más seguidos.'}</p><p class="muted">Manning SI con A = (z₁ + z₂)·y²/2. Velocidades máximas orientativas de Chow (1959); verifica con el Manual de Drenaje para Carreteras INVÍAS (2009).</p>`);
      };
      on(root, '[data-addpiv]', 'click', () => { const P = readPivs(root.querySelector('[data-piv]')); root.querySelector('[data-piv] tbody').insertAdjacentHTML('beforeend', pivRow({ s: (P.at(-1)?.s || 0) + 100, z: P.at(-1)?.z || 100, L: 0 })); });
      on(root, '[data-delpiv]', 'click', (e, b) => b.closest('tr').remove());
      on(root, '[data-calc]', 'click', calc);
      root.addEventListener('change', (e) => { if (e.target.closest('[data-ditch]') || /^d/.test(e.target.dataset.k || '')) ditch(C.grade(readPivs(root.querySelector('[data-piv]')))); });
      if (rec.surveyID) {
        const el = root.querySelector('[data-map]'); map = makeMap(el); const s = get(rec.surveyID), g = L.featureGroup().addTo(map);
        J(s?.pointsJSON, []).forEach((p) => L.circleMarker([p.lat, p.lon], { radius: 3, color: '#ffd60a', weight: 1 }).addTo(g));
        if (g.getLayers().length) map.fitBounds(g.getBounds().pad(0.15));
        const drawL = () => { line?.remove(); if (traced.length) line = L.polyline(traced, { color: '#30d158', weight: 3 }).addTo(map); };
        drawL(); map.on('click', (e) => { traced.push([e.latlng.lat, e.latlng.lng]); rec.alignJSON = JSON.stringify(traced); drawL(); });
      }
      root.addEventListener('change', (e) => { if (e.target.matches('[data-k=surveyID]')) { readInto(root, rec); rec.pivsJSON = JSON.stringify(readPivs(root.querySelector('[data-piv]'))); rec.alignJSON = '[]'; persist(rec).then(() => location.reload()); } });
      calc();
      return () => map?.remove();
    },
  };
}
const pivRow = (p) => `<tr><td><input type="number" step="any" value="${p.s}"></td><td><input type="number" step="any" value="${p.z}"></td><td><input type="number" step="any" value="${p.L || 0}"></td><td><button class="btn ghost" data-delpiv>✕</button></td></tr>`;
const readPivs = (t) => (t ? [...t.querySelectorAll('tbody tr')].map((tr) => { const [s, z, Lc] = [...tr.querySelectorAll('input')].map((i) => num(i.value)); return { s, z, L: Lc }; }).sort((a, b) => a.s - b.s) : []);

// ======================================================================
// 4. Hidrología: cuenca, tc, IDF y caudal
// ======================================================================
function hydroView({ pid, rec }) {
  return {
    title: '🌧️ ' + (rec.name || 'Cuenca'),
    html: `<div class="frm grid3">${ti('name', 'Nombre', rec.name, 'ej. Alcantarilla K0+350')}</div>
<div class="map" data-map style="height:300px"></div><p class="muted">Toca el mapa para dibujar la divisoria de la cuenca (calcula área y perímetro). <button class="btn ghost" data-clr>Borrar</button></p>
<div class="panel grid3">${ni('areaKm2', 'Área', rec.areaKm2, 'km²')}${ni('perimKm', 'Perímetro', rec.perimKm, 'km')}${ni('lengthKm', 'Longitud del cauce principal', rec.lengthKm, 'km')}${ni('hMax', 'Cota máxima del cauce', rec.hMax, 'm')}${ni('hMin', 'Cota en la salida', rec.hMin, 'm')}${ni('hMean', 'Altura media sobre la salida', rec.hMean || '', 'm', 'Para Giandotti; vacío = desnivel/2')}</div>
<div class="panel grid3">${sel('idfMode', 'Curvas IDF', [['regional', 'Regionales Vargas y Díaz-Granados'], ['estacion', 'De estación IDEAM (K, m, c, n)']], rec.idfMode)}${sel('region', 'Región', Object.entries(C.IDF_REGIONS).map(([k, v]) => [k, v.n]), rec.region)}${ni('M', 'M: lluvia máx. diaria promedio anual', rec.M, 'mm', 'Estación IDEAM más cercana (DHIME)')}
${ni('K', 'K (estación)', rec.K)}${ni('m', 'm', rec.m)}${ni('c', 'c', rec.c, 'min')}${ni('n', 'n', rec.n)}
${sel('T', 'Periodo de retorno', [2, 5, 10, 25, 50, 100].map((t) => [t, t + ' años']), rec.T)}${sel('tcMethod', 'Tiempo de concentración', [['promedio', 'Promedio de los métodos'], ['kirpich', 'Kirpich'], ['temez', 'Témez'], ['california', 'California'], ['giandotti', 'Giandotti']], rec.tcMethod)}
${sel('Csel', 'Cobertura (C)', [['', 'Escribir C'], ...C.RUNOFF_C.map(([l, v]) => [v, `${l} (${v})`])], '')}${ni('C', 'Coeficiente de escorrentía C', rec.C)}${ni('CN', 'Número de curva NRCS (CN)', rec.CN)}</div>
<div data-res></div>${ta('notes', 'Notas', rec.notes)}`,
    mount(root) {
      const map = makeMap(root.querySelector('[data-map]')); locateControl(map); let poly;
      const drawP = () => { poly?.remove(); const p = J(rec.polyJSON, []); if (p.length >= 2) poly = L.polygon(p, { color: '#0a84ff', weight: 2, fillOpacity: 0.12 }).addTo(map); if (p.length >= 3) { const m = GeoMath.measure(p.map(([lat, lon]) => ({ lat, lon }))); rec.areaKm2 = +(m.areaM2 / 1e6).toFixed(4); rec.perimKm = +(m.perimeterM / 1000).toFixed(3); root.querySelector('[data-k=areaKm2]').value = rec.areaKm2; root.querySelector('[data-k=perimKm]').value = rec.perimKm; } };
      const p0 = J(rec.polyJSON, []); drawP(); if (p0.length >= 3) map.fitBounds(L.polygon(p0).getBounds().pad(0.2));
      map.on('click', (e) => { const p = J(rec.polyJSON, []); p.push([e.latlng.lat, e.latlng.lng]); rec.polyJSON = JSON.stringify(p); drawP(); calc(); });
      on(root, '[data-clr]', 'click', () => { rec.polyJSON = '[]'; drawP(); });
      const calc = () => {
        readInto(root, rec);
        const H = rec.hMax - rec.hMin, S = rec.lengthKm > 0 ? H / (rec.lengthKm * 1000) : 0, Hm = rec.hMean > 0 ? rec.hMean : H / 2;
        const tcs = { kirpich: C.TC.kirpich(rec.lengthKm * 1000, S), temez: C.TC.temez(rec.lengthKm, S), california: C.TC.california(rec.lengthKm, H), giandotti: C.TC.giandotti(rec.areaKm2, rec.lengthKm, Hm) };
        // el promedio usa Kirpich, Témez y California (cuencas pequeñas y medianas); Giandotti se calibró en cuencas grandes
        // (> ~10 km²) y solo entra al promedio en ellas
        const valid = Object.entries(tcs).filter(([k, v]) => v > 0 && (k !== 'giandotti' || rec.areaKm2 >= 10)).map(([, v]) => v), tc = Math.max(5, rec.tcMethod === 'promedio' ? (valid.length ? valid.reduce((a, b) => a + b, 0) / valid.length : 0) : tcs[rec.tcMethod]);
        const I = (T, t) => (rec.idfMode === 'estacion' ? C.idfStation({ K: rec.K, m: rec.m, c: rec.c, n: rec.n }, T, t) : C.idfVDG(rec.region, T, t, rec.M));
        const i = I(+rec.T, tc), Q = C.rational(rec.C, i, rec.areaKm2), P24 = I(+rec.T, 1440) * 24, Qscs = C.scsRunoff(P24, rec.CN), sh = C.basinShape(rec.areaKm2, rec.perimKm, rec.lengthKm);
        Object.assign(rec, { slope: S, tcMin: tc, iMmH: i, qM3s: Q, p24: P24 });
        const durs = [5, 10, 15, 30, 60, 120, 180, 360];
        root.querySelector('[data-res]').innerHTML = W(`<div class="kpis">${kpi('Pendiente del cauce', fmt(S * 100, 2) + ' %')}${Object.entries(tcs).map(([k, v]) => kpi('tc ' + k, v > 0 ? fmt(v, 1) + ' min' : '—')).join('')}${kpi('tc adoptado', fmt(tc, 1) + ' min', 'mínimo 5 min')}${kpi(`Intensidad (T ${rec.T} años)`, fmt(i, 1) + ' mm/h')}${kpi('Caudal racional', fmt(Q, 3) + ' m³/s', fmt(Q * 1000, 0) + ' L/s')}${kpi('Lluvia 24 h', fmt(P24, 1) + ' mm')}${kpi('Escorrentía NRCS', fmt(Qscs, 1) + ' mm', `CN ${rec.CN} · ${fmt(Qscs / 1000 * rec.areaKm2 * 1e6, 0)} m³`)}${kpi('Kc Gravelius', fmt(sh.kc, 2), sh.kc < 1.25 ? 'redonda: picos altos' : sh.kc < 1.5 ? 'oval' : 'alargada')}</div>
${rec.areaKm2 > 2.5 ? '<p class="orange">⚠️ Área > 2,5 km²: el método racional sobrestima o no aplica (INVÍAS 2009). Usa el hidrograma unitario NRCS o un modelo (HEC-HMS).</p>' : ''}${valid.length > 1 && Math.max(...valid) / Math.min(...valid) > 2.5 ? '<p class="orange">Los tc difieren mucho entre métodos: revisa L, desnivel y escoge con criterio (Kirpich: cuencas pequeñas empinadas; Témez: naturales más grandes).</p>' : ''}
<h3>Curvas IDF</h3>${lineChart([2, 5, 10, 25, 50, 100].map((T, k) => ({ name: T + ' años', color: ['#30d158', '#64d2ff', '#0a84ff', '#ffd60a', '#ff9f0a', '#ff453a'][k], pts: durs.map((t) => [t, I(T, t)]) })), { yLabel: 'mm/h', xFmt: (x) => fmt0(x) + ' min' })}
<table class="tbl"><thead><tr><th>T \\ t</th>${durs.map((t) => `<th>${t}′</th>`).join('')}</tr></thead><tbody>${[2, 5, 10, 25, 50, 100].map((T) => `<tr><td>${T} a</td>${durs.map((t) => `<td>${fmt(I(T, t), 1)}</td>`).join('')}</tr>`).join('')}</tbody></table>
<p class="muted">${rec.idfMode === 'estacion' ? 'IDF de estación: i = K·T^m/(t + c)^n.' : `IDF sintéticas de Vargas y Díaz-Granados (1998), INVÍAS Manual de Drenaje (2009): i = a·T^b·M^d/(t/60)^c, región ${C.IDF_REGIONS[rec.region].n}. Si hay curva IDF del IDEAM cerca, úsala.`} Kirpich (1940), Témez (1978), California (1942), Giandotti (1934; entra al promedio solo si A ≥ 10 km²). Q = C·i·A/3,6.</p>`);
      };
      root.addEventListener('change', (e) => { if (e.target.matches('[data-k=Csel]') && e.target.value) root.querySelector('[data-k=C]').value = e.target.value; calc(); });
      root.addEventListener('input', () => calc());
      calc();
      return () => map.remove();
    },
  };
}

// ======================================================================
// 5. Bitácora de obra
// ======================================================================
const WEATHER = ['☀️ Soleado', '⛅ Nublado', '🌦️ Lluvia ligera', '🌧️ Lluvia fuerte', '⛈️ Tormenta (se suspende)'];
function logView({ pid, rec, isNew }) {
  if (isNew && !rec._gpsAsked) { rec._gpsAsked = true; getGPS(12000).then((g) => { Object.assign(rec, { latitude: g.lat, longitude: g.lon, accuracyM: Math.round(g.acc) }); const el = document.querySelector('[data-gpsl]'); if (el) el.textContent = gpsLine(rec); }).catch(() => {}); }
  return {
    title: '📒 ' + (isNew ? 'Nueva entrada' : rec.activity || 'Bitácora'),
    html: `${photoPanel('Foto de la obra')}<div class="frm grid3">${di('date', 'Fecha', rec.date)}${ti('front', 'Frente / obra', rec.front, 'ej. Box coulvert K0+350')}${ti('activity', 'Actividad', rec.activity, 'ej. Vaciado de placa')}${sel('weather', 'Clima', WEATHER, rec.weather)}${ni('crew', 'Personal', rec.crew, 'personas')}${ti('equipment', 'Equipo', rec.equipment, 'ej. retro, vibrador, mezcladora')}${ni('progressPct', 'Avance acumulado', rec.progressPct, '%')}${ti('author', 'Responsable', rec.author)}</div>
${ta('materials', 'Materiales recibidos o usados', rec.materials)}${ta('incidents', 'Novedades, accidentes, órdenes', rec.incidents)}${ta('notes', 'Observaciones', rec.notes)}
<p class="muted" data-gpsl>${gpsLine(rec)}</p><button class="btn" data-gps>📡 Actualizar GPS</button>`,
    mount(root) {
      wirePhotos(root, rec, 'bitacora');
      on(root, '[data-gps]', 'click', () => gpsInto(rec, () => (root.querySelector('[data-gpsl]').textContent = gpsLine(rec))));
    },
  };
}

// ======================================================================
// 6. Fisuras con la cámara
// ======================================================================
const ELEMENTS = ['Muro', 'Viga', 'Columna', 'Losa / placa', 'Pavimento rígido', 'Pavimento flexible', 'Box / alcantarilla', 'Muro de contención', 'Mampostería', 'Otro'];
function crackView({ pid, rec }) {
  return {
    title: '🔍 ' + (rec.code || 'Fisura'),
    html: `${photoPanel('Foto de la fisura')}
<div class="panel"><h3>Medir en la foto</h3><p class="muted">1) Pon en la foto una referencia de largo conocido (tarjeta de 85,6 mm, regla o fisurómetro), paralela a la pared. 2) Marca sus dos extremos. 3) Marca dos puntos a lado y lado de la fisura, atravesándola: la app lee el perfil de brillo y calcula el ancho.</p>
<div class="grid3">${ni('refMm', 'Largo de la referencia', rec.refMm, 'mm', 'Tarjeta ID-1 = 85,6 mm')}</div>
<div class="btns"><button class="btn" data-mode="ref">📏 Marcar referencia</button><button class="btn" data-mode="w">↔️ Marcar ancho</button><button class="btn" data-mode="len">〰️ Marcar largo</button></div>
<canvas data-cv style="width:100%;touch-action:manipulation;border-radius:10px;background:#000" hidden></canvas><p class="muted" data-cvl>Toma o elige la foto arriba.</p></div>
<div class="frm grid3">${ti('code', 'Código de la fisura', rec.code, 'ej. F-01 (para seguirla en el tiempo)')}${sel('element', 'Elemento', ELEMENTS, rec.element)}${sel('exposure', 'Exposición (ACI 224R-01)', C.ACI_CRACK.map(([k, l, v]) => [k, `${l} (≤ ${v} mm)`]), rec.exposure)}${di('date', 'Fecha', rec.date)}
${ni('widthMm', 'Ancho', rec.widthMm, 'mm', 'Calculado en la foto o leído con fisurómetro')}${ni('lengthM', 'Largo', rec.lengthM, 'm')}${sel('pattern', 'Patrón', ['Vertical', 'Horizontal', 'Diagonal (45°)', 'En mapa / piel de cocodrilo', 'Escalonada en mampostería', 'Longitudinal', 'Transversal'], rec.pattern)}${sel('moving', 'Testigo de yeso', ['Sin testigo', 'Testigo intacto', 'Testigo fisurado (activa)'], rec.moving)}</div>
<div data-res></div>${ta('notes', 'Observaciones (causa probable, humedad, óxido)', rec.notes)}<p class="muted" data-gpsl>${gpsLine(rec)}</p><button class="btn" data-gps>📡 GPS aquí</button>`,
    mount(root) {
      const cv = root.querySelector('[data-cv]'), lbl = root.querySelector('[data-cvl]'), ctx = cv.getContext('2d', { willReadFrequently: true });
      let img = null, mode = null, taps = [], marks = { ref: J(rec.refPxJSON, null), w: null, len: [] };
      const res = () => {
        readInto(root, rec); const prev = rec.code ? list('crack', pid).filter((x) => x.code === rec.code && x.id !== rec.id) : []; const c = C.crackClass(rec.widthMm, rec.exposure), hist = prev.concat(rec.widthMm > 0 ? [{ ...rec }] : []).sort((a, b) => (a.date || '').localeCompare(b.date || '')), t = C.crackTrend(hist);
        root.querySelector('[data-res]').innerHTML = rec.widthMm > 0 ? W(`<div class="kpis">${kpi('Ancho', fmt(rec.widthMm, 2) + ' mm', c.cls)}${kpi('Límite ACI 224R', fmt(c.limit, 2) + ' mm', c.ok ? '✅ dentro' : '❌ excede')}${rec.scaleMmPx ? kpi('Resolución', fmt(rec.scaleMmPx, 3) + ' mm/px', rec.scaleMmPx > rec.widthMm / 3 ? '⚠️ acércate más' : 'suficiente') : ''}${t.n > 1 ? kpi('Cambio', `${t.growth >= 0 ? '+' : ''}${fmt(t.growth, 2)} mm`, `${fmt(t.rate, 3)} mm/mes`) : ''}</div>
${t.n > 1 ? lineChart([{ color: t.active ? '#ff453a' : '#30d158', pts: hist.map((h) => [new Date(h.date).getTime(), h.widthMm]), dots: true }], { yMin: 0, yLabel: 'mm', xFmt: (x) => new Date(x).toLocaleDateString('es-CO') }) : '<p class="muted">Mide la misma fisura (mismo código) otro día para ver si crece.</p>'}
<p class="${t.active || !c.ok || rec.widthMm >= 1 || rec.moving === 'Testigo fisurado (activa)' ? 'red' : 'muted'}">${t.active || rec.moving === 'Testigo fisurado (activa)' ? '⚠️ Fisura ACTIVA: consulta a un ingeniero estructural. ' : ''}${rec.widthMm >= 1 ? 'Ancho ≥ 1 mm: revisar causa (asentamiento, sobrecarga, corrosión). ' : ''}La precisión depende de la resolución: cada píxel vale ${rec.scaleMmPx ? fmt(rec.scaleMmPx, 3) + ' mm' : '—'}; para fisuras < 0,3 mm usa el fisurómetro.</p>`) : '';
      };
      const fit = () => { if (!img) return; const s = Math.min(1, 1400 / Math.max(img.width, img.height)); cv.width = Math.round(img.width * s); cv.height = Math.round(img.height * s); cv.hidden = false; redraw(); };
      const redraw = () => {
        if (!img) return; ctx.drawImage(img, 0, 0, cv.width, cv.height); ctx.lineWidth = Math.max(2, cv.width / 300);
        const seg = (p, col) => { if (!p || p.length < 2) return; ctx.strokeStyle = col; ctx.beginPath(); ctx.moveTo(p[0][0], p[0][1]); p.slice(1).forEach((q) => ctx.lineTo(q[0], q[1])); ctx.stroke(); p.forEach((q) => { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(q[0], q[1], ctx.lineWidth * 2, 0, 7); ctx.fill(); }); };
        seg(marks.ref, '#ffd60a'); seg(marks.w, '#ff453a'); seg(marks.len, '#30d158'); seg(taps, '#fff');
      };
      root.addEventListener('civil-photo', async (e) => { img = await createImageBitmap(e.detail); marks = { ref: null, w: null, len: [] }; rec.scaleMmPx = 0; fit(); lbl.textContent = 'Ahora marca la referencia.'; });
      // la última foto guardada se carga para medir de nuevo
      (async () => { const ph = J(rec.photosJSON, []); if (ph.length) { try { img = await createImageBitmap(await loadFile(ph.at(-1))); fit(); lbl.textContent = 'Foto cargada. Marca la referencia o el ancho.'; } catch {} } })();
      on(root, '[data-mode]', 'click', (e, b) => { if (!img) return toast('Primero toma la foto.'); mode = b.dataset.mode; taps = []; lbl.textContent = mode === 'ref' ? 'Toca los dos extremos de la referencia.' : mode === 'w' ? 'Toca un punto a cada lado de la fisura (atravesándola, 1–2 cm de margen).' : 'Toca puntos a lo largo de la fisura; vuelve a tocar «Marcar largo» para terminar.'; if (mode === 'len' && marks.len.length) { mode = null; } });
      cv.addEventListener('click', (e) => {
        if (!mode) return; const r = cv.getBoundingClientRect(), p = [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height]; taps.push(p); redraw();
        if (mode === 'ref' && taps.length === 2) { marks.ref = taps; rec.refPxJSON = JSON.stringify(taps); readInto(root, rec); rec.scaleMmPx = C.mmPerPx(Math.hypot(taps[1][0] - taps[0][0], taps[1][1] - taps[0][1]), rec.refMm); lbl.textContent = `Escala: ${fmt(rec.scaleMmPx, 3)} mm por píxel. Ahora marca el ancho.`; mode = null; taps = []; redraw(); res(); }
        else if (mode === 'w' && taps.length === 2) {
          marks.w = taps; const [a, b] = taps, n = Math.max(10, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]))), prof = [];
          ctx.drawImage(img, 0, 0, cv.width, cv.height); const raw = ctx.getImageData(0, 0, cv.width, cv.height).data;
          for (let k = 0; k <= n; k++) { const x = Math.round(a[0] + (b[0] - a[0]) * k / n), y = Math.round(a[1] + (b[1] - a[1]) * k / n), i = (y * cv.width + x) * 4; prof.push(0.299 * raw[i] + 0.587 * raw[i + 1] + 0.114 * raw[i + 2]); }
          const px = C.crackWidthPx(prof) * Math.hypot(b[0] - a[0], b[1] - a[1]) / n;
          if (!rec.scaleMmPx) { lbl.textContent = 'Falta la referencia: márcala para pasar de píxeles a mm.'; }
          else if (!(px > 0)) lbl.textContent = 'No se distingue la fisura en ese trazo (poco contraste). Mide con fisurómetro y escribe el ancho.';
          else { rec.widthMm = Math.round(px * rec.scaleMmPx * 100) / 100; root.querySelector('[data-k=widthMm]').value = rec.widthMm; lbl.textContent = `Ancho: ${fmt(px, 1)} px = ${fmt(rec.widthMm, 2)} mm.`; }
          mode = null; taps = []; redraw(); res();
        } else if (mode === 'len') { marks.len = taps.slice(); if (rec.scaleMmPx && taps.length > 1) { let L2 = 0; for (let i = 1; i < taps.length; i++) L2 += Math.hypot(taps[i][0] - taps[i - 1][0], taps[i][1] - taps[i - 1][1]); rec.lengthM = Math.round(L2 * rec.scaleMmPx) / 1000; root.querySelector('[data-k=lengthM]').value = rec.lengthM; lbl.textContent = `Largo: ${fmt(rec.lengthM, 3)} m (toca «Marcar largo» para terminar).`; } }
      });
      wirePhotos(root, rec, 'fisuras');
      on(root, '[data-gps]', 'click', () => gpsInto(rec, () => (root.querySelector('[data-gpsl]').textContent = gpsLine(rec))));
      root.addEventListener('input', res); res();
      if (!rec.latitude) gpsInto(rec, () => (root.querySelector('[data-gpsl]').textContent = gpsLine(rec)));
    },
  };
}

// ======================================================================
// 7. Agregados y concreto
// ======================================================================
const MIXES = [['1:2:3', 2, 3], ['1:2:4', 2, 4], ['1:2,5:3,5', 2.5, 3.5], ['1:3:6 (concreto pobre)', 3, 6], ['1:3 mortero', 3, 0], ['1:4 mortero', 4, 0]];
function aggregateView({ pid, rec }) {
  return {
    title: '🪨 ' + (rec.name || 'Agregados'),
    html: `${photoPanel('Foto de la pila')}<div class="frm grid3">${ti('name', 'Nombre', rec.name, 'ej. Arena patio norte')}${sel('material', 'Material', C.BULK.map(([l, v]) => [l, `${l} (${v} t/m³)`]), rec.material)}${ni('bulk', 'Peso unitario suelto', rec.bulk, 't/m³')}${sel('shape', 'Forma de la pila', Object.entries(C.PILES).map(([k, v]) => [k, v.n]), rec.shape)}
${ni('r', 'Radio de la base (cono)', rec.r, 'm')}${ni('b', 'Ancho de la base', rec.b, 'm')}${ni('L', 'Largo', rec.L, 'm')}${ni('A1', 'Área de la base A1', rec.A1, 'm²')}${ni('A2', 'Área de la cima A2', rec.A2, 'm²')}${ni('h', 'Altura', rec.h, 'm')}${ni('truckM3', 'Capacidad de la volqueta', rec.truckM3, 'm³')}${ni('priceM3', 'Precio por m³', rec.priceM3, '$')}</div>
<div data-res></div>
<div class="panel"><h3>Concreto o mortero</h3><div class="grid3">${sel('mix', 'Dosificación (volumen)', MIXES.map((m) => [m[0], m[0]]), rec.mix)}${ni('concM3', 'Volumen a vaciar', rec.concM3, 'm³')}${ni('wc', 'Relación agua/cemento', rec.wc)}${ni('waste', 'Desperdicio', rec.waste, '%')}</div><div data-mix></div></div>
${ta('notes', 'Notas', rec.notes)}<p class="muted" data-gpsl>${gpsLine(rec)}</p><button class="btn" data-gps>📡 GPS aquí</button>
<p class="muted">Para pilas irregulares usa «Acopio con LiDAR» en la app del iPhone o un levantamiento con dron y «Corte y relleno».</p>`,
    mount(root) {
      wirePhotos(root, rec, 'agregados');
      const calc = (e) => {
        if (e?.target?.matches('[data-k=material]')) { const b = C.BULK.find((x) => x[0] === e.target.value); if (b) root.querySelector('[data-k=bulk]').value = b[1]; }
        readInto(root, rec); const V = C.PILES[rec.shape].f(rec); rec.volumeM3 = V; rec.massT = V * rec.bulk; rec.trips = C.trips(V, rec.truckM3);
        root.querySelector('[data-res]').innerHTML = W(`<div class="kpis">${kpi('Volumen', fmt(V, 2) + ' m³')}${kpi('Masa', fmt(rec.massT, 2) + ' t')}${kpi('Viajes', fmt0(rec.trips), `de ${fmt(rec.truckM3, 1)} m³`)}${rec.priceM3 ? kpi('Valor', '$' + fmt0(V * rec.priceM3)) : ''}</div><p class="muted">Cono V = π·r²·h/3 · prisma V = b·h/2·L · tronco V = h/3·(A1 + A2 + √(A1·A2)). Peso unitario suelto orientativo: mídelo con un balde de volumen conocido (INV E-217).</p>`);
        const mx = MIXES.find((m) => m[0] === rec.mix) || MIXES[0], vol = rec.concM3 * (1 + rec.waste / 100), m = C.concreteMix(mx[1], mx[2], vol, rec.wc, mx[2] ? 1.54 : 1.3);
        root.querySelector('[data-mix]').innerHTML = W(`<div class="kpis">${kpi('Cemento', fmt(m.cemKg, 0) + ' kg', fmt(Math.ceil(m.bags), 0) + ' bultos de 50 kg')}${kpi('Arena', fmt(m.sandM3, 2) + ' m³', fmt(m.sandM3 * 1.55, 2) + ' t')}${mx[2] ? kpi('Grava', fmt(m.gravelM3, 2) + ' m³', fmt(m.gravelM3 * 1.5, 2) + ' t') : ''}${kpi('Agua', fmt(m.waterL, 0) + ' L')}</div><p class="muted">Método de volumen seco (factor ${mx[2] ? '1,54 concreto' : '1,30 mortero'}), cemento 1440 kg/m³. Es una dosificación de obra: para concreto estructural la resistencia se diseña y se verifica con cilindros (NSR-10 C.5; NTC 673).</p>`);
      };
      root.addEventListener('input', calc); root.addEventListener('change', calc); calc();
      on(root, '[data-gps]', 'click', () => gpsInto(rec, () => (root.querySelector('[data-gpsl]').textContent = gpsLine(rec))));
    },
  };
}

// ======================================================================
// 8. Laboratorio de suelos
// ======================================================================
export function labResult(r) {
  const d = J(r.dataJSON, {});
  if (r.testType === 'granulometria') {
    const g = C.gradation((d.sieves || []).filter((s) => s.ret > 0 || s.mm), d.total || 0);
    const att = latestAtt(r); const u = C.uscs({ ...g, LL: att?.LL, PI: att?.PI });
    return { g, u, summary: `Finos ${fmt(g.fines, 1)} % · ${u.symbol}` };
  }
  if (r.testType === 'atterberg') {
    const tr = (d.ll || []).filter((t) => t.N > 0 && t.dry > t.tare).map((t) => ({ N: t.N, w: C.moisture(t.wet, t.dry, t.tare) }));
    const pls = (d.pl || []).filter((t) => t.dry > t.tare).map((t) => C.moisture(t.wet, t.dry, t.tare));
    const ll = tr.length ? C.liquidLimit(tr) : null, pl = pls.length ? C.plasticLimit(pls) : null;
    const LL = ll?.LL, PL = pl?.PL, np = d.np || (Number.isFinite(LL) && Number.isFinite(PL) && PL >= LL), PI = np ? 0 : LL - PL;
    return { tr, ll, pl, LL, PL, PI, np, cls: Number.isFinite(LL) && Number.isFinite(PI) ? C.plasticity(LL, PI) : null, summary: Number.isFinite(LL) ? `LL ${fmt(LL, 1)} · LP ${np ? 'NP' : fmt(PL, 1)} · IP ${fmt(PI, 1)}` : 'incompleto' };
  }
  const vol = d.vol || C.MOLDS[d.mold] || 943.9;
  const trials = (d.trials || []).filter((t) => t.mass > d.moldMass && t.dry > t.tare).map((t) => ({ wetG: t.mass - d.moldMass, w: C.moisture(t.wet, t.dry, t.tare) }));
  const p = C.proctor(trials, vol, d.Gs || 2.65);
  return { p, vol, summary: Number.isFinite(p.gdmax) ? `γd máx ${fmt(p.gdmax, 2)} kN/m³ · w ópt ${fmt(p.wopt, 1)} %` : 'incompleto' };
}
function latestAtt(r) {
  const a = list('lab', r.projectID).filter((x) => x.testType === 'atterberg' && x.sampleCode && x.sampleCode === r.sampleCode).sort((x, y) => (y.date || '').localeCompare(x.date || ''))[0];
  return a ? labResult(a) : null;
}
function labView({ pid, rec }) {
  const d = J(rec.dataJSON, {}), t = rec.testType;
  const head = `<div class="frm grid3">${ti('sampleCode', 'Código de la muestra', rec.sampleCode, 'ej. AP-1 0,5–1,0 m')}${di('date', 'Fecha', rec.date)}${ti('location', 'Sitio / apique', rec.location)}${ni('depthM', 'Profundidad', rec.depthM, 'm')}${ti('operator', 'Laboratorista', rec.operator)}</div>`;
  const cell = (v, k) => `<td><input type="number" step="any" data-c="${k}" value="${v ?? ''}"></td>`;
  let body = '';
  if (t === 'granulometria') {
    const sv = d.sieves?.length ? d.sieves : C.SIEVES.map(([n, mm]) => ({ n, mm, ret: '' }));
    body = `<div class="panel"><h3>Tamizado (INV E-123-13)</h3><div class="grid3"><label class="fld"><span>Masa seca total de la muestra</span><div class="inp"><input type="number" step="any" data-g="total" value="${d.total ?? ''}"><span class="unit">g</span></div><small>Antes del lavado por el N.º 200</small></label></div>
<table class="tbl" data-tab><thead><tr><th>Tamiz</th><th>mm</th><th>Retenido (g)</th></tr></thead><tbody>${sv.map((s) => `<tr data-mm="${s.mm}" data-n="${esc(s.n)}"><td>${esc(s.n)}</td><td>${s.mm}</td>${cell(s.ret, 'ret')}</tr>`).join('')}</tbody></table>
<p class="muted">Lo que pasa el N.º 200 (incluido lo lavado) es la diferencia con la masa total. Tolerancia: la suma de retenidos + fondo no debe diferir más de 0,3 % de la masa antes de tamizar (INV E-123).</p></div>`;
  } else if (t === 'atterberg') {
    const ll = d.ll?.length ? d.ll : [{}, {}, {}], pl = d.pl?.length ? d.pl : [{}, {}];
    body = `<div class="panel"><h3>Límite líquido (INV E-125-13, cazuela de Casagrande)</h3><table class="tbl" data-ll><thead><tr><th>Golpes N</th><th>Húmedo + rec. (g)</th><th>Seco + rec. (g)</th><th>Recipiente (g)</th></tr></thead><tbody>${ll.map((x) => `<tr>${cell(x.N, 'N')}${cell(x.wet, 'wet')}${cell(x.dry, 'dry')}${cell(x.tare, 'tare')}</tr>`).join('')}</tbody></table><button class="btn" data-addll>＋ Punto</button><p class="muted">3 puntos entre 15 y 35 golpes (uno por encima y otro por debajo de 25). Con un solo punto (20–30 golpes) se usa LL = w·(N/25)^0,121.</p></div>
<div class="panel"><h3>Límite plástico (INV E-126-13)</h3><table class="tbl" data-pl><thead><tr><th>Húmedo + rec. (g)</th><th>Seco + rec. (g)</th><th>Recipiente (g)</th></tr></thead><tbody>${pl.map((x) => `<tr>${cell(x.wet, 'wet')}${cell(x.dry, 'dry')}${cell(x.tare, 'tare')}</tr>`).join('')}</tbody></table><label class="row check"><input type="checkbox" data-np ${d.np ? 'checked' : ''}> No plástico (NP)</label></div>`;
  } else {
    const tr = d.trials?.length ? d.trials : [{}, {}, {}, {}, {}];
    body = `<div class="panel"><h3>Compactación Proctor</h3><div class="grid3">${sel('ptype', 'Ensayo', Object.entries(C.PROCTOR).map(([k, v]) => [k, v.n]), d.ptype || 'modificado').replace('data-k=', 'data-g=')}${sel('mold', 'Molde', Object.entries(C.MOLDS).map(([k, v]) => [k, `${k} (${v} cm³)`]), d.mold || '4"').replace('data-k=', 'data-g=')}
<label class="fld"><span>Volumen medido del molde</span><div class="inp"><input type="number" step="any" data-g="vol" value="${d.vol ?? ''}"><span class="unit">cm³</span></div><small>Vacío = nominal</small></label><label class="fld"><span>Masa del molde</span><div class="inp"><input type="number" step="any" data-g="moldMass" value="${d.moldMass ?? ''}"><span class="unit">g</span></div></label><label class="fld"><span>Gravedad específica Gs</span><div class="inp"><input type="number" step="any" data-g="Gs" value="${d.Gs ?? 2.65}"></div><small>INV E-128; 2,65 si no se ha medido</small></label><label class="fld"><span>γd de campo (para % de compactación)</span><div class="inp"><input type="number" step="any" data-g="field" value="${d.field ?? ''}"><span class="unit">kN/m³</span></div><small>Cono de arena INV E-161 o densímetro nuclear</small></label></div>
<table class="tbl" data-pr><thead><tr><th>Molde + suelo (g)</th><th>Húmedo + rec. (g)</th><th>Seco + rec. (g)</th><th>Recipiente (g)</th></tr></thead><tbody>${tr.map((x) => `<tr>${cell(x.mass, 'mass')}${cell(x.wet, 'wet')}${cell(x.dry, 'dry')}${cell(x.tare, 'tare')}</tr>`).join('')}</tbody></table><button class="btn" data-addpr>＋ Punto</button><p class="muted" data-pinfo></p></div>`;
  }
  return {
    title: (LAB[t]?.[0] || '🧪') + ' ' + (LAB[t]?.[1] || 'Ensayo'),
    html: head + body + '<div data-res></div>' + ta('notes', 'Observaciones', rec.notes),
    beforeSave(r) { r.dataJSON = JSON.stringify(collect(document.querySelector('main'))); r.summary = labResult(r).summary; },
    mount(root) {
      const calc = () => {
        rec.dataJSON = JSON.stringify(collect(root)); readInto(root, rec); const R = labResult(rec); rec.summary = R.summary; const out = root.querySelector('[data-res]');
        if (t === 'granulometria') {
          const { g, u } = R; if (!(J(rec.dataJSON, {}).total > 0)) { out.innerHTML = W('<p class="muted">Escribe la masa total y los retenidos.</p>'); return; }
          const sumRet = g.rows.reduce((a, r) => a + r.ret, 0);
          out.innerHTML = W(`<div class="kpis">${kpi('Grava', fmt(g.gravel, 1) + ' %')}${kpi('Arena', fmt(g.sand, 1) + ' %')}${kpi('Finos (pasa N.º 200)', fmt(g.fines, 1) + ' %')}${kpi('D10 / D30 / D60', `${f2(g.D10, 3)} / ${f2(g.D30, 3)} / ${f2(g.D60, 3)} mm`)}${kpi('Cu', f2(g.Cu, 1))}${kpi('Cc', f2(g.Cc, 2))}${kpi('USCS', u.symbol, u.name)}</div>
${xyChart([{ color: '#0a84ff', pts: [...g.rows].reverse().map((r) => [r.mm, r.pass]), dots: true }], { xlog: true, rev: true, yMin: 0, yMax: 100, xl: 'tamaño (mm, log)', yl: '% que pasa' })}
<table class="tbl"><thead><tr><th>mm</th><th>Ret. (g)</th><th>% ret.</th><th>% ret. acum.</th><th>% pasa</th></tr></thead><tbody>${g.rows.map((r) => `<tr><td>${r.mm}</td><td>${fmt(r.ret, 1)}</td><td>${fmt(r.pct, 2)}</td><td>${fmt(r.cum, 2)}</td><td>${fmt(r.pass, 2)}</td></tr>`).join('')}</tbody></table>
<p class="muted">Pasa el N.º 200 (lavado + fondo): ${fmt(J(rec.dataJSON, {}).total - sumRet, 1)} g. Cu = D60/D10, Cc = D30²/(D10·D60). ${g.fines >= 12 && !latestAtt(rec) ? 'Para clasificar los finos registra los límites con el mismo código de muestra.' : ''} USCS según ASTM D2487.</p>`);
        } else if (t === 'atterberg') {
          const { tr, ll, LL, PL, PI, np, cls, pl } = R; if (!ll) { out.innerHTML = W('<p class="muted">Completa al menos un punto del límite líquido.</p>'); return; }
          const xs = tr.map((p) => p.N), fl = ll.b !== undefined ? [[Math.min(10, ...xs), ll.a + ll.b * Math.log10(Math.min(10, ...xs))], [Math.max(40, ...xs), ll.a + ll.b * Math.log10(Math.max(40, ...xs))]] : [];
          const lls = [...Array(11)].map((_, i) => i * 10);
          out.innerHTML = W(`<div class="kpis">${kpi('Límite líquido', fmt(LL, 1) + ' %', ll.method)}${kpi('Límite plástico', np ? 'NP' : fmt(PL, 1) + ' %', pl && !pl.ok ? '⚠️ repetir: difieren > 1,4' : '')}${kpi('Índice de plasticidad', np ? 'NP' : fmt(PI, 1) + ' %')}${Number.isFinite(ll.flowIndex) ? kpi('Índice de flujo', fmt(ll.flowIndex, 2), `R² ${fmt(ll.r2, 3)}`) : ''}${cls ? kpi('Carta de plasticidad', cls.group, cls.aboveU ? '⚠️ sobre la línea U: revisar datos' : '') : ''}</div>
<h3>Curva de fluidez</h3>${xyChart([{ color: '#0a84ff', pts: tr.map((p) => [p.N, p.w]), dots: true, line: false }, ...(fl.length ? [{ color: '#ffd60a', pts: fl }] : []), { color: '#ff453a', pts: [[25, Math.min(...tr.map((p) => p.w), LL) - 1], [25, Math.max(...tr.map((p) => p.w), LL) + 1]], dash: true }], { xlog: true, xl: 'golpes N (log)', yl: 'humedad %' })}
<h3>Carta de Casagrande</h3>${xyChart([{ name: 'Línea A', color: '#ff9f0a', pts: lls.filter((x) => x >= 20).map((x) => [x, 0.73 * (x - 20)]) }, { name: 'Línea U', color: '#8e8e93', dash: true, pts: lls.filter((x) => x >= 8 && 0.9 * (x - 8) <= 70).map((x) => [x, 0.9 * (x - 8)]) }, { color: '#ffffff', pts: [[50, 0], [50, 60]], dash: true }, { name: 'Muestra', color: '#ff453a', pts: [[LL, np ? 0 : PI]], dots: true, line: false }], { xMin: 0, xMax: 100, yMin: 0, yMax: 60, xl: 'LL (%)', yl: 'IP (%)' })}`);
        } else {
          const { p } = R, dd = J(rec.dataJSON, {}); const info = C.PROCTOR[dd.ptype || 'modificado']; root.querySelector('[data-pinfo]').textContent = `${info.n}: energía ${info.energy} kN·m/m³, ${info.layers} capas, ${info.blows} golpes, martillo ${info.hammer}.`;
          if (p.pts.length < 1) { out.innerHTML = W('<p class="muted">Escribe la masa del molde y los puntos (mínimo 4 para la curva).</p>'); return; }
          const ws = p.pts.map((q) => q.w), w0 = Math.min(...ws) - 2, w1 = Math.max(...ws) + 2, curve = p.fit ? [...Array(41)].map((_, i) => { const w = w0 + (w1 - w0) * i / 40; return [w, p.fit.f(w)]; }) : [];
          const zav = [...Array(21)].map((_, i) => { const w = w0 + (w1 - w0) * i / 20; return [w, p.zav(w)]; }).filter((q) => q[1] <= Math.max(...p.pts.map((x) => x.gd)) * 1.12);
          const gc = dd.field > 0 ? C.compaction(dd.field, p.gdmax) : 0;
          out.innerHTML = W(`<div class="kpis">${kpi('γd máximo', fmt(p.gdmax, 2) + ' kN/m³', fmt(p.gdmax / 9.80665, 3) + ' g/cm³')}${kpi('Humedad óptima', fmt(p.wopt, 1) + ' %')}${gc ? kpi('Compactación en campo', fmt(gc, 1) + ' %', gc >= 95 ? '✅ ≥ 95 %' : '❌ < 95 %: recompactar') : ''}${p.fit ? '' : kpi('Ajuste', '—', 'Faltan puntos a ambos lados del óptimo')}</div>
${xyChart([{ name: 'Puntos', color: '#0a84ff', pts: p.pts.map((q) => [q.w, q.gd]), dots: true, line: false }, ...(curve.length ? [{ name: 'Ajuste', color: '#ffd60a', pts: curve }] : []), { name: 'Saturación 100 %', color: '#ff453a', dash: true, pts: zav }], { xl: 'humedad w (%)', yl: 'γd (kN/m³)' })}
<table class="tbl"><thead><tr><th>w (%)</th><th>ρ (g/cm³)</th><th>γ (kN/m³)</th><th>γd (kN/m³)</th><th>Saturación (%)</th></tr></thead><tbody>${p.pts.map((q) => `<tr><td>${fmt(q.w, 1)}</td><td>${fmt(q.rho, 3)}</td><td>${fmt(q.gamma, 2)}</td><td>${fmt(q.gd, 2)}</td><td>${f2(q.sat, 0)}</td></tr>`).join('')}</tbody></table>
<p class="muted">γ = M·g/V; γd = γ/(1 + w); curva de saturación γd = Gs·γw/(1 + w·Gs). Ajuste parabólico por mínimos cuadrados. El % de compactación exigido lo fija la especificación (INVÍAS art. 220/330, contrato).</p>`);
        }
      };
      on(root, '[data-addll]', 'click', () => root.querySelector('[data-ll] tbody').insertAdjacentHTML('beforeend', `<tr>${['N', 'wet', 'dry', 'tare'].map((k) => `<td><input type="number" step="any" data-c="${k}"></td>`).join('')}</tr>`));
      on(root, '[data-addpr]', 'click', () => root.querySelector('[data-pr] tbody').insertAdjacentHTML('beforeend', `<tr>${['mass', 'wet', 'dry', 'tare'].map((k) => `<td><input type="number" step="any" data-c="${k}"></td>`).join('')}</tr>`));
      root.addEventListener('input', calc); root.addEventListener('change', calc); calc();
    },
  };
}
/** Lee las tablas del ensayo a un objeto de datos. */
function collect(root) {
  const d = {}; const rows = (sel_) => [...root.querySelectorAll(`${sel_} tbody tr`)].map((tr) => Object.fromEntries([...tr.querySelectorAll('[data-c]')].map((i) => [i.dataset.c, i.value === '' ? undefined : num(i.value)])));
  root.querySelectorAll('[data-g]').forEach((i) => { d[i.dataset.g] = i.tagName === 'SELECT' ? i.value : i.value === '' ? undefined : num(i.value); });
  const tab = root.querySelector('[data-tab]'); if (tab) d.sieves = [...tab.querySelectorAll('tbody tr')].map((tr) => ({ n: tr.dataset.n, mm: +tr.dataset.mm, ret: num(tr.querySelector('input').value) || 0 }));
  if (root.querySelector('[data-ll]')) { d.ll = rows('[data-ll]'); d.pl = rows('[data-pl]'); d.np = !!root.querySelector('[data-np]')?.checked; }
  if (root.querySelector('[data-pr]')) d.trials = rows('[data-pr]');
  return d;
}

// ======================================================================
// 9. Historial y comparación del bloque
// ======================================================================
const COLORS = ['#0a84ff', '#ff9f0a', '#30d158', '#ff453a', '#bf5af2', '#64d2ff'];
export async function civilHistory({ pid }) {
  const L_ = (k) => list(k, pid).sort((a, b) => (a.date || a.createdAt || '').localeCompare(b.date || b.createdAt || ''));
  const cracks = L_('crack'), codes = [...new Set(cracks.map((c) => c.code).filter(Boolean))];
  const labs = L_('lab'), gr = labs.filter((l) => l.testType === 'granulometria'), pr = labs.filter((l) => l.testType === 'proctor'), at = labs.filter((l) => l.testType === 'atterberg');
  const ew = L_('earthwork').filter((e) => e.cut || e.fill), hy = L_('hydro').filter((h) => h.qM3s > 0), logs = L_('civlog').filter((l) => l.progressPct > 0);
  const t = (r) => new Date(r.date || r.createdAt).getTime();
  const sec = (title, inner) => `<div class="panel"><h3>${title}</h3>${inner}</div>`;
  return {
    title: '📈 Historial y comparación', back: '#/b/6',
    html: `<p class="muted">Compara registros del mismo tipo en el tiempo o entre sí. Toca un registro en la lista de cada herramienta para verlo completo.</p>
${sec('🔍 Ancho de fisuras en el tiempo', codes.length ? lineChart(codes.slice(0, 6).map((cd, i) => ({ name: cd, color: COLORS[i], dots: true, pts: cracks.filter((c) => c.code === cd).map((c) => [t(c), c.widthMm]) })), { yMin: 0, yLabel: 'mm', xFmt: (x) => new Date(x).toLocaleDateString('es-CO') }) + `<p class="muted">${codes.slice(0, 6).map((cd, i) => { const tr = C.crackTrend(cracks.filter((c) => c.code === cd)); return `<b style="color:${COLORS[i]}">■ ${esc(cd)}</b> ${tr.n > 1 ? `${tr.growth >= 0 ? '+' : ''}${fmt(tr.growth, 2)} mm${tr.active ? ' ⚠️' : ''}` : '1 medición'}`; }).join(' · ')}</p>` : empty('Mide fisuras con código para seguirlas.'))}
${sec('📒 Avance de obra', logs.length > 1 ? lineChart([{ color: '#ff9f0a', dots: true, pts: logs.map((l) => [t(l), l.progressPct]) }], { yMin: 0, yMax: 100, yLabel: '%', xFmt: (x) => new Date(x).toLocaleDateString('es-CO') }) : empty('Registra el avance en la bitácora.'))}
${sec('📊 Curvas granulométricas', gr.length ? xyChart(gr.slice(-6).map((l, i) => ({ name: l.sampleCode || dateStr(l.date), color: COLORS[i], dots: true, pts: [...labResult(l).g.rows].reverse().map((r) => [r.mm, r.pass]) })), { xlog: true, rev: true, yMin: 0, yMax: 100, xl: 'mm (log)', yl: '% pasa' }) + `<table class="tbl"><thead><tr><th>Muestra</th><th>Fecha</th><th>Grava</th><th>Arena</th><th>Finos</th><th>Cu</th><th>Cc</th><th>USCS</th></tr></thead><tbody>${gr.map((l) => { const { g, u } = labResult(l); return `<tr><td>${esc(l.sampleCode)}</td><td>${dateStr(l.date)}</td><td>${fmt(g.gravel, 1)}</td><td>${fmt(g.sand, 1)}</td><td>${fmt(g.fines, 1)}</td><td>${f2(g.Cu, 1)}</td><td>${f2(g.Cc, 2)}</td><td>${u.symbol}</td></tr>`; }).join('')}</tbody></table>` : empty('Sin granulometrías.'))}
${sec('🔨 Curvas Proctor', pr.length ? xyChart(pr.slice(-6).map((l, i) => { const { p } = labResult(l); const ws = p.pts.map((q) => q.w); return { name: l.sampleCode || dateStr(l.date), color: COLORS[i], pts: p.fit ? [...Array(21)].map((_, k) => { const w = Math.min(...ws) + (Math.max(...ws) - Math.min(...ws)) * k / 20; return [w, p.fit.f(w)]; }) : p.pts.map((q) => [q.w, q.gd]), dots: !p.fit }; }), { xl: 'w (%)', yl: 'γd (kN/m³)' }) + `<table class="tbl"><thead><tr><th>Muestra</th><th>Fecha</th><th>γd máx</th><th>w ópt</th></tr></thead><tbody>${pr.map((l) => { const { p } = labResult(l); return `<tr><td>${esc(l.sampleCode)}</td><td>${dateStr(l.date)}</td><td>${f2(p.gdmax, 2)}</td><td>${f2(p.wopt, 1)}</td></tr>`; }).join('')}</tbody></table>` : empty('Sin ensayos Proctor.'))}
${sec('💧 Límites de Atterberg', at.length ? `<table class="tbl"><thead><tr><th>Muestra</th><th>Fecha</th><th>LL</th><th>LP</th><th>IP</th><th>Grupo</th></tr></thead><tbody>${at.map((l) => { const r = labResult(l); return `<tr><td>${esc(l.sampleCode)}</td><td>${dateStr(l.date)}</td><td>${f2(r.LL, 1)}</td><td>${r.np ? 'NP' : f2(r.PL, 1)}</td><td>${r.np ? 'NP' : f2(r.PI, 1)}</td><td>${r.cls?.group || '—'}</td></tr>`; }).join('')}</tbody></table>` : empty('Sin límites.'))}
${sec('🚧 Volúmenes de movimiento de tierras', ew.length ? barChart(ew.slice(-8).flatMap((e) => [[`${(e.name || 'M').slice(0, 6)} C`, e.cut, '#ff453a'], [`${(e.name || 'M').slice(0, 6)} R`, e.fill, '#0a84ff']]), { fmtV: (v) => fmt0(v) }) : empty('Calcula un corte y relleno y guárdalo.'))}
${sec('🌧️ Caudales de diseño', hy.length ? barChart(hy.slice(-8).map((h) => [h.name || 'Cuenca', h.qM3s, '#64d2ff']), { fmtV: (v) => fmt(v, 2) }) : empty('Calcula una cuenca y guárdala.'))}`,
  };
}
