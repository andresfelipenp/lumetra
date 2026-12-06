// Fórmulas de ingeniería (SI). Mismas que la app iOS; fuentes en cada bloque.

export const Allometry = {
  /** Chave et al. (2014): AGB[kg] = 0,0673·(ρ·D²·H)^0,976 · D cm, H m, ρ g/cm³ */
  chave2014(D, H, rho) { return D > 0 && H > 0 && rho > 0 ? 0.0673 * Math.pow(rho * D * D * H, 0.976) : 0; },
  /** Potencial propia: AGB[kg] = a·D^b */
  power(D, a, b) { return D > 0 ? a * Math.pow(D, b) : 0; },
  agb(eq, D, H, rho, a, b) { return eq === 'potencia' ? this.power(D, a, b) : this.chave2014(D, H, rho); },
  /** CO₂[kg] = AGB·(1 + R:S)·FC·44/12 */
  co2(agb, rs, fc) { return agb * (1 + rs) * fc * 44 / 12; },
};

export const Hydraulics = {
  /** Área, perímetro mojado y ancho superficial para un nivel de agua wl sobre el perfil [{s,z}]. */
  analyze(p, wl) {
    const r = { area: 0, wettedPerimeter: 0, topWidth: 0, maxDepth: 0 };
    for (let i = 0; i < p.length - 1; i++) {
      const { s: s1, z: z1 } = p[i], { s: s2, z: z2 } = p[i + 1];
      const h1 = wl - z1, h2 = wl - z2, ds = s2 - s1, L = Math.hypot(ds, z2 - z1);
      r.maxDepth = Math.max(r.maxDepth, h1, h2);
      if (h1 <= 0 && h2 <= 0) continue;
      if (h1 > 0 && h2 > 0) { r.area += (h1 + h2) / 2 * ds; r.wettedPerimeter += L; r.topWidth += ds; }
      else { const hp = Math.max(h1, h2), hn = Math.min(h1, h2), f = hp / (hp - hn); r.area += hp / 2 * f * ds; r.wettedPerimeter += f * L; r.topWidth += f * ds; }
    }
    return r;
  },
  /** Manning (SI): Q = (1/n)·A·R^(2/3)·S^(1/2) [m³/s] */
  manning(A, R, S, n) { return A > 0 && R > 0 && S > 0 && n > 0 ? A * Math.pow(R, 2 / 3) * Math.sqrt(S) / n : 0; },
  trapezoid(b, z, y) {
    const area = (b + z * y) * y, wp = b + 2 * y * Math.sqrt(1 + z * z);
    return { area, wettedPerimeter: wp, topWidth: b + 2 * z * y, maxDepth: y };
  },
  /** Tirante normal por bisección para un caudal Q en sección trapezoidal. */
  normalDepth(Q, b, z, S, n) {
    if (!(Q > 0 && S > 0 && n > 0)) return 0;
    let lo = 1e-4, hi = 20;
    for (let i = 0; i < 80; i++) {
      const y = (lo + hi) / 2, t = this.trapezoid(b, z, y);
      const q = this.manning(t.area, t.area / t.wettedPerimeter, S, n);
      if (q > Q) hi = y; else lo = y;
    }
    return (lo + hi) / 2;
  },
  /** Número de Froude F = V / √(g·A/T) */
  froude(V, A, T) { return A > 0 && T > 0 ? V / Math.sqrt(9.80665 * A / T) : 0; },
};

export const MANNING_N = [
  ['Tierra limpia, recta', 0.022], ['Tierra con pasto corto', 0.027], ['Tierra con maleza', 0.035],
  ['Concreto', 0.015], ['Mampostería', 0.025], ['Tubo PVC', 0.010], ['Roca irregular', 0.040],
];

export const GeoMath = {
  R: 6371008.8,
  /** Proyección local equirectangular (error < 0,1 % para lotes < 10 km). */
  measure(pts) {
    if (!pts.length) return { areaM2: 0, perimeterM: 0, center: { lat: 0, lon: 0 } };
    const lat0 = pts.reduce((a, p) => a + p.lat, 0) / pts.length, lon0 = pts.reduce((a, p) => a + p.lon, 0) / pts.length;
    const c = Math.cos(lat0 * Math.PI / 180);
    const xy = pts.map((p) => [this.R * (p.lon - lon0) * Math.PI / 180 * c, this.R * (p.lat - lat0) * Math.PI / 180]);
    let a = 0, per = 0;
    if (xy.length >= 3) for (let i = 0; i < xy.length; i++) { const [x1, y1] = xy[i], [x2, y2] = xy[(i + 1) % xy.length]; a += x1 * y2 - x2 * y1; per += Math.hypot(x2 - x1, y2 - y1); }
    else if (xy.length === 2) per = Math.hypot(xy[1][0] - xy[0][0], xy[1][1] - xy[0][1]);
    return { areaM2: Math.abs(a) / 2, perimeterM: per, center: { lat: lat0, lon: lon0 } };
  },
  /** Haversine [m] */
  distance(a, b) {
    const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
    return 2 * this.R * Math.asin(Math.sqrt(h));
  },
  contains(poly, p) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if ((a.lat > p.lat) !== (b.lat > p.lat) && p.lon < (b.lon - a.lon) * (p.lat - a.lat) / (b.lat - a.lat) + a.lon) inside = !inside;
    }
    return inside;
  },
};

/** MAGNA-SIRGAS / Origen-Nacional (EPSG 9377): Transversa de Mercator, GRS80,
 *  lat0 = 4°N, lon0 = 73°W, k0 = 0,9992, FE = 5 000 000, FN = 2 000 000 (Resolución IGAC 471/2020). */
export function toOrigenNacional(lat, lon) {
  const a = 6378137, f = 1 / 298.257222101, k0 = 0.9992, FE = 5000000, FN = 2000000;
  const lat0 = 4 * Math.PI / 180, lon0 = -73 * Math.PI / 180;
  const e2 = f * (2 - f), ep2 = e2 / (1 - e2);
  const M = (phi) => a * ((1 - e2 / 4 - 3 * e2 * e2 / 64 - 5 * e2 ** 3 / 256) * phi - (3 * e2 / 8 + 3 * e2 * e2 / 32 + 45 * e2 ** 3 / 1024) * Math.sin(2 * phi)
    + (15 * e2 * e2 / 256 + 45 * e2 ** 3 / 1024) * Math.sin(4 * phi) - (35 * e2 ** 3 / 3072) * Math.sin(6 * phi));
  const phi = lat * Math.PI / 180, lam = lon * Math.PI / 180;
  const N = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2), T = Math.tan(phi) ** 2, C = ep2 * Math.cos(phi) ** 2, A = (lam - lon0) * Math.cos(phi);
  const x = FE + k0 * N * (A + (1 - T + C) * A ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5 / 120);
  const y = FN + k0 * (M(phi) - M(lat0) + N * Math.tan(phi) * (A * A / 2 + (5 - T + 9 * C + 4 * C * C) * A ** 4 / 24 + (61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6 / 720));
  return { x, y };
}

// ---------- muestreo (protocolo de la tesis) ----------
/** n = N·Z²·p·q / [e²(N−1) + Z²·p·q], redondeado hacia arriba a la decena. */
export function sampleSize(N, z = 1.645, e = 0.10, p = 0.5) {
  if (!(N > 0)) return { raw: 0, n: 0 };
  const zpq = z * z * p * (1 - p);
  const raw = N * zpq / (e * e * (N - 1) + zpq);
  return { raw, n: Math.min(N, Math.ceil(raw / 10) * 10) };
}
export const shuffle = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
export function relDiff(a, b) { return a > 0 && b > 0 ? Math.abs(a - b) / ((a + b) / 2) : null; }

// ---------- estadística básica ----------
export function stats(v) {
  const x = v.filter(Number.isFinite); const n = x.length;
  if (!n) return { n: 0, mean: 0, sd: 0, min: 0, max: 0, cv: 0 };
  const mean = x.reduce((a, b) => a + b, 0) / n;
  const sd = n > 1 ? Math.sqrt(x.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0;
  return { n, mean, sd, min: Math.min(...x), max: Math.max(...x), cv: mean ? sd / mean * 100 : 0, sum: mean * n };
}
/** Regresión lineal y = a + b·x con R² y RMSE. */
export function linreg(xs, ys) {
  const n = xs.length; if (n < 2) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
  if (!sxx) return null;
  const b = sxy / sxx, a = my - b * mx;
  const sse = xs.reduce((s, x, i) => s + (ys[i] - (a + b * x)) ** 2, 0);
  return { a, b, r2: syy ? 1 - sse / syy : 0, rmse: Math.sqrt(sse / n), n };
}
/** Modelo potencial y = a·x^b ajustado en log-log (con factor de corrección de Baskerville). */
export function powerFit(xs, ys) {
  const p = xs.map((x, i) => [x, ys[i]]).filter(([x, y]) => x > 0 && y > 0);
  const r = linreg(p.map(([x]) => Math.log(x)), p.map(([, y]) => Math.log(y)));
  if (!r) return null;
  const cf = Math.exp(r.rmse ** 2 / 2);
  const a = Math.exp(r.a) * cf, b = r.b;
  const pred = p.map(([x]) => a * Math.pow(x, b));
  const my = p.reduce((s, [, y]) => s + y, 0) / p.length;
  const sse = p.reduce((s, [, y], i) => s + (y - pred[i]) ** 2, 0), sst = p.reduce((s, [, y]) => s + (y - my) ** 2, 0);
  return { a, b, r2: sst ? 1 - sse / sst : 0, rmse: Math.sqrt(sse / p.length), n: p.length };
}

// ---------- vuelo ----------
export function flightPlan(o) {
  const areaM2 = o.areaHa * 1e4;
  const franja = 2 * o.altura * Math.tan(o.fov / 2 * Math.PI / 180);
  const espaciado = franja * (1 - o.traslape / 100);
  const densidad = o.tasa / (o.velocidad * franja) / Math.max(0.01, 1 - o.traslape / 100) * (o.cruzada ? 2 : 1);
  const lineas = areaM2 / Math.max(espaciado, 0.1) * (o.cruzada ? 2 : 1);
  const minLidar = lineas / o.velocidad / 60 * 1.15;
  const gsd = o.sensorMm * o.altura * 100 / (o.focalMm * o.imgW);
  const hw = gsd / 100 * o.imgW, hh = gsd / 100 * o.imgH;
  const fotos = areaM2 / (hw * (1 - o.lateral / 100) * hh * (1 - o.frontal / 100));
  const caudal = o.dosis * o.ancho * o.velAplic * 60 / 1e4;
  const haH = o.ancho * o.velAplic * 3600 / 1e4 * o.eficiencia / 100;
  const litros = o.dosis * o.areaHa;
  return { franja, espaciado, densidad, lineas, minLidar, baterias: Math.ceil(minLidar / 25), gsd, hw, hh, fotos, caudal, haH, litros, tanques: Math.ceil(litros / Math.max(o.tanque, 1)), horas: o.areaHa / Math.max(haH, 1e-6) };
}

// ---------- suelos ----------
export function pHClass(pH) {
  if (!pH) return '—';
  if (pH < 4.5) return 'Extremadamente ácido'; if (pH < 5.5) return 'Fuertemente ácido'; if (pH < 6.5) return 'Moderada a ligeramente ácido';
  if (pH < 7.4) return 'Neutro'; if (pH < 8.4) return 'Alcalino'; return 'Fuertemente alcalino';
}
export const alSat = (s) => { const t = s.caCmol + s.mgCmol + s.kCmol + s.alCmol; return t > 0 ? s.alCmol / t * 100 : 0; };
/** Interpretación orientativa; no reemplaza la recomendación del laboratorio. */
export function soilNotes(s) {
  const n = [];
  const sat = alSat(s);
  if (s.pH && s.pH < 5.5) n.push('pH ácido: evalúa encalado según saturación de Al y cultivo.');
  if (sat > 60) n.push(`Saturación de Al ${sat.toFixed(0)} %: tóxica para la mayoría de cultivos.`); else if (sat > 25) n.push(`Saturación de Al ${sat.toFixed(0)} %: limitante para cultivos sensibles.`);
  if (s.organicMatterPct && s.organicMatterPct < 2) n.push('Materia orgánica baja (< 2 %).'); else if (s.organicMatterPct > 5) n.push('Materia orgánica alta (> 5 %).');
  if (s.pPpm && s.pPpm < 15) n.push('Fósforo bajo (< 15 ppm, Bray II).');
  if (s.kCmol && s.kCmol < 0.2) n.push('Potasio bajo (< 0,2 cmol(+)/kg).');
  if (s.caCmol && s.mgCmol) { const r = s.caCmol / s.mgCmol; if (r < 2 || r > 6) n.push(`Relación Ca/Mg = ${r.toFixed(1)} (fuera de 2–6).`); }
  if (s.mgCmol && s.kCmol) { const r = s.mgCmol / s.kCmol; if (r < 6 || r > 25) n.push(`Relación Mg/K = ${r.toFixed(1)} (fuera de 6–25).`); }
  if (s.ecDsM > 4) n.push('CE > 4 dS/m: suelo salino.');
  if (s.bulkDensity > 1.6) n.push('Densidad aparente > 1,6 g/cm³: posible compactación.');
  return n;
}

// ---------- índices RGB de una foto (no es NDVI) ----------
export function rgbIndices(imgData) {
  const px = imgData.data, w = imgData.width, h = imgData.height;
  const mask = new Uint8ClampedArray(px.length);
  let veg = 0, sExg = 0, sVari = 0, nVari = 0, sGli = 0, sG = 0;
  for (let i = 0; i < w * h; i++) {
    const R = px[i * 4], G = px[i * 4 + 1], B = px[i * 4 + 2];
    const isVeg = G > 0 && R / G < 0.95 && B / G < 0.95 && 2 * G - R - B > 20;
    if (isVeg) {
      veg++; const t = R + G + B;
      if (t > 0) { const r = R / t, g = G / t, b = B / t; sExg += 2 * g - r - b; sG += g; }
      const dv = G + R - B; if (Math.abs(dv) > 1) { sVari += (G - R) / dv; nVari++; }
      const dg = 2 * G + R + B; if (dg > 0) sGli += (2 * G - R - B) / dg;
      mask[i * 4] = 40; mask[i * 4 + 1] = 200; mask[i * 4 + 2] = 70;
    } else { const g = (R + G + B) / 6; mask[i * 4] = mask[i * 4 + 1] = mask[i * 4 + 2] = g; }
    mask[i * 4 + 3] = 255;
  }
  const n = Math.max(veg, 1), meanG = sG / n;
  const cls = veg === 0 ? 'Sin vegetación detectada' : meanG > 0.40 ? 'Verde intenso (referencial)' : meanG > 0.36 ? 'Verde moderado (referencial)' : 'Verde pálido / posible clorosis (referencial)';
  return { canopyCoverPct: veg / (w * h) * 100, exg: sExg / n, vari: nVari ? sVari / nVari : 0, gli: sGli / n, greenClass: cls, mask: new ImageData(mask, w, h) };
}

export function ndviClass(v) {
  if (v < 0.2) return 'Suelo desnudo / sin vegetación'; if (v < 0.4) return 'Vegetación escasa o estresada';
  if (v < 0.6) return 'Vegetación moderada'; return 'Vegetación densa y vigorosa';
}

/** Altura con clinómetro (método de las tangentes): H = d·(tan α_copa − tan α_base). */
export const clinoHeight = (d, topDeg, baseDeg) => d * (Math.tan(topDeg * Math.PI / 180) - Math.tan(baseDeg * Math.PI / 180));

// ---------- recorridos (tractor) ----------
/** Proyección local en metros alrededor de un origen (equirectangular; error < 0,1 % en < 10 km). */
export function localXY(lat0, lon0) {
  const R = GeoMath.R, c = Math.cos(lat0 * Math.PI / 180), k = Math.PI / 180;
  return { xy: (lat, lon) => [R * (lon - lon0) * k * c, R * (lat - lat0) * k], ll: (x, y) => [lat0 + y / (R * k), lon0 + x / (R * k * c)] };
}

/**
 * Cobertura incremental de una labor con implemento de ancho w (m).
 * Rasteriza cada tramo trabajado como una franja de ancho w en celdas de lado c.
 * Una celda cuenta como traslape si se vuelve a tocar después de avanzar más de 1,5·w (otra pasada).
 * Área aplicada = distancia trabajada × w. Área neta = celdas únicas × c².
 * Traslape % = (aplicada − neta) / aplicada × 100.
 */
export class Coverage {
  constructor(widthM, lat0, lon0) {
    this.w = Math.max(0.2, widthM || 0); this.c = Math.max(0.25, Math.min(1, this.w / 8));
    this.P = localXY(lat0, lon0); this.cells = new Map(); this.overlapCells = 0;
    this.dist = 0; this.workDist = 0; this.workTime = 0; this.time = 0; this.last = null;
  }
  /** p = {t (s), lat, lon, w (1 implemento abajo / 0 tránsito), acc (m)} */
  add(p) {
    if (p.acc > 25) return false; // descarta fijos malos
    const [x, y] = this.P.xy(p.lat, p.lon), q = { ...p, x, y };
    const L = this.last; this.last = q;
    if (!L) return true;
    const dt = q.t - L.t, d = Math.hypot(x - L.x, y - L.y);
    if (dt <= 0) return true;
    if (d / dt > 15) return true; // salto de GPS (> 54 km/h)
    this.dist += d; this.time += dt;
    if (q.w && L.w) { this.paint(L, q, this.workDist); this.workDist += d; this.workTime += dt; }
    return true;
  }
  paint(a, b, s0) {
    const c = this.c, h = this.w / 2, dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy, len = Math.sqrt(len2), gap = 1.5 * this.w;
    const i0 = Math.floor((Math.min(a.x, b.x) - h) / c), i1 = Math.floor((Math.max(a.x, b.x) + h) / c);
    const j0 = Math.floor((Math.min(a.y, b.y) - h) / c), j1 = Math.floor((Math.max(a.y, b.y) + h) / c);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const px = (i + 0.5) * c, py = (j + 0.5) * c;
      let u = len2 > 0 ? ((px - a.x) * dx + (py - a.y) * dy) / len2 : 0; u = Math.max(0, Math.min(1, u));
      if (Math.hypot(px - a.x - u * dx, py - a.y - u * dy) > h) continue;
      const s = s0 + u * len, key = i + ',' + j, prev = this.cells.get(key);
      if (prev === undefined) this.cells.set(key, s);
      else { if (s - prev > gap && prev >= 0) { this.overlapCells++; this.cells.set(key, -s); } else if (prev >= 0) this.cells.set(key, s); else if (s + prev > gap) { this.overlapCells++; this.cells.set(key, -s); } }
    }
  }
  get netM2() { return this.cells.size * this.c * this.c; }
  get appliedM2() { return this.workDist * this.w; }
  get overlapPct() { const a = this.appliedM2; return a > 0 ? Math.max(0, (a - this.netM2) / a * 100) : 0; }
  /** Fracción del lote (polígono [{lat,lon}]) cubierta. */
  lotCoverage(poly) {
    if (!poly?.length) return 0;
    const lotM2 = GeoMath.measure(poly).areaM2; if (!lotM2) return 0;
    let n = 0;
    for (const k of this.cells.keys()) { const [i, j] = k.split(',').map(Number); const [lat, lon] = this.P.ll((i + 0.5) * this.c, (j + 0.5) * this.c); if (GeoMath.contains(poly, { lat, lon })) n++; }
    return Math.min(100, n * this.c * this.c / lotM2 * 100);
  }
  summary() {
    const h = this.workTime / 3600;
    return { distanceM: this.dist, workDistanceM: this.workDist, durationS: this.time, workTimeS: this.workTime, areaWorkedHa: this.netM2 / 1e4, appliedHa: this.appliedM2 / 1e4,
      overlapPct: this.overlapPct, avgSpeedKmh: this.workTime > 0 ? this.workDist / this.workTime * 3.6 : 0, fieldCapHaH: h > 0 ? this.netM2 / 1e4 / h : 0 };
  }
}

// ---------- mapa de rendimiento ----------
/** IDW: z(x0) = Σ wᵢ zᵢ / Σ wᵢ, con wᵢ = 1 / dᵢ^p (p = 2). pts = [{x, y, v}] en metros. */
export function idw(pts, x, y, p = 2, skip = -1) {
  let sw = 0, sz = 0;
  for (let k = 0; k < pts.length; k++) {
    if (k === skip) continue;
    const d = Math.hypot(pts[k].x - x, pts[k].y - y);
    if (d < 1e-6) return pts[k].v;
    const w = 1 / d ** p; sw += w; sz += w * pts[k].v;
  }
  return sw > 0 ? sz / sw : NaN;
}
/** Validación cruzada dejando uno fuera: RMSE y error medio (sesgo). */
export function idwLOOCV(pts, p = 2) {
  if (pts.length < 4) return null;
  let se = 0, me = 0;
  pts.forEach((q, k) => { const e = idw(pts, q.x, q.y, p, k) - q.v; se += e * e; me += e; });
  return { rmse: Math.sqrt(se / pts.length), bias: me / pts.length };
}
/** Cuantiles por interpolación lineal (tipo 7, como R). */
export function quantile(sorted, q) {
  if (!sorted.length) return NaN;
  const h = (sorted.length - 1) * q, lo = Math.floor(h);
  return sorted[lo] + (h - lo) * ((sorted[Math.min(lo + 1, sorted.length - 1)]) - sorted[lo]);
}

// ---------- suelos: textura y agua disponible ----------
/** Clase textural USDA a partir de % arena, limo y arcilla (triángulo USDA; nombres en español). */
export function textureUSDA(sa, si, cl) {
  const t = sa + si + cl; if (!(t > 0)) return '';
  sa = sa / t * 100; si = si / t * 100; cl = cl / t * 100;
  if (si + 1.5 * cl < 15) return 'Arenosa';
  if (si + 1.5 * cl >= 15 && si + 2 * cl < 30) return 'Arenosa franca';
  if ((cl >= 7 && cl < 20 && sa > 52 && si + 2 * cl >= 30) || (cl < 7 && si < 50 && si + 2 * cl >= 30)) return 'Franco arenosa';
  if (cl >= 7 && cl < 27 && si >= 28 && si < 50 && sa <= 52) return 'Franca';
  if ((si >= 50 && cl >= 12 && cl < 27) || (si >= 50 && si < 80 && cl < 12)) return 'Franco limosa';
  if (si >= 80 && cl < 12) return 'Limosa';
  if (cl >= 20 && cl < 35 && si < 28 && sa > 45) return 'Franco arcillo arenosa';
  if (cl >= 27 && cl < 40 && sa > 20 && sa <= 45) return 'Franco arcillosa';
  if (cl >= 27 && cl < 40 && sa <= 20) return 'Franco arcillo limosa';
  if (cl >= 35 && sa > 45) return 'Arcillo arenosa';
  if (cl >= 40 && si >= 40) return 'Arcillo limosa';
  if (cl >= 40 && sa <= 45 && si < 40) return 'Arcillosa';
  return 'Franca';
}
/**
 * Saxton y Rawls (2006), Soil Sci. Soc. Am. J. 70:1569–1578. S y C en fracción (0–1), MO en % (peso).
 * Devuelve contenidos volumétricos (m³/m³) a −1500 kPa (PMP), −33 kPa (CC), saturación, agua útil y Ksat (mm/h).
 * Válido aprox. para MO ≤ 8 % y arcilla ≤ 60 %.
 */
export function saxtonRawls(S, C, OM) {
  const t1500 = -0.024 * S + 0.487 * C + 0.006 * OM + 0.005 * S * OM - 0.013 * C * OM + 0.068 * S * C + 0.031;
  const pwp = t1500 + (0.14 * t1500 - 0.02);
  const t33 = -0.251 * S + 0.195 * C + 0.011 * OM + 0.006 * S * OM - 0.027 * C * OM + 0.452 * S * C + 0.299;
  const fc = t33 + (1.283 * t33 * t33 - 0.374 * t33 - 0.015);
  const ts33 = 0.278 * S + 0.034 * C + 0.022 * OM - 0.018 * S * OM - 0.027 * C * OM - 0.584 * S * C + 0.078;
  const s33 = ts33 + (0.636 * ts33 - 0.107);
  const sat = fc + s33 - 0.097 * S + 0.043;
  const B = (Math.log(1500) - Math.log(33)) / (Math.log(fc) - Math.log(pwp)), lam = 1 / B;
  const ksat = 1930 * Math.pow(Math.max(0, sat - fc), 3 - lam);
  return { pwp, fc, sat, awc: fc - pwp, ksat, B };
}
/** Carbono orgánico del suelo en una capa: COS (t C/ha) = COS(g/kg) × Da(g/cm³) × espesor(cm) × (1 − fragmentos) × 0,1. */
export const socStock = (socGkg, bd, cm, cfFrac = 0) => socGkg * bd * cm * (1 - cfFrac) * 0.1;
