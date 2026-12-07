// Detección automática del borde de un lote a partir de un índice satelital (NDVI de Sentinel-2, 10 m).
// El usuario toca un punto dentro del lote; desde ese píxel se hace crecimiento de región con los píxeles
// parecidos, se rellenan los huecos, se traza el contorno por los bordes de los píxeles y se simplifica.
// Funciones puras (sin DOM) para poder probarlas con node --test.

/** Mediana de los valores finitos de la ventana 3×3 alrededor de (i, j). */
export function seedValue(vals, w, h, i, j) {
  const v = [];
  for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
    const x = i + di, y = j + dj; if (x < 0 || y < 0 || x >= w || y >= h) continue;
    const q = vals[y * w + x]; if (Number.isFinite(q)) v.push(q);
  }
  if (!v.length) return NaN; v.sort((a, b) => a - b); return v[v.length >> 1];
}

/**
 * Crecimiento de región 4-conexo desde (i, j): entra todo píxel con |v − semilla| ≤ tol.
 * Devuelve { mask (Uint8Array), n, touchesEdge }.
 */
export function regionGrow(vals, w, h, i, j, tol = 0.08) {
  const s = seedValue(vals, w, h, i, j), mask = new Uint8Array(w * h);
  if (!Number.isFinite(s)) return { mask, n: 0, touchesEdge: false, seed: s };
  const q = [j * w + i]; mask[q[0]] = 1; let n = 0, touchesEdge = false;
  while (q.length) {
    const k = q.pop(); n++;
    const x = k % w, y = (k - x) / w;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touchesEdge = true;
    for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const m = ny * w + nx; if (mask[m]) continue;
      const v = vals[m]; if (Number.isFinite(v) && Math.abs(v - s) <= tol) { mask[m] = 1; q.push(m); }
    }
  }
  return { mask, n, touchesEdge, seed: s };
}

/**
 * Crecimiento de región con varias fechas (capas): entra el píxel cuya diferencia RMS con la semilla,
 * en las fechas con dato, es ≤ tol (necesita dato en al menos la mitad de las fechas).
 */
export function regionGrowStack(layers, w, h, i, j, tol = 0.08) {
  const seed = layers.map((v) => seedValue(v, w, h, i, j)), mask = new Uint8Array(w * h), dist = stackDist(layers, seed);
  if (!seed.some(Number.isFinite)) return { mask, n: 0, touchesEdge: false, seed, dist };
  const q = [j * w + i]; mask[q[0]] = 1; let n = 0, touchesEdge = false;
  while (q.length) {
    const k = q.pop(); n++;
    const x = k % w, y = (k - x) / w;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touchesEdge = true;
    for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const m = ny * w + nx; if (mask[m]) continue;
      if (dist(m) <= tol) { mask[m] = 1; q.push(m); }
    }
  }
  return { mask, n, touchesEdge, seed, dist };
}

/** Distancia RMS entre el píxel k y la semilla, en las fechas con dato (∞ si hay dato en menos de la mitad). */
export function stackDist(layers, seed) {
  const L = layers.length, need = Math.max(1, Math.ceil(seed.filter(Number.isFinite).length / 2));
  return (k) => { let sum = 0, c = 0; for (let l = 0; l < L; l++) { const v = layers[l][k], q = seed[l]; if (Number.isFinite(v) && Number.isFinite(q)) { sum += (v - q) ** 2; c++; } } return c >= need ? Math.sqrt(sum / c) : Infinity; };
}

/** Rellena huecos: todo lo que no se alcanza desde el borde de la imagen sin cruzar la región pasa a la región. */
export function fillHoles(mask, w, h) {
  const out = new Uint8Array(mask), seen = new Uint8Array(w * h), q = [];
  for (let x = 0; x < w; x++) for (const y of [0, h - 1]) { const k = y * w + x; if (!mask[k] && !seen[k]) { seen[k] = 1; q.push(k); } }
  for (let y = 0; y < h; y++) for (const x of [0, w - 1]) { const k = y * w + x; if (!mask[k] && !seen[k]) { seen[k] = 1; q.push(k); } }
  while (q.length) {
    const k = q.pop(), x = k % w, y = (k - x) / w;
    for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const m = ny * w + nx; if (!mask[m] && !seen[m]) { seen[m] = 1; q.push(m); }
    }
  }
  for (let k = 0; k < w * h; k++) if (!mask[k] && !seen[k]) out[k] = 1;
  return out;
}

/** Abre la máscara (erosión + dilatación 4-conexa) para cortar puentes de 1 píxel hacia lotes vecinos. */
export function openMask(mask, w, h) {
  const at = (m, x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : m[y * w + x]);
  const er = new Uint8Array(w * h), di = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) er[y * w + x] = at(mask, x, y) && at(mask, x + 1, y) && at(mask, x - 1, y) && at(mask, x, y + 1) && at(mask, x, y - 1) ? 1 : 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) di[y * w + x] = at(er, x, y) || at(er, x + 1, y) || at(er, x - 1, y) || at(er, x, y + 1) || at(er, x, y - 1) ? 1 : 0;
  return di;
}

/** Deja solo la componente 4-conexa que contiene (i, j). */
export function keepComponent(mask, w, h, i, j) {
  const out = new Uint8Array(w * h), k0 = j * w + i; if (!mask[k0]) return out;
  const q = [k0]; out[k0] = 1;
  while (q.length) {
    const k = q.pop(), x = k % w, y = (k - x) / w;
    for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const m = ny * w + nx; if (mask[m] && !out[m]) { out[m] = 1; q.push(m); }
    }
  }
  return out;
}

/**
 * Contorno exterior de la máscara siguiendo los bordes de los píxeles (vértices en esquinas de píxel,
 * coordenadas x = columna, y = fila, de 0 a w / h). Devuelve el anillo más largo, sin cerrar.
 */
export function traceOutline(mask, w, h) {
  const inside = (x, y) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1;
  const next = new Map(); const key = (x, y) => x + ',' + y;
  // aristas orientadas con la región a la derecha (sentido horario en pantalla)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!inside(x, y)) continue;
    if (!inside(x, y - 1)) addEdge(next, x, y, x + 1, y);
    if (!inside(x + 1, y)) addEdge(next, x + 1, y, x + 1, y + 1);
    if (!inside(x, y + 1)) addEdge(next, x + 1, y + 1, x, y + 1);
    if (!inside(x - 1, y)) addEdge(next, x, y + 1, x, y);
  }
  let best = [];
  const used = new Set();
  for (const [start, outs] of next) {
    for (let o = 0; o < outs.length; o++) {
      const id0 = start + '#' + o; if (used.has(id0)) continue;
      const ring = []; let cur = start, idx = o, guard = 0;
      while (guard++ < 4 * w * h + 8) {
        const id = cur + '#' + idx; if (used.has(id)) break; used.add(id);
        const [cx, cy] = cur.split(',').map(Number); ring.push([cx, cy]);
        const [nx, ny] = next.get(cur)[idx]; const nk = key(nx, ny);
        const cand = next.get(nk) || [];
        // en esquinas con dos salidas, girar a la derecha primero (mantiene separados los toques diagonales)
        let pick = 0;
        if (cand.length > 1) {
          const dx = nx - cx, dy = ny - cy, right = [-dy, dx];
          pick = Math.max(0, cand.findIndex(([tx, ty]) => tx - nx === right[0] && ty - ny === right[1]));
        }
        cur = nk; idx = pick;
        if (cur === start && idx === o) break;
      }
      if (ring.length > best.length) best = ring;
    }
  }
  return best;
}
function addEdge(m, x0, y0, x1, y1) { const k = x0 + ',' + y0; if (!m.has(k)) m.set(k, []); m.get(k).push([x1, y1]); }

/** Douglas-Peucker sobre un anillo (tolerancia en las mismas unidades que los puntos). */
export function simplifyRing(ring, tol = 0.75) {
  if (ring.length <= 4) return ring.slice();
  // partir el anillo en el punto más lejano del primero para tener dos polilíneas abiertas
  let far = 0, fd = -1; ring.forEach((p, i) => { const d = (p[0] - ring[0][0]) ** 2 + (p[1] - ring[0][1]) ** 2; if (d > fd) { fd = d; far = i; } });
  const a = dp(ring.slice(0, far + 1), tol), b = dp([...ring.slice(far), ring[0]], tol);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}
function dp(pts, tol) {
  if (pts.length < 3) return pts;
  const [x0, y0] = pts[0], [x1, y1] = pts.at(-1), L = Math.hypot(x1 - x0, y1 - y0) || 1e-9;
  let idx = 0, dm = -1;
  for (let i = 1; i < pts.length - 1; i++) { const d = Math.abs((x1 - x0) * (y0 - pts[i][1]) - (x0 - pts[i][0]) * (y1 - y0)) / L; if (d > dm) { dm = d; idx = i; } }
  if (dm <= tol) return [pts[0], pts.at(-1)];
  return [...dp(pts.slice(0, idx + 1), tol).slice(0, -1), ...dp(pts.slice(idx), tol)];
}

/** Área de un anillo en unidades² (fórmula del zapatero). */
export const ringArea = (r) => Math.abs(r.reduce((a, p, i) => { const q = r[(i + 1) % r.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;

/**
 * Proceso completo sobre una malla { w, h, bounds: [[s, w], [n, e]], vals } y el punto tocado (lat, lon).
 * Devuelve { pts: [[lat, lon], …], areaPx, touchesEdge, seed } o lanza un Error con un mensaje para el usuario.
 */
export function detectBoundary(G, lat, lon, { tol = 0.08, simplify = 0.75, smooth = true } = {}) {
  const [[s, w], [n, e]] = G.bounds;
  const i = Math.min(G.w - 1, Math.max(0, Math.floor((lon - w) / (e - w) * G.w))), j = Math.min(G.h - 1, Math.max(0, Math.floor((n - lat) / (n - s) * G.h)));
  // varias fechas (G.stack) separan lotes vecinos que hoy tienen el mismo NDVI pero se sembraron en otra época
  const raw = G.stack?.length ? G.stack : [G.vals];
  // la mediana 3×3 quita el ruido de píxel a píxel dentro del cultivo sin correr los bordes
  const r = regionGrowStack(smooth ? raw.map((v) => median3(v, G.w, G.h)) : raw, G.w, G.h, i, j, tol);
  if (smooth && r.n) { // la mediana redondea las esquinas: se devuelven los píxeles vecinos que por sí solos sí pasan
    const d = stackDist(raw, r.seed), add = [];
    for (let k = 0; k < G.w * G.h; k++) { if (r.mask[k] || !(d(k) <= tol)) continue; const x = k % G.w, y = (k - x) / G.w;
      if ((x > 0 && r.mask[k - 1]) || (x < G.w - 1 && r.mask[k + 1]) || (y > 0 && r.mask[k - G.w]) || (y < G.h - 1 && r.mask[k + G.w])) add.push(k); }
    add.forEach((k) => (r.mask[k] = 1)); r.n += add.length;
  }
  if (!r.n) throw new Error('El punto tocado está bajo nube o sin dato en la imagen. Prueba otro punto o dibuja a mano.');
  let m = fillHoles(r.mask, G.w, G.h);
  // la apertura corta puentes finos hacia lotes vecinos; luego se recuperan las esquinas (píxeles del original pegados a la componente)
  const op = keepComponent(openMask(m, G.w, G.h), G.w, G.h, i, j);
  if (op.reduce((a, x) => a + x, 0) >= 4) {
    const at = (x, y) => x >= 0 && y >= 0 && x < G.w && y < G.h && op[y * G.w + x];
    const back = new Uint8Array(G.w * G.h);
    for (let y = 0; y < G.h; y++) for (let x = 0; x < G.w; x++) { const k = y * G.w + x; back[k] = m[k] && (op[k] || at(x + 1, y) || at(x - 1, y) || at(x, y + 1) || at(x, y - 1)) ? 1 : 0; }
    m = keepComponent(back, G.w, G.h, i, j);
  }
  const area = m.reduce((a, x) => a + x, 0);
  if (area < 4) throw new Error('La zona parecida al punto es muy pequeña (menos de 4 píxeles de 10 m). Sube la sensibilidad o dibuja a mano.');
  const ring = simplifyRing(traceOutline(m, G.w, G.h), simplify);
  if (ring.length < 3) throw new Error('No se pudo trazar el borde.');
  const pts = ring.map(([x, y]) => [+(n - y / G.h * (n - s)).toFixed(7), +(w + x / G.w * (e - w)).toFixed(7)]);
  return { pts, areaPx: area, touchesEdge: r.touchesEdge, seed: r.seed.length === 1 ? r.seed[0] : r.seed, mask: m, dates: raw.length };
}

/** Filtro de mediana 3×3 (ignora NaN; un píxel sin dato rodeado de datos recibe la mediana de los vecinos). */
export function median3(vals, w, h) {
  const out = new Float32Array(w * h), v = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    v.length = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const q = vals[Y * w + X]; if (Number.isFinite(q)) v.push(q); }
    if (v.length < 3) { out[y * w + x] = NaN; continue; } v.sort((a, b) => a - b); out[y * w + x] = v[v.length >> 1];
  }
  return out;
}

/** Mapa de texto de la máscara y el índice (para revisar en los registros de las pruebas). */
export function asciiMap(G, mask, step = 1) {
  const ch = ' .:-=+*#%@'; const rows = [];
  for (let y = 0; y < G.h; y += step) { let t = ''; for (let x = 0; x < G.w; x += step) { const k = y * G.w + x, v = G.vals[k]; t += mask && mask[k] ? 'O' : Number.isFinite(v) ? ch[Math.max(0, Math.min(9, Math.round(v * 9)))] : '~'; } rows.push(t); }
  return rows.join('\n');
}

/** Cuadro de ± half metros alrededor de (lat, lon) como polígono [{lat, lon}] para pedir la imagen. */
export function boxAround(lat, lon, half = 600) {
  const dLat = half / 110574, dLon = half / (111320 * Math.cos(lat * Math.PI / 180));
  return [{ lat: lat - dLat, lon: lon - dLon }, { lat: lat - dLat, lon: lon + dLon }, { lat: lat + dLat, lon: lon + dLon }, { lat: lat + dLat, lon: lon - dLon }];
}

/**
 * Pide el NDVI alrededor del punto en 3 ventanas de 40 días (últimos 120 días) con la función satData de cloud.js.
 * Devuelve la malla de la fecha más reciente con .stack (las fechas que salieron) y .dates (texto).
 */
export async function fetchStack(satData, lat, lon, { half = 600, windows = 3, days = 40 } = {}) {
  const box = boxAround(lat, lon, half), now = Date.now();
  const res = await Promise.all(Array.from({ length: windows }, (_, k) => satData(box, { index: 'NDVI', from: new Date(now - (k + 1) * days * 864e5).toISOString(), to: new Date(now - k * days * 864e5).toISOString() }).catch((e) => ({ error: e }))));
  const ok = res.filter((g) => g && !g.error && g.vals?.some(Number.isFinite));
  if (!ok.length) throw res.find((g) => g?.error)?.error || new Error('No hay imagen Sentinel-2 despejada en los últimos 120 días.');
  return { ...ok[0], stack: ok.map((g) => g.vals), dates: ok.map((g) => g.date).filter(Boolean) };
}
