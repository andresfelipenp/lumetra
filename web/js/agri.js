// Ingeniería agrícola (SI): evapotranspiración FAO-56, balance hídrico, diseño de riego por goteo y aspersión,
// fertilización por análisis de suelo, erosión USLE y curvas de nivel, costos por lote.
// Módulo puro (sin DOM): lo usan la web, la app nativa híbrida y las pruebas automáticas (web/tests/agri.test.mjs).
// Cada función cita su fuente. Unidades SI salvo donde se indica.

const rad = (d) => (d * Math.PI) / 180;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// ======================================================================
// 1. ET₀ FAO-56 Penman-Monteith (Allen, Pereira, Raes y Smith, 1998. FAO Riego y Drenaje 56)
// ======================================================================
export const FAO56 = {
  /** Presión atmosférica P [kPa] a la altitud z [m] (ec. 7). */
  pressure: (z) => 101.3 * Math.pow((293 - 0.0065 * z) / 293, 5.26),
  /** Constante psicrométrica γ [kPa/°C] (ec. 8). */
  gamma: (P) => 0.665e-3 * P,
  /** Presión de vapor a saturación e°(T) [kPa] (ec. 11). */
  es: (T) => 0.6108 * Math.exp((17.27 * T) / (T + 237.3)),
  /** Pendiente de la curva de presión de vapor Δ [kPa/°C] (ec. 13). */
  delta: (T) => (4098 * FAO56.es(T)) / Math.pow(T + 237.3, 2),
  /** Día juliano J (1–365/366). */
  doy(date) { const d = new Date(date); return Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 0)) / 864e5); },
  /** Radiación extraterrestre Ra [MJ m⁻² d⁻¹] y duración máxima de insolación N [h] (ec. 21–25, 34). */
  ra(latDeg, J) {
    const phi = rad(latDeg), dr = 1 + 0.033 * Math.cos((2 * Math.PI * J) / 365), dec = 0.409 * Math.sin((2 * Math.PI * J) / 365 - 1.39);
    const ws = Math.acos(clamp(-Math.tan(phi) * Math.tan(dec), -1, 1));
    const Ra = ((24 * 60) / Math.PI) * 0.082 * dr * (ws * Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.sin(ws));
    return { Ra, N: (24 / Math.PI) * ws, ws, dr, dec };
  },
  /** Viento a 2 m desde la altura de medición zm [m] (ec. 47). */
  u2: (uz, zm = 10) => (zm === 2 ? uz : (uz * 4.87) / Math.log(67.8 * zm - 5.42)),
  /**
   * Presión real de vapor ea [kPa] según los datos disponibles (ec. 14, 17, 19 y 48).
   * Prioridad: punto de rocío → HRmáx y HRmín → HR media → Tmín (sin datos de humedad).
   */
  ea({ tmax, tmin, tdew, rhmax, rhmin, rhmean }) {
    if (Number.isFinite(tdew)) return FAO56.es(tdew);
    if (Number.isFinite(rhmax) && Number.isFinite(rhmin)) return (FAO56.es(tmin) * rhmax / 100 + FAO56.es(tmax) * rhmin / 100) / 2;
    if (Number.isFinite(rhmean)) return (rhmean / 100) * (FAO56.es(tmax) + FAO56.es(tmin)) / 2;
    return FAO56.es(tmin);
  },
  /**
   * ET₀ diaria (o mensual con G) por Penman-Monteith (ec. 6). Entradas:
   * tmax, tmin [°C]; humedad (tdew | rhmax+rhmin | rhmean); viento uz [m/s] a zm [m]; radiación: rs [MJ m⁻² d⁻¹] o n [h] de sol;
   * lat [°], z [m], J (día) o date; G [MJ m⁻² d⁻¹] (0 diario); as, bs (Ångström 0,25/0,50); krs (Hargreaves 0,16 interior / 0,19 costa).
   * Devuelve ET₀ [mm/d] y todos los términos intermedios para mostrarlos paso a paso.
   */
  eto(o) {
    const z = o.z ?? 0, J = o.J ?? FAO56.doy(o.date), P = FAO56.pressure(z), g = FAO56.gamma(P);
    const T = (o.tmax + o.tmin) / 2, D = FAO56.delta(T), es = (FAO56.es(o.tmax) + FAO56.es(o.tmin)) / 2, ea = Number.isFinite(o.ea) ? o.ea : FAO56.ea(o);
    const { Ra, N } = FAO56.ra(o.lat, J);
    const as = o.as ?? 0.25, bs = o.bs ?? 0.5;
    let Rs, rsFrom;
    if (Number.isFinite(o.rs)) { Rs = o.rs; rsFrom = 'medida'; }
    else if (Number.isFinite(o.n)) { Rs = (as + bs * Math.min(o.n, N) / N) * Ra; rsFrom = 'Ångström (n/N)'; }
    else { Rs = (o.krs ?? 0.16) * Math.sqrt(Math.max(0, o.tmax - o.tmin)) * Ra; rsFrom = 'Hargreaves (ΔT)'; }
    const Rso = (0.75 + 2e-5 * z) * Ra, Rns = (1 - 0.23) * Rs, sigma = 4.903e-9;
    const Rnl = sigma * ((Math.pow(o.tmax + 273.16, 4) + Math.pow(o.tmin + 273.16, 4)) / 2) * (0.34 - 0.14 * Math.sqrt(ea)) * (1.35 * Math.min(1, Rs / Rso) - 0.35);
    const Rn = Rns - Rnl, G = o.G ?? 0, u2 = Number.isFinite(o.u2) ? o.u2 : FAO56.u2(o.uz ?? 2, o.zm ?? 10);
    const ETo = (0.408 * D * (Rn - G) + g * (900 / (T + 273)) * u2 * (es - ea)) / (D + g * (1 + 0.34 * u2));
    return { ETo: Math.max(0, ETo), P, gamma: g, T, delta: D, es, ea, vpd: es - ea, Ra, N, Rs, rsFrom, Rso, Rns, Rnl, Rn, G, u2, J };
  },
  /** Hargreaves-Samani (ec. 52), para cuando solo hay temperatura. */
  hargreaves(tmax, tmin, lat, J) { const { Ra } = FAO56.ra(lat, J); return 0.0023 * ((tmax + tmin) / 2 + 17.8) * Math.sqrt(Math.max(0, tmax - tmin)) * 0.408 * Ra; },
  /** Flujo de calor del suelo mensual G = 0,14·(T_mes − T_mes anterior) (ec. 44). */
  gMonthly: (Tnow, Tprev) => 0.14 * (Tnow - Tprev),
};

// ======================================================================
// 2. Coeficientes de cultivo, raíces y suelo (FAO-56 tablas 11, 12, 19 y 22)
// ======================================================================
/** ini, mid, end, etapas [ini, des, med, fin] en días (0 = perenne), Zr [m], p (agotamiento sin estrés). */
export const KC_FAO = {
  'Café': { ini: 0.90, mid: 0.95, end: 0.95, L: [0, 0, 0, 0], zr: 1.2, p: 0.40, note: 'Café sin cobertura (con arvenses: 1,05/1,10)' },
  'Cacao': { ini: 1.00, mid: 1.05, end: 1.05, L: [0, 0, 0, 0], zr: 0.85, p: 0.30, note: '' },
  'Mango': { ini: 0.80, mid: 0.80, end: 0.80, L: [0, 0, 0, 0], zr: 1.2, p: 0.50, note: 'Mango no está en FAO-56: valor estimado de frutales tropicales; calíbralo' },
  'Arroz': { ini: 1.05, mid: 1.20, end: 0.75, L: [30, 30, 60, 30], zr: 0.75, p: 0.20, note: 'Arroz inundado: p se refiere a la lámina de saturación' },
  'Maíz': { ini: 0.30, mid: 1.20, end: 0.60, L: [25, 40, 45, 30], zr: 1.3, p: 0.55, note: '' },
  'Plátano': { ini: 0.50, mid: 1.10, end: 1.00, L: [120, 90, 120, 60], zr: 0.7, p: 0.35, note: 'Banano/plátano primer año' },
  'Aguacate': { ini: 0.60, mid: 0.85, end: 0.75, L: [0, 0, 0, 0], zr: 0.75, p: 0.70, note: 'Sin cobertura' },
  'Cítricos': { ini: 0.70, mid: 0.65, end: 0.70, L: [0, 0, 0, 0], zr: 1.35, p: 0.50, note: 'Dosel 70 %, sin cobertura' },
  'Tomate': { ini: 0.60, mid: 1.15, end: 0.80, L: [30, 40, 45, 30], zr: 1.1, p: 0.40, note: '' },
  'Papa': { ini: 0.50, mid: 1.15, end: 0.75, L: [25, 30, 45, 30], zr: 0.5, p: 0.35, note: '' },
  'Pimentón': { ini: 0.60, mid: 1.05, end: 0.90, L: [30, 35, 40, 20], zr: 0.75, p: 0.30, note: '' },
  'Frijol': { ini: 0.40, mid: 1.15, end: 0.35, L: [20, 30, 40, 20], zr: 0.75, p: 0.45, note: 'Grano seco' },
  'Pasto': { ini: 0.40, mid: 0.95, end: 0.85, L: [0, 0, 0, 0], zr: 1.0, p: 0.60, note: 'Pastoreo rotacional' },
  'Otro': { ini: 0.50, mid: 1.00, end: 0.80, L: [25, 35, 40, 25], zr: 0.8, p: 0.50, note: 'Genérico: reemplaza por el de tu cultivo' },
};
export const kcInfo = (crop) => KC_FAO[crop] || KC_FAO['Otro'];

/** Kc del día t (días desde la siembra) con la curva de 4 etapas de FAO-56 (fig. 25). Perennes: Kc medio. */
export function kcCurve(crop, t) {
  const k = typeof crop === 'string' ? kcInfo(crop) : crop, [a, b, c, d] = k.L;
  if (!(a + b + c + d)) return k.mid;
  if (t <= a) return k.ini;
  if (t <= a + b) return k.ini + ((t - a) / b) * (k.mid - k.ini);
  if (t <= a + b + c) return k.mid;
  if (t <= a + b + c + d) return k.mid + ((t - a - b - c) / d) * (k.end - k.mid);
  return k.end;
}

/** Humedad a capacidad de campo y punto de marchitez [m³/m³] por textura (FAO-56 tabla 19, valor medio del rango). */
export const SOIL_WATER = {
  'Arena': [0.12, 0.045, 30], 'Arena franca': [0.15, 0.065, 25], 'Franco arenoso': [0.23, 0.11, 13], 'Franco': [0.25, 0.12, 8],
  'Franco limoso': [0.29, 0.15, 7], 'Limo': [0.32, 0.17, 5], 'Franco arcilloso': [0.31, 0.18, 4], 'Franco arcillo limoso': [0.335, 0.205, 3],
  'Arcilla limosa': [0.36, 0.23, 2], 'Arcilla': [0.36, 0.22, 1.5],
}; // [θCC, θPMP, infiltración básica mm/h (referencial)]

/** Agua disponible total TAW y fácilmente aprovechable RAW [mm] (ec. 82–83); p ajustado por ETc (tabla 22, nota). */
export function soilWater(thFC, thWP, zr, p = 0.5, etc = 5) {
  const TAW = 1000 * (thFC - thWP) * zr, pAdj = clamp(p + 0.04 * (5 - etc), 0.1, 0.8);
  return { TAW, RAW: pAdj * TAW, p: pAdj };
}

/** Escorrentía por número de curva SCS [mm]: Q = (P − 0,2S)²/(P + 0,8S), S = 25 400/CN − 254 (USDA-NRCS TR-55). */
export function scsRunoff(P, CN) {
  if (!(CN > 0 && CN <= 100) || !(P > 0)) return 0;
  const S = 25400 / CN - 254, Ia = 0.2 * S;
  return P > Ia ? Math.pow(P - Ia, 2) / (P + 0.8 * S) : 0;
}
/** Lluvia efectiva mensual, método USDA-SCS de CROPWAT (FAO): Pe = P(125 − 0,2P)/125 si P ≤ 250 mm; 125 + 0,1P si mayor. */
export const effRainMonthly = (P) => (P <= 250 ? (P * (125 - 0.2 * P)) / 125 : 125 + 0.1 * P);

/**
 * Balance hídrico diario de la zona radicular (FAO-56 cap. 8, ec. 85). Días: [{date, rain, et0, irr?, kc?}].
 * o: {thFC, thWP, zr, p, kc (o crop + sowing), cn (opcional), dr0, auto: {ea (eficiencia), mad (fracción de RAW, 1 = riega al llegar a RAW)}}
 * Devuelve filas por día con Ks, ETc ajustada, agotamiento Dr, percolación y riego sugerido.
 */
export function waterBalance(days, o) {
  const rows = []; let Dr = o.dr0 ?? 0, sumRain = 0, sumIrr = 0, sumEtc = 0, sumDp = 0, sumRo = 0, stressDays = 0;
  days.forEach((d, i) => {
    const kc = Number.isFinite(d.kc) ? d.kc : Number.isFinite(o.kc) ? o.kc : kcCurve(o.crop, (o.dayOffset || 0) + i);
    const etcPot = kc * d.et0, { TAW, RAW } = soilWater(o.thFC, o.thWP, o.zr, o.p, etcPot);
    Dr = Math.min(Dr, TAW);
    const ks = Dr > RAW ? Math.max(0, (TAW - Dr) / (TAW - RAW)) : 1;
    const etc = ks * etcPot, ro = o.cn ? scsRunoff(d.rain, o.cn) : 0;
    let irr = d.irr || 0, gross = 0;
    // riego automático: al pasar el umbral se repone el agotamiento previsto del día (lámina neta)
    const drPrev = Dr - (d.rain - ro) + etc;
    if (o.auto && !irr && drPrev >= (o.auto.mad ?? 1) * RAW) { irr = Math.max(0, drPrev); gross = irr / (o.auto.ea || 0.9); }
    let next = Dr - (d.rain - ro) - irr + etc; let dp = 0;
    if (next < 0) { dp = -next; next = 0; }
    if (next > TAW) next = TAW;
    if (ks < 1) stressDays++;
    sumRain += d.rain; sumIrr += irr; sumEtc += etc; sumDp += dp; sumRo += ro;
    rows.push({ date: d.date, rain: d.rain, et0: d.et0, kc, ks, etc, ro, irr, gross: gross || (irr ? irr / (o.auto?.ea || 0.9) : 0), dp, dr: next, TAW, RAW });
    Dr = next;
  });
  return { rows, totals: { rain: sumRain, irr: sumIrr, etc: sumEtc, dp: sumDp, ro: sumRo, stressDays, drEnd: Dr } };
}

// ======================================================================
// 3. Hidráulica de riego: tuberías, laterales, emisores, aspersión
// ======================================================================
export const WATER = { rho: 998.2, nu: 1.004e-6, g: 9.80665 }; // agua a 20 °C
export const HW_C = [['PVC / PE', 150], ['Polietileno (manguera)', 140], ['Acero nuevo', 120], ['Hierro galvanizado', 120], ['Hierro fundido usado', 100], ['Concreto', 120]];
export const ROUGH_MM = [['PVC / PE (liso)', 0.0015], ['Acero comercial', 0.045], ['Hierro galvanizado', 0.15], ['Hierro fundido', 0.26], ['Concreto', 0.3]];

/** Pérdida por fricción de Hazen-Williams [m]: hf = 10,67·L·Q^1,852/(C^1,852·D^4,87), Q m³/s, D m. */
export const hazenWilliams = (Q, D, L, C = 150) => (Q > 0 && D > 0 ? (10.67 * L * Math.pow(Q, 1.852)) / (Math.pow(C, 1.852) * Math.pow(D, 4.87)) : 0);
/** Factor de fricción de Darcy por Colebrook-White (iterado); laminar 64/Re. */
export function colebrook(Re, eD) {
  if (!(Re > 0)) return 0;
  if (Re < 2300) return 64 / Re;
  let f = 0.25 / Math.pow(Math.log10(eD / 3.7 + 5.74 / Math.pow(Re, 0.9)), 2); // Swamee-Jain como semilla
  for (let i = 0; i < 50; i++) { const r = -2 * Math.log10(eD / 3.7 + 2.51 / (Re * Math.sqrt(f))); f = 1 / (r * r); }
  return f;
}
export const swameeJain = (Re, eD) => 0.25 / Math.pow(Math.log10(eD / 3.7 + 5.74 / Math.pow(Re, 0.9)), 2);
/** Darcy-Weisbach [m]: hf = f·(L/D)·V²/2g. eps en m. */
export function darcy(Q, D, L, eps = 1.5e-6, nu = WATER.nu) {
  if (!(Q > 0 && D > 0)) return { hf: 0, V: 0, Re: 0, f: 0 };
  const A = (Math.PI * D * D) / 4, V = Q / A, Re = (V * D) / nu, f = colebrook(Re, eps / D);
  return { hf: (f * (L / D) * V * V) / (2 * WATER.g), V, Re, f };
}
/** Factor de salidas múltiples de Christiansen (1942): F = 1/(m+1) + 1/(2N) + √(m−1)/(6N²); primera salida a un espaciamiento. */
export const christiansenF = (N, m = 1.852) => (N <= 1 ? 1 : 1 / (m + 1) + 1 / (2 * N) + Math.sqrt(m - 1) / (6 * N * N));
/** Caudal de un emisor q = k·H^x [L/h, H en m]. */
export const emitterQ = (k, x, H) => k * Math.pow(Math.max(0, H), x);
/** Variación de caudal entre extremos: qvar = 1 − (Hmin/Hmax)^x. */
export const flowVariation = (Hmin, Hmax, x) => (Hmax > 0 ? 1 - Math.pow(Hmin / Hmax, x) : 0);
/** Uniformidad de emisión de diseño (Keller y Karmeli, 1974): EU = 100·(1 − 1,27·Cv/√n)·qmín/qprom. */
export const emissionUniformity = (cv, n, qmin, qavg) => 100 * (1 - (1.27 * cv) / Math.sqrt(Math.max(1, n))) * (qmin / qavg);
/** Coeficiente de uniformidad de Christiansen CU [%] con datos de pluviómetros. */
export function christiansenCU(x) { const v = x.filter(Number.isFinite); if (!v.length) return 0; const m = v.reduce((a, b) => a + b, 0) / v.length; return 100 * (1 - v.reduce((a, b) => a + Math.abs(b - m), 0) / (v.length * m)); }
/** Uniformidad de distribución del cuarto inferior DU [%] = media del 25 % más bajo / media. */
export function distributionUniformity(x) { const v = x.filter(Number.isFinite).sort((a, b) => a - b); if (!v.length) return 0; const m = v.reduce((a, b) => a + b, 0) / v.length, q = v.slice(0, Math.max(1, Math.round(v.length / 4))); return (100 * q.reduce((a, b) => a + b, 0)) / q.length / m; }
/** Velocidad media [m/s] para Q [m³/s] y D [m]. */
export const velocity = (Q, D) => (D > 0 ? Q / ((Math.PI * D * D) / 4) : 0);
/** Potencia de bomba [kW] = ρ·g·Q·H/(η·1000). */
export const pumpPower = (Q, H, eta = 0.65) => (WATER.rho * WATER.g * Q * H) / (eta * 1000);

/**
 * Diseño de un lateral de goteo o aspersión con salidas uniformes.
 * o: {n (salidas), s (espaciamiento m), q (L/h por salida), D (m interior), C (H-W), slope (m/m, + = bajada), H0 (presión de operación m), x (exponente), hEmitter}
 * Regla de diseño: la diferencia de presión en la subunidad ≤ 20 % de la presión media (Δq ≈ 10 % con x = 0,5) (Keller y Bliesner, 1990).
 */
export function lateralDesign(o) {
  const n = Math.max(1, Math.round(o.n)), L = n * o.s, Q = (n * o.q) / 3.6e6, C = o.C ?? 140, slope = o.slope || 0;
  // perfil exacto salida por salida (tramo j lleva el caudal de las salidas j..n)
  const off = []; let acc = 0;
  for (let j = 1; j <= n; j++) { acc += hazenWilliams(((n - j + 1) * o.q) / 3.6e6, o.D, o.s, C) - slope * o.s; off.push(-acc); }
  const mean = off.reduce((a, b) => a + b, 0) / n, Hin = o.H0 - mean, H = off.map((v) => Hin + v);
  const Hmax = Math.max(...H), Hmin = Math.min(...H), dH = Hmax - Hmin, hfTot = hazenWilliams(Q, o.D, L, C), F = christiansenF(n);
  const hf = off.reduce((a, _, j) => a + hazenWilliams(((n - j) * o.q) / 3.6e6, o.D, o.s, C), 0);
  return { n, L, Q, Qlh: Q * 3.6e6, F, hfTot, hfF: F * hfTot, hf, dz: slope * L, Hin, Hend: H[n - 1], Hmax, Hmin, H, dH, dHpct: (100 * dH) / o.H0, ok: dH <= 0.2 * o.H0, V: velocity(Q, o.D), qvar: flowVariation(Hmin, Hmax, o.x ?? 0.5) };
}
/** Longitud máxima del lateral que cumple ΔH ≤ 20 % (búsqueda por número de salidas). */
export function maxLateralLength(o) {
  let best = 0;
  for (let n = 1; n <= 2000; n++) { const r = lateralDesign({ ...o, n }); if (!r.ok) break; best = n; }
  return { n: best, L: best * o.s };
}
/** Diámetro comercial mínimo (lista en m) para que hf ≤ hmax y V ≤ vmax. */
export function pickDiameter(Q, L, C, hmax, vmax = 1.5, list = PIPE_ID) {
  return list.find(([, D]) => hazenWilliams(Q, D, L, C) <= hmax && velocity(Q, D) <= vmax) || null;
}
/** Diámetros internos aproximados de tubería PVC RDE 21 y PE (m). Verifica con el catálogo del fabricante. */
export const PIPE_ID = [['PE 16 mm', 0.0136], ['PE 20 mm', 0.0176], ['PVC ½"', 0.0182], ['PVC ¾"', 0.0235], ['PVC 1"', 0.0303], ['PVC 1¼"', 0.0389], ['PVC 1½"', 0.0446], ['PVC 2"', 0.0556], ['PVC 2½"', 0.0673], ['PVC 3"', 0.0820], ['PVC 4"', 0.1055], ['PVC 6"', 0.1554], ['PVC 8"', 0.2023]];

/** Programación de riego: lámina neta, bruta, intervalo y tiempo de riego (FAO-56; Keller y Bliesner). */
export function irrigationSchedule({ etc, raw, ea = 0.9, rate, localized = false, pw = 1 }) {
  const dn = raw * (localized ? pw : 1), interval = etc > 0 ? Math.max(1, Math.floor(dn / etc)) : 0, dnAdj = interval * etc, dg = dnAdj / ea;
  return { dn: dnAdj, dg, interval, hours: rate > 0 ? dg / rate : 0 };
}
/** Intensidad de aplicación de aspersión [mm/h] = q[L/h]/(Se·Sl). */
export const sprinklerRate = (qLh, se, sl) => (se * sl > 0 ? qLh / (se * sl) : 0);

// ======================================================================
// 4. Fertilización por análisis de suelo (ICA, 1992; método del balance: Rodríguez, 1993; Guerrero, 1998)
// ======================================================================
/** Rangos de interpretación del análisis de suelo para Colombia (ICA, 1992. Fertilización en diversos cultivos, 5.ª aprox.). */
export const SOIL_RANGES = {
  pH: [[0, 4.5, 'Extremadamente ácido'], [4.5, 5.0, 'Muy fuertemente ácido'], [5.0, 5.5, 'Fuertemente ácido'], [5.5, 6.0, 'Moderadamente ácido'], [6.0, 6.5, 'Ligeramente ácido'], [6.5, 7.3, 'Neutro'], [7.3, 7.8, 'Ligeramente alcalino'], [7.8, 14, 'Alcalino']],
  mo_calido: [[0, 2, 'Bajo'], [2, 4, 'Medio'], [4, 100, 'Alto']],
  mo_medio: [[0, 3, 'Bajo'], [3, 5, 'Medio'], [5, 100, 'Alto']],
  mo_frio: [[0, 5, 'Bajo'], [5, 10, 'Medio'], [10, 100, 'Alto']],
  p: [[0, 15, 'Bajo'], [15, 40, 'Medio'], [40, 1e6, 'Alto']], // Bray II, mg/kg
  k: [[0, 0.2, 'Bajo'], [0.2, 0.4, 'Medio'], [0.4, 100, 'Alto']], // cmol(+)/kg
  ca: [[0, 3, 'Bajo'], [3, 6, 'Medio'], [6, 100, 'Alto']],
  mg: [[0, 1.5, 'Bajo'], [1.5, 2.5, 'Medio'], [2.5, 100, 'Alto']],
  al_sat: [[0, 30, 'Bajo'], [30, 60, 'Medio (tóxico para sensibles)'], [60, 101, 'Alto (tóxico)']],
};
export function interpret(key, v) { const r = (SOIL_RANGES[key] || []).find(([a, b]) => v >= a && v < b); return r ? r[2] : '—'; }
/** Clima por altitud (Caldas-Lang simplificado): cálido < 1000 m, medio 1000–2000 m, frío > 2000 m. */
export const climateByAltitude = (z) => (z < 1000 ? 'calido' : z <= 2000 ? 'medio' : 'frio');

/** Masa de suelo por hectárea [kg] para la profundidad d [m] y densidad aparente ρb [t/m³]. */
export const soilMassKgHa = (d, rhob) => 1e4 * d * rhob * 1000;
/** Bases intercambiables: CICE, saturación de Al y relaciones Ca/Mg, Mg/K, (Ca+Mg)/K. */
export function exchange({ ca = 0, mg = 0, k = 0, na = 0, al = 0 }) {
  const cice = ca + mg + k + na + al;
  return { cice, alSat: cice > 0 ? (100 * al) / cice : 0, caMg: mg > 0 ? ca / mg : 0, mgK: k > 0 ? mg / k : 0, camgK: k > 0 ? (ca + mg) / k : 0 };
}
/**
 * Requerimiento de cal [t/ha de material] (Cochrane, Salinas y Sánchez, 1980, generalizado por masa de suelo):
 * CaCO₃ = 1,5·[Al − RAS·(Al + Ca + Mg)/100] cmol/kg × 0,5 g CaCO₃/cmol × masa de suelo; con d = 0,20 m y ρb = 1,2 da el factor 1,8.
 * El resultado se divide por el PRNT del material (fracción).
 */
export function limeRequirement({ al, ca, mg, ras = 20, d = 0.2, rhob = 1.2, prnt = 0.8 }) {
  const cmol = Math.max(0, al - (ras * (al + ca + mg)) / 100), caco3 = 1.5 * cmol * 0.5e-3 * (soilMassKgHa(d, rhob) / 1000);
  return { cmol, caco3, material: prnt > 0 ? caco3 / prnt : 0, factor: 1.5 * 0.5e-3 * soilMassKgHa(d, rhob) / 1000 };
}
/** Necesidad de cal en meq por kg de suelo → kg/ha para otra enmienda (CaCO₃ = 100 % ENT). */
export const LIMES = [['Cal agrícola (CaCO₃)', 1.00], ['Cal dolomita', 1.09], ['Cal viva (CaO)', 1.79], ['Cal apagada Ca(OH)₂', 1.35], ['Yeso (no neutraliza Al)', 0]];

/** Extracción referencial por tonelada de producto cosechado [kg N, P₂O₅, K₂O / t]. Ajusta con datos de tu región o variedad. */
export const UPTAKE = {
  'Café': [31, 5, 45, 't café pergamino seco', 'Sadeghian (2008), Cenicafé'],
  'Cacao': [20, 9, 12, 't grano seco', 'Fedecacao / Wessel (1985)'],
  'Mango': [1.6, 0.5, 2.2, 't fruta', 'Stassen et al. (1999)'],
  'Arroz': [17.5, 6.9, 20.5, 't arroz paddy', 'Dobermann y Fairhurst (2000), IRRI'],
  'Maíz': [23, 9, 20, 't grano', 'IPNI (2014)'],
  'Plátano': [2.0, 0.5, 6.0, 't racimo', 'Lahav y Turner (1992)'],
  'Aguacate': [3.0, 1.1, 6.6, 't fruta', 'Salazar-García (2002)'],
  'Cítricos': [1.8, 0.5, 3.0, 't fruta', 'Quaggio (2005)'],
  'Tomate': [2.5, 0.8, 4.0, 't fruta', 'Bertsch (2003)'],
  'Papa': [3.5, 1.4, 6.0, 't tubérculo', 'Guerrero (1998)'],
  'Pimentón': [3.0, 1.0, 5.0, 't fruta', 'Bertsch (2003)'],
  'Frijol': [35, 9, 20, 't grano', 'Guerrero (1998); descuenta fijación biológica'],
  'Pasto': [20, 6, 25, 't materia seca', 'Guerrero (1998)'],
  'Otro': [10, 4, 10, 't producto', 'Genérico: reemplázalo'],
};
/** Eficiencias de recuperación típicas en suelos tropicales ácidos (N 50 %, P 20 %, K 60 %). */
export const EFF = { N: 0.5, P: 0.2, K: 0.6 };

/**
 * Plan de fertilización por balance: Dosis = (Extracción × rendimiento − Aporte del suelo) / eficiencia.
 * Aporte del suelo por ciclo:
 *  N: MO [%] × masa × 0,05 (N en MO) × tasa de mineralización anual × fracción del ciclo (meses/12).
 *  P: P Bray [mg/kg] × masa/10⁶ × 2,29 (P→P₂O₅) × fracción disponible (aprox. 0,5 en la capa arable).
 *  K: K [cmol/kg] × 391 mg/cmol × masa/10⁶ × 1,205 (K→K₂O) × fracción disponible (aprox. 0,3).
 */
export function fertPlan(o) {
  const M = soilMassKgHa(o.d ?? 0.2, o.rhob ?? 1.2), up = o.uptake || UPTAKE[o.crop] || UPTAKE['Otro'], y = o.yieldT || 0, eff = { ...EFF, ...(o.eff || {}) };
  const months = o.months ?? 12, minRate = o.minRate ?? 0.02, pAv = o.pAvail ?? 0.5, kAv = o.kAvail ?? 0.3;
  const supplyN = ((o.om || 0) / 100) * M * 0.05 * minRate * (months / 12);
  const supplyP = (((o.p || 0) * M) / 1e6) * 2.29 * pAv;
  const supplyK = (((o.k || 0) * 391 * M) / 1e6) * 1.205 * kAv;
  const need = { N: up[0] * y, P2O5: up[1] * y, K2O: up[2] * y };
  const dose = {
    N: Math.max(0, (need.N - supplyN) / eff.N),
    P2O5: Math.max(0, (need.P2O5 - supplyP) / eff.P),
    K2O: Math.max(0, (need.K2O - supplyK) / eff.K),
  };
  return { M, need, supply: { N: supplyN, P2O5: supplyP, K2O: supplyK }, dose, uptake: up };
}
/** Fertilizantes simples comunes en Colombia: [nombre, %N, %P₂O₅, %K₂O, %S]. */
export const FERTS = [['Urea', 46, 0, 0, 0], ['DAP (18-46-0)', 18, 46, 0, 0], ['MAP (11-52-0)', 11, 52, 0, 0], ['Cloruro de potasio (KCl)', 0, 0, 60, 0], ['Sulfato de amonio', 21, 0, 0, 24], ['Nitrato de amonio', 34, 0, 0, 0], ['Sulfato de potasio', 0, 0, 50, 18], ['Triple 15', 15, 15, 15, 0]];
/** Mezcla con DAP (todo el P), KCl (todo el K) y urea (el N restante) [kg/ha]. */
export function fertMix({ N, P2O5, K2O }) {
  const dap = P2O5 / 0.46, nFromDap = dap * 0.18, urea = Math.max(0, (N - nFromDap) / 0.46), kcl = K2O / 0.6;
  return { dap, urea, kcl, extraN: Math.max(0, nFromDap - N), total: dap + urea + kcl, bultos50: (dap + urea + kcl) / 50 };
}

// ======================================================================
// 5. Erosión USLE (Wischmeier y Smith, 1978. USDA Agriculture Handbook 537) y curvas de nivel
// ======================================================================
/** Factor topográfico LS (AH-537, ec. 4): (λ/22,13)^m·(65,41 sen²θ + 4,56 senθ + 0,065). λ en m, s en %. */
export function lsFactor(lambda, sPct) {
  const th = Math.atan(sPct / 100), m = sPct >= 5 ? 0.5 : sPct >= 3.5 ? 0.4 : sPct >= 1 ? 0.3 : 0.2, s = Math.sin(th);
  return Math.pow(lambda / 22.13, m) * (65.41 * s * s + 4.56 * s + 0.065);
}
/**
 * Factor K por el nomograma (Wischmeier, Johnson y Cross, 1971; AH-537 ec. 3):
 * 100K = 2,1·10⁻⁴·M^1,14·(12 − MO) + 3,25·(s − 2) + 2,5·(p − 3), M = (%limo + %arena muy fina)·(100 − %arcilla).
 * s: estructura 1–4; p: permeabilidad 1–6. Devuelve K en unidades EE. UU. y SI (× 0,1317 → t·ha·h/(ha·MJ·mm)).
 */
export function kFactor({ siltVfs, clay, om, structure = 2, perm = 3 }) {
  const M = siltVfs * (100 - clay), omc = Math.min(om, 4);
  const Kus = (2.1e-4 * Math.pow(M, 1.14) * (12 - omc) + 3.25 * (structure - 2) + 2.5 * (perm - 3)) / 100;
  return { M, Kus: Math.max(0, Kus), Ksi: Math.max(0, Kus) * 0.1317 };
}
/** Erosividad R [MJ·mm/(ha·h·año)] por lluvia anual P [mm] (Renard y Freimund, 1994). */
export const rFromAnnual = (P) => (P <= 850 ? 0.0483 * Math.pow(P, 1.61) : 587.8 - 1.219 * P + 0.004105 * P * P);
/** Índice de Fournier modificado F = Σpᵢ²/P [mm] (Arnoldus, 1980). */
export const fournier = (monthly) => { const P = monthly.reduce((a, b) => a + b, 0); return P > 0 ? monthly.reduce((a, p) => a + p * p, 0) / P : 0; };
/** R por Fournier modificado (Renard y Freimund, 1994): 0,07397·F^1,847 si F < 55 mm; 95,77 − 6,081F + 0,4770F² si mayor. */
export const rFromFournier = (F) => (F < 55 ? 0.07397 * Math.pow(F, 1.847) : 95.77 - 6.081 * F + 0.477 * F * F);
/** Factor P por pendiente para cultivo en contorno; franjas = ½; terrazas (AH-537 tabla 14). */
export function pFactor(sPct, practice = 'contorno') {
  if (practice === 'ninguna') return 1;
  const t = [[2, 0.6], [5, 0.5], [8, 0.5], [12, 0.6], [16, 0.7], [20, 0.8], [25, 0.9], [100, 1]];
  const c = (t.find(([s]) => sPct <= s) || [0, 1])[1];
  return practice === 'franjas' ? c / 2 : practice === 'terrazas' ? c * 0.2 : c;
}
/** Factor C referencial (rango de literatura tropical; ajústalo con tu cobertura real). */
export const C_FACTOR = [['Suelo desnudo / recién arado', 1.0], ['Maíz o fríjol limpio', 0.5], ['Papa o tomate en surcos', 0.4], ['Yuca / plátano joven', 0.3], ['Café a libre exposición', 0.2], ['Café con sombrío', 0.05], ['Cacao con sombrío', 0.05], ['Frutales con cobertura', 0.05], ['Pasto bien manejado', 0.01], ['Bosque', 0.001]];
/** Pérdida de suelo A = R·K·LS·C·P [t/(ha·año)] y clasificación (FAO, 1980). */
export function usle({ R, K, LS, C, P }) {
  const A = R * K * LS * C * P;
  const cls = A < 10 ? 'Ligera' : A < 50 ? 'Moderada' : A < 200 ? 'Alta' : 'Muy alta';
  return { A, cls, mmYear: A / 13 }; // ≈ 1 mm de suelo ≈ 13 t/ha con ρb 1,3
}
/** Intervalo vertical (IV) y horizontal (IH) entre curvas a nivel/terrazas (ASAE S268): IV[m] = 0,3048·(X·S + Y); IH = IV·100/S. */
export function terraceSpacing(sPct, X = 0.6, Y = 2) { const VI = 0.3048 * (X * sPct + Y); return { VI, HI: sPct > 0 ? (VI * 100) / sPct : 0 }; }
/** Pendiente media y dirección de una rejilla regular z[r][c] (m) con celda dx (m), por diferencias centrales. */
export function gridSlope(z, dx) {
  let sum = 0, n = 0;
  for (let r = 1; r < z.length - 1; r++) for (let c = 1; c < z[0].length - 1; c++) {
    const gx = (z[r][c + 1] - z[r][c - 1]) / (2 * dx), gy = (z[r + 1][c] - z[r - 1][c]) / (2 * dx);
    if ([gx, gy].every(Number.isFinite)) { sum += Math.hypot(gx, gy); n++; }
  }
  return n ? (100 * sum) / n : 0;
}
/**
 * Curvas de nivel por marching squares sobre una rejilla regular z[r][c]. Devuelve segmentos [[x1,y1],[x2,y2]] en índices de celda
 * (columna = x, fila = y) para cada nivel; el que llama los pasa a coordenadas.
 */
export function contours(z, levels) {
  const out = levels.map((lv) => ({ level: lv, segs: [] })), R = z.length, Cn = z[0]?.length || 0;
  const lerp = (a, b, lv) => (b === a ? 0.5 : (lv - a) / (b - a));
  for (let r = 0; r < R - 1; r++) for (let c = 0; c < Cn - 1; c++) {
    const a = z[r][c], b = z[r][c + 1], d = z[r + 1][c], e = z[r + 1][c + 1];
    if (![a, b, d, e].every(Number.isFinite)) continue;
    out.forEach((o) => {
      const lv = o.level, p = [];
      if ((a < lv) !== (b < lv)) p.push([c + lerp(a, b, lv), r]);
      if ((b < lv) !== (e < lv)) p.push([c + 1, r + lerp(b, e, lv)]);
      if ((d < lv) !== (e < lv)) p.push([c + lerp(d, e, lv), r + 1]);
      if ((a < lv) !== (d < lv)) p.push([c, r + lerp(a, d, lv)]);
      if (p.length === 2) o.segs.push([p[0], p[1]]);
      else if (p.length === 4) { o.segs.push([p[0], p[1]]); o.segs.push([p[2], p[3]]); }
    });
  }
  return out;
}

// ======================================================================
// 6. Costos por lote
// ======================================================================
export const COST_CATS = ['Mano de obra', 'Insumos', 'Maquinaria', 'Riego y energía', 'Transporte', 'Arriendo', 'Administración', 'Otro'];
/**
 * Indicadores económicos del lote: costo total y por ha, ingreso, margen, costo por kg, punto de equilibrio y relación B/C.
 * items: [{cat, cop}], kg: cosecha, price: COP/kg, areaHa.
 */
export function costSummary({ items = [], kg = 0, price = 0, areaHa = 0 }) {
  const total = items.reduce((a, i) => a + (i.cop || 0), 0), income = kg * price, margin = income - total;
  const byCat = {}; items.forEach((i) => (byCat[i.cat || 'Otro'] = (byCat[i.cat || 'Otro'] || 0) + (i.cop || 0)));
  return {
    total, income, margin, byCat,
    perHa: areaHa > 0 ? total / areaHa : 0, marginHa: areaHa > 0 ? margin / areaHa : 0,
    perKg: kg > 0 ? total / kg : 0, breakEvenKg: price > 0 ? total / price : 0, breakEvenPrice: kg > 0 ? total / kg : 0,
    bc: total > 0 ? income / total : 0, roi: total > 0 ? (100 * margin) / total : 0,
  };
}
