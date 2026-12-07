// Ubicación mejorada sin RTK y con equipos externos. Puro JS (lo usan la web, la nativa vía web y las simulaciones).
// Validación: analisis/simulacion/sim_gnss.mjs (ver INFORME_SIMULACION.md).

const Rm = 6371008.8, D2R = Math.PI / 180;
export const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Proyección local Este-Norte [m] alrededor de ref (error < 1 cm en 1 km). */
export const toEN = (p, ref) => [Rm * (p.lon - ref.lon) * D2R * Math.cos(ref.lat * D2R), Rm * (p.lat - ref.lat) * D2R];
export const fromEN = ([e, n], ref) => ({ lat: ref.lat + n / Rm / D2R, lon: ref.lon + e / (Rm * Math.cos(ref.lat * D2R)) / D2R });

/**
 * Promediado estático con filtro de precisión.
 * fixes = [{ lat, lon, acc (m, 1σ horizontal reportado por el teléfono o el receptor), t (ms), alt? }]
 * - descarta lecturas con acc > maxAcc (o > 1,5 × mediana) y atípicos a > 3 × 1,4826 × MAD;
 * - promedio ponderado 1/acc²;
 * - el error del GNSS está correlacionado en el tiempo (multitrayectoria, atmósfera): se usa el número efectivo
 *   de muestras N_ef = N·(1 − ρ₁)/(1 + ρ₁) con ρ₁ = autocorrelación de orden 1, y un piso de 0,45·σ_lectura
 *   porque el sesgo de la sesión no se promedia.
 * Devuelve { lat, lon, alt, n, nUsed, nEff, sigma (m, 1σ por eje), cep50, r95, accMedian }.
 */
export function averageFixes(fixes, { maxAcc = 20 } = {}) {
  if (!fixes.length) return null;
  const accMed = median(fixes.map((f) => f.acc || 99));
  let use = fixes.filter((f) => (f.acc || 99) <= Math.min(maxAcc, 1.5 * accMed + 0.5));
  if (use.length < Math.min(3, fixes.length)) use = fixes.slice();
  const ref = { lat: median(use.map((f) => f.lat)), lon: median(use.map((f) => f.lon)) };
  let en = use.map((f) => toEN(f, ref));
  const dist = en.map(([e, n]) => Math.hypot(e, n)), mad = 1.4826 * median(dist) || 1;
  const keep = dist.map((d) => d <= Math.max(3 * mad, 1));
  use = use.filter((_, i) => keep[i]); en = en.filter((_, i) => keep[i]);
  const w = use.map((f) => 1 / Math.max(0.005, f.acc || 5) ** 2), W = w.reduce((a, b) => a + b, 0);
  const me = en.reduce((a, p, i) => a + w[i] * p[0], 0) / W, mn = en.reduce((a, p, i) => a + w[i] * p[1], 0) / W;
  const alts = use.map((f) => f.alt).filter(Number.isFinite);
  // autocorrelación de orden 1 de los residuos (eje E y N)
  const rho = (k) => { const r = en.map((p) => p[k] - (k ? mn : me)); let num = 0, den = 0; for (let i = 0; i < r.length; i++) { den += r[i] * r[i]; if (i) num += r[i] * r[i - 1]; } return den > 0 ? Math.max(0, Math.min(0.99, num / den)) : 0; };
  const r1 = (rho(0) + rho(1)) / 2, N = use.length, nEff = Math.max(1, N * (1 - r1) / (1 + r1));
  const sAcc = Math.sqrt(N / w.reduce((a, b) => a + b, 0)); // σ típica de una lectura según el equipo
  const scat = N > 1 ? Math.sqrt(en.reduce((a, p) => a + (p[0] - me) ** 2 + (p[1] - mn) ** 2, 0) / (2 * (N - 1))) : sAcc;
  const sOne = Math.max(scat, 0.5 * sAcc);
  const sigma = Math.max(sOne / Math.sqrt(nEff), 0.45 * Math.min(sAcc, sOne * 2));
  const p = fromEN([me, mn], ref);
  return { lat: p.lat, lon: p.lon, alt: alts.length ? median(alts) : null, n: fixes.length, nUsed: N, nEff: +nEff.toFixed(1), sigma, cep50: 1.1774 * sigma, r95: 2.4477 * sigma, accMedian: accMed };
}

/** Texto corto de precisión para mostrar en cada medición. */
export const accuracyLabel = (r95, src = 'GPS') => (r95 == null ? 'sin GPS' : r95 < 0.1 ? `${src} ±${(r95 * 100).toFixed(0)} cm (95 %)` : `${src} ±${r95 < 10 ? r95.toFixed(1) : r95.toFixed(0)} m (95 %)`);

/**
 * Corrección con puntos de control (mojones IGAC, placas de la finca, puntos RTK).
 * pairs = [{ measured: {lat,lon}, known: {lat,lon} }]. 1 punto → traslación; ≥ 2 → Helmert 2D (escala, giro, traslación)
 * por mínimos cuadrados. Devuelve { apply(p) → {lat,lon}, residuals (m), type }.
 */
export function controlTransform(pairs) {
  if (!pairs.length) return { apply: (p) => p, residuals: [], type: 'ninguna' };
  const ref = pairs[0].known, M = pairs.map((q) => toEN(q.measured, ref)), K = pairs.map((q) => toEN(q.known, ref));
  if (pairs.length === 1) {
    const d = [K[0][0] - M[0][0], K[0][1] - M[0][1]];
    return { type: 'traslación', shift: d, apply: (p) => fromEN(toEN(p, ref).map((v, i) => v + d[i]), ref), residuals: [0] };
  }
  // Helmert: [E;N] = [a −b; b a]·[x;y] + [tx;ty]
  const n = M.length, mx = M.reduce((s, p) => s + p[0], 0) / n, my = M.reduce((s, p) => s + p[1], 0) / n, kx = K.reduce((s, p) => s + p[0], 0) / n, ky = K.reduce((s, p) => s + p[1], 0) / n;
  let sxx = 0, sab = 0, sba = 0;
  M.forEach((p, i) => { const x = p[0] - mx, y = p[1] - my, X = K[i][0] - kx, Y = K[i][1] - ky; sxx += x * x + y * y; sab += x * X + y * Y; sba += x * Y - y * X; });
  let a = sab / sxx, b = sba / sxx;
  // con 2 puntos cercanos la escala es inestable: si se aparta > 1 % se usa solo giro + traslación
  const sc = Math.hypot(a, b); if (Math.abs(sc - 1) > 0.01) { a /= sc; b /= sc; }
  const tx = kx - (a * mx - b * my), ty = ky - (b * mx + a * my);
  const T = ([x, y]) => [a * x - b * y + tx, b * x + a * y + ty];
  return { type: n === 2 ? 'Helmert 2D (2 puntos)' : `Helmert 2D (${n} puntos)`, scale: Math.hypot(a, b), rotDeg: Math.atan2(b, a) / D2R, apply: (p) => fromEN(T(toEN(p, ref)), ref), residuals: M.map((p, i) => Math.hypot(...T(p).map((v, j) => v - K[i][j]))) };
}

/**
 * Ajuste a la cuadrícula de siembra (huertos de mango en marco real o tresbolillo): estima giro y origen
 * de la cuadrícula a partir de posiciones GPS ruidosas y lleva cada árbol a su nodo. Corrige el error
 * relativo entre árboles (el sesgo común se corrige con un punto de control).
 * pts = [[E, N], …]; sx, sy = distancia entre árboles en la hilera y entre hileras (m).
 */
export function snapToGrid(pts, sx, sy) {
  if (pts.length < 4 || !(sx > 0 && sy > 0)) return null;
  const score = (th) => {
    const c = Math.cos(th), s = Math.sin(th); let a1 = 0, b1 = 0, a2 = 0, b2 = 0;
    for (const [e, n] of pts) { const u = c * e + s * n, v = -s * e + c * n; a1 += Math.cos(2 * Math.PI * u / sx); b1 += Math.sin(2 * Math.PI * u / sx); a2 += Math.cos(2 * Math.PI * v / sy); b2 += Math.sin(2 * Math.PI * v / sy); }
    return { R: (Math.hypot(a1, b1) + Math.hypot(a2, b2)) / (2 * pts.length), ou: Math.atan2(b1, a1) * sx / (2 * Math.PI), ov: Math.atan2(b2, a2) * sy / (2 * Math.PI) };
  };
  let best = null;
  for (let d = 0; d < 180; d += 0.5) { const r = score(d * D2R); if (!best || r.R > best.R) best = { ...r, th: d * D2R }; }
  for (let d = -0.5; d <= 0.5; d += 0.05) { const r = score(best.th + d * D2R); if (r.R > best.R) best = { ...r, th: best.th + d * D2R }; }
  const c = Math.cos(best.th), s = Math.sin(best.th);
  const snapped = pts.map(([e, n]) => {
    const u = c * e + s * n, v = -s * e + c * n;
    const U = Math.round((u - best.ou) / sx) * sx + best.ou, V = Math.round((v - best.ov) / sy) * sy + best.ov;
    return [c * U - s * V, s * U + c * V];
  });
  const res = pts.map((p, i) => Math.hypot(p[0] - snapped[i][0], p[1] - snapped[i][1]));
  // si el error del GPS se acerca a media distancia entre árboles, la asignación deja de ser confiable
  const rms = Math.sqrt(res.reduce((a, b) => a + b * b, 0) / res.length), reliable = best.R > 0.5 && rms < 0.3 * Math.min(sx, sy);
  return { snapped, headingDeg: best.th / D2R, coherence: best.R, rmsM: rms, reliable };
}

/**
 * Coordenadas por marco de plantación (método recomendado para huertos): se promedian dos puntos a cielo abierto
 * sobre la PRIMERA hilera (árbol 1 = A y otro árbol de la misma hilera = B, lo más lejos posible) y cada árbol se
 * ubica por su número de hilera y de árbol: P = A + (árbol−1)·sx·û + (hilera−1)·sy·v̂ (v̂ a la derecha o izquierda).
 * nB = número del árbol B en la hilera 1. side = +1 si las hileras siguientes quedan a la derecha mirando de A a B.
 */
export function gridFromCorners(A, B, nB, sx, sy, side = 1) {
  const b = toEN(B, A), L = Math.hypot(...b), u = [b[0] / L, b[1] / L], v = [side * u[1], -side * u[0]];
  const sxEff = nB > 1 ? L / (nB - 1) : sx; // espaciamiento real medido entre A y B
  return { sxEff, headingDeg: (Math.atan2(u[0], u[1]) * 180 / Math.PI + 360) % 360, at: (row, tree) => fromEN([(tree - 1) * sxEff * u[0] + (row - 1) * sy * v[0], (tree - 1) * sxEff * u[1] + (row - 1) * sy * v[1]], A) };
}

/** Punto desplazado: distancia [m] y rumbo [° desde el norte] (medir a cielo abierto y llevar al árbol bajo el dosel). */
export function offsetPoint(p, dist, bearingDeg) { const b = bearingDeg * D2R; return fromEN([dist * Math.sin(b), dist * Math.cos(b)], p); }

/**
 * Poligonal bajo el dosel con cierre (Bowditch / regla de la brújula): se parte de un punto a cielo abierto A,
 * se encadenan tramos (pasos × longitud de paso, rumbo de la brújula) y se cierra en otro punto a cielo abierto B.
 * El error de cierre se reparte proporcional a la longitud acumulada. legs = [{ dist, bearing }].
 * Devuelve { points: [{lat,lon}] (incluye A y el último corregido = B), closureM, precision (1:x) }.
 */
export function bowditch(A, B, legs) {
  let e = 0, n = 0; const raw = [[0, 0]], L = [0];
  for (const g of legs) { e += g.dist * Math.sin(g.bearing * D2R); n += g.dist * Math.cos(g.bearing * D2R); raw.push([e, n]); L.push(L.at(-1) + g.dist); }
  const Bxy = toEN(B, A), ce = Bxy[0] - e, cn = Bxy[1] - n, tot = L.at(-1) || 1;
  const pts = raw.map(([x, y], i) => fromEN([x + ce * L[i] / tot, y + cn * L[i] / tot], A));
  const cl = Math.hypot(ce, cn);
  return { points: pts, closureM: cl, precision: cl > 0 ? Math.round(tot / cl) : Infinity };
}

/** Detector de pasos (acelerómetro): picos de |a| − g por encima de umbral con al menos 0,3 s entre pasos. */
export function stepDetector({ threshold = 1.2, minGapMs = 300 } = {}) {
  let last = 0, above = false, steps = 0, ema = 0;
  return { push(ax, ay, az, t) { const m = Math.hypot(ax, ay, az); ema = 0.9 * ema + 0.1 * m; const d = m - ema; if (!above && d > threshold && t - last > minGapMs) { steps++; last = t; above = true; } else if (d < threshold / 2) above = false; return steps; }, get steps() { return steps; }, reset() { steps = 0; } };
}

/**
 * Amarre a árboles del dron (ortofoto o nube UAV-LiDAR con RTK o puntos de control): cada árbol de campo se
 * asocia al árbol del dron más cercano tras quitar el desfase común (mediana de los vectores al vecino), y
 * adopta sus coordenadas. field, drone = [[E, N], …]. Devuelve { shift, matches: [índice dron | -1], rmsM }.
 */
export function matchToDrone(field, drone, maxDist = 3) {
  let shift = [0, 0];
  const nearest = (p) => { let bi = -1, bd = Infinity; drone.forEach((q, i) => { const d = Math.hypot(p[0] + shift[0] - q[0], p[1] + shift[1] - q[1]); if (d < bd) { bd = d; bi = i; } }); return [bi, bd]; };
  for (let it = 0; it < 5; it++) {
    const v = field.map((p) => { const [i] = nearest(p); return [drone[i][0] - p[0], drone[i][1] - p[1]]; });
    shift = [median(v.map((x) => x[0])), median(v.map((x) => x[1]))];
  }
  const used = new Set(), res = [];
  const matches = field.map((p) => { const [i, d] = nearest(p); if (d <= maxDist && !used.has(i)) { used.add(i); res.push(d); return i; } return -1; });
  return { shift, matches, rmsM: res.length ? Math.sqrt(res.reduce((a, b) => a + b * b, 0) / res.length) : NaN };
}

/** Distancia estimada a una baliza BLE por RSSI (modelo log-distancia): d = 10^((TxPower − RSSI)/(10·n)). */
export const rssiToDistance = (rssi, txPower = -59, n = 2.2) => Math.pow(10, (txPower - rssi) / (10 * n));

/** Trilateración ponderada (Gauss-Newton). beacons = [{ e, n, d, s }] (s = σ de la distancia). */
export function trilaterate(beacons) {
  if (beacons.length < 3) return null;
  let x = beacons.reduce((a, b) => a + b.e / b.d, 0) / beacons.reduce((a, b) => a + 1 / b.d, 0), y = beacons.reduce((a, b) => a + b.n / b.d, 0) / beacons.reduce((a, b) => a + 1 / b.d, 0);
  for (let it = 0; it < 30; it++) {
    let h11 = 0, h12 = 0, h22 = 0, g1 = 0, g2 = 0;
    for (const b of beacons) { const r = Math.hypot(x - b.e, y - b.n) || 1e-6, w = 1 / (b.s || 0.3 * b.d + 0.5) ** 2, jx = (x - b.e) / r, jy = (y - b.n) / r, res = r - b.d; h11 += w * jx * jx; h12 += w * jx * jy; h22 += w * jy * jy; g1 += w * jx * res; g2 += w * jy * res; }
    const det = h11 * h22 - h12 * h12; if (Math.abs(det) < 1e-12) break;
    const dx = -(h22 * g1 - h12 * g2) / det, dy = -(h11 * g2 - h12 * g1) / det; x += dx; y += dy; if (Math.hypot(dx, dy) < 1e-4) break;
  }
  return [x, y];
}

// ---------- NMEA 0183 (receptores GNSS/RTK externos: u-blox, Emlid, ArduSimple, Bad Elf, Garmin GLO…) ----------
const FIX = { 0: 'sin solución', 1: 'GPS autónomo', 2: 'DGPS/SBAS', 3: 'PPS', 4: 'RTK fijo', 5: 'RTK flotante', 6: 'estimado', 7: 'manual', 8: 'simulación' };
export const nmeaChecksumOk = (line) => { const m = /^\$([^*]+)\*([0-9A-Fa-f]{2})/.exec(line.trim()); if (!m) return false; let c = 0; for (const ch of m[1]) c ^= ch.charCodeAt(0); return c === parseInt(m[2], 16); };
const dm = (v, h) => { if (!v) return NaN; const p = v.indexOf('.'), deg = +v.slice(0, p - 2), min = +v.slice(p - 2); const d = deg + min / 60; return h === 'S' || h === 'W' ? -d : d; };

/** Lector NMEA con estado: alimenta líneas y devuelve la última posición combinada (GGA + GST + RMC). */
export function nmeaReader() {
  const st = { lat: NaN, lon: NaN, alt: NaN, quality: 0, qualityText: FIX[0], sats: 0, hdop: NaN, ageDiff: NaN, sLat: NaN, sLon: NaN, acc: NaN, speedMs: NaN, courseDeg: NaN, t: 0 };
  return {
    state: st,
    push(line) {
      if (!nmeaChecksumOk(line)) return null;
      const f = line.trim().split('*')[0].split(','), type = f[0].slice(3);
      if (type === 'GGA') {
        Object.assign(st, { lat: dm(f[2], f[3]), lon: dm(f[4], f[5]), quality: +f[6] || 0, sats: +f[7] || 0, hdop: +f[8], alt: +f[9], ageDiff: f[13] ? +f[13] : NaN, t: Date.now() });
        st.qualityText = FIX[st.quality] || '?';
        // precisión: GST si existe; si no, HDOP × UERE típico por tipo de solución
        const uere = { 4: 0.01, 5: 0.25, 2: 0.7, 1: 2.5 }[st.quality] ?? 5;
        st.acc = Number.isFinite(st.sLat) ? Math.hypot(st.sLat, st.sLon) / Math.SQRT2 : (st.hdop || 1) * uere;
        return { ...st };
      }
      if (type === 'GST') { st.sLat = +f[6]; st.sLon = +f[7]; return null; }
      if (type === 'RMC' && f[2] === 'A') { st.speedMs = (+f[7] || 0) * 0.514444; st.courseDeg = +f[8]; return null; }
      return null;
    },
  };
}

/** Mensaje GGA para enviar al caster NTRIP (los casters VRS lo piden para elegir la estación). */
export function ggaFromPosition(lat, lon, alt = 0) {
  const t = new Date(), hh = String(t.getUTCHours()).padStart(2, '0'), mm = String(t.getUTCMinutes()).padStart(2, '0'), ss = String(t.getUTCSeconds()).padStart(2, '0');
  const f = (v, w) => { const a = Math.abs(v), d = Math.floor(a), m = (a - d) * 60; return String(d).padStart(w, '0') + m.toFixed(5).padStart(8, '0'); };
  const body = `GPGGA,${hh}${mm}${ss}.00,${f(lat, 2)},${lat >= 0 ? 'N' : 'S'},${f(lon, 3)},${lon >= 0 ? 'E' : 'W'},1,10,1.0,${alt.toFixed(1)},M,0.0,M,,`;
  let c = 0; for (const ch of body) c ^= ch.charCodeAt(0);
  return `$${body}*${c.toString(16).toUpperCase().padStart(2, '0')}\r\n`;
}
