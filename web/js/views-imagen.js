// Lumetra · análisis de imagen aérea y de campo (reels: DeepForest, detectree, SAM, Treepedia, georreferenciación,
// conteo de palmas con marco de siembra y censo palma a palma con flecha). Todo corre en el teléfono, sin señal.
import { esc, fmt, fmt0, dateStr, toast, list, get, save, defaults, kv, download, pickFiles, putFile, getFile, callNative, inApp } from './core.js';
import { kpi, empty, on, card } from './ui.js';
import { makeMap, locateControl } from './maps.js';
import { uploadFile, loadFile } from './cloud.js';
import * as IM from './imagen.js';

const D2R = Math.PI / 180;
const lotPts = (l) => JSON.parse(l?.boundaryJSON || '[]');
const ST = ['palma', 'confirmar', 'hueco', 'extra'], ST_N = ['Planta', 'Por confirmar', 'Hueco', 'Fuera del marco'], ST_C = ['#30d158', '#ffd60a', '#ff453a', '#0a84ff'];
// Marco de siembra por cultivo (m) y, para copas sueltas, medio radio típico de copa (m) (NEON: 1,2 m da F1 0,73)
export const CROPS = [
  ['Palma de aceite', 9, 'tresbolillo', 4], ['Cacao', 3, 'cuadro', 1.5], ['Café', 1.5, 'cuadro', 0.6], ['Cítricos', 7, 'cuadro', 2.5],
  ['Aguacate', 7, 'tresbolillo', 3], ['Mango', 8, 'cuadro', 3.5], ['Plátano', 3, 'cuadro', 1.5], ['Coco', 8, 'tresbolillo', 3.5],
  ['Forestal / árboles dispersos (sin marco)', 0, 'libre', 1.2],
];

// ---------------------------------------------------------------- imágenes
const canvasOf = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
function imgToCanvas(img) { const cv = canvasOf(img.w, img.h); cv.getContext('2d').putImageData(new ImageData(img.data, img.w, img.h), 0, 0); return cv; }
const toBlob = (cv, type = 'image/jpeg', q = 0.85) => new Promise((r) => cv.toBlob(r, type, q));
/** Foto o imagen (JPG/PNG/HEIC que el navegador lea) → {w,h,data}, reducida a maxPx de lado. */
export async function decodeImage(blob, maxPx = 3000) {
  const bm = await createImageBitmap(blob, { imageOrientation: 'from-image' }).catch(async () => { const u = URL.createObjectURL(blob), im = new Image(); im.src = u; await im.decode(); return im; });
  const k = Math.min(1, maxPx / Math.max(bm.width, bm.height)), w = Math.max(1, Math.round(bm.width * k)), h = Math.max(1, Math.round(bm.height * k));
  const cv = canvasOf(w, h), ctx = cv.getContext('2d'); ctx.drawImage(bm, 0, 0, w, h);
  return { w, h, data: ctx.getImageData(0, 0, w, h).data, k };
}
/** GeoTIFF RGB (ortomosaico del vuelo, en grados o UTM/MAGNA) → imagen + límites [[s,w],[n,e]]. */
async function decodeGeoTIFF(file, maxPx = 3000) {
  const { tiffInfo, importGeoTIFF } = await import('./sig/geotiff.js'), { toWGS, isGeographic } = await import('./sig/proj.js');
  const buf = await file.arrayBuffer(), inf = tiffInfo(buf), step = Math.max(1, Math.ceil(Math.max(inf.w, inf.h) / maxPx));
  const r = await importGeoTIFF(buf, { step, maxBands: 3 });
  if (r.bands.length < 3) throw new Error('El GeoTIFF tiene una sola banda: para contar plantas hace falta el ortomosaico RGB.');
  const { w, h } = r, data = new Uint8ClampedArray(w * h * 4);
  const s = (b) => { let mx = 0; for (let i = 0; i < b.length; i += 97) if (b[i] > mx) mx = b[i]; return mx > 255 ? 255 / mx : 1; }, f = r.bands.map(s);
  for (let i = 0; i < w * h; i++) { const ok = Number.isFinite(r.bands[0][i]); for (let c = 0; c < 3; c++) data[i * 4 + c] = ok ? r.bands[c][i] * f[c] : 0; data[i * 4 + 3] = ok ? 255 : 0; }
  const crs = r.crs || 4326, geo = isGeographic(crs), C = [[r.ox, r.oy], [r.ox + w * r.px, r.oy - h * r.py]].map(([x, y]) => (geo ? [x, y] : toWGS(x, y, crs)));
  return { img: { w, h, data }, bounds: [[C[1][1], C[0][0]], [C[0][1], C[1][0]]] };
}
/** Imagen satelital Esri World Imagery del lote (zoom 19 ≈ 0,3 m en el trópico). Necesita señal una vez. */
export async function esriImage(ring, { z = 19, maxPx = 4096, pad = 12 } = {}) {
  const lat = ring.map((p) => p[0]), lon = ring.map((p) => p[1]), lat0 = (Math.min(...lat) + Math.max(...lat)) / 2;
  const dLat = pad / 110574, dLon = pad / (111320 * Math.cos(lat0 * D2R));
  const s = Math.min(...lat) - dLat, n = Math.max(...lat) + dLat, w = Math.min(...lon) - dLon, e = Math.max(...lon) + dLon;
  const tx = (lo, zz) => ((lo + 180) / 360) * 2 ** zz, ty = (la, zz) => ((1 - Math.log(Math.tan(la * D2R) + 1 / Math.cos(la * D2R)) / Math.PI) / 2) * 2 ** zz;
  while (z > 14 && Math.max(tx(e, z) - tx(w, z), ty(s, z) - ty(n, z)) * 256 > maxPx) z--;
  const x0 = Math.floor(tx(w, z)), x1 = Math.floor(tx(e, z)), y0 = Math.floor(ty(n, z)), y1 = Math.floor(ty(s, z));
  const cv = canvasOf((x1 - x0 + 1) * 256, (y1 - y0 + 1) * 256), ctx = cv.getContext('2d'); let ok = 0, missing = 0;
  const jobs = []; for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) jobs.push([x, y]);
  // blankTile=false: donde Esri no tiene imagen a ese zoom responde 404 en vez de la tesela gris «Map data not yet available»
  for (let i = 0; i < jobs.length; i += 8) await Promise.all(jobs.slice(i, i + 8).map(async ([x, y]) => {
    try { const r = await fetch(`https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}?blankTile=false`, { mode: 'cors' }); if (r.status === 404) { missing++; return; } if (!r.ok) return; ctx.drawImage(await createImageBitmap(await r.blob()), (x - x0) * 256, (y - y0) * 256); ok++; } catch {}
  }));
  // respaldo por si el servicio ignora blankTile: la tesela de relleno es gris claro casi uniforme (98 % de sus píxeles)
  for (const [x, y] of jobs) { const d = ctx.getImageData((x - x0) * 256, (y - y0) * 256, 256, 256).data; let g = 0, n = 0; for (let i = 0; i < d.length; i += 32) { n++; const R = d[i], G = d[i + 1], Bl = d[i + 2]; if (d[i + 3] && Math.abs(R - G) < 4 && Math.abs(G - Bl) < 4 && R > 185 && R < 225) g++; } if (g > n * 0.85) { missing++; ok--; } }
  if (missing > jobs.length * 0.4 && z > 15) return esriImage(ring, { z: z - 1, maxPx, pad });
  if (ok <= 0) throw new Error('No se pudo bajar la imagen satelital (sin señal o servicio caído).');
  const lon2 = (X) => (X / 2 ** z) * 360 - 180, lat2 = (Y) => Math.atan(Math.sinh(Math.PI * (1 - (2 * Y) / 2 ** z))) / D2R;
  const W = cv.width, H = cv.height;
  return { img: { w: W, h: H, data: ctx.getImageData(0, 0, W, H).data }, bounds: [[lat2(y1 + 1), lon2(x0)], [lat2(y0), lon2(x1 + 1)]], z, tiles: ok, of: jobs.length };
}
/** Funciones de píxel ↔ lat/lon para una imagen con límites (equirectangular local: lotes de pocos km). */
function geoOf(img, bounds) {
  const [[s, w], [n, e]] = bounds, la0 = (s + n) / 2;
  const mW = (e - w) * 111320 * Math.cos(la0 * D2R), mH = (n - s) * 110574;
  return { ll: (x, y) => [n - (y / img.h) * (n - s), w + (x / img.w) * (e - w)], px: (la, lo) => [((lo - w) / (e - w)) * img.w, ((n - la) / (n - s)) * img.h], pxPerM: (img.w / mW + img.h / mH) / 2, mW, mH };
}
function pointInRing(x, y, R) { let c = false; for (let i = 0, j = R.length - 1; i < R.length; j = i++) { const [xi, yi] = R[i], [xj, yj] = R[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; }

// ---------------------------------------------------------------- conteo
/** Ejecuta el conteo y devuelve el registro listo para guardar (sin guardarlo). */
export function runCount(img, bounds, { crop = 0, spacingM, pattern, crownM, ring = null } = {}) {
  const G = geoOf(img, bounds), C = CROPS[crop] || CROPS[0];
  const R = ring?.length >= 3 ? ring.map(([la, lo]) => G.px(la, lo)) : null;
  const inside = R ? (x, y) => pointInRing(x, y, R) : (x, y) => { const k = ((y | 0) * img.w + (x | 0)) * 4 + 3; return img.data[k] > 0; };
  const pat = pattern || C[2], res = IM.countPlants(img, { pxPerM: G.pxPerM, spacingM: pat === 'libre' ? 0 : spacingM ?? C[1], pattern: pat, crownM: pat === 'libre' ? crownM ?? C[3] : 0, inside });
  const rows = res.nodes.map((n) => { const [la, lo] = G.ll(n.px ?? n.x, n.py ?? n.y); return [n.line, n.num, +la.toFixed(7), +lo.toFixed(7), ST.indexOf(n.st), 0, 0, '']; });
  for (const p of res.extra || []) { const [la, lo] = G.ll(p.x, p.y); rows.push([0, 0, +la.toFixed(7), +lo.toFixed(7), 3, 0, 0, '']); }
  let areaHa = 0; if (R) areaHa = IM.polyArea(R) / G.pxPerM ** 2 / 1e4; else { let n = 0; for (let k = 3; k < img.data.length; k += 4) if (img.data[k]) n++; areaHa = n / G.pxPerM ** 2 / 1e4; }
  const counts = { palma: res.counts.palma, confirmar: res.counts.confirmar, hueco: res.counts.hueco, extra: (res.extra || []).length };
  return { res, rows, counts, areaHa, pxPerM: G.pxPerM, spacingPx: res.fit?.s, spacingM: res.fit ? res.fit.s / G.pxPerM : null, fitPct: res.fit?.fitPct ?? null, thetaDeg: res.fit?.thetaDeg ?? null, lines: res.lines || 0 };
}
/** Dibuja los nodos sobre la imagen (para guardar y ver sin mapa). */
function drawCount(img, rows, bounds, rPx) {
  const cv = imgToCanvas(img), ctx = cv.getContext('2d'), G = geoOf(img, bounds), r = Math.max(3, rPx || 6);
  ctx.lineWidth = Math.max(2, r / 4);
  for (const q of rows) { const [x, y] = G.px(q[2], q[3]); ctx.strokeStyle = ST_C[q[4]]; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.stroke(); }
  return cv;
}
const countsHTML = (c, areaHa) => `<div class="kpis">${kpi('Plantas', fmt0(c.palma), `<span style="color:${ST_C[0]}">●</span> en su sitio`)}${kpi('Por confirmar', fmt0(c.confirmar), `<span style="color:${ST_C[1]}">●</span> débil o joven`)}${kpi('Huecos', fmt0(c.hueco), `<span style="color:${ST_C[2]}">●</span> resembrar`)}${c.extra ? kpi('Fuera del marco', fmt0(c.extra), `<span style="color:${ST_C[3]}">●</span> plantas de más`) : ''}${areaHa ? kpi('Densidad', fmt0((c.palma + c.confirmar) / areaHa) + '/ha', `${fmt(areaHa, 2)} ha`) : ''}</div>`;

export async function conteoList({ pid }) {
  const R = list('plantmap', pid).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  return { title: '🌴 Conteo de plantas', back: `#/p/${pid}`, html: `<p class="muted">Cuenta palmas, frutales o árboles en la foto del dron o la imagen satelital: arma el marco de siembra y marca cada sitio como <b>planta</b>, <b>por confirmar</b> o <b>hueco</b>. Después, el <b>censo palma a palma</b> te lleva con flecha y metros a cada una, sin señal.</p>
<div class="btns"><a class="btn primary" href="#/p/${pid}/conteo/nuevo">＋ Nuevo conteo</a><a class="btn" href="#/p/${pid}/imagen">🔬 Análisis de imagen</a></div>
${R.length ? `<div class="cards">${R.map((r) => { const c = JSON.parse(r.countsJSON || '{}'); return card(`#/p/${pid}/conteo/${r.id}`, '🌴', `${esc(r.name || 'Conteo')} · ${fmt0(c.palma || 0)} plantas`, `${dateStr(r.date)} · ${fmt0(c.confirmar || 0)} por confirmar · ${fmt0(c.hueco || 0)} huecos${r.checked ? ` · censo ${fmt0(r.checked)}` : ''}`); }).join('')}</div>` : empty('Aún no hay conteos.')}` };
}

export async function conteoNew({ pid }) {
  const q = new URLSearchParams(location.hash.split('?')[1] || ''), fid = q.get('vuelo'), lid0 = q.get('lote');
  const lots = list('lot', pid).filter((l) => lotPts(l).length >= 3), flights = list('flight', pid).filter((f) => f.odmFile || f.mosaicFile);
  const f0 = fid ? get(fid) : null;
  return {
    title: '🌴 Nuevo conteo', back: `#/p/${pid}/conteo`,
    html: `<div class="frm">
<label class="fld"><span>Imagen</span><select data-src>${flights.map((f) => `<option value="f:${f.id}" ${f.id === fid ? 'selected' : ''}>🛸 Vuelo ${esc(f.name || dateStr(f.date))}${f.odmFile ? ' · ortomosaico' : ' · mosaico rápido'}</option>`).join('')}${lots.map((l) => `<option value="s:${l.id}" ${!fid && l.id === lid0 ? 'selected' : ''}>🛰️ Imagen satelital de ${esc(l.name || 'lote')} (Esri, ~0,3 m)</option>`).join('')}<option value="tif">📁 Ortomosaico GeoTIFF (ODM, Metashape, Pix4D)</option></select></label>
<label class="fld"><span>Lote (recorta el conteo a su borde)</span><select data-lot><option value="">— toda la imagen —</option>${lots.map((l) => `<option value="${l.id}" ${l.id === (lid0 || f0?.lotID) ? 'selected' : ''}>${esc(l.name || 'Lote')}</option>`).join('')}</select></label>
<label class="fld"><span>Cultivo</span><select data-crop>${CROPS.map((c, i) => `<option value="${i}">${c[0]}${c[1] ? ` · ${c[1]} m ${c[2]}` : ''}</option>`).join('')}</select></label>
<div class="two"><label class="fld"><span>Distancia de siembra (m, 0 = estimar)</span><input data-sp inputmode="decimal" value="9"></label><label class="fld"><span>Marco</span><select data-pat><option value="tresbolillo">Tresbolillo (triángulo)</option><option value="cuadro">Cuadro</option><option value="libre">Sin marco (copas sueltas)</option></select></label></div>
<label class="fld"><span>Nombre</span><input data-name value="Conteo ${new Date().toLocaleDateString('es-CO')}"></label></div>
<div class="btns"><button class="btn primary" data-run>Contar</button></div><div data-out></div><div data-img></div>`,
    mount(root) {
      const $ = (s) => root.querySelector(s), out = $('[data-out]'); let last = null;
      const setCrop = () => { const c = CROPS[+$('[data-crop]').value]; $('[data-sp]').value = c[1]; $('[data-pat]').value = c[2]; };
      on(root, '[data-crop]', 'change', setCrop);
      async function source() {
        const v = $('[data-src]').value;
        if (v.startsWith('f:')) {
          const f = get(v.slice(2)), file = f.odmFile || f.mosaicFile, b = JSON.parse(f.odmFile ? f.odmBounds : f.mosaicBounds);
          const blob = await getFile(file) || await loadFile(file); if (!blob) throw new Error('No encontré la imagen del vuelo en el teléfono (ábrelo una vez con señal).');
          return { ...(await decodeImage(blob, 3600)), bounds: b, src: `vuelo ${f.name || ''}`, flightID: f.id };
        }
        if (v.startsWith('s:')) { out.innerHTML = '<p class="muted">⏳ Bajando la imagen satelital del lote…</p>'; const l = get(v.slice(2)), e = await esriImage(lotPts(l)); const mpx = 156543.034 * Math.cos((e.bounds[0][0] + e.bounds[1][0]) / 2 * D2R) / 2 ** e.z; return { ...e.img, bounds: e.bounds, src: `Esri World Imagery z${e.z} (${mpx.toFixed(1).replace('.', ',')} m/píxel${e.z < 19 ? ': aquí no hay más detalle, sirve para copas grandes; para plantas pequeñas usa fotos de dron' : ''})` }; }
        const [file] = await pickFiles('.tif,.tiff,image/tiff'); if (!file) throw new Error('No elegiste archivo.');
        const g = await decodeGeoTIFF(file); return { ...g.img, bounds: g.bounds, src: file.name };
      }
      on(root, '[data-run]', 'click', async (e, b) => {
        b.disabled = true; out.innerHTML = '<p class="muted">⏳ Cargando imagen…</p>';
        try {
          const S = await source(), img = { w: S.w, h: S.h, data: S.data }, lid = $('[data-lot]').value, ring = lid ? lotPts(get(lid)) : null;
          out.innerHTML = `<p class="muted">⏳ Buscando plantas en ${fmt0(img.w)}×${fmt0(img.h)} px…</p>`; await new Promise((r) => setTimeout(r, 30));
          const sp = +String($('[data-sp]').value).replace(',', '.') || 0, crop = +$('[data-crop]').value;
          const R = runCount(img, S.bounds, { crop, spacingM: sp, pattern: $('[data-pat]').value, ring });
          last = { S, img, R, lid, crop };
          const cv = drawCount(img, R.rows, S.bounds, R.spacingPx ? R.spacingPx * 0.3 : R.res.crownPx);
          out.innerHTML = `${countsHTML(R.counts, R.areaHa)}<p class="muted small">${R.fitPct != null ? `Marco encontrado: ${fmt(R.spacingM, 2)} m entre plantas, ${fmt0(R.lines)} líneas, rumbo ${fmt(R.thetaDeg, 0)}°, calce ${fmt0(R.fitPct)} %. ` : ''}Imagen: ${esc(S.src)} · ${fmt(100 / R.pxPerM, 1)} cm/px. Revisa en campo los amarillos: pueden ser plantas jóvenes, malezas o resiembras.</p><div class="btns"><button class="btn primary" data-save>💾 Guardar y ver en el mapa</button></div>`;
          $('[data-img]').innerHTML = ''; cv.style.cssText = 'width:100%;height:auto;border-radius:8px'; $('[data-img]').appendChild(cv); last.cv = cv;
        } catch (err) { out.innerHTML = `<p class="red">⚠️ ${esc(err.message)}</p>`; } finally { b.disabled = false; }
      });
      on(root, '[data-save]', 'click', async (e, b) => {
        if (!last) return; b.disabled = true;
        const { S, R, lid, crop } = last, r = Object.assign(defaults('plantmap', pid), { name: $('[data-name]').value || 'Conteo', lotID: lid || '', flightID: S.flightID || '', source: S.src, crop: CROPS[crop][0], pattern: $('[data-pat]').value, spacingM: R.spacingM ? +R.spacingM.toFixed(2) : null, fitPct: R.fitPct, areaHa: +R.areaHa.toFixed(3), countsJSON: JSON.stringify(R.counts), plantsJSON: JSON.stringify(R.rows), boundsJSON: JSON.stringify(S.bounds), checked: 0 });
        const name = `conteo/${r.id}.jpg`, blob = await toBlob(imgToCanvas(last.img), 'image/jpeg', 0.8); await putFile(name, blob); uploadFile(name, blob).catch(() => {}); r.imgFile = name;
        await save(r); toast(`Conteo guardado: ${fmt0(R.counts.palma)} plantas`); location.hash = `#/p/${pid}/conteo/${r.id}`;
      });
      if (fid || lid0) setTimeout(() => $('[data-run]').click(), 200);
    },
  };
}

// ---------------------------------------------------------------- ver conteo + censo con flecha
const csvRows = (rows) => 'linea,planta,lat,lon,estado,grado,revisada,nota\n' + rows.map((q) => [q[0], q[1], q[2], q[3], ST_N[q[4]], q[5] || '', q[6] ? new Date(q[6]).toISOString() : '', `"${String(q[7] || '').replace(/"/g, "'")}"`].join(',')).join('\n');
const geojson = (rows) => JSON.stringify({ type: 'FeatureCollection', features: rows.map((q) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [q[3], q[2]] }, properties: { linea: q[0], planta: q[1], estado: ST_N[q[4]], grado: q[5] || null, revisada: q[6] ? new Date(q[6]).toISOString() : null, nota: q[7] || '' } })) });
const kml = (rows, name) => `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${esc(name)}</name>${rows.map((q) => `<Placemark><name>L${q[0]}-P${q[1]}</name><description>${ST_N[q[4]]}</description><Point><coordinates>${q[3]},${q[2]},0</coordinates></Point></Placemark>`).join('')}</Document></kml>`;
const label = (q) => (q[0] ? `Línea ${q[0]} · planta ${q[1]}` : 'Planta fuera del marco');

export async function conteoView({ pid, rid }) {
  const r = get(rid); if (!r) return { title: 'Conteo', html: empty('No encontré el conteo.') };
  const rows = JSON.parse(r.plantsJSON || '[]'), c = JSON.parse(r.countsJSON || '{}');
  return {
    title: `🌴 ${r.name || 'Conteo'}`, back: `#/p/${pid}/conteo`,
    html: `${countsHTML(c, r.areaHa)}
<div class="tabs"><button class="on" data-t="map">Mapa</button><button data-t="censo">🧭 Censo palma a palma</button><button data-t="exp">Exportar</button></div>
<section data-p="map"><div class="map" data-map style="height:420px"></div><p class="muted small">${ST.map((s, i) => `<span style="color:${ST_C[i]}">●</span> ${ST_N[i]}`).join(' · ')} · ${esc(r.crop || '')}${r.spacingM ? ` · marco ${fmt(r.spacingM, 2)} m` : ''} · ${esc(r.source || '')}. Toca un punto para revisarlo.</p></section>
<section data-p="censo" hidden><p class="muted">Camina el lote: la app te dice qué planta tienes al lado, te lleva con flecha a la siguiente y vibra al llegar. Funciona sin señal (solo GPS).</p>
<div class="btns"><button class="btn primary" data-start>▶️ Empezar censo</button><button class="btn" data-next>Siguiente sin revisar</button><button class="btn" data-onlyh>Siguiente hueco / por confirmar</button></div>
<div class="frm two"><label class="fld"><span>Ir a línea</span><input data-gl inputmode="numeric"></label><label class="fld"><span>planta</span><input data-gp inputmode="numeric"></label></div><div class="btns"><button class="btn" data-goto>Ir</button></div>
<div class="nav-arrow" data-nav><div class="arrow" data-arrow>➤</div><div data-navtx class="muted">Sin GPS todavía.</div></div>
<div data-here></div>
<div class="btns" data-acts hidden><button class="btn primary" data-mark="0">✅ Sana</button>${[1, 2, 3, 4, 5].map((g) => `<button class="btn" data-grade="${g}">Grado ${g}</button>`).join('')}<button class="btn" data-mark="2">❌ Hueco</button><button class="btn" data-note>📝 Nota</button></div>
<p class="muted small">Grado 1 = leve … 5 = grave (sanidad, nutrición o lo que estés evaluando). Revisadas: <b data-chk>${fmt0(r.checked || 0)}</b> de ${fmt0(rows.length)}.</p></section>
<section data-p="exp" hidden><div class="btns"><button class="btn" data-x="csv">CSV</button><button class="btn" data-x="geojson">GeoJSON</button><button class="btn" data-x="kml">KML (Google Earth)</button></div><p class="muted small">Cada fila: línea, planta, coordenadas, estado, grado, fecha de revisión y nota.</p></section>`,
    mount(root) {
      const $ = (s) => root.querySelector(s), map = makeMap($('[data-map]')); locateControl(map);
      const B = JSON.parse(r.boundsJSON || 'null'); let onOri = null, marks = L.layerGroup().addTo(map), you = null, watch = null, heading = NaN, pos = null, target = null, here = null, arrived = false, dirty = 0;
      if (B) { map.fitBounds(B); if (r.imgFile) (getFile(r.imgFile).then((b) => b || loadFile(r.imgFile))).then((b) => b && L.imageOverlay(URL.createObjectURL(b), B, { opacity: 0.95 }).addTo(map).bringToBack()).catch(() => {}); }
      const draw = () => { marks.clearLayers(); rows.forEach((q, i) => L.circleMarker([q[2], q[3]], { radius: 4, color: q[6] ? '#fff' : ST_C[q[4]], weight: q[6] ? 2 : 1, fillColor: ST_C[q[4]], fillOpacity: 0.85 }).bindPopup(`<b>${label(q)}</b><br>${ST_N[q[4]]}${q[5] ? ` · grado ${q[5]}` : ''}${q[7] ? `<br>${esc(q[7])}` : ''}<br><button class="btn" data-go="${i}">🧭 Ir aquí</button>`).addTo(marks)); };
      draw();
      const persist = () => { clearTimeout(dirty); dirty = setTimeout(async () => { r.plantsJSON = JSON.stringify(rows); const C = { palma: 0, confirmar: 0, hueco: 0, extra: 0 }; rows.forEach((q) => C[ST[q[4]]]++); r.countsJSON = JSON.stringify(C); r.checked = rows.filter((q) => q[6]).length; await save(r, { silent: true }); $('[data-chk]').textContent = fmt0(r.checked); }, 400); };
      const plants = rows.map((q, i) => ({ lat: q[2], lon: q[3], i }));
      function setTarget(i) { target = i; arrived = false; update(); root.querySelector('[data-t="censo"]').click(); }
      on(root, '[data-t]', 'click', (e, t) => { root.querySelectorAll('[data-t]').forEach((b) => b.classList.toggle('on', b === t)); root.querySelectorAll('[data-p]').forEach((s) => (s.hidden = s.dataset.p !== t.dataset.t)); if (t.dataset.t === 'map') setTimeout(() => map.invalidateSize(), 50); });
      map.on('popupopen', (e) => e.popup.getElement()?.querySelector('[data-go]')?.addEventListener('click', (ev) => { setTarget(+ev.target.dataset.go); map.closePopup(); }));
      function update() {
        const tx = $('[data-navtx]'), ar = $('[data-arrow]');
        if (!pos) { tx.textContent = 'Esperando GPS… sal a cielo abierto.'; return; }
        const nn = IM.nearestPlant(pos, plants); here = nn && nn.dist < Math.max(3, (r.spacingM || 6) / 2) ? nn.plant.i : null;
        $('[data-here]').innerHTML = here != null ? `<p><b>Estás junto a ${label(rows[here])}</b> (${fmt(nn.dist, 1)} m) · ${ST_N[rows[here][4]]}${rows[here][6] ? ' · ya revisada' : ''}</p>` : `<p class="muted">La planta más cercana está a ${fmt(nn?.dist ?? NaN, 1)} m.</p>`;
        $('[data-acts]').hidden = here == null && target == null;
        if (target == null) { ar.style.visibility = 'hidden'; tx.textContent = `GPS ±${fmt0(pos.acc || 0)} m. Elige a dónde ir: siguiente, línea/planta o toca una planta en el mapa.`; return; }
        const t = rows[target], bd = IM.bearingDist(pos, { lat: t[2], lon: t[3] }), ang = IM.arrowAngle(bd.bearing, heading);
        const lineNow = nn ? rows[nn.plant.i][0] : 0, cross = t[0] && lineNow ? Math.abs(t[0] - lineNow) : 0;
        ar.style.visibility = 'visible'; ar.style.transform = `rotate(${(Number.isFinite(heading) ? ang : bd.bearing) - 90}deg)`;
        tx.innerHTML = `<b>${label(t)}</b> · <b>${fmt(bd.dist, bd.dist < 10 ? 1 : 0)} m</b> ${Number.isFinite(heading) ? '' : `al ${fmt0(bd.bearing)}° (norte arriba; sin brújula)`}${cross ? ` · cruza ${cross} línea${cross > 1 ? 's' : ''}` : ''} · GPS ±${fmt0(pos.acc || 0)} m`;
        if (bd.dist <= Math.max(2, Math.min(4, pos.acc || 2)) && !arrived) { arrived = true; navigator.vibrate?.([120, 60, 120]); if (inApp()) callNative({ type: 'haptic' }); toast(`Llegaste: ${label(t)}`); }
      }
      function nextOf(pred) { const from = target ?? here ?? -1; for (let k = 1; k <= rows.length; k++) { const i = (from + k + rows.length) % rows.length; if (pred(rows[i])) return setTarget(i); } toast('No quedan plantas con esa condición.'); }
      on(root, '[data-next]', 'click', () => nextOf((q) => !q[6]));
      on(root, '[data-onlyh]', 'click', () => nextOf((q) => !q[6] && (q[4] === 1 || q[4] === 2)));
      on(root, '[data-goto]', 'click', () => { const l = +$('[data-gl]').value, p = +$('[data-gp]').value, i = rows.findIndex((q) => q[0] === l && q[1] === p); if (i < 0) return toast('No existe esa línea/planta en el conteo.'); setTarget(i); });
      on(root, '[data-start]', 'click', async (e, b) => {
        if (typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) { try { await DeviceOrientationEvent.requestPermission(); } catch {} }
        onOri = (ev) => { const h = Number.isFinite(ev.webkitCompassHeading) ? ev.webkitCompassHeading : ev.absolute && Number.isFinite(ev.alpha) ? (360 - ev.alpha) % 360 : NaN; if (Number.isFinite(h)) { heading = h; update(); } };
        window.addEventListener('deviceorientationabsolute', onOri); window.addEventListener('deviceorientation', onOri);
        if (watch == null && navigator.geolocation) watch = navigator.geolocation.watchPosition((p) => { pos = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy }; if (!Number.isFinite(heading) && Number.isFinite(p.coords.heading) && p.coords.speed > 0.5) heading = p.coords.heading; you?.remove(); you = L.circleMarker([pos.lat, pos.lon], { radius: 7, color: '#fff', weight: 2, fillColor: '#0a84ff', fillOpacity: 1 }).addTo(map); update(); }, (err) => toast('GPS: ' + err.message, 5000), { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
        b.textContent = '⏸ Censo en curso'; b.disabled = true; update();
      });
      const cur = () => (here ?? target);
      const mark = (fn) => { const i = cur(); if (i == null) return toast('Acércate a una planta o elige una.'); fn(rows[i]); rows[i][6] = Date.now(); persist(); draw(); toast(`${label(rows[i])}: ${ST_N[rows[i][4]]}${rows[i][5] ? ` grado ${rows[i][5]}` : ''}`); if (i === target) nextOf((q) => !q[6]); else update(); };
      on(root, '[data-mark]', 'click', (e, b) => mark((q) => { q[4] = +b.dataset.mark; if (q[4] === 0) q[5] = 0; }));
      on(root, '[data-grade]', 'click', (e, b) => mark((q) => { q[5] = +b.dataset.grade; if (q[4] === 2) q[4] = 0; }));
      on(root, '[data-note]', 'click', () => { const i = cur(); if (i == null) return toast('Acércate a una planta o elige una.'); const box = document.createElement('div'); box.className = 'frm'; box.innerHTML = `<label class="fld"><span>Nota de ${label(rows[i])}</span><input data-nt value="${esc(rows[i][7] || '')}"></label><div class="btns"><button class="btn primary" data-ok>Guardar nota</button></div>`; $('[data-here]').appendChild(box); box.querySelector('[data-ok]').onclick = () => { rows[i][7] = box.querySelector('[data-nt]').value; persist(); box.remove(); toast('Nota guardada'); }; });
      const stop = () => { if (watch != null) navigator.geolocation.clearWatch(watch); watch = null; if (onOri) { window.removeEventListener('deviceorientation', onOri); window.removeEventListener('deviceorientationabsolute', onOri); } };
      on(root, '[data-x]', 'click', (e, b) => { const k = b.dataset.x, n = (r.name || 'conteo').replace(/[^\w-]+/g, '_'); if (k === 'csv') download(`${n}.csv`, csvRows(rows), 'text/csv'); else if (k === 'geojson') download(`${n}.geojson`, geojson(rows), 'application/geo+json'); else download(`${n}.kml`, kml(rows, r.name || 'Conteo'), 'application/vnd.google-earth.kml+xml'); });
      return stop;
    },
  };
}

// ---------------------------------------------------------------- análisis de una imagen
/** Componente conexa (4 vecinos) de una máscara que contiene (x, y): «toca una copa y la recorta entera». */
function maskComponent(m, w, h, x0, y0) {
  const out = new Uint8Array(w * h), q = new Int32Array(w * h); let head = 0, tail = 0, n = 0; const k0 = y0 * w + x0; out[k0] = 1; q[tail++] = k0;
  while (head < tail) { const k = q[head++]; n++; const x = k % w; for (const kk of [x > 0 ? k - 1 : -1, x < w - 1 ? k + 1 : -1, k - w, k + w]) if (kk >= 0 && kk < w * h && m[kk] && !out[kk]) { out[kk] = 1; q[tail++] = kk; } }
  return { mask: out, n };
}
export async function imagenView({ pid }) {
  const R = list('imgstat', pid).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  return {
    title: '🔬 Análisis de imagen', back: `#/p/${pid}`,
    html: `<p class="muted">Sube una foto de dron, del celular o una captura satelital y mide: <b>cobertura de copa</b> (como detectree), <b>índice de verde visible</b> GVI (Treepedia, para fotos a la altura de los ojos), <b>copas individuales</b> (como DeepForest) y <b>segmentar con un toque</b> (como SAM: toca una copa, un charco o una mancha y mide su área).</p>
<div class="frm two"><label class="fld"><span>Centímetros por píxel (0 = sin escala)</span><input data-gsd inputmode="decimal" value="0"></label><label class="fld"><span>Copa típica (m, para contar)</span><input data-crown inputmode="decimal" value="3"></label></div>
<div class="btns"><button class="btn primary" data-pick>📷 Elegir imagen</button></div>
<div data-out></div><div class="imgbox" data-box style="position:relative"></div>
${R.length ? `<h3 class="sec">Análisis guardados</h3><div class="list">${R.map((x) => `<div class="item"><b>${esc(x.name || 'Imagen')}</b><small>${dateStr(x.date)} · copa ${fmt(x.coverPct, 1)} % · GVI ${fmt(x.gvi, 1)} %${x.crowns ? ` · ${fmt0(x.crowns)} copas` : ''}${x.segM2 ? ` · segmento ${fmt(x.segM2, 1)} m²` : ''}</small></div>`).join('')}</div>` : ''}`,
    mount(root) {
      const $ = (s) => root.querySelector(s); let img = null, cv = null, base = null, st = {}, st0 = null, name = '';
      // «Toca una copa»: sube a la cima verde más cercana y crece mientras siga siendo la misma copa (≥ 40 % entre el umbral y la cima)
      // y dentro de 2,5 radios típicos: separa copas que se tocan, como el segmento de un toque de SAM.
      function crownAt(x0, y0) {
        const { sm, thr } = st0, w = img.w, h = img.h; if (!st0.r) st0.r = Math.max(3, IM.crownRadiusPx({ w, h, data: base.data }));
        let px = x0, py = y0; for (let it = 0; it < 40; it++) { let bx = px, by = py; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const X = px + dx, Y = py + dy; if (X >= 0 && Y >= 0 && X < w && Y < h && sm[Y * w + X] > sm[by * w + bx]) { bx = X; by = Y; } } if (bx === px && by === py) break; px = bx; py = by; }
        const cut = thr + 0.4 * (sm[py * w + px] - thr), R2 = (2.5 * st0.r) ** 2, m = new Uint8Array(w * h), q = [py * w + px]; m[q[0]] = 1; let n = 0;
        while (q.length) { const k = q.pop(); n++; const x = k % w, y = (k / w) | 0; for (const [X, Y] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) { if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const kk = Y * w + X; if (!m[kk] && sm[kk] >= cut && (X - px) ** 2 + (Y - py) ** 2 <= R2) { m[kk] = 1; q.push(kk); } } }
        return { mask: m, n };
      }
      const gsd = () => +String($('[data-gsd]').value).replace(',', '.') / 100 || 0;
      const overlay = (fn) => { const o = new ImageData(new Uint8ClampedArray(base.data), img.w, img.h); fn(o.data); cv.getContext('2d').putImageData(o, 0, 0); };
      function show() {
        const cm = gsd();
        $('[data-out]').innerHTML = `<div class="kpis">${kpi('Cobertura de copa', fmt(st.coverPct, 1) + ' %', cm ? `${fmt(st.coverPct / 100 * img.w * img.h * cm * cm, 1)} m²` : 'umbral Otsu sobre ExG')}${kpi('Verde visible (GVI)', fmt(st.gvi, 1) + ' %', 'tono 50–170°')}${st.crowns != null ? kpi('Copas', fmt0(st.crowns), 'sin marco') : ''}${st.segPx ? kpi('Segmento', cm ? fmt(st.segPx * cm * cm, 2) + ' m²' : fmt0(st.segPx) + ' px', st.segPer ? `perímetro ${cm ? fmt(st.segPer * cm, 1) + ' m' : fmt0(st.segPer) + ' px'}` : '') : ''}</div>
<div class="btns"><button class="btn" data-v="cover">🌳 Copa</button><button class="btn" data-v="gvi">🍃 GVI</button><button class="btn" data-v="crowns">🔢 Contar copas</button><button class="btn" data-v="orig">🖼️ Original</button><button class="btn primary" data-save>💾 Guardar</button></div><p class="muted small">Toca la imagen para segmentar lo que tocaste.</p>`;
      }
      on(root, '[data-pick]', 'click', async () => {
        const [f] = await pickFiles('image/*'); if (!f) return; name = f.name;
        try {
          img = await decodeImage(f, 1600); base = { data: new Uint8ClampedArray(img.data) }; cv = imgToCanvas(img); cv.style.cssText = 'width:100%;height:auto;border-radius:8px;touch-action:manipulation';
          $('[data-box]').innerHTML = ''; $('[data-box]').appendChild(cv);
          const c = IM.canopy(img), g = IM.greenView(img); const sm = IM.boxBlur(IM.exgMap(img), img.w, img.h, 2); st0 = { sm, thr: c.thr, r: 0 }; const smask = new Uint8Array(sm.length); for (let k = 0; k < sm.length; k++) smask[k] = sm[k] >= c.thr ? 1 : 0; // máscara suavizada: copas enteras, sin huecos de sombra
          st = { coverPct: c.coverPct, gvi: g.gvi, mask: c.mask, gmask: g.mask, smask }; show();
          overlay((d) => { for (let k = 0; k < c.mask.length; k++) if (c.mask[k]) { d[k * 4] = d[k * 4] * 0.4; d[k * 4 + 1] = 0.4 * d[k * 4 + 1] + 150; d[k * 4 + 2] *= 0.4; } });
          cv.addEventListener('click', (ev) => {
            const rc = cv.getBoundingClientRect(), x = Math.round((ev.clientX - rc.left) / rc.width * img.w), y = Math.round((ev.clientY - rc.top) / rc.height * img.h);
            const s = st.smask[y * img.w + x] ? crownAt(x, y) : IM.regionGrow({ w: img.w, h: img.h, data: base.data }, x, y, { tol: 40 }); st.segPx = s.n; /* sobre follaje: la copa entera; si no, por color */ const ol = IM.maskOutline(s.mask, img.w, img.h); st.segPer = ol.length; show();
            overlay((d) => { for (let k = 0; k < s.mask.length; k++) if (s.mask[k]) { d[k * 4] = 0.5 * d[k * 4] + 120; d[k * 4 + 1] *= 0.5; d[k * 4 + 2] = 0.5 * d[k * 4 + 2] + 120; } });
          });
        } catch (e) { $('[data-out]').innerHTML = `<p class="red">⚠️ No se pudo leer la imagen: ${esc(e.message)}</p>`; }
      });
      on(root, '[data-v]', 'click', (e, b) => {
        const v = b.dataset.v; if (!img) return;
        if (v === 'orig') return overlay(() => {});
        if (v === 'cover') return overlay((d) => { for (let k = 0; k < st.mask.length; k++) if (st.mask[k]) { d[k * 4] *= 0.4; d[k * 4 + 1] = 0.4 * d[k * 4 + 1] + 150; d[k * 4 + 2] *= 0.4; } });
        if (v === 'gvi') return overlay((d) => { for (let k = 0; k < st.gmask.length; k++) if (!st.gmask[k]) { const g = (d[k * 4] + d[k * 4 + 1] + d[k * 4 + 2]) / 3; d[k * 4] = d[k * 4 + 1] = d[k * 4 + 2] = g * 0.6; } });
        const cm = gsd(), crown = +String($('[data-crown]').value).replace(',', '.') || 3;
        const res = IM.countPlants({ w: img.w, h: img.h, data: base.data }, cm ? { pattern: 'libre', pxPerM: 1 / cm, crownM: crown / 2 } : { pattern: 'libre' });
        st.crowns = res.nodes.length; show(); overlay(() => {}); const ctx = cv.getContext('2d'); ctx.strokeStyle = '#ffd60a'; ctx.lineWidth = 2; for (const n of res.nodes) { ctx.beginPath(); ctx.arc(n.x, n.y, Math.max(4, res.crownPx), 0, 7); ctx.stroke(); }
      });
      on(root, '[data-save]', 'click', async (e, b) => { b.disabled = true; const r = Object.assign(defaults('imgstat', pid), { name, coverPct: +st.coverPct.toFixed(2), gvi: +st.gvi.toFixed(2), crowns: st.crowns ?? null, segM2: st.segPx && gsd() ? +(st.segPx * gsd() ** 2).toFixed(3) : null, gsdCm: gsd() * 100 || null }); await save(r); toast('Análisis guardado'); b.textContent = '✅ Guardado'; });
    },
  };
}

// ---------------------------------------------------------------- georreferenciar una foto o un plano
export async function georefView({ pid }) {
  return {
    title: '📍 Georreferenciar imagen', back: `#/p/${pid}/sig/mapa`,
    html: `<p class="muted">Pon en el mapa una foto aérea vieja, un plano escaneado o una captura: marca el mismo punto en la imagen y en el mapa (esquinas de lotes, cruces de vías, árboles aislados). Con 2 puntos se ajusta por similitud; con 3 o más, afín de 1.er orden con su RMSE, como en QGIS. Queda como capa del SIG y en GeoTIFF.</p>
<div class="btns"><button class="btn primary" data-pick>🖼️ Elegir imagen</button><button class="btn" data-undo>↩️ Quitar último punto</button></div>
<div data-st class="muted"></div>
<div class="georef2"><div class="imgbox" data-box style="position:relative;overflow:auto;max-height:360px"></div><div class="map" data-map style="height:360px"></div></div>
<div data-res></div>`,
    mount(root) {
      const $ = (s) => root.querySelector(s), map = makeMap($('[data-map]')); locateControl(map);
      const lots = list('lot', pid).filter((l) => lotPts(l).length >= 3); if (lots.length) { lots.forEach((l) => L.polygon(lotPts(l), { color: '#ffd60a', weight: 2, fillOpacity: 0 }).addTo(map)); const last = [...lots].sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))[0]; setTimeout(() => map.fitBounds(L.polygon(lotPts(last)).getBounds().pad(0.3)), 120); } // el último lote trabajado
      let img = null, cv = null, name = '', pairs = [], pend = null, ov = null, T = null, P = null, warped = null; const mk = L.layerGroup().addTo(map);
      const st = (t) => ($('[data-st]').innerHTML = t);
      function redraw() {
        if (!cv) return; const ctx = cv.getContext('2d'); ctx.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.w, img.h), 0, 0); ctx.lineWidth = Math.max(2, img.w / 400); ctx.font = `${Math.max(14, img.w / 50)}px sans-serif`;
        [...pairs.map((p) => [p.u, p.v]), ...(pend ? [[pend.u, pend.v]] : [])].forEach(([u, v], i) => { ctx.strokeStyle = '#ff453a'; ctx.beginPath(); ctx.arc(u, v, Math.max(6, img.w / 120), 0, 7); ctx.stroke(); ctx.fillStyle = '#fff'; ctx.fillText(String(i + 1), u + 8, v - 8); });
        mk.clearLayers(); pairs.forEach((p, i) => L.marker([p.lat, p.lon], { icon: L.divIcon({ className: 'gcp-ic', html: `<b>${i + 1}</b>` }) }).addTo(mk));
        st(pend ? `Punto ${pairs.length + 1}: ahora tócalo en el <b>mapa</b>.` : img ? `Toca un punto en la <b>imagen</b> (${pairs.length} pares).` : 'Elige una imagen.');
        solve();
      }
      function solve() {
        ov?.remove(); ov = null; T = null; warped = null; if (pairs.length < 2) { $('[data-res]').innerHTML = ''; return; }
        const la0 = pairs.reduce((a, p) => a + p.lat, 0) / pairs.length, lo0 = pairs.reduce((a, p) => a + p.lon, 0) / pairs.length; P = IM.local(la0, lo0);
        T = IM.fitTransform(pairs.map((p) => { const [x, y] = P.xy(p.lat, p.lon); return { u: p.u, v: -p.v, x, y }; })); // v hacia arriba: evita espejo
        if (!T) { $('[data-res]').innerHTML = '<p class="red">Los puntos están alineados: usa puntos repartidos.</p>'; return; }
        const W = IM.warpImage({ w: img.w, h: img.h, data: img.data }, { ...T, b: -T.b, e: -T.e }, { maxPx: 2048 }); warped = W;
        const [s, w] = P.ll(W.box[0], W.box[1]), [n, e] = P.ll(W.box[2], W.box[3]); warped.bounds = [[s, w], [n, e]];
        ov = L.imageOverlay(imgToCanvas(W.img).toDataURL('image/png'), warped.bounds, { opacity: 0.7 }).addTo(map);
        $('[data-res]').innerHTML = `<div class="kpis">${kpi('Transformación', T.kind)}${kpi('RMSE', pairs.length > (T.kind === 'afín' ? 3 : 2) ? fmt(T.rmse, 2) + ' m' : '—', pairs.length < 4 ? 'pon 4+ puntos para medir el error' : '')}${kpi('Escala', fmt(T.scale * 100, 1) + ' cm/px')}${kpi('Giro', fmt(T.rotDeg, 1) + '°')}</div>
<table class="tbl small"><tr><th>#</th><th>Residuo (m)</th></tr>${T.resid.map((x, i) => `<tr><td>${i + 1}</td><td class="${x > 3 * (T.rmse || 1) ? 'red' : ''}">${fmt(x, 2)}</td></tr>`).join('')}</table>
<label class="row check"><span>Opacidad</span><input type="range" min="0" max="100" value="70" data-op></label>
<div class="btns"><button class="btn primary" data-save>💾 Guardar como capa del SIG</button><button class="btn" data-tif>⬇️ GeoTIFF</button></div>`;
      }
      function raster() { const { img: I, bounds: [[s, w], [n, e]] } = warped, N = I.w * I.h, b = [0, 1, 2].map(() => new Float32Array(N)); for (let k = 0; k < N; k++) for (let c = 0; c < 3; c++) b[c][k] = I.data[k * 4 + 3] ? I.data[k * 4 + c] : NaN; return { w: I.w, h: I.h, bands: b, ox: w, oy: n, px: (e - w) / I.w, py: (n - s) / I.h, crs: 4326, names: ['Rojo', 'Verde', 'Azul'] }; }
      on(root, '[data-op]', 'input', (e, t) => ov?.setOpacity(+t.value / 100));
      on(root, '[data-pick]', 'click', async () => { const [f] = await pickFiles('image/*'); if (!f) return; name = f.name.replace(/\.\w+$/, ''); img = await decodeImage(f, 2400); cv = imgToCanvas(img); cv.style.cssText = 'width:100%;height:auto;cursor:crosshair'; $('[data-box]').innerHTML = ''; $('[data-box]').appendChild(cv); pairs = []; pend = null;
        cv.addEventListener('click', (ev) => { const rc = cv.getBoundingClientRect(); pend = { u: (ev.clientX - rc.left) / rc.width * img.w, v: (ev.clientY - rc.top) / rc.height * img.h }; redraw(); }); redraw(); });
      map.on('click', (e) => { if (!pend) return; pairs.push({ ...pend, lat: e.latlng.lat, lon: e.latlng.lng }); pend = null; redraw(); });
      on(root, '[data-undo]', 'click', () => { if (pend) pend = null; else pairs.pop(); redraw(); });
      on(root, '[data-save]', 'click', async (e, b) => { if (!warped) return; b.disabled = true; const { newRec, storeRaster } = await import('./views-sig.js'); const rec = newRec(pid, `Georreferenciada · ${name}`, 'raster', { source: `Georreferenciación ${T.kind}, ${pairs.length} puntos, RMSE ${fmt(T.rmse, 2)} m` }); rec.style = { mode: 'rgb', bands: [0, 1, 2], min: 0, max: 255 }; await storeRaster(rec, raster()); toast('Capa guardada en el SIG'); b.textContent = '✅ En el SIG'; });
      on(root, '[data-tif]', 'click', async () => { if (!warped) return; const { writeGeoTIFF } = await import('./sig/geotiff.js'); const blob = await writeGeoTIFF(raster()); download(`${name || 'georref'}.tif`, blob, 'image/tiff'); });
      redraw();
    },
  };
}
