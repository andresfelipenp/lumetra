// Lumetra · Ingeniería civil: cálculos puros (sin DOM), SI. Probados en web/tests/civil.test.mjs.
// Normas y fuentes en cada bloque:
//  · Topografía: MDT por TIN de Delaunay, curvas de nivel por interpolación lineal en triángulos.
//  · Movimiento de tierras: método de la cuadrícula y de áreas extremas promedio / prismoidal.
//  · Vías: Manual de Diseño Geométrico de Carreteras, INVÍAS (2008), cap. 2-4 (Dp, curvas verticales, R mín).
//  · Drenaje e hidrología: Manual de Drenaje para Carreteras, INVÍAS (2009); IDF sintéticas de
//    Vargas y Díaz-Granados (1998); método racional; NRCS (SCS) número de curva.
//  · Laboratorio: INV E-123-13 (granulometría), INV E-125-13 y E-126-13 (límites), INV E-141-13 y
//    E-142-13 (Proctor estándar y modificado); clasificación USCS (ASTM D2487) y carta de Casagrande.
//  · Fisuras: ACI 224R-01, tabla 4.1 (anchos razonables según exposición).
import { Hydraulics, toOrigenNacional } from './calc.js';

const G = 9.80665; // m/s²
const sq = (v) => v * v;
const r2 = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

// ======================================================================
// Geodesia: Origen Nacional (EPSG 9377) inverso, para importar levantamientos en E/N
// ======================================================================
/** Inversa de la Transversa de Mercator de Origen Nacional (GRS80, lat0 4°N, lon0 73°W, k0 0,9992). */
export function fromOrigenNacional(x, y) {
  const a = 6378137, f = 1 / 298.257222101, k0 = 0.9992, FE = 5000000, FN = 2000000;
  const lat0 = 4 * Math.PI / 180, lon0 = -73 * Math.PI / 180;
  const e2 = f * (2 - f), ep2 = e2 / (1 - e2), e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const Mf = (phi) => a * ((1 - e2 / 4 - 3 * e2 * e2 / 64 - 5 * e2 ** 3 / 256) * phi - (3 * e2 / 8 + 3 * e2 * e2 / 32 + 45 * e2 ** 3 / 1024) * Math.sin(2 * phi)
    + (15 * e2 * e2 / 256 + 45 * e2 ** 3 / 1024) * Math.sin(4 * phi) - (35 * e2 ** 3 / 3072) * Math.sin(6 * phi));
  const M = Mf(lat0) + (y - FN) / k0, mu = M / (a * (1 - e2 / 4 - 3 * e2 * e2 / 64 - 5 * e2 ** 3 / 256));
  const p1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 * e1 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu)
    + (151 * e1 ** 3 / 96) * Math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
  const N1 = a / Math.sqrt(1 - e2 * Math.sin(p1) ** 2), T1 = Math.tan(p1) ** 2, C1 = ep2 * Math.cos(p1) ** 2;
  const R1 = a * (1 - e2) / (1 - e2 * Math.sin(p1) ** 2) ** 1.5, D = (x - FE) / (N1 * k0);
  const lat = p1 - (N1 * Math.tan(p1) / R1) * (D * D / 2 - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * D ** 4 / 24
    + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) * D ** 6 / 720);
  const lon = lon0 + (D - (1 + 2 * T1 + C1) * D ** 3 / 6 + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) * D ** 5 / 120) / Math.cos(p1);
  return { lat: lat * 180 / Math.PI, lon: lon * 180 / Math.PI };
}
export { toOrigenNacional };

/** Promedio ponderado (1/σ²) de lecturas GPS repetidas en un punto. Devuelve la posición y el error estimado.
 *  Ojo: el error del GPS del celular está correlacionado en el tiempo (multitrayecto, geometría), así que
 *  promediar 1 min reduce el ruido pero no el sesgo; σ real ≈ σ/√n solo si las lecturas son independientes. */
export function averageFixes(fixes) {
  const v = fixes.filter((f) => Number.isFinite(f.lat) && Number.isFinite(f.lon));
  if (!v.length) return null;
  let sw = 0, la = 0, lo = 0, swz = 0, z = 0;
  for (const f of v) {
    const w = 1 / sq(Math.max(f.acc || 5, 0.5)); sw += w; la += w * f.lat; lo += w * f.lon;
    if (Number.isFinite(f.alt) && f.alt !== null) { const wz = 1 / sq(Math.max(f.altAcc || (f.acc || 5) * 1.5, 0.5)); swz += wz; z += wz * f.alt; }
  }
  const sigma = Math.sqrt(1 / sw);
  return { lat: la / sw, lon: lo / sw, alt: swz ? z / swz : null, acc: sigma, accZ: swz ? Math.sqrt(1 / swz) : null, n: v.length };
}

// ======================================================================
// Topografía: TIN (Delaunay), MDT, curvas de nivel y perfiles
// ======================================================================
/** Triangulación de Delaunay (Bowyer-Watson). pts: [{x,y,z}] → [[i,j,k]] (índices de pts). */
export function delaunay(pts) {
  const n = pts.length; if (n < 3) return [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pts) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
  const d = Math.max(maxX - minX, maxY - minY) || 1, mx = (minX + maxX) / 2, my = (minY + maxY) / 2;
  const P = pts.map((p) => [p.x, p.y]);
  P.push([mx - 20 * d, my - d], [mx, my + 20 * d], [mx + 20 * d, my - d]);
  const circ = (i, j, k) => {
    const [ax, ay] = P[i], [bx, by] = P[j], [cx, cy] = P[k];
    const D = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
    if (Math.abs(D) < 1e-12) return { x: 0, y: 0, r2: Infinity, i, j, k };
    const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / D;
    const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / D;
    return { x: ux, y: uy, r2: sq(ax - ux) + sq(ay - uy), i, j, k };
  };
  // orden por x para descartar triángulos «cerrados» (su círculo quedó a la izquierda del barrido)
  const order = [...Array(n).keys()].sort((a, b) => P[a][0] - P[b][0]);
  let open = [circ(n, n + 1, n + 2)]; const closed = [];
  for (const idx of order) {
    const [px, py] = P[idx]; const edges = []; const keep = [];
    for (const t of open) {
      const dx = px - t.x;
      if (dx > 0 && dx * dx > t.r2) { closed.push(t); continue; }
      if (sq(dx) + sq(py - t.y) <= t.r2 * (1 + 1e-12)) edges.push([t.i, t.j], [t.j, t.k], [t.k, t.i]);
      else keep.push(t);
    }
    // aristas no compartidas = borde de la cavidad
    const cnt = new Map();
    for (const [a, b] of edges) { const k = a < b ? a + ',' + b : b + ',' + a; cnt.set(k, (cnt.get(k) || 0) + 1); }
    for (const [a, b] of edges) { const k = a < b ? a + ',' + b : b + ',' + a; if (cnt.get(k) === 1) keep.push(circ(a, b, idx)); }
    open = keep;
  }
  return closed.concat(open).filter((t) => t.i < n && t.j < n && t.k < n && Number.isFinite(t.r2)).map((t) => [t.i, t.j, t.k]);
}

/** Construye el MDT (TIN) con índice espacial para interpolar rápido. */
export function buildTIN(pts, { maxEdge = Infinity } = {}) {
  let tris = delaunay(pts);
  // quita triángulos con aristas muy largas (bordes cóncavos o huecos sin datos)
  if (Number.isFinite(maxEdge)) tris = tris.filter(([a, b, c]) => [[a, b], [b, c], [c, a]].every(([i, j]) => Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y) <= maxEdge));
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of pts) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
  const nb = Math.max(1, Math.ceil(Math.sqrt(tris.length / 2))), cw = (maxX - minX) / nb || 1, ch = (maxY - minY) / nb || 1;
  const grid = new Map();
  tris.forEach((t, ti) => {
    const xs = t.map((i) => pts[i].x), ys = t.map((i) => pts[i].y);
    const i0 = Math.floor((Math.min(...xs) - minX) / cw), i1 = Math.floor((Math.max(...xs) - minX) / cw);
    const j0 = Math.floor((Math.min(...ys) - minY) / ch), j1 = Math.floor((Math.max(...ys) - minY) / ch);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const k = i + ',' + j; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(ti); }
  });
  const tin = { pts, tris, bbox: { minX, minY, maxX, maxY, minZ, maxZ }, grid, cw, ch };
  tin.z = (x, y) => tinZ(tin, x, y);
  return tin;
}

/** Cota interpolada (plano del triángulo que contiene el punto) o NaN fuera del MDT. */
export function tinZ(tin, x, y) {
  const { bbox: b, grid, cw, ch, pts } = tin;
  const cand = grid.get(Math.floor((x - b.minX) / cw) + ',' + Math.floor((y - b.minY) / ch)) || [];
  for (const ti of cand) {
    const [i, j, k] = tin.tris[ti], A = pts[i], B = pts[j], C = pts[k];
    const det = (B.y - C.y) * (A.x - C.x) + (C.x - B.x) * (A.y - C.y); if (Math.abs(det) < 1e-12) continue;
    const l1 = ((B.y - C.y) * (x - C.x) + (C.x - B.x) * (y - C.y)) / det, l2 = ((C.y - A.y) * (x - C.x) + (A.x - C.x) * (y - C.y)) / det, l3 = 1 - l1 - l2;
    if (l1 >= -1e-9 && l2 >= -1e-9 && l3 >= -1e-9) return l1 * A.z + l2 * B.z + l3 * C.z;
  }
  return NaN;
}

/** Curvas de nivel cada «interval» m: [{z, major, segs:[[x1,y1,x2,y2]]}]. Índice cada 5 curvas. */
export function contours(tin, interval, { majorEvery = 5 } = {}) {
  if (!(interval > 0) || !tin.tris.length) return [];
  const { minZ, maxZ } = tin.bbox, z0 = Math.ceil(minZ / interval) * interval, out = new Map();
  if ((maxZ - z0) / interval > 2000) return [];
  for (const [i, j, k] of tin.tris) {
    const T = [tin.pts[i], tin.pts[j], tin.pts[k]], lo = Math.min(T[0].z, T[1].z, T[2].z), hi = Math.max(T[0].z, T[1].z, T[2].z);
    for (let z = Math.ceil(lo / interval) * interval; z <= hi; z += interval) {
      const cut = [];
      for (let e = 0; e < 3; e++) {
        const a = T[e], b = T[(e + 1) % 3];
        if ((a.z - z) * (b.z - z) < 0 || (a.z === z && b.z !== z)) { const t = (z - a.z) / (b.z - a.z); cut.push([a.x + t * (b.x - a.x), a.y + t * (b.y - a.y)]); }
      }
      if (cut.length >= 2) { const key = r2(z, 6); if (!out.has(key)) out.set(key, []); out.get(key).push([cut[0][0], cut[0][1], cut[1][0], cut[1][1]]); }
    }
  }
  return [...out.entries()].sort((a, b) => a[0] - b[0]).map(([z, segs]) => ({ z, major: Math.abs(Math.round(z / interval) % majorEvery) === 0, segs }));
}

/** Perfil del terreno a lo largo de una polilínea [[x,y],…] cada «step» m: [{s,x,y,z}]. */
export function profile(tin, line, step = 1) {
  const out = []; let s0 = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const [x1, y1] = line[i], [x2, y2] = line[i + 1], L = Math.hypot(x2 - x1, y2 - y1);
    const n = Math.max(1, Math.ceil(L / step));
    for (let k = i ? 1 : 0; k <= n; k++) { const t = k / n, x = x1 + t * (x2 - x1), y = y1 + t * (y2 - y1); out.push({ s: s0 + t * L, x, y, z: tinZ(tin, x, y) }); }
    s0 += L;
  }
  return out;
}

/** Pendiente media del terreno (%) en el MDT, ponderada por área de triángulo. */
export function meanSlope(tin) {
  let sa = 0, ss = 0;
  for (const [i, j, k] of tin.tris) {
    const A = tin.pts[i], B = tin.pts[j], C = tin.pts[k];
    const ux = B.x - A.x, uy = B.y - A.y, uz = B.z - A.z, vx = C.x - A.x, vy = C.y - A.y, vz = C.z - A.z;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, area = Math.abs(nz) / 2;
    if (area < 1e-9) continue;
    sa += area; ss += area * Math.hypot(nx, ny) / Math.abs(nz) * 100;
  }
  return sa ? ss / sa : 0;
}

// ======================================================================
// Movimiento de tierras: corte y relleno
// ======================================================================
/** Superficie de diseño plana: cota z0 en (x0,y0) con pendientes sx, sy (m/m). */
export const planeSurface = ({ z0, x0 = 0, y0 = 0, sx = 0, sy = 0 }) => (x, y) => z0 + sx * (x - x0) + sy * (y - y0);

/** Punto dentro de polígono [[x,y],…] (local). */
export function inPoly(poly, x, y) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/**
 * Corte y relleno por el método de la cuadrícula entre el terreno (existing) y el diseño (design).
 * Cada celda: h = z_terreno − z_diseño; h > 0 corte, h < 0 relleno. Con subceldas el error en celdas
 * que cruzan la línea de ceros baja a O(c²). Factores: abundamiento (esponjamiento) para acarreo del
 * corte y contracción (compactación) para el material que se necesita en el relleno.
 */
export function cutFill(existing, design, { bbox, poly = null, cell = 1, sub = 2, swell = 1.25, shrink = 0.9 } = {}) {
  const { minX, minY, maxX, maxY } = bbox, nx = Math.max(1, Math.ceil((maxX - minX) / cell)), ny = Math.max(1, Math.ceil((maxY - minY) / cell));
  const sc = cell / sub, cells = []; let cut = 0, fill = 0, area = 0;
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    let c = 0, f = 0, a = 0;
    for (let si = 0; si < sub; si++) for (let sj = 0; sj < sub; sj++) {
      const x = minX + i * cell + (si + 0.5) * sc, y = minY + j * cell + (sj + 0.5) * sc;
      if (x > maxX || y > maxY || (poly && !inPoly(poly, x, y))) continue;
      const ze = existing(x, y), zd = design(x, y); if (!Number.isFinite(ze) || !Number.isFinite(zd)) continue;
      const h = ze - zd, A = sc * sc; a += A; if (h > 0) c += h * A; else f -= h * A;
    }
    if (a > 0) { cells.push({ x: minX + (i + 0.5) * cell, y: minY + (j + 0.5) * cell, h: (c - f) / a, a }); cut += c; fill += f; area += a; }
  }
  return { cut, fill, net: cut - fill, area, cells, cutLoose: cut * swell, fillBorrow: fill / shrink, balance: cut * shrink - fill, cell };
}

/** Áreas extremas promedio y fórmula prismoidal entre secciones. st: [{s, cut, fill}] (m², abscisas en m). */
export function endAreaVolumes(st, { swell = 1.25, shrink = 0.9 } = {}) {
  const s = [...st].sort((a, b) => a.s - b.s), rows = []; let C = 0, F = 0, mass = 0;
  rows.push({ s: s[0]?.s ?? 0, vc: 0, vf: 0, mass: 0 });
  for (let i = 1; i < s.length; i++) {
    const L = s[i].s - s[i - 1].s, vc = (s[i - 1].cut + s[i].cut) / 2 * L, vf = (s[i - 1].fill + s[i].fill) / 2 * L;
    C += vc; F += vf; mass += vc * shrink - vf; // ordenada del diagrama de masas (m³ compactados)
    rows.push({ s: s[i].s, L, vc, vf, mass });
  }
  return { rows, cut: C, fill: F, net: C - F, cutLoose: C * swell, massEnd: mass };
}
/** Prismoidal: V = L/6·(A1 + 4·Am + A2). */
export const prismoidal = (A1, Am, A2, L) => L / 6 * (A1 + 4 * Am + A2);
/** Tronco de pirámide (acopio o excavación con taludes): V = h/3·(A1 + A2 + √(A1·A2)). */
export const frustum = (A1, A2, h) => h / 3 * (A1 + A2 + Math.sqrt(A1 * A2));

/** Áreas de corte y relleno entre dos líneas (perfil del terreno vs rasante o sección): [{s,z}] y f(s). */
export function areaBetween(ground, design) {
  let cut = 0, fill = 0;
  for (let i = 0; i < ground.length - 1; i++) {
    const a = ground[i], b = ground[i + 1], ha = a.z - design(a.s), hb = b.z - design(b.s), L = b.s - a.s;
    if (!Number.isFinite(ha) || !Number.isFinite(hb)) continue;
    if (ha >= 0 && hb >= 0) cut += (ha + hb) / 2 * L;
    else if (ha <= 0 && hb <= 0) fill -= (ha + hb) / 2 * L;
    else { const t = ha / (ha - hb); if (ha > 0) { cut += ha * t * L / 2; fill -= hb * (1 - t) * L / 2; } else { fill -= ha * t * L / 2; cut += hb * (1 - t) * L / 2; } }
  }
  return { cut, fill };
}

// ======================================================================
// Vías: Manual de Diseño Geométrico de Carreteras INVÍAS 2008
// ======================================================================
/** Distancia de visibilidad de parada en tramo a nivel (INVÍAS 2008, igual a AASHTO 2004): t = 2,5 s, a = 3,4 m/s². */
export const DP_TABLE = { 20: 20, 30: 35, 40: 50, 50: 65, 60: 85, 70: 105, 80: 130, 90: 160, 100: 185, 110: 220, 120: 250, 130: 285 };
export function stoppingSight(V, grade = 0) {
  // a nivel: Dp = 0,278·V·t + 0,039·V²/a; con pendiente G: Dp = 0,278·V·t + V² / (254·(a/g ± G)), a/g = 0,347
  const calc = 0.278 * V * 2.5 + (grade ? V * V / (254 * (0.347 + grade)) : 0.039 * V * V / 3.4);
  return { calc, table: grade === 0 && DP_TABLE[V] ? DP_TABLE[V] : Math.ceil(calc / 5) * 5 };
}
/** Coeficiente de fricción lateral máximo (INVÍAS 2008) para el radio mínimo con peralte e_máx. */
export const FT_MAX = { 40: 0.23, 50: 0.19, 60: 0.17, 70: 0.15, 80: 0.14, 90: 0.13, 100: 0.12, 110: 0.11, 120: 0.09, 130: 0.08 };
/** R mín = V² / (127·(e_máx + f_Tmáx)) [m], V en km/h, e en m/m. */
export function radiusMin(V, e = 0.08, f = FT_MAX[V]) { return f ? V * V / (127 * (e + f)) : NaN; }

/**
 * Longitud mínima de curva vertical (INVÍAS 2008): A en %, S = Dp (m).
 *  Convexa (h1 = 1,08 m, h2 = 0,60 m → 658): S < L: L = A·S²/658; S > L: L = 2S − 658/A.
 *  Cóncava (faros 0,60 m, 1°):          S < L: L = A·S²/(120 + 3,5S); S > L: L = 2S − (120 + 3,5S)/A.
 *  Además L ≥ 0,6·V (m) por comodidad y apariencia.
 */
export function verticalCurveMin(type, A, V, S = stoppingSight(V).table) {
  A = Math.abs(A); if (!(A > 0)) return { L: 0, K: 0, S, Lcomfort: 0.6 * V };
  let L;
  if (type === 'convexa') { L = A * S * S / 658; if (S > L) L = Math.max(0, 2 * S - 658 / A); }
  else { L = A * S * S / (120 + 3.5 * S); if (S > L) L = Math.max(0, 2 * S - (120 + 3.5 * S) / A); }
  const Lcomfort = 0.6 * V, Lmin = Math.max(L, Lcomfort);
  return { L, Lcomfort, Lmin, K: Lmin / A, Kvis: type === 'convexa' ? S * S / 658 : S * S / (120 + 3.5 * S), S };
}

/**
 * Rasante con curvas verticales parabólicas simétricas.
 * pivs: [{s, z, L}] ordenados (el primero y el último sin curva). Devuelve f(s), pendientes y curvas.
 */
export function grade(pivs) {
  const P = [...pivs].sort((a, b) => a.s - b.s), g = [];
  for (let i = 0; i < P.length - 1; i++) g.push((P[i + 1].z - P[i].z) / (P[i + 1].s - P[i].s));
  const curves = [];
  for (let i = 1; i < P.length - 1; i++) {
    const L = P[i].L || 0, g1 = g[i - 1], g2 = g[i], A = (g2 - g1) * 100;
    const pcv = P[i].s - L / 2, zpcv = P[i].z - g1 * L / 2;
    const xv = L > 0 && g1 !== g2 ? -g1 * L / (g2 - g1) : NaN; // punto alto o bajo (pendiente 0)
    curves.push({ i, s: P[i].s, z: P[i].z, L, g1, g2, A, type: g2 < g1 ? 'convexa' : 'cóncava', pcv, ptv: P[i].s + L / 2, zpcv, E: Math.abs(A) * L / 800,
      K: A ? L / Math.abs(A) : Infinity, sV: xv >= 0 && xv <= L ? pcv + xv : null, zV: xv >= 0 && xv <= L ? zpcv + g1 * xv + (g2 - g1) / (2 * L) * xv * xv : null });
  }
  const z = (s) => {
    for (const c of curves) if (c.L > 0 && s >= c.pcv && s <= c.ptv) { const x = s - c.pcv; return c.zpcv + c.g1 * x + (c.g2 - c.g1) / (2 * c.L) * x * x; }
    let i = 0; while (i < P.length - 2 && s > P[i + 1].s) i++;
    return P[i].z + g[i] * (s - P[i].s);
  };
  return { z, grades: g, curves, pivs: P };
}

/** Cuneta triangular: taludes z1 (lado vía) y z2 (lado corte) H:V, profundidad y (m). Capacidad por Manning. */
export function ditch({ z1 = 3, z2 = 1.5, y = 0.3, S = 0.01, n = 0.016 }) {
  const area = (z1 + z2) * y * y / 2, P = y * (Math.sqrt(1 + z1 * z1) + Math.sqrt(1 + z2 * z2)), R = area / P;
  const Q = Hydraulics.manning(area, R, S, n), V = area ? Q / area : 0, T = (z1 + z2) * y;
  return { area, P, R, Q, V, T, Fr: Hydraulics.froude(V, area, T) };
}
/** Velocidades máximas admisibles orientativas (m/s) para evitar erosión (Chow, 1959; INVÍAS 2009). */
export const V_MAX = [['Arena fina', 0.45], ['Franco arenoso', 0.55], ['Franco firme', 0.75], ['Arcilla dura', 1.1], ['Grava gruesa', 1.5], ['Pasto bien establecido', 1.5], ['Mampostería', 3.0], ['Concreto', 4.5]];

// ======================================================================
// Hidrología
// ======================================================================
/** Curvas IDF sintéticas de Vargas y Díaz-Granados (1998), INVÍAS Manual de Drenaje (2009):
 *  i [mm/h] = a·T^b·M^d / (t/60)^c, T en años, M = precipitación máxima diaria promedio anual (mm), t en min. */
export const IDF_REGIONS = {
  andina: { n: 'Andina (R1)', a: 0.94, b: 0.18, c: 0.66, d: 0.83 },
  caribe: { n: 'Caribe (R2)', a: 24.85, b: 0.22, c: 0.50, d: 0.10 },
  pacifico: { n: 'Pacífico (R3)', a: 13.92, b: 0.19, c: 0.58, d: 0.20 },
  orinoquia: { n: 'Orinoquía y Amazonía (R4)', a: 5.53, b: 0.17, c: 0.63, d: 0.42 },
};
export function idfVDG(region, T, tMin, M) { const k = IDF_REGIONS[region]; return k && T > 0 && tMin > 0 && M > 0 ? k.a * T ** k.b * M ** k.d / (tMin / 60) ** k.c : 0; }
/** IDF de estación (forma usual del IDEAM): i = K·T^m / (t + c)^n, t en min. */
export const idfStation = ({ K, m, c, n }, T, tMin) => (K > 0 && T > 0 && tMin > 0 ? K * T ** m / (tMin + c) ** n : 0);

/** Tiempos de concentración en MINUTOS. L cauce principal, S pendiente (m/m), H desnivel (m). */
export const TC = {
  /** Kirpich (1940): tc = 0,0195·L^0,77·S^−0,385, L en m. */
  kirpich: (Lm, S) => (Lm > 0 && S > 0 ? 0.0195 * Lm ** 0.77 * S ** -0.385 : 0),
  /** Témez (1978): tc[h] = 0,3·(L / S^0,25)^0,76, L en km. */
  temez: (Lkm, S) => (Lkm > 0 && S > 0 ? 0.3 * (Lkm / S ** 0.25) ** 0.76 * 60 : 0),
  /** California Culverts Practice (1942): tc = 57·(L³/H)^0,385, L en km, H en m. */
  california: (Lkm, H) => (Lkm > 0 && H > 0 ? 57 * (Lkm ** 3 / H) ** 0.385 : 0),
  /** Giandotti (1934): tc[h] = (4√A + 1,5L) / (0,8·√Hm), A km², L km, Hm altura media sobre la salida (m). */
  giandotti: (Akm2, Lkm, Hm) => (Akm2 > 0 && Lkm > 0 && Hm > 0 ? (4 * Math.sqrt(Akm2) + 1.5 * Lkm) / (0.8 * Math.sqrt(Hm)) * 60 : 0),
};
/** Método racional: Q [m³/s] = C·i·A / 3,6 (i mm/h, A km²). Válido para cuencas pequeñas (≈ ≤ 2,5 km², INVÍAS 2009). */
export const rational = (C, i, Akm2) => C * i * Akm2 / 3.6;
/** NRCS (SCS) número de curva: Q = (P − 0,2S)² / (P + 0,8S), S = 25 400/CN − 254 (mm). */
export function scsRunoff(P, CN) { const S = 25400 / CN - 254, Ia = 0.2 * S; return P > Ia ? sq(P - Ia) / (P + 0.8 * S) : 0; }
/** Coeficientes de escorrentía C orientativos (Chow, Maidment y Mays, 1988; T 5–10 años). */
export const RUNOFF_C = [['Pavimento asfáltico o concreto', 0.85], ['Techos', 0.85], ['Afirmado / gravilla', 0.55], ['Zona urbana densa', 0.75], ['Zona residencial', 0.45],
  ['Pastos, pendiente < 2 %', 0.25], ['Pastos, pendiente 2–7 %', 0.33], ['Pastos, pendiente > 7 %', 0.40], ['Cultivos, pendiente media', 0.40], ['Bosque', 0.25], ['Suelo desnudo arcilloso', 0.60]];
/** Forma de la cuenca: Gravelius Kc = 0,282·P/√A (A km², P km) y factor de forma Kf = A/L². */
export const basinShape = (Akm2, Pkm, Lkm) => ({ kc: Akm2 > 0 ? 0.282 * Pkm / Math.sqrt(Akm2) : 0, kf: Lkm > 0 ? Akm2 / (Lkm * Lkm) : 0 });

// ======================================================================
// Laboratorio de suelos
// ======================================================================
/** Tamices ASTM E11 usados en INV E-123 (mm). */
export const SIEVES = [['3"', 75], ['2"', 50], ['1½"', 37.5], ['1"', 25], ['¾"', 19], ['⅜"', 9.5], ['N.º 4', 4.75], ['N.º 10', 2], ['N.º 20', 0.85], ['N.º 40', 0.425], ['N.º 60', 0.25], ['N.º 100', 0.15], ['N.º 200', 0.075]];

/** Contenido de humedad (INV E-122): w = (M_húmedo − M_seco)/(M_seco − M_recipiente)·100. */
export const moisture = (wet, dry, tare = 0) => (dry - tare > 0 ? (wet - dry) / (dry - tare) * 100 : 0);

/** Diámetro con p % que pasa, interpolando en escala logarítmica (D10, D30, D60). */
export function dAt(curve, p) {
  const c = [...curve].filter((r) => r.mm > 0).sort((a, b) => a.mm - b.mm);
  for (let i = 0; i < c.length - 1; i++) {
    const a = c[i], b = c[i + 1];
    if ((a.pass <= p && b.pass >= p) && b.pass !== a.pass) return 10 ** (Math.log10(a.mm) + (p - a.pass) / (b.pass - a.pass) * (Math.log10(b.mm) - Math.log10(a.mm)));
  }
  return NaN; // fuera del rango ensayado (p. ej. D10 cuando pasan más del 10 % por el N.º 200)
}

/**
 * Granulometría por tamizado (INV E-123-13). sieves: [{mm, ret}] masas retenidas (g), total = masa seca total (g)
 * (si el lavado por el N.º 200 se hizo, total incluye lo lavado). Devuelve % pasa, D10/D30/D60, Cu, Cc y fracciones.
 */
export function gradation(sieves, total) {
  const s = [...sieves].sort((a, b) => b.mm - a.mm); let cum = 0;
  const rows = s.map((r) => { cum += r.ret || 0; return { mm: r.mm, ret: r.ret || 0, pct: total ? (r.ret || 0) / total * 100 : 0, cum: total ? cum / total * 100 : 0, pass: total ? 100 - cum / total * 100 : 0 }; });
  const passAt = (mm) => { const r = rows.find((x) => Math.abs(x.mm - mm) < 1e-6); if (r) return r.pass; const c = [{ mm: 1e9, pass: 100 }, ...rows]; for (let i = 0; i < c.length - 1; i++) if (c[i].mm >= mm && c[i + 1].mm <= mm) { const a = c[i], b = c[i + 1], t = (Math.log10(mm) - Math.log10(b.mm)) / (Math.log10(Math.min(a.mm, 1e3)) - Math.log10(b.mm)); return b.pass + t * (a.pass - b.pass); } return NaN; };
  const p4 = passAt(4.75), p200 = passAt(0.075), pan = total - cum;
  const D10 = dAt(rows, 10), D30 = dAt(rows, 30), D60 = dAt(rows, 60);
  return { rows, D10, D30, D60, Cu: D60 / D10, Cc: D30 * D30 / (D10 * D60), gravel: 100 - p4, sand: p4 - p200, fines: p200, pan, lost: pan };
}

/** Límite líquido (INV E-125-13): recta w = a + b·log10(N) con ≥ 3 puntos (N entre 15 y 35) → LL = w a 25 golpes. */
export function liquidLimit(trials) {
  const t = trials.filter((x) => x.N > 0 && Number.isFinite(x.w));
  if (t.length === 1) return { LL: t[0].w * (t[0].N / 25) ** 0.121, flowIndex: NaN, method: 'un punto (N/25)^0,121', r2: NaN };
  const xs = t.map((x) => Math.log10(x.N)), ys = t.map((x) => x.w), n = t.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += sq(xs[i] - mx); syy += sq(ys[i] - my); }
  const b = sxy / sxx, a = my - b * mx;
  return { LL: a + b * Math.log10(25), flowIndex: -b, a, b, method: 'curva de fluidez', r2: syy ? sq(sxy) / (sxx * syy) : 1 };
}
/** Límite plástico (INV E-126-13): promedio de dos determinaciones; repetir si difieren más de 1,4 puntos (precisión de un operador). */
export function plasticLimit(ws) { const v = ws.filter(Number.isFinite); const PL = v.reduce((a, b) => a + b, 0) / (v.length || 1); return { PL, ok: v.length < 2 || Math.max(...v) - Math.min(...v) <= 1.4 }; }

/** Carta de plasticidad de Casagrande: línea A: IP = 0,73(LL − 20); línea U: IP = 0,9(LL − 8). */
export function plasticity(LL, PI) {
  const A = 0.73 * (LL - 20), U = 0.9 * (LL - 8);
  let g;
  if (PI < 4 || PI < A) g = LL >= 50 ? 'MH' : 'ML';
  else if (PI <= 7 && PI >= 4 && LL < 50) g = 'CL-ML';
  else g = LL >= 50 ? 'CH' : 'CL';
  if (PI < 4 && LL < 50) g = 'ML';
  return { group: g, A, U, aboveU: PI > U };
}
const FINE_NAMES = { CL: 'Arcilla de baja plasticidad', CH: 'Arcilla de alta plasticidad', ML: 'Limo de baja plasticidad', MH: 'Limo de alta plasticidad', 'CL-ML': 'Arcilla limosa' };

/** Clasificación USCS (ASTM D2487) a partir de granulometría y límites. */
export function uscs({ gravel, sand, fines, Cu, Cc, LL = NaN, PI = NaN, organic = false }) {
  const fin = Number.isFinite(LL) && Number.isFinite(PI) ? plasticity(LL, PI).group : null;
  if (fines >= 50) {
    if (organic) return { symbol: LL >= 50 ? 'OH' : 'OL', name: 'Suelo orgánico' };
    if (!fin) return { symbol: '?', name: 'Suelo fino: faltan los límites de Atterberg' };
    return { symbol: fin, name: FINE_NAMES[fin] + (sand + gravel >= 30 ? (sand >= gravel ? ' arenosa' : ' con grava') : '') };
  }
  const G_ = gravel > sand, pre = G_ ? 'G' : 'S', base = G_ ? 'Grava' : 'Arena';
  const well = G_ ? Cu >= 4 && Cc >= 1 && Cc <= 3 : Cu >= 6 && Cc >= 1 && Cc <= 3;
  const grad = (well ? 'W' : 'P'), gname = well ? ' bien gradada' : ' mal gradada';
  const fineSuf = () => (!fin ? 'M' : fin === 'CL-ML' ? 'C-M' : fin.startsWith('C') ? 'C' : 'M');
  if (fines < 5) return { symbol: pre + grad, name: base + gname };
  if (fines <= 12) { const f = fineSuf() === 'C-M' ? 'C' : fineSuf(); return { symbol: `${pre}${grad}-${pre}${f}`, name: `${base}${gname} con ${f === 'C' ? 'arcilla' : 'limo'}` }; }
  const f = fineSuf();
  return { symbol: pre + f, name: `${base} ${f === 'C' ? 'arcillosa' : f === 'C-M' ? 'limo-arcillosa' : 'limosa'}` };
}

/** Moldes del ensayo Proctor (INV E-141/E-142): volumen nominal en cm³. */
export const MOLDS = { '4"': 943.9, '6"': 2124 };
export const PROCTOR = {
  estandar: { n: 'Estándar INV E-141-13', energy: 600, layers: 3, blows: '25 (molde 4") o 56 (molde 6")', hammer: '24,4 N, caída 305 mm' },
  modificado: { n: 'Modificado INV E-142-13', energy: 2700, layers: 5, blows: '25 (molde 4") o 56 (molde 6")', hammer: '44,5 N, caída 457 mm' },
};
/**
 * Proctor: trials [{wetG (masa de suelo húmedo compactado, g), w (%)}], volumen del molde (cm³), Gs.
 * γ = M·g/V; γd = γ/(1 + w). Ajuste parabólico γd = a + b·w + c·w² → w_ópt = −b/2c, γd,máx.
 * Curva de saturación total (cero vacíos): γd = Gs·γw / (1 + w·Gs).
 */
export function proctor(trials, volCm3, Gs = 2.65) {
  const pts = trials.filter((t) => t.wetG > 0 && Number.isFinite(t.w)).map((t) => {
    const rho = t.wetG / volCm3, gamma = rho * G, gd = gamma / (1 + t.w / 100);
    return { w: t.w, rho, gamma, gd, rhod: rho / (1 + t.w / 100), sat: Gs && gd < Gs * G ? t.w / 100 * Gs / (Gs * G / gd - 1) * 100 : NaN };
  });
  let fit = null;
  if (pts.length >= 3) {
    // mínimos cuadrados para y = a + b·x + c·x² (ecuaciones normales)
    let S0 = pts.length, S1 = 0, S2 = 0, S3 = 0, S4 = 0, T0 = 0, T1 = 0, T2 = 0;
    for (const p of pts) { const x = p.w, y = p.gd; S1 += x; S2 += x * x; S3 += x ** 3; S4 += x ** 4; T0 += y; T1 += x * y; T2 += x * x * y; }
    const M = [[S0, S1, S2, T0], [S1, S2, S3, T1], [S2, S3, S4, T2]];
    for (let i = 0; i < 3; i++) { let p = i; for (let r = i + 1; r < 3; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r; [M[i], M[p]] = [M[p], M[i]]; for (let r = 0; r < 3; r++) if (r !== i) { const f = M[r][i] / M[i][i]; for (let c = i; c < 4; c++) M[r][c] -= f * M[i][c]; } }
    const a = M[0][3] / M[0][0], b = M[1][3] / M[1][1], c = M[2][3] / M[2][2];
    if (c < 0) { const wopt = -b / (2 * c); fit = { a, b, c, wopt, gdmax: a + b * wopt + c * wopt * wopt, f: (w) => a + b * w + c * w * w }; }
  }
  const best = pts.reduce((m, p) => (!m || p.gd > m.gd ? p : m), null);
  return { pts, fit, wopt: fit ? fit.wopt : best?.w ?? NaN, gdmax: fit ? fit.gdmax : best?.gd ?? NaN, zav: (w) => Gs * G / (1 + w / 100 * Gs), Gs };
}
/** Grado de compactación en campo: GC = γd,campo / γd,máx × 100. */
export const compaction = (gdField, gdMax) => (gdMax > 0 ? gdField / gdMax * 100 : 0);

// ======================================================================
// Fisuras (inspección con la cámara)
// ======================================================================
/** Ancho razonable de fisura, ACI 224R-01 tabla 4.1 (mm). */
export const ACI_CRACK = [['seco', 'Aire seco o con protección', 0.41], ['humedo', 'Humedad, aire húmedo, suelo', 0.30], ['deshielo', 'Químicos descongelantes', 0.18], ['mar', 'Agua de mar o rocío marino', 0.15], ['agua', 'Estructuras que retienen agua', 0.10]];
/** Clase de la fisura por ancho y comparación con el límite ACI para la exposición. */
export function crackClass(wMm, exposure = 'humedo') {
  const lim = (ACI_CRACK.find((e) => e[0] === exposure) || ACI_CRACK[1])[2];
  const cls = wMm < 0.1 ? 'Capilar' : wMm < 0.3 ? 'Fina' : wMm < 1 ? 'Media' : wMm < 5 ? 'Ancha' : 'Muy ancha (posible falla estructural)';
  return { cls, limit: lim, ok: wMm <= lim, ratio: wMm / lim };
}
/** Escala de la foto con una referencia de largo conocido: mm por píxel. Tarjeta ISO/IEC 7810 ID-1: 85,60 × 53,98 mm. */
export const mmPerPx = (refPx, refMm) => (refPx > 0 ? refMm / refPx : NaN);
/**
 * Ancho de la fisura en píxeles a partir del perfil de brillo perpendicular (más oscuro = fisura):
 * ancho a media profundidad (FWHM) entre el fondo (mediana de los extremos) y el mínimo.
 */
export function crackWidthPx(profile) {
  const v = profile.filter(Number.isFinite); if (v.length < 5) return NaN;
  const ends = [...v.slice(0, Math.max(2, v.length >> 3)), ...v.slice(-Math.max(2, v.length >> 3))].sort((a, b) => a - b);
  const bg = ends[ends.length >> 1]; let mi = 0; v.forEach((x, i) => { if (x < v[mi]) mi = i; });
  const half = (bg + v[mi]) / 2; if (bg - v[mi] < 8) return 0; // sin contraste: no hay fisura visible
  let l = mi; while (l > 0 && v[l - 1] < half) l--; let r = mi; while (r < v.length - 1 && v[r + 1] < half) r++;
  const fl = l > 0 ? (half - v[l]) / (v[l - 1] - v[l]) : 0, fr = r < v.length - 1 ? (half - v[r]) / (v[r + 1] - v[r]) : 0;
  return r - l + 1 + Math.max(0, Math.min(1, fl)) + Math.max(0, Math.min(1, fr)) - 1;
}
/** Evolución de una fisura (mismo código) en el tiempo: tasa mm/mes y alerta si crece. */
export function crackTrend(series) {
  const s = series.filter((x) => x.date && x.widthMm > 0).sort((a, b) => a.date.localeCompare(b.date));
  if (s.length < 2) return { rate: 0, growth: 0, active: false, n: s.length };
  const d0 = new Date(s[0].date), d1 = new Date(s[s.length - 1].date), months = (d1 - d0) / 2.6298e9;
  const growth = s[s.length - 1].widthMm - s[0].widthMm;
  return { rate: months > 0 ? growth / months : 0, growth, active: growth > 0.1, n: s.length }; // 0,1 mm ≈ resolución de un fisurómetro
}

// ======================================================================
// Cubicación de agregados y concreto
// ======================================================================
export const PILES = {
  cono: { n: 'Cono', f: ({ r, h }) => Math.PI * r * r * h / 3 },
  prisma: { n: 'Pila alargada (prisma triangular)', f: ({ b, h, L }) => b * h / 2 * L },
  tronco: { n: 'Tronco de pirámide (base A1, cima A2)', f: ({ A1, A2, h }) => frustum(A1, A2, h) },
  pila: { n: 'Pila con extremos cónicos (prisma + cono)', f: ({ b, h, L }) => b * h / 2 * L + Math.PI * sq(b / 2) * h / 3 },
};
/** Pesos unitarios sueltos orientativos (t/m³) para pasar de volumen a masa. */
export const BULK = [['Arena de río', 1.55], ['Grava triturada ¾"', 1.5], ['Recebo / afirmado', 1.8], ['Base granular', 1.9], ['Piedra media zonga', 1.6], ['Tierra común suelta', 1.3], ['Cemento', 1.44]];
/**
 * Dosificación volumétrica 1 : a : g (cemento : arena : grava) por el método del volumen seco:
 * volumen seco = 1,54 × volumen húmedo (vacíos y abundamiento). Cemento suelto 1440 kg/m³, bulto 50 kg.
 */
export function concreteMix(a, g, vol = 1, wc = 0.5, factor = 1.54) {
  const parts = 1 + a + g, dry = vol * factor, cemM3 = dry / parts, cemKg = cemM3 * 1440;
  return { cemKg, bags: cemKg / 50, sandM3: cemM3 * a, gravelM3: cemM3 * g, waterL: cemKg * wc };
}
/** Viajes de volqueta (capacidad colmada en m³). */
export const trips = (vol, cap = 6) => (cap > 0 ? Math.ceil(vol / cap - 1e-9) : 0);
