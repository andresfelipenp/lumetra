// Sentinel-2 L2A sin cuenta: Microsoft Planetary Computer (catálogo STAC + API de datos titiler).
// Se usa cuando no hay credenciales de Copernicus. Descarga las bandas del lote (B02, B03, B04, B05, B08, B11, SCL)
// remuestreadas a la malla del lote y calcula índices, máscara de nubes (SCL) y estadísticas en el teléfono.
import { esScenes, esSceneBands } from './sat-cog.js';
const STAC = 'https://planetarycomputer.microsoft.com/api/stac/v1/search';
const DATA = 'https://planetarycomputer.microsoft.com/api/data/v1/item';
let route = null; // 'bbox' (titiler ≥ 0.15), 'crop' (anterior) o 'png' (sin .npy)
const BANDS = ['B02', 'B03', 'B04', 'B05', 'B08', 'B11', 'SCL'];
export const BAD = new Set([0, 1, 3, 8, 9, 10]); // sin dato, saturado, sombra de nube, nubes, cirros (11 «nieve» = suelo muy claro en Colombia: se deja)

const bboxOf = (pts) => { const la = pts.map((p) => p.lat), lo = pts.map((p) => p.lon); return [Math.min(...lo), Math.min(...la), Math.max(...lo), Math.max(...la)]; };
const ring = (pts) => { const r = pts.map((p) => [p.lon, p.lat]); r.push(r[0]); return { type: 'Polygon', coordinates: [r] }; };

/** fetch con reintentos ante fallos de red o 5xx pasajeros (2 reintentos, 1,5 s y 4 s). */
async function fetchRetry(url, init) {
  let last;
  for (const wait of [0, 1500, 4000]) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    try { const r = await fetch(url, init); if (r.status < 500 && r.status !== 429) return r; last = r; } catch (e) { last = e; }
  }
  if (last instanceof Response) return last;
  throw last;
}
/** Fuente gratuita en uso: Planetary Computer ('pc') y, si no responde, Earth Search ('es'). */
let provider = 'pc';
export const freeProvider = () => provider;
export const _setProvider = (p) => { provider = p; };

async function pcScenes(pts, from, to, maxCloud, limit) {
  const out = []; let body = { collections: ['sentinel-2-l2a'], intersects: ring(pts), datetime: `${new Date(from).toISOString()}/${new Date(to).toISOString()}`,
    query: { 'eo:cloud_cover': { lt: maxCloud } }, sortby: [{ field: 'datetime', direction: 'desc' }], limit: Math.min(limit, 100) };
  for (let page = 0; page < 5 && out.length < limit; page++) {
    let r; try { r = await fetchRetry(STAC, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
    catch { throw new Error('Sin conexión con el catálogo satelital (Planetary Computer).'); }
    if (!r.ok) throw new Error('Catálogo satelital: error ' + r.status);
    const d = await r.json();
    for (const f of d.features || []) out.push({ id: f.id, date: f.properties.datetime, cloud: f.properties['eo:cloud_cover'], baseline: parseFloat(f.properties['s2:processing_baseline'] || '0'), provider: 'pc' });
    const next = (d.links || []).find((l) => l.rel === 'next'); if (!next?.body) break; body = next.body;
  }
  return out.slice(0, limit);
}
/** Escenas que tocan el lote, de la más reciente a la más antigua (Planetary; si falla, Earth Search). */
export async function scenes(pts, from, to, maxCloud = 80, limit = 200) {
  if (provider === 'pc') {
    try { return await pcScenes(pts, from, to, maxCloud, limit); }
    catch (e) { try { const r = await esScenes(pts, from, to, maxCloud, limit); provider = 'es'; return r; } catch { throw e; } }
  }
  try { return await esScenes(pts, from, to, maxCloud, limit); }
  catch (e) { const r = await pcScenes(pts, from, to, maxCloud, limit).catch(() => { throw e; }); provider = 'pc'; return r; }
}

/** Lee un .npy (numpy.save): devuelve {shape, data}. */
export function parseNpy(buf) {
  const u8 = new Uint8Array(buf); if (u8[0] !== 0x93 || String.fromCharCode(...u8.subarray(1, 6)) !== 'NUMPY') throw new Error('Respuesta satelital no válida');
  const major = u8[6], dv = new DataView(buf), hl = major >= 2 ? dv.getUint32(8, true) : dv.getUint16(8, true), off = major >= 2 ? 12 : 10;
  const hdr = new TextDecoder().decode(u8.subarray(off, off + hl));
  const descr = hdr.match(/'descr':\s*'([^']+)'/)[1], shape = hdr.match(/'shape':\s*\(([^)]*)\)/)[1].split(',').map((x) => x.trim()).filter(Boolean).map(Number);
  const start = off + hl, n = shape.reduce((a, b) => a * b, 1), T = { '<u1': Uint8Array, '|u1': Uint8Array, '<u2': Uint16Array, '<i2': Int16Array, '<f4': Float32Array, '<f8': Float64Array, '<i4': Int32Array, '<u4': Uint32Array }[descr];
  if (!T) throw new Error('Tipo de dato no soportado: ' + descr);
  const data = start % T.BYTES_PER_ELEMENT === 0 ? new T(buf, start, n) : new T(buf.slice(start, start + n * T.BYTES_PER_ELEMENT));
  return { shape, data };
}

async function get(url) { let r; try { r = await fetchRetry(url); } catch { throw new Error('Sin conexión con el servicio satelital.'); } return r; }

/** Bandas en reflectancia (0–1) de una escena sobre la malla G; ok[k] = píxel despejado y con dato. */
export async function sceneBands(sc, G, bands = BANDS) {
  if (sc.provider === 'es') return esSceneBands(sc, G, bands, BAD);
  const [[s, w], [n, e]] = G.bounds, box = `${w},${s},${e},${n}/${G.w}x${G.h}`, N = G.w * G.h;
  const off = sc.baseline >= 4 ? 1000 : 0; // desde la línea base 04.00 (ene-2022) los niveles digitales llevan +1000
  const q = new URLSearchParams({ collection: 'sentinel-2-l2a', item: sc.id, resampling: 'nearest' }); bands.forEach((b) => q.append('assets', b));
  const B = {}; let mask = null;
  for (const rt of route ? [route] : ['bbox', 'crop', 'png']) {
    if (rt === 'png') { await pngBands(sc, G, bands, box, off, B); route = 'png'; break; }
    const r = await get(`${DATA}/${rt}/${box}.npy?${q}`);
    if (!r.ok) { if (!route && [404, 405, 415, 422, 500].includes(r.status)) continue; throw new Error('Servicio satelital: error ' + r.status); }
    const { shape, data } = parseNpy(await r.arrayBuffer());
    if (shape.at(-1) !== G.w || shape.at(-2) !== G.h) throw new Error('Tamaño de imagen inesperado');
    bands.forEach((b, i) => { const src = data.subarray(i * N, (i + 1) * N); B[b] = b === 'SCL' ? src : Float32Array.from(src, (v) => (v === 0 ? NaN : (v - off) / 1e4)); });
    mask = shape[0] > bands.length ? data.subarray(bands.length * N, (bands.length + 1) * N) : null;
    route = rt; break;
  }
  if (!B.B04 && !B.B02) throw new Error('Servicio satelital: sin respuesta válida');
  const ok = new Uint8Array(N); for (let k = 0; k < N; k++) ok[k] = (!mask || mask[k] > 0) && (!B.SCL || !BAD.has(B.SCL[k])) && Number.isFinite((B.B04 || B.B02)[k]) ? 1 : 0;
  return { B, ok };
}

/** Respaldo: una banda por PNG de 8 bits (reflectancia 0–0,6 → 0–255, ~0,0024 de paso; SCL sin escalar; alfa = sin dato). */
async function pngBands(sc, G, bands, box, off, B) {
  const N = G.w * G.h;
  await Promise.all(bands.map(async (b) => {
    const q = new URLSearchParams({ collection: 'sentinel-2-l2a', item: sc.id, resampling: 'nearest', assets: b });
    if (b !== 'SCL') q.set('rescale', `${off},${off + 6000}`);
    let r = await get(`${DATA}/bbox/${box}.png?${q}`); if (r.status === 404) r = await get(`${DATA}/crop/${box}.png?${q}`);
    if (!r.ok) throw new Error('Servicio satelital: error ' + r.status);
    const bmp = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const cv = document.createElement('canvas'); cv.width = G.w; cv.height = G.h; const g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0, G.w, G.h);
    const px = g.getImageData(0, 0, G.w, G.h).data;
    B[b] = b === 'SCL' ? Uint8Array.from({ length: N }, (_, k) => (px[k * 4 + 3] ? px[k * 4] : 0)) : Float32Array.from({ length: N }, (_, k) => (px[k * 4 + 3] ? px[k * 4] / 255 * 0.6 : NaN));
  }));
}

const FN = new Map();
const idxFn = (expr) => { if (!FN.has(expr)) FN.set(expr, new Function('s', `return ${expr};`)); return FN.get(expr); };
/** Índice por píxel (NaN = nube o sin dato). */
export function indexVals({ B, ok }, expr, N) {
  const f = idxFn(expr), v = new Float32Array(N), s = {};
  for (let k = 0; k < N; k++) { if (!ok[k]) { v[k] = NaN; continue; } for (const b in B) s[b] = B[b][k]; const x = f(s); v[k] = Number.isFinite(x) ? x : NaN; }
  return v;
}

/** Ejecuta tareas con un máximo de n en paralelo. */
async function pool(items, n, fn) { const out = new Array(items.length); let i = 0; await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; try { out[k] = await fn(items[k], k); } catch (e) { out[k] = { error: e }; } } })); return out; }

/** Una escena por día (la de menos nubes) — dos teselas del mismo paso dan la misma fecha. */
const perDay = (list) => { const m = new Map(); for (const s of list) { const d = s.date.slice(0, 10); if (!m.has(d) || s.cloud < m.get(d).cloud) m.set(d, s); } return [...m.values()]; };

/** Serie temporal del índice sobre el lote (media de píxeles despejados dentro del polígono). */
export async function freeSeries(pts, G, inPoly, expr, days = 365, maxScenes = 80) {
  const to = Date.now(), from = to - days * 864e5;
  const all = perDay(await scenes(pts, from, to, 90, 300)).sort((a, b) => a.cloud - b.cloud);
  // Earth Search descarga teselas completas del COG: solo las bandas del índice y menos fechas
  const es = all[0]?.provider === 'es', sc = all.slice(0, es ? Math.min(maxScenes, 30) : maxScenes);
  const need = es ? [...new Set([...(expr.match(/B\d{2}/g) || []), 'SCL'])] : ['B02', 'B03', 'B04', 'B05', 'B08', 'B11', 'SCL'];
  const small = shrink(G), inS = small === G ? inPoly : polyMask(small, pts);
  const res = await pool(sc, es ? 4 : 6, async (s) => {
    const sb = await sceneBands(s, small, need); const v = indexVals(sb, expr, small.w * small.h);
    let n = 0, sum = 0, sq = 0, mn = Infinity, mx = -Infinity, tot = 0;
    for (let k = 0; k < v.length; k++) { if (!inS[k]) continue; tot++; const x = v[k]; if (!Number.isFinite(x)) continue; n++; sum += x; sq += x * x; if (x < mn) mn = x; if (x > mx) mx = x; }
    if (!n) return null; const mean = sum / n;
    return { date: s.date.slice(0, 10) + 'T00:00:00Z', mean, min: mn, max: mx, std: Math.sqrt(Math.max(0, sq / n - mean * mean)), validPct: n / tot * 100, scene: s.id };
  });
  const errs = res.filter((x) => x?.error);
  if (errs.length && errs.length === res.length) throw errs[0].error;
  return res.filter((x) => x && !x.error).sort((a, b) => a.date.localeCompare(b.date));
}

/** Malla de trabajo reducida para estadísticas (máx. 64 px por lado: rápido y suficiente para la media). */
function shrink(G) { const f = Math.min(1, 64 / Math.max(G.w, G.h)); if (f === 1) return G; return { ...G, w: Math.max(2, Math.round(G.w * f)), h: Math.max(2, Math.round(G.h * f)) }; }
export function polyMask(G, pts) {
  const [[s, w], [n, e]] = G.bounds, m = new Uint8Array(G.w * G.h);
  for (let j = 0; j < G.h; j++) for (let i = 0; i < G.w; i++) { const lat = n - (j + 0.5) / G.h * (n - s), lon = w + (i + 0.5) / G.w * (e - w); let c = false; for (let a = 0, b = pts.length - 1; a < pts.length; b = a++) { const p = pts[a], q = pts[b]; if ((p.lat > lat) !== (q.lat > lat) && lon < (q.lon - p.lon) * (lat - p.lat) / (q.lat - p.lat) + p.lon) c = !c; } m[j * G.w + i] = c ? 1 : 0; }
  return m;
}

/** Índice de una fecha (mode 'fecha': la escena con más píxeles despejados en [from,to]) o percentil por píxel (mode 'pct'). */
export async function freeData(pts, G, expr, { from, to, mode = 'fecha', p = 0.5 }) {
  const N = G.w * G.h;
  if (mode !== 'pct') {
    const sc = perDay(await scenes(pts, from, to, 95, 20)).sort((a, b) => a.cloud - b.cloud).slice(0, 4);
    if (!sc.length) throw new Error('No hay imagen Sentinel-2 para esa fecha sobre el lote.');
    let best = null, bestN = -1;
    for (const s of sc) { const sb = await sceneBands(s, G); const v = indexVals(sb, expr, N); const c = v.reduce((a, x) => a + (Number.isFinite(x) ? 1 : 0), 0); if (c > bestN) { best = { v, s }; bestN = c; } if (bestN > N * 0.9) break; }
    return { vals: best.v, scene: best.s.id, date: best.s.date };
  }
  const sc = perDay(await scenes(pts, from, to, 60, 400)).sort((a, b) => a.cloud - b.cloud).slice(0, 40);
  if (sc.length < 3) throw new Error('Pocas escenas despejadas en el periodo para calcular zonas.');
  const stacks = (await pool(sc, 6, async (s) => indexVals(await sceneBands(s, G, ['B02', 'B03', 'B04', 'B05', 'B08', 'B11', 'SCL']), expr, N))).filter((x) => x && !x.error);
  const vals = new Float32Array(N), tmp = [];
  for (let k = 0; k < N; k++) { tmp.length = 0; for (const v of stacks) if (Number.isFinite(v[k])) tmp.push(v[k]); if (tmp.length < 3) { vals[k] = NaN; continue; } tmp.sort((a, b) => a - b); vals[k] = tmp[Math.min(tmp.length - 1, Math.floor(p * (tmp.length - 1) + 0.5))]; }
  return { vals, scenes: stacks.length };
}

/** Color real de la escena con menos nubes en [from,to], como PNG. */
export async function freeTrueColor(pts, G2, from, to) {
  const sc = perDay(await scenes(pts, from, to, 95, 10)).sort((a, b) => a.cloud - b.cloud)[0];
  if (!sc) throw new Error('No hay imagen para esa fecha.');
  const { B } = await sceneBands(sc, G2, ['B02', 'B03', 'B04']);
  const cv = document.createElement('canvas'); cv.width = G2.w; cv.height = G2.h; const g = cv.getContext('2d'), im = g.createImageData(G2.w, G2.h);
  for (let k = 0; k < G2.w * G2.h; k++) { const ok = Number.isFinite(B.B04[k]); [B.B04[k], B.B03[k], B.B02[k]].forEach((x, c) => (im.data[k * 4 + c] = Math.max(0, Math.min(255, 2.8 * x * 255)))); im.data[k * 4 + 3] = ok ? 255 : 0; }
  g.putImageData(im, 0, 0);
  return new Promise((res) => cv.toBlob((b) => res(b), 'image/png'));
}

/** ¿Hay escenas nuevas desde «since»? Devuelve la fecha más reciente o null. */
export async function freeNewest(pts, since) { const s = await scenes(pts, since, Date.now(), 40, 5); return s[0]?.date || null; }
