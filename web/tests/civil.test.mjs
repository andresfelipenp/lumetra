// Pruebas del motor de ingeniería civil (web/js/civil.js). Correr: node --test web/tests/
// Cada prueba compara con un ejemplo de referencia publicado o con una solución analítica exacta,
// y las simulaciones Monte Carlo usan una semilla fija para que el resultado sea repetible.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../js/civil.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} esperado ${b} ± ${tol}, obtenido ${a}`);
const rel = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= Math.abs(b) * tol, `${msg} esperado ${b} (±${tol * 100} %), obtenido ${a}`);
// generador pseudoaleatorio con semilla (mulberry32) y normal por Box-Muller
function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = (r) => () => Math.sqrt(-2 * Math.log(r() || 1e-12)) * Math.cos(2 * Math.PI * r());

// ---------------------------------------------------------------- geodesia
test('Origen Nacional (EPSG 9377): ida y vuelta con error < 1 mm en todo el país', () => {
  for (const [lat, lon] of [[2.9273, -75.2819], [4, -73], [11.24, -74.2], [-4.2, -69.94], [7.1, -77.6], [1.2, -66.9]]) {
    const { x, y } = C.toOrigenNacional(lat, lon), b = C.fromOrigenNacional(x, y), back = C.toOrigenNacional(b.lat, b.lon);
    near(Math.hypot(back.x - x, back.y - y), 0, 0.001, `(${lat}, ${lon})`);
  }
  const o = C.toOrigenNacional(4, -73); near(o.x, 5000000, 1e-6); near(o.y, 2000000, 1e-6);
});

test('Promedio de lecturas GPS: con ruido independiente σ = 4 m, 30 lecturas bajan el error 2D a ~1,0 m (simulación)', () => {
  const g = gauss(rng(7)), m = 111320, errs = [];
  for (let k = 0; k < 400; k++) {
    const fixes = Array.from({ length: 30 }, () => ({ lat: 2.9 + 4 * g() / m, lon: -75.3 + 4 * g() / m, acc: 4 }));
    const a = C.averageFixes(fixes); errs.push(Math.hypot((a.lat - 2.9) * m, (a.lon + 75.3) * m));
  }
  const rms = Math.sqrt(errs.reduce((s, e) => s + e * e, 0) / errs.length);
  near(rms, 4 * Math.SQRT2 / Math.sqrt(30), 0.12, 'RMS horizontal'); // σ_2D = σ·√2/√n ≈ 1,03 m
  near(C.averageFixes([{ lat: 1, lon: 1, acc: 4 }, { lat: 1, lon: 1, acc: 4 }]).acc, 4 / Math.SQRT2, 1e-9);
});

// ---------------------------------------------------------------- topografía
test('Delaunay: malla regular de 11×11 da 200 triángulos y cubre toda el área', () => {
  const pts = []; for (let i = 0; i <= 10; i++) for (let j = 0; j <= 10; j++) pts.push({ x: i * 10 + (j % 2) * 1e-3, y: j * 10, z: 0 });
  const tris = C.delaunay(pts); assert.equal(tris.length, 200);
  let A = 0; for (const [a, b, c] of tris) A += Math.abs((pts[b].x - pts[a].x) * (pts[c].y - pts[a].y) - (pts[c].x - pts[a].x) * (pts[b].y - pts[a].y)) / 2;
  near(A, 10000, 0.5, 'área del TIN');
});

test('Delaunay: propiedad del círculo vacío en 300 puntos aleatorios', () => {
  const r = rng(11), pts = Array.from({ length: 300 }, () => ({ x: r() * 500, y: r() * 500, z: 0 }));
  const tris = C.delaunay(pts); let bad = 0;
  for (const [i, j, k] of tris) {
    const A = pts[i], B = pts[j], Cc = pts[k], D = 2 * (A.x * (B.y - Cc.y) + B.x * (Cc.y - A.y) + Cc.x * (A.y - B.y));
    const ux = ((A.x ** 2 + A.y ** 2) * (B.y - Cc.y) + (B.x ** 2 + B.y ** 2) * (Cc.y - A.y) + (Cc.x ** 2 + Cc.y ** 2) * (A.y - B.y)) / D;
    const uy = ((A.x ** 2 + A.y ** 2) * (Cc.x - B.x) + (B.x ** 2 + B.y ** 2) * (A.x - Cc.x) + (Cc.x ** 2 + Cc.y ** 2) * (B.x - A.x)) / D;
    const R2 = (A.x - ux) ** 2 + (A.y - uy) ** 2;
    for (let q = 0; q < pts.length; q++) if (q !== i && q !== j && q !== k && (pts[q].x - ux) ** 2 + (pts[q].y - uy) ** 2 < R2 * (1 - 1e-9)) bad++;
  }
  assert.equal(bad, 0); assert.ok(tris.length > 2 * 300 - 20 && tris.length < 2 * 300, `triángulos: ${tris.length}`);
});

test('MDT: un plano se reproduce exacto y las curvas de nivel caen en su cota', () => {
  const r = rng(3), pts = Array.from({ length: 200 }, () => { const x = r() * 100, y = r() * 100; return { x, y, z: 500 + 0.1 * x - 0.05 * y }; });
  const tin = C.buildTIN(pts);
  for (let k = 0; k < 200; k++) { const x = 20 + r() * 60, y = 20 + r() * 60; near(tin.z(x, y), 500 + 0.1 * x - 0.05 * y, 1e-8); }
  const cs = C.contours(tin, 1);
  assert.ok(cs.length >= 10);
  for (const c of cs) for (const [x1, y1, x2, y2] of c.segs) { near(500 + 0.1 * x1 - 0.05 * y1, c.z, 1e-8); near(500 + 0.1 * x2 - 0.05 * y2, c.z, 1e-8); }
  assert.ok(Number.isNaN(tin.z(-50, -50)), 'fuera del MDT es NaN');
  near(C.meanSlope(tin), Math.hypot(0.1, 0.05) * 100, 1e-6, 'pendiente media %');
});

test('Simulación: terreno ondulado muestreado con 600 puntos → RMSE del MDT < 0,15 m', () => {
  const f = (x, y) => 100 + 0.05 * x + 0.02 * y + 2 * Math.sin(x / 30) * Math.cos(y / 40);
  const r = rng(21), pts = Array.from({ length: 600 }, () => { const x = r() * 200, y = r() * 200; return { x, y, z: f(x, y) }; });
  [[0, 0], [0, 200], [200, 0], [200, 200]].forEach(([x, y]) => pts.push({ x, y, z: f(x, y) }));
  const tin = C.buildTIN(pts); let s = 0, n = 0;
  for (let k = 0; k < 2000; k++) { const x = 5 + r() * 190, y = 5 + r() * 190, z = tin.z(x, y); if (Number.isFinite(z)) { s += (z - f(x, y)) ** 2; n++; } }
  assert.ok(n > 1950); assert.ok(Math.sqrt(s / n) < 0.15, `RMSE ${Math.sqrt(s / n)}`);
});

test('Perfil sobre el MDT: longitud y cotas de un plano', () => {
  const pts = [{ x: 0, y: 0, z: 10 }, { x: 100, y: 0, z: 20 }, { x: 0, y: 100, z: 10 }, { x: 100, y: 100, z: 20 }];
  const p = C.profile(C.buildTIN(pts), [[0, 50], [100, 50]], 10);
  assert.equal(p.length, 11); near(p.at(-1).s, 100, 1e-9); p.forEach((q) => near(q.z, 10 + q.x / 10, 1e-9));
});

// ---------------------------------------------------------------- corte y relleno
test('Corte y relleno: plano inclinado vs plataforma horizontal = solución analítica', () => {
  const ground = (x) => 100 + 0.05 * x, bbox = { minX: 0, minY: 0, maxX: 100, maxY: 100 };
  const a = C.cutFill((x) => ground(x), C.planeSurface({ z0: 105 }), { bbox, cell: 2, sub: 2 });
  near(a.cut, 0, 1e-9); rel(a.fill, 25000, 1e-9, 'relleno'); near(a.area, 10000, 1e-6);
  // plataforma a media altura: 6 250 m³ de corte y 6 250 m³ de relleno (∫ de 2,5 − 0,05x)
  const b = C.cutFill((x) => ground(x), C.planeSurface({ z0: 102.5 }), { bbox, cell: 3, sub: 3 });
  rel(b.cut, 6250, 0.005, 'corte'); rel(b.fill, 6250, 0.005, 'relleno'); near(b.net, 0, 40);
  rel(b.cutLoose, 6250 * 1.25, 0.005, 'abundamiento 25 %');
});

test('Corte y relleno con MDT y polígono: excavación de una piscina 20×10×1,5 m = 300 m³', () => {
  const pts = []; for (let i = 0; i <= 10; i++) for (let j = 0; j <= 10; j++) pts.push({ x: i * 5, y: j * 5, z: 50 });
  const tin = C.buildTIN(pts), poly = [[10, 10], [30, 10], [30, 20], [10, 20]];
  const v = C.cutFill(tin.z, C.planeSurface({ z0: 48.5 }), { bbox: { minX: 10, minY: 10, maxX: 30, maxY: 20 }, poly, cell: 1, sub: 2 });
  rel(v.cut, 300, 1e-9); near(v.fill, 0, 1e-9);
});

test('Simulación Monte Carlo: error de volumen con GPS del celular (σz = 5 m) vs RTK (σz = 3 cm)', () => {
  // explanación de 1 ha con 100 puntos; terreno real plano a 100 m, rasante a 99 m → 10 000 m³ de corte
  const run = (sigma, seed) => {
    const g = gauss(rng(seed)), out = [];
    for (let k = 0; k < 60; k++) {
      const pts = []; for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) pts.push({ x: i * 100 / 9, y: j * 100 / 9, z: 100 + sigma * g() });
      const tin = C.buildTIN(pts), v = C.cutFill(tin.z, C.planeSurface({ z0: 99 }), { bbox: { minX: 0, minY: 0, maxX: 100, maxY: 100 }, cell: 5, sub: 1 });
      out.push(Math.abs(v.net - 10000) / 10000 * 100);
    }
    return out.reduce((a, b) => a + b, 0) / out.length;
  };
  const rtk = run(0.03, 5), phone = run(5, 6);
  assert.ok(rtk < 1, `RTK error medio ${rtk.toFixed(2)} %`);
  assert.ok(phone > 15, `celular error medio ${phone.toFixed(1)} % (debe ser grande: no sirve para cubicar)`);
});

test('Áreas extremas promedio, prismoidal y diagrama de masas', () => {
  // pirámide truncada: bases 10×10 y 4×4, altura 6 → V exacto = 6/3·(100 + 16 + 40) = 312
  near(C.frustum(100, 16, 6), 312, 1e-9);
  near(C.prismoidal(100, 49, 16, 6), 312, 1e-9, 'prismoidal exacto para tronco de pirámide');
  const r = C.endAreaVolumes([{ s: 0, cut: 10, fill: 0 }, { s: 20, cut: 20, fill: 0 }, { s: 40, cut: 0, fill: 15 }], { shrink: 0.9, swell: 1.3 });
  near(r.cut, 300 + 200, 1e-9); near(r.fill, 150, 1e-9); near(r.massEnd, 500 * 0.9 - 150, 1e-9); near(r.cutLoose, 650, 1e-9);
});

test('Área entre perfil y rasante con cruce de la línea de ceros', () => {
  const g = [{ s: 0, z: 2 }, { s: 10, z: -2 }];
  const a = C.areaBetween(g, () => 0); near(a.cut, 5, 1e-9); near(a.fill, 5, 1e-9);
});

// ---------------------------------------------------------------- vías (INVÍAS 2008)
test('Distancia de visibilidad de parada: fórmula vs tabla INVÍAS/AASHTO', () => {
  for (const [V, Dp] of Object.entries(C.DP_TABLE)) { const s = C.stoppingSight(+V); assert.equal(s.table, Dp); assert.ok(Math.abs(s.calc - Dp) <= 6, `V=${V}: ${s.calc}`); }
});

test('Radio mínimo INVÍAS 2008 (e = 8 %): 60 km/h → 113 m; 80 → 229 m; 100 → 394 m', () => {
  near(C.radiusMin(60), 113, 1); near(C.radiusMin(80), 229, 1); near(C.radiusMin(100), 394, 1); near(C.radiusMin(40), 41, 1);
});

test('Curvas verticales: longitud mínima convexa y cóncava', () => {
  const cx = C.verticalCurveMin('convexa', 8, 60); // S = 85 m < L
  near(cx.L, 8 * 85 * 85 / 658, 1e-9); near(cx.Kvis, 85 * 85 / 658, 1e-9);
  const cx2 = C.verticalCurveMin('convexa', 2, 60); // S > L
  near(cx2.L, 2 * 85 - 658 / 2, 1e-9 + 200); assert.equal(cx2.Lmin, 36, 'manda 0,6·V'); // 2S − 658/A < 0 → 0; mínimo 0,6·60 = 36 m
  const cc = C.verticalCurveMin('cóncava', 6, 80); near(cc.L, 6 * 130 * 130 / (120 + 3.5 * 130), 1e-9);
});

test('Rasante: curva convexa g1 = +3 %, g2 = −2 %, L = 100 m (ejemplo de libro)', () => {
  const r = C.grade([{ s: 0, z: 70 }, { s: 1000, z: 100, L: 100 }, { s: 2000, z: 80 }]);
  const c = r.curves[0];
  near(c.g1, 0.03, 1e-12); near(c.g2, -0.02, 1e-12); near(c.A, -5, 1e-9); assert.equal(c.type, 'convexa');
  near(c.zpcv, 98.5, 1e-9); near(r.z(1000), 99.375, 1e-9); near(c.E, 0.625, 1e-9, 'externa = A·L/800');
  near(c.sV, 1010, 1e-9, 'abscisa del punto alto'); near(c.zV, 99.4, 1e-9);
  near(r.z(500), 85, 1e-9); near(r.z(1500), 90, 1e-9); near(r.z(950), 98.5, 1e-9); near(r.z(1050), 99, 1e-9);
});

test('Cuneta triangular: capacidad por Manning', () => {
  const d = C.ditch({ z1: 3, z2: 1, y: 0.3, S: 0.02, n: 0.016 });
  near(d.area, 0.18, 1e-9); near(d.P, 0.3 * (Math.sqrt(10) + Math.SQRT2), 1e-9);
  near(d.Q, 0.18 * (0.18 / d.P) ** (2 / 3) * Math.sqrt(0.02) / 0.016, 1e-12);
});

// ---------------------------------------------------------------- hidrología
test('IDF Vargas y Díaz-Granados, región Andina, M = 70 mm (tabla de referencia)', () => {
  near(C.idfVDG('andina', 25, 30, 70), 90.1, 0.1);
  const ref = { 2: [186.6, 90.4, 57.2, 36.2, 22.9, 4.4], 10: [249.4, 120.8, 76.4, 48.4, 30.6, 5.9], 25: [294.1, 142.4, 90.1, 57.0, 36.1, 7.0], 100: [377.4, 182.8, 115.7, 73.2, 46.3, 9.0] };
  for (const [T, row] of Object.entries(ref)) [5, 15, 30, 60, 120, 1440].forEach((t, k) => near(C.idfVDG('andina', +T, t, 70), row[k], 0.1, `T=${T} t=${t}`));
});

test('Tiempo de concentración y caudal racional (cuenca de 0,5 km², cauce 1,2 km, desnivel 90 m)', () => {
  const S = 90 / 1200, k = C.TC.kirpich(1200, S), t = C.TC.temez(1.2, S), ca = C.TC.california(1.2, 90);
  near(k, 12.4, 0.05); near(t, 33.8, 0.05); near(ca, 12.4, 0.1);
  const tc = (k + t + ca) / 3; near(tc, 19.6, 0.1);
  const i = C.idfVDG('andina', 25, tc, 70); near(i, 119.5, 0.6);
  near(C.rational(0.4, i, 0.5), 6.64, 0.04);
  near(C.rational(0.5, 100, 1), 13.889, 0.001);
});

test('NRCS número de curva: P = 100 mm, CN = 80 → Q = 50,5 mm; P ≤ Ia → 0', () => {
  near(C.scsRunoff(100, 80), 50.54, 0.01); assert.equal(C.scsRunoff(10, 80), 0);
});

test('Forma de la cuenca: círculo → Kc = 1', () => { const A = Math.PI, P = 2 * Math.PI; near(C.basinShape(A, P, 2).kc, 1, 0.001); });

// ---------------------------------------------------------------- laboratorio
test('Humedad (INV E-122): 120 g húmedo, 100 g seco, recipiente 20 g → 25 %', () => { near(C.moisture(120, 100, 20), 25, 1e-9); });

test('Granulometría (INV E-123): % pasa, D10/D30/D60, Cu y Cc', () => {
  // 1000 g; curva diseñada para D10 = 0,15, D30 = 0,425, D60 = 2 mm
  const sieves = [[4.75, 100], [2, 300], [0.85, 150], [0.425, 150], [0.15, 200], [0.075, 60]].map(([mm, ret]) => ({ mm, ret }));
  const g = C.gradation(sieves, 1000);
  assert.deepEqual(g.rows.map((r) => r.pass.toFixed(1)), ['90.0', '60.0', '45.0', '30.0', '10.0', '4.0']);
  near(g.D60, 2, 1e-9); near(g.D30, 0.425, 1e-9); near(g.D10, 0.15, 1e-9);
  near(g.Cu, 2 / 0.15, 1e-9); near(g.Cc, 0.425 ** 2 / (0.15 * 2), 1e-9);
  near(g.gravel, 10, 1e-9); near(g.sand, 86, 1e-9); near(g.fines, 4, 1e-9);
  assert.equal(C.uscs(g).symbol, 'SP', 'Cc = 0,60 < 1 → mal gradada');
  near(C.dAt([{ mm: 0.1, pass: 5 }, { mm: 1, pass: 15 }], 10), Math.sqrt(0.1), 1e-12, 'interpolación logarítmica');
});

test('Límite líquido (INV E-125): curva de fluidez y método de un punto', () => {
  const tr = [15, 22, 28, 35].map((N) => ({ N, w: 60 - 15 * Math.log10(N) }));
  const r = C.liquidLimit(tr); near(r.LL, 60 - 15 * Math.log10(25), 1e-9); near(r.flowIndex, 15, 1e-9); near(r.r2, 1, 1e-12);
  near(C.liquidLimit([{ N: 20, w: 40 }]).LL, 40 * (20 / 25) ** 0.121, 1e-12);
  const pl = C.plasticLimit([21.0, 22.0]); near(pl.PL, 21.5, 1e-12); assert.ok(pl.ok);
  assert.equal(C.plasticLimit([20, 23]).ok, false, 'diferencia > 1,4 → repetir');
});

test('Carta de Casagrande y USCS (ASTM D2487)', () => {
  const fine = (LL, PI) => C.uscs({ gravel: 5, sand: 15, fines: 80, Cu: NaN, Cc: NaN, LL, PI }).symbol;
  assert.equal(fine(35, 15), 'CL'); assert.equal(fine(60, 35), 'CH'); assert.equal(fine(60, 15), 'MH'); assert.equal(fine(30, 5), 'ML'); assert.equal(fine(22, 5), 'CL-ML');
  assert.equal(C.uscs({ gravel: 70, sand: 27, fines: 3, Cu: 8, Cc: 1.5 }).symbol, 'GW');
  assert.equal(C.uscs({ gravel: 70, sand: 27, fines: 3, Cu: 3, Cc: 1.5 }).symbol, 'GP');
  assert.equal(C.uscs({ gravel: 10, sand: 60, fines: 30, LL: 40, PI: 20 }).symbol, 'SC');
  assert.equal(C.uscs({ gravel: 10, sand: 60, fines: 30, LL: 40, PI: 5 }).symbol, 'SM');
  assert.equal(C.uscs({ gravel: 20, sand: 72, fines: 8, Cu: 7, Cc: 2, LL: 30, PI: 4 }).symbol, 'SW-SM');
  assert.equal(C.uscs({ gravel: 20, sand: 72, fines: 8, Cu: 7, Cc: 2, LL: 35, PI: 15 }).symbol, 'SW-SC');
});

test('Proctor (INV E-141/142): densidades, ajuste parabólico y curva de saturación', () => {
  // suelo húmedo 1888 g en molde de 944 cm³ → ρ = 2,0 g/cm³; w = 10 % → ρd = 1,818 g/cm³
  const one = C.proctor([{ wetG: 1888, w: 10 }], 944); near(one.pts[0].rhod, 2 / 1.1, 1e-12); near(one.pts[0].gd, 2 / 1.1 * 9.80665, 1e-9);
  // ensayos generados con γd = 18 − 0,02·(w − 12)² kN/m³ → w_ópt = 12 %, γd,máx = 18 kN/m³
  const V = 943.9, trials = [8, 10, 12, 14, 16].map((w) => { const gd = 18 - 0.02 * (w - 12) ** 2; return { w, wetG: gd * (1 + w / 100) / 9.80665 * V }; });
  const p = C.proctor(trials, V, 2.65); near(p.wopt, 12, 1e-6); near(p.gdmax, 18, 1e-6);
  near(p.zav(15), 2.65 * 9.80665 / (1 + 0.15 * 2.65), 1e-9);
  near(C.compaction(17.1, 18), 95, 1e-9);
  assert.ok(p.pts.every((q) => q.gd < p.zav(q.w)), 'ningún punto por encima de la saturación total');
});

// ---------------------------------------------------------------- fisuras
test('Fisuras: ancho por FWHM en un perfil sintético, escala con tarjeta y límites ACI 224R', () => {
  // fondo 200, fisura de 12 px a 60 de brillo con bordes suavizados de 1 px
  const prof = Array.from({ length: 80 }, (_, i) => (i >= 34 && i < 46 ? 60 : i === 33 || i === 46 ? 130 : 200));
  near(C.crackWidthPx(prof), 12 + 1, 0.6); // los píxeles de borde a media altura suman ≈ 1 px
  assert.equal(C.crackWidthPx(Array(50).fill(180)), 0, 'sin contraste no hay fisura');
  const s = C.mmPerPx(428, 85.6); near(s, 0.2, 1e-12); // tarjeta de 85,6 mm ocupa 428 px
  const c = C.crackClass(13 * s, 'humedo'); assert.equal(c.cls, 'Ancha'); assert.equal(c.ok, false);
  assert.equal(C.crackClass(0.25, 'seco').ok, true); assert.equal(C.crackClass(0.05).cls, 'Capilar');
  const t = C.crackTrend([{ date: '2026-01-01', widthMm: 0.3 }, { date: '2026-07-02', widthMm: 0.6 }]);
  assert.ok(t.active); near(t.rate, 0.05, 0.002, 'mm/mes');
});

test('Simulación: medición de fisura con ruido de imagen (σ = 12 niveles) → error ≤ 1,5 px en 200 casos', () => {
  const r = rng(99), g = gauss(r); let worst = 0;
  for (let k = 0; k < 200; k++) {
    const w = 4 + Math.floor(r() * 20), c0 = 40 - (w >> 1);
    const prof = Array.from({ length: 80 }, (_, i) => (i >= c0 && i < c0 + w ? 70 : 190) + 12 * g());
    worst = Math.max(worst, Math.abs(C.crackWidthPx(prof) - w));
  }
  assert.ok(worst <= 1.5, `peor error ${worst.toFixed(2)} px`);
});

// ---------------------------------------------------------------- agregados
test('Cubicación: cono, pila y dosificación de concreto 1:2:3', () => {
  near(C.PILES.cono.f({ r: 3, h: 2 }), 6 * Math.PI, 1e-12);
  near(C.PILES.prisma.f({ b: 4, h: 2, L: 10 }), 40, 1e-12);
  const m = C.concreteMix(2, 3, 1); near(m.cemKg, 1.54 / 6 * 1440, 1e-9); near(m.bags, 7.392, 1e-3); near(m.sandM3, 0.5133, 1e-4); near(m.gravelM3, 0.77, 1e-9);
  assert.equal(C.trips(14, 6), 3); assert.equal(C.trips(12, 6), 2);
});
