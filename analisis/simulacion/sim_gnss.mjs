// Simulación de las mejoras de ubicación sin RTK. Ejecuta: node analisis/simulacion/sim_gnss.mjs
import { averageFixes, controlTransform, snapToGrid, gridFromCorners, bowditch, matchToDrone, trilaterate, rssiToDistance, toEN, fromEN, nmeaReader, nmeaChecksumOk, ggaFromPosition } from '../../web/js/gnss.js';
import { rng } from '../../web/js/alometria.js';
import { writeFileSync } from 'node:fs';
const R = rng(424242), U = (a, b) => a + (b - a) * R.u(), G = (m, s) => m + s * R.n();
const REF = { lat: 2.9273, lon: -75.2819 }; // Neiva (referencia de la proyección local)
const m = (a) => a.reduce((x, y) => x + y, 0) / a.length, rms = (a) => Math.sqrt(m(a.map((v) => v * v))), p95 = (a) => [...a].sort((x, y) => x - y)[Math.floor(0.95 * (a.length - 1))];
const sum = (a) => ({ media: +m(a).toFixed(2), rms: +rms(a).toFixed(2), p95: +p95(a).toFixed(2) });

// error GNSS del teléfono: sesgo de sesión + proceso de Gauss-Markov (τ) + ruido blanco; cielo abierto o bajo dosel
function gnssProcess({ sigmaGM, tau, sigmaW, bias }) {
  let x = [G(0, sigmaGM), G(0, sigmaGM)]; const b = [G(0, bias), G(0, bias)], phi = Math.exp(-1 / tau);
  return () => { x = x.map((v) => phi * v + Math.sqrt(1 - phi * phi) * G(0, sigmaGM)); return [b[0] + x[0] + G(0, sigmaW), b[1] + x[1] + G(0, sigmaW)]; };
}
const ENV = { cielo_abierto: { sigmaGM: 1.2, tau: 90, sigmaW: 0.5, bias: 0.8, acc: 3 }, bajo_dosel: { sigmaGM: 3.0, tau: 60, sigmaW: 1.5, bias: 1.5, acc: 8 } };
const fixesAt = (truth, proc, env, secs) => Array.from({ length: secs }, (_, i) => { const e = proc(); const outlier = R.u() < 0.03 ? [G(0, 15), G(0, 15)] : [0, 0]; const p = fromEN([truth[0] + e[0] + outlier[0], truth[1] + e[1] + outlier[1]], REF); return { ...p, acc: Math.max(1, env.acc * U(0.7, 1.4) + (outlier[0] ? 10 : 0)), t: i * 1000 }; });
const out = {};

// 1) promediado estático
for (const [name, env] of Object.entries(ENV)) {
  const r = { una_lectura: [], prom_30s: [], prom_120s: [], prom_300s: [], cobertura_r95_120s: 0 };
  for (let k = 0; k < 400; k++) {
    const truth = [U(-200, 200), U(-200, 200)], proc = gnssProcess(env);
    const fx = fixesAt(truth, proc, env, 300), err = (p) => Math.hypot(...toEN(p, REF).map((v, i) => v - truth[i]));
    r.una_lectura.push(err(fx[0]));
    for (const [key, n] of [['prom_30s', 30], ['prom_120s', 120], ['prom_300s', 300]]) { const a = averageFixes(fx.slice(0, n)); r[key].push(err(a)); if (n === 120 && err(a) <= a.r95) r.cobertura_r95_120s++; }
  }
  out['promediado_' + name] = { una_lectura: sum(r.una_lectura), prom_30s: sum(r.prom_30s), prom_120s: sum(r.prom_120s), prom_300s: sum(r.prom_300s), cobertura_r95_120s_pct: +(100 * r.cobertura_r95_120s / 400).toFixed(1) };
}

// 2) punto de control: se mide un mojón conocido (120 s) y luego los árboles (60 s) en la misma sesión; el sesgo común se resta
{
  const env = ENV.cielo_abierto, sin = [], con1 = [], con3 = [];
  for (let k = 0; k < 200; k++) {
    const proc = gnssProcess(env); const ctrls = [[0, 0], [150, 20], [60, 140]];
    const pairs = ctrls.map((c) => ({ measured: averageFixes(fixesAt(c, proc, env, 120)), known: fromEN(c, REF) }));
    const T1 = controlTransform(pairs.slice(0, 1)), T3 = controlTransform(pairs);
    for (let j = 0; j < 10; j++) { const t = [U(0, 150), U(0, 140)], a = averageFixes(fixesAt(t, proc, env, 60)), e = (p) => Math.hypot(...toEN(p, REF).map((v, i) => v - t[i])); sin.push(e(a)); con1.push(e(T1.apply(a))); con3.push(e(T3.apply(a))); }
  }
  out.puntos_de_control_60s = { sin_correccion: sum(sin), con_1_mojon: sum(con1), con_3_mojones_Helmert: sum(con3) };
}

// 3) cuadrícula de siembra 8 × 8 m (10 × 10 árboles), 30 s por árbol bajo el dosel, + 1 mojón
{
  const res = { gps_30s: [], cuadricula: [], cuadricula_mas_mojon: [], asignacion_correcta_pct: [] };
  for (let k = 0; k < 40; k++) {
    const env = ENV.bajo_dosel, proc = gnssProcess(env), th = U(0, Math.PI / 2), o = [U(-4, 4), U(-4, 4)], c = Math.cos(th), s = Math.sin(th);
    const truth = []; for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) { const u = i * 8, v = j * 8; truth.push([o[0] + c * u - s * v, o[1] + s * u + c * v]); }
    const meas = truth.map((t) => toEN(averageFixes(fixesAt(t, proc, env, 30)), REF));
    const g = snapToGrid(meas, 8, 8);
    // marco de plantación: A = árbol (1,1), B = árbol (1,10), promediados 120 s (borde del lote, cielo abierto parcial)
    const Am = averageFixes(fixesAt(truth[0], gnssProcess(ENV.cielo_abierto), ENV.cielo_abierto, 120)), Bm = averageFixes(fixesAt(truth[90], gnssProcess(ENV.cielo_abierto), ENV.cielo_abierto, 120));
    const gridA = gridFromCorners(Am, Bm, 10, 8, 8, 1), gridB = gridFromCorners(Am, Bm, 10, 8, 8, -1);
    const pick = Math.hypot(...toEN(gridA.at(2, 1), REF).map((v, q) => v - truth[1][q])) < Math.hypot(...toEN(gridB.at(2, 1), REF).map((v, q) => v - truth[1][q])) ? gridA : gridB; // el usuario elige el lado en la app
    let ok = 0;
    truth.forEach((t, idx) => {
      const i = Math.floor(idx / 10), j = idx % 10; // i = posición a lo largo de la hilera, j = hilera
      res.gps_30s.push(Math.hypot(meas[idx][0] - t[0], meas[idx][1] - t[1]));
      res.cuadricula.push(Math.hypot(g.snapped[idx][0] - t[0], g.snapped[idx][1] - t[1]));
      const P = toEN(pick.at(j + 1, i + 1), REF); res.cuadricula_mas_mojon.push(Math.hypot(P[0] - t[0], P[1] - t[1]));
      const rel = [g.snapped[idx][0] - g.snapped[0][0], g.snapped[idx][1] - g.snapped[0][1]], trel = [t[0] - truth[0][0], t[1] - truth[0][1]];
      if (Math.hypot(rel[0] - trel[0], rel[1] - trel[1]) < 1) ok++;
    });
    res.asignacion_correcta_pct.push(ok);
  }
  out.cuadricula_siembra_8x8 = { gps_30s_bajo_dosel: sum(res.gps_30s), ajuste_automatico_cuadricula: sum(res.cuadricula), marco_plantacion_hilera_y_numero: sum(res.cuadricula_mas_mojon), ajuste_automatico_relativa_correcta_pct: +m(res.asignacion_correcta_pct).toFixed(1) };
}

// 4) poligonal bajo el dosel con cierre de Bowditch (pasos ±5 %, brújula σ 4°) entre dos puntos promediados 120 s a cielo abierto
{
  const sinCierre = [], conCierre = [], gpsDosel = [];
  for (let k = 0; k < 300; k++) {
    const env = ENV.cielo_abierto, proc = gnssProcess(env);
    const A = [0, 0], legs = [], pts = [A]; let p = A;
    for (let i = 0; i < 4; i++) { const d = U(10, 25), b = U(0, 360); p = [p[0] + d * Math.sin(b * Math.PI / 180), p[1] + d * Math.cos(b * Math.PI / 180)]; pts.push(p); legs.push({ dist: d * G(1, 0.05), bearing: b + G(0, 4) }); }
    const Am = averageFixes(fixesAt(A, proc, env, 120)), Bm = averageFixes(fixesAt(pts.at(-1), proc, env, 120));
    const tr = bowditch(Am, Bm, legs);
    // error en los puntos intermedios (bajo el dosel)
    for (let i = 1; i < pts.length - 1; i++) {
      conCierre.push(Math.hypot(...toEN(tr.points[i], REF).map((v, j) => v - pts[i][j])));
      let e = toEN(Am, REF); for (let q = 0; q < i; q++) e = [e[0] + legs[q].dist * Math.sin(legs[q].bearing * Math.PI / 180), e[1] + legs[q].dist * Math.cos(legs[q].bearing * Math.PI / 180)];
      sinCierre.push(Math.hypot(e[0] - pts[i][0], e[1] - pts[i][1]));
      gpsDosel.push(Math.hypot(...toEN(averageFixes(fixesAt(pts[i], gnssProcess(ENV.bajo_dosel), ENV.bajo_dosel, 60)), REF).map((v, j) => v - pts[i][j])));
    }
  }
  out.bajo_dosel_poligonal = { gps_60s_bajo_dosel: sum(gpsDosel), pasos_brujula_sin_cierre: sum(sinCierre), pasos_brujula_con_cierre_Bowditch: sum(conCierre) };
}

// 5) amarre a árboles del dron (posiciones del dron: RTK ±5 cm o con desfase común de 1,5 m sin RTK)
{
  const r = { gps: [], dron_rtk: [], dron_sin_rtk: [], ok_rtk: [], ok_sin: [], ok_gps: [] };
  for (let k = 0; k < 40; k++) {
    const env = ENV.bajo_dosel, proc = gnssProcess(env), truth = []; for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) truth.push([i * 8 + G(0, 0.3), j * 8 + G(0, 0.3)]);
    const fieldGps = truth.map((t) => toEN(averageFixes(fixesAt(t, proc, env, 30)), REF));
    const offM = [G(0, 1.3), G(0, 1.3)], fieldMarco = truth.map((t) => [t[0] + offM[0] + G(0, 0.3), t[1] + offM[1] + G(0, 0.3)]);
    const field = process.env.X === 'gps' ? fieldGps : fieldMarco;
    const d1 = truth.map((t) => [t[0] + G(0, 0.05), t[1] + G(0, 0.05)]), off = [G(0, 1.5), G(0, 1.5)], d2 = truth.map((t) => [t[0] + off[0] + G(0, 0.3), t[1] + off[1] + G(0, 0.3)]);
    for (const [key, ok, D] of [['dron_rtk', 'ok_rtk', d1], ['dron_sin_rtk', 'ok_sin', d2]]) {
      const mt = matchToDrone(field, D, 4); let good = 0;
      mt.matches.forEach((j, i) => { if (j === i) good++; if (j >= 0) r[key].push(Math.hypot(D[j][0] - truth[i][0], D[j][1] - truth[i][1])); });
      r[ok].push(100 * good / truth.length);
    }
    truth.forEach((t, i) => r.gps.push(Math.hypot(field[i][0] - t[0], field[i][1] - t[1])));
    // también con GPS solo (30 s bajo dosel) para comparar
    { const mt = matchToDrone(fieldGps, d1, 4); let good = 0; mt.matches.forEach((j, i) => { if (j === i) good++; }); r.ok_gps.push(100 * good / truth.length); }
  }
  out.amarre_dron = { campo_por_marco_de_plantacion: sum(r.gps), asociacion_correcta_si_solo_GPS_30s_pct: +m(r.ok_gps).toFixed(1), dron_con_RTK: sum(r.dron_rtk), dron_sin_RTK: sum(r.dron_sin_rtk), asociacion_correcta_RTK_pct: +m(r.ok_rtk).toFixed(1), asociacion_correcta_sin_RTK_pct: +m(r.ok_sin).toFixed(1) };
}

// 6) balizas Bluetooth: lote 1 ha con 4 balizas en las esquinas vs vivero 30 × 30 m con 6 balizas; RSSI con sombreado σ 4 dB, 10 lecturas
{
  const run = (bs, box) => { const e = []; for (let k = 0; k < 500; k++) { const t = [U(0, box), U(0, box)]; const meas = bs.map((b) => { const d = Math.hypot(t[0] - b[0], t[1] - b[1]) + 0.5; const rs = Array.from({ length: 10 }, () => -59 - 10 * 2.2 * Math.log10(d) + G(0, 4)); const rssi = rs.sort((x, y) => x - y)[5]; const dd = rssiToDistance(rssi); return { e: b[0], n: b[1], d: dd, s: 0.35 * dd + 0.5 }; }); const p = trilaterate(meas); e.push(Math.hypot(p[0] - t[0], p[1] - t[1])); } return sum(e); };
  out.balizas_ble = { lote_1ha_4_balizas: run([[0, 0], [100, 0], [100, 100], [0, 100]], 100), vivero_30m_6_balizas: run([[0, 0], [30, 0], [30, 30], [0, 30], [15, 0], [15, 30]], 30) };
}

// 7) NMEA: lectura de un receptor RTK (frases reales de prueba con suma de verificación)
{
  const rd = nmeaReader(), lines = ['$GNGST,123519.00,0.9,0.012,0.008,45.0,0.011,0.009,0.020*', '$GNGGA,123519.00,0255.638,N,07516.914,W,4,24,0.6,442.1,M,0.0,M,1.0,0001*'].map((l) => { const b = l.slice(1, -1); let c = 0; for (const ch of b) c ^= ch.charCodeAt(0); return l + c.toString(16).toUpperCase().padStart(2, '0'); });
  let last; for (const l of lines) last = rd.push(l) || last;
  const gga = ggaFromPosition(2.9273, -75.2819, 442);
  out.nmea = { checksum_ok: lines.every(nmeaChecksumOk), lat: +last.lat.toFixed(6), lon: +last.lon.toFixed(6), calidad: last.qualityText, precision_m: +last.acc.toFixed(3), gga_para_ntrip_valido: nmeaChecksumOk(gga) };
}
console.log(JSON.stringify(out, null, 1));
writeFileSync(new URL('./resultados_gnss.json', import.meta.url), JSON.stringify({ fecha: new Date().toISOString(), out }, null, 1));
