// Gemelo digital del terreno: cálculos sobre un modelo de elevación en malla (sin DOM, se prueba en Node).
//  · Reservorio: nivel → espejo de agua y volumen; curva cota–área–volumen; cota de rebose; muro virtual.
//  · Quebradas: relleno de depresiones (priority-flood), dirección D8, acumulación, red de drenaje,
//    subcuencas por tramo, índice de Melton y escorrentía/caudal pico con SCS (NRCS NEH-630/NEH-4).
// Malla: Z Float32Array fila a fila (fila 0 = norte), w columnas, h filas, celda dx (E-O) por dy (N-S) en metros.

const DIRS = [[0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1]]; // [dfila, dcol]: E, SE, S, SO, O, NO, N, NE

/** Montículo binario mínimo por prioridad (clave numérica). */
class Heap {
  constructor() { this.k = []; this.v = []; }
  get size() { return this.k.length; }
  push(key, val) {
    const k = this.k, v = this.v; let i = k.length; k.push(key); v.push(val);
    while (i > 0) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; }
    k[i] = key; v[i] = val;
  }
  pop() {
    const k = this.k, v = this.v, top = v[0], lk = k.pop(), lv = v.pop(), n = k.length;
    if (n) {
      let i = 0;
      for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && k[c + 1] < k[c]) c++; if (k[c] >= lk) break; k[i] = k[c]; v[i] = v[c]; i = c; }
      k[i] = lk; v[i] = lv;
    }
    return top;
  }
  peekKey() { return this.k[0]; }
}

const okZ = (z) => Number.isFinite(z);

/** Relleno de depresiones con pendiente mínima (Barnes et al. 2014, priority-flood + ε): todo drena al borde. */
export function fillDepressions(Z, w, h, eps = 1e-3) {
  const F = Float32Array.from(Z), seen = new Uint8Array(w * h), q = new Heap();
  for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) {
    const k = i * w + j;
    if (!okZ(Z[k])) { seen[k] = 1; continue; }
    // borde de la malla o vecino sin dato: salida natural del agua
    let edge = i === 0 || j === 0 || i === h - 1 || j === w - 1;
    if (!edge) for (const [di, dj] of DIRS) if (!okZ(Z[(i + di) * w + j + dj])) { edge = true; break; }
    if (edge) { seen[k] = 1; q.push(F[k], k); }
  }
  while (q.size) {
    const k = q.pop(), i = (k / w) | 0, j = k - i * w;
    for (const [di, dj] of DIRS) {
      const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= h || b >= w) continue;
      const n = a * w + b; if (seen[n]) continue; seen[n] = 1;
      if (F[n] <= F[k] + eps) F[n] = F[k] + eps;
      q.push(F[n], n);
    }
  }
  return F;
}

/** Dirección D8 (índice en DIRS, −1 = sale de la malla o sin dato) por máxima pendiente sobre el DEM rellenado. */
export function flowD8(F, w, h, dx, dy) {
  const dir = new Int8Array(w * h).fill(-1), dd = DIRS.map(([di, dj]) => Math.hypot(di * dy, dj * dx));
  for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) {
    const k = i * w + j; if (!okZ(F[k])) continue;
    let best = 0, bd = -1;
    for (let d = 0; d < 8; d++) {
      const a = i + DIRS[d][0], b = j + DIRS[d][1];
      if (a < 0 || b < 0 || a >= h || b >= w) continue;
      const z = F[a * w + b]; if (!okZ(z)) continue;
      const s = (F[k] - z) / dd[d]; if (s > best) { best = s; bd = d; }
    }
    dir[k] = bd;
  }
  return dir;
}
const down = (k, d, w) => (d < 0 ? -1 : k + DIRS[d][0] * w + DIRS[d][1]);

/** Orden topológico (de cabecera a salida) y acumulación de flujo en celdas (cada celda cuenta 1). */
export function flowAccumulation(dir, w, h) {
  const N = w * h, indeg = new Uint8Array(N), acc = new Float32Array(N), order = new Int32Array(N);
  for (let k = 0; k < N; k++) { const n = down(k, dir[k], w); if (n >= 0) indeg[n]++; }
  let head = 0, tail = 0;
  for (let k = 0; k < N; k++) if (!indeg[k]) order[tail++] = k;
  while (head < tail) { const k = order[head++]; const n = down(k, dir[k], w); if (n >= 0 && --indeg[n] === 0) order[tail++] = n; }
  for (let t = 0; t < tail; t++) { const k = order[t]; acc[k] += 1; const n = down(k, dir[k], w); if (n >= 0) acc[n] += acc[k]; }
  return { acc, order: order.subarray(0, tail) };
}

/**
 * Red de drenaje y subcuencas. thrCells = celdas mínimas aportantes para que nazca un cauce.
 * Devuelve tramos (entre nacientes, confluencias y salidas) con su cuenca total y su subcuenca propia.
 */
export function streamNetwork(Z, w, h, dx, dy, thrCells) {
  const N = w * h, F = fillDepressions(Z, w, h), dir = flowD8(F, w, h, dx, dy), { acc, order } = flowAccumulation(dir, w, h), cellA = dx * dy;
  const isS = new Uint8Array(N); for (let k = 0; k < N; k++) if (acc[k] >= thrCells && okZ(Z[k])) isS[k] = 1;
  const upS = new Uint8Array(N); for (let k = 0; k < N; k++) if (isS[k]) { const n = down(k, dir[k], w); if (n >= 0 && isS[n]) upS[n]++; }
  // longitud del recorrido más largo aguas arriba y cota máxima de la cuenca (para tc y Melton)
  const L = new Float32Array(N), zmax = Float32Array.from(Z, (z) => (okZ(z) ? z : -Infinity)), dd = DIRS.map(([di, dj]) => Math.hypot(di * dy, dj * dx));
  for (const k of order) { const n = down(k, dir[k], w); if (n < 0) continue; const l = L[k] + dd[dir[k]]; if (l > L[n]) L[n] = l; if (zmax[k] > zmax[n]) zmax[n] = zmax[k]; }
  const linkOf = new Int32Array(N).fill(-1), links = [];
  // un tramo empieza en una naciente (sin cauce aguas arriba) o justo debajo de una confluencia
  const starts = []; for (let k = 0; k < N; k++) if (isS[k] && upS[k] !== 1) starts.push(k);
  for (const s of starts) {
    if (linkOf[s] >= 0) continue;
    const id = links.length, cells = []; let k = s;
    for (;;) {
      linkOf[k] = id; cells.push(k);
      const n = down(k, dir[k], w); if (n < 0 || !isS[n] || upS[n] !== 1 || linkOf[n] >= 0) break; k = n;
    }
    const out = cells[cells.length - 1], nx = down(out, dir[out], w);
    links.push({ id, cells, out, next: nx >= 0 && isS[nx] ? nx : -1, head: upS[s] === 0 });
  }
  // tramo de destino, orden de Strahler y subcuenca propia (cada celda drena primero a un tramo)
  for (const l of links) l.down = l.next >= 0 ? linkOf[l.next] : -1;
  const ups = links.map(() => []); for (const l of links) if (l.down >= 0) ups[l.down].push(l.id);
  const ord = new Int8Array(links.length), calc = (i) => { if (ord[i]) return ord[i]; const u = ups[i].map(calc); if (!u.length) return (ord[i] = 1); const m = Math.max(...u); return (ord[i] = u.filter((x) => x === m).length > 1 ? m + 1 : m); };
  const basin = new Int32Array(N).fill(-1); for (let t = order.length - 1; t >= 0; t--) { const k = order[t]; if (linkOf[k] >= 0) { basin[k] = linkOf[k]; continue; } const n = down(k, dir[k], w); if (n >= 0) basin[k] = basin[n]; }
  const own = new Float64Array(links.length); for (let k = 0; k < N; k++) if (basin[k] >= 0) own[basin[k]]++;
  for (const l of links) {
    calc(l.id);
    const top = l.cells[0], o = l.out, len = l.cells.slice(1).reduce((a, k, i) => a + dd[dir[l.cells[i]]], 0) + dd[Math.max(0, dir[o])] * 0.5;
    const A = acc[o] * cellA, H = Math.max(0, zmax[o] - Z[o]), Lmax = L[o] + dd[Math.max(0, dir[o])] * 0.5;
    Object.assign(l, { order: ord[l.id], areaM2: A, ownM2: own[l.id] * cellA, lenM: len, zTop: Z[top], zOut: Z[o], slope: len > 0 ? Math.max(0, Z[top] - Z[o]) / len : 0,
      reliefM: H, lmaxM: Lmax, sMean: Lmax > 0 ? H / Lmax : 0, melton: A > 0 ? (H / 1000) / Math.sqrt(A / 1e6) : 0 });
  }
  return { links, linkOf, basin, acc, dir, F, order, cellA };
}

/** Clase de Melton (Wilford et al. 2004): ≥ 0,6 flujo de detritos; 0,3–0,6 crecida con detritos; < 0,3 crecida. */
export const meltonClass = (m) => (m >= 0.6 ? 'flujo de detritos' : m >= 0.3 ? 'crecida con detritos' : 'crecida de agua');

/** Escorrentía directa SCS-CN (mm) con Ia = 0,2·S. */
export function scsQ(Pmm, CN) { if (!(CN > 0 && CN <= 100) || !(Pmm > 0)) return 0; const S = 25400 / CN - 254, Ia = 0.2 * S; return Pmm > Ia ? (Pmm - Ia) ** 2 / (Pmm + 0.8 * S) : 0; }

/** Tiempo de concentración de Kirpich (min): L en m, S en m/m. */
export const kirpich = (Lm, S) => (Lm > 0 && S > 0 ? 0.0195 * Lm ** 0.77 * Math.max(S, 1e-4) ** -0.385 : 0);

/**
 * Caudal pico por hidrograma unitario triangular SCS: qp = 0,208·A·Q / Tp (m³/s; A km², Q mm, Tp h),
 * Tp = D/2 + 0,6·tc. D = duración de la lluvia efectiva (h). Devuelve {Q mm, V m³, qp m³/s, tcMin, TpH}.
 */
export function stormResponse({ Pmm, Dh, CN, areaM2, lenM, sMean }) {
  const Q = scsQ(Pmm, CN), tc = Math.max(kirpich(lenM, sMean), 5), Tp = Math.max(Dh, 0.1) / 2 + 0.6 * tc / 60, Akm = areaM2 / 1e6;
  return { Q, V: Q / 1000 * areaM2, qp: Tp > 0 ? 0.208 * Akm * Q / Tp : 0, tcMin: tc, TpH: Tp };
}

/** Número de curva NRCS (TR-55, condición de humedad II) por cobertura y grupo hidrológico A–D. */
export const CN_TABLE = [
  ['Bosque denso / rastrojo alto', [30, 55, 70, 77]], ['Bosque ralo o café con sombrío', [45, 66, 77, 83]], ['Pasto en buen estado', [39, 61, 74, 80]],
  ['Pasto degradado / sobrepastoreo', [68, 79, 86, 89]], ['Cultivo en surcos, en contorno', [65, 75, 82, 86]], ['Cultivo en surcos, a favor de la pendiente', [72, 81, 88, 91]],
  ['Suelo desnudo / quemado', [77, 86, 91, 94]], ['Caminos y zona urbana', [83, 89, 92, 93]],
];

// ---------------- reservorio ----------------

/**
 * Cota de llenado de cada celda vista desde la semilla: la mínima, sobre todos los caminos, de la cota más alta
 * del camino (Dijkstra minimax). Una celda queda bajo el agua al nivel L si y solo si m[k] < L (y Z[k] < L).
 * Devuelve también la cota de rebose (la menor m[k] en el borde de la malla o junto a celdas sin dato).
 */
export function fillLevels(Z, w, h, seed) {
  const N = w * h, m = new Float32Array(N).fill(Infinity), q = new Heap(); let spill = Infinity, spillK = -1;
  if (!okZ(Z[seed])) throw new Error('El punto elegido no tiene elevación.');
  m[seed] = Z[seed]; q.push(Z[seed], seed);
  const done = new Uint8Array(N);
  while (q.size) {
    const k = q.pop(); if (done[k]) continue; done[k] = 1;
    const i = (k / w) | 0, j = k - i * w, mk = m[k];
    if (mk >= spill) break; // lo que falta queda por encima del rebose
    let edge = i === 0 || j === 0 || i === h - 1 || j === w - 1;
    for (const [di, dj] of DIRS) { const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= h || b >= w) continue; if (!okZ(Z[a * w + b])) edge = true; }
    if (edge && mk < spill) { spill = mk; spillK = k; continue; }
    for (const [di, dj] of DIRS) {
      const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= h || b >= w) continue;
      const n = a * w + b; if (done[n] || !okZ(Z[n])) continue;
      const v = Math.max(mk, Z[n]); if (v < m[n]) { m[n] = v; q.push(v, n); }
    }
  }
  return { m, spill, spillK };
}

/** Espejo, volumen y profundidades al nivel L. cellA en m². */
export function poolAt(Z, m, L, cellA) {
  let n = 0, vol = 0, dmax = 0;
  for (let k = 0; k < Z.length; k++) { if (!(m[k] < L) || !(Z[k] < L)) continue; const d = L - Z[k]; n++; vol += d; if (d > dmax) dmax = d; }
  const area = n * cellA; return { cells: n, areaM2: area, volM3: vol * cellA, depthMax: dmax, depthMean: n ? vol / n : 0 };
}

/** Máscara del agua al nivel L (1 = agua). */
export function poolMask(Z, m, L) { const out = new Uint8Array(Z.length); for (let k = 0; k < Z.length; k++) out[k] = m[k] < L && Z[k] < L ? 1 : 0; return out; }

/** Curva cota–área–volumen entre z0 y z1 en n pasos (exacta sobre la malla: una sola pasada ordenada). */
export function stageCurve(Z, m, z0, z1, cellA, n = 40) {
  const cells = []; for (let k = 0; k < Z.length; k++) if (Number.isFinite(m[k]) && m[k] < z1) cells.push(k);
  cells.sort((a, b) => m[a] - m[b]);
  const out = []; let p = 0, cnt = 0, sumZ = 0;
  for (let s = 0; s <= n; s++) {
    const L = z0 + (z1 - z0) * s / n;
    while (p < cells.length && m[cells[p]] < L) { cnt++; sumZ += Z[cells[p]]; p++; }
    out.push({ z: L, areaM2: cnt * cellA, volM3: Math.max(0, (cnt * L - sumZ) * cellA) });
  }
  return out;
}

/** Interpola en la curva: dado un campo (areaM2 o volM3) devuelve el punto {z, areaM2, volM3}. */
export function curveAt(curve, key, v) {
  if (!curve.length) return null; if (v <= curve[0][key]) return { ...curve[0] };
  for (let i = 1; i < curve.length; i++) {
    const a = curve[i - 1], b = curve[i]; if (v > b[key]) continue;
    const t = b[key] > a[key] ? (v - a[key]) / (b[key] - a[key]) : 0;
    return { z: a.z + t * (b.z - a.z), areaM2: a.areaM2 + t * (b.areaM2 - a.areaM2), volM3: a.volM3 + t * (b.volM3 - a.volM3) };
  }
  return { ...curve[curve.length - 1] };
}

/** Celdas de la malla sobre el segmento entre dos celdas (Bresenham, 8-conexo cerrado en 4 para que no filtre). */
export function lineCells(w, h, [i0, j0], [i1, j1]) {
  const out = [], main = [], di = Math.abs(i1 - i0), dj = Math.abs(j1 - j0), si = i0 < i1 ? 1 : -1, sj = j0 < j1 ? 1 : -1; let e = dj - di, i = i0, j = j0;
  const add = (a, b) => { if (a >= 0 && b >= 0 && a < h && b < w) out.push(a * w + b); };
  for (;;) {
    add(i, j); if (i >= 0 && j >= 0 && i < h && j < w) main.push(i * w + j); if (i === i1 && j === j1) break;
    const e2 = 2 * e;
    if (e2 > -di && e2 < dj) { add(i, j + sj); } // paso diagonal: se añade la celda vecina para cerrar el muro
    if (e2 > -di) { e -= di; j += sj; }
    if (e2 < dj) { e += dj; i += si; }
  }
  const all = [...new Set(out)]; all.main = main; return all; // main: celdas del eje (para el volumen); all: también las que cierran los pasos diagonales
}

/**
 * Muro virtual: eleva las celdas del muro hasta la corona. Devuelve el DEM nuevo y el volumen del terraplén por
 * secciones trapeciales (corona b, taludes t:1 a ambos lados): A = h·(b + t·h), sobre las celdas del eje
 * (cells.main si existe), cada una con longitud cellLenM (longitud del eje ÷ número de celdas del eje).
 */
export function applyDam(Z, w, cells, crest, { crownM = 3, sideT = 2.5, cellLenM }) {
  const Z2 = Float32Array.from(Z); let vol = 0, hmax = 0, len = 0;
  for (const k of cells.main || cells) { if (!okZ(Z[k])) continue; const hh = crest - Z[k]; if (hh > 0) { vol += hh * (crownM + sideT * hh) * cellLenM; len += cellLenM; if (hh > hmax) hmax = hh; } }
  for (const k of cells) if (okZ(Z[k])) Z2[k] = Math.max(Z[k], crest);
  return { Z: Z2, fillM3: vol, hMax: hmax, lenM: len };
}

// ---------------- utilidades de malla ----------------

/** Celda de la malla para un punto (lat, lon) sobre bbox [O, S, E, N]. */
export const cellOf = (G, lat, lon) => { const j = Math.floor((lon - G.ox) / G.px), i = Math.floor((G.oy - lat) / G.py); return i >= 0 && j >= 0 && i < G.h && j < G.w ? [i, j] : null; };
/** Centro (lat, lon) de una celda. */
export const llOf = (G, i, j) => [G.oy - (i + 0.5) * G.py, G.ox + (j + 0.5) * G.px];
/** Tamaño de celda en metros (dx E-O, dy N-S) de una malla en grados. */
export function cellMeters(G) { const lat = G.oy - G.h * G.py / 2; return { dx: G.px * 111320 * Math.cos(lat * Math.PI / 180), dy: G.py * 110574 }; }

/** Pendiente en % (diferencias centradas). */
export function slopePct(Z, w, h, dx, dy) {
  const S = new Float32Array(w * h).fill(NaN);
  for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) {
    const g = (a, b) => Z[Math.min(h - 1, Math.max(0, a)) * w + Math.min(w - 1, Math.max(0, b))];
    const zx = (g(i, j + 1) - g(i, j - 1)) / ((Math.min(w - 1, j + 1) - Math.max(0, j - 1)) * dx), zy = (g(i + 1, j) - g(i - 1, j)) / ((Math.min(h - 1, i + 1) - Math.max(0, i - 1)) * dy);
    S[i * w + j] = Math.hypot(zx, zy) * 100;
  }
  return S;
}

/** Sombreado (0–1) con sol a azimut 315°, altura 45°. */
export function hillshade(Z, w, h, dx, dy, ex = 1) {
  // convención de ESRI: dz/dy = sur − norte (filas hacia abajo), aspecto = atan2(dz/dy, −dz/dx), azimut matemático = 450° − 315°
  const out = new Float32Array(w * h), azM = (135 * Math.PI) / 180, zen = (45 * Math.PI) / 180;
  for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) {
    const g = (a, b) => Z[Math.min(h - 1, Math.max(0, a)) * w + Math.min(w - 1, Math.max(0, b))];
    const zx = ((g(i, j + 1) - g(i, j - 1)) / (2 * dx)) * ex, zy = ((g(i + 1, j) - g(i - 1, j)) / (2 * dy)) * ex;
    const sl = Math.atan(Math.hypot(zx, zy)), asp = Math.atan2(zy, -zx);
    out[i * w + j] = Math.max(0, Math.cos(zen) * Math.cos(sl) + Math.sin(zen) * Math.sin(sl) * Math.cos(azM - asp));
  }
  return out;
}

/**
 * Agrupa los tramos en quebradas: en cada confluencia sigue aguas arriba el tramo de mayor cuenca (cauce principal,
 * como la ley de Hack); los demás afluentes empiezan quebrada nueva. Cada quebrada se describe por su tramo de salida
 * (el más bajo): cuenca total, recorrido más largo, Melton. Devuelve [{id, out, links:[ids], lenM}] de mayor a menor cuenca.
 */
export function quebradas(net) {
  const L = net.links, ups = L.map(() => []); for (const l of L) if (l.down >= 0) ups[l.down].push(l.id);
  const group = new Int32Array(L.length).fill(-1), out = [];
  const outlets = L.filter((l) => l.down < 0).sort((a, b) => b.areaM2 - a.areaM2);
  const stack = outlets.map((l) => [l.id, -1]);
  while (stack.length) {
    const [id, g0] = stack.pop(); let g = g0;
    if (g < 0) { g = out.length; out.push({ id: g, out: id, links: [], lenM: 0 }); }
    group[id] = g; out[g].links.push(id); out[g].lenM += L[id].lenM;
    const u = ups[id].sort((a, b) => L[b].areaM2 - L[a].areaM2);
    u.forEach((x, i) => stack.push([x, i === 0 ? g : -1]));
  }
  for (const q of out) Object.assign(q, { link: L[q.out], areaM2: L[q.out].areaM2, order: L[q.out].order });
  return { list: out.sort((a, b) => b.areaM2 - a.areaM2), group };
}
