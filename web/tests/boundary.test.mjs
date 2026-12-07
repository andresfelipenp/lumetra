import test from 'node:test';
import assert from 'node:assert/strict';
import { regionGrow, fillHoles, traceOutline, simplifyRing, ringArea, detectBoundary, boxAround } from '../js/boundary.js';

// Imagen sintética 60×50: fondo pasto NDVI 0,35, lote rectangular 0,75 (x 10–39, y 8–31) con ruido y un hueco con nube.
function scene() {
  const w = 60, h = 50, vals = new Float32Array(w * h); let r = 1;
  const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647 - 0.5) * 0.04;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) vals[y * w + x] = (x >= 10 && x < 40 && y >= 8 && y < 32 ? 0.75 : 0.35) + rnd();
  vals[20 * w + 20] = NaN; vals[20 * w + 21] = NaN; // nube
  // lote vecino pegado en diagonal (no debe unirse)
  for (let y = 32; y < 40; y++) for (let x = 40; x < 50; x++) vals[y * w + x] = 0.76;
  return { w, h, vals };
}

test('crecimiento de región separa el lote del pasto', () => {
  const { w, h, vals } = scene();
  const r = regionGrow(vals, w, h, 25, 15, 0.08);
  assert.equal(r.touchesEdge, false);
  assert.equal(r.n, 30 * 24 - 2); // menos los 2 píxeles de nube
  const f = fillHoles(r.mask, w, h); assert.equal(f.reduce((a, x) => a + x, 0), 30 * 24);
});

test('contorno por bordes de píxel de un rectángulo: 4 vértices y área exacta', () => {
  const { w, h, vals } = scene();
  const m = fillHoles(regionGrow(vals, w, h, 25, 15).mask, w, h);
  const ring = traceOutline(m, w, h);
  assert.equal(ringArea(ring), 30 * 24);
  const s = simplifyRing(ring, 0.75);
  assert.equal(s.length, 4); assert.equal(ringArea(s), 30 * 24);
});

test('forma en L conserva sus 6 esquinas', () => {
  const w = 20, h = 20, m = new Uint8Array(w * h);
  for (let y = 2; y < 18; y++) for (let x = 2; x < 8; x++) m[y * w + x] = 1;
  for (let y = 12; y < 18; y++) for (let x = 8; x < 16; x++) m[y * w + x] = 1;
  const s = simplifyRing(traceOutline(m, w, h), 0.75);
  assert.equal(s.length, 6); assert.equal(ringArea(s), 16 * 6 + 6 * 8);
});

test('detectBoundary devuelve lat/lon dentro de la caja y área ≈ 7,2 ha', () => {
  const { w, h, vals } = scene();
  const G = { w, h, vals, bounds: [[2.90, -75.30], [2.90 + h * 10 / 110574, -75.30 + w * 10 / (111320 * Math.cos(2.9 * Math.PI / 180))]] };
  const [[s, W], [n, e]] = G.bounds;
  const lat = n - 15.5 / h * (n - s), lon = W + 25.5 / w * (e - W);
  const r = detectBoundary(G, lat, lon);
  assert.equal(r.pts.length, 4);
  for (const [a, b] of r.pts) { assert.ok(a >= s - 1e-9 && a <= n + 1e-9); assert.ok(b >= W - 1e-9 && b <= e + 1e-9); }
  // área en m² con aproximación plana
  const ring = r.pts.map(([la, lo]) => [lo * 111320 * Math.cos(2.9 * Math.PI / 180), la * 110574]);
  const ha = ringArea(ring) / 1e4; assert.ok(Math.abs(ha - 7.2) < 0.05, 'ha=' + ha);
});

test('punto bajo nube da error claro', () => {
  const w = 5, h = 5, vals = new Float32Array(w * h).fill(NaN);
  const G = { w, h, vals, bounds: [[0, 0], [0.001, 0.001]] };
  assert.throws(() => detectBoundary(G, 0.0005, 0.0005), /nube/);
});

test('caja alrededor del punto mide ±600 m', () => {
  const b = boxAround(2.93, -75.28, 600);
  assert.ok(Math.abs((b[2].lat - b[0].lat) * 110574 - 1200) < 1);
  assert.ok(Math.abs((b[1].lon - b[0].lon) * 111320 * Math.cos(2.93 * Math.PI / 180) - 1200) < 1);
});

test('un puente de 1 píxel hacia el lote vecino se corta', () => {
  const w = 40, h = 20, vals = new Float32Array(w * h).fill(0.3);
  for (let y = 4; y < 16; y++) { for (let x = 2; x < 16; x++) vals[y * w + x] = 0.8; for (let x = 22; x < 36; x++) vals[y * w + x] = 0.8; }
  for (let x = 16; x < 22; x++) vals[10 * w + x] = 0.8; // camino verde de 1 píxel
  const G = { w, h, vals, bounds: [[0, 0], [h * 1e-4, w * 1e-4]] };
  const r = detectBoundary(G, (h - 9.5) * 1e-4, 8.5e-4);
  assert.ok(r.areaPx >= 168 && r.areaPx <= 174, String(r.areaPx)); // el lote (168) más, como mucho, el arranque del puente (el otro lote tiene 168 + 6 del puente)
});

test('con ruido de ±0,1 por píxel la mediana mantiene el lote completo', () => {
  const w = 50, h = 40, vals = new Float32Array(w * h); let r = 7;
  const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647 - 0.5) * 0.2;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) vals[y * w + x] = (x >= 10 && x < 40 && y >= 10 && y < 30 ? 0.75 : 0.3) + rnd();
  const G = { w, h, vals, bounds: [[0, 0], [h * 1e-4, w * 1e-4]] };
  const d = detectBoundary(G, (h - 20.5) * 1e-4, 25.5e-4, { tol: 0.12 });
  assert.ok(d.areaPx > 600 * 0.95 && d.areaPx < 600 * 1.05, String(d.areaPx));
});

test('dos lotes pegados con el mismo NDVI hoy se separan con la fecha anterior', () => {
  const w = 40, h = 20, hoy = new Float32Array(w * h).fill(0.3), antes = new Float32Array(w * h).fill(0.3);
  for (let y = 4; y < 16; y++) for (let x = 4; x < 36; x++) { hoy[y * w + x] = 0.8; antes[y * w + x] = x < 20 ? 0.7 : 0.25; } // el de la derecha se sembró después
  const G = { w, h, vals: hoy, bounds: [[0, 0], [h * 1e-4, w * 1e-4]] };
  const solo = detectBoundary(G, (h - 9.5) * 1e-4, 10.5e-4);
  assert.equal(solo.areaPx, 32 * 12); // con una sola fecha se unen
  const dos = detectBoundary({ ...G, stack: [hoy, antes] }, (h - 9.5) * 1e-4, 10.5e-4);
  assert.equal(dos.areaPx, 16 * 12); assert.equal(dos.dates, 2);
});
