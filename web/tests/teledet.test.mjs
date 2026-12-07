import test from 'node:test';
import assert from 'node:assert/strict';
import { diagnose3, DIAG, pixelsOver, sensorFit, lotUTM, pixelGridLatLon, coverClass, changeMatrix, COVER, canchas } from '../js/teledet.js';
import { utm } from '../js/sat-cog.js';

test('Píxeles sobre un lote de 1 ha: alineado (100 puros) y corrido 5 m (121 tocados, 81 puros)', () => {
  const sq = (x, y, s) => [[x, y], [x + s, y], [x + s, y + s], [x, y + s]];
  const a = pixelsOver(sq(500000, 300000, 100), 10); assert.equal(a.pure, 100); assert.equal(a.total, 100); assert.equal(a.area, 10000);
  const b = pixelsOver(sq(500005, 300005, 100), 10); assert.equal(b.total, 121); assert.equal(b.pure, 81); assert.equal(b.mixed, 40);
  const c = pixelsOver(sq(500005, 300005, 100), 30); assert.equal(c.total, 20); assert.equal(c.pure, 6); // 30 m: x 499 980–500 130 (5 col.), y 300 000–300 120 (4 filas); enteras: 3 col. × 2 filas
});

test('¿Qué sensor sirve?: lote de 1 ha en Neiva con palma a 9 m', () => {
  const lat = 2.93, lon = -75.28, dLat = 100 / 110574, dLon = 100 / (111320 * Math.cos(lat * Math.PI / 180));
  const pts = [{ lat, lon }, { lat, lon: lon + dLon }, { lat: lat + dLat, lon: lon + dLon }, { lat: lat + dLat, lon }];
  const r = Object.fromEntries(sensorFit(pts, { spacing: 9, days: 30 }).map((s) => [s.k, s]));
  assert.equal(r.modis.level, 0); // 250 m es más grande que el lote
  assert.ok(r.landsat.pure <= 9 && r.landsat.level <= 1);
  assert.ok(r.s2.pure >= 64 && r.s2.level === 2, 's2 ' + r.s2.pure);
  assert.equal(r.vhr.verdict, 'Planta por planta'); // 9 m / 0,3 m = 30 píxeles por planta
  assert.equal(r.s2.looks, 6);
  const U = lotUTM(pts); assert.equal(U.zone, 18); assert.equal(U.south, false);
  const g = pixelGridLatLon(pts, 10); assert.ok(g.length >= 22 && g.length <= 24);
  // la rejilla cae en múltiplos exactos de 10 m en UTM
  const [x] = utm(g[0][0][1], g[0][0][0], 18, false); assert.ok(Math.abs(x / 10 - Math.round(x / 10)) < 0.01, 'x ' + x);
});

test('Tres índices: estrés hídrico, nitrógeno y poco vigor se separan', () => {
  const N = 400, v = new Float32Array(N), w = new Float32Array(N), r = new Float32Array(N);
  let s = 3; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * 0.02;
  for (let k = 0; k < N; k++) { v[k] = 0.75 + rnd(); w[k] = 0.30 + rnd(); r[k] = 0.40 + rnd(); }
  for (let k = 0; k < 20; k++) { v[k] = 0.55; w[k] = 0.05; } // seco
  for (let k = 20; k < 40; k++) r[k] = 0.25; // poco N
  for (let k = 40; k < 60; k++) v[k] = 0.45; // falla
  v[399] = NaN;
  const d = diagnose3(v, w, r, { pxAreaM2: 100 });
  assert.equal(DIAG[d.cls[5]].k, 'agua'); assert.equal(DIAG[d.cls[25]].k, 'nutri'); assert.equal(DIAG[d.cls[45]].k, 'vigor'); assert.equal(DIAG[d.cls[200]].k, 'ok');
  assert.equal(d.cls[399], -1);
  assert.equal(d.n[1], 20); assert.equal(d.n[2], 20); assert.equal(d.n[3], 20); assert.equal(d.n[0], 339);
  assert.ok(Math.abs(d.ha[1] - 0.2) < 1e-9);
});

test('Cambios entre fechas: matriz de transición en hectáreas', () => {
  // 10 píxeles de 10 m: 4 densa→suelo (deforestación), 1 agua→agua, 3 rala→rala, 2 suelo→densa
  const n1 = [0.8, 0.8, 0.8, 0.8, 0.1, 0.4, 0.4, 0.4, 0.2, 0.2], w1 = [-0.5, -0.5, -0.5, -0.5, 0.3, -0.3, -0.3, -0.3, -0.2, -0.2];
  const n2 = [0.2, 0.2, 0.2, 0.2, 0.05, 0.45, 0.45, 0.45, 0.7, 0.7], w2 = [-0.2, -0.2, -0.2, -0.2, 0.4, -0.3, -0.3, -0.3, -0.5, -0.5];
  const a = coverClass(n1, w1), b = coverClass(n2, w2);
  assert.deepEqual([...a], [1, 1, 1, 1, 0, 2, 2, 2, 3, 3]); assert.deepEqual([...b], [3, 3, 3, 3, 0, 2, 2, 2, 1, 1]);
  const m = changeMatrix(a, b, 100);
  assert.ok(Math.abs(m.M[1][3] - 0.04) < 1e-12); assert.ok(Math.abs(m.M[3][1] - 0.02) < 1e-12);
  assert.ok(Math.abs(m.changedHa - 0.06) < 1e-12); assert.ok(Math.abs(m.validHa - 0.1) < 1e-12);
  assert.ok(Math.abs(m.net[1] + 0.02) < 1e-12); assert.ok(Math.abs(m.net[3] - 0.02) < 1e-12);
  assert.equal(m.chg[0], 1 * COVER.length + 3); assert.equal(m.chg[5], -1);
  assert.ok(Math.abs(canchas(2700) - 3781.5) < 1); // reel: +2.700 ha ≈ 3.800 canchas
});
