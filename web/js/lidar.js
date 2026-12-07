// Algoritmos de medición de árboles con LiDAR (iPhone) · mismos que Geometry.swift / TreeMeasureView.swift.
// Puro JS, sin DOM: lo usan la web, la app nativa (vía web) y las simulaciones de analisis/simulacion/.
// Validación por Monte Carlo: analisis/simulacion/sim_lidar.mjs (ver INFORME_SIMULACION.md).

export const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

function solve3(A, b) {
  const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(A); if (Math.abs(D) < 1e-18) return null;
  return [0, 1, 2].map((k) => det(A.map((r, i) => r.map((v, j) => (j === k ? b[i] : v)))) / D);
}

/** Ajuste algebraico de Kåsa (1976). pts = [[x,y],…] en m. */
export function kasa(pts) {
  const n = pts.length; if (n < 3) return null;
  let mx = 0, my = 0; for (const [x, y] of pts) { mx += x; my += y; } mx /= n; my /= n;
  let sxx = 0, sxy = 0, syy = 0, sx = 0, sy = 0, sxz = 0, syz = 0, sz = 0;
  for (const [px, py] of pts) { const x = px - mx, y = py - my, z = x * x + y * y; sxx += x * x; sxy += x * y; syy += y * y; sx += x; sy += y; sxz += x * z; syz += y * z; sz += z; }
  const s = solve3([[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]], [-sxz, -syz, -sz]); if (!s) return null;
  const a = -s[0] / 2, b = -s[1] / 2, r2 = a * a + b * b - s[2];
  return r2 > 0 ? [a + mx, b + my, Math.sqrt(r2)] : null;
}

/** Gauss-Newton geométrico (minimiza Σ(dᵢ − r)²). */
export function gaussNewton(pts, a, b, r) {
  for (let it = 0; it < 20; it++) {
    const JtJ = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], Jtr = [0, 0, 0];
    for (const [x, y] of pts) {
      const d = Math.hypot(x - a, y - b); if (d < 1e-9) continue;
      const J = [-(x - a) / d, -(y - b) / d, -1], res = d - r;
      for (let i = 0; i < 3; i++) { Jtr[i] += J[i] * res; for (let j = 0; j < 3; j++) JtJ[i][j] += J[i] * J[j]; }
    }
    const dl = solve3(JtJ, Jtr.map((v) => -v)); if (!dl) break;
    a += dl[0]; b += dl[1]; r += dl[2];
    if (Math.max(Math.abs(dl[0]), Math.abs(dl[1]), Math.abs(dl[2])) < 1e-7) break;
  }
  return [a, b, r];
}

/**
 * Ajuste robusto de círculo: Kåsa → Gauss-Newton → descarta atípicos (3·1,4826·MAD) y repite.
 * Devuelve { cx, cy, r, d (cm), rmse (m), n, coverage (0–1, bins de 10°) } o null.
 */
export function fitCircle(input, { maxPoints = 5000, minPoints = 20 } = {}) {
  let pts = input;
  if (pts.length > maxPoints) { const st = pts.length / maxPoints; pts = Array.from({ length: maxPoints }, (_, i) => input[Math.floor(i * st)]); }
  if (pts.length < minPoints) return null;
  const k = kasa(pts); if (!k) return null;
  let [a, b, r] = gaussNewton(pts, ...k);
  for (let pass = 0; pass < 2; pass++) {
    const res = pts.map(([x, y]) => Math.abs(Math.hypot(x - a, y - b) - r));
    const thr = Math.max(0.004, 3 * 1.4826 * median(res));
    const inl = pts.filter((_, i) => res[i] <= thr);
    if (inl.length < minPoints) break;
    pts = inl; [a, b, r] = gaussNewton(pts, a, b, r);
  }
  if (!(r > 0.005 && r < 2.5)) return null;
  const rmse = Math.sqrt(pts.reduce((s, [x, y]) => s + (Math.hypot(x - a, y - b) - r) ** 2, 0) / pts.length);
  const bins = new Set(); for (const [x, y] of pts) bins.add(Math.floor((Math.atan2(y - b, x - a) * 180 / Math.PI + 180) / 10) % 36);
  return { cx: a, cy: b, r, d: 200 * r, rmse, n: pts.length, coverage: bins.size / 36 };
}

function solveN(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (Math.abs(M[piv][c]) < 1e-15) return null; [M[c], M[piv]] = [M[piv], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}

/**
 * Círculo con compensación de deriva de ARKit (método Lumetra v2). Al caminar alrededor del tronco la pose
 * acumula deriva (paseo aleatorio) y los puntos del inicio y del final no coinciden («pared doble»).
 * El centro se modela como una curva lineal a tramos en el tiempo con K nodos, c(t) = interp(c₁…c_K), con
 * radio único; la deriva entre nodos tiene un prior de paseo aleatorio (σ = `step` m). Gauss-Newton.
 * pts = [[x, y, t], …], t ∈ [0,1].
 */
export function fitCircleDrift(input, { K = 12, step = 0.02, maxPoints = 4000 } = {}) {
  let pts = input; if (pts.length > maxPoints) { const st = pts.length / maxPoints; pts = Array.from({ length: maxPoints }, (_, i) => input[Math.floor(i * st)]); }
  const f0 = fitCircle(pts.map((p) => [p[0], p[1]])); if (!f0) return null;
  const nP = 2 * K + 1; let th = []; for (let k = 0; k < K; k++) th.push(f0.cx, f0.cy); th.push(f0.r);
  const lam = 1 / (step * step), w = 1 / (0.01 * 0.01);
  const ctr = (t) => { const u = Math.min(K - 1 - 1e-9, Math.max(0, t * (K - 1))), k = Math.floor(u), f = u - k; return [th[2 * k] * (1 - f) + th[2 * k + 2] * f, th[2 * k + 1] * (1 - f) + th[2 * k + 3] * f, k, f]; };
  const run = (P) => {
    for (let it = 0; it < 20; it++) {
      const JtJ = Array.from({ length: nP }, () => new Array(nP).fill(0)), Jtr = new Array(nP).fill(0);
      for (const [x, y, t] of P) {
        const [cx, cy, k, f] = ctr(t), d = Math.hypot(x - cx, y - cy); if (d < 1e-9) continue;
        const gx = -(x - cx) / d, gy = -(y - cy) / d, res = d - th[nP - 1];
        const idx = [2 * k, 2 * k + 1, 2 * k + 2, 2 * k + 3, nP - 1], J = [gx * (1 - f), gy * (1 - f), gx * f, gy * f, -1];
        for (let a = 0; a < 5; a++) { Jtr[idx[a]] += w * J[a] * res; for (let b = 0; b < 5; b++) JtJ[idx[a]][idx[b]] += w * J[a] * J[b]; }
      }
      for (let k = 1; k < K; k++) for (const c of [0, 1]) { // prior: c_k − c_{k−1} ~ N(0, step)
        const i0 = 2 * (k - 1) + c, i1 = 2 * k + c, diff = th[i1] - th[i0];
        JtJ[i0][i0] += lam; JtJ[i1][i1] += lam; JtJ[i0][i1] -= lam; JtJ[i1][i0] -= lam; Jtr[i1] += lam * diff; Jtr[i0] -= lam * diff;
      }
      const dl = solveN(JtJ, Jtr.map((v) => -v)); if (!dl) break;
      th = th.map((v, i) => v + dl[i]);
      if (Math.max(...dl.map(Math.abs)) < 1e-7) break;
    }
  };
  run(pts);
  const resid = (P) => P.map(([x, y, t]) => { const [cx, cy] = ctr(t); return Math.hypot(x - cx, y - cy) - th[nP - 1]; });
  for (let pass = 0; pass < 2; pass++) {
    const res = resid(pts).map(Math.abs), thr = Math.max(0.004, 3 * 1.4826 * median(res)), inl = pts.filter((_, i) => res[i] <= thr);
    if (inl.length < 20) break; pts = inl; run(pts);
  }
  const r = th[nP - 1]; if (!(r > 0.005 && r < 2.5)) return null;
  const rs = resid(pts), rmse = Math.sqrt(rs.reduce((a, v) => a + v * v, 0) / rs.length);
  const bins = new Set(); for (const [x, y, t] of pts) { const [cx, cy] = ctr(t); bins.add(Math.floor((Math.atan2(y - cy, x - cx) * 180 / Math.PI + 180) / 10) % 36); }
  const c0 = ctr(0), c1 = ctr(1), mid = ctr(0.5);
  return { cx: mid[0], cy: mid[1], r, d: 200 * r, rmse, n: pts.length, coverage: bins.size / 36, driftM: Math.hypot(c1[0] - c0[0], c1[1] - c0[1]) };
}

/**
 * Separa la franja en fustes (árbol bifurcado bajo 1,3 m, rebrotes): agrupamiento por vecindad
 * en una grilla de `eps` m (equivale a DBSCAN con minPts bajo). Devuelve grupos de puntos, mayor primero.
 */
export function clusterBand(pts, eps = 0.035, minPts = 25) {
  const key = (x, y) => `${Math.floor(x / eps)},${Math.floor(y / eps)}`;
  const grid = new Map();
  pts.forEach((p, i) => { const k = key(p[0], p[1]); (grid.get(k) || grid.set(k, []).get(k)).push(i); });
  const lab = new Int32Array(pts.length).fill(-1); let c = 0;
  for (let i = 0; i < pts.length; i++) {
    if (lab[i] >= 0) continue; lab[i] = c; const st = [i];
    while (st.length) {
      const j = st.pop(), [x, y] = pts[j], gx = Math.floor(x / eps), gy = Math.floor(y / eps);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        for (const q of grid.get(`${gx + dx},${gy + dy}`) || []) if (lab[q] < 0 && Math.hypot(pts[q][0] - x, pts[q][1] - y) <= eps) { lab[q] = c; st.push(q); }
      }
    }
    c++;
  }
  const groups = Array.from({ length: c }, () => []); pts.forEach((p, i) => groups[lab[i]].push(p));
  return groups.filter((g) => g.length >= minPts).sort((a, b) => b.length - a.length);
}

/**
 * Separa fustes que se tocan (bifurcación con poca separación): RANSAC de círculos sucesivos.
 * Se busca el círculo con más puntos a ±tol, se retiran sus puntos y se repite. Determinista (semilla fija).
 */
export function splitCircles(pts, { tol = 0.02, iters = 300, minFrac = 0.18, minPts = 25, rMin = 0.03, rMax = 0.6 } = {}) {
  let s = 987654321; const rnd = () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296);
  let rest = pts; const out = [];
  while (rest.length >= Math.max(minPts, minFrac * pts.length) && out.length < 4) {
    let best = null;
    for (let it = 0; it < iters; it++) {
      const a = rest[Math.floor(rnd() * rest.length)], b = rest[Math.floor(rnd() * rest.length)], c = rest[Math.floor(rnd() * rest.length)];
      const k = kasa([a, b, c]); if (!k || k[2] < rMin || k[2] > rMax) continue;
      let n = 0; for (const p of rest) if (Math.abs(Math.hypot(p[0] - k[0], p[1] - k[1]) - k[2]) < tol) n++;
      if (!best || n > best.n) best = { k, n };
    }
    if (!best || best.n < Math.max(minPts, minFrac * pts.length)) break;
    const inl = [], out2 = [];
    for (const p of rest) (Math.abs(Math.hypot(p[0] - best.k[0], p[1] - best.k[1]) - best.k[2]) < 2 * tol ? inl : out2).push(p);
    out.push(inl); rest = out2;
  }
  return out;
}

/**
 * DAP robusto (método Lumetra v2):
 *  1. Franjas de ±1 cm cada 5 cm entre 1,20 y 1,40 m sobre el suelo (5 franjas).
 *  2. En cada franja separa fustes y ajusta un círculo por fuste.
 *  3. DAP de cada fuste = mediana de las franjas (inmune a una rama o nudo en una franja).
 *  4. Inclinación del fuste por regresión de los centros contra la altura; corrige la elipse
 *     del corte horizontal: D⊥ = D·2/(1 + 1/cos α).
 *  5. Árbol con varios fustes: DAP equivalente = √Σdᵢ² (FAO, 2004; IDEAM, Yepes et al., 2011).
 * pts3 = [[x, y(altura sobre el suelo), z, t?], …] en m; t ∈ [0,1] = momento del escaneo (opcional, activa la compensación de deriva).
 * Franjas: DAP con las de 1,20–1,40 m; inclinación con todas las de 1,00–1,60 m.
 */
export function dbhMultiBand(pts3, { center = 1.3, half = 0.10, leanHalf = 0.30, step = 0.05, band = 0.01, minCoverage = 0.25, useDrift = true, eps = 0.035, splitForks = true } = {}) {
  const levels = []; for (let h = center - leanHalf; h <= center + leanHalf + 1e-9; h += step) levels.push(+h.toFixed(3));
  const perLevel = levels.map((h) => {
    const slice = pts3.filter((p) => Math.abs(p[1] - h) <= band).map((p) => [p[0], p[2], p[3] ?? 0]);
    const groups = [];
    for (const g of clusterBand(slice, eps)) {
      // un grupo puede contener dos fustes que se tocan: si el círculo único ajusta mal, se separa por RANSAC
      const f = fitCircle(g);
      if (!splitForks || (f && f.rmse < 0.006)) { groups.push(g); continue; }
      const parts = splitCircles(g), fits = parts.map((q) => fitCircle(q));
      // se acepta la separación solo si son fustes distintos (círculos que no se solapan)
      const distinct = parts.length >= 2 && fits.every(Boolean) && fits.every((a, i) => fits.every((b, j) => i >= j || Math.hypot(a.cx - b.cx, a.cy - b.cy) >= 0.9 * (a.r + b.r)));
      if (distinct) groups.push(...parts); else groups.push(g);
    }
    return groups.map((g) => {
      const f = fitCircle(g); if (!f) return null;
      // control de cordura: el diámetro no puede superar 1,25 veces la extensión real de los puntos
      let ext = 0; for (let i = 0; i < g.length; i += Math.max(1, Math.floor(g.length / 200))) for (let j = 0; j < g.length; j += Math.max(1, Math.floor(g.length / 200))) ext = Math.max(ext, Math.hypot(g[i][0] - g[j][0], g[i][1] - g[j][1]));
      if (2 * f.r > 1.25 * ext + 0.01) return null;
      // con tiempo por punto y arco amplio (> 45 %) se compensa la deriva de ARKit
      if (useDrift && f.coverage > 0.45 && g.some((p) => p[2] > 0)) { const fd = fitCircleDrift(g); if (fd && fd.coverage >= f.coverage * 0.8 && 2 * fd.r <= 1.25 * ext + 0.01) return fd; }
      return f;
    }).filter((f) => f && f.coverage >= minCoverage).map((f) => ({ ...f, h }));
  });
  // empareja fustes entre franjas por cercanía del centro
  const stems = [];
  for (const fits of perLevel) for (const f of fits) {
    let s = stems.find((t) => Math.hypot(t.fits.at(-1).cx - f.cx, t.fits.at(-1).cy - f.cy) < Math.max(0.05, f.r));
    if (!s) stems.push((s = { fits: [] }));
    s.fits.push(f);
  }
  const good = stems.filter((s) => s.fits.filter((f) => Math.abs(f.h - center) <= half + 1e-9).length >= 3);
  if (!good.length) return null;
  const out = good.map((s) => {
    const core = s.fits.filter((f) => Math.abs(f.h - center) <= half + 1e-9), dMed = median((core.length ? core : s.fits).map((f) => f.d));
    let tanA = 0;
    const span = Math.max(...s.fits.map((f) => f.h)) - Math.min(...s.fits.map((f) => f.h));
    if (s.fits.length >= 5 && span >= 0.4) {
      const hs = s.fits.map((f) => f.h), mh = hs.reduce((a, b) => a + b) / hs.length;
      const sxx = hs.reduce((a, h) => a + (h - mh) ** 2, 0);
      const mx = s.fits.reduce((a, f) => a + f.cx, 0) / s.fits.length, mz = s.fits.reduce((a, f) => a + f.cy, 0) / s.fits.length;
      const bx = s.fits.reduce((a, f) => a + (f.h - mh) * (f.cx - mx), 0) / sxx, bz = s.fits.reduce((a, f) => a + (f.h - mh) * (f.cy - mz), 0) / sxx;
      tanA = Math.hypot(bx, bz);
    }
    const cosA = 1 / Math.sqrt(1 + tanA * tanA);
    const lean = Math.atan(tanA) * 180 / Math.PI;
    const d = lean > 3 && lean < 35 ? dMed * 2 / (1 + 1 / cosA) : dMed;
    const cf = core.length ? core : s.fits, spread = cf.length > 1 ? Math.sqrt(cf.reduce((a, f) => a + (f.d - dMed) ** 2, 0) / (cf.length - 1)) : 0;
    const best = s.fits.reduce((a, f) => (f.coverage > a.coverage ? f : a));
    return { d, dRaw: dMed, leanDeg: lean, bands: cf.length, driftCm: 100 * median(cf.map((f) => f.driftM || 0)), spreadCm: spread, rmse: median(s.fits.map((f) => f.rmse)), coverage: best.coverage, cx: best.cx, cy: best.cy, n: s.fits.reduce((a, f) => a + f.n, 0) };
  }).sort((a, b) => b.d - a.d);
  const dEq = Math.sqrt(out.reduce((a, s) => a + s.d * s.d, 0));
  // incertidumbre (1σ, cm): ruido del ajuste por punto/√n, dispersión entre franjas y cobertura (arcos < 50 % son menos estables)
  const sigma = Math.sqrt(out.reduce((a, s) => a + (s.spreadCm / Math.sqrt(s.bands)) ** 2 + (200 * s.rmse / Math.sqrt(Math.max(1, s.n / 20))) ** 2 + (s.coverage < 0.5 ? (0.02 * s.d) ** 2 : 0), 0)) + 0.3;
  // avisos de calidad para el usuario (la simulación muestra que los árboles bifurcados son la mayor fuente de error)
  const warn = [];
  if (out.length >= 2) warn.push(`Se detectaron ${out.length} fustes a 1,3 m: verifica cada uno con cinta (DAP equivalente = √Σd²) o usa Kuyah et al. (2024) con las ramas primarias.`);
  if (out.some((t) => t.coverage < 0.4)) warn.push('Cobertura del contorno menor a 40 %: rodea más el tronco.');
  if (out.some((t) => t.spreadCm > 0.08 * t.d + 0.5)) warn.push('El diámetro varía mucho entre franjas (nudo, rama o maleza a 1,3 m): revisa la medición.');
  if (out.some((t) => t.driftCm > 15)) warn.push('Deriva alta del rastreo (> 15 cm): repite caminando más despacio y con buena luz.');
  return { dbhCm: dEq, stems: out, sigmaCm: sigma, coverage: Math.min(...out.map((s) => s.coverage)), warnings: warn, ok: warn.length === 0 };
}

// ---------- altura ----------
/** Clinómetro (tangente): H = h_cámara + d·tan θ − y_suelo. d = distancia horizontal al eje del tronco. */
export function heightTangent(camY, groundY, dHoriz, thetaRad) { return camY + dHoriz * Math.tan(thetaRad) - groundY; }

/**
 * Altura por triangulación de dos visuales (método Lumetra v2): el punto más alto de la copa se mira desde
 * dos posiciones separadas (ideal 60–120°) y se calcula el punto 3D más cercano a ambos rayos.
 * No depende de que la cima esté sobre el eje del tronco (copas anchas y asimétricas de mango).
 * o1,o2 = posición de la cámara [x,y,z]; u1,u2 = dirección de la visual (unitaria). Devuelve { H, gap, angleDeg }.
 */
export function heightTriangulate(o1, u1, o2, u2, groundY) {
  const sub = (a, b) => a.map((v, i) => v - b[i]), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const w0 = sub(o1, o2), a = dot(u1, u1), b = dot(u1, u2), c = dot(u2, u2), d = dot(u1, w0), e = dot(u2, w0);
  const den = a * c - b * b; if (Math.abs(den) < 1e-9) return null;
  const s = (b * e - c * d) / den, t = (a * e - b * d) / den;
  if (s <= 0 || t <= 0) return null;
  const p1 = o1.map((v, i) => v + s * u1[i]), p2 = o2.map((v, i) => v + t * u2[i]);
  const P = p1.map((v, i) => (v + p2[i]) / 2);
  // ángulo entre las dos visuales en planta (geometría de la intersección)
  const h1 = [u1[0], u1[2]], h2 = [u2[0], u2[2]], ang = Math.acos(Math.max(-1, Math.min(1, (h1[0] * h2[0] + h1[1] * h2[1]) / (Math.hypot(...h1) * Math.hypot(...h2))))) * 180 / Math.PI;
  return { H: P[1] - groundY, gap: Math.hypot(...sub(p1, p2)), angleDeg: ang, top: P };
}

/**
 * Corrección por copa ancha (método Lumetra v2). En copas aparasoladas (mango) la visual a «la punta» es tangente
 * al borde cercano de la copa y el clinómetro sobreestima. Con la copa como semielipsoide de radio a y
 * profundidad c = H − h_base, la tangente desde el observador cumple e = √(c² + (a·tan θ)²) − c, donde
 * e = H_tangente − H. Se resuelve por iteración. a = radio de copa (m), hb = altura de la base de la copa (m).
 */
export function heightCrownCorrected(Htan, tanTheta, crownRadius, crownBase) {
  if (!(crownRadius > 0) || !(crownBase >= 0)) return Htan;
  let H = Htan;
  for (let i = 0; i < 30; i++) { const c = Math.max(0.3, H - crownBase), e = Math.sqrt(c * c + (crownRadius * tanTheta) ** 2) - c; H = Htan - e; }
  return Math.max(crownBase + 0.3, H);
}

// ---------- volumen ----------
/** Volumen del fuste [m³] = (π/4)·D²·H·f. f = factor de forma (0,5 por defecto para latifoliadas; ajustable). */
export const stemVolume = (dCm, H, f = 0.5) => (Math.PI / 4) * (dCm / 100) ** 2 * H * f;
/** Volumen de copa como elipsoide [m³] = (π/6)·dc₁·dc₂·hc. */
export const crownVolume = (dc1, dc2, hc) => (Math.PI / 6) * dc1 * dc2 * hc;
