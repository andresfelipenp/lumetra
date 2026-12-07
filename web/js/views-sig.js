// SIG de Lumetra (tipo ArcGIS/QGIS en el teléfono y el PC, sin señal):
// capas vectoriales y ráster, importación/exportación (SHP, KML/KMZ, GeoJSON, GPKG, CSV, GPX, GeoTIFF),
// MAGNA-SIRGAS Origen Nacional (EPSG:9377) y zonas, geoprocesos, medición, tabla de atributos editable,
// simbología por atributo, etiquetas, IDW y kriging, álgebra de mapas, pendiente/orientación/sombreado,
// perfiles de elevación, digitalización con GPS y composición de mapas en PDF con escala, norte y leyenda.
// Las capas son registros «gislayer» (sincronizan con Supabase) y sus datos van en archivos (cola sin señal).

import { esc, fmt, fmt0, list, get, save, defaults, toast, download, pickFiles, kv, getGPS, onChange, treeHeight, nowISO } from './core.js';
import { modal, confirmBox, on, lineChart } from './ui.js';
import { makeMap, locateControl } from './maps.js';
import { uploadFile, loadFile } from './cloud.js';
import { zip } from './gis.js';
import { CRS, crsName, crsOptions, transform, transformGeom, fromWGS, toWGS, isGeographic, geodesic, parseWKT, prjWKT } from './sig/proj.js';
import * as FM from './sig/formats.js';
import * as GE from './sig/geo.js';
import * as AN from './sig/analysis.js';
import { readGeoTIFF, writeGeoTIFF, tiffInfo } from './sig/geotiff.js';
import { demCopernicus } from './sig/dem.js';
import { fillDepressions, flowD8, flowAccumulation } from './gemelo.js';
import { composeSheet, sheetToPDF, PAPERS, SCALES, mercX, mercY } from './sig/print.js';

const cssOnce = () => { if (!document.querySelector('link[data-sigcss]')) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'css/sig.css'; l.dataset.sigcss = '1'; document.head.appendChild(l); } };
const cache = new Map(); // id → { file, data }
const GEOM_IC = { point: '•', line: '〰', polygon: '▱', mixed: '◇', none: '∅', raster: '▦' };
const ACCEPT = '.zip,.shp,.dbf,.shx,.prj,.cpg,.kml,.kmz,.geojson,.json,.csv,.txt,.gpx,.gpkg,.tif,.tiff';
const yieldUI = () => new Promise((r) => setTimeout(r, 30));
const n2 = (v, d = 2) => (Number.isFinite(+v) ? fmt(+v, d) : '—');
const safeName = (s) => String(s || 'capa').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '_').slice(0, 60) || 'capa';
const opts = (pairs, sel) => pairs.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(sel) ? 'selected' : ''}>${esc(t)}</option>`).join('');

// ---------- capas del proyecto (registros existentes como capas de solo lectura) ----------
const PRJ_LAYERS = {
  lot: ['Lotes', 'polygon', (l) => { const p = JSON.parse(l.boundaryJSON || '[]'); return p.length >= 3 ? { type: 'Polygon', coordinates: [[...p.map(([la, lo]) => [lo, la]), [p[0][1], p[0][0]]]] } : null; }, (l) => ({ nombre: l.name, codigo: l.code, cultivo: l.crop, variedad: l.variety, area_ha: +(+l.areaHa || 0).toFixed(4), riego: l.irrigation })],
  tree: ['Árboles', 'point', (t) => (t.latitude ? { type: 'Point', coordinates: [t.longitude, t.latitude] } : null), (t) => ({ codigo: t.code, especie: t.species, dap_cm: +(+t.dbhCm || 0).toFixed(1), altura_m: +(treeHeight(t) || 0).toFixed(2), co2_kg: +(+t.co2Kg || 0).toFixed(2), fuente: t.source })],
  soil: ['Muestras de suelo', 'point', (s) => (s.latitude ? { type: 'Point', coordinates: [s.longitude, s.latitude] } : null), (s) => ({ codigo: s.sampleCode, ph: s.pH, mo_pct: s.organicMatterPct, p_ppm: s.pPpm, k: s.kCmol, ca: s.caCmol, mg: s.mgCmol, al: s.alCmol, ce: s.ecDsM, textura: s.texture })],
  crop: ['Monitoreos', 'point', (c) => (c.latitude ? { type: 'Point', coordinates: [c.longitude, c.latitude] } : null), (c) => ({ cultivo: c.crop, problema: c.problemName || c.problemType, severidad: c.severity, incidencia: c.incidencePct, fecha: (c.createdAt || '').slice(0, 10) })],
  harvest: ['Pesajes', 'point', (h) => (h.latitude ? { type: 'Point', coordinates: [h.longitude, h.latitude] } : null), (h) => ({ producto: h.product, kg: h.kg, fecha: (h.date || '').slice(0, 10), recolector: h.picker })],
  gcp: ['Puntos de control', 'point', (g) => (g.latitude ? { type: 'Point', coordinates: [g.longitude, g.latitude] } : null), (g) => ({ codigo: g.code, tipo: g.type, x: g.x, y: g.y, z: g.z, epsg: g.epsg })],
  note: ['Notas de campo', 'point', (n) => (n.latitude ? { type: 'Point', coordinates: [n.longitude, n.latitude] } : null), (n) => ({ titulo: n.title, categoria: n.category, severidad: n.severity, estado: n.status })],
  track: ['Recorridos', 'line', (t) => { const p = JSON.parse(t.pointsJSON || '[]').filter((a) => Number.isFinite(a[1]) && Number.isFinite(a[2])); return p.length > 1 ? { type: 'LineString', coordinates: p.map((a) => [a[2], a[1]]) } : null; }, (t) => ({ nombre: t.name, labor: t.operation, distancia_m: +(+t.distanceM || 0).toFixed(1), area_ha: +(+t.areaWorkedHa || 0).toFixed(3) })],
};
const PRJ_COLORS = { lot: '#34c759', tree: '#30d158', soil: '#c8a165', crop: '#ff9f0a', harvest: '#bf5af2', gcp: '#ff453a', note: '#0a84ff', track: '#ffd60a' };
function projectLayers(pid) {
  const vis = kv.get('sigPrj_' + pid) || { lot: true };
  return Object.entries(PRJ_LAYERS).map(([k, [name, geom, gf, pf]]) => {
    const features = list(k, pid).map((r) => { const g = gf(r); return g ? { type: 'Feature', geometry: g, properties: pf(r) } : null; }).filter(Boolean);
    return { id: 'prj:' + k, virtual: true, kind: k, name, type: 'vector', geom, count: features.length, visible: !!vis[k], opacity: 1, style: { mode: 'single', color: PRJ_COLORS[k], weight: 2, radius: 5, fillOpacity: k === 'lot' ? 0.15 : 0.9 }, labels: k === 'lot' ? { field: 'nombre' } : {}, fields: FM.inferFields(features), _features: features };
  }).filter((l) => l.count);
}

// ---------- almacenamiento de capas ----------
const layerRecs = (pid) => list('gislayer', pid).sort((a, b) => (a.order || 0) - (b.order || 0));
async function layerData(rec) {
  if (rec.virtual) return { features: rec._features };
  const c = cache.get(rec.id); if (c && c.file === rec.file) return c.data;
  const blob = await loadFile(rec.file);
  let data;
  if (rec.type === 'raster') data = { raster: await readGeoTIFF(await blob.arrayBuffer()) };
  else data = { features: JSON.parse(await blob.text()).features || [] };
  if (rec.type === 'raster' && rec.bandNames) data.raster.names = rec.bandNames;
  cache.set(rec.id, { file: rec.file, data }); return data;
}
export function newRec(pid, name, type, extra = {}) {
  const r = Object.assign(defaults('gislayer', pid), { name, type, geom: 'none', file: '', fileRev: 0, crs: 4326, count: 0, fields: [], style: {}, labels: {}, visible: true, opacity: type === 'raster' ? 0.85 : 1, order: Date.now() / 1e3, bbox: null, source: '' }, extra);
  return r;
}
export async function storeVector(rec, features, fields) {
  rec.fileRev = (rec.fileRev || 0) + 1; rec.file = `sig_${rec.id}_${rec.fileRev}.geojson`;
  const blob = new Blob([JSON.stringify(FM.FC(features))], { type: 'application/geo+json' });
  const fl = fields || FM.inferFields(features);
  Object.assign(rec, { count: features.length, geom: FM.layerGeomType(features), fields: fl, bbox: features.length ? GE.featuresBBox(features) : null });
  cache.set(rec.id, { file: rec.file, data: { features } });
  uploadFile(rec.file, blob).catch(() => {}); // sin señal queda en cola
  await save(rec);
  return rec;
}
export async function storeRaster(rec, raster, tifBlob) {
  rec.fileRev = (rec.fileRev || 0) + 1; rec.file = `sig_${rec.id}_${rec.fileRev}.tif`;
  const blob = tifBlob || await writeGeoTIFF(raster);
  const s = AN.stats(raster.bands[0]);
  Object.assign(rec, { geom: 'raster', count: raster.bands.length, w: raster.w, h: raster.h, crs: raster.crs || 4326, px: raster.px, bandNames: raster.names, min: s.min, max: s.max, sizeKB: Math.round(blob.size / 1024) });
  if (!rec.style?.mode) rec.style = defaultRasterStyle(raster);
  cache.set(rec.id, { file: rec.file, data: { raster } });
  uploadFile(rec.file, blob).catch((e) => toast(e.message, 5000));
  await save(rec);
  return rec;
}
function defaultRasterStyle(r) {
  const s = AN.stats(r.bands[0]);
  if (r.bands.length >= 3 && s.max <= 255 && s.min >= 0) return { mode: 'rgb', bands: [0, 1, 2], min: 0, max: 255 };
  const nm = (r.names?.[0] || '').toLowerCase();
  const ramp = /sombread|hillshade/.test(nm) ? 'grises' : /pendiente/.test(nm) ? 'verde_rojo' : /ndvi|kriging|idw/.test(nm) ? 'rojo_verde' : 'terreno';
  return { mode: 'ramp', band: 0, ramp, min: s.p2 ?? s.min, max: s.p98 ?? s.max };
}

// ---------- simbología ----------
function styleFn(L) {
  const s = L.style || {}, base = { color: s.color || '#ffcc00', weight: s.weight ?? 2, radius: s.radius ?? 5, fillOpacity: s.fillOpacity ?? (L.geom === 'polygon' ? 0.3 : 0.9), opacity: L.opacity ?? 1 };
  if (s.mode === 'cat' && s.field) return (f) => { const c = s.cats?.[String(f.properties?.[s.field] ?? '')] || '#999999'; return { ...base, color: L.geom === 'point' ? '#fff' : c, fillColor: c, stroke: '#fff' }; };
  if (s.mode === 'grad' && s.field && s.breaks?.length) return (f) => { const k = AN.classOf(+f.properties?.[s.field], s.breaks), n = s.breaks.length - 1, c = k < 0 ? '#999999' : AN.rgbHex(AN.rampColor(s.ramp, n > 1 ? k / (n - 1) : 0.5)); return { ...base, color: L.geom === 'point' ? '#fff' : c, fillColor: c }; };
  return () => ({ ...base, fillColor: base.color, color: L.geom === 'point' ? '#fff' : base.color });
}
function legendOf(L) {
  const s = L.style || {}, kind = L.geom === 'polygon' ? 'poly' : L.geom === 'line' ? 'line' : 'point';
  if (L.type === 'raster') {
    if (s.mode === 'rgb') return { title: L.name, items: [{ color: '#888', label: 'Imagen RGB', kind: 'poly' }] };
    const n = 5; const bn = L.bandNames?.[s.band || 0]; return { title: `${L.name}${bn && bn !== L.name && !L.name.startsWith(bn) && !/^Banda \d$/.test(bn) || (bn && L.count > 1) ? ' · ' + bn : ''}`, items: Array.from({ length: n }, (_, i) => ({ color: AN.rgbHex(AN.rampColor(s.ramp, i / (n - 1))), label: n2(s.min + (s.max - s.min) * i / (n - 1), Math.abs(s.max - s.min) < 10 ? 2 : 0), kind: 'poly' })) };
  }
  if (s.mode === 'cat' && s.cats) return { title: `${L.name} · ${s.field}`, items: Object.entries(s.cats).slice(0, 14).map(([k, c]) => ({ color: c, label: k || '(vacío)', kind })) };
  if (s.mode === 'grad' && s.breaks?.length) { const n = s.breaks.length - 1; return { title: `${L.name} · ${s.field}`, items: Array.from({ length: n }, (_, i) => ({ color: AN.rgbHex(AN.rampColor(s.ramp, n > 1 ? i / (n - 1) : 0.5)), label: `${n2(s.breaks[i])} – ${n2(s.breaks[i + 1])}`, kind })) }; }
  return { title: L.name, items: [{ color: s.color || '#ffcc00', label: L.name, kind }] };
}

// ---------- ráster en pantalla (reproyectado a Web Mercator) ----------
function rasterCanvas(r, st, maxPx = 1400) {
  const C = [], N = 24;
  for (let i = 0; i <= N; i++) for (const [a, b] of [[i / N, 0], [i / N, 1], [0, i / N], [1, i / N]]) C.push(toWGS(r.ox + a * r.w * r.px, r.oy - b * r.h * r.py, r.crs || 4326));
  const w = Math.min(...C.map((c) => c[0])), e = Math.max(...C.map((c) => c[0])), s = Math.min(...C.map((c) => c[1])), n = Math.max(...C.map((c) => c[1]));
  const mx0 = mercX(w), mx1 = mercX(e), my0 = mercY(s), my1 = mercY(n), asp = (mx1 - mx0) / (my1 - my0);
  let W = Math.min(maxPx, Math.max(r.w, r.h) * 1.2 | 0), H = Math.round(W / asp); if (H > maxPx) { H = maxPx; W = Math.round(H * asp); }
  W = Math.max(2, W); H = Math.max(2, H);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d'), img = ctx.createImageData(W, H), D = img.data, crs = r.crs || 4326, R0 = 6378137;
  const mode = st.mode || 'ramp', band = st.band || 0, lo = st.min, hi = st.max, rb = st.bands || [0, 1, 2];
  const lut = []; for (let i = 0; i < 256; i++) lut.push(AN.rampColor(st.ramp || 'viridis', i / 255));
  const brk = st.breaks;
  for (let y = 0; y < H; y++) {
    const my = my1 - (y + 0.5) / H * (my1 - my0), lat = (2 * Math.atan(Math.exp(my / R0)) - Math.PI / 2) * 180 / Math.PI;
    for (let x = 0; x < W; x++) {
      const lon = (mx0 + (x + 0.5) / W * (mx1 - mx0)) / R0 * 180 / Math.PI;
      const [sx, sy] = crs === 4326 || crs === 4686 ? [lon, lat] : fromWGS(lon, lat, crs);
      const c = Math.floor((sx - r.ox) / r.px), rr = Math.floor((r.oy - sy) / r.py);
      if (c < 0 || rr < 0 || c >= r.w || rr >= r.h) continue;
      const k = rr * r.w + c, o = (y * W + x) * 4;
      if (mode === 'rgb') {
        const v = rb.map((b) => r.bands[Math.min(b, r.bands.length - 1)][k]); if (v.some(Number.isNaN)) continue;
        D[o] = (v[0] - lo) / (hi - lo) * 255; D[o + 1] = (v[1] - lo) / (hi - lo) * 255; D[o + 2] = (v[2] - lo) / (hi - lo) * 255; D[o + 3] = 255;
      } else {
        const v = r.bands[band][k]; if (Number.isNaN(v)) continue;
        let col;
        if (brk?.length) { const cl = AN.classOf(v, brk), nc = brk.length - 1; col = lut[Math.round(nc > 1 ? cl / (nc - 1) * 255 : 128)]; }
        else col = lut[Math.max(0, Math.min(255, Math.round((v - lo) / (hi - lo || 1) * 255)))];
        D[o] = col[0]; D[o + 1] = col[1]; D[o + 2] = col[2]; D[o + 3] = 255;
      }
    }
  }
  ctx.putImageData(img, 0, 0);
  return { canvas: cv, bounds: [[s, w], [n, e]] };
}

// ======================================================================
export async function sigView({ pid }) {
  cssOnce();
  const P = get(pid);
  return {
    title: 'SIG · ' + (P?.name || 'Proyecto'), back: `#/p/${pid}`, full: true,
    html: `<div class="sg"><div class="map full" data-map></div><div class="sg-cross" data-cross hidden></div>
<div class="sg-coord" data-coord title="Cambiar sistema de coordenadas">—</div>
<div class="sg-bar">${[['capas', '🗂️', 'Capas'], ['add', '➕', 'Añadir'], ['tools', '🧰', 'Geoproc.'], ['edit', '✏️', 'Editar'], ['measure', '📏', 'Medir'], ['info', '🎯', 'Consultar'], ['gps', '📡', 'GPS'], ['print', '🖨️', 'Imprimir']].map(([k, i, t]) => `<button data-mode="${k}"><i>${i}</i>${t}</button>`).join('')}</div>
<div class="sg-sheet" data-sheet hidden></div></div>`,
    mount: (root) => mountSIG(root, pid),
  };
}

function mountSIG(root, pid) {
  const map = makeMap(root.querySelector('[data-map]')); locateControl(map);
  let sheet = root.querySelector('[data-sheet]'); const coordEl = root.querySelector('[data-coord]'), cross = root.querySelector('[data-cross]');
  let mode = null, dispCRS = kv.get('sigCRS') || 9377, layers = [], drawn = new Map(), sel = new Map(), off = [];
  const S = { measure: { pts: [], kind: 'line' }, edit: null, gps: null, tablePage: 0 };
  const tmp = L.layerGroup().addTo(map), selG = L.layerGroup().addTo(map);

  // ---- utilidades de interfaz ----
  // cada apertura usa un contenedor nuevo: así no se acumulan los eventos de paneles anteriores
  const openSheet = (title, html, { tall = false, low = false } = {}) => { const fresh = sheet.cloneNode(false); sheet.replaceWith(fresh); sheet = fresh; on(sheet, '[data-close]', 'click', () => closeSheet()); sheet.hidden = false; sheet.classList.toggle('tall', tall); sheet.classList.toggle('low', low || /^(Medir|GPS|Editar|Identificar)/.test(title)); sheet.innerHTML = `<div class="sg-h"><b>${esc(title)}</b><button data-close aria-label="Cerrar">✕</button></div>${html}`; return sheet; };
  const closeSheet = () => { sheet.hidden = true; sheet.innerHTML = ''; setMode(null); };
  const vecLayers = () => layers.filter((l) => l.type === 'vector');
  const rasLayers = () => layers.filter((l) => l.type === 'raster');
  const lyrOpts = (arr, selId) => opts(arr.map((l) => [l.id, `${GEOM_IC[l.geom] || ''} ${l.name}${l.virtual ? ' (proyecto)' : ''}`]), selId);
  const byId = (id) => layers.find((l) => l.id === id);
  const fmtXY = (lon, lat, crs = dispCRS) => { const [x, y] = fromWGS(lon, lat, crs); return isGeographic(crs) ? `${y.toFixed(7)}, ${x.toFixed(7)}` : `E ${x.toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} · N ${y.toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`; };
  const updCoord = () => { const c = map.getCenter(); coordEl.innerHTML = `${fmtXY(c.lng, c.lat)}<small>${esc(crsName(dispCRS))}${mode === 'gps' && S.gps?.last ? ` · GPS ±${fmt(S.gps.last.acc, 1)} m` : ''}</small>`; };
  map.on('move', updCoord);
  coordEl.addEventListener('click', () => modal(`<h2>Sistema de coordenadas</h2><p class="muted">Para la lectura del centro, la medición y la tabla. Los datos se guardan en WGS84 y se convierten al exportar.</p><label class="fld"><span>Mostrar en</span><select data-c>${opts(crsOptions(), dispCRS)}</select></label><button class="btn primary wide" data-ok>Usar</button>
<h3>Ir a una coordenada</h3><div class="two"><label class="fld"><span>X / Este / Longitud</span><input data-x inputmode="decimal"></label><label class="fld"><span>Y / Norte / Latitud</span><input data-y inputmode="decimal"></label></div><button class="btn wide" data-go>Ir</button>`, {
    onOpen(s, close) {
      on(s, '[data-ok]', 'click', () => { dispCRS = +s.querySelector('[data-c]').value; kv.set('sigCRS', dispCRS); updCoord(); close(); if (mode === 'measure') renderMeasure(); });
      on(s, '[data-go]', 'click', () => {
        const x = +s.querySelector('[data-x]').value.replace(',', '.'), y = +s.querySelector('[data-y]').value.replace(',', '.'), c = +s.querySelector('[data-c]').value;
        if (!Number.isFinite(x) || !Number.isFinite(y)) return toast('Escribe X y Y');
        const [lo, la] = isGeographic(c) ? toWGS(Math.abs(x) <= 90 && Math.abs(y) > 90 ? y : x, Math.abs(x) <= 90 && Math.abs(y) > 90 ? x : y, c) : toWGS(x, y, c);
        if (!Number.isFinite(lo) || Math.abs(la) > 90) return toast('Coordenada fuera de rango');
        map.setView([la, lo], 18); L.marker([la, lo]).addTo(tmp).bindPopup(fmtXY(lo, la, c)).openPopup(); close();
      });
    },
  }));

  // ---- dibujo de capas ----
  async function refresh(fit = false) {
    const recs = layerRecs(pid), prj = projectLayers(pid);
    layers = [...prj, ...recs];
    for (const [id, d] of drawn) if (!layers.some((l) => l.id === id && l.visible)) { map.removeLayer(d.layer); d.labels && map.removeLayer(d.labels); drawn.delete(id); }
    let zi = 410;
    for (const L0 of layers) {
      zi++;
      if (!L0.visible) continue;
      const key = `${L0.file || L0.count}|${JSON.stringify(L0.style)}|${JSON.stringify(L0.labels)}|${L0.opacity}`;
      const cur = drawn.get(L0.id);
      if (cur && cur.key === key) { cur.layer.getPane?.() && (map.getPane(cur.pane).style.zIndex = zi); continue; }
      if (cur) { map.removeLayer(cur.layer); cur.labels && map.removeLayer(cur.labels); }
      const pane = 'sg_' + L0.id.replace(/[^\w]/g, ''); if (!map.getPane(pane)) map.createPane(pane); map.getPane(pane).style.zIndex = zi;
      let lay, labels = null;
      try {
        const data = await layerData(L0);
        if (L0.type === 'raster') {
          const d = rasterCanvas(data.raster, L0.style || defaultRasterStyle(data.raster));
          lay = L.imageOverlay(d.canvas.toDataURL(), d.bounds, { opacity: L0.opacity ?? 0.85, pane, interactive: false });
          data.display = d;
        } else {
          const sf = styleFn(L0);
          lay = L.geoJSON(FM.FC(data.features), { pane, renderer: L.canvas({ pane }), style: sf, pointToLayer: (f, ll) => L.circleMarker(ll, sf(f)), onEachFeature: (f, l) => { l._sgf = f; l._sgL = L0.id; } });
          if (L0.labels?.field && data.features.length <= 2000) {
            labels = L.layerGroup();
            data.features.forEach((f) => { const t = f.properties?.[L0.labels.field]; if (t === '' || t === null || t === undefined) return; const c = f.geometry.type === 'Point' ? f.geometry.coordinates : GE.centroid(f.geometry); f._lc = c; labels.addLayer(L.marker([c[1], c[0]], { pane, interactive: false, icon: L.divIcon({ className: 'sg-lbl', html: esc(typeof t === 'number' ? fmt(t, Number.isInteger(t) ? 0 : 2) : t), iconSize: null }) })); });
          }
        }
      } catch (e) { console.error(e); toast(`No se pudo dibujar «${L0.name}»: ${e.message}`, 5000); continue; }
      lay.addTo(map); labels?.addTo(map);
      drawn.set(L0.id, { layer: lay, labels, key, pane });
    }
    if (fit) fitAll();
    drawSel();
  }
  function fitAll() {
    const b = L.latLngBounds([]);
    for (const L0 of layers) if (L0.visible) { const bb = L0.bbox || (L0.virtual ? GE.featuresBBox(L0._features) : null); if (bb && Number.isFinite(bb[0])) b.extend([[bb[1], bb[0]], [bb[3], bb[2]]]); else { const d = drawn.get(L0.id); d?.layer.getBounds && b.extend(d.layer.getBounds()); } }
    if (b.isValid()) map.fitBounds(b.pad(0.1), { maxZoom: 18 }); else map.locate({ setView: true, maxZoom: 16 });
  }
  function drawSel() {
    selG.clearLayers();
    for (const [id, set] of sel) {
      const L0 = byId(id); if (!L0 || !set.size) continue;
      const fs = L0.virtual ? L0._features : cache.get(id)?.data.features; if (!fs) continue;
      L.geoJSON(FM.FC([...set].map((i) => fs[i]).filter(Boolean)), { style: { color: '#ffd60a', weight: 4, fillOpacity: 0.1 }, pointToLayer: (f, ll) => L.circleMarker(ll, { radius: 9, color: '#ffd60a', weight: 3, fillOpacity: 0 }), interactive: false }).addTo(selG);
    }
  }

  // ---- modos ----
  function setMode(m) {
    if (mode === 'gps' && m !== 'gps') stopGPS();
    if (mode === 'measure' && m !== 'measure') { tmp.clearLayers(); }
    if (mode === 'edit' && m !== 'edit') cancelEdit(true);
    mode = m;
    root.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
    cross.hidden = !(m === 'gps' || m === 'edit' || m === 'measure');
    map.getContainer().style.cursor = m === 'measure' || m === 'edit' || m === 'info' ? 'crosshair' : '';
    updCoord();
  }
  on(root, '[data-mode]', 'click', (e, b) => {
    const m = b.dataset.mode;
    if (mode === m && !sheet.hidden) return closeSheet();
    setMode(m);
    ({ capas: showLayers, add: showAdd, tools: showTools, edit: showEdit, measure: renderMeasure, info: () => openSheet('Identificar', '<p class="muted">Toca una entidad o un píxel del mapa para ver sus atributos y valores.</p><div data-r class="sg-res"></div>'), gps: showGPS, print: showPrint })[m]();
  });
  map.on('click', (e) => {
    const ll = [e.latlng.lng, e.latlng.lat];
    if (mode === 'measure') { S.measure.pts.push(ll); renderMeasure(); }
    else if (mode === 'edit' && S.edit?.drawing) { S.edit.pts.push(ll); drawEdit(); }
    else if (mode === 'edit' && S.edit && !S.edit.drawing) pickForEdit(e);
    else if (mode === 'info') identify(e);
  });

  // ================= CAPAS =================
  function showLayers() {
    const row = (L0) => {
      const sw = L0.type === 'raster' ? `linear-gradient(90deg, ${(AN.RAMPS[L0.style?.ramp] || AN.RAMPS.terreno).join(',')})` : (L0.style?.color || '#ffcc00');
      return `<div class="sg-lyr" data-id="${esc(L0.id)}"><input type="checkbox" data-vis ${L0.visible ? 'checked' : ''}><span class="sw" style="background:${sw}"></span><span class="nm"><b>${esc(L0.name)}</b><small>${L0.type === 'raster' ? `Ráster ${L0.w}×${L0.h} · ${L0.count} banda(s) · ${esc(crsName(L0.crs))}` : `${GEOM_IC[L0.geom] || ''} ${fmt0(L0.count)} entidades${L0.virtual ? ' · del proyecto' : ''}`}</small></span><button data-menu aria-label="Opciones">⋯</button></div>`;
    };
    const own = layers.filter((l) => !l.virtual).slice().reverse(), prj = layers.filter((l) => l.virtual);
    const s = openSheet('Capas', `${own.length ? own.map(row).join('') : '<p class="muted">Aún no hay capas propias. Usa ➕ Añadir para importar SHP, KML, GeoJSON, GeoPackage, CSV o GeoTIFF, o crea una capa y digitaliza con el GPS.</p>'}
<h4>Datos del proyecto</h4>${prj.map(row).join('') || '<p class="muted">Sin lotes ni puntos con coordenadas.</p>'}
<div class="sg-acts"><button class="btn" data-fit>🔎 Ver todo</button><button class="btn" data-allgpkg>💾 Todo a GeoPackage</button></div>`);
    on(s, '[data-vis]', 'change', async (e, t) => {
      const id = t.closest('[data-id]').dataset.id, L0 = byId(id);
      if (L0.virtual) { const v = kv.get('sigPrj_' + pid) || { lot: true }; v[L0.kind] = t.checked; kv.set('sigPrj_' + pid, v); }
      else { const r = get(id); r.visible = t.checked; await save(r, { silent: true }); }
      await refresh();
    });
    on(s, '[data-menu]', 'click', (e, t) => layerMenu(byId(t.closest('[data-id]').dataset.id)));
    on(s, '[data-fit]', 'click', fitAll);
    on(s, '[data-allgpkg]', 'click', async () => {
      const vs = vecLayers(); if (!vs.length) return toast('No hay capas vectoriales');
      const ls = []; for (const L0 of vs) ls.push({ name: L0.name, features: (await layerData(L0)).features, fields: L0.fields });
      try { download(`${safeName(get(pid)?.name)}_SIG.gpkg`, await FM.writeGPKG(ls, 9377)); } catch (err) { toast(err.message, 5000); }
    });
  }
  function layerMenu(L0) {
    const vec = L0.type === 'vector', own = !L0.virtual;
    modal(`<h2>${esc(L0.name)}</h2><p class="muted">${L0.type === 'raster' ? `Ráster · ${L0.w}×${L0.h} celdas de ${n2(L0.px, isGeographic(L0.crs) ? 6 : 2)} ${isGeographic(L0.crs) ? '°' : 'm'} · ${esc(crsName(L0.crs))} · ${fmt0(L0.sizeKB)} KB` : `${fmt0(L0.count)} entidades · ${esc(L0.geom)} · ${L0.fields.length} campos`}</p>
<div class="sg-acts"><button class="btn" data-a="zoom">🔎 Acercar</button>${vec ? '<button class="btn" data-a="table">📋 Tabla</button>' : '<button class="btn" data-a="hist">📊 Estadísticas</button>'}<button class="btn" data-a="style">🎨 Simbología</button>${vec ? '<button class="btn" data-a="labels">🏷️ Etiquetas</button>' : ''}<button class="btn" data-a="export">⬇️ Exportar</button>
${own ? '<button class="btn" data-a="up">⬆️ Subir</button><button class="btn" data-a="down">⬇️ Bajar</button><button class="btn" data-a="rename">✏️ Renombrar</button>' : '<button class="btn" data-a="copy">📄 Copiar como capa editable</button>'}
${own ? '<button class="btn danger ghost" data-a="del">🗑️ Eliminar</button>' : ''}</div>
<label class="fld"><span>Transparencia</span><input type="range" min="0.1" max="1" step="0.05" value="${L0.opacity ?? 1}" data-op></label>`, {
      onOpen(s, close) {
        s.querySelector('[data-op]').addEventListener('change', async (e) => { if (!own) return; const r = get(L0.id); r.opacity = +e.target.value; await save(r, { silent: true }); refresh(); });
        on(s, '[data-a]', 'click', async (e, b) => {
          const a = b.dataset.a; close();
          if (a === 'zoom') { const bb = L0.bbox || GE.featuresBBox((await layerData(L0)).features || []); if (bb && Number.isFinite(bb[0])) map.fitBounds([[bb[1], bb[0]], [bb[3], bb[2]]], { maxZoom: 19 }); else { const d = drawn.get(L0.id); d && map.fitBounds(d.layer.getBounds()); } }
          else if (a === 'table') { setMode(null); showTable(L0.id); }
          else if (a === 'hist') showRasterStats(L0);
          else if (a === 'style') showStyle(L0);
          else if (a === 'labels') showLabels(L0);
          else if (a === 'export') showExport(L0);
          else if (a === 'rename') modal(`<h2>Renombrar</h2><input data-n value="${esc(L0.name)}"><button class="btn primary wide" data-ok>Guardar</button>`, { onOpen(s2, c2) { on(s2, '[data-ok]', 'click', async () => { const r = get(L0.id); r.name = s2.querySelector('[data-n]').value.trim() || r.name; await save(r); c2(); await refresh(); showLayers(); }); } });
          else if (a === 'up' || a === 'down') { const own2 = layers.filter((l) => !l.virtual), i = own2.findIndex((l) => l.id === L0.id), j = a === 'up' ? i + 1 : i - 1; if (j < 0 || j >= own2.length) return; const r1 = get(own2[i].id), r2 = get(own2[j].id); [r1.order, r2.order] = [r2.order, r1.order]; if (r1.order === r2.order) r1.order += a === 'up' ? 0.001 : -0.001; await save(r1, { silent: true }); await save(r2, { silent: true }); await refresh(); showLayers(); }
          else if (a === 'copy') { const r = newRec(pid, L0.name, 'vector', { style: { ...L0.style }, labels: { ...L0.labels }, source: 'Copia de ' + L0.name }); await storeVector(r, structuredClone(L0._features)); await refresh(); toast('Capa editable creada'); showLayers(); }
          else if (a === 'del') { if (!(await confirmBox(`¿Eliminar la capa «${L0.name}»?`))) return; const r = get(L0.id); r.removed = true; await save(r); cache.delete(L0.id); await refresh(); showLayers(); }
        });
      },
    });
  }

  // ---- simbología ----
  function showStyle(L0) {
    const s0 = { ...(L0.style || {}) };
    if (L0.type === 'raster') {
      const c = cache.get(L0.id)?.data.raster, nb = c?.bands.length || L0.count;
      openSheet('Simbología · ' + L0.name, `<div class="sg-form"><label class="fld"><span>Modo</span><select data-m>${opts([['ramp', 'Rampa de color (una banda)'], ['classes', 'Clases (cortes)'], ...(nb >= 3 ? [['rgb', 'Color verdadero RGB']] : [])], s0.breaks ? 'classes' : s0.mode)}</select></label>
<div class="two"><label class="fld"><span>Banda</span><select data-b>${opts(Array.from({ length: nb }, (_, i) => [i, L0.bandNames?.[i] || `Banda ${i + 1}`]), s0.band || 0)}</select></label><label class="fld"><span>Rampa</span><select data-r>${opts(Object.keys(AN.RAMPS).map((k) => [k, k.replace('_', ' ')]), s0.ramp || 'terreno')}</select></label></div>
<div class="two"><label class="fld"><span>Mínimo</span><input data-min inputmode="decimal" value="${s0.min ?? ''}"></label><label class="fld"><span>Máximo</span><input data-max inputmode="decimal" value="${s0.max ?? ''}"></label></div>
<div class="two"><label class="fld"><span>Clases</span><input data-n type="number" min="2" max="12" value="${(s0.breaks?.length || 6) - 1}"></label><label class="fld"><span>Método</span><select data-me>${opts([['quantile', 'Cuantiles'], ['equal', 'Intervalos iguales'], ['jenks', 'Cortes naturales (Jenks)']], s0.method || 'quantile')}</select></label></div>
<div class="sg-acts"><button class="btn" data-auto>Estirar 2–98 %</button><button class="btn primary" data-ok>Aplicar</button></div></div>`);
      on(sheet, '[data-auto]', 'click', async () => { const r = (await layerData(L0)).raster, st = AN.stats(r.bands[+sheet.querySelector('[data-b]').value]); sheet.querySelector('[data-min]').value = +st.p2.toFixed(4); sheet.querySelector('[data-max]').value = +st.p98.toFixed(4); });
      on(sheet, '[data-ok]', 'click', async () => {
        const r = (await layerData(L0)).raster, m = sheet.querySelector('[data-m]').value, band = +sheet.querySelector('[data-b]').value, rec = get(L0.id);
        const st = { mode: m === 'classes' ? 'ramp' : m, band, ramp: sheet.querySelector('[data-r]').value, min: +sheet.querySelector('[data-min]').value.replace(',', '.'), max: +sheet.querySelector('[data-max]').value.replace(',', '.') };
        if (m === 'rgb') { st.bands = [0, 1, 2]; const a = AN.stats(r.bands[0]); st.min = a.min >= 0 && a.max <= 255 ? 0 : a.p2; st.max = a.min >= 0 && a.max <= 255 ? 255 : a.p98; }
        if (m === 'classes') { st.method = sheet.querySelector('[data-me]').value; const v = []; const B = r.bands[band]; for (let i = 0; i < B.length; i += Math.max(1, Math.floor(B.length / 20000))) v.push(B[i]); st.breaks = AN.breaks(v, +sheet.querySelector('[data-n]').value || 5, st.method); st.min = st.breaks[0]; st.max = st.breaks.at(-1); }
        if (!Number.isFinite(st.min) || !Number.isFinite(st.max)) { const a = AN.stats(r.bands[band]); st.min = a.p2; st.max = a.p98; }
        rec.style = st; await save(rec, { silent: true }); await refresh(); toast('Simbología aplicada');
      });
      return;
    }
    const numF = L0.fields.filter((f) => f.type === 'int' || f.type === 'real'), allF = L0.fields;
    const sh = openSheet('Simbología · ' + L0.name, `<div class="sg-form"><label class="fld"><span>Tipo</span><select data-m>${opts([['single', 'Símbolo único'], ['cat', 'Valores únicos (categorías)'], ['grad', 'Graduado (rangos numéricos)']], s0.mode || 'single')}</select></label>
<div data-single><label class="fld"><span>Color</span><input type="color" data-c value="${s0.color || '#ffcc00'}"></label></div>
<div data-field hidden><label class="fld"><span>Campo</span><select data-f></select></label></div>
<div data-grad hidden><div class="two"><label class="fld"><span>Clases</span><input data-n type="number" min="2" max="10" value="${(s0.breaks?.length || 6) - 1}"></label><label class="fld"><span>Método</span><select data-me>${opts([['quantile', 'Cuantiles'], ['equal', 'Intervalos iguales'], ['jenks', 'Cortes naturales (Jenks)']], s0.method || 'jenks')}</select></label></div>
<label class="fld"><span>Rampa</span><select data-r>${opts(Object.keys(AN.RAMPS).map((k) => [k, k.replace('_', ' ')]), s0.ramp || 'rojo_verde')}</select></label></div>
<div class="two"><label class="fld"><span>Grosor de línea</span><input data-w type="number" min="0" max="10" step="0.5" value="${s0.weight ?? 2}"></label><label class="fld"><span>Tamaño de punto</span><input data-rad type="number" min="2" max="20" value="${s0.radius ?? 5}"></label></div>
<label class="fld"><span>Opacidad del relleno</span><input data-fo type="range" min="0" max="1" step="0.05" value="${s0.fillOpacity ?? (L0.geom === 'polygon' ? 0.3 : 0.9)}"></label>
<div data-leg class="sg-legend"></div><button class="btn primary wide" data-ok>Aplicar</button></div>`);
    const upd = () => {
      const m = sh.querySelector('[data-m]').value;
      sh.querySelector('[data-single]').hidden = m !== 'single'; sh.querySelector('[data-field]').hidden = m === 'single'; sh.querySelector('[data-grad]').hidden = m !== 'grad';
      const fsel = sh.querySelector('[data-f]'), cur = fsel.value || s0.field; fsel.innerHTML = opts((m === 'grad' ? numF : allF).map((f) => [f.name, f.name]), cur);
    };
    sh.querySelector('[data-m]').addEventListener('change', upd); upd();
    on(sh, '[data-ok]', 'click', async () => {
      const fs = (await layerData(L0)).features, m = sh.querySelector('[data-m]').value, field = sh.querySelector('[data-f]').value;
      const st = { mode: m, color: sh.querySelector('[data-c]').value, weight: +sh.querySelector('[data-w]').value, radius: +sh.querySelector('[data-rad]').value, fillOpacity: +sh.querySelector('[data-fo]').value };
      if (m !== 'single') { if (!field) return toast('Elige un campo'); st.field = field; }
      if (m === 'cat') { const vals = [...new Set(fs.map((f) => String(f.properties?.[field] ?? '')))].sort().slice(0, 60); st.cats = Object.fromEntries(vals.map((v, i) => [v, AN.PALETTE[i % AN.PALETTE.length]])); }
      if (m === 'grad') { st.method = sh.querySelector('[data-me]').value; st.ramp = sh.querySelector('[data-r]').value; st.breaks = AN.breaks(fs.map((f) => +f.properties?.[field]), +sh.querySelector('[data-n]').value || 5, st.method); if (st.breaks.length < 2) return toast('El campo no tiene números'); }
      if (L0.virtual) { L0.style = st; const d = drawn.get(L0.id); if (d) { map.removeLayer(d.layer); d.labels && map.removeLayer(d.labels); drawn.delete(L0.id); } const sf = styleFn(L0); const lay = L.geoJSON(FM.FC(L0._features), { style: sf, pointToLayer: (f, ll) => L.circleMarker(ll, sf(f)) }).addTo(map); drawn.set(L0.id, { layer: lay, key: 'custom', pane: 'overlayPane' }); }
      else { const r = get(L0.id); r.style = st; await save(r, { silent: true }); await refresh(); }
      const lg = legendOf({ ...L0, style: st });
      sh.querySelector('[data-leg]').innerHTML = lg.items.map((i) => `<span><i style="background:${i.color}"></i>${esc(i.label)}</span>`).join('');
      toast('Simbología aplicada');
    });
  }
  function showLabels(L0) {
    const sh = openSheet('Etiquetas · ' + L0.name, `<label class="fld"><span>Campo para la etiqueta</span><select data-f><option value="">(sin etiquetas)</option>${opts(L0.fields.map((f) => [f.name, f.name]), L0.labels?.field)}</select></label><button class="btn primary wide" data-ok>Aplicar</button>`);
    on(sh, '[data-ok]', 'click', async () => { const f = sh.querySelector('[data-f]').value; if (L0.virtual) { L0.labels = { field: f }; toast('En capas del proyecto, copia la capa para guardar etiquetas'); } else { const r = get(L0.id); r.labels = { field: f }; await save(r, { silent: true }); } await refresh(); toast('Etiquetas aplicadas'); });
  }
  async function showRasterStats(L0) {
    const r = (await layerData(L0)).raster;
    openSheet('Estadísticas · ' + L0.name, r.bands.map((B, i) => { const s = AN.stats(B); return `<h4>${esc(r.names?.[i] || 'Banda ' + (i + 1))}</h4><div class="sg-res"><table>${[['Celdas con dato', fmt0(s.n)], ['Mínimo', n2(s.min, 3)], ['Máximo', n2(s.max, 3)], ['Media', n2(s.mean, 3)], ['Desv. estándar', n2(s.sd, 3)], ['CV', n2(s.cv, 1) + ' %'], ['Mediana', n2(s.median, 3)], ['P2 – P98', `${n2(s.p2, 3)} – ${n2(s.p98, 3)}`]].map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join('')}</table></div>`; }).join('') + `<p class="muted">Celda: ${n2(r.px, isGeographic(r.crs) ? 7 : 2)} ${isGeographic(r.crs) ? '°' : 'm'} · ${esc(crsName(r.crs))}</p>`);
  }

  // ---- exportar ----
  function showExport(L0) {
    const vec = L0.type === 'vector';
    const sh = openSheet('Exportar · ' + L0.name, vec ? `<div class="sg-form"><label class="fld"><span>Formato</span><select data-fmt>${opts([['shp', 'Shapefile (ZIP) · ArcGIS/QGIS'], ['gpkg', 'GeoPackage (.gpkg)'], ['geojson', 'GeoJSON'], ['kml', 'KML (Google Earth)'], ['kmz', 'KMZ (Google Earth, DJI)'], ['csv', 'CSV (X/Y o WKT)']], 'shp')}</select></label>
<label class="fld"><span>Sistema de coordenadas</span><select data-crs>${opts(crsOptions().filter(([c]) => c !== 3857), 9377)}</select><small>KML/KMZ siempre van en WGS84.</small></label><label class="row check"><input type="checkbox" data-sel> Solo las entidades seleccionadas</label><button class="btn primary wide" data-ok>Exportar</button></div>`
      : `<div class="sg-form"><label class="fld"><span>Formato</span><select data-fmt>${opts([['tif', 'GeoTIFF (valores, float32)'], ['png', 'Imagen PNG + archivo de mundo (.pgw)'], ['xyz', 'CSV X,Y,valor']], 'tif')}</select></label><button class="btn primary wide" data-ok>Exportar</button></div>`);
    on(sh, '[data-ok]', 'click', async () => {
      const f = sh.querySelector('[data-fmt]').value, base = safeName(L0.name);
      try {
        if (!vec) {
          const r = (await layerData(L0)).raster;
          if (f === 'tif') download(base + '.tif', await writeGeoTIFF(r));
          else if (f === 'png') { const d = drawn.get(L0.id) ? cache.get(L0.id).data.display : rasterCanvas(r, L0.style); const png = await new Promise((res) => d.canvas.toBlob(res, 'image/png')); const [[s, w], [n, e]] = d.bounds, W = d.canvas.width, H = d.canvas.height; const pgw = [(mercX(e) - mercX(w)) / W, 0, 0, -(mercY(n) - mercY(s)) / H, mercX(w) + (mercX(e) - mercX(w)) / W / 2, mercY(n) - (mercY(n) - mercY(s)) / H / 2].join('\n'); download(base + '_png.zip', zip([[base + '.png', new Uint8Array(await png.arrayBuffer())], [base + '.pgw', pgw], [base + '.prj', prjWKT(3857)]])); }
          else { const rows = ['x,y,' + r.names.map((n) => `"${n}"`).join(',')]; for (let i = 0; i < r.h; i++) for (let j = 0; j < r.w; j++) { const v = r.bands.map((B) => B[i * r.w + j]); if (v.every(Number.isNaN)) continue; rows.push(`${(r.ox + (j + 0.5) * r.px).toFixed(isGeographic(r.crs) ? 8 : 3)},${(r.oy - (i + 0.5) * r.py).toFixed(isGeographic(r.crs) ? 8 : 3)},${v.map((x) => (Number.isNaN(x) ? '' : +x.toFixed(4))).join(',')}`); if (rows.length > 2e6) break; } download(base + '.csv', rows.join('\n') + '\n', 'text/csv'); }
          return;
        }
        let fs = (await layerData(L0)).features;
        if (sh.querySelector('[data-sel]').checked) { const s = sel.get(L0.id); if (!s?.size) return toast('No hay entidades seleccionadas'); fs = [...s].map((i) => fs[i]); }
        const crs = +sh.querySelector('[data-crs]').value, sf = styleFn(L0);
        if (f === 'shp') download(base + '_shp.zip', zip(FM.writeShapefile(base, fs, L0.fields, crs)));
        else if (f === 'gpkg') download(base + '.gpkg', await FM.writeGPKG([{ name: L0.name, features: fs, fields: L0.fields }], crs));
        else if (f === 'geojson') download(base + '.geojson', FM.writeGeoJSON(fs, crs), 'application/geo+json');
        else if (f === 'kml') download(base + '.kml', FM.writeKML(L0.name, fs, { colorOf: (x) => sf(x).fillColor, labelField: L0.labels?.field }), 'application/vnd.google-earth.kml+xml');
        else if (f === 'kmz') download(base + '.kmz', FM.writeKMZ(L0.name, fs, { colorOf: (x) => sf(x).fillColor, labelField: L0.labels?.field }));
        else download(base + '.csv', FM.writeCSV(fs, L0.fields, crs), 'text/csv');
      } catch (e) { console.error(e); toast('Error al exportar: ' + e.message, 6000); }
    });
  }

  // ================= AÑADIR =================
  function showAdd() {
    const sh = openSheet('Añadir datos', `<div class="sg-tools"><button data-a="file"><i>📂</i>Importar archivo</button><button data-a="new"><i>🆕</i>Capa nueva para digitalizar</button><button data-a="xy"><i>📍</i>Punto por coordenadas</button><button data-a="conv"><i>🔁</i>Convertir coordenadas</button></div>
<p class="muted">Formatos: Shapefile (ZIP o .shp+.dbf+.shx+.prj juntos), KML/KMZ, GeoJSON, GeoPackage, CSV (lat/lon, X/Y en 9377 o WKT), GPX y GeoTIFF (DEM, ortomosaico, NDVI). Se guardan en el teléfono y suben a la nube cuando haya señal.</p>`);
    on(sh, '[data-a]', 'click', (e, b) => ({ file: importFiles, new: newLayerDlg, xy: pointByXY, conv: convertDlg })[b.dataset.a]());
  }
  async function importFiles() {
    const files = await pickFiles(ACCEPT, true); if (!files.length) return;
    toast('Leyendo archivos…', 1500); await yieldUI();
    let items;
    try { items = await FM.readAny(files); } catch (e) { console.error(e); return toast('No se pudo leer: ' + e.message, 6000); }
    let n = 0;
    for (const it of items) {
      try {
        if (it.kind === 'csv') { await importCSV(it); n++; continue; }
        if (it.kind === 'raster') { if (await importRaster(it)) n++; continue; }
        if (!it.features.length) { toast(`«${it.name}» no tiene geometrías`); continue; }
        const r = newRec(pid, it.name, 'vector', { crs: it.crs, source: 'Importado' });
        const g = FM.layerGeomType(it.features), i = layerRecs(pid).length;
        r.style = { mode: 'single', color: AN.PALETTE[i % AN.PALETTE.length], weight: 2, radius: 5, fillOpacity: g === 'polygon' ? 0.25 : 0.9 };
        await storeVector(r, it.features); n++;
        if (it.prjMissing) toast(`«${it.name}» no trae .prj: se asumió ${crsName(it.crs)}`, 6000);
      } catch (e) { console.error(e); toast(`Error en «${it.name}»: ${e.message}`, 6000); }
    }
    await refresh(true); if (n) { toast(`${n} capa(s) importada(s)`); showLayers(); }
  }
  function importCSV(it) {
    const s = FM.sniffCSV(it.csvText);
    return new Promise((res) => modal(`<h2>CSV · ${esc(it.name)}</h2><p class="muted">${fmt0(s.rows.length)} filas · separador «${s.delim === '\t' ? 'tabulador' : s.delim}»</p>
<div class="two"><label class="fld"><span>Columna X / Este / Longitud</span><select data-x>${opts([[-1, '—'], ...s.header.map((h, i) => [i, h])], s.xi)}</select></label><label class="fld"><span>Columna Y / Norte / Latitud</span><select data-y>${opts([[-1, '—'], ...s.header.map((h, i) => [i, h])], s.yi)}</select></label></div>
<label class="fld"><span>o columna WKT (líneas/polígonos)</span><select data-w>${opts([[-1, '—'], ...s.header.map((h, i) => [i, h])], s.wkt)}</select></label>
<label class="fld"><span>Sistema de coordenadas de las columnas</span><select data-c>${opts(crsOptions(), s.crs)}</select><small>Detectado: ${esc(crsName(s.crs))}</small></label><button class="btn primary wide" data-ok>Importar</button>`, {
      onOpen(m, close) {
        on(m, '[data-ok]', 'click', async () => {
          const o = { xi: +m.querySelector('[data-x]').value, yi: +m.querySelector('[data-y]').value, wkt: +m.querySelector('[data-w]').value, crs: +m.querySelector('[data-c]').value };
          const r0 = FM.readCSV(it.csvText, o); close();
          if (!r0.features.length) { toast('No se encontraron coordenadas válidas'); return res(); }
          const r = newRec(pid, it.name, 'vector', { crs: o.crs, source: 'CSV' }); r.style = { mode: 'single', color: AN.PALETTE[layerRecs(pid).length % 16], radius: 5, weight: 2, fillOpacity: 0.9 };
          await storeVector(r, r0.features); res();
        });
      },
    }));
  }
  async function importRaster(it) {
    let info; try { info = tiffInfo(it.buffer); } catch (e) { toast(`«${it.name}»: ${e.message}`); return false; }
    if (!info.georef) { toast(`«${it.name}» no está georreferenciado`, 5000); return false; }
    let crs = info.crs && CRS[info.crs] ? info.crs : null;
    if (!crs && info.citation) crs = parseWKT(info.citation);
    const ask = !crs || info.w * info.h > 6e6;
    const go = async (crsSel, how) => {
      let o = {};
      if (how === 'view' || how === 'step') {
        if (how === 'view') {
          const b = map.getBounds(), pts = [[b.getWest(), b.getSouth()], [b.getEast(), b.getNorth()], [b.getWest(), b.getNorth()], [b.getEast(), b.getSouth()]].map(([lo, la]) => fromWGS(lo, la, crsSel));
          const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
          o.window = [Math.floor((Math.min(...xs) - info.ox) / info.px), Math.floor((info.oy - Math.max(...ys)) / info.py), Math.ceil((Math.max(...xs) - info.ox) / info.px), Math.ceil((info.oy - Math.min(...ys)) / info.py)];
          if (o.window[2] <= 0 || o.window[3] <= 0 || o.window[0] >= info.w || o.window[1] >= info.h) { toast('La vista actual no se cruza con el ráster'); return false; }
          const n = Math.max(0, Math.min(info.w, o.window[2]) - Math.max(0, o.window[0])) * Math.max(0, Math.min(info.h, o.window[3]) - Math.max(0, o.window[1]));
          if (n > 6e6) o.step = Math.ceil(Math.sqrt(n / 6e6));
        } else o.step = Math.ceil(Math.sqrt(info.w * info.h / 6e6));
      }
      toast('Leyendo ráster…', 2000); await yieldUI();
      const r = await readGeoTIFF(it.buffer, o); r.crs = crsSel;
      const rec = newRec(pid, it.name, 'raster', { source: 'GeoTIFF' + (o.window ? ' (recorte)' : '') + (o.step > 1 ? ` (1 de cada ${o.step})` : '') });
      await storeRaster(rec, r, !o.window && !o.step && it.buffer.byteLength < 45e6 ? new Blob([it.buffer], { type: 'image/tiff' }) : null);
      return true;
    };
    if (!ask) return go(crs, 'all');
    return new Promise((res) => modal(`<h2>GeoTIFF · ${esc(it.name)}</h2><p class="muted">${fmt0(info.w)} × ${fmt0(info.h)} celdas · ${info.spp} banda(s) · ${info.bps} bits</p>
${!crs ? `<label class="fld"><span>El archivo no indica su sistema de coordenadas. ¿Cuál es?</span><select data-c>${opts(crsOptions(), 9377)}</select></label>` : `<p>Sistema: <b>${esc(crsName(crs))}</b></p>`}
${info.w * info.h > 6e6 ? `<p class="muted">Es grande para el teléfono. Elige cómo cargarlo:</p><label class="fld"><select data-h>${opts([['view', 'Solo lo que se ve en el mapa (resolución completa)'], ['step', 'Todo, con menos resolución'], ['all', 'Todo a resolución completa (puede ser lento)']], 'view')}</select></label>` : ''}<button class="btn primary wide" data-ok>Cargar</button>`, {
      onOpen(m, close) { on(m, '[data-ok]', 'click', async () => { const c = crs || +m.querySelector('[data-c]').value, h = m.querySelector('[data-h]')?.value || 'all'; close(); try { res(await go(c, h)); } catch (e) { console.error(e); toast(e.message, 6000); res(false); } }); },
    }));
  }
  function newLayerDlg() {
    modal(`<h2>Capa nueva</h2><label class="fld"><span>Nombre</span><input data-n value="Levantamiento ${new Date().toLocaleDateString('es-CO')}"></label><label class="fld"><span>Tipo de geometría</span><select data-g>${opts([['point', 'Puntos'], ['line', 'Líneas'], ['polygon', 'Polígonos']], 'point')}</select></label>
<label class="fld"><span>Campos (separados por coma; agrega :n para número)</span><input data-f value="nombre, descripcion, valor:n"></label><button class="btn primary wide" data-ok>Crear y digitalizar</button>`, {
      onOpen(m, close) {
        on(m, '[data-ok]', 'click', async () => {
          const fields = m.querySelector('[data-f]').value.split(',').map((s) => s.trim()).filter(Boolean).map((s) => { const [n, t] = s.split(':'); return { name: n.trim(), type: t === 'n' ? 'real' : 'text' }; });
          const g = m.querySelector('[data-g]').value, r = newRec(pid, m.querySelector('[data-n]').value.trim() || 'Capa', 'vector', { source: 'Digitalizada' });
          r.style = { mode: 'single', color: AN.PALETTE[layerRecs(pid).length % 16], weight: 3, radius: 6, fillOpacity: 0.3 };
          await storeVector(r, [], fields); r.geom = g; await save(r, { silent: true }); close(); await refresh(); setMode('edit'); showEdit(r.id);
        });
      },
    });
  }
  function pointByXY() {
    const vs = vecLayers().filter((l) => !l.virtual && (l.geom === 'point' || l.geom === 'none'));
    modal(`<h2>Punto por coordenadas</h2><label class="fld"><span>Sistema</span><select data-c>${opts(crsOptions(), dispCRS)}</select></label><div class="two"><label class="fld"><span>X / Este / Longitud</span><input data-x inputmode="decimal"></label><label class="fld"><span>Y / Norte / Latitud</span><input data-y inputmode="decimal"></label></div>
<label class="fld"><span>Guardar en</span><select data-l><option value="">Capa nueva «Puntos»</option>${lyrOpts(vs)}</select></label><label class="fld"><span>Nombre</span><input data-n></label><button class="btn primary wide" data-ok>Agregar</button>`, {
      onOpen(m, close) {
        on(m, '[data-ok]', 'click', async () => {
          const c = +m.querySelector('[data-c]').value, x = +m.querySelector('[data-x]').value.replace(',', '.'), y = +m.querySelector('[data-y]').value.replace(',', '.');
          if (!Number.isFinite(x) || !Number.isFinite(y)) return toast('Escribe X y Y');
          const [lo, la] = toWGS(x, y, c); if (!Number.isFinite(lo) || Math.abs(la) > 90) return toast('Coordenada fuera de rango');
          let id = m.querySelector('[data-l]').value, rec;
          if (!id) { rec = newRec(pid, 'Puntos', 'vector', { style: { mode: 'single', color: '#ff453a', radius: 6 } }); await storeVector(rec, [], [{ name: 'nombre', type: 'text' }, { name: 'x', type: 'real' }, { name: 'y', type: 'real' }, { name: 'epsg', type: 'int' }]); id = rec.id; }
          rec = get(id); const fs = [...(await layerData(rec)).features, { type: 'Feature', geometry: { type: 'Point', coordinates: [lo, la] }, properties: { nombre: m.querySelector('[data-n]').value, x, y, epsg: c } }];
          await storeVector(rec, fs, FM.inferFields(fs)); close(); await refresh(); map.setView([la, lo], 18); toast('Punto agregado');
        });
      },
    });
  }
  function convertDlg() {
    modal(`<h2>Convertir coordenadas</h2><div class="two"><label class="fld"><span>De</span><select data-a>${opts(crsOptions(), 4326)}</select></label><label class="fld"><span>A</span><select data-b>${opts(crsOptions(), 9377)}</select></label></div>
<label class="fld"><span>Puntos (uno por línea: X Y o lon lat; también «lat, lon»)</span><textarea data-t rows="5" placeholder="-75.2819 2.9273"></textarea></label><button class="btn primary wide" data-ok>Convertir</button><pre data-o></pre><button class="btn" data-cp hidden>Copiar</button>`, {
      onOpen(m) {
        on(m, '[data-ok]', 'click', () => {
          const a = +m.querySelector('[data-a]').value, b = +m.querySelector('[data-b]').value;
          const out = m.querySelector('[data-t]').value.split(/\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
            const v = l.split(/[\s;,]+/).map((s) => +s); if (v.length < 2 || !v.every(Number.isFinite)) return `${l} → ?`;
            let [x, y] = v; if (isGeographic(a) && Math.abs(x) <= 90 && Math.abs(y) > 90) [x, y] = [y, x];
            const [p, q] = transform(x, y, a, b); return isGeographic(b) ? `${q.toFixed(8)}, ${p.toFixed(8)}` : `${p.toFixed(3)}  ${q.toFixed(3)}`;
          });
          m.querySelector('[data-o]').textContent = out.join('\n'); m.querySelector('[data-cp]').hidden = false;
        });
        on(m, '[data-cp]', 'click', () => navigator.clipboard?.writeText(m.querySelector('[data-o]').textContent).then(() => toast('Copiado')));
      },
    });
  }

  // ================= TABLA DE ATRIBUTOS =================
  async function showTable(id, page = 0) {
    const L0 = byId(id); if (!L0 || L0.type !== 'vector') return;
    const fs = (await layerData(L0)).features, flds = L0.fields, s = sel.get(id) || new Set(), only = S.onlySel && s.size;
    const idx = only ? [...s].sort((a, b) => a - b) : fs.map((_, i) => i), per = 50, pages = Math.max(1, Math.ceil(idx.length / per)); page = Math.min(page, pages - 1);
    const ro = L0.virtual;
    const sh = openSheet('Tabla · ' + L0.name, `<div class="sg-acts"><select data-lyr style="width:auto;flex:1">${lyrOpts(vecLayers(), id)}</select></div>
<div class="sg-acts"><button class="btn" data-a="selx">🔍 Seleccionar</button>${ro ? '' : '<button class="btn" data-a="calc">🧮 Calcular campo</button><button class="btn" data-a="addf">＋ Campo</button><button class="btn" data-a="delf">－ Campo</button>'}<button class="btn" data-a="stat">📊 Estadística</button><button class="btn ${only ? 'on' : ''}" data-a="only">☑ Solo selección (${s.size})</button><button class="btn" data-a="clr">Limpiar</button>${ro ? '' : '<button class="btn danger ghost" data-a="dels">🗑️ Borrar selección</button>'}</div>
<div class="sg-tbl"><table><thead><tr><th>#</th>${flds.map((f) => `<th>${esc(f.name)}${f.type !== 'text' ? ' <small>#</small>' : ''}</th>`).join('')}<th>Medida</th></tr></thead><tbody>
${idx.slice(page * per, page * per + per).map((i) => { const f = fs[i]; const m = GE.measureGeom(f.geometry); return `<tr data-i="${i}" class="${s.has(i) ? 'sel' : ''}"><td class="n" data-z>${i + 1}</td>${flds.map((fl) => `<td><input data-f="${esc(fl.name)}" value="${esc(f.properties?.[fl.name] ?? '')}" ${ro ? 'readonly' : ''} ${fl.type !== 'text' ? 'inputmode="decimal"' : ''}></td>`).join('')}<td class="n">${m.area ? n2(m.area / 1e4, 4) + ' ha' : m.length ? n2(m.length, 1) + ' m' : ''}</td></tr>`; }).join('')}
</tbody></table></div><div class="sg-acts"><button class="btn" data-pg="${page - 1}" ${page ? '' : 'disabled'}>‹</button><span class="muted">Página ${page + 1} de ${pages} · ${fmt0(idx.length)} filas</span><button class="btn" data-pg="${page + 1}" ${page + 1 < pages ? '' : 'disabled'}>›</button></div>`, { tall: true });
    sh.querySelector('[data-lyr]').addEventListener('change', (e) => showTable(e.target.value));
    on(sh, '[data-pg]', 'click', (e, b) => showTable(id, +b.dataset.pg));
    on(sh, '[data-z]', 'click', (e, t) => {
      const i = +t.closest('[data-i]').dataset.i, f = fs[i]; const set = sel.get(id) || new Set(); set.has(i) ? set.delete(i) : set.add(i); sel.set(id, set); drawSel();
      t.closest('tr').classList.toggle('sel', set.has(i));
      const bb = GE.featuresBBox([f]); map.fitBounds([[bb[1], bb[0]], [bb[3], bb[2]]], { maxZoom: 19, padding: [40, 40] });
    });
    sh.addEventListener('change', async (e) => {
      const inp = e.target.closest('input[data-f]'); if (!inp || ro) return;
      const i = +inp.closest('[data-i]').dataset.i, fl = flds.find((x) => x.name === inp.dataset.f), v = inp.value.trim();
      fs[i].properties[fl.name] = fl.type === 'text' ? v : v === '' ? null : fl.type === 'bool' ? /^(1|s|si|sí|true|v)/i.test(v) : +v.replace(',', '.');
      await storeVector(get(id), fs, flds); refresh();
    });
    on(sh, '[data-a]', 'click', async (e, b) => {
      const a = b.dataset.a;
      if (a === 'only') { S.onlySel = !S.onlySel; return showTable(id); }
      if (a === 'clr') { sel.delete(id); S.onlySel = false; drawSel(); return showTable(id, page); }
      if (a === 'selx') return exprDlg('Seleccionar por atributo', 'Ej.: [area_ha] > 1 y [cultivo] = "Café" · contains([nombre], "norte")', flds, (ev) => { const set = new Set(); fs.forEach((f, i) => { try { if (ev(f, i)) set.add(i); } catch {} }); sel.set(id, set); drawSel(); toast(`${set.size} entidades seleccionadas`); showTable(id); });
      if (a === 'calc') return calcDlg(id, fs, flds);
      if (a === 'addf') return modal(`<h2>Campo nuevo</h2><label class="fld"><span>Nombre</span><input data-n></label><label class="fld"><span>Tipo</span><select data-t>${opts([['text', 'Texto'], ['real', 'Número decimal'], ['int', 'Número entero'], ['bool', 'Sí/No']], 'text')}</select></label><button class="btn primary wide" data-ok>Agregar</button>`, { onOpen(m, c) { on(m, '[data-ok]', 'click', async () => { const n = m.querySelector('[data-n]').value.trim(); if (!n || flds.some((f) => f.name === n)) return toast('Nombre vacío o repetido'); flds.push({ name: n, type: m.querySelector('[data-t]').value }); fs.forEach((f) => (f.properties[n] = null)); await storeVector(get(id), fs, flds); c(); showTable(id, page); }); } });
      if (a === 'delf') return modal(`<h2>Eliminar campo</h2><select data-n>${opts(flds.map((f) => [f.name, f.name]))}</select><button class="btn danger wide" data-ok>Eliminar</button>`, { onOpen(m, c) { on(m, '[data-ok]', 'click', async () => { const n = m.querySelector('[data-n]').value; fs.forEach((f) => delete f.properties[n]); await storeVector(get(id), fs, flds.filter((f) => f.name !== n)); c(); await refresh(); showTable(id, page); }); } });
      if (a === 'dels') { const set = sel.get(id); if (!set?.size) return toast('No hay selección'); if (!(await confirmBox(`¿Borrar ${set.size} entidades?`))) return; await storeVector(get(id), fs.filter((_, i) => !set.has(i)), flds); sel.delete(id); await refresh(); return showTable(id); }
      if (a === 'stat') {
        const nf = flds.filter((f) => f.type === 'int' || f.type === 'real'), set = sel.get(id);
        const use = set?.size ? [...set].map((i) => fs[i]) : fs, ms = use.map((f) => GE.measureGeom(f.geometry));
        const tot = { area: ms.reduce((x, m) => x + m.area, 0), len: ms.reduce((x, m) => x + m.length, 0) };
        modal(`<h2>Estadística${set?.size ? ' (selección)' : ''}</h2><div class="sg-res"><p>${fmt0(use.length)} entidades${tot.area ? ` · Área total <b>${n2(tot.area / 1e4, 4)} ha</b>` : ''}${tot.len ? ` · Longitud total <b>${n2(tot.len, 1)} m</b>` : ''}</p><table><tr><td><b>Campo</b></td><td>n</td><td>mín</td><td>media</td><td>máx</td><td>suma</td><td>CV %</td></tr>${nf.map((f) => { const s2 = AN.stats(use.map((x) => +x.properties?.[f.name])); return `<tr><td>${esc(f.name)}</td><td>${s2.n}</td><td>${n2(s2.min)}</td><td>${n2(s2.mean)}</td><td>${n2(s2.max)}</td><td>${n2(s2.sum)}</td><td>${n2(s2.cv, 1)}</td></tr>`; }).join('')}</table></div>`, { wide: true });
      }
    });
  }
  function exprDlg(title, hint, flds, cb) {
    modal(`<h2>${esc(title)}</h2><p class="muted">${esc(hint)}</p><div class="sg-acts">${flds.map((f) => `<button class="btn" data-ins="[${esc(f.name)}]">${esc(f.name)}</button>`).join('')}${['$area', '$longitud', '$perimetro', '$x', '$y'].map((v) => `<button class="btn ghost" data-ins="${v}">${v}</button>`).join('')}</div><textarea data-e rows="3"></textarea><button class="btn primary wide" data-ok>Aplicar</button>`, {
      onOpen(m, close) {
        const ta = m.querySelector('[data-e]');
        on(m, '[data-ins]', 'click', (e, b) => { const p = ta.selectionStart ?? ta.value.length; ta.value = ta.value.slice(0, p) + b.dataset.ins + ta.value.slice(p); ta.focus(); });
        on(m, '[data-ok]', 'click', () => { let ev; try { ev = AN.featureEvaluator(ta.value); } catch (e) { return toast(e.message, 5000); } close(); cb(ev, ta.value); });
      },
    });
  }
  function calcDlg(id, fs, flds) {
    modal(`<h2>Calculadora de campos</h2><label class="fld"><span>Campo destino (existente o nuevo)</span><input data-t list="sgfl" placeholder="area_ha"><datalist id="sgfl">${flds.map((f) => `<option value="${esc(f.name)}">`).join('')}</datalist></label><label class="row check"><input type="checkbox" data-s> Solo la selección</label><p class="muted">Ej.: $area · [dap_cm] ^ 2 * pi / 40000 · si([ph] < 5.5, "Encalar", "OK") · round($longitud, 1)</p><button class="btn primary wide" data-next>Escribir expresión…</button>`, {
      onOpen(m, close) {
        on(m, '[data-next]', 'click', () => {
          const t = m.querySelector('[data-t]').value.trim(), onlyS = m.querySelector('[data-s]').checked; if (!t) return toast('Escribe el campo destino'); close();
          exprDlg(`Calcular [${t}]`, 'Usa [campo], números, + - * / ^, funciones: round, abs, sqrt, log, min, max, si(cond, a, b), concat, upper…', flds, async (ev) => {
            const set = sel.get(id); let n = 0, err = 0;
            fs.forEach((f, i) => { if (onlyS && !set?.has(i)) return; try { const v = ev(f, i); f.properties[t] = typeof v === 'number' && !Number.isFinite(v) ? null : v; n++; } catch { err++; } });
            const fl = flds.some((f) => f.name === t) ? flds : [...flds, { name: t, type: 'text' }];
            const inf = FM.inferFields(fs).find((f) => f.name === t); fl.find((f) => f.name === t).type = inf?.type || 'text';
            await storeVector(get(id), fs, fl); await refresh(); toast(`Calculadas ${n} filas${err ? `, ${err} con error` : ''}`); showTable(id);
          });
        });
      },
    });
  }

  // ================= HERRAMIENTAS (GEOPROCESOS Y ANÁLISIS) =================
  const TOOLS = [
    ['Vectorial', [['buffer', '⭕', 'Buffer (área de influencia)'], ['intersect', '∩', 'Intersección'], ['union', '∪', 'Unión'], ['clip', '✂️', 'Recortar'], ['erase', '⌫', 'Borrar (diferencia)'], ['dissolve', '🫧', 'Disolver'], ['hull', '🔷', 'Envolvente convexa'], ['centroids', '⊙', 'Centroides'], ['simplify', '〽️', 'Simplificar'], ['count', '🔢', 'Contar puntos en polígonos'], ['grid', '▦', 'Malla de muestreo'], ['merge', '🧩', 'Fusionar capas']]],
    ['Interpolación', [['idw', '🌡️', 'IDW'], ['kriging', '🎯', 'Kriging ordinario']]],
    ['Ráster y terreno', [['dem', '🌐', 'Descargar DEM (Copernicus 30 m)'], ['contours', '〰️', 'Curvas de nivel'], ['algebra', '🧮', 'Álgebra de mapas'], ['slope', '📐', 'Pendiente'], ['aspect', '🧭', 'Orientación'], ['hillshade', '⛰️', 'Sombreado'], ['sinks', '💧', 'Zonas donde se encharca'], ['flow', '🌊', 'Escurrimiento (por dónde corre el agua)'], ['reclass', '🎚️', 'Reclasificar'], ['zonal', '📊', 'Estadística zonal'], ['vectorize', '🔲', 'Ráster a polígonos'], ['profile', '📈', 'Perfil de elevación'], ['sample', '📌', 'Extraer valores a puntos']]],
  ];
  function showTools() {
    const sh = openSheet('Geoprocesos y análisis', TOOLS.map(([g, ts]) => `<h4>${g}</h4><div class="sg-tools">${ts.map(([k, i, t]) => `<button data-t="${k}"><i>${i}</i>${t}</button>`).join('')}</div>`).join('') + '<p class="muted">Se calcula en el teléfono, sin señal, en MAGNA-SIRGAS Origen Nacional (EPSG:9377) para que las distancias y áreas sean en metros reales. Cada resultado queda como una capa nueva.</p>');
    on(sh, '[data-t]', 'click', (e, b) => toolForm(b.dataset.t));
  }
  const V = () => vecLayers(), Vpoly = () => vecLayers().filter((l) => l.geom === 'polygon' || l.geom === 'mixed'), Vpt = () => vecLayers().filter((l) => l.geom === 'point');
  const numFields = (L0) => (L0?.fields || []).filter((f) => f.type === 'int' || f.type === 'real');
  function toolForm(k) {
    const t = TOOLS.flatMap((g) => g[1]).find((x) => x[0] === k), sel1 = (lbl, arr, d = 'a') => `<label class="fld"><span>${lbl}</span><select data-${d}>${lyrOpts(arr)}</select></label>`;
    const R = rasLayers(), DEMA = { id: '__dem', name: '🌐 Descargar DEM Copernicus 30 m del área (necesita señal)', geom: '' };
    const RD = [...R.filter((r) => /elev|dem|mde|dsm|dtm/i.test(r.name)), ...R.filter((r) => !/elev|dem|mde|dsm|dtm/i.test(r.name)), DEMA];
    const AREA = sel1('Área', [{ id: '__view', name: '🗺️ Lo que se ve en el mapa', geom: '' }, ...Vpoly(), ...V().filter((l) => l.geom !== 'polygon' && l.geom !== 'mixed')], 'g');
    const body = {
      dem: `<p class="muted">Modelo digital de elevación Copernicus GLO-30 (ESA, 30 m) para cualquier lugar del mundo, sin cuenta. Elige el área (el lote, una capa o lo que se ve en el mapa); se amplía un margen para calcular bien la pendiente en los bordes. Queda guardado como capa y sirve sin señal.</p>${AREA}`,
      contours: `${sel1('Modelo de elevación (DEM)', RD)}${AREA}<div class="two"><label class="fld"><span>Equidistancia (m)</span><input data-d inputmode="decimal" value="5"></label><label class="fld"><span>Curva índice cada</span><input data-k type="number" value="5"></label></div>`,
      buffer: `${sel1('Capa', V())}<div class="two"><label class="fld"><span>Distancia (m; negativa = hacia adentro)</span><input data-d inputmode="decimal" value="10"></label><label class="fld"><span>Resultado</span><select data-x>${opts([['0', 'Una entidad por cada una'], ['1', 'Disolver en una sola']], '0')}</select></label></div>`,
      intersect: `${sel1('Capa de entrada', V())}${sel1('Capa de intersección (polígonos)', Vpoly(), 'b')}`,
      union: `${sel1('Capa A (polígonos)', Vpoly())}${sel1('Capa B (polígonos)', Vpoly(), 'b')}`,
      clip: `${sel1('Capa a recortar', V())}${sel1('Polígonos de recorte', Vpoly(), 'b')}`,
      erase: `${sel1('Capa de entrada', V())}${sel1('Polígonos a borrar', Vpoly(), 'b')}`,
      dissolve: `${sel1('Capa', V())}<label class="fld"><span>Campo para agrupar (vacío = todo junto)</span><select data-f></select></label>`,
      hull: sel1('Capa', V()), centroids: sel1('Capa', V()),
      simplify: `${sel1('Capa', V())}<label class="fld"><span>Tolerancia (m)</span><input data-d inputmode="decimal" value="1"></label>`,
      count: `${sel1('Polígonos', Vpoly())}${sel1('Puntos', Vpt(), 'b')}<label class="fld"><span>Campo de los puntos para promediar (opcional)</span><select data-f></select></label>`,
      grid: `${sel1('Polígonos (lote)', Vpoly())}<div class="two"><label class="fld"><span>Separación (m)</span><input data-d inputmode="decimal" value="50"></label><label class="fld"><span>Tipo</span><select data-x>${opts([['0', 'Puntos (muestreo)'], ['1', 'Celdas cuadradas']], '0')}</select></label></div>`,
      merge: `${sel1('Capa A', V())}${sel1('Capa B', V(), 'b')}`,
      idw: `${sel1('Puntos', Vpt())}<label class="fld"><span>Campo a interpolar</span><select data-f></select></label>${sel1('Recortar al polígono (opcional)', [{ id: '', name: '— sin recorte —', geom: '' }, ...Vpoly()], 'b')}<div class="two"><label class="fld"><span>Celda (m)</span><input data-d inputmode="decimal" value="5"></label><label class="fld"><span>Potencia</span><input data-p inputmode="decimal" value="2"></label></div><label class="fld"><span>Vecinos</span><input data-k type="number" value="12"></label>`,
      kriging: `${sel1('Puntos', Vpt())}<label class="fld"><span>Campo a interpolar</span><select data-f></select></label>${sel1('Recortar al polígono (opcional)', [{ id: '', name: '— sin recorte —', geom: '' }, ...Vpoly()], 'b')}<div class="two"><label class="fld"><span>Celda (m)</span><input data-d inputmode="decimal" value="5"></label><label class="fld"><span>Modelo de variograma</span><select data-m>${opts([['esferico', 'Esférico'], ['exponencial', 'Exponencial'], ['gaussiano', 'Gaussiano']], 'esferico')}</select></label></div><label class="fld"><span>Vecinos</span><input data-k type="number" value="16"></label>`,
      algebra: `<p class="muted">Rásteres disponibles: ${R.map((r, i) => `<b>${String.fromCharCode(65 + i)}</b> = ${esc(r.name)}`).join(' · ') || 'ninguno'}. Usa A, B… y A.2 para la banda 2.</p><textarea data-e rows="3" placeholder="(A.4 - A.3) / (A.4 + A.3)   ·   si(A > 600, 1, 0)   ·   A - B"></textarea><label class="fld"><span>Nombre del resultado</span><input data-n value="Álgebra"></label>`,
      slope: `${sel1('Modelo de elevación (DEM)', RD)}${AREA}<label class="fld"><span>Unidades</span><select data-x>${opts([['0', 'Grados'], ['1', 'Porcentaje']], '0')}</select></label>`,
      aspect: `${sel1('Modelo de elevación (DEM)', RD)}${AREA}`,
      sinks: `<p class="muted">Rellena las depresiones del modelo (Barnes 2014) y deja la profundidad de agua que se quedaría quieta en cada hondonada. Con el MDT/MDS del dron (ODM, cm) ve charcos dentro del lote; con el DEM de 30 m, solo hondonadas grandes.</p>${sel1('Modelo de elevación (DEM, MDT o MDS del vuelo)', RD)}${AREA}<label class="fld"><span>Profundidad mínima (m)</span><input data-d inputmode="decimal" value="0.05"></label>`,
      flow: `<p class="muted">Dirección D8 y acumulación de flujo: cada celda dice cuántos m² de terreno le drenan. Las líneas claras son por donde corre el agua al llover (cárcavas, desagües naturales).</p>${sel1('Modelo de elevación (DEM, MDT o MDS del vuelo)', RD)}${AREA}`,
      hillshade: `${sel1('Modelo de elevación (DEM)', RD)}${AREA}<div class="two"><label class="fld"><span>Azimut del sol (°)</span><input data-p inputmode="decimal" value="315"></label><label class="fld"><span>Altura del sol (°)</span><input data-d inputmode="decimal" value="45"></label></div>`,
      reclass: `${sel1('Ráster', R)}<label class="fld"><span>Tabla: desde, hasta, nuevo (una por línea)</span><textarea data-e rows="4" placeholder="0, 3, 1\n3, 12, 2\n12, 25, 3\n25, 90, 4"></textarea></label>`,
      zonal: `${sel1('Ráster', R)}${sel1('Zonas (polígonos)', Vpoly(), 'b')}`,
      vectorize: `${sel1('Ráster clasificado (p. ej. reclasificado)', R)}`,
      profile: `<p class="muted">Dibuja la línea con 📏 Medir (toca 2 o más puntos) o elige una línea de una capa.</p>${sel1('Línea', [{ id: '', name: '— la medición actual —', geom: '' }, ...vecLayers().filter((l) => l.geom === 'line')])}${sel1('Elevación', [...RD.filter((x) => x.id !== '__dem'), { ...DEMA, name: '🌐 Descargar DEM Copernicus 30 m de la línea (necesita señal)' }, { id: 'om', name: '🌐 Open-Meteo (Copernicus 90 m, necesita señal)', geom: '' }], 'b')}`,
      sample: `${sel1('Puntos', Vpt())}${sel1('Ráster', R, 'b')}`,
    }[k];
    const sh = openSheet(t[2], `<div class="sg-form">${body}<div class="sg-acts"><button class="btn" data-back>‹ Herramientas</button><button class="btn primary" data-run>Ejecutar</button></div><div data-out class="sg-res"></div></div>`);
    const fsel = sh.querySelector('[data-f]');
    const updF = () => { if (!fsel) return; const lid = (k === 'count' ? sh.querySelector('[data-b]') : sh.querySelector('[data-a]'))?.value, L0 = byId(lid); const prev = fsel.value; fsel.innerHTML = (k === 'dissolve' || k === 'count' ? '<option value="">—</option>' : '') + opts((k === 'dissolve' ? L0?.fields || [] : numFields(L0)).map((f) => [f.name, f.name]), prev); };
    sh.querySelector('[data-a]')?.addEventListener('change', updF); sh.querySelector('[data-b]')?.addEventListener('change', updF); updF();
    on(sh, '[data-back]', 'click', showTools);
    on(sh, '[data-run]', 'click', async (e, b) => { b.disabled = true; b.textContent = 'Calculando…'; await yieldUI(); try { await runTool(k, sh); } catch (err) { console.error(err); toast('Error: ' + err.message, 6000); } finally { b.disabled = false; b.textContent = 'Ejecutar'; } });
  }
  const val = (sh, s) => sh.querySelector(`[data-${s}]`)?.value;
  const numv = (sh, s, d) => { const v = +String(val(sh, s) ?? '').replace(',', '.'); return Number.isFinite(v) ? v : d; };
  async function addResult(name, features, styleExtra = {}) {
    if (!features.length) { toast('El resultado quedó vacío (las capas no se cruzan)', 5000); return null; }
    const g = FM.layerGeomType(features), r = newRec(pid, name, 'vector', { source: 'Geoproceso' });
    r.style = { mode: 'single', color: AN.PALETTE[(layerRecs(pid).length + 3) % 16], weight: 2, radius: 5, fillOpacity: g === 'polygon' ? 0.35 : 0.9, ...styleExtra };
    await storeVector(r, features); await refresh(); toast(`Capa «${name}» creada (${features.length} entidades)`); return r;
  }
  async function addRaster(name, raster) { const r = newRec(pid, name, 'raster', { source: 'Análisis' }); await storeRaster(r, raster); await refresh(); toast(`Ráster «${name}» creado`); return r; }
  // DEM del área elegida (capa, lote o vista del mapa): se descarga una vez y queda como capa ráster reutilizable.
  async function areaBBox(sh, extraPts) {
    const id = val(sh, 'g'), La0 = id && id !== '__view' ? byId(id) : null;
    if (La0) { const fs = (await layerData(La0)).features || []; if (fs.length) return GE.featuresBBox(fs); }
    if (extraPts?.length) return GE.bbox(extraPts);
    const b = map.getBounds(); return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
  }
  async function downloadDEM(bb, label) {
    toast('Descargando el DEM Copernicus 30 m…', 4000); await yieldUI();
    const dem = await demCopernicus(bb);
    const rec = newRec(pid, `DEM Copernicus 30 m · ${label}`, 'raster', { source: dem.fuente });
    await storeRaster(rec, dem); await refresh(); toast(`DEM listo: ${dem.w}×${dem.h} celdas de ${fmt(dem.cellM, 0)} m`); return { rec, raster: dem };
  }
  async function areaLabel(sh) { const id = val(sh, 'g'); return id && id !== '__view' ? byId(id)?.name || 'área' : 'vista del mapa'; }
  async function runTool(k, sh) {
    const out = sh.querySelector('[data-out]');
    for (const d of ['a', 'b']) {
      const s0 = sh.querySelector(`[data-${d}]`);
      if (s0?.value === '__dem' && k !== 'profile') { const { rec } = await downloadDEM(await areaBBox(sh), await areaLabel(sh)); s0.insertAdjacentHTML('afterbegin', `<option value="${rec.id}">${esc(rec.name)}</option>`); s0.value = rec.id; }
    }
    const La = byId(val(sh, 'a')), Lb = byId(val(sh, 'b'));
    const fa = La && La.type === 'vector' ? (await layerData(La)).features : null, fb = Lb && Lb.type === 'vector' ? (await layerData(Lb)).features : null;
    const ra = La?.type === 'raster' ? (await layerData(La)).raster : null, rb = Lb?.type === 'raster' ? (await layerData(Lb)).raster : null;
    const need = (x, m) => { if (!x) throw new Error(m); };
    switch (k) {
      case 'dem': { const { raster } = await downloadDEM(await areaBBox(sh), await areaLabel(sh)); const st = AN.stats(raster.bands[0]);
        out.innerHTML = `<table><tr><td>Celdas</td><td><b>${raster.w} × ${raster.h}</b> de ${n2(raster.cellM, 0)} m (resolución real 30 m)</td></tr><tr><td>Cota mín – máx</td><td>${n2(st.min, 1)} – ${n2(st.max, 1)} m</td></tr><tr><td>Fuente</td><td>${esc(raster.fuente)}</td></tr></table><p class="muted">Úsalo en Pendiente, Orientación, Sombreado, Curvas de nivel y Perfil.</p>`; break; }
      case 'contours': {
        need(ra, 'Elige el DEM'); const eq = numv(sh, 'd', 5); need(eq > 0, 'La equidistancia debe ser mayor que 0');
        const fs = AN.contours(ra, eq, { indice: Math.max(1, numv(sh, 'k', 5) | 0) }); need(fs.length, 'No salió ninguna curva: el desnivel del DEM es menor que la equidistancia');
        const r = await addResult(`Curvas ${eq} m · ${La.name}`, fs, { color: '#ffb347', weight: 1.4 });
        if (r) { r.labels = { field: 'cota' }; await save(r, { silent: true }); await refresh(); }
        out.innerHTML = `<p>${fs.length} curvas de ${n2(fs[0].properties.cota, 0)} a ${n2(fs.at(-1).properties.cota, 0)} m, cada ${n2(eq, 1)} m.</p>`; break;
      }
      case 'buffer': { need(fa, 'Elige una capa'); const d = numv(sh, 'd', 10); await addResult(`Buffer ${d} m · ${La.name}`, GE.buffer(fa, d, { dissolve: val(sh, 'x') === '1' })); break; }
      case 'intersect': need(fa && fb, 'Elige las dos capas'); await addResult(`${La.name} ∩ ${Lb.name}`, GE.intersect(fa, fb)); break;
      case 'union': need(fa && fb, 'Elige las dos capas'); await addResult(`${La.name} ∪ ${Lb.name}`, GE.union(fa, fb)); break;
      case 'clip': need(fa && fb, 'Elige las dos capas'); await addResult(`${La.name} recortada`, GE.clip(fa, fb), { ...La.style }); break;
      case 'erase': need(fa && fb, 'Elige las dos capas'); await addResult(`${La.name} − ${Lb.name}`, GE.erase(fa, fb)); break;
      case 'dissolve': need(fa, 'Elige una capa'); await addResult(`${La.name} disuelta`, GE.dissolve(fa, val(sh, 'f'))); break;
      case 'hull': need(fa, 'Elige una capa'); await addResult(`Envolvente · ${La.name}`, GE.convexHull(fa)); break;
      case 'centroids': need(fa, 'Elige una capa'); await addResult(`Centroides · ${La.name}`, GE.centroids(fa)); break;
      case 'simplify': need(fa, 'Elige una capa'); await addResult(`${La.name} simplificada`, GE.simplify(fa, numv(sh, 'd', 1))); break;
      case 'count': need(fa && fb, 'Elige polígonos y puntos'); await addResult(`Conteo · ${La.name}`, GE.spatialJoinCount(fa, fb, val(sh, 'f'))); break;
      case 'grid': { need(fa, 'Elige polígonos'); const d = numv(sh, 'd', 50); await addResult(`Malla ${d} m · ${La.name}`, GE.grid(fa, d, val(sh, 'x') === '1')); break; }
      case 'merge': need(fa && fb, 'Elige las dos capas'); await addResult(`${La.name} + ${Lb.name}`, [...fa.map((f) => ({ ...f, properties: { ...f.properties, origen: La.name } })), ...fb.map((f) => ({ ...f, properties: { ...f.properties, origen: Lb.name } }))]); break;
      case 'idw': case 'kriging': {
        need(fa, 'Elige la capa de puntos'); const field = val(sh, 'f'); need(field, 'La capa no tiene campos numéricos');
        const mask = fb?.length ? fb : null, cell = numv(sh, 'd', 5);
        const res = k === 'idw' ? AN.idw(fa, field, { cell, power: numv(sh, 'p', 2), k: numv(sh, 'k', 12), mask }) : AN.kriging(fa, field, { cell, model: val(sh, 'm'), k: numv(sh, 'k', 16), mask });
        await addRaster(`${k === 'idw' ? 'IDW' : 'Kriging'} ${field}`, res.raster);
        const vg = res.variogram;
        out.innerHTML = `<h4>Validación cruzada (dejando uno fuera)</h4><table><tr><td>Puntos</td><td>${res.cv.n}</td></tr><tr><td>RMSE</td><td><b>${n2(res.cv.rmse, 3)}</b></td></tr><tr><td>Error medio (sesgo)</td><td>${n2(res.cv.me, 3)}</td></tr><tr><td>Celdas</td><td>${res.raster.w} × ${res.raster.h} de ${cell} m</td></tr></table>${vg ? `<h4>Semivariograma (${vg.model})</h4><table><tr><td>Pepita (C₀)</td><td>${n2(vg.nugget, 3)}</td></tr><tr><td>Meseta parcial (C)</td><td>${n2(vg.psill, 3)}</td></tr><tr><td>Rango</td><td>${n2(vg.range, 1)} m</td></tr><tr><td>Dependencia espacial C/(C₀+C)</td><td>${n2(vg.psill / (vg.nugget + vg.psill || 1) * 100, 1)} %</td></tr></table>${lineChart([{ name: 'emp', color: '#34c759', dots: true, pts: vg.emp.map((p) => [p.h, p.g]) }, { name: 'modelo', color: '#ffd60a', pts: Array.from({ length: 30 }, (_, i) => { const h = vg.emp.at(-1).h * (i + 1) / 30; return [h, vg.gamma(h)]; }) }], { yLabel: 'γ(h)', xFmt: (x) => fmt(x, 0) + ' m' })}` : ''}`;
        break;
      }
      case 'algebra': {
        const R = rasLayers(); need(R.length, 'No hay capas ráster'); const rs = {}; for (let i = 0; i < R.length; i++) rs[String.fromCharCode(65 + i)] = (await layerData(R[i])).raster;
        const ex = val(sh, 'e'); need(ex?.trim(), 'Escribe la expresión'); await addRaster(val(sh, 'n') || 'Álgebra', AN.mapAlgebra(ex, rs)); break;
      }
      case 'slope': need(ra, 'Elige el DEM'); await addRaster(`Pendiente · ${La.name}`, AN.terrain(ra, 'slope', { percent: val(sh, 'x') === '1' })); break;
      case 'aspect': need(ra, 'Elige el DEM'); await addRaster(`Orientación · ${La.name}`, AN.terrain(ra, 'aspect')); break;
      case 'sinks': case 'flow': {
        need(ra, 'Elige el DEM'); const { w, h } = ra, Z = ra.bands[0];
        const geo = isGeographic(ra.crs || 4326), lat = ra.oy - (h * ra.py) / 2, dx = geo ? ra.px * 111320 * Math.cos(lat * Math.PI / 180) : ra.px, dy = geo ? ra.py * 110574 : ra.py;
        const F = fillDepressions(Z, w, h, k === 'sinks' ? 0 : 1e-4), base = { ...ra, crs: ra.crs || 4326, names: [k === 'sinks' ? 'profundidad_m' : 'area_aporte_m2'] };
        if (k === 'sinks') {
          const min = numv(sh, 'd', 0.05), D = new Float32Array(w * h).fill(NaN); let n = 0, vol = 0;
          for (let i = 0; i < w * h; i++) { const d = F[i] - Z[i]; if (Number.isFinite(d) && d >= min) { D[i] = d; n++; vol += d * dx * dy; } }
          if (!n) { out.innerHTML = `<p class="green">✅ No hay hondonadas de más de ${n2(min, 2)} m: el agua corre sola fuera del área (no se creó capa).</p>`; break; }
          const r = await addRaster(`Encharcamiento · ${La.name}`, { ...base, bands: [D] }); if (r) { r.style = { mode: 'ramp', band: 0, ramp: 'azules', min, max: Math.max(...D.filter(Number.isFinite)) }; await save(r, { silent: true }); await refresh(); }
          out.innerHTML = `<table><tr><td>Área que se encharca</td><td><b>${n2(n * dx * dy / 1e4, 3)} ha</b> (${fmt0(n)} celdas de ${n2(dx, 2)} × ${n2(dy, 2)} m)</td></tr><tr><td>Agua retenida</td><td><b>${fmt0(vol)} m³</b></td></tr></table><p class="muted">Capa azul: más oscuro = más hondo. Úsala para drenajes o para no sembrar ahí.</p>`;
        } else {
          const { acc } = flowAccumulation(flowD8(F, w, h, dx, dy), w, h), A = new Float32Array(w * h).fill(NaN); let mx = 0;
          for (let i = 0; i < w * h; i++) if (Number.isFinite(Z[i])) { A[i] = Math.log10(acc[i] * dx * dy); if (A[i] > mx) mx = A[i]; }
          base.names = ['log10_area_aporte_m2'];
          const r = await addRaster(`Escurrimiento · ${La.name}`, { ...base, bands: [A] }); if (r) { r.style = { mode: 'ramp', band: 0, ramp: 'azules', min: Math.log10(dx * dy * 20), max: mx }; await save(r, { silent: true }); await refresh(); }
          out.innerHTML = `<p>Mayor área que drena a un punto: <b>${n2(10 ** mx / 1e4, 2)} ha</b>. Escala logarítmica (log₁₀ m²): azul fuerte = cauce, claro o vacío = ladera.</p>`;
        }
        break;
      }
      case 'hillshade': need(ra, 'Elige el DEM'); await addRaster(`Sombreado · ${La.name}`, AN.terrain(ra, 'hillshade', { az: numv(sh, 'p', 315), alt: numv(sh, 'd', 45) })); break;
      case 'reclass': {
        need(ra, 'Elige el ráster'); const tb = (val(sh, 'e') || '').split('\n').map((l) => l.split(/[;,\s]+/).filter(Boolean).map((x) => +x.replace(',', '.'))).filter((r) => r.length >= 3 && r.every(Number.isFinite));
        need(tb.length, 'Escribe la tabla: desde, hasta, nuevo'); await addRaster(`Reclasificado · ${La.name}`, AN.reclassify(ra, tb)); break;
      }
      case 'zonal': {
        need(ra && fb, 'Elige ráster y zonas'); const z = AN.zonalStats(ra, fb); await addResult(`Zonal ${La.name} · ${Lb.name}`, z);
        out.innerHTML = `<table><tr><td><b>Zona</b></td><td>media</td><td>mín</td><td>máx</td><td>ha</td></tr>${z.slice(0, 30).map((f, i) => `<tr><td>${esc(f.properties.nombre ?? f.properties.name ?? Object.values(f.properties).find((v) => typeof v === 'string' && v) ?? i + 1)}</td><td>${n2(f.properties.z_media)}</td><td>${n2(f.properties.z_min)}</td><td>${n2(f.properties.z_max)}</td><td>${n2(f.properties.z_area_ha, 3)}</td></tr>`).join('')}</table>`;
        break;
      }
      case 'vectorize': {
        need(ra, 'Elige el ráster'); await yieldUI(); const fs = AN.rasterToFeatures(ra); const groups = new Map(fs.map((f) => [f.properties.valor, 1]));
        const r = await addResult(`Zonas · ${La.name}`, fs);
        if (r) { r.style = { mode: 'cat', field: 'valor', cats: Object.fromEntries([...groups.keys()].sort((a, b) => a - b).map((v, i, arr) => [String(v), AN.rgbHex(AN.rampColor('rojo_verde', arr.length > 1 ? i / (arr.length - 1) : 0.5))])), fillOpacity: 0.55, weight: 1 }; await save(r, { silent: true }); await refresh(); }
        break;
      }
      case 'profile': {
        let line; if (fa) { const g = fa[0]?.geometry; line = g?.type === 'LineString' ? g.coordinates : g?.coordinates?.[0]; } else line = S.measure.pts;
        need(line && line.length >= 2, 'Dibuja una línea con 📏 Medir (dos o más puntos) o elige una capa de líneas');
        let pr;
        if (val(sh, 'b') === 'om') {
          pr = AN.profile(null, line, 99);
          const q = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${pr.map((p) => p.lat.toFixed(6)).join(',')}&longitude=${pr.map((p) => p.lon.toFixed(6)).join(',')}`).then((r) => r.json()).catch(() => null);
          need(q?.elevation, 'Sin señal: carga un DEM (GeoTIFF) para hacer perfiles sin conexión'); pr.forEach((p, i) => (p.z = q.elevation[i]));
        } else { let rbb = rb; if (val(sh, 'b') === '__dem') rbb = (await downloadDEM(GE.bbox(line), 'perfil')).raster; need(rbb, 'Elige el DEM'); pr = AN.profile(rbb, line, 200); }
        const zs = pr.map((p) => p.z).filter(Number.isFinite); need(zs.length > 1, 'La línea queda fuera del DEM');
        let up = 0, dn = 0; for (let i = 1; i < pr.length; i++) { const d = pr[i].z - pr[i - 1].z; if (Number.isFinite(d)) d > 0 ? (up += d) : (dn -= d); }
        const fin = pr.filter((p) => Number.isFinite(p.z)), p0 = fin[0], p1 = fin.at(-1), L2 = pr.at(-1).d, sl = (p1.z - p0.z) / ((p1.d - p0.d) || 1) * 100;
        out.innerHTML = `${lineChart([{ name: 'z', color: '#34c759', pts: pr.filter((p) => Number.isFinite(p.z)).map((p) => [p.d, p.z]) }], { h: 200, yLabel: 'Cota (m)', xFmt: (x) => fmt(x, 0) + ' m' })}<table><tr><td>Longitud</td><td><b>${n2(L2, 1)} m</b></td></tr><tr><td>Cota mín – máx</td><td>${n2(Math.min(...zs), 1)} – ${n2(Math.max(...zs), 1)} m</td></tr><tr><td>Desnivel inicio → fin</td><td>${n2(p1.z - p0.z, 1)} m (pendiente media ${n2(sl, 2)} %)</td></tr>${fin.length < pr.length ? `<tr><td colspan="2" class="muted">${pr.length - fin.length} puntos de la línea quedan fuera del DEM</td></tr>` : ''}<tr><td>Subida / bajada acumuladas</td><td>${n2(up, 1)} / ${n2(dn, 1)} m</td></tr></table><button class="btn" data-csv>⬇️ CSV del perfil</button>`;
        out.querySelector('[data-csv]').onclick = () => download('perfil.csv', 'distancia_m,cota_m,lon,lat\n' + pr.map((p) => `${p.d.toFixed(2)},${Number.isFinite(p.z) ? p.z.toFixed(2) : ''},${p.lon.toFixed(8)},${p.lat.toFixed(8)}`).join('\n') + '\n', 'text/csv');
        break;
      }
      case 'sample': {
        need(fa && rb, 'Elige puntos y ráster'); const nm = (Lb.name || 'valor').slice(0, 20);
        const fs = fa.map((f) => ({ ...f, properties: { ...f.properties, ...Object.fromEntries(rb.bands.map((_, b) => { const v = AN.sampleLonLat(rb, f.geometry.coordinates[0], f.geometry.coordinates[1], b); return [rb.bands.length > 1 ? `${nm}_b${b + 1}` : nm, Number.isFinite(v) ? +v.toFixed(4) : null]; })) } }));
        if (!La.virtual) { await storeVector(get(La.id), fs); await refresh(); toast('Valores agregados a la tabla'); } else await addResult(`${La.name} + ${Lb.name}`, fs);
        break;
      }
    }
  }

  // ================= MEDIR =================
  function renderMeasure() {
    const M = S.measure, pts = M.pts;
    tmp.clearLayers();
    if (pts.length) {
      const ll = pts.map((p) => [p[1], p[0]]);
      if (M.kind === 'area' && pts.length >= 3) L.polygon(ll, { color: '#ffd60a', weight: 3, fillOpacity: 0.15, interactive: false }).addTo(tmp); else L.polyline(ll, { color: '#ffd60a', weight: 3, dashArray: '6 4', interactive: false }).addTo(tmp);
      ll.forEach((p) => L.circleMarker(p, { radius: 5, color: '#000', weight: 1, fillColor: '#ffd60a', fillOpacity: 1, interactive: false }).addTo(tmp));
    }
    let d = 0; const segs = [];
    for (let i = 1; i < pts.length; i++) { const g = geodesic(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]); d += g.dist; segs.push(g); }
    const closing = M.kind === 'area' && pts.length >= 3 ? geodesic(pts.at(-1)[0], pts.at(-1)[1], pts[0][0], pts[0][1]) : null;
    const m = M.kind === 'area' && pts.length >= 3 ? GE.measureGeom({ type: 'Polygon', coordinates: [[...pts, pts[0]]] }) : null;
    const sh = openSheet('Medir', `<div class="seg"><button data-k="line" class="${M.kind === 'line' ? 'on' : ''}">Distancia</button><button data-k="area" class="${M.kind === 'area' ? 'on' : ''}">Área</button></div>
<p class="muted">Toca el mapa para agregar vértices${mode === 'measure' ? '' : ''}. Distancias geodésicas sobre el elipsoide (Vincenty); áreas exactas (Lambert equivalente).</p>
<div class="sg-res">${m ? `<p>Área <b>${n2(m.area, 1)} m²</b> = <b>${n2(m.area / 1e4, 4)} ha</b> · Perímetro <b>${n2(m.perimeter, 2)} m</b></p>` : `<p>Distancia <b>${n2(d, 2)} m</b>${d > 1000 ? ` (${n2(d / 1000, 3)} km)` : ''}</p>`}
${pts.length ? `<table><tr><td><b>#</b></td><td><b>${esc(crsName(dispCRS).replace(/^EPSG:\d+ · /, ''))}</b></td><td><b>Tramo</b></td></tr>${pts.map((p, i) => `<tr><td>${i + 1}</td><td style="text-align:left;font-size:.75rem">${fmtXY(p[0], p[1])}</td><td>${i ? `${n2(segs[i - 1].dist, 2)} m · ${n2(segs[i - 1].az, 1)}°` : ''}</td></tr>`).join('')}${closing ? `<tr><td>↩</td><td>cierre</td><td>${n2(closing.dist, 2)} m · ${n2(closing.az, 1)}°</td></tr>` : ''}</table>` : ''}</div>
<div class="sg-acts"><button class="btn" data-u ${pts.length ? '' : 'disabled'}>↶ Deshacer</button><button class="btn" data-gps>📡 Vértice GPS</button><button class="btn" data-c ${pts.length ? '' : 'disabled'}>Borrar</button><button class="btn primary" data-s ${pts.length >= (M.kind === 'area' ? 3 : 2) ? '' : 'disabled'}>💾 Guardar en capa</button></div>`);
    on(sh, '[data-k]', 'click', (e, b) => { M.kind = b.dataset.k; renderMeasure(); });
    on(sh, '[data-u]', 'click', () => { pts.pop(); renderMeasure(); });
    on(sh, '[data-c]', 'click', () => { M.pts = []; renderMeasure(); });
    on(sh, '[data-gps]', 'click', async () => { const p = await avgGPS(); if (p) { M.pts.push([p.lon, p.lat]); renderMeasure(); } });
    on(sh, '[data-s]', 'click', async () => {
      const g = M.kind === 'area' ? { type: 'Polygon', coordinates: [[...pts, pts[0]]] } : { type: 'LineString', coordinates: [...pts] };
      const mm = GE.measureGeom(g), props = { nombre: `Medición ${new Date().toLocaleString('es-CO')}`, ...(M.kind === 'area' ? { area_ha: +(mm.area / 1e4).toFixed(4), perim_m: +mm.perimeter.toFixed(2) } : { long_m: +mm.length.toFixed(2) }) };
      let rec = layerRecs(pid).find((l) => l.name === (M.kind === 'area' ? 'Mediciones (áreas)' : 'Mediciones (distancias)'));
      if (!rec) { rec = newRec(pid, M.kind === 'area' ? 'Mediciones (áreas)' : 'Mediciones (distancias)', 'vector', { style: { mode: 'single', color: '#ffd60a', weight: 3, fillOpacity: 0.2 }, labels: { field: M.kind === 'area' ? 'area_ha' : 'long_m' } }); await storeVector(rec, []); }
      const fs = [...(await layerData(rec)).features, { type: 'Feature', geometry: g, properties: props }]; await storeVector(rec, fs); M.pts = []; await refresh(); renderMeasure(); toast('Medición guardada en la capa');
    });
  }

  // ================= IDENTIFICAR =================
  async function identify(e) {
    const ll = [e.latlng.lng, e.latlng.lat], pt = map.latLngToContainerPoint(e.latlng), hits = [];
    for (const L0 of layers.slice().reverse()) {
      if (!L0.visible) continue;
      if (L0.type === 'raster') { const r = (await layerData(L0)).raster; const v = r.bands.map((_, b) => AN.sampleLonLat(r, ll[0], ll[1], b)); if (v.some(Number.isFinite)) hits.push(`<h4>▦ ${esc(L0.name)}</h4><table>${v.map((x, b) => `<tr><td>${esc(r.names?.[b] || 'Banda ' + (b + 1))}</td><td><b>${n2(x, 3)}</b></td></tr>`).join('')}</table>`); continue; }
      const fs = (await layerData(L0)).features;
      fs.forEach((f, i) => {
        const g = f.geometry; let hit = false;
        if (/Polygon/.test(g.type)) hit = GE.pointInGeom(ll, g);
        else { const P = FM.flatPts(g).map((c) => map.latLngToContainerPoint([c[1], c[0]])); hit = /Point/.test(g.type) ? P.some((q) => q.distanceTo(pt) < 14) : P.some((q, k) => k && distSeg(pt, P[k - 1], q) < 10); }
        if (!hit || hits.length > 12) return;
        const m = GE.measureGeom(g);
        hits.push(`<h4>${GEOM_IC[L0.geom] || ''} ${esc(L0.name)} · #${i + 1}</h4><table>${Object.entries(f.properties || {}).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(typeof v === 'number' ? fmt(v, Number.isInteger(v) ? 0 : 3) : v ?? '')}</td></tr>`).join('')}${m.area ? `<tr><td>Área</td><td>${n2(m.area / 1e4, 4)} ha</td></tr><tr><td>Perímetro</td><td>${n2(m.perimeter, 1)} m</td></tr>` : ''}${m.length ? `<tr><td>Longitud</td><td>${n2(m.length, 1)} m</td></tr>` : ''}</table>`);
        const set = sel.get(L0.id) || new Set(); set.add(i); sel.set(L0.id, set);
      });
    }
    drawSel();
    const box = sheet.querySelector('[data-r]') || openSheet('Identificar', '<div data-r class="sg-res"></div>').querySelector('[data-r]');
    box.innerHTML = `<p class="muted">${fmtXY(ll[0], ll[1])} · ${esc(crsName(dispCRS))}</p>${hits.join('') || '<p>Nada en este punto.</p>'}`;
  }
  const distSeg = (p, a, b) => { const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy; const t = L2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2)) : 0; return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy); };

  // ================= GPS =================
  function startGPS(onFix) {
    if (!navigator.geolocation) { toast('Este dispositivo no tiene GPS disponible'); return; }
    if (S.gps?.watch != null) { S.gps.onFix = onFix || S.gps.onFix; return; }
    S.gps = { watch: null, last: null, mk: null, circle: null, onFix };
    S.gps.watch = navigator.geolocation.watchPosition((p) => {
      const g = S.gps; if (!g) return;
      g.last = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, alt: p.coords.altitude, altAcc: p.coords.altitudeAccuracy, t: p.timestamp, rt: Date.now() };
      g.mk?.remove(); g.circle?.remove();
      g.circle = L.circle([g.last.lat, g.last.lon], { radius: g.last.acc, color: '#0a84ff', weight: 1, fillOpacity: 0.1, interactive: false }).addTo(map);
      g.mk = L.circleMarker([g.last.lat, g.last.lon], { radius: 7, color: '#fff', weight: 2, fillColor: '#0a84ff', fillOpacity: 1, interactive: false }).addTo(map);
      if (g.follow) map.setView([g.last.lat, g.last.lon], Math.max(map.getZoom(), 17));
      g.onFix?.(g.last); updCoord();
    }, (err) => toast(err.code === 1 ? 'Permiso de ubicación negado: actívalo en Ajustes › Safari/Lumetra › Ubicación' : 'Sin señal GPS: ' + err.message, 6000), { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
  }
  function stopGPS() { if (S.gps?.watch != null) navigator.geolocation.clearWatch(S.gps.watch); S.gps?.mk?.remove(); S.gps?.circle?.remove(); S.gps = null; }
  /** Promedia N lecturas del GPS (mejora la posición de un vértice o punto). */
  function avgGPS(n = kv.get('sigAvgN') || 8) {
    return new Promise((res) => {
      const got = []; let done = false;
      const fin = () => { if (done) return; done = true; clearTimeout(to); if (!got.length && S.gps?.last && Date.now() - S.gps.last.rt < 30000 && S.gps.last.acc <= 50) got.push(S.gps.last); if (!got.length) { toast('No llegó posición GPS'); return res(null); } const w = got.map((g) => 1 / Math.max(1, g.acc) ** 2), sw = w.reduce((a, b) => a + b, 0); const r = { lat: got.reduce((a, g, i) => a + g.lat * w[i], 0) / sw, lon: got.reduce((a, g, i) => a + g.lon * w[i], 0) / sw, acc: Math.min(...got.map((g) => g.acc)) / Math.sqrt(got.length), alt: got.find((g) => g.alt != null)?.alt ?? null, n: got.length }; toast(`Posición promediada de ${r.n} lecturas (±${fmt(r.acc, 1)} m aprox.)`); res(r); };
      const to = setTimeout(fin, 12000);
      toast(`Promediando ${n} lecturas GPS…`, 2500);
      const prev = S.gps?.onFix; const wasOn = S.gps?.watch != null;
      startGPS((p) => { prev?.(p); if (p.acc > 50) return; got.push(p); if (got.length >= n) { if (S.gps) S.gps.onFix = prev; if (!wasOn && mode !== 'gps') stopGPS(); fin(); } });
    });
  }
  function showGPS() {
    startGPS(() => renderGPS()); S.gps.follow = true; renderGPS();
  }
  function renderGPS() {
    if (mode !== 'gps') return;
    const g = S.gps?.last;
    const sh = sheet.querySelector('[data-gpsbox]') ? sheet : openSheet('GPS', '<div data-gpsbox></div>');
    sh.querySelector('[data-gpsbox]').innerHTML = `<div class="sg-res">${g ? `<table><tr><td>Lat / Lon</td><td>${g.lat.toFixed(7)}, ${g.lon.toFixed(7)}</td></tr><tr><td>${esc(crsName(dispCRS).replace(/^EPSG:\d+ · /, ''))}</td><td>${fmtXY(g.lon, g.lat)}</td></tr><tr><td>Precisión horizontal</td><td><b class="${g.acc <= 5 ? '' : 'orange'}">±${fmt(g.acc, 1)} m</b></td></tr><tr><td>Altitud (GPS)</td><td>${g.alt != null ? fmt(g.alt, 1) + ' m' + (g.altAcc ? ` ±${fmt(g.altAcc, 1)}` : '') : '—'}</td></tr></table>` : '<p>Buscando señal GPS… sal a cielo abierto.</p>'}</div>
<div class="sg-acts"><button class="btn ${S.gps?.follow ? 'on' : ''}" data-f>🎯 Seguir</button><button class="btn primary" data-p>📍 Guardar punto (promedio)</button></div><p class="muted">El celular da 3–10 m. Para levantamientos con precisión centimétrica conecta una antena RTK por la app nativa.</p>`;
    sh.querySelector('[data-f]').onclick = () => { S.gps.follow = !S.gps.follow; renderGPS(); };
    sh.querySelector('[data-p]').onclick = async () => {
      const p = await avgGPS(); if (!p) return;
      let rec = layerRecs(pid).find((l) => l.name === 'Puntos GPS');
      if (!rec) { rec = newRec(pid, 'Puntos GPS', 'vector', { style: { mode: 'single', color: '#0a84ff', radius: 6 }, labels: { field: 'nombre' } }); await storeVector(rec, [], [{ name: 'nombre', type: 'text' }]); }
      const fs = (await layerData(rec)).features, [x, y] = fromWGS(p.lon, p.lat, 9377);
      fs.push({ type: 'Feature', geometry: { type: 'Point', coordinates: p.alt != null ? [p.lon, p.lat, p.alt] : [p.lon, p.lat] }, properties: { nombre: `P${fs.length + 1}`, x_9377: +x.toFixed(3), y_9377: +y.toFixed(3), altitud_m: p.alt != null ? +p.alt.toFixed(2) : null, precision_m: +p.acc.toFixed(2), lecturas: p.n, fecha: nowISO() } });
      await storeVector(rec, fs); await refresh(); toast('Punto guardado en «Puntos GPS»');
    };
  }

  // ================= EDITAR / DIGITALIZAR =================
  function showEdit(preId) {
    const ed = vecLayers().filter((l) => !l.virtual);
    if (!ed.length) return openSheet('Editar', '<p>No hay capas editables. Crea una con ➕ Añadir › Capa nueva, o copia una capa del proyecto.</p><button class="btn primary wide" data-n>🆕 Capa nueva</button>').querySelector('[data-n]').addEventListener('click', newLayerDlg);
    const id = preId || S.edit?.id || ed.at(-1).id, L0 = byId(id);
    S.edit = { id, pts: S.edit?.id === id ? S.edit.pts : [], drawing: S.edit?.id === id ? S.edit.drawing : false, auto: false, vtx: null };
    const g = L0.geom === 'none' ? 'point' : L0.geom;
    const sh = openSheet('Editar', `<label class="fld"><span>Capa</span><select data-l>${lyrOpts(ed, id)}</select></label>
<p class="muted">${g === 'point' ? 'Toca el mapa para poner el punto o usa el GPS.' : `Agrega vértices tocando el mapa o con el GPS; luego «Terminar». Para mover vértices, toca una entidad sin estar dibujando.`}</p>
<div class="sg-acts">${g === 'point' ? '<button class="btn primary" data-a="pt">📍 Punto en el centro</button><button class="btn primary" data-a="gpspt">📡 Punto GPS (promedio)</button>' : `<button class="btn ${S.edit.drawing ? 'on' : 'primary'}" data-a="draw">${S.edit.drawing ? '✏️ Dibujando…' : '✏️ Dibujar'}</button><button class="btn" data-a="gpsv">📡 Vértice GPS</button><button class="btn" data-a="ctr">⊕ Vértice al centro</button><button class="btn ${S.edit.auto ? 'on' : ''}" data-a="auto">🚶 Automático</button><button class="btn" data-a="undo">↶</button><button class="btn primary" data-a="end">✔ Terminar</button>`}<button class="btn ghost" data-a="cancel">Cancelar</button></div>
<div data-info class="muted"></div>`);
    sh.querySelector('[data-l]').addEventListener('change', (e) => { cancelEdit(); showEdit(e.target.value); });
    on(sh, '[data-a]', 'click', async (e, b) => {
      const a = b.dataset.a;
      if (a === 'pt') { const c = map.getCenter(); await finishFeature({ type: 'Point', coordinates: [c.lng, c.lat] }); }
      else if (a === 'gpspt') { const p = await avgGPS(); if (p) await finishFeature({ type: 'Point', coordinates: p.alt != null ? [p.lon, p.lat, p.alt] : [p.lon, p.lat] }, { precision_m: +p.acc.toFixed(2) }); }
      else if (a === 'draw') { S.edit.drawing = !S.edit.drawing; showEdit(id); }
      else if (a === 'gpsv') { const p = await avgGPS(); if (p) { S.edit.pts.push([p.lon, p.lat]); S.edit.drawing = true; drawEdit(); } }
      else if (a === 'ctr') { const c = map.getCenter(); S.edit.pts.push([c.lng, c.lat]); S.edit.drawing = true; drawEdit(); }
      else if (a === 'auto') {
        S.edit.auto = !S.edit.auto; b.classList.toggle('on', S.edit.auto);
        if (S.edit.auto) { const minD = kv.get('sigAutoM') || 3; S.edit.drawing = true; startGPS((p) => { if (!S.edit?.auto || p.acc > 15) return; const last = S.edit.pts.at(-1); if (!last || geodesic(last[0], last[1], p.lon, p.lat).dist >= minD) { S.edit.pts.push([p.lon, p.lat]); drawEdit(); } }); S.gps.follow = true; toast(`Grabando un vértice cada ${minD} m mientras caminas`); }
        else if (mode !== 'gps') stopGPS();
      }
      else if (a === 'undo') { S.edit.pts.pop(); drawEdit(); }
      else if (a === 'end') {
        const pts = S.edit.pts, need = g === 'polygon' ? 3 : 2; if (pts.length < need) return toast(`Faltan vértices (mínimo ${need})`);
        S.edit.auto = false; if (mode !== 'gps') stopGPS();
        await finishFeature(g === 'polygon' ? { type: 'Polygon', coordinates: [[...pts, pts[0]]] } : { type: 'LineString', coordinates: [...pts] });
      }
      else if (a === 'cancel') { cancelEdit(); showEdit(id); }
    });
    drawEdit();
  }
  function drawEdit() {
    tmp.clearLayers(); const E = S.edit; if (!E) return;
    const L0 = byId(E.id), ll = E.pts.map((p) => [p[1], p[0]]);
    if (ll.length > 1) (L0?.geom === 'polygon' && ll.length > 2 ? L.polygon(ll, { color: '#ffd60a', weight: 3, fillOpacity: 0.15, interactive: false }) : L.polyline(ll, { color: '#ffd60a', weight: 3, interactive: false })).addTo(tmp);
    ll.forEach((p) => L.circleMarker(p, { radius: 5, color: '#000', weight: 1, fillColor: '#ffd60a', fillOpacity: 1, interactive: false }).addTo(tmp));
    const info = sheet.querySelector('[data-info]');
    if (info && E.pts.length) { const m = GE.measureGeom(L0?.geom === 'polygon' && E.pts.length > 2 ? { type: 'Polygon', coordinates: [[...E.pts, E.pts[0]]] } : { type: 'LineString', coordinates: E.pts }); info.textContent = `${E.pts.length} vértices · ${m.area ? `${fmt(m.area / 1e4, 4)} ha · perímetro ${fmt(m.perimeter, 1)} m` : `${fmt(m.length, 1)} m`}`; }
  }
  function cancelEdit(silent) { if (S.edit) { S.edit.pts = []; S.edit.drawing = false; S.edit.auto = false; S.edit.vtx?.remove(); } tmp.clearLayers(); if (!silent && mode !== 'gps') stopGPS(); }
  async function finishFeature(geom, extra = {}) {
    const rec = get(S.edit.id), fs = (await layerData(rec)).features, flds = rec.fields.length ? rec.fields : [{ name: 'nombre', type: 'text' }];
    const m = GE.measureGeom(geom), auto = { ...extra, ...(m.area ? { area_ha: +(m.area / 1e4).toFixed(4) } : {}), ...(m.length ? { long_m: +m.length.toFixed(2) } : {}) };
    modal(`<h2>Atributos</h2>${flds.filter((f) => !(f.name in auto)).map((f) => `<label class="fld"><span>${esc(f.name)}</span><input data-f="${esc(f.name)}" ${f.type !== 'text' ? 'inputmode="decimal"' : ''}></label>`).join('')}<p class="muted">${Object.entries(auto).map(([k, v]) => `${k}: ${v}`).join(' · ')}</p><button class="btn primary wide" data-ok>Guardar</button>`, {
      onOpen(s, close) {
        on(s, '[data-ok]', 'click', async () => {
          const props = { ...auto }; s.querySelectorAll('[data-f]').forEach((i) => { const fl = flds.find((f) => f.name === i.dataset.f), v = i.value.trim(); props[fl.name] = fl.type === 'text' ? v : v === '' ? null : +v.replace(',', '.'); });
          fs.push({ type: 'Feature', geometry: geom, properties: props });
          const fl2 = [...flds]; Object.keys(auto).forEach((k) => { if (!fl2.some((f) => f.name === k)) fl2.push({ name: k, type: 'real' }); });
          const rec2 = await storeVector(rec, fs, fl2); if (rec2.geom === 'none') rec2.geom = FM.layerGeomType(fs);
          close(); S.edit.pts = []; S.edit.drawing = false; tmp.clearLayers(); await refresh(); toast('Entidad guardada'); showEdit(rec.id);
        });
      },
    });
  }
  async function pickForEdit(e) {
    const E = S.edit, rec = get(E.id), fs = (await layerData(rec)).features, ll = [e.latlng.lng, e.latlng.lat], pt = map.latLngToContainerPoint(e.latlng);
    const i = fs.findIndex((f) => (/Polygon/.test(f.geometry.type) ? GE.pointInGeom(ll, f.geometry) : FM.flatPts(f.geometry).some((c) => map.latLngToContainerPoint([c[1], c[0]]).distanceTo(pt) < 16)));
    if (i < 0) return;
    E.vtx?.remove(); const grp = L.layerGroup().addTo(map); E.vtx = grp;
    const f = structuredClone(fs[i]);
    const coordsRefs = []; const walk = (c) => (typeof c[0] === 'number' ? coordsRefs.push(c) : c.forEach(walk)); walk(f.geometry.coordinates);
    const isPoly = /Polygon/.test(f.geometry.type);
    const preview = L.geoJSON(f, { style: { color: '#ffd60a', weight: 3, fillOpacity: 0.1 }, interactive: false }).addTo(grp);
    coordsRefs.forEach((c, k) => {
      if (isPoly && k > 0 && coordsRefs.some((d, j) => j < k && d === c)) return;
      const mk = L.marker([c[1], c[0]], { draggable: true, icon: L.divIcon({ className: 'sg-vtx', iconSize: [14, 14] }) }).addTo(grp);
      mk.on('drag', (ev) => { const p = ev.target.getLatLng(); const old = [c[0], c[1]]; coordsRefs.forEach((d) => { if (d[0] === old[0] && d[1] === old[1]) { d[0] = p.lng; d[1] = p.lat; } }); c[0] = p.lng; c[1] = p.lat; preview.clearLayers(); preview.addData(f); });
    });
    const sh = openSheet('Editar entidad #' + (i + 1), `<p class="muted">Arrastra los vértices amarillos.</p><div class="sg-acts"><button class="btn primary" data-a="save">💾 Guardar geometría</button><button class="btn" data-a="attr">📝 Atributos</button><button class="btn danger ghost" data-a="del">🗑️ Eliminar entidad</button><button class="btn ghost" data-a="x">Cerrar</button></div>`);
    on(sh, '[data-a]', 'click', async (ev, b) => {
      const a = b.dataset.a;
      if (a === 'save') { fs[i] = f; const m = GE.measureGeom(f.geometry); if ('area_ha' in f.properties && m.area) f.properties.area_ha = +(m.area / 1e4).toFixed(4); if ('long_m' in f.properties && m.length) f.properties.long_m = +m.length.toFixed(2); await storeVector(rec, fs, rec.fields); E.vtx.remove(); await refresh(); toast('Geometría guardada'); showEdit(rec.id); }
      else if (a === 'del') { if (!(await confirmBox('¿Eliminar esta entidad?'))) return; fs.splice(i, 1); await storeVector(rec, fs, rec.fields); E.vtx.remove(); await refresh(); showEdit(rec.id); }
      else if (a === 'attr') { E.vtx.remove(); setMode(null); showTable(rec.id, Math.floor(i / 50)); }
      else { E.vtx.remove(); showEdit(rec.id); }
    });
  }

  // ================= IMPRIMIR =================
  function showPrint() {
    const P = get(pid), last = kv.get('sigPrint') || {};
    const sh = openSheet('Composición de mapa', `<div class="sg-form"><label class="fld"><span>Título</span><input data-t value="${esc(last.title || P?.name || 'Mapa')}"></label><label class="fld"><span>Subtítulo</span><input data-st value="${esc(last.subtitle || '')}" placeholder="Municipio, vereda, predio…"></label>
<div class="two"><label class="fld"><span>Papel</span><select data-p>${opts(Object.keys(PAPERS).map((k) => [k, k]), last.paper || 'Carta')}</select></label><label class="fld"><span>Orientación</span><select data-o>${opts([['1', 'Horizontal'], ['0', 'Vertical']], last.landscape ?? '1')}</select></label></div>
<div class="two"><label class="fld"><span>Escala</span><select data-s>${opts([['0', 'Ajustar a la vista'], ...SCALES.map((s) => [s, '1:' + s.toLocaleString('es-CO')])], last.scale || '0')}</select></label><label class="fld"><span>Mapa base</span><select data-b>${opts([['satelite', 'Satélite'], ['calles', 'Calles (OSM)'], ['topo', 'Topográfico'], ['', 'Ninguno']], last.basemap ?? 'satelite')}</select></label></div>
<div class="two"><label class="fld"><span>Cuadrícula</span><select data-g>${opts(crsOptions().filter(([c]) => !isGeographic(c) && c !== 3857), last.grid || 9377)}</select></label><label class="fld"><span>Resolución</span><select data-d>${opts([['150', '150 dpi'], ['200', '200 dpi'], ['300', '300 dpi (lento)']], last.dpi || '150')}</select></label></div>
<label class="fld"><span>Elaboró</span><input data-a value="${esc(last.author || '')}" placeholder="Nombre, matrícula"></label><label class="fld"><span>Nota / fuente</span><input data-n value="${esc(last.notes || '')}"></label>
<div class="sg-acts"><button class="btn" data-go="prev">👁️ Vista previa</button><button class="btn primary" data-go="pdf">📄 PDF</button><button class="btn" data-go="png">🖼️ PNG</button></div><div data-pv></div></div>`, { tall: true });
    on(sh, '[data-go]', 'click', async (e, b) => {
      const o = { title: val(sh, 't'), subtitle: val(sh, 'st'), paper: val(sh, 'p'), landscape: val(sh, 'o') === '1', scale: +val(sh, 's'), basemap: val(sh, 'b'), gridCRS: +val(sh, 'g'), dpi: +val(sh, 'd'), author: val(sh, 'a'), notes: val(sh, 'n') };
      kv.set('sigPrint', { ...o, landscape: o.landscape ? '1' : '0' });
      b.disabled = true; const t0 = b.textContent; b.textContent = 'Componiendo…'; await yieldUI();
      try {
        const lys = [], legend = [];
        for (const L0 of layers) {
          if (!L0.visible) continue;
          const d = await layerData(L0);
          if (L0.type === 'raster') { const disp = d.display || rasterCanvas(d.raster, L0.style); lys.push({ type: 'raster', canvas: disp.canvas, bounds: disp.bounds, opacity: L0.opacity ?? 0.85 }); }
          else { d.features.forEach((f) => { if (L0.labels?.field && !f._lc) f._lc = f.geometry.type === 'Point' ? f.geometry.coordinates : GE.centroid(f.geometry); }); lys.push({ type: 'vector', features: d.features, styleOf: styleFn(L0), label: L0.labels?.field ? (f) => { const v = f.properties?.[L0.labels.field]; return typeof v === 'number' ? fmt(v, Number.isInteger(v) ? 0 : 2) : v; } : null, opacity: L0.opacity ?? 1 }); }
          legend.unshift({ ...legendOf(L0), geom: L0.geom });
        }
        const bnd = map.getBounds(), c = map.getCenter();
        const sheetR = await composeSheet({ ...o, center: o.scale ? [c.lng, c.lat] : null, fitBounds: [[bnd.getSouth(), bnd.getWest()], [bnd.getNorth(), bnd.getEast()]], layers: lys, legend });
        const name = safeName(o.title);
        if (b.dataset.go === 'prev') { sh.querySelector('[data-pv]').innerHTML = `<p class="muted">Escala 1:${fmt0(sheetR.scaleN)}${sheetR.baseOK || !o.basemap ? '' : ' · sin mapa base (sin señal o bloqueado)'}</p><img class="sg-prev" src="${sheetR.canvas.toDataURL('image/jpeg', 0.7)}" alt="Vista previa">`; }
        else if (b.dataset.go === 'pdf') download(name + '.pdf', await sheetToPDF(sheetR, { title: o.title, author: o.author }));
        else download(name + '.png', await new Promise((r) => sheetR.canvas.toBlob(r, 'image/png')));
      } catch (err) { console.error(err); toast('No se pudo componer: ' + err.message, 6000); }
      finally { b.disabled = false; b.textContent = t0; }
    });
  }

  // ---- arranque ----
  off.push(onChange(() => { if (!rendering) { rendering = true; setTimeout(() => { rendering = false; refresh(); }, 400); } }));
  let rendering = false;
  updCoord();
  refresh(true);
  window.__sig = { map, refresh, layers: () => layers, S };
  return () => { off.forEach((f) => f()); stopGPS(); delete window.__sig; };
}
