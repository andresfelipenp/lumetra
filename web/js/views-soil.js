// Suelo del lote desde ISRIC SoilGrids 2.0 (modelo global 250 m, gratis y sin clave): textura USDA, pH, carbono,
// CIC, densidad aparente y fragmentos por profundidad; agua útil (Saxton y Rawls 2006), agua fácilmente aprovechable
// (FAO-56) y stock de carbono 0–30 cm. Se guarda como registro «soilgrid» y queda disponible sin conexión.
import { esc, fmt, fmt0, num, toast, list, get, save, defaults, dateStr, toCSV, download } from './core.js';
import { kpi, empty, on } from './ui.js';
import { soilGrids, SG_DEPTHS } from './cloud.js';
import { textureUSDA, saxtonRawls, socStock, pHClass } from './calc.js';

const THICK = { '0-5cm': [0, 5], '5-15cm': [5, 15], '15-30cm': [15, 30], '30-60cm': [30, 60], '60-100cm': [60, 100] };
const lotPts = (l) => JSON.parse(l?.boundaryJSON || '[]').map(([lat, lon]) => ({ lat, lon }));
const valid = (d) => d && ['clay', 'sand', 'silt'].every((k) => Number.isFinite(d[k]) && d[k] !== null);
export const soilRecord = (lotID) => list('soilgrid').filter((s) => s.lotID === lotID).sort((a, b) => b.fetchedAt.localeCompare(a.fetchedAt))[0];

/** Puntos de consulta: centroide y luego puntos a medio camino hacia cada vértice (por si el centro cae en vía, casa o agua). */
export function queryPoints(pts) {
  if (!pts.length) return [];
  const c = { lat: pts.reduce((a, p) => a + p.lat, 0) / pts.length, lon: pts.reduce((a, p) => a + p.lon, 0) / pts.length };
  return [c, ...pts.slice(0, 4).map((p) => ({ lat: (c.lat + p.lat) / 2, lon: (c.lon + p.lon) / 2 }))];
}

/** Interpretación por capa y del perfil. rootCm = profundidad de raíces; p = fracción de agotamiento (FAO-56). */
export function analyzeSoil(layers, rootCm = 60, p = 0.5) {
  const rows = SG_DEPTHS.map((dl) => {
    const d = layers[dl]; if (!valid(d)) return { depth: dl, ok: false };
    const om = Number.isFinite(d.soc) ? d.soc / 10 * 1.724 : 0; // g/kg → % C → % MO (factor de van Bemmelen)
    const sr = saxtonRawls(d.sand / 100, d.clay / 100, Math.min(om, 8));
    return { depth: dl, ok: true, ...d, om, tex: textureUSDA(d.sand, d.silt, d.clay), ...sr };
  });
  // agua total disponible en la zona de raíces: ATD (mm) = Σ (CC − PMP) × espesor (mm) × (1 − fragmentos)
  let taw = 0, used = 0;
  for (const r of rows) {
    const [a, b] = THICK[r.depth]; const h = Math.max(0, Math.min(b, rootCm) - a); if (!h || !r.ok) continue;
    taw += r.awc * h * 10 * (1 - (r.cfvo || 0) / 100); used += h;
  }
  // carbono orgánico 0–30 cm (t C/ha) y su equivalente en CO₂ (× 44/12)
  let soc30 = 0, socOk = true;
  for (const dl of ['0-5cm', '5-15cm', '15-30cm']) {
    const r = rows.find((x) => x.depth === dl); const [a, b] = THICK[dl];
    if (!r?.ok || !Number.isFinite(r.soc) || !Number.isFinite(r.bdod)) { socOk = false; continue; }
    soc30 += socStock(r.soc, r.bdod, b - a, (r.cfvo || 0) / 100);
  }
  const top = rows.filter((r) => r.ok && THICK[r.depth][1] <= 30);
  const wavg = (k) => { let s = 0, w = 0; for (const r of top) { const [a, b] = THICK[r.depth]; if (Number.isFinite(r[k])) { s += r[k] * (b - a); w += b - a; } } return w ? s / w : NaN; };
  const t30 = { clay: wavg('clay'), sand: wavg('sand'), silt: wavg('silt'), ph: wavg('phh2o'), cec: wavg('cec'), om: wavg('om'), bd: wavg('bdod'), ksat: wavg('ksat') };
  t30.tex = textureUSDA(t30.sand, t30.silt, t30.clay);
  return { rows, taw, raw: taw * p, rootUsed: used, soc30: socOk ? soc30 : NaN, co2e30: socOk ? soc30 * 44 / 12 : NaN, t30 };
}

/** Notas orientativas a partir del promedio 0–30 cm. */
export function soilAdvice(a) {
  const t = a.t30, n = [];
  if (t.ph < 5.5) n.push(`pH ${fmt(t.ph, 1)}: suelo ácido, probable aluminio intercambiable. Confirmar Al y saturación de Al con análisis de laboratorio antes de encalar.`);
  else if (t.ph > 7.8) n.push(`pH ${fmt(t.ph, 1)}: alcalino; vigilar disponibilidad de P, Fe, Zn y Mn.`);
  if (t.cec < 10) n.push(`CIC ${fmt(t.cec, 1)} cmol(+)/kg: baja retención de nutrientes; fraccionar la fertilización.`);
  if (t.om < 2) n.push(`MO ${fmt(t.om, 1)} %: baja; conviene aportar materia orgánica y coberturas.`);
  if (t.clay >= 40) n.push('Arcilla ≥ 40 %: riesgo de compactación y encharcamiento; evitar labranza con suelo húmedo.');
  if (t.sand >= 70) n.push('Arena ≥ 70 %: drena rápido y retiene poca agua; riegos cortos y frecuentes.');
  if (t.ksat < 5) n.push(`Ksat ≈ ${fmt(t.ksat, 1)} mm/h: infiltración lenta; limitar la lámina por riego para evitar escorrentía.`);
  if (!n.length) n.push('Sin limitaciones marcadas en el modelo global; confirmar con muestreo de laboratorio.');
  return n;
}

export async function soilLot({ pid, lid }) {
  const l = get(lid); if (!l) return { title: 'Suelo', html: empty('Lote no encontrado.') };
  const pts = lotPts(l);
  return {
    title: 'Suelo · ' + (l.name || 'Lote'), back: `#/p/${pid}/e/lot/${lid}`,
    html: `<p class="muted">Propiedades estimadas por ISRIC SoilGrids 2.0 (modelo global de 250 m, 0–100 cm). Sirve para conocer el suelo antes de muestrear y planificar riego y carbono; <b>no reemplaza el análisis de laboratorio</b> (NTC 5350 y NTC 5403 para pH y carbono orgánico). Necesita internet una vez; después queda guardado en el teléfono.</p>
<div class="grid3"><label class="fld"><span>Profundidad de raíces</span><input data-root type="number" inputmode="decimal" value="60" min="5" max="100"><small>cm</small></label>
<label class="fld"><span>Agotamiento permitido p (FAO-56)</span><input data-p type="number" inputmode="decimal" value="0.5" step="0.05" min="0.1" max="0.9"></label></div>
<div class="btns"><button class="btn primary" data-q ${pts.length < 3 ? 'disabled' : ''}>🌍 Consultar SoilGrids</button><button class="btn" data-csv>⬇️ CSV</button></div>
${pts.length < 3 ? empty('Dibuja el borde del lote para consultar su suelo.') : ''}<div data-out></div>`,
    mount(root) {
      const out = root.querySelector('[data-out]');
      const draw = () => {
        const s = soilRecord(lid);
        if (!s) { out.innerHTML = pts.length >= 3 ? empty('Aún no hay datos de suelo para este lote. Pulsa «Consultar SoilGrids».') : ''; return; }
        const rootCm = Math.max(5, Math.min(100, num(root.querySelector('[data-root]').value) || 60)), p = Math.max(0.1, Math.min(0.9, num(root.querySelector('[data-p]').value) || 0.5));
        const a = analyzeSoil(JSON.parse(s.layersJSON || '{}'), rootCm, p), t = a.t30;
        const labs = list('soil', pid).filter((x) => x.lotID === lid);
        const avg = (k) => { const v = labs.map((x) => x[k]).filter((x) => x > 0); return v.length ? v.reduce((q, x) => q + x, 0) / v.length : NaN; };
        out.innerHTML = `<p class="muted">Punto consultado: ${fmt(s.latitude, 5)}, ${fmt(s.longitude, 5)} · ${dateStr(s.fetchedAt)}</p>
<div class="kpis k4">${kpi('Textura 0–30 cm', esc(t.tex || '—'), `Ar ${fmt0(t.sand)} · L ${fmt0(t.silt)} · Arc ${fmt0(t.clay)} %`)}${kpi('pH (H₂O)', fmt(t.ph, 1), esc(pHClass(t.ph)))}${kpi('Materia orgánica', fmt(t.om, 1) + ' %', 'COS × 1,724')}${kpi('CIC', fmt(t.cec, 1), 'cmol(+)/kg')}</div>
<div class="kpis k4">${kpi('Agua útil (ATD)', fmt0(a.taw) + ' mm', `en ${fmt0(a.rootUsed)} cm de raíces`)}${kpi('Fácilmente aprovechable', fmt0(a.raw) + ' mm', `AFA = p·ATD, p = ${fmt(p, 2)}`)}${kpi('Carbono 0–30 cm', fmt(a.soc30, 1) + ' t C/ha', fmt(a.co2e30, 0) + ' t CO₂e/ha')}${kpi('Ksat 0–30 cm', fmt(t.ksat, 1) + ' mm/h', 'Saxton y Rawls')}</div>
<h3>Por profundidad</h3><div style="overflow:auto"><table class="tbl"><tr><th>Prof.</th><th>Arena %</th><th>Limo %</th><th>Arcilla %</th><th>Textura</th><th>pH</th><th>COS g/kg</th><th>N g/kg</th><th>CIC</th><th>Da g/cm³</th><th>Frag. %</th><th>CC</th><th>PMP</th><th>Ksat mm/h</th></tr>
${a.rows.map((r) => r.ok ? `<tr><td>${r.depth}</td><td>${fmt0(r.sand)}</td><td>${fmt0(r.silt)}</td><td>${fmt0(r.clay)}</td><td>${esc(r.tex)}</td><td>${fmt(r.phh2o, 1)}</td><td>${fmt(r.soc, 1)}</td><td>${fmt(r.nitrogen, 2)}</td><td>${fmt(r.cec, 1)}</td><td>${fmt(r.bdod, 2)}</td><td>${fmt0(r.cfvo)}</td><td>${fmt(r.fc, 3)}</td><td>${fmt(r.pwp, 3)}</td><td>${fmt(r.ksat, 1)}</td></tr>` : `<tr><td>${r.depth}</td><td colspan="13" class="muted">Sin dato</td></tr>`).join('')}</table></div>
<p class="muted">CC y PMP en m³/m³ (−33 y −1500 kPa). ATD = Σ (CC − PMP) × espesor × (1 − fragmentos). COS 0–30 cm = Σ COS × Da × espesor × (1 − fragmentos) × 0,1; CO₂e = C × 44/12.</p>
<h3>Lectura rápida</h3><ul>${soilAdvice(a).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
<h3>Comparación con tus análisis de laboratorio</h3>${labs.length ? `<table class="tbl"><tr><th></th><th>SoilGrids 0–30 cm</th><th>Laboratorio (${labs.length} muestra${labs.length > 1 ? 's' : ''})</th></tr>
<tr><td>pH</td><td>${fmt(t.ph, 1)}</td><td>${fmt(avg('pH'), 1)}</td></tr><tr><td>MO %</td><td>${fmt(t.om, 1)}</td><td>${fmt(avg('organicMatterPct'), 1)}</td></tr><tr><td>CIC cmol(+)/kg</td><td>${fmt(t.cec, 1)}</td><td>${fmt(avg('cecCmol'), 1)}</td></tr><tr><td>Da g/cm³</td><td>${fmt(t.bd, 2)}</td><td>${fmt(avg('bulkDensity'), 2)}</td></tr></table><p class="muted">Si difieren mucho, manda el laboratorio: el modelo global promedia 250 m y no conoce encalados ni abonos recientes.</p>` : empty(`Sin muestras de laboratorio en este lote. <a href="#/p/${pid}/e/soil/nuevo">Registrar una</a>.`)}`;
      };
      draw();
      root.querySelector('[data-root]').addEventListener('input', draw); root.querySelector('[data-p]').addEventListener('input', draw);
      on(root, '[data-q]', 'click', async (e, b) => {
        b.disabled = true; const old = b.textContent;
        try {
          let hit = null, tries = 0;
          for (const q of queryPoints(pts).slice(0, 3)) { // máx. 3 consultas: el servicio permite 5 por minuto
            b.textContent = `Consultando… (${++tries})`;
            const layers = await soilGrids(q.lat, q.lon);
            if (SG_DEPTHS.some((d) => valid(layers[d]))) { hit = { q, layers }; break; }
          }
          if (!hit) throw new Error('SoilGrids no tiene datos en este lote (zona urbana, agua o roca en el modelo).');
          const s = soilRecord(lid) || { ...defaults('soilgrid', pid), lotID: lid };
          Object.assign(s, { latitude: hit.q.lat, longitude: hit.q.lon, layersJSON: JSON.stringify(hit.layers), fetchedAt: new Date().toISOString() });
          await save(s); toast('Suelo guardado: disponible sin conexión.'); draw();
        } catch (err) { toast(err.message); }
        finally { b.disabled = pts.length < 3; b.textContent = old; }
      });
      on(root, '[data-csv]', 'click', () => {
        const s = soilRecord(lid); if (!s) return toast('Primero consulta SoilGrids.');
        const a = analyzeSoil(JSON.parse(s.layersJSON || '{}'));
        const H = ['profundidad', 'arena_pct', 'limo_pct', 'arcilla_pct', 'textura', 'pH_H2O', 'cos_g_kg', 'mo_pct', 'n_g_kg', 'cic_cmol_kg', 'da_g_cm3', 'fragmentos_pct', 'cc_m3m3', 'pmp_m3m3', 'ksat_mm_h'];
        const rows = a.rows.filter((r) => r.ok).map((r) => [r.depth, r.sand, r.silt, r.clay, r.tex, r.phh2o, r.soc, +r.om.toFixed(2), r.nitrogen, r.cec, r.bdod, r.cfvo, +r.fc.toFixed(3), +r.pwp.toFixed(3), +r.ksat.toFixed(1)]);
        download(`suelo_${(l.name || 'lote').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\W+/g, '_')}.csv`, toCSV([H, ...rows]), 'text/csv;charset=utf-8');
      });
    },
  };
}
