// Lumetra · teledetección: lógica pura para los reels de índices y resolución (se prueba en Node).
// 1) Tres mapas del mismo lote (NDVI vigor, NDMI humedad, NDRE clorofila) y diagnóstico combinado por zona.
// 2) Qué sensor sirve para el lote: resolución espacial, espectral, temporal y radiométrica; píxeles puros vs. mezclados.
// 3) Detección de cambios entre dos fechas: cobertura por píxel y matriz de transición en hectáreas.
import { utm } from './sat-cog.js';

const D2R = Math.PI / 180;
const median = (a) => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); if (!s.length) return NaN; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const mad = (a, m) => median(a.filter(Number.isFinite).map((v) => Math.abs(v - m)));

// ============================== 1. tres índices ==============================
/** Clases del diagnóstico combinado (reel: «¿cuándo mirar cada uno?»). */
export const DIAG = [
  { k: 'ok', n: 'Normal', c: [26, 152, 80], tip: 'Vigor, humedad y clorofila dentro de lo normal del lote.' },
  { k: 'agua', n: 'Estrés hídrico', c: [33, 113, 181], tip: 'Bajan el vigor (NDVI) y la humedad del dosel (NDMI): revisar riego, drenaje o compactación.' },
  { k: 'nutri', n: 'Clorofila o nitrógeno bajo', c: [255, 200, 40], tip: 'Vigor y humedad normales, pero NDRE bajo: posible deficiencia de N o de clorofila (llenado de grano). Muestrear hojas.' },
  { k: 'vigor', n: 'Poco vigor o poca cobertura', c: [215, 48, 39], tip: 'NDVI bajo con humedad normal: fallas de siembra, plagas, malezas o suelo expuesto. Ir a ver.' },
  { k: 'humedo', n: 'Exceso de humedad', c: [116, 196, 255], tip: 'NDMI muy alto con NDVI normal o bajo: encharcamiento o zona baja.' },
];
/**
 * Diagnóstico por píxel con z robusto (mediana y MAD del propio lote): bajo = z < −zc.
 * Devuelve la clase por píxel (índice en DIAG, −1 sin dato), el conteo y las hectáreas por clase.
 */
export function diagnose3(ndvi, ndmi, ndre, { pxAreaM2 = 100, zc = 1 } = {}) {
  const N = ndvi.length, st = (a) => { const m = median(Array.from(a)), d = mad(Array.from(a), m) * 1.4826 || 0.02; return { m, d: Math.max(d, 0.02) }; };
  const A = st(ndvi), Bm = st(ndmi), C = st(ndre), cls = new Int8Array(N).fill(-1), n = new Array(DIAG.length).fill(0);
  for (let k = 0; k < N; k++) {
    const v = ndvi[k], w = ndmi[k], r = ndre[k]; if (!Number.isFinite(v) || !Number.isFinite(w) || !Number.isFinite(r)) continue;
    const zv = (v - A.m) / A.d, zw = (w - Bm.m) / Bm.d, zr = (r - C.m) / C.d;
    let c = 0;
    if (zv < -zc && zw < -zc) c = 1;
    else if (zv < -zc) c = zw > 1.5 * zc ? 4 : 3;
    else if (zr < -zc) c = 2;
    else if (zw > 2 * zc) c = 4;
    cls[k] = c; n[c]++;
  }
  return { cls, n, ha: n.map((x) => x * pxAreaM2 / 1e4), med: { ndvi: A.m, ndmi: Bm.m, ndre: C.m } };
}

// ============================== 2. resolución ==============================
/** Sensores: tamaño de píxel (m), revisita (días), bandas, bits, costo. Datos de las fichas técnicas. */
export const SENSORS = [
  { k: 'modis', n: 'MODIS (Terra/Aqua)', res: 250, revisit: 1, bands: 36, bits: 12, free: true, use: 'Regiones enteras, sequía, incendios: nunca un lote.' },
  { k: 'landsat', n: 'Landsat 8/9', res: 30, revisit: 8, bands: 11, bits: 14, free: true, use: 'Historia desde 1984 y temperatura (100 m): lotes grandes (> 10 ha).' },
  { k: 's2_20', n: 'Sentinel-2 (borde rojo, SWIR)', res: 20, revisit: 5, bands: 13, bits: 12, free: true, use: 'NDRE y NDMI usan bandas de 20 m: zonas de un lote mediano.' },
  { k: 's2', n: 'Sentinel-2 (visible, NIR)', res: 10, revisit: 5, bands: 13, bits: 12, free: true, use: 'NDVI por zonas dentro del lote, cada 5 días: lo que usa Lumetra.' },
  { k: 'planet', n: 'PlanetScope', res: 3, revisit: 1, bands: 8, bits: 12, free: false, use: 'Diario a 3 m: hileras anchas y lotes pequeños (pago).' },
  { k: 'vhr', n: 'Muy alta resolución (Pléiades Neo, WorldView)', res: 0.3, revisit: 1, bands: 6, bits: 11, free: false, use: 'Contar palmas o árboles grandes (pago, por pedido).' },
  { k: 'dron', n: 'Dron RGB (60 m de altura)', res: 0.02, revisit: 0, bands: 3, bits: 8, free: true, use: 'Plantas una por una, fallas de siembra, sanidad (cuando tú vueles).' },
];

/** Punto dentro de un anillo [[x,y],…]. */
const inRing = (ring, x, y) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, yi] = ring[i], [xj, yj] = ring[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };

/** Zona UTM y anillo del lote en metros UTM (la rejilla de Sentinel-2 y Landsat está alineada a la de UTM). */
export function lotUTM(pts) {
  const lon0 = pts.reduce((a, p) => a + p.lon, 0) / pts.length, lat0 = pts.reduce((a, p) => a + p.lat, 0) / pts.length;
  const zone = Math.floor((lon0 + 180) / 6) + 1, south = lat0 < 0;
  return { zone, south, ring: pts.map((p) => utm(p.lon, p.lat, zone, south)), lat0, lon0 };
}

/**
 * Píxeles del sensor sobre el lote: total tocados, puros (los 4 vértices y el centro dentro del lote) y mezclados.
 * Rejilla alineada a múltiplos de res en UTM (como Sentinel-2/Landsat). Para res muy finas se estima por área.
 */
export function pixelsOver(ring, res, { maxCells = 1e6 } = {}) {
  const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
  const x0 = Math.floor(Math.min(...xs) / res) * res, x1 = Math.ceil(Math.max(...xs) / res) * res, y0 = Math.floor(Math.min(...ys) / res) * res, y1 = Math.ceil(Math.max(...ys) / res) * res;
  let area = 0; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) area += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]); area = Math.abs(area / 2);
  const nx = Math.round((x1 - x0) / res), ny = Math.round((y1 - y0) / res);
  if (nx * ny > maxCells) { const per = 2 * Math.sqrt(Math.PI * area); const mixed = per / res; return { total: Math.round(area / res ** 2 + mixed / 2), pure: Math.max(0, Math.round(area / res ** 2 - mixed / 2)), mixed: Math.round(mixed), area, estimated: true }; }
  let pure = 0, touched = 0;
  // cada vértice se evalúa corrido un pelo hacia el centro de su celda: un borde del lote que cae justo sobre la rejilla cuenta como dentro
  const e = res * 1e-6, pin = (x, y) => inRing(ring, x, y);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const xa = x0 + i * res, ya = y0 + j * res, xb = xa + res, yb = ya + res;
    const c = pin(xa + e, ya + e) + pin(xb - e, ya + e) + pin(xa + e, yb - e) + pin(xb - e, yb - e);
    const cen = pin(xa + res / 2, ya + res / 2);
    if (c === 4 && cen) { pure++; touched++; } else if (c > 0 || cen) touched++;
  }
  // celdas que cruzan el borde sin vértices dentro (lotes angostos): se agregan las que corta cada lado
  return { total: touched, pure, mixed: touched - pure, area, estimated: false };
}

/** ¿Para qué sirve cada sensor en este lote? spacing = distancia entre plantas o hileras (m). */
export function sensorFit(pts, { spacing = 0, days = 15 } = {}) {
  const U = lotUTM(pts);
  return SENSORS.map((s) => {
    const p = pixelsOver(U.ring, s.res);
    const perPlant = spacing ? spacing / s.res : 0;
    let verdict, level;
    if (p.pure >= 20) { verdict = 'Zonas dentro del lote'; level = 2; }
    else if (p.total >= 1) { verdict = p.pure ? 'Solo un promedio del lote' : 'Píxeles mezclados con lo de al lado'; level = p.pure ? 1 : 0; }
    else { verdict = 'Más grande que el lote'; level = 0; }
    if (perPlant >= 6) { verdict = 'Planta por planta'; level = 3; }
    else if (perPlant >= 2 && level >= 2) verdict = 'Hileras y zonas';
    const looks = s.revisit ? Math.floor(days / s.revisit) : 0;
    return { ...s, ...p, perPlant, verdict, level, looks, pureHa: p.pure * s.res ** 2 / 1e4 };
  });
}

/** Líneas de la rejilla de píxeles (UTM) en lat/lon para dibujar sobre el mapa; inversa local lineal (precisa en < 5 km). */
export function pixelGridLatLon(pts, res, maxLines = 400) {
  const U = lotUTM(pts), xs = U.ring.map((p) => p[0]), ys = U.ring.map((p) => p[1]);
  const x0 = Math.floor(Math.min(...xs) / res) * res, x1 = Math.ceil(Math.max(...xs) / res) * res, y0 = Math.floor(Math.min(...ys) / res) * res, y1 = Math.ceil(Math.max(...ys) / res) * res;
  if ((x1 - x0) / res + (y1 - y0) / res > maxLines) return null;
  // jacobiano numérico de lon/lat → UTM en el centro y su inversa
  const [cx, cy] = utm(U.lon0, U.lat0, U.zone, U.south), e = 1e-4, [ax, ay] = utm(U.lon0 + e, U.lat0, U.zone, U.south), [bx, by] = utm(U.lon0, U.lat0 + e, U.zone, U.south);
  const J = [[(ax - cx) / e, (bx - cx) / e], [(ay - cy) / e, (by - cy) / e]], det = J[0][0] * J[1][1] - J[0][1] * J[1][0];
  const ll = (x, y) => { const dx = x - cx, dy = y - cy; return [U.lat0 + (-J[1][0] * dx + J[0][0] * dy) / det, U.lon0 + (J[1][1] * dx - J[0][1] * dy) / det]; };
  const lines = [];
  for (let x = x0; x <= x1 + 1e-6; x += res) lines.push([ll(x, y0), ll(x, y1)]);
  for (let y = y0; y <= y1 + 1e-6; y += res) lines.push([ll(x0, y), ll(x1, y)]);
  return lines;
}

// ============================== 3. cambios entre fechas ==============================
export const COVER = [
  { k: 'agua', n: 'Agua', c: [33, 113, 181] },
  { k: 'densa', n: 'Vegetación densa', c: [26, 120, 52] },
  { k: 'rala', n: 'Pasto o vegetación rala', c: [166, 217, 106] },
  { k: 'suelo', n: 'Suelo desnudo o construido', c: [190, 120, 80] },
];
/** Cobertura por píxel con NDVI y NDWI (McFeeters): agua si NDWI > 0; densa NDVI ≥ 0,6; rala 0,3–0,6; si no, suelo o construido. */
export function coverClass(ndvi, ndwi) {
  const out = new Int8Array(ndvi.length).fill(-1);
  for (let k = 0; k < ndvi.length; k++) {
    const v = ndvi[k], w = ndwi[k]; if (!Number.isFinite(v)) continue;
    out[k] = Number.isFinite(w) && w > 0 && v < 0.3 ? 0 : v >= 0.6 ? 1 : v >= 0.3 ? 2 : 3;
  }
  return out;
}
/** Matriz de transición A→B en hectáreas, ganancias/pérdidas por clase y el mapa de cambio (−1 sin cambio o sin dato). */
export function changeMatrix(a, b, pxAreaM2 = 100) {
  const K = COVER.length, M = Array.from({ length: K }, () => new Array(K).fill(0)), chg = new Int16Array(a.length).fill(-1);
  let valid = 0;
  for (let k = 0; k < a.length; k++) { if (a[k] < 0 || b[k] < 0) continue; valid++; M[a[k]][b[k]] += pxAreaM2 / 1e4; if (a[k] !== b[k]) chg[k] = a[k] * K + b[k]; }
  const before = M.map((r) => r.reduce((x, y) => x + y, 0)), after = M[0].map((_, j) => M.reduce((x, r) => x + r[j], 0));
  const changedHa = M.reduce((s, r, i) => s + r.reduce((x, y, j) => x + (i !== j ? y : 0), 0), 0);
  return { M, before, after, net: after.map((v, i) => v - before[i]), changedHa, validHa: valid * pxAreaM2 / 1e4, chg };
}
/** Cancha de fútbol FIFA 105 × 68 m = 0,714 ha (para dar una idea del tamaño, como en el reel). */
export const canchas = (ha) => ha / 0.714;
