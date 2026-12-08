// Lumetra · análisis de imágenes sin servidor (funciones puras, se prueban en Node).
// Ideas de los reels: detectree (copa píxel a píxel), DeepForest (copas individuales), Segment Geospatial (segmentar con un toque),
// Treepedia (índice de verde de una foto), conteo de palmas con el marco de siembra (palmas, por confirmar, huecos) y
// georreferenciación de una foto con puntos de control (transformación de 1.er orden).
// Una imagen es { w, h, data } con data RGBA (Uint8ClampedArray o Uint8Array), como ImageData.

const D2R = Math.PI / 180;

// ============================== índices de color ==============================
/** ExG en coordenadas cromáticas (Woebbecke 1995): 2g − r − b con r = R/(R+G+B). Rango −1…2; suelo ≈ −0,1…0,05, follaje ≈ 0,1…0,5. */
export function exgMap(img) {
  const n = img.w * img.h, out = new Float32Array(n), d = img.data;
  for (let k = 0; k < n; k++) {
    const R = d[k * 4], G = d[k * 4 + 1], B = d[k * 4 + 2], s = R + G + B;
    out[k] = s < 15 ? NaN : (2 * G - R - B) / s; // muy oscuro (sombra pura) = sin dato
  }
  return out;
}

/** Umbral de Otsu sobre valores finitos (256 clases entre mín y máx). */
export function otsu(vals) {
  let lo = Infinity, hi = -Infinity, n = 0;
  for (const v of vals) if (Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; n++; }
  if (!n || hi <= lo) return lo;
  const B = 256, hist = new Float64Array(B), sc = (B - 1) / (hi - lo);
  for (const v of vals) if (Number.isFinite(v)) hist[Math.round((v - lo) * sc)]++;
  let sum = 0; for (let i = 0; i < B; i++) sum += i * hist[i];
  let sB = 0, wB = 0, best = 0, bi = 0;
  for (let i = 0; i < B; i++) {
    wB += hist[i]; if (!wB) continue; const wF = n - wB; if (!wF) break;
    sB += i * hist[i]; const mB = sB / wB, mF = (sum - sB) / wF, between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; bi = i; }
  }
  return lo + (bi + 0.5) / sc;
}

/**
 * Cobertura de copa píxel a píxel (como detectree, sin entrenar): ExG + Otsu, con piso mínimo para que el suelo desnudo
 * no se vuelva «copa» cuando no hay árboles. inside(k) opcional limita el cálculo al lote.
 */
export function canopy(img, { inside = null, minThr = 0.05 } = {}) {
  const e = exgMap(img), sel = inside ? e.map((v, k) => (inside(k) ? v : NaN)) : e;
  const thr = Math.max(minThr, otsu(sel));
  const mask = new Uint8Array(e.length); let c = 0, n = 0;
  for (let k = 0; k < e.length; k++) { if (!Number.isFinite(sel[k])) continue; n++; if (sel[k] > thr) { mask[k] = 1; c++; } }
  return { mask, thr, coverPct: n ? c / n * 100 : 0, pixels: n, canopyPx: c };
}

/**
 * Índice de verde visible (Green View Index, Treepedia, MIT Senseable City): porcentaje de la foto ocupada por vegetación.
 * Clasificación por tono (HSV 50°–170°), saturación > 0,15 y brillo > 0,12, igual que el método de Li et al. 2015.
 */
export function greenView(img) {
  const n = img.w * img.h, d = img.data, mask = new Uint8Array(n); let g = 0;
  for (let k = 0; k < n; k++) {
    const r = d[k * 4] / 255, gg = d[k * 4 + 1] / 255, b = d[k * 4 + 2] / 255, mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), c = mx - mn;
    if (mx < 0.12 || c / (mx || 1) < 0.15 || mx !== gg && gg < r) continue;
    let h = 0; if (c) { if (mx === r) h = 60 * (((gg - b) / c) % 6); else if (mx === gg) h = 60 * ((b - r) / c + 2); else h = 60 * ((r - gg) / c + 4); }
    if (h < 0) h += 360;
    if (h >= 50 && h <= 170) { mask[k] = 1; g++; }
  }
  return { gvi: g / n * 100, mask };
}

// ============================== filtros ==============================
/** Desenfoque de caja separable (radio r en píxeles), ignora NaN. */
export function boxBlur(a, w, h, r) {
  r = Math.max(0, Math.round(r)); if (!r) return Float32Array.from(a);
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let s = 0, c = 0; const row = y * w;
    for (let x = -r; x < w; x++) {
      const xa = x + r; if (xa < w) { const v = a[row + xa]; if (Number.isFinite(v)) { s += v; c++; } }
      const xs = x - r - 1; if (xs >= 0) { const v = a[row + xs]; if (Number.isFinite(v)) { s -= v; c--; } }
      if (x >= 0) tmp[row + x] = c ? s / c : NaN;
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0, c = 0;
    for (let y = -r; y < h; y++) {
      const ya = y + r; if (ya < h) { const v = tmp[ya * w + x]; if (Number.isFinite(v)) { s += v; c++; } }
      const ys = y - r - 1; if (ys >= 0) { const v = tmp[ys * w + x]; if (Number.isFinite(v)) { s -= v; c--; } }
      if (y >= 0) out[y * w + x] = c ? s / c : NaN;
    }
  }
  return out;
}

/** Máximos locales: valor ≥ thr y mayor que todo vecino a menos de minDist píxeles (supresión de no máximos). */
export function findPeaks(score, w, h, { minDist = 5, thr = 0 } = {}) {
  const cand = [];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const v = score[y * w + x]; if (!(v >= thr)) continue;
    let m = true; for (let dy = -1; dy <= 1 && m; dy++) for (let dx = -1; dx <= 1; dx++) { if ((dx || dy) && score[(y + dy) * w + x + dx] > v) { m = false; break; } }
    if (m) cand.push({ x, y, v });
  }
  cand.sort((a, b) => b.v - a.v);
  const cell = Math.max(1, minDist), G = new Map(), key = (x, y) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`, out = [];
  const d2 = minDist * minDist;
  for (const p of cand) {
    const cx = Math.floor(p.x / cell), cy = Math.floor(p.y / cell); let ok = true;
    for (let i = -1; i <= 1 && ok; i++) for (let j = -1; j <= 1 && ok; j++) for (const q of G.get(`${cx + i},${cy + j}`) || []) if ((q.x - p.x) ** 2 + (q.y - p.y) ** 2 < d2) { ok = false; break; }
    if (!ok) continue;
    out.push(p); const k = key(p.x, p.y); if (!G.has(k)) G.set(k, []); G.get(k).push(p);
  }
  return out;
}

// ============================== marco de siembra ==============================
const median = (a) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Distancia al vecino más cercano de cada punto (rejilla de búsqueda). */
function nearestDists(P, cell) {
  const G = new Map(); P.forEach((p, i) => { const k = `${Math.floor(p.x / cell)},${Math.floor(p.y / cell)}`; if (!G.has(k)) G.set(k, []); G.get(k).push(i); });
  return P.map((p, i) => {
    let best = Infinity; const cx = Math.floor(p.x / cell), cy = Math.floor(p.y / cell);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const j of G.get(`${cx + a},${cy + b}`) || []) if (j !== i) best = Math.min(best, Math.hypot(P[j].x - p.x, P[j].y - p.y));
    return best;
  });
}

/**
 * Ajusta el marco de siembra a las plantas detectadas: separación s, rumbo de la línea θ y origen.
 * pattern 'tresbolillo' (triangular, líneas a s·sen60) o 'cuadro'. spacing en píxeles (si no, se estima con la mediana del vecino).
 */
export function latticeFit(peaks, { spacing = 0, pattern = 'tresbolillo' } = {}) {
  if (peaks.length < 4) return null;
  const P = peaks.slice(0, 4000);
  const s = spacing > 0 ? spacing : median(nearestDists(P, Math.max(4, 3 * median(nearestDists(P.slice(0, 300), 1e9)) || 50)).filter(Number.isFinite));
  if (!(s > 0)) return null;
  const per = pattern === 'cuadro' ? 90 : 60, k = 360 / per;
  // dirección dominante: media circular de los ángulos a los vecinos cercanos (mód. 60° o 90°)
  const cell = s * 1.3, G = new Map(); P.forEach((p, i) => { const key = `${Math.floor(p.x / cell)},${Math.floor(p.y / cell)}`; if (!G.has(key)) G.set(key, []); G.get(key).push(i); });
  let C = 0, S = 0;
  P.forEach((p, i) => {
    const cx = Math.floor(p.x / cell), cy = Math.floor(p.y / cell);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const j of G.get(`${cx + a},${cy + b}`) || []) {
      if (j <= i) continue; const dx = P[j].x - p.x, dy = P[j].y - p.y, d = Math.hypot(dx, dy);
      if (d < 0.75 * s || d > 1.25 * s) continue;
      const ang = Math.atan2(dy, dx) * k; C += Math.cos(ang); S += Math.sin(ang);
    }
  });
  const theta = Math.atan2(S, C) / k;
  const a1 = [s * Math.cos(theta), s * Math.sin(theta)], b = theta + per * D2R, a2 = [s * Math.cos(b), s * Math.sin(b)];
  const det = a1[0] * a2[1] - a1[1] * a2[0], inv = [[a2[1] / det, -a2[0] / det], [-a1[1] / det, a1[0] / det]];
  const uv = (x, y) => [inv[0][0] * x + inv[0][1] * y, inv[1][0] * x + inv[1][1] * y];
  // origen: fase media (circular) de todas las plantas en coordenadas del marco
  let cu = 0, su = 0, cv = 0, sv = 0;
  for (const p of P) { const [u, v] = uv(p.x, p.y); cu += Math.cos(2 * Math.PI * u) * p.v; su += Math.sin(2 * Math.PI * u) * p.v; cv += Math.cos(2 * Math.PI * v) * p.v; sv += Math.sin(2 * Math.PI * v) * p.v; }
  const fu = Math.atan2(su, cu) / (2 * Math.PI), fv = Math.atan2(sv, cv) / (2 * Math.PI);
  const o = [fu * a1[0] + fv * a2[0], fu * a1[1] + fv * a2[1]];
  const fit = { s, theta, thetaDeg: ((theta / D2R) % 180 + 180) % 180, a1, a2, o, pattern, uv: (x, y) => uv(x - o[0], y - o[1]), xy: (i, j) => [o[0] + i * a1[0] + j * a2[0], o[1] + i * a1[1] + j * a2[1]] };
  // calidad: % de plantas a menos de 0,25·s de un nodo
  let ok = 0; for (const p of P) { const [u, v] = fit.uv(p.x, p.y), [x, y] = fit.xy(Math.round(u), Math.round(v)); if (Math.hypot(x - p.x, y - p.y) < 0.25 * s) ok++; }
  fit.fitPct = ok / P.length * 100;
  return fit;
}

/** Nodos del marco dentro de la zona (inside(x,y) en píxeles), numerados por línea (j) y posición en la línea (i), desde 1. */
export function latticeNodes(fit, w, h, inside = () => true) {
  const corners = [[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => fit.uv(x, y));
  const iu = corners.map((c) => c[0]), jv = corners.map((c) => c[1]);
  const nodes = [];
  for (let j = Math.floor(Math.min(...jv)) - 1; j <= Math.ceil(Math.max(...jv)) + 1; j++) for (let i = Math.floor(Math.min(...iu)) - 1; i <= Math.ceil(Math.max(...iu)) + 1; i++) {
    const [x, y] = fit.xy(i, j); if (x < 0 || y < 0 || x >= w || y >= h || !inside(x, y)) continue; nodes.push({ i, j, x, y });
  }
  // numeración: línea 1 = la de menor j; palma 1 = la de menor i en su línea
  const js = [...new Set(nodes.map((n) => n.j))].sort((a, b) => a - b), jl = new Map(js.map((j, k) => [j, k + 1]));
  const byLine = new Map(); for (const n of nodes) { n.line = jl.get(n.j); if (!byLine.has(n.line)) byLine.set(n.line, []); byLine.get(n.line).push(n); }
  for (const arr of byLine.values()) arr.sort((a, b) => a.i - b.i).forEach((n, k) => (n.num = k + 1));
  return nodes;
}

/**
 * Conteo tipo «824 palmas, 202 por confirmar, 70 huecos»: cada nodo del marco se marca
 * palma (planta clara cerca), confirmar (planta débil o mancha verde) o hueco (nada: resembrar).
 */
export function classifyNodes(nodes, peaks, score, w, h, fit, { hi, light = null, thrL = Infinity }) {
  const s = fit.s, rr = 0.35 * s, cell = Math.max(2, rr), G = new Map();
  peaks.forEach((p, k) => { const key = `${Math.floor(p.x / cell)},${Math.floor(p.y / cell)}`; if (!G.has(key)) G.set(key, []); G.get(key).push(k); });
  const used = new Set(), R = Math.max(1, Math.round(0.3 * s));
  for (const n of nodes) {
    let best = -1, bd = Infinity; const cx = Math.floor(n.x / cell), cy = Math.floor(n.y / cell);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const k of G.get(`${cx + a},${cy + b}`) || []) { const d = Math.hypot(peaks[k].x - n.x, peaks[k].y - n.y); if (d < rr && d < bd && !used.has(k) && peaks[k].v >= hi) { bd = d; best = k; } }
    if (best >= 0) { used.add(best); n.v = peaks[best].v; n.px = peaks[best].x; n.py = peaks[best].y; n.st = 'palma'; continue; }
    // sin copa clara: ¿hay algo verde pequeño (palma joven, resiembra) cerca del nodo?
    let mx = -Infinity; if (light) for (let y = Math.max(0, Math.round(n.y) - R); y <= Math.min(h - 1, Math.round(n.y) + R); y++) for (let x = Math.max(0, Math.round(n.x) - R); x <= Math.min(w - 1, Math.round(n.x) + R); x++) { if ((x - n.x) ** 2 + (y - n.y) ** 2 > R * R) continue; const v = light[y * w + x]; if (v > mx) mx = v; }
    n.v = mx; n.st = mx >= thrL ? 'confirmar' : 'hueco';
  }
  // plantas claras fuera del marco (resiembras corridas, plantas de más)
  const extra = peaks.filter((p, k) => !used.has(k) && p.v >= hi);
  return { nodes, extra };
}

/** Centro de la copa: centroide del puntaje alrededor del máximo (subpíxel). */
function refine(p, sc, w, h, r) {
  let sx = 0, sy = 0, sw = 0; const R = Math.max(1, Math.round(r)), base = p.v * 0.6;
  for (let y = Math.max(0, p.y - R); y <= Math.min(h - 1, p.y + R); y++) for (let x = Math.max(0, p.x - R); x <= Math.min(w - 1, p.x + R); x++) {
    const v = sc[y * w + x] - base; if (!(v > 0)) continue; sx += x * v; sy += y * v; sw += v;
  }
  return sw ? { ...p, x: sx / sw, y: sy / sw } : p;
}

/**
 * Conteo completo sobre una imagen RGB. pxPerM = píxeles por metro (GSD); spacingM = distancia de siembra (0 = estimar).
 * inside(x,y) limita al lote. Devuelve nodos, conteos, el marco y los umbrales.
 */
export function countPlants(img, opts = {}) {
  const { pxPerM = 0, spacingM = 0, crownM = 0 } = opts;
  if (!(pxPerM && spacingM) && !(crownM && pxPerM) && !opts._crownPx) {
    // sin distancia de siembra: radio de copa típico por manchas verdes y se prueba alrededor; gana el marco que mejor calza
    const r0 = crownRadiusPx(img, opts.inside); let best = null;
    if (opts.pattern === 'libre') return countCore(img, { ...opts, _crownPx: r0 });
    for (const f of [1, 0.7, 1.4]) { const r = countPlants(img, { ...opts, _crownPx: r0 * f }); if (r.fit && (!best || r.fit.fitPct > best.fit.fitPct + 2)) best = r; if (best?.fit.fitPct > 85) break; }
    return best || countPlants(img, { ...opts, _crownPx: r0 });
  }
  return countCore(img, opts);
}

/** Radio típico de copa en píxeles: mediana del área de las manchas verdes (componentes conexas de la máscara de copa). */
export function crownRadiusPx(img, inside) {
  const { w, h } = img, c = canopy(img, { inside: inside ? (k) => inside(k % w, (k / w) | 0) : null }), m = c.mask, seen = new Uint8Array(w * h), areas = [], q = new Int32Array(w * h);
  for (let k0 = 0; k0 < w * h; k0++) {
    if (!m[k0] || seen[k0]) continue; let head = 0, tail = 0, a = 0; q[tail++] = k0; seen[k0] = 1;
    while (head < tail) { const k = q[head++]; a++; const x = k % w, y = (k / w) | 0; for (const kk of [x > 0 ? k - 1 : -1, x < w - 1 ? k + 1 : -1, y > 0 ? k - w : -1, y < h - 1 ? k + w : -1]) if (kk >= 0 && m[kk] && !seen[kk]) { seen[kk] = 1; q[tail++] = kk; } }
    if (a >= 6) areas.push(a);
  }
  // mediana ponderada por área: las manchitas de ruido no mandan
  areas.sort((a, b) => a - b); const tot = areas.reduce((a, b) => a + b, 0); let acc = 0, A = NaN; for (const a of areas) { acc += a; if (acc >= tot / 2) { A = a; break; } }
  const M = median(areas), G = Number.isFinite(A) && Number.isFinite(M) ? Math.sqrt(A * M) : NaN; // entre manchas sueltas y copas que se tocan
  return Number.isFinite(G) ? Math.max(2, Math.sqrt(G / Math.PI)) : Math.max(2, Math.min(w, h) / 80);
}

function countCore(img, { pxPerM = 0, spacingM = 0, pattern = 'tresbolillo', inside = () => true, crownM = 0, _crownPx = 0 } = {}) {
  const { w, h } = img, e = exgMap(img);
  const sPx0 = pxPerM && spacingM ? spacingM * pxPerM : 0;
  const crownPx = _crownPx || (crownM && pxPerM ? crownM * pxPerM : sPx0 * 0.35);
  const rb = Math.max(1, crownPx / 2), score = boxBlur(boxBlur(e, w, h, rb), w, h, rb); // ≈ gaussiano: cono con cima en el centro de la copa
  const ins = new Float32Array(score.length).fill(NaN); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inside(x, y)) ins[y * w + x] = score[y * w + x];
  const thr = otsu(ins), bg = median(Array.from(ins).filter((v, k) => Number.isFinite(v) && k % 7 === 0 && v < thr));
  const hi = Math.max(0.03, thr), lo = Number.isFinite(bg) ? bg + 0.5 * (hi - bg) : hi * 0.5;
  const minD = sPx0 ? 0.55 * sPx0 : crownPx * 1.4;
  const peaks = findPeaks(ins, w, h, { minDist: minD, thr: lo }).map((p) => refine(p, ins, w, h, rb));
  if (pattern === 'libre') { // copas individuales sin marco (bosque, frutales dispersos), como DeepForest
    const nodes = peaks.filter((p) => p.v >= hi && inside(p.x, p.y)).map((p, k) => ({ x: p.x, y: p.y, v: p.v, st: 'palma', line: 0, num: k + 1, r: crownPx }));
    return { peaks, fit: null, nodes, extra: [], counts: { palma: nodes.length, confirmar: 0, hueco: 0 }, hi, lo, score, lines: 0, crownPx };
  }
  const fit = latticeFit(peaks.filter((p) => p.v >= hi), { spacing: sPx0, pattern });
  if (!fit) return { peaks, fit: null, nodes: [], counts: { palma: peaks.filter((p) => p.v >= hi).length, confirmar: 0, hueco: 0 }, hi, lo, score };
  const nodes = latticeNodes(fit, w, h, inside);
  // puntaje fino (sin borrar plantas pequeñas) y su umbral: 25 % entre suelo y follaje
  const light = boxBlur(e, w, h, 1), lv = Array.from(light).filter((v, k) => Number.isFinite(v) && k % 5 === 0), tL = otsu(lv);
  const soil = median(lv.filter((v) => v < tL)), leaf = median(lv.filter((v) => v >= tL));
  const thrL = Number.isFinite(soil) && Number.isFinite(leaf) ? soil + 0.25 * (leaf - soil) : tL;
  const { extra } = classifyNodes(nodes, peaks, ins, w, h, fit, { hi, light, thrL });
  const counts = { palma: 0, confirmar: 0, hueco: 0 }; nodes.forEach((n) => counts[n.st]++);
  return { peaks, fit, nodes, extra, counts, hi, lo, score, lines: Math.max(0, ...nodes.map((n) => n.line)), crownPx };
}

// ============================== segmentar con un toque ==============================
/** Crecimiento de región desde (x,y) por color (distancia RGB a la media de la región) y ExG; como «Segment Anything» de un clic. */
export function regionGrow(img, x0, y0, { tol = 28, max = 4e6 } = {}) {
  const { w, h, data: d } = img, mask = new Uint8Array(w * h), q = new Int32Array(w * h);
  x0 = Math.round(x0); y0 = Math.round(y0); if (x0 < 0 || y0 < 0 || x0 >= w || y0 >= h) return { mask, n: 0 };
  let head = 0, tail = 0, n = 0, sr = 0, sg = 0, sb = 0;
  const k0 = y0 * w + x0; q[tail++] = k0; mask[k0] = 1;
  while (head < tail && n < max) {
    const k = q[head++]; n++; sr += d[k * 4]; sg += d[k * 4 + 1]; sb += d[k * 4 + 2];
    const mr = sr / n, mg = sg / n, mb = sb / n, x = k % w, y = (k / w) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      const kk = yy * w + xx; if (mask[kk]) continue;
      if (Math.hypot(d[kk * 4] - mr, d[kk * 4 + 1] - mg, d[kk * 4 + 2] - mb) <= tol) { mask[kk] = 1; q[tail++] = kk; }
    }
  }
  let x1 = w, y1 = h, x2 = 0, y2 = 0; for (let k = 0; k < mask.length; k++) if (mask[k]) { const x = k % w, y = (k / w) | 0; if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; if (y > y2) y2 = y; }
  return { mask, n, bbox: [x1, y1, x2, y2] };
}

/** Contorno exterior de una máscara (seguimiento de Moore) como lista de vértices en píxeles. */
export function maskOutline(mask, w, h) {
  let start = -1; for (let k = 0; k < mask.length; k++) if (mask[k]) { start = k; break; }
  if (start < 0) return [];
  const at = (x, y) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x];
  const dirs = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  let x = start % w, y = (start / w) | 0, dir = 7; const out = [[x, y]], sx = x, sy = y;
  for (let it = 0; it < 4 * mask.length; it++) {
    let found = false;
    for (let t = 0; t < 8; t++) { const nd = (dir + 6 + t) % 8, [dx, dy] = dirs[nd]; if (at(x + dx, y + dy)) { x += dx; y += dy; dir = nd; found = true; break; } }
    if (!found || (x === sx && y === sy)) break;
    out.push([x, y]);
  }
  return out;
}

/** Área de un polígono (fórmula del lazo). */
export const polyArea = (P) => { let a = 0; for (let i = 0, j = P.length - 1; i < P.length; j = i++) a += (P[j][0] + P[i][0]) * (P[j][1] - P[i][1]); return Math.abs(a / 2); };

// ============================== georreferenciar (puntos de control) ==============================
/** Resuelve A·x = b (Gauss con pivoteo). */
function solve(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null; [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}

/**
 * Transformación de los puntos de control: pares {u,v} (píxel de la foto) → {x,y} (metros en el mapa).
 * Con 2 puntos: similitud (mover, girar, escalar). Con 3 o más: afín de 1.er orden por mínimos cuadrados (como QGIS «Lineal/Afín»).
 * Devuelve x = a·u + b·v + c, y = d·u + e·v + f, el RMSE y el residuo de cada punto.
 */
export function fitTransform(pairs, order = pairs.length >= 3 ? 1 : 0) {
  const n = pairs.length; if (n < 2) return null;
  let T;
  if (order === 0 || n === 2) {
    // similitud: x = a·u − b·v + c ; y = b·u + a·v + f
    const A = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], r = [0, 0, 0, 0];
    for (const p of pairs) for (const [row, val] of [[[p.u, -p.v, 1, 0], p.x], [[p.v, p.u, 0, 1], p.y]]) { for (let i = 0; i < 4; i++) { r[i] += row[i] * val; for (let j = 0; j < 4; j++) A[i][j] += row[i] * row[j]; } }
    const s = solve(A, r); if (!s) return null; T = { a: s[0], b: -s[1], c: s[2], d: s[1], e: s[0], f: s[3], kind: 'similitud' };
  } else {
    const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], rx = [0, 0, 0], ry = [0, 0, 0];
    for (const p of pairs) { const row = [p.u, p.v, 1]; for (let i = 0; i < 3; i++) { rx[i] += row[i] * p.x; ry[i] += row[i] * p.y; for (let j = 0; j < 3; j++) A[i][j] += row[i] * row[j]; } }
    const sx = solve(A, rx), sy = solve(A, ry); if (!sx || !sy) return null;
    T = { a: sx[0], b: sx[1], c: sx[2], d: sy[0], e: sy[1], f: sy[2], kind: 'afín' };
  }
  T.resid = pairs.map((p) => { const [x, y] = applyT(T, p.u, p.v); return Math.hypot(x - p.x, y - p.y); });
  const dof = Math.max(1, 2 * n - (T.kind === 'afín' ? 6 : 4));
  T.rmse = n > (T.kind === 'afín' ? 3 : 2) ? Math.sqrt(T.resid.reduce((a, r) => a + r * r, 0) / n) : 0;
  T.sigma = Math.sqrt(T.resid.reduce((a, r) => a + r * r, 0) / dof);
  T.scale = Math.sqrt(Math.abs(T.a * T.e - T.b * T.d)); // metros por píxel
  T.rotDeg = Math.atan2(T.d, T.a) / D2R;
  return T;
}
export const applyT = (T, u, v) => [T.a * u + T.b * v + T.c, T.d * u + T.e * v + T.f];
export function invertT(T) {
  const det = T.a * T.e - T.b * T.d; if (Math.abs(det) < 1e-15) return null;
  const a = T.e / det, b = -T.b / det, d = -T.d / det, e = T.a / det;
  return { a, b, c: -(a * T.c + b * T.f), d, e, f: -(d * T.c + e * T.f) };
}

/**
 * Remuestrea la foto al norte arriba según T (vecino más cercano). Devuelve la imagen nueva y su caja en metros [x0,y0,x1,y1]
 * (x hacia el este, y hacia el norte). maxPx limita el tamaño.
 */
export function warpImage(img, T, { maxPx = 2048 } = {}) {
  const C = [[0, 0], [img.w, 0], [0, img.h], [img.w, img.h]].map(([u, v]) => applyT(T, u, v));
  const x0 = Math.min(...C.map((c) => c[0])), x1 = Math.max(...C.map((c) => c[0])), y0 = Math.min(...C.map((c) => c[1])), y1 = Math.max(...C.map((c) => c[1]));
  const res = Math.max(T.scale, Math.max(x1 - x0, y1 - y0) / maxPx);
  const W = Math.max(1, Math.ceil((x1 - x0) / res)), H = Math.max(1, Math.ceil((y1 - y0) / res));
  const I = invertT(T), out = new Uint8ClampedArray(W * H * 4);
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    const x = x0 + (c + 0.5) * res, y = y1 - (r + 0.5) * res, [u, v] = applyT(I, x, y), ui = Math.floor(u), vi = Math.floor(v);
    if (ui < 0 || vi < 0 || ui >= img.w || vi >= img.h) continue;
    const s = (vi * img.w + ui) * 4, o = (r * W + c) * 4;
    out[o] = img.data[s]; out[o + 1] = img.data[s + 1]; out[o + 2] = img.data[s + 2]; out[o + 3] = 255;
  }
  return { img: { w: W, h: H, data: out }, box: [x0, y0, x1, y1], res };
}

/** Proyección local en metros alrededor de (lat0, lon0) (la misma que usa el módulo de dron). */
export const local = (lat0, lon0) => ({
  xy: (lat, lon) => [(lon - lon0) * 111320 * Math.cos(lat0 * D2R), (lat - lat0) * 110574],
  ll: (x, y) => [lat0 + y / 110574, lon0 + x / (111320 * Math.cos(lat0 * D2R))],
});

// ============================== navegación a una planta ==============================
/** Rumbo (0 = norte, horario) y distancia en metros de A a B. */
export function bearingDist(a, b) {
  const p = local(a.lat, a.lon), [x, y] = p.xy(b.lat, b.lon);
  return { dist: Math.hypot(x, y), bearing: (Math.atan2(x, y) / D2R + 360) % 360 };
}
/** Flecha: ángulo a girar en pantalla = rumbo al objetivo − rumbo del teléfono (−180…180). */
export const arrowAngle = (bearing, heading) => ((bearing - (Number.isFinite(heading) ? heading : 0) + 540) % 360) - 180;
/** Planta más cercana de una lista [{lat,lon,...}] y su distancia. */
export function nearestPlant(pos, plants) {
  let best = null, bd = Infinity; const p = local(pos.lat, pos.lon);
  for (const q of plants) { const [x, y] = p.xy(q.lat, q.lon), d = Math.hypot(x, y); if (d < bd) { bd = d; best = q; } }
  return best ? { plant: best, dist: bd } : null;
}
