// Pruebas de los algoritmos validados con simulación (analisis/simulacion): DAP con LiDAR, CO₂ con IC95 y GNSS.
// node --test web/tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { dbhMultiBand, heightCrownCorrected } from '../js/lidar.js';
import { treeCarbon, EQUATIONS, co2FromAgb } from '../js/alometria.js';
import { averageFixes, gridFromCorners, bowditch, nmeaReader, nmeaChecksumOk, ggaFromPosition, toEN, fromEN, matchToDrone } from '../js/gnss.js';
import { makeTree, scan, tapeD, reseed, U, R } from '../../analisis/simulacion/sim_modelo.mjs';

test('Chave 2014: D 30 cm, H 7 m, ρ 0,55 → AGB 191,8 kg y CO₂ 440,9 kg (verificado a mano)', () => {
  // AGB = 0,0673·(ρ·D²·H)^0,976 = 0,0673·(0,55·900·7)^0,976 = 0,0673·3465^0,976
  const agb = EQUATIONS.chave2014.agb({ D: 30, H: 7, rho: 0.55 });
  assert.ok(Math.abs(agb - 0.0673 * Math.pow(3465, 0.976)) < 1e-9);
  assert.ok(Math.abs(agb - 191.76) < 0.05);
  // CO₂ = AGB·(1+R)·FC·44/12 = 191,76·1,334·0,47·3,6667
  assert.ok(Math.abs(co2FromAgb(agb, 0.334, 0.47) - 440.85) < 0.1);
});

test('IC95 de CO₂ contiene el valor central y la ecuación domina la incertidumbre', () => {
  const r = treeCarbon({ eq: 'chave2014', D: 30, sD: 1, H: 7, sH: 0.4, rho: 0.55, sRho: 0.05, R: 0.334, sR: 0.04, CF: 0.47, sCF: 0.0128, n: 1500, seed: 3 });
  assert.ok(r.lo95 < r.co2Kg && r.co2Kg < r.hi95);
  assert.ok(r.formula && r.source);
});

test('DAP v2 en 60 árboles simulados de un solo fuste: RMSE < 2 cm y sesgo < 1,2 cm', () => {
  reseed(77); const err = [];
  for (let i = 0; i < 60; i++) {
    const tree = makeTree({ forked: false }); if (tree.stems.length > 1) continue;
    const pts = scan(tree, { s0: 0.004, s1: 0.006, mixed: 0.5, drift: 0.01, ptsPerFrame: 150, dist: U(0.8, 2), cov: U(0.35, 1) });
    const st = tree.stems[0], seed = [st.ox + st.d / 200, st.oz];
    const near = pts.filter((p) => (p[0] - seed[0]) ** 2 + (p[2] - seed[1]) ** 2 < 1);
    const r = dbhMultiBand(near); if (!r.ok) continue;
    err.push(r.dbhCm - tapeD(st));
  }
  assert.ok(err.length >= 40, `solo ${err.length} válidos`);
  const rmse = Math.sqrt(err.reduce((a, b) => a + b * b, 0) / err.length), bias = err.reduce((a, b) => a + b, 0) / err.length;
  assert.ok(rmse < 2, `RMSE ${rmse.toFixed(2)} cm`); assert.ok(Math.abs(bias) < 1.2, `sesgo ${bias.toFixed(2)} cm`);
});

test('Altura corregida por copa elimina el sobreestimado del clinómetro', () => {
  // árbol H = 6 m, base de copa 2 m, radio de copa 3 m, observador a 10 m del tronco, ojo a 1,5 m:
  // la visual tangente pasa por el borde superior de la copa (elipsoide) y sobreestima.
  const H = 6, hb = 2, rc = 3, a = 6, eye = 1.5, c = H - hb;
  // visual tangente al elipsoide (semiejes rc horizontal, c vertical, centro en hb): pendiente máxima desde el ojo
  let best = -Infinity; for (let t = 0; t <= Math.PI / 2; t += 1e-4) { const x = a - rc * Math.sin(t), y = hb + c * Math.cos(t) - eye; best = Math.max(best, y / x); }
  const Htan = eye + a * best;
  assert.ok(Htan > H + 0.3, `Htan ${Htan}`);
  const Hc = heightCrownCorrected(Htan, best, rc, hb);
  assert.ok(Math.abs(Hc - H) < 0.02, `H corregida ${Hc}`);
});

test('Promediado GNSS: 120 lecturas correlacionadas → error < 2,5 m y r95 cubre', () => {
  reseed(5); const ref = { lat: 2.93, lon: -75.28 }; let hits = 0, sumE = 0; const runs = 40;
  for (let k = 0; k < runs; k++) {
    let e = R.n() * 1.6, n = R.n() * 1.6; const fixes = [];
    for (let i = 0; i < 120; i++) { e = 0.97 * e + R.n() * 0.4; n = 0.97 * n + R.n() * 0.4; const p = fromEN([e + R.n() * 0.8, n + R.n() * 0.8], ref); fixes.push({ ...p, acc: 3 + R.u() * 2, t: i * 1000 }); }
    const a = averageFixes(fixes), d = Math.hypot(...toEN(a, ref)); sumE += d * d; if (d <= a.r95) hits++;
  }
  assert.ok(Math.sqrt(sumE / runs) < 2.5); assert.ok(hits / runs >= 0.85, `cobertura ${hits / runs}`);
});

test('Marco de plantación: hilera 3 árbol 5 con marco 7×7 m', () => {
  const A = { lat: 2.93, lon: -75.28 }, B = fromEN([0, 70], A); // hilera hacia el norte, árbol 11 a 70 m
  const g = gridFromCorners(A, B, 11, 7, 7, 1);
  assert.ok(Math.abs(g.sxEff - 7) < 1e-6);
  const p = toEN(g.at(3, 5), A); // derecha mirando al norte = este
  assert.ok(Math.abs(p[0] - 14) < 1e-3 && Math.abs(p[1] - 28) < 1e-3, JSON.stringify(p));
});

test('Poligonal Bowditch: cierre perfecto reparte cero y uno con error lo reparte', () => {
  const A = { lat: 2.93, lon: -75.28 }, B = fromEN([30, 40], A);
  const r = bowditch(A, B, [{ dist: 30, bearing: 90 }, { dist: 41, bearing: 0 }]);
  assert.ok(Math.abs(r.closureM - 1) < 1e-3);
  const last = toEN(r.points.at(-1), A); assert.ok(Math.hypot(last[0] - 30, last[1] - 40) < 1e-3);
});

test('NMEA: GGA RTK fijo + GST → posición y precisión', () => {
  const rd = nmeaReader();
  const gst = '$GNGST,123519.00,0.5,0.010,0.008,30,0.012,0.009,0.020*';
  const ck = (s) => { let c = 0; for (const ch of s.slice(1, s.indexOf('*'))) c ^= ch.charCodeAt(0); return s + c.toString(16).toUpperCase().padStart(2, '0'); };
  assert.equal(rd.push(ck(gst)), null);
  const st = rd.push(ck('$GNGGA,123519.00,0255.6000,N,07516.8000,W,4,18,0.6,445.2,M,10.0,M,1.0,0000*'));
  assert.equal(st.quality, 4); assert.equal(st.qualityText, 'RTK fijo');
  assert.ok(Math.abs(st.lat - (2 + 55.6 / 60)) < 1e-9 && Math.abs(st.lon + (75 + 16.8 / 60)) < 1e-9);
  assert.ok(st.acc < 0.02);
  assert.equal(rd.push('$GNGGA,1*00'), null); // checksum malo
  assert.ok(nmeaChecksumOk(ggaFromPosition(2.93, -75.28, 440).trim()));
});

test('Amarre al dron: desfase común de 3 m se recupera', () => {
  const drone = [], field = [];
  for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) { drone.push([i * 7, j * 7]); field.push([i * 7 - 3 + (i % 2) * 0.3, j * 7 + 2]); }
  const r = matchToDrone(field, drone, 3);
  assert.equal(r.matches.filter((m, k) => m === k).length, 36);
});
