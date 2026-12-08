// Gemelo digital del terreno: reservorio (nivel → volumen) y quebradas (red de drenaje, SCS) con casos de solución conocida.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as G from '../js/gemelo.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (±${tol})`);

/** Paraboloide z = (x² + y²)/(2·R0) − profundidad, celda 1 m: volumen exacto a la cota L = π·R0·d² ... */
function bowl(n, c = 1, k = 0.01) { // z = k·r²  (r en m)
  const Z = new Float32Array(n * n), o = (n - 1) / 2;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) Z[i * n + j] = k * (((i - o) * c) ** 2 + ((j - o) * c) ** 2);
  return Z;
}

test('reservorio: paraboloide z = k·r² → V(L) = π·L²/(2k), A(L) = π·L/k', () => {
  const n = 401, k = 0.01, Z = bowl(n, 1, k), seed = 200 * n + 200;
  const { m, spill } = G.fillLevels(Z, n, n, seed);
  // el rebose es el punto más bajo del borde: centro del lado, r = 200 m → z = 400 m
  near(spill, k * 200 * 200, 0.5, 'cota de rebose');
  for (const L of [25, 100, 225]) {
    const p = G.poolAt(Z, m, L, 1), Aex = Math.PI * L / k, Vex = Math.PI * L * L / (2 * k);
    near(p.areaM2 / Aex, 1, 0.01, `área a ${L} m`); near(p.volM3 / Vex, 1, 0.01, `volumen a ${L} m`); near(p.depthMax, L, 1e-3, 'profundidad máxima');
  }
  const cv = G.stageCurve(Z, m, 0, 225, 1, 9), last = cv.at(-1);
  near(last.volM3, G.poolAt(Z, m, 225, 1).volM3, 1e-3 * last.volM3, 'curva = cálculo directo');
  for (let i = 1; i < cv.length; i++) assert.ok(cv[i].volM3 >= cv[i - 1].volM3 && cv[i].areaM2 >= cv[i - 1].areaM2, 'curva creciente');
  const mid = G.curveAt(cv, 'volM3', Math.PI * 100 * 100 / (2 * k)); near(mid.z, 100, 1.5, 'cota para un volumen dado');
});

test('reservorio: el agua no pasa una loma; el muro virtual sube el rebose y su terraplén se calcula por secciones', () => {
  // valle en V que baja hacia el sur (filas crecientes): z = 0,5·|j − 50| + 0,2·(100 − i)
  const w = 101, h = 101, Z = new Float32Array(w * h);
  for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) Z[i * w + j] = 0.5 * Math.abs(j - 50) + 0.2 * (h - 1 - i);
  const seed = 40 * w + 50, before = G.fillLevels(Z, w, h, seed);
  near(before.spill, Z[seed], 1e-6, 'sin muro el agua se va: rebose = fondo');
  const cells = G.lineCells(w, h, [60, 20], [60, 80]);
  const dam = G.applyDam(Z, w, cells, 20, { crownM: 3, sideT: 2, cellLenM: 1 });
  const after = G.fillLevels(dam.Z, w, h, seed);
  assert.ok(after.spill > 12 && after.spill <= 20 + 1e-6, `con muro de cota 20 el rebose sube (${after.spill})`);
  // terraplén exacto: Σ h(b + t·h) con h = 20 − z sobre el eje (fila 60: z = 0,5|j−50| + 8)
  let ex = 0; for (let j = 20; j <= 80; j++) { const hh = 20 - (0.5 * Math.abs(j - 50) + 8); if (hh > 0) ex += hh * (3 + 2 * hh); }
  near(dam.fillM3, ex, 1e-6, 'volumen del terraplén'); near(dam.hMax, 12, 1e-6, 'altura máxima del muro');
  const p = G.poolAt(dam.Z, after.m, after.spill - 0.01, 1); assert.ok(p.volM3 > 0 && p.areaM2 > 0, 'hay embalse detrás del muro');
});

test('quebradas: ladera con dos valles → dos cauces, confluencia, Strahler 2 y áreas que suman', () => {
  // dos valles paralelos en j=25 y j=75 que bajan al sur y se juntan en una quebrada que sale por j=50
  const w = 101, h = 121, Z = new Float32Array(w * h);
  for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) {
    const t = Math.min(1, Math.max(0, (i - 80) / 20)), c1 = 25 + 25 * t, c2 = 75 - 25 * t, v = Math.min(Math.abs(j - c1), Math.abs(j - c2));
    Z[i * w + j] = 0.3 * (h - 1 - i) + 0.4 * v;
  }
  const net = G.streamNetwork(Z, w, h, 10, 10, 200);
  assert.ok(net.links.length >= 3, `al menos 3 tramos (${net.links.length})`);
  const outLink = net.links.reduce((a, b) => (b.areaM2 > a.areaM2 ? b : a));
  near(outLink.areaM2, w * h * 100, w * h * 100 * 0.02, 'el tramo final drena casi toda la malla');
  assert.ok(outLink.order >= 2, 'orden de Strahler ≥ 2 en la salida');
  const own = net.links.reduce((a, l) => a + l.ownM2, 0); near(own / (w * h * 100), 1, 0.02, 'las subcuencas propias cubren la malla');
  for (const l of net.links) assert.ok(l.melton >= 0 && Number.isFinite(l.melton) && l.lmaxM >= l.lenM - 1e-6, 'Melton y longitudes válidas');
});

test('relleno de depresiones: un hueco se llena y todo drena al borde', () => {
  const w = 30, h = 30, Z = new Float32Array(w * h);
  for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) Z[i * w + j] = 10 + 0.1 * i;
  Z[15 * w + 15] = 2; // pozo
  const F = G.fillDepressions(Z, w, h), dir = G.flowD8(F, w, h, 1, 1);
  assert.ok(F[15 * w + 15] >= 10 + 0.1 * 14, 'el pozo se rellena');
  const { acc } = G.flowAccumulation(dir, w, h);
  let sumOut = 0; for (let k = 0; k < w * h; k++) if (dir[k] < 0) sumOut += acc[k];
  near(sumOut, w * h, 1e-6, 'toda el agua sale por el borde');
});

test('SCS: escorrentía y caudal pico contra el ejemplo de TR-55', () => {
  // TR-55 (1986), ej. 2-1: P = 5 in (127 mm), CN = 75 → Q = 2,45 in (62,2 mm)
  near(G.scsQ(127, 75), 62.2, 0.5, 'Q SCS');
  assert.equal(G.scsQ(10, 60), 0, 'lluvia menor que Ia no escurre');
  // Kirpich: L = 1000 m, S = 0,02 → 0,0195 × 204,2 × 4,509 ≈ 17,95 min (calculado a mano)
  near(G.kirpich(1000, 0.02), 17.95, 0.05, 'tc Kirpich');
  const r = G.stormResponse({ Pmm: 127, Dh: 2, CN: 75, areaM2: 2e6, lenM: 1000, sMean: 0.02 });
  const Tp = 1 + 0.6 * G.kirpich(1000, 0.02) / 60; near(r.qp, 0.208 * 2 * G.scsQ(127, 75) / Tp, 1e-9, 'qp = 0,208·A·Q/Tp');
  near(r.V, G.scsQ(127, 75) / 1000 * 2e6, 1e-6, 'volumen escurrido');
  assert.equal(G.meltonClass(0.7), 'flujo de detritos'); assert.equal(G.meltonClass(0.4), 'crecida con detritos'); assert.equal(G.meltonClass(0.1), 'crecida de agua');
});

test('malla: celda ↔ coordenadas y sombreado en rango', () => {
  const g = { ox: -75.31, oy: 3.0, px: 0.0001, py: 0.0001, w: 200, h: 200 };
  const c = G.cellOf(g, 2.99, -75.3), [la, lo] = G.llOf(g, ...c); near(la, 2.99, 1e-4, 'lat'); near(lo, -75.3, 1e-4, 'lon');
  const { dx, dy } = G.cellMeters(g); near(dx, 11.12, 0.05, 'dx'); near(dy, 11.06, 0.05, 'dy');
  const Z = bowl(50, 10), hs = G.hillshade(Z, 50, 50, 10, 10); assert.ok(hs.every((v) => v >= 0 && v <= 1));
  // ladera que mira al NO (sube hacia el SE) debe salir más clara que la que mira al SE
  const w = 20, Zs = new Float32Array(w * w), Zn = new Float32Array(w * w);
  for (let i = 0; i < w; i++) for (let j = 0; j < w; j++) { Zs[i * w + j] = i + j; Zn[i * w + j] = -(i + j); }
  assert.ok(G.hillshade(Zs, w, w, 1, 1)[210] > G.hillshade(Zn, w, w, 1, 1)[210], 'iluminación desde el NO');
});

test('quebradas: el cauce principal es una sola quebrada y cada afluente otra', () => {
  // valle principal en j=50 que baja al sur y dos afluentes que entran desde el este y el oeste
  const w = 101, h = 121, Z = new Float32Array(w * h);
  for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) {
    const main = Math.abs(j - 50), tribE = j > 50 ? Math.abs(i - 40) : 99, tribW = j < 50 ? Math.abs(i - 80) : 99;
    Z[i * w + j] = 0.3 * (h - 1 - i) + 0.4 * Math.min(main, tribE + 0.1 * (j - 50), tribW + 0.1 * (50 - j)) + 0.05 * main;
  }
  const net = G.streamNetwork(Z, w, h, 10, 10, 150), q = G.quebradas(net);
  const all = q.list.flatMap((x) => x.links); assert.equal(new Set(all).size, net.links.length, 'cada tramo en una sola quebrada');
  assert.ok(q.list.length < net.links.length, `menos quebradas (${q.list.length}) que tramos (${net.links.length})`);
  const big = q.list[0]; assert.equal(big.areaM2, Math.max(...net.links.map((l) => l.areaM2)), 'la primera quebrada es la de mayor cuenca');
  assert.ok(big.links.length >= 2, 'el cauce principal junta varios tramos');
});
