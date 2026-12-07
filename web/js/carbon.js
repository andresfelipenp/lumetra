// Cálculos de un proyecto de carbono (remociones por plantaciones, SAF y restauración) con parcelas permanentes.
// Sin dependencias del navegador: se prueban con node --test (web/tests/carbon.test.mjs).
//
// Estimación por parcelas (muestreo estratificado):
//   stock de la parcela  y_i  = Σ CO₂ de sus árboles [kg] · 10 000 / área de la parcela [m²] / 1000   → t CO₂e/ha
//   estrato h:  ȳ_h, s_h, SE_h = s_h/√n_h          total: C = Σ A_h·ȳ_h ,  SE(C) = √(Σ A_h²·SE_h²)
//   incertidumbre a 90 %: U = t(0,95; gl)·SE / C     (gl de Satterthwaite cuando hay varios estratos)
// Remociones (VCS VM0047 v1.1, ec. 28 y 32; enfoque por área):
//   UNC_t = MIN(100 %, MAX(0, T·√(SE₀² + SE_t² − 2ρ·SE₀·SE_t)/ΔC − 10 %))
//   CR_t  = MIN(ΔC, ΔC·(1 − PB))·(1 − UNC_t) − PE_t − LK_t   (acumulado; el período es CR_t − CR_t−x)
//   créditos emitibles = CR del período · (1 − % de reserva de no permanencia)

/** Metodologías soportadas: parámetros por defecto (el usuario los ajusta según la versión vigente). */
export const METHODS = {
  VM0047: { name: 'Verra VCS VM0047 v1.1 (ARR, por área)', allow: 10, buffer: 20, pb: true, conf: 90,
    note: 'Deducción por incertidumbre de la ec. 28 (lo que exceda 10 % a 90 % de confianza). Reserva según la AFOLU Non-Permanence Risk Tool (mínimo 10 %).' },
  CERCARBONO: { name: 'Cercarbono (remociones forestales y SAF)', allow: 10, buffer: 20, pb: false, conf: 90,
    note: 'Usa el protocolo y la metodología vigentes de Cercarbono; aquí se aplica la misma regla conservadora de incertidumbre al 90 %.' },
  ICR: { name: 'ICR – International Carbon Registry (ARR)', allow: 10, buffer: 20, pb: false, conf: 90,
    note: 'Aplica la metodología de ICR que corresponda (p. ej., CDM AR-ACM0003 adaptada). Regla conservadora de incertidumbre al 90 %.' },
  BIOCARBON: { name: 'BioCarbon Standard (AFOLU)', allow: 10, buffer: 15, pb: false, conf: 90,
    note: 'Verifica el porcentaje de reserva con la herramienta de riesgo de BioCarbon.' },
  PROPIA: { name: 'Inventario propio / tesis', allow: 10, buffer: 0, pb: false, conf: 90, note: 'Sin reserva ni línea base de un estándar: estimación de stock e incertidumbre.' },
};

// ---------------- estadística ----------------
export function mean(a) { return a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0; }
export function sd(a) { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); }

function lgamma(x) { // Lanczos
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x, t = x + 5.5; t -= (x + 0.5) * Math.log(t); let s = 1.000000000190015;
  for (const k of c) s += k / ++y;
  return -t + Math.log(2.5066282746310005 * s / x);
}
function betacf(a, b, x) {
  let qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - qab * x / qap; if (Math.abs(d) < 1e-30) d = 1e-30; d = 1 / d; let h = d;
  for (let m = 1; m <= 200; m++) {
    const m2 = 2 * m; let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < 1e-30) d = 1e-30; c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30; d = 1 / d; h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < 1e-30) d = 1e-30; c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30; d = 1 / d;
    const del = d * c; h *= del; if (Math.abs(del - 1) < 3e-14) break;
  }
  return h;
}
function ibeta(x, a, b) { // beta incompleta regularizada I_x(a,b)
  if (x <= 0) return 0; if (x >= 1) return 1;
  const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b;
}
/** Función de distribución de la t de Student. */
export function tCdf(t, df) { const x = df / (df + t * t), p = 0.5 * ibeta(x, df / 2, 0.5); return t >= 0 ? 1 - p : p; }
/** Cuantil de la t de Student (p.ej. p = 0,95 → valor crítico bilateral al 90 %). gl ≥ 200 o infinito → normal. */
export function tInv(p, df) {
  if (!(df > 0)) return NaN;
  if (!Number.isFinite(df) || df > 1e6) df = 1e6;
  let lo = 0, hi = 1000; if (p < 0.5) return -tInv(1 - p, df);
  for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2; if (tCdf(m, df) < p) lo = m; else hi = m; }
  return (lo + hi) / 2;
}
/** Valor crítico bilateral para un nivel de confianza (90 % → t(0,95)). */
export const tCrit = (df, conf = 90) => tInv(1 - (1 - conf / 100) / 2, df);

// ---------------- parcelas ----------------
const R = 6371008.8, rad = Math.PI / 180;
export function distM(a, b) { // haversine
  const dLa = (b.lat - a.lat) * rad, dLo = (b.lon - a.lon) * rad;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
/** Área de la parcela en m² (circular por radio o rectangular por lados). */
export function plotArea(p) { if (p.shape === 'rect') return (p.sideAM || 0) * (p.sideBM || 0); return Math.PI * (p.radiusM || 0) ** 2; }
/** Árboles de una parcela: los asignados a ella, más los que no tienen parcela y caen dentro del radio (árboles LiDAR con GPS). */
export function treesInPlot(plot, trees) {
  return trees.filter((t) => {
    if (t.removed) return false;
    if (t.plotID) return t.plotID === plot.id;
    if (plot.shape === 'rect' || !(plot.radiusM > 0) || !plot.latitude || !t.latitude) return false;
    return distM({ lat: plot.latitude, lon: plot.longitude }, { lat: t.latitude, lon: t.longitude }) <= plot.radiusM;
  });
}
/** Stock de la parcela (t CO₂e/ha) con el CO₂ de cada árbol (biomasa aérea + raíces, ya calculado al guardar). */
export function plotStock(plot, trees) {
  const a = plotArea(plot), ts = treesInPlot(plot, trees);
  const co2 = ts.reduce((s, t) => s + (t.co2Kg || 0), 0);
  return { n: ts.length, co2Kg: co2, areaM2: a, tHa: a > 0 ? co2 * 10 / a : 0, density: a > 0 ? ts.length * 1e4 / a : 0 };
}

// ---------------- estimación estratificada ----------------
/**
 * strata: [{name, areaHa}] ; values: {estrato: [t CO₂e/ha de cada parcela]}.
 * Devuelve por estrato y total (t CO₂e) con su error estándar, gl y semiamplitud a la confianza pedida.
 */
export function stratified(strata, values, conf = 90) {
  const rows = strata.map((s) => {
    const v = values[s.name] || [], n = v.length, m = mean(v), dsd = sd(v), se = n > 1 ? dsd / Math.sqrt(n) : 0;
    const t = n > 1 ? tCrit(n - 1, conf) : NaN;
    return { name: s.name, areaHa: s.areaHa || 0, n, mean: m, sd: dsd, cv: m ? (100 * dsd) / m : 0, se, t, hw: n > 1 ? t * se : NaN, unc: n > 1 && m ? (100 * t * se) / m : NaN, total: (s.areaHa || 0) * m, seTot: (s.areaHa || 0) * se };
  });
  const total = rows.reduce((s, r) => s + r.total, 0), varT = rows.reduce((s, r) => s + r.seTot ** 2, 0), seTot = Math.sqrt(varT);
  // grados de libertad efectivos (Satterthwaite)
  const den = rows.reduce((s, r) => s + (r.n > 1 ? r.seTot ** 4 / (r.n - 1) : 0), 0);
  const nTot = rows.reduce((s, r) => s + r.n, 0);
  const df = den > 0 ? (varT ** 2) / den : Math.max(1, nTot - rows.length);
  const t = nTot > rows.length ? tCrit(df, conf) : NaN;
  const area = rows.reduce((s, r) => s + r.areaHa, 0);
  return { rows, total, se: seTot, df, t, hw: t * seTot, unc: total ? (100 * t * seTot) / total : NaN, areaHa: area, meanHa: area ? total / area : 0, n: nTot };
}

/** Correlación de Pearson entre pares (parcelas permanentes medidas en t₀ y t). */
export function pearson(pairs) {
  if (pairs.length < 3) return 0;
  const x = pairs.map((p) => p[0]), y = pairs.map((p) => p[1]), mx = mean(x), my = mean(y);
  let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < x.length; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0;
}

/** VM0047 ec. 28: deducción por incertidumbre (fracción 0–1). */
export function uncDeduction({ T, se0 = 0, seT, rho = 0, dC, allow = 10 }) {
  if (!(dC > 0)) return 1;
  const u = (T * Math.sqrt(Math.max(0, se0 ** 2 + seT ** 2 - 2 * rho * se0 * seT))) / dC;
  return Math.min(1, Math.max(0, u - allow / 100));
}

/**
 * Remociones acumuladas a la fecha t (VM0047 ec. 32 simplificada a un instante).
 * dC: cambio de stock del proyecto desde t₀ (t CO₂e); pb: benchmark de desempeño (%); bsl: remociones de línea base (t CO₂e)
 * pe: emisiones del proyecto (t CO₂e); lk: fugas (t CO₂e); unc: deducción (0–1).
 */
export function cumulativeRemovals({ dC, pb = 0, bsl = 0, pe = 0, lk = 0, unc = 0 }) {
  if (!(dC > 0)) return 0;
  const adj = Math.min(dC, dC * (1 - pb / 100)) - bsl;
  return Math.max(0, adj * (1 - unc) - pe - lk);
}

/** Créditos del período: remociones del período menos la reserva (buffer) de no permanencia. */
export function credits({ crNow, crPrev = 0, buffer = 0, years = 1 }) {
  const cr = Math.max(0, crNow - crPrev), buf = cr * buffer / 100;
  return { cr, buffer: buf, issuable: cr - buf, perYear: years > 0 ? cr / years : cr };
}

/**
 * Número de parcelas para lograr un error admisible E (%) con confianza conf: n = (t·CV/E)², iterando t con gl = n − 1.
 * Con estratos: asignación de Neyman sobre la n total.
 */
export function plotsNeeded(cv, E = 10, conf = 90, nMin = 3) {
  if (!(cv > 0)) return nMin;
  let n = 30;
  for (let i = 0; i < 50; i++) { const t = tCrit(Math.max(1, n - 1), conf), nn = Math.max(nMin, Math.ceil((t * cv / E) ** 2)); if (nn === n) break; n = nn; }
  return n;
}
export function neyman(strata, nTotal) {
  const w = strata.map((s) => (s.areaHa || 0) * (s.sd || 0)), tot = w.reduce((a, b) => a + b, 0);
  return strata.map((s, i) => ({ name: s.name, n: tot ? Math.max(2, Math.round((nTotal * w[i]) / tot)) : Math.max(2, Math.round(nTotal / strata.length)) }));
}

/** Resumen completo de un monitoreo contra la línea base t₀ (instantáneas guardadas por parcela). */
export function evaluateMonitoring({ cp, strata, snap, snap0, prevCR = 0, prevDate = '' }) {
  const conf = cp.confidence || 90, M = METHODS[cp.method] || METHODS.VM0047;
  const vals = (s) => Object.fromEntries(strata.map((h) => [h.name, (s?.plots || []).filter((p) => p.stratum === h.name).map((p) => p.tHa)]));
  const now = stratified(strata, vals(snap), conf), base = snap0 ? stratified(strata, vals(snap0), conf) : null;
  const pairs = snap0 ? (snap.plots || []).map((p) => { const q = (snap0.plots || []).find((x) => x.id === p.id); return q ? [q.tHa, p.tHa] : null; }).filter(Boolean) : [];
  const rho = cp.permanentPlots !== false ? pearson(pairs) : 0;
  const dC = now.total - (base ? base.total : 0);
  const df = base ? Math.min(now.df, base.df) : now.df, T = Number.isFinite(df) && df > 0 ? tCrit(df, conf) : NaN;
  const unc = Number.isFinite(T) ? uncDeduction({ T, se0: base ? base.se : 0, seT: now.se, rho, dC, allow: cp.allowablePct ?? M.allow }) : 1;
  const crNow = cumulativeRemovals({ dC, pb: M.pb ? cp.pbPct || 0 : 0, bsl: cp.baselineT || 0, pe: cp.projEmissionsT || 0, lk: (cp.leakagePct || 0) / 100 * Math.max(0, dC) + (cp.leakageT || 0), unc });
  const yrs = Math.max(0.0001, (Date.parse(snap.date) - Date.parse(prevDate || snap0?.date || cp.startDate || snap.date)) / 3.15576e10);
  const c = credits({ crNow, crPrev: prevCR, buffer: cp.bufferPct ?? M.buffer, years: yrs });
  return { now, base, rho, dC, T, df, unc, crNow, ...c, years: yrs, pairs: pairs.length };
}
