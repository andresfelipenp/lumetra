// Sentinel-2 L2A sin cuenta, segunda fuente: Earth Search (Element 84, AWS).
// Catálogo STAC + archivos COG públicos (s3 sentinel-cogs, CORS abierto). Se leen solo las teselas
// internas del COG que tocan el lote (peticiones Range), se descomprimen en el teléfono y se remuestrean
// (vecino más cercano) a la malla del lote. Se usa si Planetary Computer no responde desde la red del usuario.
import { readIFDs, inflate, lzw, unpredict, geoInfo, T } from './sig/geotiff.js';

const STAC = 'https://earth-search.aws.element84.com/v1/search';
const ASSET = { B02: 'blue', B03: 'green', B04: 'red', B05: 'rededge1', B08: 'nir', B11: 'swir16', SCL: 'scl' };

const D = Math.PI / 180;
/** lon/lat WGS84 → UTM (WGS84) de la zona dada; serie de Snyder (error < 1 mm dentro de la zona). */
export function utm(lon, lat, zone, south) {
  const a = 6378137, f = 1 / 298.257223563, k0 = 0.9996, e2 = f * (2 - f), ep2 = e2 / (1 - e2);
  const phi = lat * D, lam = lon * D, lam0 = (zone * 6 - 183) * D;
  const s = Math.sin(phi), c = Math.cos(phi), t = Math.tan(phi);
  const N = a / Math.sqrt(1 - e2 * s * s), Tt = t * t, C = ep2 * c * c, A = c * (lam - lam0);
  const M = a * ((1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256) * phi - (3 * e2 / 8 + 3 * e2 ** 2 / 32 + 45 * e2 ** 3 / 1024) * Math.sin(2 * phi)
    + (15 * e2 ** 2 / 256 + 45 * e2 ** 3 / 1024) * Math.sin(4 * phi) - (35 * e2 ** 3 / 3072) * Math.sin(6 * phi));
  const x = k0 * N * (A + (1 - Tt + C) * A ** 3 / 6 + (5 - 18 * Tt + Tt * Tt + 72 * C - 58 * ep2) * A ** 5 / 120) + 500000;
  const y = k0 * (M + N * t * (A * A / 2 + (5 - Tt + 9 * C + 4 * C * C) * A ** 4 / 24 + (61 - 58 * Tt + Tt * Tt + 600 * C - 330 * ep2) * A ** 6 / 720)) + (south ? 10000000 : 0);
  return [x, y];
}
const zoneOf = (epsg) => (epsg > 32700 && epsg <= 32760 ? [epsg - 32700, true] : epsg > 32600 && epsg <= 32660 ? [epsg - 32600, false] : null);

const ring = (pts) => { const r = pts.map((p) => [p.lon, p.lat]); r.push(r[0]); return { type: 'Polygon', coordinates: [r] }; };

/** Escenas que tocan el lote (más recientes primero), con lo necesario para leer sus COG. */
export async function esScenes(pts, from, to, maxCloud = 80, limit = 200) {
  const out = [];
  let req = { url: STAC, body: { collections: ['sentinel-2-l2a'], intersects: ring(pts), datetime: `${new Date(from).toISOString()}/${new Date(to).toISOString()}`,
    query: { 'eo:cloud_cover': { lt: maxCloud } }, sortby: [{ field: 'properties.datetime', direction: 'desc' }], limit: Math.min(limit, 100) } };
  for (let page = 0; page < 5 && req && out.length < limit; page++) {
    let r; try { r = await fetch(req.url, req.body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req.body) } : {}); }
    catch { throw new Error('Sin conexión con el catálogo satelital (Earth Search).'); }
    if (!r.ok) throw new Error('Catálogo satelital Earth Search: error ' + r.status);
    const d = await r.json();
    for (const f of d.features || []) {
      const p = f.properties || {}, assets = {};
      // Earth Search ya restó los 1000 ND de la línea base 04.00+ en estos COG («earthsearch:boa_offset_applied»),
      // pero deja offset −0,1 en raster:bands: aplicarlo dejaba el rojo negativo y el NDVI > 1.
      const offOk = p['earthsearch:boa_offset_applied'] !== true;
      for (const [b, k] of Object.entries(ASSET)) {
        const a = f.assets?.[k]; if (!a?.href) continue;
        const rb = a['raster:bands']?.[0] || {};
        assets[b] = { href: a.href, scale: b === 'SCL' ? 1 : rb.scale ?? 1e-4, offset: b === 'SCL' || !offOk ? 0 : rb.offset ?? 0, nodata: rb.nodata ?? 0 };
      }
      const epsg = p['proj:epsg'] || (p['proj:code'] ? +String(p['proj:code']).split(':')[1] : null) || f.assets?.red?.['proj:epsg'];
      if (epsg && assets.B04) out.push({ id: f.id, date: p.datetime, cloud: p['eo:cloud_cover'], epsg, assets, provider: 'es' });
    }
    const next = (d.links || []).find((l) => l.rel === 'next');
    req = next ? (next.body ? { url: next.href || STAC, body: next.body } : { url: next.href }) : null;
  }
  return out.slice(0, limit);
}

// ---- lectura de COG por partes ----
const HEAD = new Map(); // href → promesa de { t, le, info }
async function range(href, a, b) {
  let r; try { r = await fetch(href, { headers: { Range: `bytes=${a}-${b}` } }); } catch { throw new Error('Sin conexión con el servicio satelital (Earth Search).'); }
  if (!r.ok) throw new Error('Servicio satelital Earth Search: error ' + r.status);
  return new Uint8Array(await r.arrayBuffer());
}
function header(href) {
  if (!HEAD.has(href)) {
    HEAD.set(href, (async () => {
      for (const n of [65536, 262144, 1048576]) {
        const u = await range(href, 0, n - 1);
        try { const { ifds, le } = readIFDs(new DataView(u.buffer)); const t = ifds[0]; return { t, le, info: geoInfo(t, t[T.W][0], t[T.H][0]) }; }
        catch (e) { if (!(e instanceof RangeError) || u.length < n) throw e; }
      }
      throw new Error('Cabecera COG demasiado grande');
    })());
    HEAD.get(href).catch(() => HEAD.delete(href));
  }
  return HEAD.get(href);
}
async function tile(href, h, ti) {
  const { t, le } = h, off = t[T.TOFF][ti], cnt = t[T.TBC][ti];
  const TW = t[T.TW][0], TH = t[T.TH][0], bps = t[T.BPS]?.[0] || 16, comp = t[T.COMP]?.[0] || 1, pred = t[T.PRED]?.[0] || 1, bpsB = bps / 8;
  if (!cnt) return null;
  let raw = await range(href, off, off + cnt - 1);
  if (comp === 8 || comp === 32946) raw = await inflate(raw, 'deflate');
  else if (comp === 5) raw = lzw(raw, TW * TH * bpsB);
  else if (comp !== 1) throw new Error('Compresión COG no soportada: ' + comp);
  raw = new Uint8Array(raw); // copia propia (unpredict escribe)
  unpredict(raw, pred, TW, TH, 1, bpsB, le);
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  return bps === 8 ? (i) => raw[i] : (i) => dv.getUint16(i * 2, le);
}

/** Una banda del COG sobre la malla G (vecino más cercano): Float32Array de valores crudos (NaN = sin dato o fuera). */
export async function cogWindow(asset, epsg, G) {
  const z = zoneOf(epsg); if (!z) throw new Error('Proyección de la escena no soportada: EPSG ' + epsg);
  const h = await header(asset.href), { t, info } = h, W = t[T.W][0], H = t[T.H][0], TW = t[T.TW]?.[0], TH = t[T.TH]?.[0];
  if (!TW) throw new Error('El archivo no es un COG con teselas');
  const across = Math.ceil(W / TW), [[s, w], [n, e]] = G.bounds, N = G.w * G.h;
  const idx = new Int32Array(N).fill(-1), tiles = new Map();
  for (let j = 0; j < G.h; j++) for (let i = 0; i < G.w; i++) {
    const lat = n - (j + 0.5) / G.h * (n - s), lon = w + (i + 0.5) / G.w * (e - w), [x, y] = utm(lon, lat, z[0], z[1]);
    const c = Math.floor((x - info.ox) / info.px), r = Math.floor((info.oy - y) / info.py);
    if (c < 0 || r < 0 || c >= W || r >= H) continue;
    const ti = Math.floor(r / TH) * across + Math.floor(c / TW), k = j * G.w + i;
    idx[k] = ti; if (!tiles.has(ti)) tiles.set(ti, []); tiles.get(ti).push([k, (r % TH) * TW + (c % TW)]);
  }
  const out = new Float32Array(N).fill(NaN);
  await Promise.all([...tiles].map(async ([ti, list]) => {
    const rd = await tile(asset.href, h, ti); if (!rd) return;
    for (const [k, p] of list) { const v = rd(p); out[k] = v === asset.nodata ? NaN : v; }
  }));
  return out;
}

/** Bandas de una escena de Earth Search en el mismo formato que sat-free.js: { B, ok }. */
export async function esSceneBands(sc, G, bands, BAD) {
  const N = G.w * G.h, B = {};
  await Promise.all(bands.filter((b) => sc.assets[b]).map(async (b) => {
    const a = sc.assets[b], v = await cogWindow(a, sc.epsg, G);
    B[b] = b === 'SCL' ? Uint8Array.from(v, (x) => (Number.isFinite(x) ? x : 0)) : Float32Array.from(v, (x) => (Number.isFinite(x) ? x * a.scale + a.offset : NaN));
  }));
  const ref = B.B04 || B.B02 || B.B08;
  if (!ref) throw new Error('Earth Search: sin bandas en la escena');
  const ok = new Uint8Array(N); for (let k = 0; k < N; k++) ok[k] = (!B.SCL || !BAD.has(B.SCL[k])) && Number.isFinite(ref[k]) ? 1 : 0;
  return { B, ok };
}
