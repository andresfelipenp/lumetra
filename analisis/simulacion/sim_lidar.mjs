// Simulación Monte Carlo de la medición de árboles de mango con el LiDAR del iPhone.
// Ejecuta: node analisis/simulacion/sim_lidar.mjs  → imprime métricas y escribe resultados_lidar.json
// Usa los MISMOS algoritmos de la app (web/js/lidar.js, web/js/alometria.js).
import { dbhMultiBand, heightTangent, heightCrownCorrected, stemVolume } from '../../web/js/lidar.js';
import { EQUATIONS, co2FromAgb, treeCarbon } from '../../web/js/alometria.js';
import { writeFileSync } from 'node:fs';

const N = +(process.argv[2] || 300);
import { makeTree, tapeD, scan, oldDbh, crownTopSight, U, G, R } from './sim_modelo.mjs';

// ---------- estadística ----------
function stats(est, ref) {
  const ok = est.map((e, i) => [e, ref[i]]).filter(([e]) => Number.isFinite(e));
  const n = ok.length, err = ok.map(([e, r]) => e - r), rel = ok.map(([e, r]) => (e - r) / r);
  const bias = err.reduce((a, b) => a + b, 0) / n, rmse = Math.sqrt(err.reduce((a, b) => a + b * b, 0) / n);
  const mr = ok.reduce((a, [, r]) => a + r, 0) / n, sst = ok.reduce((a, [, r]) => a + (r - mr) ** 2, 0);
  const r2 = 1 - err.reduce((a, b) => a + b * b, 0) / sst;
  const rrmse = 100 * rmse / mr, biasPct = 100 * rel.reduce((a, b) => a + b, 0) / n;
  const p95 = [...err.map(Math.abs)].sort((a, b) => a - b)[Math.floor(0.95 * (n - 1))];
  return { n, fail: est.length - n, bias: +bias.toFixed(3), biasPct: +biasPct.toFixed(2), rmse: +rmse.toFixed(3), rrmsePct: +rrmse.toFixed(2), r2: +r2.toFixed(4), p95abs: +p95.toFixed(3) };
}

// ---------- escenarios ----------
const SCEN = {
  base: { s0: 0.004, s1: 0.006, mixed: 0.5, drift: 0.01, ptsPerFrame: 60 },
  ruidoAlto: { s0: 0.008, s1: 0.010, mixed: 0.8, drift: 0.02, ptsPerFrame: 60 },
};
const results = {};
for (const [name, cfg] of Object.entries(SCEN)) {
  const T = [], o = { tapeEq: [], dOld: [], dNew: [], Htrue: [], Htan: [], Htan2: [], Htri: [], Vtrue: [], Vnew: [], Vold: [], Ctrue: [], Cnew: [], Cold: [], cover: [], flag: [], inCI: 0, forked: [], dNewSigma: [] };
  for (let i = 0; i < N; i++) {
    const tree = makeTree(); tree.weeds = R.u() < 0.3;
    const dist = U(0.8, 2.0), cov = U(0.35, 1.0);
    const pts = scan(tree, { ...cfg, dist, cov, ptsPerFrame: cfg.ptsPerFrame * 2.5 });
    const st0 = tree.stems[0], seed = [st0.ox + Math.tan(st0.lean) * 1.3 * Math.cos(st0.leanAz) + st0.d / 200, 1.3, st0.oz]; // punto del tronco apuntado
    const tape = Math.sqrt(tree.stems.reduce((a, s) => a + tapeD(s) ** 2, 0));
    const near = pts.filter((p) => (p[0] - seed[0]) ** 2 + (p[2] - seed[2]) ** 2 < 1.0);
    const nb = dbhMultiBand(near);
    const dOld = oldDbh(pts, seed);
    // altura: cámara a 1,5 m; distancia ~ entre rc+1 y rc+H
    const az = U(0, 2 * Math.PI), dObs = tree.rc + U(1, tree.H);
    const cam1 = [dObs * Math.cos(az), 1.5, dObs * Math.sin(az)];
    const s1 = crownTopSight(tree, cam1, 0.4);
    const Htan = heightTangent(1.5 + G(0, 0.01), G(0, 0.015), Math.hypot(cam1[0], cam1[2]), s1.el);
    // protocolo recomendado: dos visuales a ≥ 1,5·H, separadas ~90°
    const dFar = Math.max(1.5 * tree.H, tree.rc + 3);
    const camA = [dFar * Math.cos(az), 1.5, dFar * Math.sin(az)], camB = [dFar * Math.cos(az + Math.PI / 2), 1.5, dFar * Math.sin(az + Math.PI / 2)];
    const sA = crownTopSight(tree, camA, 0.4), sB = crownTopSight(tree, camB, 0.4);
    const Htan2 = (heightTangent(1.5, G(0, 0.015), dFar, sA.el) + heightTangent(1.5, G(0, 0.015), dFar, sB.el)) / 2;
    // corrección por copa ancha con radio de copa (±20 %) y altura de la base de copa (±0,3 m) medidos con error
    const aM = tree.rc * U(0.8, 1.2), hbM = Math.max(0.3, tree.base + G(0, 0.3));
    const HcA = heightCrownCorrected(heightTangent(1.5, G(0, 0.015), dFar, sA.el), Math.tan(sA.el), aM, hbM);
    const HcB = heightCrownCorrected(heightTangent(1.5, G(0, 0.015), dFar, sB.el), Math.tan(sB.el), aM, hbM);
    const Hbest = (HcA + HcB) / 2;
    o.tapeEq.push(tape); o.dOld.push(dOld); o.dNew.push(nb ? nb.dbhCm : NaN); o.flag.push(nb ? !nb.ok : true); o.dNewSigma.push(nb ? nb.sigmaCm : NaN);
    o.Htrue.push(tree.H); o.Htan.push(Htan); o.Htan2.push(Htan2); o.Htri.push(Hbest);
    o.Vtrue.push(stemVolume(tape, tree.H)); o.Vnew.push(nb ? stemVolume(nb.dbhCm, Hbest) : NaN); o.Vold.push(stemVolume(dOld, Htan));
    const E = EQUATIONS.chave2014, cT = co2FromAgb(E.agb({ D: tape, H: tree.H, rho: 0.55 }), 0.334, 0.47);
    o.Ctrue.push(cT); o.Cold.push(co2FromAgb(E.agb({ D: dOld, H: Htan, rho: 0.55 }), 0.334, 0.47));
    if (nb) {
      const tc = treeCarbon({ eq: 'chave2014', D: nb.dbhCm, sD: nb.sigmaCm, H: Hbest, sH: 0.05 * Hbest + 0.15, rho: 0.55, sRho: 0.05, R: 0.334, sR: 0.04, CF: 0.47, sCF: 0.0128, sigmaLn: 0, n: 600, seed: i + 1 });
      o.Cnew.push(tc.co2Kg); if (cT >= tc.lo95 && cT <= tc.hi95) o.inCI++;
    } else o.Cnew.push(NaN);
    o.forked.push(tree.stems.length > 1); o.cover.push(cov);
  }
  const sub = (arr, mask) => arr.filter((_, i) => mask[i]);
  const single = o.forked.map((f) => !f), fk = o.forked;
  results[name] = {
    DAP_cm: { anterior: stats(o.dOld, o.tapeEq), nuevo: stats(o.dNew, o.tapeEq),
      anterior_un_fuste: stats(sub(o.dOld, single), sub(o.tapeEq, single)), nuevo_un_fuste: stats(sub(o.dNew, single), sub(o.tapeEq, single)),
      anterior_bifurcado: stats(sub(o.dOld, fk), sub(o.tapeEq, fk)), nuevo_bifurcado: stats(sub(o.dNew, fk), sub(o.tapeEq, fk)),
      nuevo_sin_aviso: stats(sub(o.dNew, o.flag.map((f) => !f)), sub(o.tapeEq, o.flag.map((f) => !f))),
      bifurcados_con_aviso_pct: +(100 * sub(o.flag, fk).filter(Boolean).length / Math.max(1, fk.filter(Boolean).length)).toFixed(1),
      un_fuste_con_aviso_pct: +(100 * sub(o.flag, single).filter(Boolean).length / Math.max(1, single.filter(Boolean).length)).toFixed(1),
      nuevo_cobertura_menor_50: stats(sub(o.dNew, o.cover.map((c) => c < 0.5)), sub(o.tapeEq, o.cover.map((c) => c < 0.5))) },
    Altura_m: { tangente_una_visual_cerca: stats(o.Htan, o.Htrue), tangente_dos_visuales_lejos: stats(o.Htan2, o.Htrue), nuevo_dos_visuales_correccion_copa: stats(o.Htri, o.Htrue) },
    Volumen_fuste_m3: { anterior: stats(o.Vold, o.Vtrue), nuevo: stats(o.Vnew, o.Vtrue) },
    CO2_kg_medicion: { anterior: stats(o.Cold, o.Ctrue), nuevo: stats(o.Cnew, o.Ctrue), cobertura_IC95_pct: +(100 * o.inCI / o.Cnew.filter(Number.isFinite).length).toFixed(1) },
  };
}
console.log(JSON.stringify(results, null, 1));
writeFileSync(new URL('./resultados_lidar.json', import.meta.url), JSON.stringify({ fecha: new Date().toISOString(), N, results }, null, 1));
