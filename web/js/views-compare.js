// Historial y comparación para TODAS las herramientas (como OneSoil): curva en el tiempo, este año contra los anteriores,
// período A contra período B por lote, y mapas lado a lado con cortina deslizable y mapa de diferencias.
import { esc, fmt, fmt0, dateStr, list, get, kv, toCSV, download } from './core.js';
import { kpi, empty, on, lineChart } from './ui.js';
import { SAT_INDEX } from './cloud.js';
import { GeoMath, quantile } from './calc.js';
import { makeMap } from './maps.js';
import { zoneGrid } from './views-sat.js';
import { gridImage, vegRamp, divRamp, cellLatLon } from './zones.js';
import { treeHeight } from './core.js';

const DAY = 864e5;
const lotPts = (l) => JSON.parse(l?.boundaryJSON || '[]').map(([lat, lon]) => ({ lat, lon }));
const lotsOf = (pid) => list('lot', pid).sort((a, b) => String(a.name).localeCompare(String(b.name)));
const T = (r) => Date.parse(r.date || r.startedAt || r.createdAt);
/** Lote de un registro: su lotID o el lote que contiene su GPS. */
function lotOf(pid, r) {
  if (r.lotID) return r.lotID;
  if (!r.latitude) return '';
  return lotsOf(pid).find((l) => { const p = lotPts(l); return p.length >= 3 && GeoMath.contains(p, { lat: r.latitude, lon: r.longitude }); })?.id || '';
}
const satSeriesOf = (k, lid) => kv.get(`sat_${k}_${lid}`)?.series || (k === 'NDVI' ? kv.get('ndvi_' + lid)?.series : null) || [];

// Cada métrica devuelve filas {lotID, t, v}; agg dice cómo se resume un período.
export const METRICS = [
  ...Object.entries(SAT_INDEX).map(([k, I]) => ({ key: 'sat_' + k, group: '🛰️ Satélite', label: I.name, unit: '', agg: 'mean', dec: 3,
    rows: (pid) => lotsOf(pid).flatMap((l) => satSeriesOf(k, l.id).map((x) => ({ lotID: l.id, t: Date.parse(x.date), v: x.mean }))) })),
  { key: 'yield', group: '🌾 Cosecha', label: 'Rendimiento', unit: 't/ha', agg: 'mean', dec: 2,
    rows: (pid) => list('harvest', pid).filter((h) => h.kg > 0 && h.areaM2 > 0).map((h) => ({ lotID: lotOf(pid, h), t: T(h), v: h.kg / 1000 / (h.areaM2 / 1e4) })) },
  { key: 'kg', group: '🌾 Cosecha', label: 'Cosecha total', unit: 'kg', agg: 'sum', dec: 0,
    rows: (pid) => list('harvest', pid).filter((h) => h.kg > 0).map((h) => ({ lotID: lotOf(pid, h), t: T(h), v: h.kg })) },
  { key: 'season', group: '🌾 Cosecha', label: 'Rendimiento por temporada', unit: 't/ha', agg: 'mean', dec: 2,
    rows: (pid) => list('season', pid).filter((s) => s.yieldTHa > 0).map((s) => ({ lotID: s.lotID, t: Date.parse(s.harvestDate || `${s.year}-${s.season === 'A' ? '06' : '12'}-15`), v: s.yieldTHa })) },
  { key: 'dap', group: '🌳 Árboles y LiDAR', label: 'DAP medio', unit: 'cm', agg: 'mean', dec: 1,
    rows: (pid) => list('tree', pid).filter((t) => t.dbhCm > 0).map((t) => ({ lotID: lotOf(pid, t), t: T(t), v: t.dbhCm })) },
  { key: 'alt', group: '🌳 Árboles y LiDAR', label: 'Altura media', unit: 'm', agg: 'mean', dec: 2,
    rows: (pid) => list('tree', pid).filter((t) => treeHeight(t) > 0).map((t) => ({ lotID: lotOf(pid, t), t: T(t), v: treeHeight(t) })) },
  { key: 'co2', group: '🌳 Árboles y LiDAR', label: 'CO₂ almacenado', unit: 't', agg: 'sum', dec: 2,
    rows: (pid) => list('tree', pid).filter((t) => t.co2Kg > 0).map((t) => ({ lotID: lotOf(pid, t), t: T(t), v: t.co2Kg / 1000 })) },
  ...[['pH', 'pH', ''], ['organicMatterPct', 'Materia orgánica', '%'], ['pPpm', 'Fósforo', 'ppm'], ['kCmol', 'Potasio', 'cmol/kg'], ['ecDsM', 'Conductividad (EC)', 'dS/m']].map(([f, n, u]) => ({ key: 'soil_' + f, group: '🧪 Suelo', label: n, unit: u, agg: 'mean', dec: 2,
    rows: (pid) => list('soil', pid).filter((s) => s[f] > 0).map((s) => ({ lotID: lotOf(pid, s), t: T(s), v: s[f] })) })),
  { key: 'sev', group: '🌱 Sanidad', label: 'Severidad media (0–5)', unit: '', agg: 'mean', dec: 2,
    rows: (pid) => list('crop', pid).map((c) => ({ lotID: lotOf(pid, c), t: T(c), v: c.severity || 0 })) },
  { key: 'inc', group: '🌱 Sanidad', label: 'Incidencia', unit: '%', agg: 'mean', dec: 1,
    rows: (pid) => list('crop', pid).filter((c) => c.incidencePct > 0 || c.problemType === 'Ninguno').map((c) => ({ lotID: lotOf(pid, c), t: T(c), v: c.incidencePct || 0 })) },
  { key: 'notes', group: '🌱 Sanidad', label: 'Notas de campo', unit: 'notas', agg: 'count', dec: 0,
    rows: (pid) => list('note', pid).map((n) => ({ lotID: lotOf(pid, n), t: T(n), v: 1 })) },
  { key: 'stones', group: '🔥 Térmica', label: 'Piedras / puntos calientes', unit: 'puntos', agg: 'count', dec: 0,
    rows: (pid) => list('stone', pid).map((s) => ({ lotID: lotOf(pid, s), t: T(s), v: 1 })) },
  { key: 'dt', group: '🔥 Térmica', label: 'ΔT medio', unit: '°C', agg: 'mean', dec: 1,
    rows: (pid) => list('stone', pid).filter((s) => s.deltaT).map((s) => ({ lotID: lotOf(pid, s), t: T(s), v: s.deltaT })) },
  { key: 'trk_ha', group: '🚜 Recorridos', label: 'Área trabajada', unit: 'ha', agg: 'sum', dec: 2,
    rows: (pid) => list('track', pid).filter((r) => r.areaWorkedHa > 0).map((r) => ({ lotID: r.lotID, t: T(r), v: r.areaWorkedHa })) },
  { key: 'trk_ov', group: '🚜 Recorridos', label: 'Traslape', unit: '%', agg: 'mean', dec: 1,
    rows: (pid) => list('track', pid).filter((r) => r.areaWorkedHa > 0).map((r) => ({ lotID: r.lotID, t: T(r), v: r.overlapPct })) },
  { key: 'trk_cap', group: '🚜 Recorridos', label: 'Capacidad de campo', unit: 'ha/h', agg: 'mean', dec: 2,
    rows: (pid) => list('track', pid).filter((r) => r.fieldCapHaH > 0).map((r) => ({ lotID: r.lotID, t: T(r), v: r.fieldCapHaH })) },
  { key: 'rain', group: '🌦️ Clima', label: 'Lluvia', unit: 'mm', agg: 'sum', dec: 0,
    rows: (pid) => lotsOf(pid).flatMap((l) => (kv.get('wx_' + l.id)?.days || []).map((d) => ({ lotID: l.id, t: Date.parse(d.date), v: d.rain }))) },
  { key: 'cost', group: '💰 Labores', label: 'Costo de labores', unit: 'COP', agg: 'sum', dec: 0,
    rows: (pid) => list('activity', pid).filter((a) => a.costCOP > 0).map((a) => ({ lotID: a.lotID, t: T(a), v: a.costCOP })) },
];

const aggr = (vals, agg) => (!vals.length ? NaN : agg === 'sum' ? vals.reduce((a, b) => a + b, 0) : agg === 'count' ? vals.length : vals.reduce((a, b) => a + b, 0) / vals.length);
const COLORS = ['#30d158', '#0a84ff', '#ff9f0a', '#bf5af2', '#ff453a', '#64d2ff', '#ffd60a', '#ac8e68'];
const mFmt = (x) => new Date(x).toLocaleDateString('es-CO', { month: 'short', year: '2-digit' });
const doyFmt = (x) => new Date(2001, 0, 1 + x).toLocaleDateString('es-CO', { month: 'short' });
const doy = (t) => { const d = new Date(t); return Math.floor((d - new Date(d.getFullYear(), 0, 1)) / DAY); };

/** Serie en el tiempo agrupada por día (sat) o por mes (registros de campo). */
function bucket(rows, agg, byMonth) {
  const m = new Map();
  rows.forEach((r) => { if (!Number.isFinite(r.t) || !Number.isFinite(r.v)) return; const d = new Date(r.t), k = byMonth ? Date.UTC(d.getFullYear(), d.getMonth(), 15) : Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); (m.get(k) || m.set(k, []).get(k)).push(r.v); });
  return [...m].sort((a, b) => a[0] - b[0]).map(([t, v]) => [t, aggr(v, agg)]);
}

export async function historyView({ pid, metric: mk }) {
  const st = kv.get('histSel', {}), key = mk || st.m || 'sat_NDVI', M = METRICS.find((m) => m.key === key) || METRICS[0];
  const lots = lotsOf(pid), y = new Date().getFullYear();
  const groups = [...new Set(METRICS.map((m) => m.group))];
  return {
    title: '📈 Historial y comparación', back: `#/p/${pid}`,
    html: `<p class="muted">Compara cualquier dato con su historial: la curva en el tiempo, este año contra los anteriores y dos períodos lado a lado por lote. Para mapas (satélite, rendimiento, suelo, zonas) usa «Comparar mapas» abajo.</p>
<div class="frm"><label class="fld"><span>Dato</span><select data-m>${groups.map((g) => `<optgroup label="${g}">${METRICS.filter((m) => m.group === g).map((m) => `<option value="${m.key}" ${m.key === M.key ? 'selected' : ''}>${esc(m.label)}${m.unit ? ` (${esc(m.unit)})` : ''}</option>`).join('')}</optgroup>`).join('')}</select></label>
<label class="fld"><span>Lote</span><select data-l><option value="">Todos (por lote)</option>${lots.map((l) => `<option value="${l.id}" ${l.id === st.l ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></label></div>
<div data-out></div>
<div class="panel"><h3>Comparar dos períodos</h3><div class="toolbar"><label>A <input type="date" data-a1 value="${st.a1 || `${y - 1}-01-01`}"> a <input type="date" data-a2 value="${st.a2 || `${y - 1}-12-31`}"></label><label>B <input type="date" data-b1 value="${st.b1 || `${y}-01-01`}"> a <input type="date" data-b2 value="${st.b2 || `${y}-12-31`}"></label>
<button class="btn primary" data-cmp>Comparar</button><button class="btn" data-csv>CSV</button></div><div data-cout></div></div>
<div class="panel"><h3>🗺️ Comparar mapas</h3><p class="muted">Dos mapas del mismo lote (dos fechas de satélite guardadas como zonas, rendimiento de dos cosechas, suelo de dos muestreos…) con cortina deslizable y mapa de diferencias.</p>
<div class="list">${lots.map((l) => { const n = list('zonemap').filter((z) => z.lotID === l.id).length; return `<a class="item" href="#/p/${pid}/comparar/${l.id}"><b>${esc(l.name)}</b><small>${n} mapas guardados${n < 2 ? ' · guarda al menos 2 (Satélite → zonas, Rendimiento o Capas de suelo)' : ''}</small></a>`; }).join('') || empty('Crea primero los lotes.')}</div></div>`,
    mount(root) {
      const $ = (s) => root.querySelector(s);
      const persist = () => kv.set('histSel', { m: $('[data-m]').value, l: $('[data-l]').value, a1: $('[data-a1]').value, a2: $('[data-a2]').value, b1: $('[data-b1]').value, b2: $('[data-b2]').value });
      const lotN = (id) => get(id)?.name || 'Sin lote';
      let rows = [];
      function draw() {
        persist();
        const M = METRICS.find((m) => m.key === $('[data-m]').value), lid = $('[data-l]').value, sat = M.key.startsWith('sat_');
        rows = M.rows(pid).filter((r) => !lid || r.lotID === lid);
        if (!rows.length) return ($('[data-out]').innerHTML = empty(sat ? 'No hay curva satelital guardada: abre el lote en Satélite y pulsa «Buscar fechas despejadas» (queda guardada para verla sin señal).' : 'Aún no hay registros de este dato.'));
        const ids = lid ? [lid] : [...new Set(rows.map((r) => r.lotID))];
        const series = ids.slice(0, 8).map((id, i) => ({ name: lotN(id), color: COLORS[i % COLORS.length], dots: true, pts: bucket(rows.filter((r) => r.lotID === id), M.agg, !sat) }));
        const years = [...new Set(rows.map((r) => new Date(r.t).getFullYear()))].sort();
        const yr = years.slice(-5).map((Y, i, a) => ({ name: String(Y), color: i === a.length - 1 ? '#30d158' : ['#8e8e93', '#636366', '#aeaeb2', '#48484a'][i % 4], dots: true,
          pts: bucket(rows.filter((r) => new Date(r.t).getFullYear() === Y), M.agg, !sat).map(([t, v]) => [doy(t), v]) }));
        const now = rows.filter((r) => new Date(r.t).getFullYear() === years.at(-1)), prev = rows.filter((r) => new Date(r.t).getFullYear() === years.at(-2));
        // misma ventana del año: hasta el mismo día del año
        const cut = doy(Math.max(...now.map((r) => r.t))), prevSame = prev.filter((r) => doy(r.t) <= cut);
        const a = aggr(now.map((r) => r.v), M.agg), b = aggr(prevSame.map((r) => r.v), M.agg);
        $('[data-out]').innerHTML = `<div class="kpis">${kpi(`${years.at(-1)}`, fmt(a, M.dec) + ' ' + esc(M.unit))}${years.length > 1 ? kpi(`${years.at(-2)} a la misma fecha`, fmt(b, M.dec) + ' ' + esc(M.unit), Number.isFinite(a / b) && b ? `${a >= b ? '▲' : '▼'} ${fmt(Math.abs((a - b) / b * 100), 1)} %` : '') : ''}${kpi('Registros', fmt0(rows.length))}</div>
<h3>En el tiempo</h3>${lineChart(series, { yLabel: M.label, xFmt: mFmt })}<div class="legend">${series.map((s) => `<span><i class="sw" style="background:${s.color}"></i>${esc(s.name)}</span>`).join(' ')}</div>
${years.length > 1 ? `<h3>Este año contra los anteriores</h3>${lineChart(yr, { yLabel: M.label, xFmt: doyFmt })}<div class="legend">${yr.map((s) => `<span><i class="sw" style="background:${s.color}"></i>${s.name}</span>`).join(' ')}</div>` : '<p class="muted">Cuando haya datos de más de un año verás aquí cada año superpuesto por mes.</p>'}`;
      }
      function compare() {
        persist();
        const M = METRICS.find((m) => m.key === $('[data-m]').value), d = (s, end) => Date.parse(s + (end ? 'T23:59:59' : 'T00:00:00'));
        const A = [d($('[data-a1]').value), d($('[data-a2]').value, 1)], B = [d($('[data-b1]').value), d($('[data-b2]').value, 1)];
        const ids = [...new Set(rows.map((r) => r.lotID))];
        const tab = ids.map((id) => { const rr = rows.filter((r) => r.lotID === id), va = aggr(rr.filter((r) => r.t >= A[0] && r.t <= A[1]).map((r) => r.v), M.agg), vb = aggr(rr.filter((r) => r.t >= B[0] && r.t <= B[1]).map((r) => r.v), M.agg); return { id, va, vb, d: vb - va, p: va ? (vb - va) / Math.abs(va) * 100 : NaN }; });
        const all = { va: aggr(rows.filter((r) => r.t >= A[0] && r.t <= A[1]).map((r) => r.v), M.agg), vb: aggr(rows.filter((r) => r.t >= B[0] && r.t <= B[1]).map((r) => r.v), M.agg) };
        $('[data-cout]').innerHTML = `<div class="tablewrap"><table class="tbl"><thead><tr><th>Lote</th><th>A</th><th>B</th><th>Cambio</th><th>%</th></tr></thead><tbody>
${tab.map((x) => `<tr><td>${esc(lotN(x.id))}</td><td>${fmt(x.va, M.dec)}</td><td>${fmt(x.vb, M.dec)}</td><td class="${x.d > 0 ? 'green' : x.d < 0 ? 'red' : ''}">${Number.isFinite(x.d) ? (x.d > 0 ? '+' : '') + fmt(x.d, M.dec) : '—'}</td><td>${Number.isFinite(x.p) ? fmt(x.p, 1) + ' %' : '—'}</td></tr>`).join('')}
<tr><th>Proyecto</th><th>${fmt(all.va, M.dec)}</th><th>${fmt(all.vb, M.dec)}</th><th>${Number.isFinite(all.vb - all.va) ? fmt(all.vb - all.va, M.dec) : '—'}</th><th></th></tr></tbody></table></div><p class="muted small">${M.agg === 'sum' ? 'Suma' : M.agg === 'count' ? 'Conteo' : 'Promedio'} de ${esc(M.label)}${M.unit ? ` (${esc(M.unit)})` : ''} en cada período.</p>`;
      }
      on(root, '[data-m],[data-l]', 'change', () => { draw(); if (rows.length) compare(); else $('[data-cout]').innerHTML = ''; }); on(root, '[data-cmp]', 'click', compare);
      on(root, '[data-csv]', 'click', () => { const M = METRICS.find((m) => m.key === $('[data-m]').value); download(`historial_${M.key}.csv`, toCSV([['lote', 'fecha', M.label + (M.unit ? ` (${M.unit})` : '')], ...rows.sort((a, b) => a.t - b.t).map((r) => [lotN(r.lotID), new Date(r.t).toISOString().slice(0, 10), r.v])])); });
      draw(); if (rows.length) compare();
    },
  };
}

// ---------- mapas lado a lado con cortina y diferencia ----------
const sample = (g, vals, lat, lon) => { const [[s, w], [n, e]] = g.bounds; const i = Math.floor((lon - w) / (e - w) * g.w), j = Math.floor((n - lat) / (n - s) * g.h); return i >= 0 && j >= 0 && i < g.w && j < g.h ? vals[j * g.w + i] : NaN; };

export async function mapCompare({ pid, lid }) {
  const lot = get(lid); if (!lot) return { title: 'Comparar', html: empty('Lote no encontrado.') };
  const zms = list('zonemap').filter((z) => z.lotID === lid && z.q).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const opt = (sel) => zms.map((z, i) => `<option value="${z.id}" ${i === sel ? 'selected' : ''}>${esc(z.label)} · ${z.source} · ${dateStr(z.createdAt)}</option>`).join('');
  return {
    title: '🗺️ Comparar mapas · ' + (lot.name || ''), back: `#/p/${pid}/historial`,
    html: zms.length < 2 ? empty('Este lote necesita al menos 2 mapas guardados con valores (Satélite → Zonas débiles o de productividad, Rendimiento → guardar zonas, o Capas de suelo).') : `
<div class="frm"><label class="fld"><span>Mapa A (izquierda / antes)</span><select data-a>${opt(zms.length - 2)}</select></label><label class="fld"><span>Mapa B (derecha / después)</span><select data-b>${opt(zms.length - 1)}</select></label></div>
<div class="tabs"><button data-v="swipe" class="on">Cortina A | B</button><button data-v="diff">Diferencia B − A</button></div>
<div class="map tall" data-map style="position:relative"></div><input type="range" min="0" max="100" value="50" data-sw style="width:100%">
<div class="legend" data-leg></div><div data-out></div>
<p class="muted small">Los valores se normalizan por percentiles de cada mapa (2–98 %) para que fuentes distintas sean comparables; la diferencia se calcula en unidades de cada mapa si son del mismo tipo y en puntaje normalizado si no.</p>`,
    mount(root) {
      if (zms.length < 2) return;
      const $ = (s) => root.querySelector(s);
      const map = makeMap($('[data-map]'));
      const border = L.polygon(lotPts(lot).map((p) => [p.lat, p.lon]), { color: '#ffd60a', weight: 2, fill: false }).addTo(map);
      setTimeout(() => { map.invalidateSize(); map.fitBounds(border.getBounds().pad(0.1)); }, 120);
      let la = null, lb = null, mode = 'swipe';
      const norm = (vals) => { const v = [...vals].filter(Number.isFinite).sort((a, b) => a - b); return { lo: quantile(v, 0.02), hi: quantile(v, 0.98), mean: v.reduce((a, b) => a + b, 0) / (v.length || 1) }; };
      const clip = () => {
        if (!la || !lb || mode !== 'swipe') return;
        const x = map.getSize().x * $('[data-sw]').value / 100, nw = map.containerPointToLayerPoint([0, 0]), se = map.containerPointToLayerPoint(map.getSize());
        const cx = map.containerPointToLayerPoint([x, 0]).x;
        la.getElement().style.clip = `rect(${nw.y}px, ${cx}px, ${se.y}px, ${nw.x}px)`;
        lb.getElement().style.clip = `rect(${nw.y}px, ${se.x}px, ${se.y}px, ${cx}px)`;
      };
      function render() {
        la?.remove(); lb?.remove(); la = lb = null;
        const A = get($('[data-a]').value), B = get($('[data-b]').value), ga = zoneGrid(A), gb = zoneGrid(B), na = norm(ga.vals), nb = norm(gb.vals);
        const same = A.source === B.source && A.index === B.index;
        $('[data-sw]').hidden = mode !== 'swipe';
        if (mode === 'swipe') {
          la = L.imageOverlay(gridImage(ga, (k) => (Number.isFinite(ga.vals[k]) ? vegRamp((ga.vals[k] - na.lo) / ((na.hi - na.lo) || 1)) : null)), ga.bounds, { opacity: 0.9 }).addTo(map);
          lb = L.imageOverlay(gridImage(gb, (k) => (Number.isFinite(gb.vals[k]) ? vegRamp((gb.vals[k] - nb.lo) / ((nb.hi - nb.lo) || 1)) : null)), gb.bounds, { opacity: 0.9 }).addTo(map);
          [la, lb].forEach((o) => (o.getElement().style.imageRendering = 'pixelated'));
          $('[data-leg]').innerHTML = `<span>A: ${esc(A.label)}</span> ◀ desliza ▶ <span>B: ${esc(B.label)}</span>`;
          clip(); $('[data-out]').innerHTML = `<div class="kpis">${kpi('Media A', fmt(na.mean, 3) + ' ' + esc(A.unit || ''))}${kpi('Media B', fmt(nb.mean, 3) + ' ' + esc(B.unit || ''))}</div>`;
          return;
        }
        // diferencia en la malla de A (B se muestrea en el centro de cada celda de A)
        const diff = new Float32Array(ga.w * ga.h).fill(NaN);
        for (let j = 0; j < ga.h; j++) for (let i = 0; i < ga.w; i++) {
          const k = j * ga.w + i, va = ga.vals[k]; if (!Number.isFinite(va)) continue;
          const { lat, lon } = cellLatLon(ga, i, j), vb = sample(gb, gb.vals, lat, lon); if (!Number.isFinite(vb)) continue;
          diff[k] = same ? vb - va : (vb - nb.lo) / ((nb.hi - nb.lo) || 1) - (va - na.lo) / ((na.hi - na.lo) || 1);
        }
        const v = [...diff].filter(Number.isFinite); if (!v.length) return ($('[data-out]').innerHTML = empty('Los mapas no se superponen.'));
        const m = quantile(v.map(Math.abs).sort((a, b) => a - b), 0.98) || 1, thr = m * 0.25;
        la = L.imageOverlay(gridImage(ga, (k) => (Number.isFinite(diff[k]) ? divRamp(diff[k] / m) : null)), ga.bounds, { opacity: 0.9 }).addTo(map); la.getElement().style.imageRendering = 'pixelated';
        $('[data-leg]').innerHTML = `<span>−${fmt(m, 2)}</span><i style="background:linear-gradient(90deg,rgb(${divRamp(-1)}),#fff,rgb(${divRamp(1)}))"></i><span>+${fmt(m, 2)} ${same ? esc(A.unit || '') : '(puntaje)'}</span>`;
        const down = v.filter((x) => x < -thr).length / v.length * 100, up = v.filter((x) => x > thr).length / v.length * 100, ha = (lot.areaHa || 0) / 100;
        $('[data-out]').innerHTML = `<div class="kpis">${kpi('Cambio medio', fmt(v.reduce((a, b) => a + b, 0) / v.length, 3))}${kpi('Empeoró', fmt(down, 1) + ' %', ha ? fmt(down * ha, 2) + ' ha' : '')}${kpi('Mejoró', fmt(up, 1) + ' %', ha ? fmt(up * ha, 2) + ' ha' : '')}</div>
<p class="muted">Rojo: B quedó por debajo de A. Verde: B mejoró. Toca las zonas rojas en Satélite para dejar una nota y visitarlas.</p>`;
      }
      on(root, '[data-a],[data-b]', 'change', render);
      on(root, '[data-v]', 'click', (e, b) => { mode = b.dataset.v; root.querySelectorAll('[data-v]').forEach((x) => x.classList.toggle('on', x === b)); render(); });
      $('[data-sw]').addEventListener('input', clip); map.on('move zoom moveend zoomend', clip);
      render();
      return () => map.off();
    },
  };
}
