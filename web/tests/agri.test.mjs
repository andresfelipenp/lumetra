// Pruebas de ingeniería agrícola: casos de referencia publicados + simulaciones aleatorias (propiedades físicas).
// Correr: node --test web/tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as A from '../js/agri.js';

const near = (got, want, tol, msg = '') => assert.ok(Math.abs(got - want) <= tol, `${msg} esperado ${want} ± ${tol}, obtenido ${got}`);
const F = A.FAO56;
// generador pseudoaleatorio reproducible (mulberry32) para que las simulaciones den siempre lo mismo
function rng(seed = 42) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// ---------------- FAO-56: ejemplos resueltos del documento ----------------
test('FAO-56 ejemplo 2: presión y γ a 1800 m', () => {
  near(F.pressure(1800), 81.8, 0.05, 'P'); near(F.gamma(81.8), 0.054, 0.0005, 'γ');
});
test('FAO-56 ejemplo 3: es con Tmáx 24,5 y Tmín 15 °C', () => {
  near(F.es(24.5), 3.075, 0.002); near(F.es(15), 1.705, 0.002); near((F.es(24.5) + F.es(15)) / 2, 2.39, 0.005);
});
test('FAO-56 ejemplo 8 y 9: Ra y N el 3 de septiembre a 20° S', () => {
  const r = F.ra(-20, 246); near(r.Ra, 32.2, 0.05, 'Ra'); near(r.N, 11.7, 0.05, 'N');
});
test('FAO-56 ejemplo 18: ET₀ diaria, Bruselas 6 de julio', () => {
  const r = F.eto({ tmax: 21.5, tmin: 12.3, rhmax: 84, rhmin: 63, uz: 10 / 3.6, zm: 10, n: 9.25, lat: 50.8, z: 100, J: 187 });
  near(r.u2, 2.078, 0.002, 'u2'); near(r.delta, 0.122, 0.001, 'Δ'); near(r.gamma, 0.0666, 0.0001, 'γ');
  near(r.es, 1.997, 0.002, 'es'); near(r.ea, 1.409, 0.002, 'ea'); near(r.Ra, 41.09, 0.02, 'Ra'); near(r.N, 16.1, 0.05, 'N');
  near(r.Rs, 22.07, 0.02, 'Rs'); near(r.Rso, 30.90, 0.02, 'Rso'); near(r.Rns, 16.99, 0.02, 'Rns'); near(r.Rnl, 3.71, 0.02, 'Rnl'); near(r.Rn, 13.28, 0.02, 'Rn');
  near(r.ETo, 3.9, 0.05, 'ET₀');
});
test('FAO-56 ejemplo 17: ET₀ mensual, Bangkok abril', () => {
  const r = F.eto({ tmax: 34.8, tmin: 25.6, ea: 2.85, u2: 2, n: 8.5, lat: 13.73, z: 2, J: 105, G: F.gMonthly(30.2, 29.2) });
  near(r.Ra, 38.06, 0.05, 'Ra'); near(r.Rn, 14.33, 0.05, 'Rn'); near(r.Rnl, 3.11, 0.02, 'Rnl'); near(r.ETo, 5.72, 0.05, 'ET₀');
});
test('Hargreaves queda dentro de ±25 % de Penman-Monteith (ejemplo 18)', () => {
  const pm = 3.88, hg = F.hargreaves(21.5, 12.3, 50.8, 187); assert.ok(Math.abs(hg - pm) / pm < 0.25, `HG ${hg}`);
});
test('Simulación: ET₀ finita, ≥ 0 y creciente con la radiación en 5000 climas de Colombia', () => {
  // Colombia: latitud −4° a 13°, 0–3500 m, temperatura por gradiente altitudinal (≈ −0,6 °C/100 m) y humedad tropical.
  // Nota: fuera de este rango (aire muy seco y Ra muy baja) la ec. 39 de Rnl hace que más Rs pueda bajar Rn: es propio de FAO-56.
  const r = rng(1);
  for (let i = 0; i < 5000; i++) {
    const z = 3500 * r(), tmean = 28 - 0.006 * z + 3 * (r() - 0.5), amp = 6 + 8 * r(), lat = -4 + 17 * r(), J = 1 + Math.floor(365 * r());
    const base = { tmax: tmean + amp / 2, tmin: tmean - amp / 2, rhmax: 80 + 20 * r(), rhmin: 35 + 35 * r(), u2: 0.5 + 4 * r(), lat, z, J };
    const { Ra } = F.ra(lat, J);
    const a = F.eto({ ...base, rs: 0.3 * Ra }), b = F.eto({ ...base, rs: 0.7 * Ra });
    assert.ok(Number.isFinite(a.ETo) && a.ETo >= 0 && a.ETo < 12, `ET₀ inválida ${a.ETo}`);
    assert.ok(b.ETo >= a.ETo - 1e-9, `más radiación bajó la ET₀ (${a.ETo} → ${b.ETo})`);
  }
});

// ---------------- Kc, suelo y balance hídrico ----------------
test('Curva de Kc de maíz (FAO-56 tabla 11/12)', () => {
  near(A.kcCurve('Maíz', 10), 0.30, 1e-9); near(A.kcCurve('Maíz', 45), 0.75, 1e-9); near(A.kcCurve('Maíz', 80), 1.2, 1e-9); near(A.kcCurve('Maíz', 125), 0.9, 1e-9);
  near(A.kcCurve('Café', 400), 0.95, 1e-9);
});
test('TAW y RAW (FAO-56 ec. 82–83) y ajuste de p', () => {
  const s = A.soilWater(0.32, 0.12, 0.5, 0.5, 5); near(s.TAW, 100, 1e-9); near(s.RAW, 50, 1e-9);
  near(A.soilWater(0.32, 0.12, 0.5, 0.5, 7).p, 0.42, 1e-9);
});
test('Escorrentía SCS: CN 80, P 50 mm → 13,8 mm', () => { near(A.scsRunoff(50, 80), 13.80, 0.01); assert.equal(A.scsRunoff(10, 80), 0); });
test('Lluvia efectiva USDA-SCS (CROPWAT)', () => { near(A.effRainMonthly(100), 84, 1e-9); near(A.effRainMonthly(300), 155, 1e-9); });
test('Balance hídrico a mano: estrés empieza al pasar RAW', () => {
  const days = Array.from({ length: 12 }, (_, i) => ({ date: `d${i}`, rain: 0, et0: 5 }));
  const { rows } = A.waterBalance(days, { thFC: 0.32, thWP: 0.12, zr: 0.5, p: 0.5, kc: 1 });
  near(rows[9].dr, 50, 1e-9); near(rows[10].dr, 55, 1e-9); near(rows[11].ks, 0.9, 1e-9); near(rows[11].dr, 59.5, 1e-9);
});
test('Balance hídrico: lluvia que excede el déficit percola', () => {
  const { rows } = A.waterBalance([{ rain: 40, et0: 0 }], { thFC: 0.32, thWP: 0.12, zr: 0.5, p: 0.5, kc: 1, dr0: 30 });
  near(rows[0].dp, 10, 1e-9); near(rows[0].dr, 0, 1e-9);
});
test('Balance hídrico: riego automático repone al llegar a RAW', () => {
  const days = Array.from({ length: 30 }, () => ({ rain: 0, et0: 5 }));
  const { rows, totals } = A.waterBalance(days, { thFC: 0.32, thWP: 0.12, zr: 0.5, p: 0.5, kc: 1, auto: { ea: 0.9, mad: 1 } });
  near(rows[9].irr, 50, 1e-9); near(rows[9].gross, 50 / 0.9, 1e-9); assert.equal(totals.stressDays, 0);
});
test('Simulación: conservación de masa y límites del balance en 2000 temporadas aleatorias', () => {
  const r = rng(7);
  for (let k = 0; k < 2000; k++) {
    const fc = 0.15 + 0.25 * r(), wp = fc * (0.3 + 0.4 * r()), zr = 0.2 + 1.3 * r(), n = 30 + Math.floor(150 * r());
    const days = Array.from({ length: n }, () => ({ rain: r() < 0.3 ? 60 * r() : 0, et0: 1 + 6 * r() }));
    const o = { thFC: fc, thWP: wp, zr, p: 0.2 + 0.5 * r(), crop: 'Maíz', cn: r() < 0.5 ? 60 + 35 * r() : 0, dr0: 0, auto: r() < 0.5 ? { ea: 0.9 } : null };
    const { rows, totals } = A.waterBalance(days, o);
    rows.forEach((x) => { assert.ok(x.dr >= -1e-9 && x.dr <= x.TAW + 1e-9, 'Dr fuera de [0, TAW]'); assert.ok(x.ks >= 0 && x.ks <= 1, 'Ks fuera de [0,1]'); });
    // Dr_fin = Dr_0 + ΣETc − Σ(P − RO) − ΣI + ΣDP (cuando nunca se recorta en TAW)
    if (rows.every((x) => x.dr < x.TAW - 1e-9)) near(totals.drEnd, totals.etc - (totals.rain - totals.ro) - totals.irr + totals.dp, 1e-6, 'masa');
  }
});

// ---------------- Hidráulica de riego ----------------
test('Factor F de Christiansen (tabla de Christiansen, 1942; m = 1,852)', () => {
  [[1, 1], [2, 0.639], [5, 0.457], [10, 0.402], [20, 0.376], [50, 0.361], [100, 0.356]].forEach(([n, f]) => near(A.christiansenF(n), f, 0.002, `N=${n}`));
});
test('Colebrook contra el diagrama de Moody', () => { near(A.colebrook(1e5, 0), 0.0180, 0.0002); near(A.colebrook(1e6, 0.001), 0.0199, 0.0002); near(A.colebrook(1000, 0), 0.064, 1e-9); });
test('Hazen-Williams (C 150) y Darcy-Weisbach coinciden ±10 % en PVC', () => {
  for (const [Q, D] of [[0.002, 0.0389], [0.005, 0.0556], [0.02, 0.1055], [0.05, 0.1554]]) {
    const hw = A.hazenWilliams(Q, D, 100, 150), dw = A.darcy(Q, D, 100, 1.5e-6).hf; assert.ok(Math.abs(hw - dw) / dw < 0.1, `Q=${Q} D=${D}: HW ${hw} DW ${dw}`);
  }
});
test('Lateral: el perfil salida por salida coincide con F de Christiansen', () => {
  const r = A.lateralDesign({ n: 100, s: 0.5, q: 2, D: 0.0136, C: 140, H0: 10 });
  near(r.hf, r.hfF, 0.005 * r.hf); assert.ok(r.ok); near(r.Qlh, 200, 1e-9);
  const m = A.maxLateralLength({ s: 0.5, q: 2, D: 0.0136, C: 140, H0: 10 }); assert.ok(m.L > 50 && m.L < 400, `Lmáx ${m.L}`);
  // a favor de la pendiente cabe más lateral
  assert.ok(A.maxLateralLength({ s: 0.5, q: 2, D: 0.0136, C: 140, H0: 10, slope: 0.01 }).n >= m.n);
});
test('Simulación: más diámetro → menos variación de presión (1000 laterales)', () => {
  const r = rng(3);
  for (let i = 0; i < 1000; i++) {
    const o = { n: 10 + Math.floor(200 * r()), s: 0.3 + 1.2 * r(), q: 1 + 7 * r(), C: 140, H0: 8 + 12 * r(), slope: (r() - 0.5) * 0.02 };
    const a = A.lateralDesign({ ...o, D: 0.0136 }), b = A.lateralDesign({ ...o, D: 0.0176 });
    assert.ok(b.hf <= a.hf + 1e-12);
  }
});
test('Uniformidad: EU de Keller, CU de Christiansen y DU', () => {
  near(A.emissionUniformity(0.05, 1, 0.95, 1), 88.97, 0.01); near(A.christiansenCU([8, 12]), 80, 1e-9); near(A.christiansenCU([5, 5, 5]), 100, 1e-9);
  near(A.distributionUniformity([1, 2, 3, 4, 5, 6, 7, 8]), 33.33, 0.01); near(A.flowVariation(8, 10, 0.5), 0.1056, 0.0001);
});
test('Aspersión, bomba y velocidad', () => {
  near(A.sprinklerRate(1440, 12, 12), 10, 1e-9); near(A.pumpPower(0.01, 30, 0.65), 4.518, 0.001); near(A.velocity(0.01, 0.1), 1.273, 0.001);
  const d = A.pickDiameter(0.005, 200, 150, 5, 1.5); assert.ok(d && d[0] === 'PVC 3"', `elegido ${d?.[0]}`);
});
test('Programación de riego por goteo', () => {
  const s = A.irrigationSchedule({ etc: 5, raw: 40, ea: 0.9, rate: 4, localized: true, pw: 0.5 });
  assert.equal(s.interval, 4); near(s.dn, 20, 1e-9); near(s.dg, 22.22, 0.01); near(s.hours, 5.556, 0.001);
});

// ---------------- Fertilización ----------------
test('Interpretación ICA del análisis de suelo', () => {
  assert.equal(A.interpret('pH', 4.8), 'Muy fuertemente ácido'); assert.equal(A.interpret('p', 10), 'Bajo'); assert.equal(A.interpret('k', 0.3), 'Medio'); assert.equal(A.interpret('mo_frio', 12), 'Alto');
  const x = A.exchange({ ca: 1, mg: 0.5, k: 0.2, al: 2 }); near(x.cice, 3.7, 1e-9); near(x.alSat, 54.05, 0.01);
});
test('Cal por Cochrane (1980): factor 1,8 con 0,20 m y ρb 1,2', () => {
  const r = A.limeRequirement({ al: 2, ca: 1, mg: 0.5, ras: 30, prnt: 0.8 }); near(r.factor, 1.8, 1e-9); near(r.caco3, 1.71, 1e-9); near(r.material, 2.1375, 1e-9);
  assert.equal(A.limeRequirement({ al: 0.1, ca: 5, mg: 2, ras: 30 }).caco3, 0);
});
test('Balance de nutrientes a mano: maíz 6 t/ha', () => {
  const r = A.fertPlan({ crop: 'Maíz', yieldT: 6, om: 3, p: 10, k: 0.2 });
  near(r.supply.N, 72, 1e-9); near(r.supply.P2O5, 27.48, 1e-9); near(r.supply.K2O, 67.846, 0.001);
  near(r.dose.N, 132, 1e-9); near(r.dose.P2O5, 132.6, 1e-9); near(r.dose.K2O, 86.92, 0.01);
});
test('Mezcla DAP + urea + KCl', () => {
  const m = A.fertMix({ N: 120, P2O5: 46, K2O: 60 }); near(m.dap, 100, 1e-9); near(m.urea, 221.74, 0.01); near(m.kcl, 100, 1e-9);
  assert.ok(A.fertMix({ N: 0, P2O5: 46, K2O: 0 }).extraN > 0);
});

// ---------------- USLE y curvas ----------------
test('USLE: parcela unitaria λ 22,13 m y 9 % → LS = 1', () => { near(A.lsFactor(22.13, 9), 1, 0.002); });
test('USLE: ejemplo del nomograma de K (AH-537) → 0,31', () => {
  const k = A.kFactor({ siltVfs: 65, clay: 30, om: 2.8, structure: 2, perm: 4 }); near(k.Kus, 0.31, 0.002); near(k.Ksi, 0.0409, 0.0002);
});
test('Erosividad R (Renard y Freimund, 1994)', () => { near(A.rFromAnnual(1000), 3473.8, 0.01); near(A.rFromFournier(A.fournier(Array(12).fill(100))), 4257.67, 0.01); });
test('A = R·K·LS·C·P y espaciamiento de terrazas', () => {
  const u = A.usle({ R: 3473.8, K: 0.0409, LS: 1, C: 0.2, P: 0.5 }); near(u.A, 14.207, 0.001); assert.equal(u.cls, 'Moderada');
  const t = A.terraceSpacing(10, 0.6, 2); near(t.VI, 2.4384, 1e-9); near(t.HI, 24.384, 1e-9); near(A.pFactor(10), 0.6, 1e-9); near(A.pFactor(10, 'franjas'), 0.3, 1e-9);
});
test('Curvas de nivel (marching squares) sobre un plano', () => {
  const z = Array.from({ length: 5 }, () => [0, 1, 2, 3, 4]);
  const [c] = A.contours(z, [1.5]); assert.equal(c.segs.length, 4); c.segs.flat().forEach(([x]) => near(x, 1.5, 1e-9));
  near(A.gridSlope(Array.from({ length: 5 }, () => [0, 1, 2, 3, 4].map((i) => i * 3)), 30), 10, 1e-9);
});
test('Simulación: LS crece con la pendiente y la longitud', () => {
  let prev = 0; for (let s = 0.5; s < 60; s += 0.5) { const v = A.lsFactor(50, s); assert.ok(v > prev); prev = v; }
  assert.ok(A.lsFactor(100, 10) > A.lsFactor(50, 10));
});

// ---------------- Costos ----------------
test('Costos por lote', () => {
  const c = A.costSummary({ items: [{ cat: 'Insumos', cop: 3e6 }, { cat: 'Mano de obra', cop: 2e6 }], kg: 4000, price: 2000, areaHa: 2 });
  assert.equal(c.total, 5e6); assert.equal(c.income, 8e6); assert.equal(c.margin, 3e6); assert.equal(c.perHa, 2.5e6); assert.equal(c.perKg, 1250);
  assert.equal(c.breakEvenKg, 2500); near(c.bc, 1.6, 1e-9); near(c.roi, 60, 1e-9);
});
