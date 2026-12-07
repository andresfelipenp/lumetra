// Análisis: expresiones (calculadora de campos, selección, álgebra de mapas), interpolación IDW y kriging ordinario,
// ráster (remuestreo, pendiente, orientación, sombreado, reclasificación, estadística zonal, perfiles),
// clasificación (cuantiles, intervalos iguales, Jenks) y rampas de color.

import { transform, transformGeom, scaleFactor, toWGS, geodesic } from './proj.js';
import { measureGeom, pointInGeom, metricCtx, featuresBBox, centroid, unionAll } from './geo.js';
import { flatPts } from './formats.js';

// ---------- expresiones seguras ----------
const FUNCS = { abs: Math.abs, sqrt: Math.sqrt, exp: Math.exp, log: Math.log, ln: Math.log, log10: Math.log10, sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, atan2: Math.atan2, pow: Math.pow, min: Math.min, max: Math.max, floor: Math.floor, ceil: Math.ceil, round: (v, d = 0) => Math.round(v * 10 ** d) / 10 ** d, si: (c, a, b) => (c ? a : b), if: (c, a, b) => (c ? a : b), isnan: (v) => (Number.isNaN(v) ? 1 : 0), upper: (s) => String(s ?? '').toUpperCase(), lower: (s) => String(s ?? '').toLowerCase(), concat: (...a) => a.join(''), len: (s) => String(s ?? '').length, num: (s) => +String(s).replace(',', '.'), str: (v) => String(v ?? ''), substr: (s, a, b) => String(s ?? '').substr(a, b), contains: (s, t) => (String(s ?? '').toLowerCase().includes(String(t).toLowerCase()) ? 1 : 0), pi: () => Math.PI };
/**
 * Compila una expresión a una función (ctx) => valor. Variables: [campo] o nombre simple; en álgebra de mapas, alias de capas (A, B…).
 * Operadores: + - * / ^ % < > <= >= == != = <> and or not y/o; funciones: FUNCS. No usa eval sobre texto libre: cada token se valida.
 */
export function compile(src, { vars = null } = {}) {
  const toks = [], re = /\s*(?:(\d+(?:[.,]\d+)?(?:[eE][-+]?\d+)?)|(\[[^\]]+\])|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(\$?[A-Za-z_áéíóúñÁÉÍÓÚÑ][\wáéíóúñÁÉÍÓÚÑ.]*)|(<=|>=|==|!=|<>|&&|\|\||[-+*/^%(),<>=!?:]))/y;
  let m; re.lastIndex = 0; const s = String(src).trim();
  while (re.lastIndex < s.length) {
    const at = re.lastIndex; m = re.exec(s);
    if (!m || m.index !== at) throw new Error(`No entiendo la expresión cerca de «${s.slice(at, at + 12)}»`);
    toks.push(m);
  }
  const used = new Set();
  const js = toks.map((t, i) => {
    if (t[1]) return t[1].replace(',', '.');
    if (t[2]) { const n = t[2].slice(1, -1); used.add(n); return `v(${JSON.stringify(n)})`; }
    if (t[3]) return JSON.stringify(t[3].slice(1, -1));
    if (t[4]) {
      const w = t[4], lw = w.toLowerCase();
      if (lw === 'and' || lw === 'y') return '&&'; if (lw === 'or' || lw === 'o') return '||'; if (lw === 'not' || lw === 'no') return '!';
      if (lw === 'true' || lw === 'verdadero') return 'true'; if (lw === 'false' || lw === 'falso') return 'false'; if (lw === 'null' || lw === 'nulo') return 'null';
      if (lw === 'pi') return 'Math.PI';
      const next = toks[i + 1]?.[5];
      if (next === '(') { if (!FUNCS[lw]) throw new Error(`Función desconocida: ${w}`); return `F.${lw}`; }
      if (vars && !vars.includes(w)) throw new Error(`No existe «${w}». Usa: ${vars.join(', ')}`);
      used.add(w); return `v(${JSON.stringify(w)})`;
    }
    const o = t[5];
    return o === '^' ? '**' : o === '=' ? '==' : o === '<>' ? '!=' : o;
  }).join(' ');
  let fn;
  try { fn = new Function('v', 'F', `"use strict"; return (${js});`); } catch { throw new Error('Expresión incompleta o mal escrita'); }
  return { fn: (get) => fn(get, FUNCS), vars: [...used] };
}
/** Evalúa sobre una entidad: [campo], $area (ha), $longitud (m), $perimetro (m), $x, $y (lon/lat del centroide), $id. */
export function featureEvaluator(expr) {
  const c = compile(expr);
  return (f, i) => {
    let m = null, ct = null;
    const get = (n) => {
      const ln = n.toLowerCase();
      if (ln === '$area') return (m ||= measureGeom(f.geometry)).area / 1e4;
      if (ln === '$area_m2') return (m ||= measureGeom(f.geometry)).area;
      if (ln === '$longitud' || ln === '$length') return (m ||= measureGeom(f.geometry)).length;
      if (ln === '$perimetro' || ln === '$perimeter') return (m ||= measureGeom(f.geometry)).perimeter;
      if (ln === '$x' || ln === '$lon') return (ct ||= centroid(f.geometry))[0];
      if (ln === '$y' || ln === '$lat') return (ct ||= centroid(f.geometry))[1];
      if (ln === '$id') return i + 1;
      const v = f.properties?.[n];
      return v === undefined ? f.properties?.[Object.keys(f.properties || {}).find((k) => k.toLowerCase() === ln)] ?? null : v;
    };
    return c.fn(get);
  };
}

// ---------- clasificación y color ----------
export const RAMPS = {
  verde_rojo: ['#1a9850', '#91cf60', '#d9ef8b', '#fee08b', '#fc8d59', '#d73027'],
  rojo_verde: ['#d73027', '#fc8d59', '#fee08b', '#d9ef8b', '#91cf60', '#1a9850'],
  viridis: ['#440154', '#3b528b', '#21918c', '#5ec962', '#fde725'],
  terreno: ['#2b83ba', '#abdda4', '#ffffbf', '#c2a26b', '#8c510a', '#ffffff'],
  espectral: ['#9e0142', '#f46d43', '#fee08b', '#e6f598', '#66c2a5', '#5e4fa2'],
  azules: ['#f7fbff', '#c6dbef', '#6baed6', '#2171b5', '#08306b'],
  grises: ['#000000', '#ffffff'],
  calor: ['#000004', '#57106e', '#bc3754', '#f98e09', '#fcffa4'],
};
export const PALETTE = ['#e41a1c', '#377eb8', '#4daf4a', '#984ea3', '#ff7f00', '#ffff33', '#a65628', '#f781bf', '#66c2a5', '#fc8d62', '#8da0cb', '#e78ac3', '#a6d854', '#ffd92f', '#e5c494', '#b3b3b3'];
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
export function rampColor(ramp, t) {
  const c = RAMPS[ramp] || RAMPS.viridis; if (!Number.isFinite(t)) return null;
  const x = Math.max(0, Math.min(1, t)) * (c.length - 1), i = Math.min(c.length - 2, Math.floor(x)), f = x - i, a = hex(c[i]), b = hex(c[i + 1]);
  return [0, 1, 2].map((k) => Math.round(a[k] + (b[k] - a[k]) * f));
}
export const rgbHex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
/** Cortes de clase: 'quantile' | 'equal' | 'jenks'. Devuelve n+1 límites. */
export function breaks(values, n = 5, method = 'quantile') {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b); if (!v.length) return [];
  const lo = v[0], hi = v.at(-1);
  if (method === 'equal' || v.length <= n) return Array.from({ length: n + 1 }, (_, i) => lo + (hi - lo) * i / n);
  if (method === 'quantile') return Array.from({ length: n + 1 }, (_, i) => v[Math.min(v.length - 1, Math.round((v.length - 1) * i / n))]);
  // Jenks (Fisher) sobre muestra ≤ 1000 valores
  const d = v.length > 1000 ? Array.from({ length: 1000 }, (_, i) => v[Math.round(i * (v.length - 1) / 999)]) : v, N = d.length;
  const mat1 = Array.from({ length: N + 1 }, () => new Array(n + 1).fill(0)), mat2 = Array.from({ length: N + 1 }, () => new Array(n + 1).fill(Infinity));
  for (let i = 1; i <= n; i++) { mat1[1][i] = 1; mat2[1][i] = 0; }
  for (let l = 2; l <= N; l++) {
    let s1 = 0, s2 = 0, w = 0, vv = 0;
    for (let m = 1; m <= l; m++) {
      const i3 = l - m + 1, val = d[i3 - 1]; s2 += val * val; s1 += val; w++; vv = s2 - s1 * s1 / w;
      const i4 = i3 - 1;
      if (i4) for (let j = 2; j <= n; j++) if (mat2[l][j] >= vv + mat2[i4][j - 1]) { mat1[l][j] = i3; mat2[l][j] = vv + mat2[i4][j - 1]; }
    }
    mat1[l][1] = 1; mat2[l][1] = vv;
  }
  const kc = new Array(n + 1); kc[n] = d[N - 1]; kc[0] = d[0];
  let k = N; for (let j = n; j >= 2; j--) { const id = mat1[k][j] - 2; kc[j - 1] = d[Math.max(0, id)]; k = mat1[k][j] - 1; }
  return kc;
}
export const classOf = (v, br) => { if (!Number.isFinite(v) || !br.length) return -1; for (let i = 1; i < br.length; i++) if (v <= br[i]) return i - 1; return br.length - 2; };

// ---------- ráster ----------
/** Crea un ráster vacío. */
export const newRaster = (w, h, ox, oy, px, py, crs, nb = 1) => ({ w, h, ox, oy, px, py, crs, bands: Array.from({ length: nb }, () => new Float32Array(w * h).fill(NaN)), names: Array.from({ length: nb }, (_, i) => `Banda ${i + 1}`) });
/** Valor (bilineal o vecino) en coordenadas del CRS del ráster. */
export function sample(r, x, y, b = 0, bilinear = true) {
  const fx = (x - r.ox) / r.px - 0.5, fy = (r.oy - y) / r.py - 0.5, B = r.bands[b];
  if (!bilinear) { const c = Math.round(fx), rr = Math.round(fy); return c < 0 || rr < 0 || c >= r.w || rr >= r.h ? NaN : B[rr * r.w + c]; }
  const c0 = Math.floor(fx), r0 = Math.floor(fy), dx = fx - c0, dy = fy - r0;
  if (c0 < -1 || r0 < -1 || c0 >= r.w || r0 >= r.h) return NaN;
  const g = (c, rr) => B[Math.max(0, Math.min(r.h - 1, rr)) * r.w + Math.max(0, Math.min(r.w - 1, c))];
  const a = g(c0, r0), b1 = g(c0 + 1, r0), c = g(c0, r0 + 1), d = g(c0 + 1, r0 + 1);
  if ([a, b1, c, d].some(Number.isNaN)) return sample(r, x, y, b, false);
  return a * (1 - dx) * (1 - dy) + b1 * dx * (1 - dy) + c * (1 - dx) * dy + d * dx * dy;
}
export const sampleLonLat = (r, lon, lat, b = 0) => { const [x, y] = transform(lon, lat, 4326, r.crs || 4326); return sample(r, x, y, b); };
/** Remuestrea src sobre la cuadrícula de ref (reproyectando si hace falta). */
export function resampleTo(src, ref) {
  const out = newRaster(ref.w, ref.h, ref.ox, ref.oy, ref.px, ref.py, ref.crs, src.bands.length);
  const same = (src.crs || 4326) === (ref.crs || 4326);
  for (let r = 0; r < ref.h; r++) for (let c = 0; c < ref.w; c++) {
    let x = ref.ox + (c + 0.5) * ref.px, y = ref.oy - (r + 0.5) * ref.py;
    if (!same) [x, y] = transform(x, y, ref.crs || 4326, src.crs || 4326);
    for (let b = 0; b < src.bands.length; b++) out.bands[b][r * ref.w + c] = sample(src, x, y, b);
  }
  out.names = src.names.slice();
  return out;
}
/** Álgebra de mapas: rasters = { A: ráster, B: … } (el primero fija la cuadrícula); A.2 = banda 2. */
export function mapAlgebra(expr, rasters) {
  const keys = Object.keys(rasters), ref = rasters[keys[0]];
  const vars = keys.flatMap((k) => [k, ...rasters[k].bands.map((_, i) => `${k}.${i + 1}`)]);
  const c = compile(expr, { vars });
  const grids = Object.fromEntries(keys.map((k, i) => [k, i === 0 ? ref : resampleTo(rasters[k], ref)]));
  const out = newRaster(ref.w, ref.h, ref.ox, ref.oy, ref.px, ref.py, ref.crs), O = out.bands[0];
  for (let i = 0; i < ref.w * ref.h; i++) {
    const v = c.fn((n) => { const [k, b] = n.split('.'); return grids[k].bands[b ? +b - 1 : 0][i]; });
    O[i] = typeof v === 'boolean' ? +v : Number.isFinite(v) ? v : NaN;
  }
  out.names = [expr];
  return out;
}
/** Tamaño de celda en m (para rásteres en grados usa la latitud del centro). */
function cellM(r) {
  if ((r.crs || 4326) === 4326 || r.crs === 4686 || r.crs === 4218) {
    const lat = r.oy - r.h * r.py / 2, lon = r.ox + r.w * r.px / 2;
    return [geodesic(lon, lat, lon + r.px, lat).dist, geodesic(lon, lat, lon, lat + r.py).dist];
  }
  const [lon, lat] = toWGS(r.ox + r.w * r.px / 2, r.oy - r.h * r.py / 2, r.crs), k = scaleFactor(lon, lat, r.crs);
  return [r.px / k, r.py / k];
}
/** Pendiente (° o %), orientación (°) y sombreado (Horn 1981, como ArcGIS). */
export function terrain(dem, what = 'slope', { z = 1, az = 315, alt = 45, percent = false } = {}) {
  const [dx, dy] = cellM(dem), { w, h } = dem, E = dem.bands[0];
  const out = newRaster(w, h, dem.ox, dem.oy, dem.px, dem.py, dem.crs), O = out.bands[0];
  const zr = (90 - alt) * Math.PI / 180, ar = (360 - az + 90) * Math.PI / 180;
  const g = (c, r) => E[Math.max(0, Math.min(h - 1, r)) * w + Math.max(0, Math.min(w - 1, c))];
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    const e0 = E[r * w + c]; if (Number.isNaN(e0)) continue;
    const v = (cc, rr) => { const q = g(cc, rr); return Number.isNaN(q) ? e0 : q; };
    const a = v(c - 1, r - 1), b = v(c, r - 1), cc = v(c + 1, r - 1), d = v(c - 1, r), f = v(c + 1, r), gg = v(c - 1, r + 1), hh = v(c, r + 1), ii = v(c + 1, r + 1);
    const dzdx = ((cc + 2 * f + ii) - (a + 2 * d + gg)) / (8 * dx) * z, dzdy = ((gg + 2 * hh + ii) - (a + 2 * b + cc)) / (8 * dy) * z;
    const sl = Math.atan(Math.hypot(dzdx, dzdy));
    let asp = Math.atan2(dzdy, -dzdx);
    if (what === 'slope') O[r * w + c] = percent ? Math.tan(sl) * 100 : sl * 180 / Math.PI;
    else if (what === 'aspect') { let deg = 57.29578 * Math.atan2(dzdy, -dzdx); deg = deg < 0 ? 90 - deg : deg > 90 ? 360 - deg + 90 : 90 - deg; O[r * w + c] = dzdx === 0 && dzdy === 0 ? -1 : deg; }
    else { if (asp < 0) asp += 2 * Math.PI; O[r * w + c] = Math.max(0, 255 * (Math.cos(zr) * Math.cos(sl) + Math.sin(zr) * Math.sin(sl) * Math.cos(ar - asp))); }
  }
  out.names = [{ slope: percent ? 'Pendiente (%)' : 'Pendiente (°)', aspect: 'Orientación (°)', hillshade: 'Sombreado' }[what]];
  return out;
}
/** Reclasificar: tabla [[desde, hasta, nuevo]] (desde < v ≤ hasta). */
export function reclassify(r, table, band = 0) {
  const out = newRaster(r.w, r.h, r.ox, r.oy, r.px, r.py, r.crs), I = r.bands[band], O = out.bands[0];
  for (let i = 0; i < I.length; i++) { const v = I[i]; if (Number.isNaN(v)) continue; const t = table.find(([a, b]) => v > a && v <= b) || (v === table[0]?.[0] ? table[0] : null); O[i] = t ? t[2] : NaN; }
  out.names = ['Reclasificado'];
  return out;
}
/** Estadísticas de un arreglo. */
export function stats(arr) {
  const v = []; for (const x of arr) if (Number.isFinite(x)) v.push(x);
  if (!v.length) return { n: 0 };
  v.sort((a, b) => a - b);
  const n = v.length, mean = v.reduce((a, b) => a + b, 0) / n, sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1));
  const q = (p) => v[Math.min(n - 1, Math.max(0, Math.round(p * (n - 1))))];
  return { n, min: v[0], max: v[n - 1], mean, sd, cv: mean ? sd / Math.abs(mean) * 100 : 0, sum: mean * n, p2: q(0.02), p25: q(0.25), median: q(0.5), p75: q(0.75), p98: q(0.98) };
}
/** Estadística zonal: por cada polígono, celdas del ráster cuyo centro cae dentro. */
export function zonalStats(r, polys, band = 0) {
  const [cx, cy] = cellM(r), cellHa = cx * cy / 1e4;
  return polys.map((f) => {
    const g = transformGeom(f.geometry, 4326, r.crs || 4326), pts = flatPts(g);
    const b = pts.reduce((a, p) => [Math.min(a[0], p[0]), Math.min(a[1], p[1]), Math.max(a[2], p[0]), Math.max(a[3], p[1])], [Infinity, Infinity, -Infinity, -Infinity]);
    const c0 = Math.max(0, Math.floor((b[0] - r.ox) / r.px)), c1 = Math.min(r.w - 1, Math.ceil((b[2] - r.ox) / r.px)), r0 = Math.max(0, Math.floor((r.oy - b[3]) / r.py)), r1 = Math.min(r.h - 1, Math.ceil((r.oy - b[1]) / r.py));
    const vals = [];
    for (let rr = r0; rr <= r1; rr++) for (let c = c0; c <= c1; c++) { const x = r.ox + (c + 0.5) * r.px, y = r.oy - (rr + 0.5) * r.py; if (pointInGeom([x, y], g)) vals.push(r.bands[band][rr * r.w + c]); }
    const s = stats(vals);
    return { ...f, properties: { ...f.properties, z_n: s.n, z_min: s.min, z_max: s.max, z_media: s.mean, z_de: s.sd, z_suma: s.sum, z_area_ha: +(s.n * cellHa).toFixed(4) } };
  });
}
/** Perfil sobre ráster a lo largo de una línea lon/lat: [{ d (m), z, lon, lat }]. */
export function profile(r, line, n = 200, band = 0) {
  const seg = []; let tot = 0;
  for (let i = 1; i < line.length; i++) { const d = geodesic(line[i - 1][0], line[i - 1][1], line[i][0], line[i][1]).dist; seg.push(d); tot += d; }
  const out = [];
  for (let k = 0; k <= n; k++) {
    let t = tot * k / n, i = 0; while (i < seg.length - 1 && t > seg[i]) { t -= seg[i]; i++; }
    const f = seg[i] ? t / seg[i] : 0, a = line[i], b = line[i + 1] || a;
    const lon = a[0] + (b[0] - a[0]) * f, lat = a[1] + (b[1] - a[1]) * f;
    out.push({ d: tot * k / n, z: r ? sampleLonLat(r, lon, lat, band) : NaN, lon, lat });
  }
  return out;
}

// ---------- interpolación ----------
/** Prepara puntos (lon/lat + valor) en un CRS métrico y la cuadrícula de salida. */
function prep(features, field, cell, maskFeatures) {
  const pts = features.filter((f) => f.geometry?.type === 'Point' && Number.isFinite(+f.properties?.[field]) && f.properties[field] !== '' && f.properties[field] !== null);
  if (pts.length < 3) throw new Error('Se necesitan al menos 3 puntos con valor en ese campo');
  const ctx = metricCtx(maskFeatures?.length ? [...pts, ...maskFeatures] : pts);
  const P = pts.map((f) => { const [x, y] = transform(f.geometry.coordinates[0], f.geometry.coordinates[1], 4326, ctx.crs); return [x, y, +f.properties[field]]; });
  let b;
  const maskM = maskFeatures?.length ? maskFeatures.map((f) => ctx.toM(f.geometry)) : null;
  if (maskM) { const all = maskM.flatMap(flatPts); b = [Math.min(...all.map((p) => p[0])), Math.min(...all.map((p) => p[1])), Math.max(...all.map((p) => p[0])), Math.max(...all.map((p) => p[1]))]; }
  else { b = [Math.min(...P.map((p) => p[0])), Math.min(...P.map((p) => p[1])), Math.max(...P.map((p) => p[0])), Math.max(...P.map((p) => p[1]))]; const pad = Math.max(b[2] - b[0], b[3] - b[1]) * 0.05; b = [b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad]; }
  const cg = cell * ctx.k;
  let w = Math.ceil((b[2] - b[0]) / cg), h = Math.ceil((b[3] - b[1]) / cg);
  if (w * h > 1.5e6) throw new Error(`La malla quedaría de ${w}×${h} celdas: sube el tamaño de celda`);
  w = Math.max(2, w); h = Math.max(2, h);
  const r = newRaster(w, h, b[0], b[3], cg, cg, ctx.crs, 1);
  const inMask = maskM ? (x, y) => maskM.some((g) => pointInGeom([x, y], g)) : () => true;
  return { P, r, inMask };
}
function nearest(P, x, y, k) {
  if (P.length <= k) return P.map((p) => [p, (p[0] - x) ** 2 + (p[1] - y) ** 2]);
  const d = P.map((p) => [p, (p[0] - x) ** 2 + (p[1] - y) ** 2]); d.sort((a, b) => a[1] - b[1]); return d.slice(0, k);
}
const idwAt = (P, x, y, power, k, skip) => {
  let sw = 0, sv = 0;
  for (const [p, d2] of nearest(skip ? P.filter((q) => q !== skip) : P, x, y, k)) { if (d2 < 1e-12) return p[2]; const w = 1 / d2 ** (power / 2); sw += w; sv += w * p[2]; }
  return sv / sw;
};
/** IDW: potencia p, vecinos k. Devuelve { raster, cv: { rmse, me } } (validación cruzada dejando uno fuera). */
export function idw(features, field, { cell = 5, power = 2, k = 12, mask } = {}) {
  const { P, r, inMask } = prep(features, field, cell, mask), O = r.bands[0];
  for (let i = 0; i < r.h; i++) for (let j = 0; j < r.w; j++) { const x = r.ox + (j + 0.5) * r.px, y = r.oy - (i + 0.5) * r.py; if (inMask(x, y)) O[i * r.w + j] = idwAt(P, x, y, power, k); }
  const err = P.map((p) => idwAt(P, p[0], p[1], power, k, p) - p[2]);
  r.names = [`IDW ${field}`];
  return { raster: r, cv: { rmse: Math.sqrt(err.reduce((a, e) => a + e * e, 0) / err.length), me: err.reduce((a, e) => a + e, 0) / err.length, n: P.length } };
}
const MODELS = {
  esferico: (h, c0, c, a) => (h === 0 ? 0 : h >= a ? c0 + c : c0 + c * (1.5 * h / a - 0.5 * (h / a) ** 3)),
  exponencial: (h, c0, c, a) => (h === 0 ? 0 : c0 + c * (1 - Math.exp(-3 * h / a))),
  gaussiano: (h, c0, c, a) => (h === 0 ? 0 : c0 + c * (1 - Math.exp(-3 * (h / a) ** 2))),
};
/** Semivariograma experimental y ajuste por mínimos cuadrados ponderados (nugget, meseta parcial, rango). */
export function variogram(P, model = 'esferico', nLags = 12) {
  let maxD = 0; for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) maxD = Math.max(maxD, Math.hypot(P[i][0] - P[j][0], P[i][1] - P[j][1]));
  const lag = maxD / 2 / nLags, bins = Array.from({ length: nLags }, () => [0, 0, 0]);
  for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) {
    const d = Math.hypot(P[i][0] - P[j][0], P[i][1] - P[j][1]), k = Math.floor(d / lag); if (k >= nLags) continue;
    bins[k][0] += d; bins[k][1] += (P[i][2] - P[j][2]) ** 2 / 2; bins[k][2]++;
  }
  const emp = bins.filter((b) => b[2] > 0).map((b) => ({ h: b[0] / b[2], g: b[1] / b[2], n: b[2] }));
  const varT = (() => { const m = P.reduce((a, p) => a + p[2], 0) / P.length; return P.reduce((a, p) => a + (p[2] - m) ** 2, 0) / Math.max(1, P.length - 1); })();
  const f = MODELS[model]; let best = { sse: Infinity, c0: 0, c: varT, a: maxD / 3 };
  if (emp.length >= 3) for (let s = 1; s <= 60; s++) {
    const a = maxD / 2 * s / 40;
    // para un rango fijo el modelo es lineal en (c0, c): γ = c0 + c·u(h)
    const u = emp.map((e) => f(e.h, 0, 1, a)), w = emp.map((e) => e.n);
    let S = 0, Su = 0, Suu = 0, Sg = 0, Sug = 0;
    emp.forEach((e, i) => { S += w[i]; Su += w[i] * u[i]; Suu += w[i] * u[i] * u[i]; Sg += w[i] * e.g; Sug += w[i] * u[i] * e.g; });
    const det = S * Suu - Su * Su; let c0 = det ? (Sg * Suu - Su * Sug) / det : 0, c = det ? (S * Sug - Su * Sg) / det : varT;
    if (c0 < 0) { c0 = 0; c = Suu ? Sug / Suu : varT; } if (c < 0) { c = 0; c0 = Sg / S; }
    const sse = emp.reduce((acc, e, i) => acc + w[i] * (e.g - (c0 + c * u[i])) ** 2, 0);
    if (sse < best.sse) best = { sse, c0, c, a };
  }
  return { model, nugget: best.c0, psill: best.c, range: best.a, emp, gamma: (h) => f(h, best.c0, best.c, best.a) };
}
function solve(A, b) { // Gauss con pivoteo parcial
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  const x = new Array(n); for (let r = n - 1; r >= 0; r--) { let s = M[r][n]; for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k]; x[r] = s / M[r][r]; } return x;
}
function okAt(P, vg, x, y, k, skip) {
  const nb = nearest(skip ? P.filter((q) => q !== skip) : P, x, y, k).map((a) => a[0]), n = nb.length;
  const A = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: n + 1 }, (_, j) => (i === n || j === n ? (i === n && j === n ? 0 : 1) : vg.gamma(Math.hypot(nb[i][0] - nb[j][0], nb[i][1] - nb[j][1])))));
  const b = [...nb.map((p) => vg.gamma(Math.hypot(p[0] - x, p[1] - y))), 1];
  const w = solve(A, b); if (!w) return [NaN, NaN];
  let z = 0, v = 0; for (let i = 0; i < n; i++) { z += w[i] * nb[i][2]; v += w[i] * b[i]; }
  return [z, v + w[n]];
}
/** Kriging ordinario con variograma ajustado. Banda 1 = predicción, banda 2 = varianza de kriging. */
export function kriging(features, field, { cell = 5, model = 'esferico', k = 16, mask } = {}) {
  const { P, r, inMask } = prep(features, field, cell, mask), vg = variogram(P, model);
  r.bands.push(new Float32Array(r.w * r.h).fill(NaN));
  const [Z, V] = r.bands;
  for (let i = 0; i < r.h; i++) for (let j = 0; j < r.w; j++) { const x = r.ox + (j + 0.5) * r.px, y = r.oy - (i + 0.5) * r.py; if (!inMask(x, y)) continue; const [z, v] = okAt(P, vg, x, y, k); Z[i * r.w + j] = z; V[i * r.w + j] = v; }
  const err = P.map((p) => okAt(P, vg, p[0], p[1], k, p)[0] - p[2]);
  r.names = [`Kriging ${field}`, 'Varianza'];
  return { raster: r, variogram: vg, cv: { rmse: Math.sqrt(err.reduce((a, e) => a + e * e, 0) / err.length), me: err.reduce((a, e) => a + e, 0) / err.length, n: P.length } };
}

/** Ráster → polígonos por clase (vectorizar), útil para zonas de manejo. Une celdas contiguas por filas. */
export function rasterToPolygons(r, band = 0) {
  const out = new Map(), B = r.bands[band];
  for (let i = 0; i < r.h; i++) {
    let j = 0;
    while (j < r.w) {
      const v = B[i * r.w + j]; if (Number.isNaN(v)) { j++; continue; }
      let e = j; while (e + 1 < r.w && B[i * r.w + e + 1] === v) e++;
      const x0 = r.ox + j * r.px, x1 = r.ox + (e + 1) * r.px, y0 = r.oy - i * r.py, y1 = r.oy - (i + 1) * r.py;
      if (!out.has(v)) out.set(v, []);
      out.get(v).push([[[x0, y1], [x1, y1], [x1, y0], [x0, y0], [x0, y1]]]);
      j = e + 1;
    }
  }
  return out; // Map valor → lista de rectángulos (en CRS del ráster); el llamador los disuelve
}

export { featuresBBox };

/** Ráster clasificado → polígonos por valor, disueltos en la malla de píxeles (coordenadas enteras: sin rendijas
 *  entre filas) y luego llevados a WGS84. Devuelve features {valor, area_ha}. */
export function rasterToFeatures(r, band = 0) {
  const groups = new Map(), B = r.bands[band];
  for (let i = 0; i < r.h; i++) {
    let j = 0;
    while (j < r.w) {
      const v = B[i * r.w + j]; if (Number.isNaN(v)) { j++; continue; }
      let e = j; while (e + 1 < r.w && B[i * r.w + e + 1] === v) e++;
      if (!groups.has(v)) groups.set(v, []);
      groups.get(v).push([[[j, i + 1], [e + 1, i + 1], [e + 1, i], [j, i], [j, i + 1]]]);
      j = e + 1;
    }
  }
  if (groups.size > 50) throw new Error(`El ráster tiene ${groups.size} valores distintos: reclasifícalo primero`);
  const out = [];
  for (const [v, rects] of [...groups].sort((a, b) => a[0] - b[0])) {
    const mp = unionAll(rects); if (!mp?.length) continue;
    const coords = mp.map((poly) => poly.map((ring) => ring.map(([c, rr]) => [r.ox + c * r.px, r.oy - rr * r.py])));
    let g = coords.length === 1 ? { type: 'Polygon', coordinates: coords[0] } : { type: 'MultiPolygon', coordinates: coords };
    if ((r.crs || 4326) !== 4326) g = transformGeom(g, r.crs, 4326);
    out.push({ type: 'Feature', geometry: g, properties: { valor: v, area_ha: +(measureGeom(g).area / 1e4).toFixed(4) } });
  }
  return out;
}

/** Curvas de nivel (marching squares sobre los centros de celda). Devuelve una entidad MultiLineString por cota,
 *  en WGS84, con {cota, tipo: 'índice'|'intermedia'}. `cada` = equidistancia; `indice` = cada cuántas va una índice. */
export function contours(r, cada = 5, { band = 0, indice = 5, maxNiveles = 400 } = {}) {
  const Z = r.bands[band], { w, h } = r; const s = stats(Z); if (!s.n || !(cada > 0)) return [];
  let z0 = Math.ceil(s.min / cada) * cada; const z1 = Math.floor(s.max / cada) * cada;
  if ((z1 - z0) / cada > maxNiveles) throw new Error(`Equidistancia muy pequeña: saldrían ${Math.round((z1 - z0) / cada)} curvas (desnivel ${fmtN(s.max - s.min)} m). Usa una mayor.`);
  const X = (c) => r.ox + (c + 0.5) * r.px, Y = (rr) => r.oy - (rr + 0.5) * r.py, out = [];
  for (let L0 = z0; L0 <= z1 + 1e-9; L0 += cada) {
    const segs = [], L = L0 + cada * 1e-6; // desplazamiento mínimo: evita vértices exactamente en la cota (segmentos nulos)
    for (let i = 0; i < h - 1; i++) for (let j = 0; j < w - 1; j++) {
      const a = Z[i * w + j], b = Z[i * w + j + 1], c = Z[(i + 1) * w + j + 1], d = Z[(i + 1) * w + j];
      if (!(Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c) && Number.isFinite(d))) continue;
      const k = (a >= L ? 8 : 0) | (b >= L ? 4 : 0) | (c >= L ? 2 : 0) | (d >= L ? 1 : 0); if (k === 0 || k === 15) continue;
      const t = (p, q) => (q === p ? 0.5 : (L - p) / (q - p));
      const T = [X(j + t(a, b)), Y(i)], R = [X(j + 1), Y(i + t(b, c))], B = [X(j + t(d, c)), Y(i + 1)], Lf = [X(j), Y(i + t(a, d))];
      const ctr = (a + b + c + d) / 4 >= L;
      const tab = { 1: [[Lf, B]], 2: [[B, R]], 3: [[Lf, R]], 4: [[T, R]], 5: ctr ? [[Lf, T], [B, R]] : [[Lf, B], [T, R]], 6: [[T, B]], 7: [[Lf, T]], 8: [[Lf, T]], 9: [[T, B]], 10: ctr ? [[T, R], [Lf, B]] : [[Lf, T], [B, R]], 11: [[T, R]], 12: [[Lf, R]], 13: [[B, R]], 14: [[Lf, B]] }[k];
      for (const sg of tab) segs.push(sg);
    }
    if (!segs.length) continue;
    const lines = joinSegs(segs);
    let g = { type: 'MultiLineString', coordinates: lines };
    if ((r.crs || 4326) !== 4326) g = transformGeom(g, r.crs, 4326);
    const cota = +L0.toFixed(6);
    out.push({ type: 'Feature', geometry: g, properties: { cota, tipo: Math.round(cota / cada) % indice === 0 ? 'índice' : 'intermedia' } });
  }
  return out;
}
const fmtN = (v) => Math.round(v);
function joinSegs(segs) {
  const key = (p) => p[0].toFixed(9) + ',' + p[1].toFixed(9), ends = new Map(), used = new Uint8Array(segs.length), lines = [];
  segs.forEach((s, i) => { for (const e of [0, 1]) { const kk = key(s[e]); (ends.get(kk) || ends.set(kk, []).get(kk)).push(i); } });
  const next = (p, skip) => (ends.get(key(p)) || []).find((i) => !used[i] && i !== skip);
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue; used[i] = 1; const line = [segs[i][0], segs[i][1]];
    for (const dir of [1, 0]) {
      for (;;) {
        const tip = dir ? line[line.length - 1] : line[0], n = next(tip, -1); if (n === undefined) break; used[n] = 1;
        const s = segs[n], other = key(s[0]) === key(tip) ? s[1] : s[0];
        if (dir) line.push(other); else line.unshift(other);
      }
    }
    lines.push(line);
  }
  return lines;
}
