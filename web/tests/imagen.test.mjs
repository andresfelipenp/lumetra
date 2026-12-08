import test from 'node:test';
import assert from 'node:assert/strict';
import { exgMap, otsu, canopy, greenView, countPlants, latticeFit, regionGrow, maskOutline, polyArea, fitTransform, applyT, invertT, warpImage, bearingDist, arrowAngle, nearestPlant, local } from '../js/imagen.js';

let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const SOIL = [150, 115, 80], LEAF = [55, 120, 40], YOUNG = [112, 118, 72];

/** Lote sintético de palma en tresbolillo: GSD 0,2 m (5 px/m), siembra 9 m, rumbo 17°, con huecos y palmas jóvenes. */
function palmField() {
  const w = 600, h = 500, ppm = 5, s = 9 * ppm, th = 17 * Math.PI / 180, data = new Uint8ClampedArray(w * h * 4);
  for (let k = 0; k < w * h; k++) { const n = (rnd() - 0.5) * 30; data[k * 4] = SOIL[0] + n; data[k * 4 + 1] = SOIL[1] + n; data[k * 4 + 2] = SOIL[2] + n; data[k * 4 + 3] = 255; }
  const a1 = [s * Math.cos(th), s * Math.sin(th)], a2 = [s * Math.cos(th + Math.PI / 3), s * Math.sin(th + Math.PI / 3)], o = [13, 21];
  const truth = [], margin = 60;
  for (let j = -20; j < 30; j++) for (let i = -20; i < 30; i++) {
    const x = o[0] + i * a1[0] + j * a2[0], y = o[1] + i * a1[1] + j * a2[1];
    if (x < -40 || y < -40 || x > w + 40 || y > h + 40) continue;
    const inner = x > margin && y > margin && x < w - margin && y < h - margin;
    const r = rnd(); const st = !inner ? 'palma' : r < 0.07 ? 'hueco' : r < 0.14 ? 'confirmar' : 'palma';
    if (inner) truth.push({ x, y, st });
    if (st === 'hueco') continue;
    const R = st === 'palma' ? 3.6 * ppm : 1.1 * ppm, C = st === 'palma' ? LEAF : YOUNG;
    for (let yy = Math.floor(y - R); yy <= y + R; yy++) for (let xx = Math.floor(x - R); xx <= x + R; xx++) {
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue; const d = Math.hypot(xx - x, yy - y); if (d > R) continue;
      const k = yy * w + xx, sh = 1 - 0.35 * d / R; // copa más clara al centro
      data[k * 4] = C[0] * sh + (rnd() - 0.5) * 16; data[k * 4 + 1] = C[1] * (0.8 + 0.2 * sh) + (rnd() - 0.5) * 16; data[k * 4 + 2] = C[2] * sh + (rnd() - 0.5) * 16;
    }
  }
  return { img: { w, h, data }, truth, margin, ppm };
}

test('ExG y Otsu separan follaje de suelo', () => {
  const img = { w: 2, h: 1, data: new Uint8ClampedArray([...LEAF, 255, ...SOIL, 255]) };
  const e = exgMap(img); assert.ok(e[0] > 0.15 && e[1] < 0.02, `exg ${e[0]} ${e[1]}`);
  const t = otsu([0, 0.01, 0.02, 0.3, 0.31, 0.29]); assert.ok(t > 0.02 && t < 0.29, 'otsu ' + t);
});

test('Cobertura de copa y GVI coinciden con el área pintada', () => {
  const { img } = palmField();
  const c = canopy(img); const mask = c.mask; let paint = 0;
  for (let k = 0; k < img.w * img.h; k++) { const g = img.data[k * 4 + 1], r = img.data[k * 4]; if (g > r) paint++; }
  const truePct = paint / (img.w * img.h) * 100;
  assert.ok(Math.abs(c.coverPct - truePct) < 3, `copa ${c.coverPct.toFixed(1)} % vs ${truePct.toFixed(1)} %`);
  const g = greenView(img); assert.ok(Math.abs(g.gvi - truePct) < 8, `GVI ${g.gvi.toFixed(1)} vs ${truePct.toFixed(1)}`);
  assert.equal(mask.length, img.w * img.h);
});

test('Conteo de palmas: marco tresbolillo, palmas, por confirmar y huecos', () => {
  const { img, truth, margin, ppm } = palmField();
  const inside = (x, y) => x > margin && y > margin && x < img.w - margin && y < img.h - margin;
  const r = countPlants(img, { pxPerM: ppm, spacingM: 9, pattern: 'tresbolillo', inside });
  assert.ok(r.fit, 'sin marco');
  assert.ok(Math.abs(r.fit.thetaDeg - 17) < 1.5 || Math.abs(r.fit.thetaDeg - 77) < 1.5 || Math.abs(r.fit.thetaDeg - 137) < 1.5, 'rumbo ' + r.fit.thetaDeg);
  assert.equal(r.nodes.length, truth.length, `nodos ${r.nodes.length} vs ${truth.length}`);
  const want = { palma: 0, confirmar: 0, hueco: 0 }; truth.forEach((t) => want[t.st]++);
  // cada nodo se compara con la planta real más cercana
  let ok = 0; for (const n of r.nodes) { const t = truth.reduce((b, q) => (Math.hypot(q.x - n.x, q.y - n.y) < Math.hypot(b.x - n.x, b.y - n.y) ? q : b)); if (t.st === n.st) ok++; }
  assert.deepEqual(r.counts, want, JSON.stringify({ got: r.counts, want }));
  assert.equal(ok, r.nodes.length);
  assert.ok(r.lines > 5 && r.nodes.every((n) => n.line >= 1 && n.num >= 1));
});

test('Conteo sin dar la distancia de siembra la estima', () => {
  const { img, margin, truth } = palmField();
  const inside = (x, y) => x > margin && y > margin && x < img.w - margin && y < img.h - margin;
  const r = countPlants(img, { pxPerM: 5, pattern: 'tresbolillo', inside });
  assert.ok(Math.abs(r.fit.s / 5 - 9) < 0.3, 'separación ' + r.fit.s / 5);
  assert.ok(Math.abs(r.nodes.length - truth.length) <= 2);
});

test('Marco en cuadro (90°)', () => {
  const pts = []; for (let i = 0; i < 12; i++) for (let j = 0; j < 10; j++) pts.push({ x: 50 + i * 20 * Math.cos(0.3) - j * 20 * Math.sin(0.3), y: 50 + i * 20 * Math.sin(0.3) + j * 20 * Math.cos(0.3), v: 1 });
  const f = latticeFit(pts, { pattern: 'cuadro' });
  assert.ok(Math.abs(f.s - 20) < 0.5); assert.ok(f.fitPct > 99);
});

test('Segmentar con un toque: región y contorno', () => {
  const w = 80, h = 60, data = new Uint8ClampedArray(w * h * 4);
  for (let k = 0; k < w * h; k++) { const x = k % w, y = (k / w) | 0, inR = x >= 20 && x < 50 && y >= 10 && y < 40; const c = inR ? [40, 90, 160] : [150, 140, 100]; data.set([c[0] + (k % 5), c[1], c[2], 255], k * 4); }
  const g = regionGrow({ w, h, data }, 30, 20, { tol: 30 });
  assert.equal(g.n, 30 * 30);
  const o = maskOutline(g.mask, w, h); const a = polyArea(o);
  assert.ok(Math.abs(a - 29 * 29) < 2, 'área contorno ' + a);
});

test('Georreferenciar: afín exacta con 3 puntos y RMSE con 4', () => {
  const T0 = { a: 0.12, b: 0.05, c: 100, d: -0.04, e: -0.11, f: 300 };
  const P = [[0, 0], [800, 0], [0, 600], [800, 600], [400, 300]].map(([u, v]) => { const [x, y] = applyT(T0, u, v); return { u, v, x, y }; });
  const T = fitTransform(P.slice(0, 3)); for (const k of 'abcdef') assert.ok(Math.abs(T[k] - T0[k]) < 1e-9, k);
  const noisy = P.map((p, i) => ({ ...p, x: p.x + [0.3, -0.3, -0.3, 0.3, 0][i], y: p.y + [0.2, -0.2, -0.2, 0.2, 0][i] }));
  const T2 = fitTransform(noisy); assert.equal(T2.kind, 'afín');
  assert.ok(T2.rmse > 0.05 && T2.rmse < 0.4, 'rmse ' + T2.rmse);
  const I = invertT(T0), [u, v] = applyT(I, ...applyT(T0, 123, 456)); assert.ok(Math.abs(u - 123) < 1e-9 && Math.abs(v - 456) < 1e-9);
  const S = fitTransform(P.slice(0, 2)); assert.equal(S.kind, 'similitud');
});

test('Warp: la foto girada vuelve al norte arriba', () => {
  const w = 40, h = 20, data = new Uint8ClampedArray(w * h * 4).fill(255);
  data.set([255, 0, 0, 255], 0); // píxel rojo en (0,0)
  const T = { a: 0, b: 1, c: 0, d: -1, e: 0, f: 0 }; T.scale = 1; // gira 90°
  const r = warpImage({ w, h, data }, T);
  assert.equal(r.img.w, 20); assert.equal(r.img.h, 40);
});

test('Navegar a una palma: rumbo, flecha y la más cercana', () => {
  const a = { lat: 2.9, lon: -75.3 }, p = local(a.lat, a.lon), [la, lo] = p.ll(30, 40); // 30 m al este, 40 m al norte
  const bd = bearingDist(a, { lat: la, lon: lo }); assert.ok(Math.abs(bd.dist - 50) < 0.01); assert.ok(Math.abs(bd.bearing - 36.87) < 0.05);
  assert.ok(Math.abs(arrowAngle(10, 350) - 20) < 1e-9); assert.ok(Math.abs(arrowAngle(350, 10) + 20) < 1e-9);
  const n = nearestPlant(a, [{ lat: la, lon: lo, id: 1 }, { lat: a.lat + 1e-5, lon: a.lon, id: 2 }]); assert.equal(n.plant.id, 2);
});

// ---------- imagen real: NEON OSBS_029 (10 cm/px) con 61 copas anotadas a mano (DeepForest, weecology, MIT) ----------
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
function readPng(path) {
  const b = readFileSync(path); let o = 8, w, h, ct; const idat = [];
  while (o < b.length) { const L = b.readUInt32BE(o), t = b.toString('latin1', o + 4, o + 8), d = b.subarray(o + 8, o + 8 + L); if (t === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9]; } if (t === 'IDAT') idat.push(d); o += 12 + L; }
  const raw = inflateSync(Buffer.concat(idat)), bpp = ct === 6 ? 4 : 3, st = w * bpp, out = new Uint8ClampedArray(w * h * 4); let prev = new Uint8Array(st);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (st + 1)], line = raw.subarray(y * (st + 1) + 1, (y + 1) * (st + 1)), cur = new Uint8Array(st);
    for (let i = 0; i < st; i++) { const a = i >= bpp ? cur[i - bpp] : 0, up = prev[i], c = i >= bpp ? prev[i - bpp] : 0; let v = line[i]; if (f === 1) v += a; else if (f === 2) v += up; else if (f === 3) v += (a + up) >> 1; else if (f === 4) { const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; } cur[i] = v & 255; }
    for (let x = 0; x < w; x++) out.set([cur[x * bpp], cur[x * bpp + 1], cur[x * bpp + 2], 255], (y * w + x) * 4); prev = cur;
  }
  return { w, h, data: out };
}
test('Copas individuales en imagen real NEON (61 árboles anotados)', () => {
  const dir = new URL('./datos/', import.meta.url).pathname;
  const img = readPng(dir + 'OSBS_029.png');
  const boxes = readFileSync(dir + 'OSBS_029.csv', 'utf8').trim().split('\n').slice(1).map((l) => l.split(',').slice(1, 5).map(Number));
  const r = countPlants(img, { pattern: 'libre', pxPerM: 10, crownM: 1.2 });
  const used = new Set(); let tp = 0;
  for (const n of r.nodes) { const k = boxes.findIndex((b, i) => !used.has(i) && n.x >= b[0] && n.x <= b[2] && n.y >= b[1] && n.y <= b[3]); if (k >= 0) { used.add(k); tp++; } }
  const P = tp / r.nodes.length, R = tp / boxes.length, F1 = 2 * P * R / (P + R);
  assert.ok(Math.abs(r.nodes.length - boxes.length) <= 9, `conteo ${r.nodes.length} vs ${boxes.length}`);
  assert.ok(F1 >= 0.65, `F1 ${F1.toFixed(2)} (P ${P.toFixed(2)}, R ${R.toFixed(2)})`);
});
