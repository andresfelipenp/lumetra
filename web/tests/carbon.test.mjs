// Pruebas del módulo de carbono (estadística, VM0047, créditos) y del escritor de Excel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../js/carbon.js';
import { buildXlsx, crc32, zipStore } from '../js/xlsx.js';

const near = (got, want, tol, msg = '') => assert.ok(Math.abs(got - want) <= tol, `${msg} esperado ${want} ± ${tol}, obtenido ${got}`);

test('t de Student: valores de tabla', () => {
  near(C.tInv(0.95, 1), 6.3138, 0.001, 'gl 1');
  near(C.tInv(0.95, 10), 1.8125, 0.0005, 'gl 10');
  near(C.tInv(0.975, 5), 2.5706, 0.0005, 'gl 5 al 95 %');
  near(C.tInv(0.95, 30), 1.6973, 0.0005, 'gl 30');
  near(C.tInv(0.95, Infinity), 1.6449, 0.0005, 'normal');
  near(C.tCrit(20, 90), 1.7247, 0.0005, 't crítico 90 % gl 20');
});

test('media, desviación y Pearson', () => {
  assert.equal(C.mean([2, 4, 6]), 4);
  near(C.sd([2, 4, 4, 4, 5, 5, 7, 9]), 2.138, 0.001);
  near(C.pearson([[1, 2], [2, 4], [3, 6], [4, 8]]), 1, 1e-12);
  assert.equal(C.pearson([[1, 2]]), 0);
});

test('parcela circular: área y stock por hectárea', () => {
  const p = { id: 'P1', shape: 'circ', radiusM: 12.62, latitude: 2.9, longitude: -75.3 }; // ~500 m²
  near(C.plotArea(p), 500.4, 0.1);
  const trees = [{ plotID: 'P1', co2Kg: 250 }, { plotID: 'P1', co2Kg: 250 }, { plotID: 'P2', co2Kg: 999 },
    { latitude: 2.90005, longitude: -75.3, co2Kg: 100 }, // 5,6 m del centro → adentro (LiDAR)
    { latitude: 2.9003, longitude: -75.3, co2Kg: 100 }]; // 33 m → afuera
  const s = C.plotStock(p, trees);
  assert.equal(s.n, 3); near(s.co2Kg, 600, 1e-9);
  near(s.tHa, 600 * 10 / C.plotArea(p), 1e-9, 't CO₂e/ha'); // ≈ 11,99
});

test('estratificado: un estrato equivale al muestreo simple', () => {
  const v = [100, 120, 90, 110, 105];
  const r = C.stratified([{ name: 'A', areaHa: 10 }], { A: v });
  near(r.total, 10 * 105, 1e-9); near(r.se, 10 * C.sd(v) / Math.sqrt(5), 1e-9);
  near(r.t, C.tCrit(4), 1e-6, 'gl = n − 1'); near(r.unc, 100 * C.tCrit(4) * C.sd(v) / Math.sqrt(5) / 105, 1e-6);
});

test('estratificado: total, varianza y gl de Satterthwaite', () => {
  const r = C.stratified([{ name: 'A', areaHa: 10 }, { name: 'B', areaHa: 30 }], { A: [100, 110, 90], B: [50, 60, 55, 45] });
  near(r.total, 10 * 100 + 30 * 52.5, 1e-9);
  const seA = 10 * 10 / Math.sqrt(3), seB = 30 * C.sd([50, 60, 55, 45]) / Math.sqrt(4);
  near(r.se, Math.hypot(seA, seB), 1e-9);
  const df = (seA ** 2 + seB ** 2) ** 2 / (seA ** 4 / 2 + seB ** 4 / 3);
  near(r.df, df, 1e-9); assert.ok(r.df >= 2 && r.df <= 5, 'gl entre el menor y la suma');
});

test('VM0047 ec. 28: deducción por incertidumbre', () => {
  // ΔC = 1000, SE combinado = 50, T = 1,7 → 8,5 % < 10 % → sin deducción
  assert.equal(C.uncDeduction({ T: 1.7, se0: 0, seT: 50, dC: 1000 }), 0);
  // SE 100 → 17 % → deducción 7 %
  near(C.uncDeduction({ T: 1.7, se0: 0, seT: 100, dC: 1000 }), 0.07, 1e-12);
  // parcelas permanentes: ρ alto reduce la incertidumbre del cambio
  const indep = C.uncDeduction({ T: 1.7, se0: 80, seT: 100, dC: 1000 }), perm = C.uncDeduction({ T: 1.7, se0: 80, seT: 100, rho: 0.9, dC: 1000 });
  assert.ok(perm < indep, 'ρ > 0 da menos deducción');
  near(indep, 1.7 * Math.sqrt(80 ** 2 + 100 ** 2) / 1000 - 0.1, 1e-12);
  assert.equal(C.uncDeduction({ T: 1.7, seT: 10, dC: 0 }), 1, 'sin crecimiento no hay créditos');
  assert.equal(C.uncDeduction({ T: 50, seT: 100, dC: 100 }), 1, 'tope 100 %');
});

test('remociones y créditos: benchmark, línea base, fugas y reserva', () => {
  near(C.cumulativeRemovals({ dC: 1000, pb: 10, unc: 0.05, pe: 10, lk: 20 }), 900 * 0.95 - 30, 1e-9);
  near(C.cumulativeRemovals({ dC: 1000, bsl: 200 }), 800, 1e-9);
  assert.equal(C.cumulativeRemovals({ dC: -50 }), 0);
  const c = C.credits({ crNow: 1500, crPrev: 1000, buffer: 20, years: 5 });
  near(c.cr, 500, 1e-9); near(c.buffer, 100, 1e-9); near(c.issuable, 400, 1e-9); near(c.perYear, 100, 1e-9);
});

test('número de parcelas: (t·CV/E)² iterado', () => {
  const n = C.plotsNeeded(30, 10, 90);
  const t = C.tCrit(n - 1);
  assert.ok(n >= Math.ceil((t * 30 / 10) ** 2) - 1 && n <= Math.ceil((t * 30 / 10) ** 2) + 1, `n=${n}`);
  assert.ok(n >= 25 && n <= 28, `CV 30 % al 10 % → ~26 parcelas, dio ${n}`);
  const a = C.neyman([{ name: 'A', areaHa: 10, sd: 20 }, { name: 'B', areaHa: 30, sd: 10 }], 25);
  assert.equal(a[0].n, 10); assert.equal(a[1].n, 15);
});

test('simulación: con más parcelas baja la incertidumbre (propiedad)', () => {
  let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
  const unc = (n) => C.stratified([{ name: 'A', areaHa: 50 }], { A: Array.from({ length: n }, () => 120 + 30 * gauss()) }).unc;
  const u5 = [1, 2, 3, 4, 5].map(() => unc(5)), u60 = [1, 2, 3, 4, 5].map(() => unc(60));
  assert.ok(C.mean(u60) < C.mean(u5) / 2, `5 parcelas ${C.mean(u5).toFixed(1)} % vs 60 parcelas ${C.mean(u60).toFixed(1)} %`);
});

test('monitoreo completo contra t₀', () => {
  const cp = { method: 'VM0047', confidence: 90, bufferPct: 20, pbPct: 0, permanentPlots: true, allowablePct: 10 };
  const strata = [{ name: 'SAF', areaHa: 20 }];
  const p0 = [40, 45, 50, 38, 42, 47], p1 = p0.map((x) => x + 30 + (x - 44) * 0.2);
  const snap0 = { date: '2024-01-01', plots: p0.map((v, i) => ({ id: 'P' + i, stratum: 'SAF', tHa: v })) };
  const snap = { date: '2026-01-01', plots: p1.map((v, i) => ({ id: 'P' + i, stratum: 'SAF', tHa: v })) };
  const r = C.evaluateMonitoring({ cp, strata, snap, snap0 });
  near(r.dC, 20 * (C.mean(p1) - C.mean(p0)), 1e-6);
  assert.ok(r.rho > 0.99, 'parcelas permanentes muy correlacionadas');
  assert.equal(r.unc, 0, 'con ρ alto la incertidumbre del cambio es baja');
  near(r.issuable, r.dC * 0.8, 1e-6); near(r.years, 2, 0.01);
});

test('CRC-32 conocido y ZIP legible', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  const z = zipStore([['a.txt', 'hola']]);
  assert.equal(new DataView(z.buffer).getUint32(0, true), 0x04034b50);
  assert.equal(new DataView(z.buffer).getUint32(z.length - 22, true), 0x06054b50);
});

test('Excel: hojas, tipos y caracteres especiales', () => {
  const x = buildXlsx([{ name: 'Árboles/CO₂', rows: [['Código', 'DAP', 'Fecha', 'Nota'], ['A&1', 25.4, '2026-12-07', '<ok> "sí"'], ['A2', 30, '2026-12-07T10:00:00.000Z', true]] }, { name: 'Árboles/CO₂', rows: [] }]);
  const s = new TextDecoder().decode(x);
  assert.ok(s.includes('name="Árboles CO₂"') && s.includes('name="Árboles CO₂ 2"'), 'nombres de hoja válidos y únicos');
  assert.ok(s.includes('A&amp;1') && s.includes('&lt;ok&gt; &quot;sí&quot;'), 'escape XML');
  assert.ok(s.includes('<v>25.4</v>'), 'número');
  assert.ok(s.includes('<v>46363</v>'), 'fecha como serial de Excel (2026-12-07 = 46363)');
  assert.ok(s.includes('(sin datos)'));
});
