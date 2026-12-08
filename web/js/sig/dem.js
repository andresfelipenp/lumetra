// Modelo de elevación sin cuenta: Copernicus DEM GLO-30 (30 m, ESA) desde Microsoft Planetary Computer
// (catálogo STAC + API de datos titiler, la misma que usa el satélite sin cuenta). Devuelve un ráster interno
// en WGS84 sobre el área pedida, remuestreado bilineal a la celda pedida (la resolución real es 30 m).
import { parseNpy } from '../sat-free.js';

const STAC = 'https://planetarycomputer.microsoft.com/api/stac/v1/search';
const DATA = 'https://planetarycomputer.microsoft.com/api/data/v1/item';
const M_LAT = 110574;
const mLon = (lat) => 111320 * Math.cos(lat * Math.PI / 180);

/** Amplía un bbox [O, S, E, N] para que mida al menos minM metros por lado (la pendiente necesita vecinos). */
export function padBBox([w, s, e, n], minM = 600, frac = 0.15) {
  const lat = (s + n) / 2, dx = (e - w) * mLon(lat), dy = (n - s) * M_LAT;
  const px = Math.max(dx * frac, (minM - dx) / 2, 0) / mLon(lat), py = Math.max(dy * frac, (minM - dy) / 2, 0) / M_LAT;
  return [w - px, s - py, e + px, n + py];
}

/** Malla de salida: celda de `cell` m (mínimo 10 m), como mucho `max` celdas por lado. */
export function demGrid([w, s, e, n], cell = 10, max = 700) {
  const lat = (s + n) / 2, dx = (e - w) * mLon(lat), dy = (n - s) * M_LAT;
  const c = Math.max(cell, dx / max, dy / max);
  return { W: Math.max(8, Math.round(dx / c)), H: Math.max(8, Math.round(dy / c)), cellM: c };
}

async function jget(url, opt) {
  // con señal débil fetch puede quedarse esperando para siempre: 60 s y se avisa
  let r; try { r = await fetch(url, { ...opt, signal: AbortSignal.timeout?.(60000) }); } catch (e) { throw new Error(e?.name === 'TimeoutError' ? 'El DEM tardó más de 1 min en llegar: revisa la señal y vuelve a intentar.' : 'Sin conexión con Planetary Computer: el DEM necesita señal (o carga un GeoTIFF).'); }
  return r;
}

/** Descarga el DEM del bbox [O, S, E, N] (grados). */
export async function demCopernicus(bbox, { cell = 10, max = 700, pad = true } = {}) {
  const bb = pad ? padBBox(bbox) : bbox, [w, s, e, n] = bb;
  if ((e - w) * mLon((s + n) / 2) > 60000 || (n - s) * M_LAT > 60000) throw new Error('El área es muy grande para el DEM (máx. 60 km por lado): acerca el mapa al lote.');
  const r = await jget(STAC, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ collections: ['cop-dem-glo-30'], bbox: bb, limit: 20 }) });
  if (!r.ok) throw new Error('Catálogo del DEM: error ' + r.status);
  const items = ((await r.json()).features || []).map((f) => f.id);
  if (!items.length) throw new Error('No hay DEM Copernicus para esta zona.');
  const { W, H, cellM } = demGrid(bb, cell, max), N = W * H, Z = new Float32Array(N).fill(NaN);
  for (const id of items) {
    const q = new URLSearchParams({ collection: 'cop-dem-glo-30', item: id, assets: 'data', resampling: 'bilinear' });
    let rr = await jget(`${DATA}/bbox/${w},${s},${e},${n}/${W}x${H}.npy?${q}`);
    if (rr.status === 404) rr = await jget(`${DATA}/crop/${w},${s},${e},${n}/${W}x${H}.npy?${q}`);
    if (!rr.ok) throw new Error('Servicio del DEM: error ' + rr.status);
    const { shape, data } = parseNpy(await rr.arrayBuffer());
    if (shape.at(-1) !== W || shape.at(-2) !== H) throw new Error('DEM: tamaño inesperado');
    const mask = shape.length === 3 && shape[0] > 1 ? data.subarray(N, 2 * N) : null;
    for (let k = 0; k < N; k++) { const v = data[k]; if ((!mask || mask[k] > 0) && Number.isFinite(v) && v > -500 && v < 9000) Z[k] = v; }
  }
  let ok = 0; for (const v of Z) if (Number.isFinite(v)) ok++;
  if (ok < N * 0.5) throw new Error('El DEM llegó incompleto para esta zona.');
  return { w: W, h: H, ox: w, oy: n, px: (e - w) / W, py: (n - s) / H, crs: 4326, bands: [Z], names: ['Elevación (m)'], cellM, fuente: 'Copernicus DEM GLO-30 (ESA), Planetary Computer', items };
}
