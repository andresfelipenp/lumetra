// Biomasa y CO₂ con fuente citada e incertidumbre (Monte Carlo, IPCC 2006 Vol. 1 Cap. 3, Enfoque 2).
// Puro JS: lo usan la web, la app nativa (vía web) y analisis/simulacion/.

/** Ecuaciones alométricas disponibles. AGB en kg de materia seca; D en cm; H en m; ρ en g/cm³. */
export const EQUATIONS = {
  chave2014: {
    label: 'Chave et al. (2014) pantropical · ρ·D²·H',
    formula: 'AGB = 0,0673·(ρ·D²·H)^0,976',
    source: 'Chave, J. et al. (2014). Improved allometric models to estimate the aboveground biomass of tropical trees. Global Change Biology 20: 3177–3190. doi:10.1111/gcb.12629',
    needs: ['D', 'H', 'rho'], sigmaLn: 0.357, sigmaNote: 'RSE publicado 0,357',
    agb: ({ D, H, rho }) => (D > 0 && H > 0 && rho > 0 ? 0.0673 * Math.pow(rho * D * D * H, 0.976) : 0),
  },
  dao2021: {
    label: 'Dao et al. (2021) mango · DAP',
    formula: 'ln(AGB) = −2,6554 + 2,2630·ln(D)',
    source: 'Dao, A. et al. (2021). Using allometric models to estimate aboveground biomass and predict carbon stocks of mango (Mangifera indica L.) parklands in the Sudanian zone of Burkina Faso. Environmental Challenges 3: 100051. Coeficientes tomados de Kwak et al. (2025), Front. Plant Sci. 16:1663283, Tabla 4; verificar con el artículo original.',
    needs: ['D'], sigmaLn: 0.30, sigmaNote: 'σ supuesta 0,30 (no publicada en la fuente consultada)',
    agb: ({ D }) => (D > 0 ? Math.exp(-2.6554 + 2.263 * Math.log(D)) : 0),
  },
  kuyah2024: {
    label: 'Kuyah et al. (2024) mango injertado · ramas primarias',
    formula: 'AGB = 0,083·μDPB^2,184 (μDPB = diámetro medio de las ramas primarias, cm)',
    source: 'Kuyah, S. et al. (2024). Allometric equations and carbon sequestration potential of mango (Mangifera indica) and avocado (Persea americana) in Kenya. Trees, Forests and People. MAPE 28,8 % (n = 51).',
    needs: ['Dbranch'], sigmaLn: 0.36, sigmaNote: 'σ ≈ 0,36 derivada del MAPE 28,8 %',
    agb: ({ Dbranch }) => (Dbranch > 0 ? 0.083 * Math.pow(Dbranch, 2.184) : 0),
  },
  potencia: {
    label: 'Ecuación propia a·D^b (calibrada en campo)',
    formula: 'AGB = a·D^b',
    source: 'Coeficientes del usuario (calibración destructiva o de literatura local).',
    needs: ['D'], sigmaLn: 0.25, sigmaNote: 'σ por defecto 0,25; cámbiala con tu calibración',
    agb: ({ D, a, b }) => (D > 0 ? a * Math.pow(D, b) : 0),
  },
};

/** Relación raíz:tallo (R) por zona ecológica. IPCC (2019) Vol. 4 Cap. 4, Tabla 4.4 (actualizada), América, natural, AGB ≤ 125 t/ha. */
export const ROOT_SHOOT = {
  'tropical-seco': { label: 'Bosque seco tropical (Neiva, valle del Magdalena)', R: 0.334, sd: 0.040 },
  'tropical-humedo-caducifolio': { label: 'Tropical húmedo caducifolio', R: 0.2845, sd: 0.061 },
  'tropical-lluvioso': { label: 'Tropical lluvioso', R: 0.221, sd: 0.036 },
  'montana-tropical': { label: 'Sistemas montañosos tropicales', R: 0.348, sd: 0.348 * 0.45 },
};
export const ROOT_SHOOT_SOURCE = 'IPCC (2019). 2019 Refinement to the 2006 IPCC Guidelines, Vol. 4, Cap. 4, Tabla 4.4.';
/** Fracción de carbono: IPCC (2006) Vol. 4 Cap. 4, Tabla 4.3, tropical y subtropical: 0,47 (0,44–0,49). */
export const CARBON_FRACTION = { CF: 0.47, sd: 0.0128, source: 'IPCC (2006) Vol. 4, Cap. 4, Tabla 4.3: 0,47 (0,44–0,49).' };
/** Densidad básica de madera de Mangifera indica: 0,52–0,70 g/cm³ (Univ. Hamburgo, base de datos de maderas); 0,55 por defecto. */
export const MANGO_RHO = { rho: 0.55, sd: 0.05, source: 'Mangifera indica: 0,52–0,70 g/cm³ (Universität Hamburg, Holzdatenbank). Verifica con Global Wood Density Database (Zanne et al., 2009).' };

/** CO₂ [kg] = AGB·(1 + R)·CF·44/12 */
export const co2FromAgb = (agb, R, CF) => agb * (1 + R) * CF * 44 / 12;

// generador reproducible (Mulberry32) + normal Box-Muller
export function rng(seed = 12345) {
  let s = seed >>> 0;
  const u = () => { s += 0x6D2B79F5; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const n = () => { let a = 0; while (a === 0) a = u(); return Math.sqrt(-2 * Math.log(a)) * Math.cos(2 * Math.PI * u()); };
  return { u, n };
}
const pct = (s, p) => s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))];

/**
 * Carbono de un árbol con incertidumbre.
 * inp = { eq, D, sD, H, sH, rho, sRho, Dbranch, sDbranch, a, b, R, sR, CF, sCF, sigmaLn? , n? }
 * Devuelve valores puntuales + IC95 % (Monte Carlo) + aporte de cada fuente a la varianza.
 */
export function treeCarbon(inp) {
  const E = EQUATIONS[inp.eq] || EQUATIONS.chave2014;
  const sigmaLn = inp.sigmaLn ?? E.sigmaLn;
  const base = { D: inp.D, H: inp.H, rho: inp.rho, Dbranch: inp.Dbranch, a: inp.a, b: inp.b };
  const agb = E.agb(base), co2 = co2FromAgb(agb, inp.R, inp.CF);
  const N = inp.n || 4000, r = rng(inp.seed || 7);
  const draw = (only) => {
    const pos = (v) => Math.max(1e-6, v), on = (k) => !only || only === k;
    const v = {
      D: pos(inp.D + (on('D') ? (inp.sD || 0) * r.n() : 0)), H: pos(inp.H + (on('H') ? (inp.sH || 0) * r.n() : 0)),
      rho: pos(inp.rho + (on('rho') ? (inp.sRho || 0) * r.n() : 0)), Dbranch: pos((inp.Dbranch || 0) + (on('D') ? (inp.sDbranch || 0) * r.n() : 0)), a: inp.a, b: inp.b,
    };
    const m = on('modelo') ? Math.exp(sigmaLn * r.n() - sigmaLn * sigmaLn / 2) : 1; // error de la ecuación (media 1)
    const R = Math.max(0, inp.R + (on('R') ? (inp.sR || 0) * r.n() : 0)), CF = inp.CF + (on('CF') ? (inp.sCF || 0) * r.n() : 0);
    return co2FromAgb(E.agb(v) * m, R, CF);
  };
  const sim = (only) => { const s = Array.from({ length: N }, () => draw(only)).sort((x, y) => x - y); const mean = s.reduce((a, b) => a + b, 0) / N; return { s, mean, var: s.reduce((a, b) => a + (b - mean) ** 2, 0) / (N - 1) }; };
  const all = sim(null);
  const parts = ['D', 'H', 'rho', 'modelo', 'R', 'CF'].map((k) => [k, sim(k).var]);
  const tot = parts.reduce((a, [, v]) => a + v, 0) || 1;
  return {
    agbKg: agb, co2Kg: co2, eq: inp.eq, formula: E.formula, source: E.source, sigmaNote: E.sigmaNote,
    lo95: pct(all.s, 0.025), hi95: pct(all.s, 0.975), relPct: 100 * (pct(all.s, 0.975) - pct(all.s, 0.025)) / 2 / (co2 || 1),
    shares: Object.fromEntries(parts.map(([k, v]) => [k, v / tot])),
  };
}

/** Texto de trazabilidad para mostrar junto a cada resultado de carbono. */
export function carbonTrace(eq, R, CF) {
  const E = EQUATIONS[eq] || EQUATIONS.chave2014;
  return `${E.formula} · ${E.source} · CO₂ = AGB·(1 + R)·CF·44/12 con R = ${R} (${ROOT_SHOOT_SOURCE}) y CF = ${CF} (${CARBON_FRACTION.source})`;
}
