// Entregables: informes PDF profesionales con logo (proyecto, carbono, lote) y exportación a Excel (.xlsx).
// Todo se arma en el teléfono sin señal: el PDF sale con «Imprimir → Guardar como PDF» (en la app nativa, la hoja de impresión de iOS).
import { APP, esc, fmt, fmt0, dateStr, toast, list, get, kv, inApp, callNative, shareOrDownload, KINDS, treeHeight } from './core.js';
import { kpi, empty, on } from './ui.js';
import { evaluate } from './advisor.js';
import { buildXlsx, XLSX_MIME } from './xlsx.js';
import * as C from './carbon.js';
import { cprojectOf, strataAreas, snapshot, carbonSeries } from './views-carbon.js';
import { stockOf } from './views-inv.js';
import { lotsOf, lotName, lotPolys, fld, readInto, money } from './views-kit.js';

// ---------------- marca (logo y datos del responsable) ----------------
export const brand = () => ({ company: 'MANDingeniería', person: APP.creator, profession: 'Ingeniería agrícola', license: '', phone: '', email: '', city: APP.place, logo: '', color: '#0f2a1b', footer: '', ...kv.get('brand', {}) });

export async function brandView() {
  const b = brand();
  return {
    title: '🏷️ Marca de los informes', back: '#/perfil',
    html: `<p class="muted">Aparece en el encabezado y la firma de los informes PDF. Se guarda en este dispositivo.</p>
<div class="panel"><div class="brandprev">${b.logo ? `<img src="${b.logo}" alt="logo">` : '<span class="muted">Sin logo</span>'}</div>
<div class="toolbar"><label class="btn">🖼️ Elegir logo<input type="file" accept="image/*" data-logo hidden></label>${b.logo ? '<button class="btn danger ghost" data-nologo>Quitar logo</button>' : ''}</div></div>
<div class="frm">${fld('company', 'Empresa', b.company)}${fld('person', 'Responsable / autor', b.person)}${fld('profession', 'Profesión', b.profession)}${fld('license', 'Matrícula profesional (COPNIA)', b.license)}
${fld('phone', 'Teléfono', b.phone)}${fld('email', 'Correo', b.email)}${fld('city', 'Ciudad', b.city)}${fld('color', 'Color principal', b.color, 'color')}${fld('footer', 'Pie de página (NIT, web, nota legal)', b.footer, 'text', { wide: true })}</div>
<div class="toolbar"><button class="btn primary" data-save>Guardar</button></div>`,
    mount(root) {
      on(root, '[data-save]', 'click', () => { const o = readInto(root, {}); kv.set('brand', { ...brand(), ...o }); toast('Marca guardada'); history.back(); });
      on(root, '[data-nologo]', 'click', () => { kv.set('brand', { ...brand(), logo: '' }); location.reload(); });
      root.querySelector('[data-logo]').addEventListener('change', async (e) => {
        const f = e.target.files?.[0]; if (!f) return;
        const img = await createImageBitmap(f), k = Math.min(1, 480 / Math.max(img.width, img.height)), c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        kv.set('brand', { ...brand(), ...readInto(root, {}), logo: c.toDataURL('image/png') }); location.reload();
      });
    },
  };
}

// ---------------- piezas del informe ----------------
const head = (b, title, sub) => `<header class="rp-head" style="border-color:${esc(b.color)}">${b.logo ? `<img src="${b.logo}" alt="">` : `<img src="icons/logo.png" alt="">`}
<div><b style="color:${esc(b.color)}">${esc(b.company)}</b><small>${esc([b.city, b.phone, b.email].filter(Boolean).join(' · '))}</small></div><div class="rp-date">${dateStr(new Date())}</div></header>
<h1 class="rp-title">${esc(title)}</h1>${sub ? `<p class="rp-sub">${sub}</p>` : ''}`;
const sign = (b) => `<div class="rp-sign"><div class="line"></div><b>${esc(b.person)}</b><small>${esc(b.profession)}${b.license ? ' · Mat. ' + esc(b.license) : ''}</small><small>${esc(b.company)}</small></div>
<footer class="rp-foot">${esc(b.footer || '')} · Generado con Lumetra ${esc(APP.version)} el ${new Date().toLocaleString('es-CO')}</footer>`;
const table = (h, rows) => rows.length ? `<table class="rp-tbl"><tr>${h.map((x) => `<th>${esc(x)}</th>`).join('')}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${typeof c === 'number' ? fmt(c, Math.abs(c) >= 100 ? 0 : 2) : esc(c ?? '—')}</td>`).join('')}</tr>`).join('')}</table>` : '<p class="muted">Sin datos.</p>';
/** Plano de los lotes (y parcelas) en SVG: sale en el PDF sin internet. */
export function lotsSVG(lots, points = [], w = 640, h = 360) {
  const polys = lots.map((l) => ({ l, p: lotPolys(l) })).filter((x) => x.p.length >= 3);
  const all = [...polys.flatMap((x) => x.p), ...points.map((p) => [p.lat, p.lon])]; if (!all.length) return '';
  const la = all.map((p) => p[0]), lo = all.map((p) => p[1]), y0 = Math.min(...la), y1 = Math.max(...la), x0 = Math.min(...lo), x1 = Math.max(...lo);
  const kx = Math.cos(((y0 + y1) / 2) * Math.PI / 180), sx = (x1 - x0) * kx || 1e-6, sy = y1 - y0 || 1e-6, s = Math.min((w - 40) / sx, (h - 40) / sy);
  const X = (lon) => 20 + (lon - x0) * kx * s + ((w - 40) - sx * s) / 2, Y = (lat) => h - 20 - (lat - y0) * s - ((h - 40) - sy * s) / 2;
  const scaleM = (() => { const m = (w - 40) / s * 111320; const nice = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find((v) => v > m / 5) || 5000; return { m: nice, px: nice / 111320 * s }; })();
  return `<svg class="rp-map" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#f6f8f5"/>${polys.map(({ l, p }) => { const c = '#' + (l.colorHex || '2E9E4F'), cx = p.reduce((a, q) => a + X(q[1]), 0) / p.length, cy = p.reduce((a, q) => a + Y(q[0]), 0) / p.length; return `<polygon points="${p.map((q) => `${X(q[1]).toFixed(1)},${Y(q[0]).toFixed(1)}`).join(' ')}" fill="${c}" fill-opacity=".25" stroke="${c}" stroke-width="2"/><text x="${cx}" y="${cy}" text-anchor="middle" font-size="12" font-weight="700">${esc(l.name)}</text>`; }).join('')}
${points.map((p) => `<circle cx="${X(p.lon).toFixed(1)}" cy="${Y(p.lat).toFixed(1)}" r="${p.r || 3}" fill="${p.c || '#0a84ff'}" stroke="#fff"/>${p.t ? `<text x="${X(p.lon) + 6}" y="${Y(p.lat) + 4}" font-size="10">${esc(p.t)}</text>` : ''}`).join('')}
<line x1="20" y1="${h - 8}" x2="${20 + scaleM.px}" y2="${h - 8}" stroke="#000" stroke-width="3"/><text x="${24 + scaleM.px}" y="${h - 4}" font-size="11">${scaleM.m >= 1000 ? scaleM.m / 1000 + ' km' : scaleM.m + ' m'}</text>
<text x="${w - 16}" y="22" font-size="16" text-anchor="middle" font-weight="700">N</text><path d="M${w - 16} 26 l-6 14 l6 -4 l6 4z" fill="#000"/></svg>`;
}

function projectReport(pid, b) {
  const p = get(pid), lots = lotsOf(pid), trees = list('tree', pid), crops = list('crop', pid), soils = list('soil', pid), acts = list('activity', pid), harv = list('harvest', pid), tasks = list('task', pid);
  const area = lots.reduce((a, l) => a + (l.areaHa || 0), 0), co2 = trees.reduce((a, t) => a + (t.co2Kg || 0), 0) / 1000;
  const byLot = (arr) => lots.map((l) => [l, arr.filter((x) => x.lotID === l.id)]);
  const adv = evaluate(pid).slice(0, 12), cp = cprojectOf(pid), inv = list('input', pid).map((i) => ({ i, s: stockOf(i.id) })).filter((x) => x.i.minStock > 0 && x.s <= x.i.minStock);
  const costBy = {}; acts.forEach((a) => { costBy[a.type] = (costBy[a.type] || 0) + (a.costCOP || 0); });
  return `${head(b, 'Informe técnico del proyecto', `<b>${esc(p?.name || '')}</b>${p?.location ? ' · ' + esc(p.location) : ''}${cp?.client ? ' · Cliente: ' + esc(cp.client) : ''}`)}
<section><h2>1. Resumen</h2><div class="rp-kpis">${kpi('Área', fmt(area, 2) + ' ha', `${lots.length} lotes`)}${kpi('Árboles medidos', fmt0(trees.length))}${kpi('CO₂ almacenado', fmt(co2, 2) + ' t')}${kpi('Monitoreos de sanidad', fmt0(crops.length))}${kpi('Labores', fmt0(acts.length), money(acts.reduce((a, x) => a + (x.costCOP || 0), 0)))}${kpi('Cosecha', fmt(harv.reduce((a, h) => a + (h.kg || 0), 0) / 1000, 2) + ' t')}</div>
${lotsSVG(lots, trees.filter((t) => t.latitude).slice(0, 1500).map((t) => ({ lat: t.latitude, lon: t.longitude, r: 2, c: '#2e7d32' })))}</section>
<section><h2>2. Lotes</h2>${table(['Lote', 'Cultivo', 'Variedad', 'Área ha', 'Riego', 'Suelo'], lots.map((l) => [l.name, l.crop, l.variety, l.areaHa, l.irrigation, l.soilType]))}</section>
${trees.length ? `<section><h2>3. Árboles, biomasa y carbono</h2>${table(['Lote', 'Árboles', 'DAP medio cm', 'Altura media m', 'Biomasa aérea t', 'CO₂e t'], [...byLot(trees).filter(([, a]) => a.length), ...(trees.some((t) => !t.lotID) ? [[{ name: 'Sin lote' }, trees.filter((t) => !t.lotID)]] : [])].map(([l, a]) => [l.name, a.length, a.reduce((s, t) => s + t.dbhCm, 0) / a.length, a.reduce((s, t) => s + treeHeight(t), 0) / a.length, a.reduce((s, t) => s + t.agbKg, 0) / 1000, a.reduce((s, t) => s + t.co2Kg, 0) / 1000]))}
<p class="rp-note">AGB = 0,0673·(ρ·D²·H)^0,976 (Chave et al., 2014) o ecuación local; CO₂e = AGB·(1 + R:S)·FC·44/12.</p></section>` : ''}
${crops.length ? `<section><h2>4. Sanidad del cultivo</h2>${table(['Fecha', 'Lote', 'Problema', 'Incidencia %', 'Severidad 0–5'], crops.slice(-25).map((c) => [dateStr(c.createdAt), lotName(c.lotID), c.problemName || c.problemType, c.incidencePct, c.severity]))}</section>` : ''}
${soils.length ? `<section><h2>5. Suelos</h2>${table(['Muestra', 'Lote', 'pH', 'MO %', 'P ppm', 'K cmol', 'CIC', 'Textura'], soils.map((s) => [s.sampleCode, lotName(s.lotID), s.pH, s.organicMatterPct, s.pPpm, s.kCmol, s.cecCmol, s.texture]))}<p class="rp-note">Métodos de laboratorio de referencia: NTC 5264 (pH), NTC 5403 (carbono orgánico), NTC 5350 (P disponible).</p></section>` : ''}
${acts.length ? `<section><h2>6. Labores y costos</h2>${table(['Labor', 'Costo total'], Object.entries(costBy).map(([k, v]) => [k, money(v)]))}${table(['Fecha', 'Lote', 'Labor', 'Producto', 'Dosis', 'Costo'], acts.slice(-30).map((a) => [dateStr(a.date), lotName(a.lotID), a.type, a.product, a.dose ? `${fmt(a.dose, 2)} ${a.unit}` : '', money(a.costCOP)]))}</section>` : ''}
${harv.length ? `<section><h2>7. Cosecha</h2>${table(['Lote', 'Pesajes', 'kg', 'kg/ha'], byLot(harv).filter(([, a]) => a.length).map(([l, a]) => [l.name, a.length, a.reduce((s, h) => s + h.kg, 0), l.areaHa ? a.reduce((s, h) => s + h.kg, 0) / l.areaHa : 0]))}</section>` : ''}
${tasks.length ? `<section><h2>8. Tareas de campo</h2>${table(['Tarea', 'Lote', 'Responsable', 'Vence', 'Estado'], tasks.sort((a, c) => (a.dueDate || '').localeCompare(c.dueDate || '')).slice(-30).map((t) => [t.title, lotName(t.lotID), t.assignee, dateStr(t.dueDate), t.status]))}</section>` : ''}
${inv.length ? `<section><h2>9. Insumos bajo el mínimo</h2>${table(['Insumo', 'Existencia', 'Mínimo'], inv.map(({ i, s }) => [i.name, `${fmt(s, 1)} ${i.unit}`, `${fmt(i.minStock, 1)} ${i.unit}`]))}</section>` : ''}
${adv.length ? `<section><h2>10. Recomendaciones</h2><ul>${adv.map((a) => `<li><b>${esc(a.topic)}:</b> ${esc(a.message)}</li>`).join('')}</ul></section>` : ''}
${sign(b)}`;
}

function carbonReport(pid, b) {
  const p = get(pid), cp = cprojectOf(pid); if (!cp) return head(b, 'Informe de carbono') + '<p>Este proyecto aún no tiene proyecto de carbono.</p>';
  const M = C.METHODS[cp.method] || C.METHODS.VM0047, strata = strataAreas(cp), snap = snapshot(pid), series = carbonSeries(pid), plots = list('cplot', pid);
  const est = C.stratified(strata, Object.fromEntries(strata.map((s) => [s.name, snap.filter((x) => x.stratum === s.name && x.n).map((x) => x.tHa)])), cp.confidence || 90);
  const iss = series.reduce((a, x) => a + (x.r.issuable || 0), 0), ck = JSON.parse(cp.checklistJSON || '{}');
  const lots = lotsOf(pid).filter((l) => strata.some((s) => (s.lotIDs || []).includes(l.id)));
  return `${head(b, 'Informe de cuantificación de carbono (MRV)', `<b>${esc(cp.name || p?.name || '')}</b>${cp.client ? ' · Cliente: ' + esc(cp.client) : ''}`)}
<section><h2>1. Datos del proyecto</h2>${table(['Parámetro', 'Valor'], [['Estándar / metodología', M.name], ['ID RENARE', cp.renareID || 'pendiente'], ['ID en el estándar', cp.standardID || '—'], ['Inicio del proyecto', dateStr(cp.startDate)], ['Período de acreditación', `${fmt0(cp.creditYears)} años`], ['Nivel de confianza', `${cp.confidence || 90} %`], ['Incertidumbre admisible', `${cp.allowablePct || 10} %`], ['Reserva de no permanencia', `${fmt(cp.bufferPct ?? M.buffer, 1)} %`], ['Línea base (remociones)', `${fmt(cp.baselineT, 1)} t CO₂e`], ['Fugas', `${fmt(cp.leakagePct, 1)} % + ${fmt(cp.leakageT, 1)} t CO₂e`], ['Emisiones del proyecto', `${fmt(cp.projEmissionsT, 1)} t CO₂e`]])}</section>
<section><h2>2. Área y estratos</h2>${lotsSVG(lots, plots.filter((q) => q.latitude).map((q) => ({ lat: q.latitude, lon: q.longitude, r: 5, c: '#ff9f0a', t: q.code })))}
${table(['Estrato', 'Área ha', 'Parcelas', 'Media t CO₂e/ha', 'CV %', `± ${cp.confidence || 90} % (%)`, 'Total t CO₂e'], est.rows.map((r) => [r.name, r.areaHa, r.n, r.mean, r.n > 1 ? r.cv : '—', Number.isFinite(r.unc) ? r.unc : '—', r.total]))}
<p><b>Stock total actual: ${fmt(est.total, 1)} t CO₂e ± ${Number.isFinite(est.unc) ? fmt(est.unc, 1) : '—'} %</b> (${est.n} parcelas, ${Number.isFinite(est.df) ? fmt(est.df, 1) : '—'} gl).</p></section>
<section><h2>3. Monitoreos y remociones</h2>${table(['Fecha', 'Monitoreo', 'Stock t CO₂e', 'ΔC t CO₂e', 'ρ', 'Deducción %', 'Remociones', 'Reserva', 'Emitibles', 'Revisión'], series.map(({ m, r, isBase }) => [dateStr(m.date), m.label, r.now.total, isBase ? '—' : r.dC, isBase ? '—' : r.rho, isBase ? '—' : r.unc * 100, isBase ? '—' : r.cr, isBase ? '—' : r.buffer, isBase ? '—' : r.issuable, m.approval || '—']))}
<p><b>Créditos emitibles estimados acumulados: ${fmt(iss, 1)} t CO₂e</b>${cp.priceUSD ? ` (≈ US$ ${fmt0(iss * cp.priceUSD)} a US$ ${fmt(cp.priceUSD, 1)}/t)` : ''}.</p></section>
<section><h2>4. Parcelas permanentes</h2>${table(['Parcela', 'Estrato', 'Forma', 'Área m²', 'Árboles', 't CO₂e/ha', 'Latitud', 'Longitud'], plots.sort((a, c) => String(a.code).localeCompare(String(c.code), 'es', { numeric: true })).map((q) => { const s = snap.find((x) => x.id === q.id); return [q.code, q.stratum, q.shape === 'rect' ? `${q.sideAM}×${q.sideBM} m` : `r ${fmt(q.radiusM, 2)} m`, C.plotArea(q), s?.n || 0, s?.tHa || 0, q.latitude ? q.latitude.toFixed(6) : '—', q.longitude ? q.longitude.toFixed(6) : '—']; }))}</section>
<section><h2>5. Métodos</h2><p class="rp-note">Stock por parcela yᵢ = Σ CO₂e de los árboles × 10 000 / área (m²) / 1000 [t CO₂e/ha]. CO₂e por árbol = AGB·(1 + R:S)·FC·44/12, con AGB por Chave et al. (2014) o ecuación local, y alturas de clinómetro, iPhone LiDAR o UAV-LiDAR. Estimador estratificado: C = Σ Aₕ·ȳₕ; SE(C) = √Σ Aₕ²·SEₕ²; grados de libertad de Satterthwaite; t de Student bilateral.
Deducción por incertidumbre (VCS VM0047 v1.1, ec. 28): UNCₜ = MIN(100 %, MAX(0, T·√(SE₀² + SEₜ² − 2ρ·SE₀·SEₜ)/ΔC − ${cp.allowablePct || 10} %)). Remociones (ec. 32): CRₜ = MIN(ΔC, ΔC·(1 − PB))·(1 − UNCₜ) − PE − LK, menos la línea base; créditos del período = (CRₜ − CRₜ₋ₓ)·(1 − reserva). ${esc(M.note)}</p>
<p class="rp-note">Marco nacional: Resolución 1447 de 2018 de MinAmbiente (sistema MRV y RENARE), modificada por la Resolución 831 de 2020; administración de RENARE por MinAmbiente (Resolución 418 de 2024). La verificación debe hacerla un OVV acreditado ante ONAC (NTC-ISO 14064-3 / ISO 14065).</p></section>
<section><h2>6. Requisitos MRV</h2><ul class="rp-check">${[['renare', 'Inscripción en RENARE'], ['tenencia', 'Tenencia y consentimiento'], ['limites', 'Límites en SIG'], ['elegib', 'Elegibilidad del área'], ['adicion', 'Adicionalidad y línea base'], ['metod', 'Metodología y ecuaciones citadas'], ['parcelas', 'Parcelas permanentes marcadas'], ['qaqc', 'QA/QC (remedición 10 %)'], ['riesgo', 'Riesgo de no permanencia'], ['doble', 'Sin doble contabilidad'], ['ovv', 'Validación/verificación por OVV'], ['social', 'Salvaguardas y beneficios']].map(([k, t]) => `<li>${ck[k] ? '☑' : '☐'} ${esc(t)}</li>`).join('')}</ul></section>
<p class="rp-note"><b>Nota:</b> estimación técnica preliminar para gestión y planificación. Las cantidades de créditos solo son oficiales después de la validación y verificación bajo el estándar elegido.</p>
${sign(b)}`;
}

function lotReport(pid, lid, b) {
  const l = get(lid); if (!l) return head(b, 'Informe de lote') + '<p>Lote no encontrado.</p>';
  const f = (k) => list(k, pid).filter((x) => x.lotID === lid);
  const trees = f('tree'), crops = f('crop'), soils = f('soil'), acts = f('activity'), harv = f('harvest'), notes = f('note'), tasks = f('task');
  const nd = kv.get('ndvi_' + lid)?.series?.slice(-12) || [];
  return `${head(b, 'Informe del lote ' + (l.name || ''), `${esc(get(pid)?.name || '')} · ${esc(l.crop || '')} ${esc(l.variety || '')} · ${fmt(l.areaHa, 2)} ha`)}
<section>${lotsSVG([l], [...trees, ...notes].filter((x) => x.latitude).map((x) => ({ lat: x.latitude, lon: x.longitude, r: 3, c: x.kind === 'note' ? '#ff453a' : '#2e7d32' })))}
<div class="rp-kpis">${kpi('Área', fmt(l.areaHa, 2) + ' ha')}${kpi('Árboles', fmt0(trees.length), fmt(trees.reduce((a, t) => a + t.co2Kg, 0) / 1000, 2) + ' t CO₂e')}${kpi('Cosecha', fmt(harv.reduce((a, h) => a + h.kg, 0), 0) + ' kg', l.areaHa ? fmt(harv.reduce((a, h) => a + h.kg, 0) / l.areaHa, 0) + ' kg/ha' : '')}${kpi('Costos', money(acts.reduce((a, x) => a + (x.costCOP || 0), 0)))}${kpi('Notas abiertas', fmt0(notes.filter((n) => n.status === 'abierta').length))}</div></section>
${nd.length ? `<section><h2>NDVI</h2>${table(['Fecha', 'NDVI medio'], nd.map((x) => [dateStr(x.date), x.mean]))}</section>` : ''}
${soils.length ? `<section><h2>Suelo</h2>${table(['Muestra', 'pH', 'MO %', 'P ppm', 'K cmol', 'Al cmol', 'CIC'], soils.map((s) => [s.sampleCode, s.pH, s.organicMatterPct, s.pPpm, s.kCmol, s.alCmol, s.cecCmol]))}</section>` : ''}
${crops.length ? `<section><h2>Sanidad</h2>${table(['Fecha', 'Etapa', 'Problema', 'Incidencia %', 'Severidad'], crops.map((c) => [dateStr(c.createdAt), c.stage, c.problemName || c.problemType, c.incidencePct, c.severity]))}</section>` : ''}
${notes.length ? `<section><h2>Notas de campo</h2>${table(['Fecha', 'Categoría', 'Título', 'Estado'], notes.map((n) => [dateStr(n.date), n.category, n.title, n.status]))}</section>` : ''}
${acts.length ? `<section><h2>Labores</h2>${table(['Fecha', 'Labor', 'Producto', 'Dosis', 'Costo'], acts.map((a) => [dateStr(a.date), a.type, a.product, a.dose ? `${fmt(a.dose, 2)} ${a.unit}` : '', money(a.costCOP)]))}</section>` : ''}
${tasks.length ? `<section><h2>Tareas</h2>${table(['Tarea', 'Responsable', 'Vence', 'Estado'], tasks.map((t) => [t.title, t.assignee, dateStr(t.dueDate), t.status]))}</section>` : ''}
${sign(b)}`;
}

export async function reportBuilder({ pid, type = 'proyecto', lid }) {
  const b = brand(), lots = lotsOf(pid);
  const body = type === 'carbono' ? carbonReport(pid, b) : type === 'lote' ? lotReport(pid, lid || lots[0]?.id, b) : projectReport(pid, b);
  return {
    title: '📄 Informe PDF', back: type === 'carbono' ? `#/p/${pid}/carbono` : `#/p/${pid}`,
    html: `<div class="toolbar noprint"><select data-type><option value="proyecto">Informe del proyecto</option><option value="carbono">Informe de carbono (MRV)</option>${lots.map((l) => `<option value="lote/${l.id}">Lote ${esc(l.name)}</option>`).join('')}</select>
<button class="btn primary" data-print>🖨️ Guardar PDF / imprimir</button><a class="btn" href="#/marca">🏷️ Logo y firma</a></div>
<p class="muted noprint">${inApp() ? 'En la hoja de impresión, pellizca la vista previa hacia afuera y comparte: queda como PDF.' : 'En «Imprimir», elige «Guardar como PDF». En iPhone: Compartir → Imprimir → pellizca la vista previa → Compartir.'}</p>
<article class="report" style="--rp:${esc(b.color)}">${body}</article>`,
    mount(root) {
      const sel = root.querySelector('[data-type]'); sel.value = type === 'lote' ? `lote/${lid || lots[0]?.id}` : type;
      sel.addEventListener('change', () => { location.hash = `#/p/${pid}/reporte/${sel.value}`; });
      on(root, '[data-print]', 'click', () => { document.title = `${b.company} - ${sel.selectedOptions[0].textContent} - ${new Date().toISOString().slice(0, 10)}`; if (!(inApp() && callNative({ type: 'print', title: document.title }))) window.print(); setTimeout(() => { document.title = 'Lumetra'; }, 3000); });
    },
  };
}

// ---------------- Excel ----------------
const SKIP = new Set(['_synced', '_rev', 'projectID', 'pointsJSON', 'samplesJSON', 'eventsJSON', 'layersJSON', 'profileJSON', 'stripsJSON', 'boundaryJSON', 'plotsJSON']);
const KIND_ORDER = ['lot', 'tree', 'cplot', 'cmonitor', 'crop', 'soil', 'activity', 'harvest', 'task', 'input', 'stockmove', 'machine', 'machlog', 'note', 'voice', 'formrec', 'track', 'section', 'stockpile', 'gcp', 'season', 'waterbal', 'fertplan', 'erosion', 'costplan', 'costitem', 'irrdesign', 'stone', 'trial', 'survey', 'earthwork', 'road', 'hydro', 'civlog', 'crack', 'aggregate', 'lab'];
/** Registros de un tipo como filas (lotes, insumos y máquinas por nombre; JSON grandes fuera). */
export function kindRows(kind, pid) {
  const rs = list(kind, pid).sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || '')); if (!rs.length) return [];
  const keys = [...new Set(rs.flatMap((r) => Object.keys(r)))].filter((k) => !SKIP.has(k) && k !== 'kind' && k !== 'removed');
  const ref = { lotID: 'lote', inputID: 'insumo', machineID: 'máquina', plotID: 'parcela', formID: 'formulario' };
  const name = (id) => { const r = get(id); return r ? r.name || r.code || r.title || id : ''; };
  const cols = keys.flatMap((k) => (ref[k] ? [k, ref[k]] : [k]));
  return [cols, ...rs.map((r) => cols.map((c) => { const k = Object.keys(ref).find((x) => ref[x] === c); if (k) return name(r[k]); const v = r[c]; return typeof v === 'string' && v.length > 3000 ? v.slice(0, 3000) + '…' : v; }))];
}
export function carbonSheets(pid) {
  const cp = cprojectOf(pid); if (!cp) return [];
  const strata = strataAreas(cp), snap = snapshot(pid), series = carbonSeries(pid);
  const est = C.stratified(strata, Object.fromEntries(strata.map((s) => [s.name, snap.filter((x) => x.stratum === s.name && x.n).map((x) => x.tHa)])), cp.confidence || 90);
  return [
    { name: 'Carbono estratos', rows: [['Estrato', 'Área ha', 'Parcelas', 'Media tCO2e/ha', 'DE', 'CV %', 'EE', 't', 'Incertidumbre %', 'Total tCO2e'], ...est.rows.map((r) => [r.name, r.areaHa, r.n, r.mean, r.sd, r.cv, r.se, Number.isFinite(r.t) ? r.t : '', Number.isFinite(r.unc) ? r.unc : '', r.total]), ['TOTAL', est.areaHa, est.n, est.meanHa, '', '', est.se, Number.isFinite(est.t) ? est.t : '', Number.isFinite(est.unc) ? est.unc : '', est.total]] },
    { name: 'Carbono parcelas', rows: [['Parcela', 'Estrato', 'Árboles', 'Área m2', 'CO2 kg', 'tCO2e/ha'], ...snap.map((p) => [p.code, p.stratum, p.n, p.areaM2, p.co2Kg, p.tHa])] },
    { name: 'Carbono monitoreos', rows: [['Fecha', 'Monitoreo', 'Stock tCO2e', 'EE', 'Incertidumbre %', 'ΔC tCO2e', 'rho', 'Deducción %', 'Remociones período', 'Reserva', 'Emitibles', 'Revisión'], ...series.map(({ m, r }) => [m.date, m.label, r.now.total, r.now.se, Number.isFinite(r.now.unc) ? r.now.unc : '', r.dC, r.rho, r.unc * 100, r.cr, r.buffer, r.issuable, m.approval])] },
  ];
}

export async function excelView({ pid, k }) {
  const avail = KIND_ORDER.filter((x) => list(x, pid).length), cp = cprojectOf(pid);
  const pre = k === 'carbono' ? ['tree', 'cplot', 'cmonitor'] : avail;
  return {
    title: '📊 Exportar a Excel', back: `#/p/${pid}`,
    html: `<p class="muted">Un archivo .xlsx con una hoja por tipo de registro (lotes, insumos y máquinas por nombre). Se arma en el teléfono sin internet.</p>
<div class="panel">${avail.map((x) => `<label class="row check"><input type="checkbox" data-kind="${x}" ${pre.includes(x) ? 'checked' : ''}> <span>${esc(KINDS[x]?.label || x)} (${list(x, pid).length})</span></label>`).join('') || empty('No hay registros en este proyecto.')}
${cp ? `<label class="row check"><input type="checkbox" data-carbon checked> <span>Cálculos de carbono (estratos, parcelas, monitoreos)</span></label>` : ''}</div>
<div class="toolbar"><button class="btn primary" data-go>⬇️ Descargar Excel</button><button class="btn" data-all>Marcar todo</button></div>`,
    mount(root) {
      on(root, '[data-all]', 'click', () => root.querySelectorAll('[data-kind]').forEach((i) => (i.checked = true)));
      on(root, '[data-go]', 'click', async () => {
        const kinds = [...root.querySelectorAll('[data-kind]:checked')].map((i) => i.dataset.kind);
        const p = get(pid), sheets = [{ name: 'Resumen', rows: [['Proyecto', p?.name || ''], ['Ubicación', p?.location || ''], ['Exportado', new Date().toISOString()], ['Por', brand().person], [], ['Hoja', 'Registros'], ...kinds.map((x) => [KINDS[x]?.label || x, list(x, pid).length])] }];
        kinds.forEach((x) => sheets.push({ name: KINDS[x]?.label || x, rows: kindRows(x, pid) }));
        if (root.querySelector('[data-carbon]')?.checked) sheets.push(...carbonSheets(pid));
        const data = buildXlsx(sheets, { creator: brand().person });
        const slug = String(p?.name || 'proyecto').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\W+/g, '_');
        await shareOrDownload([[`Lumetra_${slug}_${new Date().toISOString().slice(0, 10)}.xlsx`, data, XLSX_MIME]]);
        toast(`Excel con ${sheets.length} hojas`);
      });
    },
  };
}
