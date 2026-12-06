// Zonas de manejo sobre una malla (píxeles de satélite o celdas del mapa de rendimiento):
// suavizado, clasificación por cuantiles, estadísticas, polígonos, puntos de muestreo y prescripción de dosis variable.
import { quantile } from './calc.js';

/** Tamaño real de la celda en m (la malla está alineada a lat/lon). */
export function cellSize(g) {
  const [[s, w], [n, e]] = g.bounds, lat = (s + n) / 2 * Math.PI / 180;
  return { dx: (e - w) * 111320 * Math.cos(lat) / g.w, dy: (n - s) * 110574 / g.h };
}
export const cellLatLon = (g, i, j) => { const [[s, w], [n, e]] = g.bounds; return { lat: n - (j + 0.5) / g.h * (n - s), lon: w + (i + 0.5) / g.w * (e - w) }; };

/** Media móvil 3×3 que ignora celdas sin dato (quita el «sal y pimienta» de 10 m). */
export function smooth(g, vals) {
  const out = new Float32Array(vals.length);
  for (let j = 0; j < g.h; j++) for (let i = 0; i < g.w; i++) {
    const k = j * g.w + i; if (!Number.isFinite(vals[k])) { out[k] = NaN; continue; }
    let s = 0, n = 0;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const x = i + a, y = j + b; if (x < 0 || y < 0 || x >= g.w || y >= g.h) continue; const v = vals[y * g.w + x]; if (Number.isFinite(v)) { s += v; n++; } }
    out[k] = s / n;
  }
  return out;
}

/** Clases por cuantiles (k = 3: baja, media, alta) + filtro de mayoría 3×3. Devuelve cls (−1 = sin dato) y los cortes. */
export function classify(g, vals, k = 3) {
  const v = [...vals].filter(Number.isFinite).sort((a, b) => a - b);
  const breaks = Array.from({ length: k - 1 }, (_, i) => quantile(v, (i + 1) / k));
  const cls = new Int8Array(vals.length).fill(-1);
  vals.forEach((x, i) => { if (Number.isFinite(x)) { let c = 0; while (c < breaks.length && x >= breaks[c]) c++; cls[i] = c; } });
  const out = Int8Array.from(cls);
  for (let j = 0; j < g.h; j++) for (let i = 0; i < g.w; i++) {
    const kk = j * g.w + i; if (cls[kk] < 0) continue;
    const cnt = new Array(k).fill(0);
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const x = i + a, y = j + b; if (x < 0 || y < 0 || x >= g.w || y >= g.h) continue; const c = cls[y * g.w + x]; if (c >= 0) cnt[c]++; }
    const best = cnt.indexOf(Math.max(...cnt)); if (cnt[best] >= 5) out[kk] = best;
  }
  return { cls: out, breaks };
}

/** Área y media por zona. */
export function zoneStats(g, vals, cls, k = 3) {
  const { dx, dy } = cellSize(g), a = dx * dy;
  const z = Array.from({ length: k }, (_, c) => ({ z: c, n: 0, sum: 0 }));
  cls.forEach((c, i) => { if (c >= 0) { z[c].n++; if (Number.isFinite(vals?.[i])) z[c].sum += vals[i]; } });
  const tot = z.reduce((s, x) => s + x.n, 0);
  return z.map((x) => ({ z: x.z, ha: x.n * a / 1e4, pct: tot ? x.n / tot * 100 : 0, mean: x.n ? x.sum / x.n : NaN }));
}

/** Polígonos rectangulares por zona (tramos de la misma clase en cada fila) para exportar a SIG. */
export function zonePolygons(g, cls) {
  const [[s, w], [n, e]] = g.bounds, X = (i) => w + i / g.w * (e - w), Y = (j) => n - j / g.h * (n - s), out = [];
  for (let j = 0; j < g.h; j++) {
    let i = 0;
    while (i < g.w) {
      const c = cls[j * g.w + i]; if (c < 0) { i++; continue; }
      let i2 = i; while (i2 + 1 < g.w && cls[j * g.w + i2 + 1] === c) i2++;
      out.push({ z: c, pts: [{ lat: Y(j), lon: X(i) }, { lat: Y(j), lon: X(i2 + 1) }, { lat: Y(j + 1), lon: X(i2 + 1) }, { lat: Y(j + 1), lon: X(i) }] });
      i = i2 + 1;
    }
  }
  return out;
}

/**
 * Puntos de muestreo representativos: en cada zona, celdas lo más lejos posible del borde de la zona
 * (transformada de distancia en 8 vecinos) y separadas entre sí al menos minSepM.
 */
export function samplePoints(g, cls, perZone = 3, minSepM = 30, k = 3) {
  const D = new Float32Array(cls.length).fill(Infinity), { dx, dy } = cellSize(g), dd = Math.hypot(dx, dy);
  for (let j = 0; j < g.h; j++) for (let i = 0; i < g.w; i++) {
    const c = cls[j * g.w + i]; if (c < 0) { D[j * g.w + i] = 0; continue; }
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const x = i + a, y = j + b; if (x < 0 || y < 0 || x >= g.w || y >= g.h || cls[y * g.w + x] !== c) { D[j * g.w + i] = 0; } }
  }
  const pass = (rev) => { // chamfer
    for (let jj = 0; jj < g.h; jj++) for (let ii = 0; ii < g.w; ii++) {
      const j = rev ? g.h - 1 - jj : jj, i = rev ? g.w - 1 - ii : ii, s = rev ? 1 : -1, kk = j * g.w + i;
      if (D[kk] === 0) continue;
      const nb = [[s, 0, dx], [0, s, dy], [s, s, dd], [-s, s, dd]];
      for (const [a, b, d] of nb) { const x = i + a, y = j + b; if (x >= 0 && y >= 0 && x < g.w && y < g.h) D[kk] = Math.min(D[kk], D[y * g.w + x] + d); }
    }
  };
  pass(false); pass(true);
  const out = [];
  for (let c = 0; c < k; c++) {
    const cand = []; cls.forEach((z, i) => { if (z === c) cand.push(i); });
    cand.sort((a, b) => D[b] - D[a]);
    const chosen = [];
    for (const i of cand) {
      if (chosen.length >= perZone) break;
      const p = { i: i % g.w, j: Math.floor(i / g.w) };
      if (chosen.every((q) => Math.hypot((q.i - p.i) * dx, (q.j - p.j) * dy) >= minSepM)) chosen.push(p);
    }
    chosen.forEach((p, n) => out.push({ z: c, n: n + 1, edgeM: D[p.j * g.w + p.i], ...cellLatLon(g, p.i, p.j) }));
  }
  return out;
}

/** Dibuja la malla en un canvas y devuelve un dataURL para L.imageOverlay. */
export function gridImage(g, color) {
  const cv = document.createElement('canvas'); cv.width = g.w; cv.height = g.h;
  const ctx = cv.getContext('2d'), im = ctx.createImageData(g.w, g.h);
  for (let k = 0; k < g.w * g.h; k++) { const c = color(k); if (!c) continue; im.data[k * 4] = c[0]; im.data[k * 4 + 1] = c[1]; im.data[k * 4 + 2] = c[2]; im.data[k * 4 + 3] = c[3] ?? 255; }
  ctx.putImageData(im, 0, 0); return cv.toDataURL('image/png');
}
/** Rampa café → amarillo → verde (0..1). */
export function vegRamp(f) {
  f = Math.max(0, Math.min(1, f));
  const st = [[0, [140, 81, 10]], [0.3, [216, 179, 101]], [0.5, [246, 232, 128]], [0.7, [145, 207, 96]], [1, [26, 120, 52]]];
  for (let i = 1; i < st.length; i++) if (f <= st[i][0]) { const [a, ca] = st[i - 1], [b, cb] = st[i], t = (f - a) / (b - a); return ca.map((v, k) => Math.round(v + t * (cb[k] - v))); }
  return st.at(-1)[1];
}
/** Divergente rojo ↔ blanco ↔ verde para diferencias (−1..1). */
export function divRamp(f) { f = Math.max(-1, Math.min(1, f)); return f < 0 ? [215, Math.round(255 + f * 207), Math.round(255 + f * 207)] : [Math.round(255 - f * 229), Math.round(255 - f * 135), Math.round(255 - f * 203)]; }
export const ZONE_COLORS = [[215, 48, 39], [254, 224, 139], [26, 152, 80]];
export const ZONE_NAMES = ['Baja', 'Media', 'Alta'];

/**
 * Prescripción por zonas.
 * ahorro: baja −pLow % (media y alta a la dosis base) · optimizar: baja −pLow %, alta +pHigh % · manual: dosis por zona.
 * Para siembra o fertilización la lógica suele ser «más donde el cultivo responde»; para enmiendas correctivas (cal) puede ser la inversa.
 */
export function prescribe(zones, { base, strategy = 'optimizar', pLow = 10, pHigh = 10, manual = [], invert = false }) {
  return zones.map((z) => {
    let r = base;
    if (strategy === 'manual') r = manual[z.z] ?? base;
    else {
      const low = invert ? 2 : 0, high = invert ? 0 : 2;
      if (z.z === low) r = base * (1 - pLow / 100);
      if (strategy === 'optimizar' && z.z === high) r = base * (1 + pHigh / 100);
    }
    return { ...z, rate: r };
  });
}
/**
 * Potencial de dosis variable (estimación simple, no reemplaza un ensayo):
 * contraste = (media zona alta − media zona baja) / media del lote; área tratable = % en zonas baja + alta.
 * Puntaje = contraste × fracción tratable, normalizado: < 10 bajo, 10–25 medio, > 25 alto.
 */
export function vraPotential(zones) {
  const tot = zones.reduce((s, z) => s + z.ha, 0); if (!tot) return null;
  const mean = zones.reduce((s, z) => s + z.mean * z.ha, 0) / tot;
  const contrast = mean ? Math.abs(zones[2].mean - zones[0].mean) / Math.abs(mean) * 100 : 0;
  const treat = (zones[0].ha + zones[2].ha) / tot * 100;
  const score = contrast * treat / 100;
  return { contrast, treat, score, label: score > 25 ? 'Alto' : score > 10 ? 'Medio' : 'Bajo' };
}
/** Economía: costo con dosis fija vs variable y beneficio por rendimiento esperado en la zona alta. */
export function vraEconomics(rx, { base, price, yieldT = 0, cropPrice = 0, respPct = 0 }) {
  const flat = rx.reduce((s, z) => s + z.ha * base, 0) * price;
  const vra = rx.reduce((s, z) => s + z.ha * z.rate, 0) * price;
  const hi = rx.find((z) => z.z === 2 && z.rate > base);
  const gain = hi ? hi.ha * yieldT * respPct / 100 * cropPrice : 0;
  const ha = rx.reduce((s, z) => s + z.ha, 0);
  return { flat, vra, saving: flat - vra, gain, net: flat - vra + gain, perHa: ha ? (flat - vra + gain) / ha : 0, product: rx.reduce((s, z) => s + z.ha * z.rate, 0) };
}

/** Serializa la malla de clases para guardarla (texto compacto: '0','1','2' o '.'). */
export const packCls = (cls) => Array.from(cls, (c) => (c < 0 ? '.' : String(c))).join('');
export const unpackCls = (s) => Int8Array.from(s, (ch) => (ch === '.' ? -1 : +ch));
