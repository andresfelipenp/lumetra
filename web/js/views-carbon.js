// Proyecto de carbono con MRV (monitoreo, reporte y verificación) para plantaciones, SAF y restauración:
// estratos, parcelas permanentes (con árboles de campo, iPhone LiDAR o UAV-LiDAR), monitoreos con instantánea,
// incertidumbre al 90 %, línea base, fugas, reserva de no permanencia y créditos por período.
// Estándares: Verra VCS VM0047, Cercarbono, ICR, BioCarbon; registro nacional RENARE (Res. 1447 de 2018 de MinAmbiente).
import { esc, fmt, fmt0, dateStr, toast, list, get, save, remove, defaults, getGPS, kv } from './core.js';
import { kpi, empty, on, lineChart, confirmBox } from './ui.js';
import { makeMap, locateControl } from './maps.js';
import * as C from './carbon.js';
import { lotsOf, lotName, lotPolys, fld, lotFld, readInto, photoBlock, photoMount, approvalTag, approvalBar, approvalMount, canManage, canEdit, fmtD } from './views-kit.js';

export const cprojectOf = (pid) => list('cproject', pid).sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''))[0] || null;
const strataOf = (cp) => { try { return JSON.parse(cp?.strataJSON || '[]'); } catch { return []; } };
const plotsOf = (pid) => list('cplot', pid).sort((a, b) => String(a.code).localeCompare(String(b.code), 'es', { numeric: true }));
const monsOf = (pid) => list('cmonitor', pid).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
/** Área de cada estrato: la escrita o la suma de sus lotes. */
export function strataAreas(cp) { return strataOf(cp).map((s) => ({ ...s, areaHa: s.areaHa > 0 ? s.areaHa : (s.lotIDs || []).reduce((a, id) => a + (get(id)?.areaHa || 0), 0) })); }

/** Instantánea del inventario actual: stock por parcela con los árboles de hoy. */
export function snapshot(pid) {
  const trees = list('tree', pid);
  return plotsOf(pid).map((p) => { const s = C.plotStock(p, trees); return { id: p.id, code: p.code, stratum: p.stratum, tHa: +s.tHa.toFixed(4), n: s.n, co2Kg: +s.co2Kg.toFixed(2), areaM2: +s.areaM2.toFixed(2) }; });
}
/** Resultados de todos los monitoreos, en orden, cada uno contra la línea base y el anterior. */
export function carbonSeries(pid) {
  const cp = cprojectOf(pid); if (!cp) return [];
  const strata = strataAreas(cp), ms = monsOf(pid), base = ms.find((m) => m.isBaseline) || ms[0];
  const snap0 = base ? { date: base.date, plots: JSON.parse(base.plotsJSON || '[]') } : null;
  let prevCR = 0, prevDate = base?.date || '';
  return ms.map((m) => {
    const snap = { date: m.date, plots: JSON.parse(m.plotsJSON || '[]') };
    const isBase = m.id === base?.id;
    const r = C.evaluateMonitoring({ cp, strata, snap, snap0: isBase ? null : snap0, prevCR, prevDate });
    if (isBase) { r.dC = 0; r.crNow = 0; r.cr = 0; r.issuable = 0; r.buffer = 0; r.unc = 0; }
    const out = { m, r, isBase };
    if (!isBase) { prevCR = r.crNow; prevDate = m.date; }
    return out;
  });
}

const RENARE = [
  ['renare', 'Iniciativa inscrita en RENARE (fase de factibilidad → formulación → implementación)'],
  ['tenencia', 'Tenencia de la tierra y consentimiento de propietarios documentados'],
  ['limites', 'Límites del proyecto en SIG (polígonos de lotes y estratos) con exactitud conocida'],
  ['elegib', 'Elegibilidad del área: sin bosque 10 años antes (ARR) demostrada con imágenes'],
  ['adicion', 'Adicionalidad y línea base / benchmark sustentados'],
  ['metod', 'Metodología y versión vigente declaradas; ecuaciones alométricas y factores citados'],
  ['parcelas', 'Plan de monitoreo: parcelas permanentes marcadas, georreferenciadas y con fotos'],
  ['qaqc', 'QA/QC: remedición del 10 % de parcelas por un segundo equipo (Protocolo tesis)'],
  ['riesgo', 'Análisis de riesgo de no permanencia (reserva / buffer) calculado'],
  ['doble', 'Sin doble contabilidad: reducciones reportadas a RENARE y retiradas al usarse'],
  ['ovv', 'Validación y verificación por un OVV acreditado ante ONAC (NTC-ISO 14064-3 / ISO 14065)'],
  ['social', 'Salvaguardas sociales y ambientales; distribución de beneficios acordada'],
];

// =====================================================================
export async function carbonHome({ pid }) {
  const cp = cprojectOf(pid);
  if (!cp) return {
    title: '🌍 Proyecto de carbono', back: `#/p/${pid}`,
    html: `<div class="panel"><p class="lead">Convierte tus mediciones de árboles (cinta, clinómetro, iPhone LiDAR o dron LiDAR) en un inventario de carbono con incertidumbre y créditos estimados.</p>
<ol class="muted"><li>Define el estándar (Verra VM0047, Cercarbono, ICR, BioCarbon o inventario propio) y los estratos.</li><li>Crea las parcelas permanentes con GPS y mide sus árboles (o deja que los árboles LiDAR caigan solos dentro del radio).</li><li>Cierra el primer monitoreo (línea base t₀). En cada remedición, cierra otro: la app calcula el cambio de stock, la deducción por incertidumbre y los créditos del período.</li></ol>
<button class="btn primary wide" data-new>＋ Crear proyecto de carbono</button></div>`,
    mount(root) { on(root, '[data-new]', 'click', async () => { const c = defaults('cproject', pid); c.name = (get(pid)?.name || 'Proyecto') + ' · carbono'; c.strataJSON = JSON.stringify([{ name: 'Estrato 1', areaHa: 0, lotIDs: lotsOf(pid).map((l) => l.id) }]); await save(c); location.hash = `#/p/${pid}/carbono/config`; }); },
  };
  const M = C.METHODS[cp.method] || C.METHODS.VM0047, strata = strataAreas(cp), plots = plotsOf(pid), trees = list('tree', pid);
  const snap = snapshot(pid), vals = Object.fromEntries(strata.map((s) => [s.name, snap.filter((p) => p.stratum === s.name && p.n > 0).map((p) => p.tHa)]));
  const est = C.stratified(strata, vals, cp.confidence || 90), series = carbonSeries(pid), last = series[series.length - 1];
  const totIss = series.reduce((a, x) => a + (x.r.issuable || 0), 0), totBuf = series.reduce((a, x) => a + (x.r.buffer || 0), 0);
  const cvPool = est.rows.filter((r) => r.n > 1).map((r) => r.cv), cv = cvPool.length ? Math.max(...cvPool) : 0;
  const need = cv ? C.plotsNeeded(cv, cp.allowablePct || 10, cp.confidence || 90) : 0;
  const ck = JSON.parse(cp.checklistJSON || '{}'), done = RENARE.filter(([k]) => ck[k]).length;
  const unassigned = strata.length && plots.filter((p) => !strata.some((s) => s.name === p.stratum)).length;
  return {
    title: '🌍 Carbono · MRV', back: `#/p/${pid}`,
    html: `<div class="projbar slim"><div><small>${esc(M.name)}</small><b>${esc(cp.name || 'Proyecto de carbono')}</b>${cp.client ? `<small>Cliente: ${esc(cp.client)}</small>` : ''}</div><a class="btn" href="#/p/${pid}/carbono/config">⚙️ Configurar</a></div>
<div class="kpis">${kpi('Área', fmt(est.areaHa, 2) + ' ha', `${strata.length} estrato${strata.length === 1 ? '' : 's'}`)}${kpi('Parcelas', fmt0(plots.length), `${fmt0(snap.filter((p) => p.n).length)} con árboles`)}
${kpi('Stock actual', fmt(est.total, 1) + ' t CO₂e', `${fmt(est.meanHa, 1)} t/ha`)}${kpi('Incertidumbre', Number.isFinite(est.unc) ? fmt(est.unc, 1) + ' %' : '—', `${cp.confidence || 90} % confianza · meta ≤ ${cp.allowablePct || 10} %`)}
${kpi('Créditos emitibles', fmt(totIss, 1) + ' t CO₂e', totBuf ? `reserva ${fmt(totBuf, 1)} t` : 'acumulado')}${cp.priceUSD ? kpi('Valor estimado', 'US$ ' + fmt0(totIss * cp.priceUSD), `a US$ ${fmt(cp.priceUSD, 1)}/t`) : ''}</div>
${Number.isFinite(est.unc) && est.unc > (cp.allowablePct || 10) ? `<div class="alertbar">⚠️ La incertidumbre (${fmt(est.unc, 1)} %) supera el ${cp.allowablePct || 10} %: se descontará de los créditos. ${need ? `Con el CV actual (${fmt0(cv)} %) se necesitan ≈ ${need} parcelas por estrato.` : ''}</div>` : ''}
${unassigned ? `<div class="alertbar">⚠️ ${unassigned} parcela(s) con un estrato que no existe: corrígelas para que cuenten.</div>` : ''}
<div class="map" data-map></div>
<div class="toolbar"><button class="btn primary" data-plot>📍 Parcela aquí (GPS)</button><button class="btn" data-plot-nogps>＋ Parcela sin GPS</button><button class="btn" data-close>📸 Cerrar monitoreo</button></div>
<div class="toolbar"><a class="btn" href="#/p/${pid}/reporte/carbono">📄 Informe PDF</a><a class="btn" href="#/p/${pid}/excel?k=carbono">📊 Excel</a><a class="btn" href="#/p/${pid}/protocolo">📋 Protocolo y QA/QC</a></div>

<div class="panel"><h3>Estratos (estimación con el inventario de hoy)</h3><div class="tblwrap"><table class="tbl"><tr><th>Estrato</th><th>Área ha</th><th>n</th><th>Media t CO₂e/ha</th><th>CV %</th><th>±${cp.confidence || 90} %</th><th>Total t CO₂e</th></tr>
${est.rows.map((r) => `<tr><td>${esc(r.name)}</td><td>${fmt(r.areaHa, 2)}</td><td>${r.n}</td><td>${fmt(r.mean, 2)}</td><td>${r.n > 1 ? fmt(r.cv, 1) : '—'}</td><td>${Number.isFinite(r.unc) ? fmt(r.unc, 1) + ' %' : '—'}</td><td>${fmt(r.total, 1)}</td></tr>`).join('')}
<tr><th>Proyecto</th><th>${fmt(est.areaHa, 2)}</th><th>${est.n}</th><th>${fmt(est.meanHa, 2)}</th><th></th><th>${Number.isFinite(est.unc) ? fmt(est.unc, 1) + ' %' : '—'}</th><th>${fmt(est.total, 1)}</th></tr></table></div>
<p class="muted">yᵢ = Σ CO₂ de los árboles de la parcela × 10 000 / área (m²) / 1000. Total = Σ Aₕ·ȳₕ; SE = √Σ Aₕ²·SEₕ²; t de Student con gl de Satterthwaite (${Number.isFinite(est.df) ? fmt(est.df, 1) : '—'} gl). Solo cuentan las parcelas con árboles. CO₂ de cada árbol = AGB·(1 + R:S)·FC·44/12.</p>
${need ? `<p class="muted">Parcelas necesarias para ±${cp.allowablePct || 10} % con CV ${fmt0(cv)} %: n = (t·CV/E)² ≈ <b>${need}</b> por estrato. ${strata.length > 1 ? 'Asignación de Neyman para ' + need * strata.length + ': ' + C.neyman(est.rows.map((r) => ({ name: r.name, areaHa: r.areaHa, sd: r.sd })), need * strata.length).map((x) => `${esc(x.name)} ${x.n}`).join(', ') : ''}</p>` : ''}</div>

<div class="panel"><h3>Monitoreos y créditos</h3>${series.length ? `<div class="tblwrap"><table class="tbl"><tr><th>Fecha</th><th>Monitoreo</th><th>Stock t CO₂e</th><th>ΔC t CO₂e</th><th>Deducción incert.</th><th>Remociones período</th><th>Reserva</th><th>Emitibles</th><th>Revisión</th></tr>
${series.map(({ m, r, isBase }) => `<tr><td><a href="#/p/${pid}/monitoreo/${m.id}">${dateStr(m.date)}</a></td><td>${esc(m.label || (isBase ? 't₀ línea base' : 'Monitoreo'))}</td><td>${fmt(r.now.total, 1)}</td><td>${isBase ? '—' : fmt(r.dC, 1)}</td><td>${isBase ? '—' : fmt(r.unc * 100, 1) + ' %'}</td><td>${isBase ? '—' : fmt(r.cr, 1)}</td><td>${isBase ? '—' : fmt(r.buffer, 1)}</td><td><b>${isBase ? '—' : fmt(r.issuable, 1)}</b></td><td>${approvalTag(m.approval)}</td></tr>`).join('')}</table></div>
${series.length > 1 ? lineChart([{ name: 'Stock', color: '#30d158', dots: true, pts: series.map((x) => [Date.parse(x.m.date), x.r.now.total]) }], { yLabel: 't CO₂e', xFmt: (x) => new Date(x).toLocaleDateString('es-CO', { month: 'short', year: '2-digit' }) }) : ''}` : empty('Aún no hay monitoreos. Cuando tengas las parcelas medidas, toca «Cerrar monitoreo» para fijar la línea base t₀.')}
<p class="muted">${esc(M.note)} UNCₜ = MIN(100 %, MAX(0, T·√(SE₀² + SEₜ² − 2ρ·SE₀·SEₜ)/ΔC − ${cp.allowablePct || 10} %)); CRₜ = MIN(ΔC, ΔC·(1 − PB))·(1 − UNCₜ) − PE − LK − línea base. Emitibles = remociones del período × (1 − ${fmt(cp.bufferPct ?? M.buffer, 0)} % reserva).</p></div>

<div class="panel"><h3>Parcelas permanentes</h3>${plots.length ? `<div class="list">${plots.map((p) => { const s = snap.find((x) => x.id === p.id); return `<a class="item" href="#/p/${pid}/parcela/${p.id}"><b>${esc(p.code || 'Parcela')} · ${esc(p.stratum || 'sin estrato')}</b><small>${fmt0(s?.n || 0)} árboles · ${fmt(s?.tHa || 0, 1)} t CO₂e/ha · ${p.shape === 'rect' ? `${fmt(p.sideAM, 0)}×${fmt(p.sideBM, 0)} m` : `r ${fmt(p.radiusM, 2)} m`} · ${fmt0(C.plotArea(p))} m²${p.latitude ? '' : ' · sin GPS'}</small></a>`; }).join('')}</div>` : empty('Crea parcelas: circulares de 12,62 m de radio (500 m²) o rectangulares de 20 × 25 m son comunes en SAF.')}</div>

<div class="panel"><h3>Requisitos MRV y RENARE (${done}/${RENARE.length})</h3><p class="muted">Res. 1447 de 2018 de MinAmbiente (MRV de mitigación y RENARE), modificada por la Res. 831 de 2020; RENARE lo administra MinAmbiente (Res. 418 de 2024). Verifica siempre la versión vigente de la norma y del estándar.</p>
${RENARE.map(([k, t]) => `<label class="row check"><input type="checkbox" data-ck="${k}" ${ck[k] ? 'checked' : ''} ${canManage(pid) ? '' : 'disabled'}> <span>${esc(t)}</span></label>`).join('')}</div>`,
    mount(root) {
      const map = makeMap(root.querySelector('[data-map]')); locateControl(map);
      const g = L.featureGroup().addTo(map), col = ['#30d158', '#0a84ff', '#ff9f0a', '#bf5af2', '#ff375f', '#64d2ff'];
      strata.forEach((s, i) => (s.lotIDs || []).forEach((id) => { const p = lotPolys(get(id)); if (p.length >= 3) L.polygon(p, { color: col[i % col.length], weight: 2, fillOpacity: 0.15 }).bindTooltip(`${s.name} · ${lotName(id)}`).addTo(g); }));
      plots.filter((p) => p.latitude).forEach((p) => {
        const s = snap.find((x) => x.id === p.id), si = Math.max(0, strata.findIndex((x) => x.name === p.stratum));
        const lyr = p.shape === 'rect' ? L.circleMarker([p.latitude, p.longitude], { radius: 7 }) : L.circle([p.latitude, p.longitude], { radius: p.radiusM || 1 });
        lyr.setStyle({ color: '#fff', weight: 2, fillColor: col[si % col.length], fillOpacity: 0.7 }).bindPopup(`<b>${esc(p.code)}</b><br>${fmt0(s?.n || 0)} árboles · ${fmt(s?.tHa || 0, 1)} t CO₂e/ha<br><a href="#/p/${pid}/parcela/${p.id}">Abrir</a>`).addTo(g);
      });
      trees.filter((t) => t.latitude).slice(0, 3000).forEach((t) => L.circleMarker([t.latitude, t.longitude], { radius: 2, color: t.source === 'UAV-LiDAR' ? '#64d2ff' : '#ffd60a', weight: 1 }).addTo(g));
      setTimeout(() => { map.invalidateSize(); if (g.getLayers().length) map.fitBounds(g.getBounds().pad(0.15)); }, 150);
      const newPlot = async (gps) => {
        if (!canEdit(pid)) return toast('Tu rol es de solo lectura.');
        const p = defaults('cplot', pid); p.code = 'P' + String(plots.length + 1).padStart(2, '0'); p.stratum = strata[0]?.name || '';
        if (gps) { toast('📍 Tomando GPS…'); try { const g2 = await getGPS(15000); Object.assign(p, { latitude: g2.lat, longitude: g2.lon, accuracyM: g2.acc || 0 }); const si = strata.find((s) => (s.lotIDs || []).some((id) => inPoly([g2.lat, g2.lon], lotPolys(get(id))))); if (si) p.stratum = si.name; p.lotID = lotsOf(pid).find((l) => inPoly([g2.lat, g2.lon], lotPolys(l)))?.id || ''; } catch (e) { toast(e.message, 4000); } }
        await save(p); location.hash = `#/p/${pid}/parcela/${p.id}`;
      };
      on(root, '[data-plot]', 'click', () => newPlot(true)); on(root, '[data-plot-nogps]', 'click', () => newPlot(false));
      on(root, '[data-close]', 'click', async () => {
        if (!canEdit(pid)) return toast('Tu rol es de solo lectura.');
        const s = snapshot(pid); if (!s.some((p) => p.n > 0)) return toast('Ninguna parcela tiene árboles todavía.');
        const first = !monsOf(pid).length;
        if (!(await confirmBox(first ? 'Se guardará el inventario de hoy como línea base t₀. Las remociones se miden contra esta fecha.' : `Se guardará el inventario de hoy (${s.filter((p) => p.n).length} parcelas) como un nuevo monitoreo.`, 'Guardar monitoreo'))) return;
        const m = defaults('cmonitor', pid); m.isBaseline = first; m.label = first ? 't₀ línea base' : `Monitoreo ${monsOf(pid).length}`; m.plotsJSON = JSON.stringify(s.filter((p) => p.n > 0));
        await save(m);
        const r = carbonSeries(pid).find((x) => x.m.id === m.id)?.r;
        if (r) { Object.assign(m, { stockT: r.now.total, dC: r.dC, uncPct: r.unc * 100, crNow: r.crNow, issuable: r.issuable, resultsJSON: JSON.stringify({ stock: r.now.total, se: r.now.se, unc: r.now.unc, dC: r.dC, rho: r.rho, ded: r.unc, cr: r.cr, buffer: r.buffer, issuable: r.issuable }) }); await save(m); }
        location.hash = `#/p/${pid}/monitoreo/${m.id}`;
      });
      on(root, '[data-ck]', 'change', async (e, i) => { const c = JSON.parse(cp.checklistJSON || '{}'); c[i.dataset.ck] = i.checked; cp.checklistJSON = JSON.stringify(c); await save(cp, { silent: true }); });
    },
  };
}
/** Punto en polígono (ray casting) con [[lat, lon]]. */
export function inPoly([y, x], poly) { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [yi, xi] = poly[i], [yj, xj] = poly[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; }

// =====================================================================
export async function carbonConfig({ pid }) {
  const cp = cprojectOf(pid); if (!cp) { location.hash = `#/p/${pid}/carbono`; return { title: 'Carbono', html: '' }; }
  const strata = strataOf(cp), lots = lotsOf(pid), M = C.METHODS[cp.method] || C.METHODS.VM0047;
  const stRow = (s, i) => `<div class="panel" data-st="${i}"><div class="frm">${fld('st_name', 'Nombre del estrato', s.name)}${fld('st_area', 'Área (vacío = suma de lotes)', s.areaHa || 0, 'num', { u: 'ha' })}</div>
<div class="chips">${lots.map((l) => `<label class="chip"><input type="checkbox" data-stlot="${l.id}" ${(s.lotIDs || []).includes(l.id) ? 'checked' : ''}> ${esc(l.name)} (${fmt(l.areaHa, 1)} ha)</label>`).join('') || '<small class="muted">Sin lotes: dibuja los lotes o escribe el área.</small>'}</div>
<button class="btn danger ghost" data-strm="${i}">Quitar estrato</button></div>`;
  return {
    title: '⚙️ Configurar carbono', back: `#/p/${pid}/carbono`,
    html: `<div class="frm">${fld('name', 'Nombre del proyecto de carbono', cp.name, 'text', { wide: true })}${fld('client', 'Cliente / propietario', cp.client)}
${fld('method', 'Estándar y metodología', cp.method, 'sel', { opts: Object.entries(C.METHODS).map(([k, v]) => [k, v.name]) })}${fld('renareID', 'ID en RENARE', cp.renareID)}${fld('standardID', 'ID en el estándar (VCS/Cercarbono/ICR)', cp.standardID)}
${fld('startDate', 'Fecha de inicio del proyecto', cp.startDate, 'date')}${fld('creditYears', 'Período de acreditación', cp.creditYears, 'num', { u: 'años' })}</div>
<h3 class="sec">Parámetros de cálculo</h3><div class="frm">${fld('confidence', 'Nivel de confianza', cp.confidence, 'sel', { opts: [[90, '90 %'], [95, '95 %']] })}${fld('allowablePct', 'Incertidumbre admisible', cp.allowablePct, 'num', { u: '%', h: 'VM0047: 10 % al 90 %' })}
${fld('bufferPct', 'Reserva de no permanencia (buffer)', cp.bufferPct, 'num', { u: '%', h: 'Herramienta AFOLU de riesgo del estándar; Verra mínimo 10 %', zero: true })}
${M.pb ? fld('pbPct', 'Benchmark de desempeño (PB)', cp.pbPct, 'num', { u: '%', h: 'VM0047 enfoque por área (ec. 32)', zero: true }) : ''}
${fld('baselineT', 'Remociones de línea base acumuladas', cp.baselineT, 'num', { u: 't CO₂e', zero: true })}${fld('leakagePct', 'Fugas', cp.leakagePct, 'num', { u: '% de ΔC', zero: true })}${fld('leakageT', 'Fugas fijas', cp.leakageT, 'num', { u: 't CO₂e', zero: true })}
${fld('projEmissionsT', 'Emisiones del proyecto (quemas, fertilizante N)', cp.projEmissionsT, 'num', { u: 't CO₂e', zero: true })}${fld('priceUSD', 'Precio esperado del crédito', cp.priceUSD, 'num', { u: 'US$/t', zero: true })}
${fld('permanentPlots', 'Parcelas permanentes (usa la correlación ρ entre mediciones)', cp.permanentPlots, 'bool')}</div>
<h3 class="sec">Estratos</h3><div data-strata>${strata.map(stRow).join('')}</div><button class="btn" data-stadd>＋ Estrato</button>
${fld('notes', 'Notas (fuentes de ecuaciones, densidad de madera, supuestos)', cp.notes, 'area', { wide: true })}
<div class="toolbar"><button class="btn primary" data-save>Guardar</button><button class="btn danger ghost" data-del>Eliminar proyecto de carbono</button></div>`,
    mount(root) {
      const collect = () => [...root.querySelectorAll('[data-st]')].map((b) => ({ name: b.querySelector('[data-k="st_name"]').value.trim() || 'Estrato', areaHa: +String(b.querySelector('[data-k="st_area"]').value).replace(',', '.') || 0, lotIDs: [...b.querySelectorAll('[data-stlot]:checked')].map((x) => x.dataset.stlot) }));
      const persist = async () => {
        [...root.querySelectorAll('[data-k]')].filter((i) => !i.closest('[data-st]')).forEach((i) => {
          const k = i.dataset.k;
          cp[k] = i.type === 'checkbox' ? i.checked : i.type === 'date' ? (i.value ? new Date(i.value + 'T12:00:00').toISOString() : '') : i.hasAttribute('data-num') || k === 'confidence' ? +String(i.value).replace(',', '.') || 0 : i.value.trim();
        });
        const before = strataOf(cp), after = collect();
        // si se renombró un estrato, sus parcelas lo siguen
        for (const [i, o] of before.entries()) { const n = after[i]; if (n && o.name !== n.name) for (const pl of plotsOf(pid).filter((x) => x.stratum === o.name)) { pl.stratum = n.name; await save(pl, { silent: true }); } }
        cp.strataJSON = JSON.stringify(after); await save(cp);
      };
      on(root, '[data-stadd]', 'click', async () => { await persist(); const s = strataOf(cp); s.push({ name: 'Estrato ' + (s.length + 1), areaHa: 0, lotIDs: [] }); cp.strataJSON = JSON.stringify(s); await save(cp); location.reload(); });
      on(root, '[data-strm]', 'click', async (e, b) => { await persist(); const s = strataOf(cp); s.splice(+b.dataset.strm, 1); cp.strataJSON = JSON.stringify(s); await save(cp); location.reload(); });
      on(root, '[data-save]', 'click', async () => { if (!canManage(pid)) return toast('Solo el dueño o un administrador cambia la configuración.'); await persist(); toast('Guardado'); location.hash = `#/p/${pid}/carbono`; });
      on(root, '[data-del]', 'click', async () => { if (await confirmBox('¿Eliminar el proyecto de carbono? Las parcelas y monitoreos quedan ocultos.')) { await remove(cp); location.hash = `#/p/${pid}`; } });
    },
  };
}

// =====================================================================
export async function plotDetail({ pid, rid }) {
  const p = get(rid); if (!p) return { title: 'Parcela', back: `#/p/${pid}/carbono`, html: empty('Parcela no encontrada.') };
  const cp = cprojectOf(pid), strata = strataOf(cp), trees = list('tree', pid), ts = C.treesInPlot(p, trees), s = C.plotStock(p, trees);
  const hist = monsOf(pid).map((m) => ({ m, v: JSON.parse(m.plotsJSON || '[]').find((x) => x.id === p.id) })).filter((x) => x.v);
  return {
    title: '📍 Parcela ' + (p.code || ''), back: `#/p/${pid}/carbono`,
    html: `<div class="kpis">${kpi('Árboles', fmt0(s.n), `${fmt0(s.density)} árboles/ha`)}${kpi('CO₂ en la parcela', fmt(s.co2Kg / 1000, 3) + ' t')}${kpi('Stock', fmt(s.tHa, 2) + ' t CO₂e/ha')}${kpi('Área', fmt0(s.areaM2) + ' m²')}</div>
<div class="frm">${fld('code', 'Código', p.code)}${fld('stratum', 'Estrato', p.stratum, 'sel', { opts: [['', '—'], ...strata.map((x) => x.name)] })}${lotFld(pid, p.lotID)}
${fld('shape', 'Forma', p.shape, 'sel', { opts: [['circ', 'Circular'], ['rect', 'Rectangular']] })}${fld('radiusM', 'Radio (circular)', p.radiusM, 'num', { u: 'm', h: '12,62 m = 500 m²; 17,84 m = 1000 m² (horizontal: corrige por pendiente)' })}
${fld('sideAM', 'Lado A (rectangular)', p.sideAM, 'num', { u: 'm' })}${fld('sideBM', 'Lado B (rectangular)', p.sideBM, 'num', { u: 'm' })}${fld('slopePct', 'Pendiente', p.slopePct, 'num', { u: '%', zero: true })}
${fld('notes', 'Notas (marcación, acceso, estaca)', p.notes, 'area', { wide: true })}</div>
<p class="muted">📍 ${p.latitude ? `${fmt(p.latitude, 6)}, ${fmt(p.longitude, 6)} (±${fmt0(p.accuracyM)} m)` : 'Sin GPS'} <button class="btn" data-gps>Tomar GPS aquí (centro)</button>${p.latitude ? ` <a class="btn" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${p.latitude},${p.longitude}">🧭 Cómo llegar</a>` : ''}</p>
${p.slopePct > 10 && p.shape !== 'rect' ? `<p class="muted">Con ${fmt0(p.slopePct)} % de pendiente, el radio en el terreno para 500 m² horizontales es ${fmt(12.62 / Math.sqrt(Math.cos(Math.atan(p.slopePct / 100))), 2)} m.</p>` : ''}
${photoBlock(p, 'Foto de la parcela')}
<div class="toolbar"><button class="btn primary" data-save>Guardar</button><button class="btn" data-tree>🌳 ＋ Árbol en esta parcela</button><a class="btn" href="#/p/${pid}/nativa/arbol">📏 Medir con LiDAR</a><button class="btn danger ghost" data-del>Eliminar</button></div>
<div class="panel"><h3>Árboles (${ts.length})</h3>${ts.length ? `<div class="tblwrap"><table class="tbl"><tr><th>Código</th><th>DAP cm</th><th>Altura m</th><th>CO₂ kg</th><th>Fuente</th></tr>${ts.map((t) => `<tr><td><a href="#/p/${pid}/e/tree/${t.id}">${esc(t.code || '#' + t.treeNumber)}</a></td><td>${fmt(t.dbhCm, 1)}</td><td>${fmt(t.heightClinoM || t.heightM, 1)}</td><td>${fmt(t.co2Kg, 1)}</td><td>${esc(t.source)}${t.plotID ? '' : ' (GPS)'}</td></tr>`).join('')}</table></div>` : empty('Sin árboles. Agrégalos aquí o mide con LiDAR: los que tengan GPS dentro del radio entran solos.')}</div>
${hist.length ? `<div class="panel"><h3>Historial de la parcela</h3><table class="tbl"><tr><th>Fecha</th><th>Árboles</th><th>t CO₂e/ha</th></tr>${hist.map(({ m, v }) => `<tr><td>${dateStr(m.date)}</td><td>${v.n}</td><td>${fmt(v.tHa, 2)}</td></tr>`).join('')}</table></div>` : ''}`,
    async mount(root) {
      const rd = () => readInto(root, p);
      photoMount(root, p, 'parcelas', rd);
      on(root, '[data-gps]', 'click', async () => { try { const g = await getGPS(15000); rd(); Object.assign(p, { latitude: g.lat, longitude: g.lon, accuracyM: g.acc || 0 }); await save(p); location.reload(); } catch (e) { toast(e.message, 4000); } });
      on(root, '[data-save]', 'click', async () => { rd(); await save(p); toast('Parcela guardada'); location.hash = `#/p/${pid}/carbono`; });
      on(root, '[data-tree]', 'click', async () => {
        rd(); await save(p, { silent: true });
        const t = defaults('tree', pid); t.plotID = p.id; t.lotID = p.lotID; t.treeNumber = ts.length + 1; t.code = `${p.code}-${String(ts.length + 1).padStart(3, '0')}`; t.inSample = true;
        const prev = ts[ts.length - 1]; if (prev) Object.assign(t, { species: prev.species, woodDensity: prev.woodDensity, rootShoot: prev.rootShoot, carbonFraction: prev.carbonFraction, equation: prev.equation, coefA: prev.coefA, coefB: prev.coefB });
        try { const g = await getGPS(6000); t.latitude = g.lat; t.longitude = g.lon; } catch {}
        await save(t); location.hash = `#/p/${pid}/e/tree/${t.id}`;
      });
      on(root, '[data-del]', 'click', async () => { if (await confirmBox('¿Eliminar esta parcela? Sus árboles se conservan.')) { await remove(p); location.hash = `#/p/${pid}/carbono`; } });
    },
  };
}

// =====================================================================
export async function monitorDetail({ pid, rid }) {
  const m = get(rid); if (!m) return { title: 'Monitoreo', back: `#/p/${pid}/carbono`, html: empty('Monitoreo no encontrado.') };
  const s = carbonSeries(pid).find((x) => x.m.id === rid), r = s?.r, plots = JSON.parse(m.plotsJSON || '[]'), cp = cprojectOf(pid);
  return {
    title: '📸 ' + (m.label || 'Monitoreo') + ' · ' + dateStr(m.date), back: `#/p/${pid}/carbono`,
    html: r ? `<div class="kpis">${kpi('Stock', fmt(r.now.total, 1) + ' t CO₂e', `±${fmt(r.now.unc, 1)} % (${cp?.confidence || 90} %)`)}${s.isBase ? kpi('Tipo', 'Línea base t₀') : kpi('Cambio ΔC', fmt(r.dC, 1) + ' t CO₂e', `ρ = ${fmt(r.rho, 2)} · ${r.pairs} pares`) + kpi('Deducción por incertidumbre', fmt(r.unc * 100, 1) + ' %', `T = ${fmt(r.T, 3)}`) + kpi('Remociones del período', fmt(r.cr, 1) + ' t CO₂e', `${fmt(r.perYear, 1)} t/año`) + kpi('Emitibles', fmt(r.issuable, 1) + ' t CO₂e', `reserva ${fmt(r.buffer, 1)} t`)}</div>
<div class="panel"><h3>Por estrato</h3><table class="tbl"><tr><th>Estrato</th><th>n</th><th>Media t/ha</th><th>SE</th><th>±%</th><th>Total t</th></tr>${r.now.rows.map((x) => `<tr><td>${esc(x.name)}</td><td>${x.n}</td><td>${fmt(x.mean, 2)}</td><td>${fmt(x.se, 2)}</td><td>${Number.isFinite(x.unc) ? fmt(x.unc, 1) : '—'}</td><td>${fmt(x.total, 1)}</td></tr>`).join('')}</table></div>
<div class="panel"><h3>Parcelas (instantánea guardada)</h3><div class="tblwrap"><table class="tbl"><tr><th>Parcela</th><th>Estrato</th><th>Árboles</th><th>Área m²</th><th>t CO₂e/ha</th></tr>${plots.map((p) => `<tr><td>${esc(p.code)}</td><td>${esc(p.stratum)}</td><td>${p.n}</td><td>${fmt0(p.areaM2)}</td><td>${fmt(p.tHa, 2)}</td></tr>`).join('')}</table></div></div>
${approvalBar(pid, m)}
<div class="frm">${fld('label', 'Nombre', m.label)}${fld('notes', 'Notas del monitoreo (equipo, clima, novedades)', m.notes, 'area', { wide: true })}</div>
<div class="toolbar"><button class="btn primary" data-save>Guardar</button><a class="btn" href="#/p/${pid}/reporte/carbono">📄 Informe PDF</a><button class="btn danger ghost" data-del>Eliminar monitoreo</button></div>` : empty('Configura el proyecto de carbono primero.'),
    mount(root) {
      approvalMount(root, m);
      on(root, '[data-save]', 'click', async () => { readInto(root, m); await save(m); toast('Guardado'); });
      on(root, '[data-del]', 'click', async () => { if (await confirmBox('¿Eliminar este monitoreo?')) { await remove(m); location.hash = `#/p/${pid}/carbono`; } });
    },
  };
}
