// Lumetra · satélite: los 3 mapas del lote (NDVI, NDMI, NDRE) con diagnóstico, qué sensor sirve para el lote
// (resolución espacial, espectral, temporal y radiométrica) y detección de cambios entre dos fechas en hectáreas.
// Usa la misma fuente que el resto del satélite (Copernicus con cuenta o Planetary Computer / Earth Search gratis).
import { esc, fmt, fmt0, dateStr, toast, list, get, save, defaults, kv, download, toCSV } from './core.js';
import { kpi, empty, on, card } from './ui.js';
import { SAT_INDEX, satData, satSeries, satSourceName } from './cloud.js';
import { gridImage, vegRamp } from './zones.js';
import { makeMap, locateControl } from './maps.js';
import * as TD from './teledet.js';

const lotPts = (l) => JSON.parse(l?.boundaryJSON || '[]').map(([lat, lon]) => ({ lat, lon }));
const day = (d) => new Date(d).toISOString().slice(0, 10);
const sw = (c) => `<i class="sw" style="background:rgb(${c.join(',')})"></i>`;
const lotsOk = (pid) => list('lot', pid).filter((l) => lotPts(l).length >= 3);

/** Si no viene el lote, se elige de la lista. */
function chooser(pid, base, title, icon, sub) {
  const lots = lotsOk(pid);
  return { title, back: `#/p/${pid}`, html: `<p class="muted">${sub}</p><div class="cards">${lots.map((l) => card(`#/p/${pid}/${base}/${l.id}`, icon, l.name || 'Lote', `${esc(l.crop || '')} · ${fmt(l.areaHa, 2)} ha`)).join('') || empty('Dibuja primero el borde de un lote.')}</div>` };
}
/** Mapa del lote con su borde. */
function lotMap(el, lot) {
  const map = makeMap(el); locateControl(map);
  const b = JSON.parse(lot.boundaryJSON || '[]'); const poly = L.polygon(b, { color: '#ffd60a', weight: 2, fillOpacity: 0 }).addTo(map);
  setTimeout(() => map.fitBounds(poly.getBounds().pad(0.15)), 120);
  return map;
}
const stats = (vals) => { const v = Array.from(vals).filter(Number.isFinite); return v.length ? { mean: v.reduce((a, b) => a + b, 0) / v.length, n: v.length } : { mean: NaN, n: 0 }; };

// ======================================================================
// 1. Tres mapas del lote: NDVI (vigor), NDMI (humedad), NDRE (clorofila)
// ======================================================================
const TRIO = [['NDVI', 'Vigor y crecimiento', 'Desarrollo vegetativo y cobertura. Se satura con dosel cerrado.'], ['NDMI', 'Agua en la planta', 'Cuándo regar o drenar. Bajo = estrés hídrico.'], ['NDRE', 'Clorofila y nutrición', 'Nitrógeno y llenado de grano; ve debajo del NDVI saturado.']];
export async function indices3({ pid, lid }) {
  if (!lid) return chooser(pid, 'indices3', 'NDVI, NDMI y NDRE', '🛰️', 'Los 3 mapas del mismo lote, misma fecha, y qué significa cada zona.');
  const lot = get(lid); if (!lot) return { title: 'Lote', html: empty('No encontré el lote.') };
  const pts = lotPts(lot), saved = list('sat3', pid).filter((r) => r.lotID === lid).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  return {
    title: `🛰️ 3 índices · ${lot.name || 'Lote'}`, back: `#/p/${pid}/sat/${lid}`,
    html: `<p class="muted">Una parcela tiene 3 mapas distintos y confundirlos cuesta cosecha: el <b>NDVI</b> mide el vigor, el <b>NDMI</b> el agua dentro de la hoja y el <b>NDRE</b> (borde rojo) la clorofila y el nitrógeno. Fuente: ${esc(satSourceName())}.</p>
<div class="frm grid3"><label class="fld"><span>Hasta la fecha</span><input type="date" data-date value="${day(Date.now())}"></label><label class="fld"><span>Buscar despejada en los</span><select data-win><option value="10">10 días anteriores</option><option value="20" selected>20 días anteriores</option><option value="45">45 días anteriores</option></select></label></div>
<div class="btns"><button class="btn primary" data-go>Ver los 3 mapas</button><button class="btn" data-ser>📈 Serie de los 3 (cada pasada, 120 días)</button></div>
<div data-out></div>
<div class="map" data-map style="height:340px"></div>
<div data-diag></div><div data-series></div>
<details class="panel"><summary><b>¿Cuándo mirar cada uno?</b></summary><table class="tbl small"><tr><th>Índice</th><th>Bandas (Sentinel-2)</th><th>Para qué</th></tr>${TRIO.map(([k, t, h]) => `<tr><td><b>${k}</b></td><td>${esc(SAT_INDEX[k].expr.replace(/s\./g, ''))}</td><td>${t}: ${h}</td></tr>`).join('')}</table>
<p class="muted small">Combínalos cada 5 días (una pasada): si bajan NDVI y NDMI juntos es agua; si solo baja el NDRE es nutrición; si solo baja el NDVI es falla de siembra, plaga o maleza. El NDRE y el NDMI usan bandas de 20 m (B05, B11): ven zonas, no plantas.</p></details>
${saved.length ? `<h3 class="sec">Diagnósticos guardados</h3><div class="list">${saved.map((r) => `<div class="item"><b>${dateStr(r.date)}</b><small>${TD.DIAG.map((d, i) => `${d.n}: ${fmt(JSON.parse(r.haJSON || '[]')[i] || 0, 2)} ha`).join(' · ')}</small></div>`).join('')}</div>` : ''}`,
    mount(root) {
      const $ = (s) => root.querySelector(s), out = $('[data-out]'), map = lotMap($('[data-map]'), lot); let layer = null, last = null;
      async function run() {
        const to = new Date($('[data-date]').value + 'T23:59:59Z'), from = new Date(to.getTime() - (+$('[data-win]').value) * 864e5);
        out.innerHTML = '<p class="muted">⏳ Descargando NDVI…</p>';
        try {
          const a = await satData(pts, { index: 'NDVI', from: from.toISOString(), to: to.toISOString() });
          const rng = a.date ? { from: day(a.date) + 'T00:00:00Z', to: day(a.date) + 'T23:59:59Z' } : { from: from.toISOString(), to: to.toISOString() };
          out.innerHTML = `<p class="muted">⏳ NDVI listo${a.date ? ' (' + dateStr(a.date) + ')' : ''}. Descargando NDMI y NDRE de la misma pasada…</p>`;
          const b = await satData(pts, { index: 'NDMI', ...rng }), c = await satData(pts, { index: 'NDRE', ...rng });
          const G = { w: a.w, h: a.h }, maps = [a, b, c];
          if (!stats(a.vals).n) throw new Error('Esa fecha no tiene píxeles despejados sobre el lote: prueba otra fecha o una ventana más larga.');
          out.innerHTML = `<div class="trio">${maps.map((m, i) => { const I = SAT_INDEX[TRIO[i][0]], s = stats(m.vals); return `<figure><img alt="${TRIO[i][0]}" src="${gridImage(G, (k) => (Number.isFinite(m.vals[k]) ? vegRamp((m.vals[k] - I.lo) / (I.hi - I.lo) * 1.25 - 0.1) : null))}" style="image-rendering:pixelated;width:100%"><figcaption><b>${TRIO[i][0]}</b> ${fmt(s.mean, 3)}<br><small>${TRIO[i][1]}</small></figcaption></figure>`; }).join('')}</div>
<p class="muted small">Pasada ${a.date ? dateStr(a.date) : 'con menos nubes del periodo'} · ${fmt0(stats(a.vals).n)} píxeles de ${fmt0(a.resM || 10)} m.</p>`;
          const d = TD.diagnose3(a.vals, b.vals, c.vals, { pxAreaM2: (a.resM || 10) ** 2 }); last = { d, date: a.date || to.toISOString(), med: d.med };
          if (layer) layer.remove();
          layer = L.imageOverlay(gridImage(G, (k) => (d.cls[k] >= 0 ? [...TD.DIAG[d.cls[k]].c, d.cls[k] ? 220 : 90] : null)), a.bounds, { opacity: 0.85 }).addTo(map);
          $('[data-diag]').innerHTML = `<h3 class="sec">Diagnóstico combinado</h3><div class="kpis">${TD.DIAG.map((x, i) => kpi(x.n, fmt(d.ha[i], 2) + ' ha', `${sw(x.c)} ${fmt0(d.n[i])} píxeles`)).join('')}</div>
${TD.DIAG.filter((_, i) => i && d.n[i]).map((x) => `<p class="small">${sw(x.c)} <b>${x.n}:</b> ${x.tip}</p>`).join('') || '<p class="green">✅ Todo el lote está dentro de lo normal en los 3 índices.</p>'}
<p class="muted small">Cada píxel se compara con la mediana del propio lote (z robusto con MAD): «bajo» es más de 1 desviación por debajo. Medianas: NDVI ${fmt(d.med.ndvi, 3)}, NDMI ${fmt(d.med.ndmi, 3)}, NDRE ${fmt(d.med.ndre, 3)}.</p>
<div class="btns"><button class="btn" data-save>💾 Guardar diagnóstico</button></div>`;
        } catch (e) { out.innerHTML = `<p class="red">Error: ${esc(e.message)}</p><div class="btns"><button class="btn" data-go>Reintentar</button></div>`; }
      }
      on(root, '[data-go]', 'click', run);
      on(root, '[data-save]', 'click', async (e, b) => {
        if (!last) return; const r = Object.assign(defaults('sat3', pid), { lotID: lid, date: last.date, haJSON: JSON.stringify(last.d.ha.map((x) => +x.toFixed(3))), ndvi: +last.med.ndvi.toFixed(4), ndmi: +last.med.ndmi.toFixed(4), ndre: +last.med.ndre.toFixed(4) });
        await save(r); b.disabled = true; b.textContent = '✅ Guardado'; toast('Diagnóstico guardado: queda en el historial del lote');
      });
      on(root, '[data-ser]', 'click', async () => {
        const el = $('[data-series]'); el.innerHTML = '<p class="muted">⏳ Serie de NDVI, NDMI y NDRE (puede tardar 1 min)…</p>';
        try {
          const S = []; for (const [k] of TRIO) { el.innerHTML = `<p class="muted">⏳ Serie de ${k}…</p>`; S.push((await satSeries(pts, k, 120)).filter((x) => x.validPct === undefined || x.validPct >= 50)); }
          const { lineChart } = await import('./ui.js');
          const col = ['#30d158', '#0a84ff', '#ff9f0a'];
          el.innerHTML = `<h3 class="sec">Los 3 índices en cada pasada</h3>${lineChart(S.map((s, i) => ({ name: TRIO[i][0], color: col[i], pts: s.map((x) => [Date.parse(x.date), x.mean]) })), { h: 200, xFmt: (x) => new Date(x).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' }) })}<p class="small">${TRIO.map((t, i) => `<span style="color:${col[i]}">● ${t[0]}</span>`).join(' ')} · ${S[0].length} pasadas despejadas</p>`;
        } catch (e) { el.innerHTML = `<p class="red">Error: ${esc(e.message)}</p><div class="btns"><button class="btn" data-ser>Reintentar</button></div>`; }
      });
      setTimeout(run, 300); // carga sola al abrir
    },
  };
}

// ======================================================================
// 2. ¿Qué sensor sirve para este lote? (resolución espacial, espectral, temporal, radiométrica)
// ======================================================================
export async function resolutionView({ pid, lid }) {
  if (!lid) return chooser(pid, 'resolucion', '¿Qué satélite sirve?', '🔍', 'Cuántos píxeles reales caen dentro de cada lote según el sensor.');
  const lot = get(lid); if (!lot) return { title: 'Lote', html: empty('No encontré el lote.') };
  const sp = kv.get('resSpacing_' + lid, 9);
  return {
    title: `🔍 Resolución · ${lot.name || 'Lote'}`, back: `#/p/${pid}/sat/${lid}`,
    html: `<p class="muted">Dos satélites pueden decir «alta resolución» y los dos tienen razón: la resolución no es una sola cosa. <b>Espacial</b> = tamaño del píxel; <b>espectral</b> = cuántas bandas; <b>temporal</b> = cada cuánto pasa; <b>radiométrica</b> = cuántos niveles de brillo distingue (bits). No se puede tener todo: más detalle espacial suele significar menos área o menos pasadas.</p>
<div class="frm grid3"><label class="fld"><span>Distancia entre plantas o hileras</span><div class="inp"><input type="number" step="0.1" data-sp value="${sp}"><span class="unit">m</span></div></label><label class="fld"><span>Periodo para contar pasadas</span><div class="inp"><input type="number" data-days value="30"><span class="unit">días</span></div></label></div>
<div data-tab></div>
<div class="seg" data-grid><button data-g="0" class="on">Sin rejilla</button><button data-g="10">Píxel 10 m</button><button data-g="20">20 m</button><button data-g="30">30 m</button><button data-g="3">3 m</button></div>
<div class="map" data-map style="height:360px"></div>
<p class="muted small">La rejilla es la real de Sentinel-2 y Landsat (alineada a la cuadrícula UTM). Los píxeles que cruzan el borde mezclan tu cultivo con lo del vecino: solo los <b>puros</b> sirven para comparar zonas.</p>`,
    mount(root) {
      const $ = (s) => root.querySelector(s), map = lotMap($('[data-map]'), lot), pts = lotPts(lot); let grid = null;
      const draw = () => {
        const spv = +$('[data-sp]').value || 0, days = +$('[data-days]').value || 30; kv.set('resSpacing_' + lid, spv);
        const R = TD.sensorFit(pts, { spacing: spv, days });
        const lvl = ['red', 'orange', 'green', 'green'];
        $('[data-tab]').innerHTML = `<p class="muted">Lote de ${fmt(R[0].area / 1e4, 2)} ha.</p><div class="scroll"><table class="tbl small"><tr><th>Sensor</th><th>Píxel</th><th>Píxeles en el lote</th><th>Puros</th><th>Píxeles por planta</th><th>Pasadas en ${days} d</th><th>Bandas · bits</th><th>Sirve para</th></tr>${R.map((s) => `<tr><td><b>${esc(s.n)}</b>${s.free ? '' : ' <small>(pago)</small>'}</td><td>${s.res >= 1 ? fmt0(s.res) + ' m' : fmt0(s.res * 100) + ' cm'}</td><td>${s.estimated ? '≈ ' : ''}${fmt0(s.total)}</td><td>${fmt0(s.pure)} <small>(${fmt(s.pureHa, 2)} ha)</small></td><td>${s.perPlant ? fmt(s.perPlant, 1) : '—'}</td><td>${s.revisit ? fmt0(s.looks) + ` (cada ${s.revisit} d)` : 'cuando vueles'}</td><td>${s.bands} · ${s.bits} bits (${fmt0(2 ** s.bits)} niveles)</td><td class="${lvl[s.level]}"><b>${esc(s.verdict)}</b><br><small>${esc(s.use)}</small></td></tr>`).join('')}</table></div>`;
      };
      draw(); root.addEventListener('input', (e) => { if (e.target.matches('[data-sp],[data-days]')) draw(); });
      on(root, '[data-g]', 'click', (e, b) => {
        root.querySelectorAll('[data-g]').forEach((x) => x.classList.toggle('on', x === b)); if (grid) { grid.remove(); grid = null; }
        const res = +b.dataset.g; if (!res) return;
        const lines = TD.pixelGridLatLon(pts, res); if (!lines) return toast('El lote es muy grande para dibujar la rejilla de ' + res + ' m.');
        grid = L.layerGroup(lines.map((l) => L.polyline(l, { color: '#fff', weight: 1, opacity: 0.8, interactive: false }))).addTo(map);
      });
    },
  };
}

// ======================================================================
// 3. Detección de cambios entre dos fechas (cobertura y hectáreas)
// ======================================================================
const bufferBox = (pts, km) => {
  if (!km) return pts; const la = pts.map((p) => p.lat), lo = pts.map((p) => p.lon), c = (Math.min(...la) + Math.max(...la)) / 2;
  const dy = km * 1000 / 110574, dx = km * 1000 / (111320 * Math.cos(c * Math.PI / 180));
  const s = Math.min(...la) - dy, n = Math.max(...la) + dy, w = Math.min(...lo) - dx, e = Math.max(...lo) + dx;
  return [{ lat: s, lon: w }, { lat: s, lon: e }, { lat: n, lon: e }, { lat: n, lon: w }];
};
export async function changeView({ pid, lid }) {
  if (!lid) return chooser(pid, 'cambios', 'Cambios entre fechas', '🔁', 'Qué cobertura cambió entre dos fechas y cuántas hectáreas.');
  const lot = get(lid); if (!lot) return { title: 'Lote', html: empty('No encontré el lote.') };
  const prev = list('cambio', pid).filter((r) => r.lotID === lid).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  const yA = new Date(); yA.setFullYear(yA.getFullYear() - 3);
  return {
    title: `🔁 Cambios · ${lot.name || 'Lote'}`, back: `#/p/${pid}/sat/${lid}`,
    html: `<p class="muted">Dos imágenes de la misma zona en fechas distintas: cada píxel de 10 m se clasifica (agua, vegetación densa, pasto/rala, suelo o construido) y se cuenta lo que cambió, en hectáreas. Sentinel-2 tiene imágenes desde 2017. Fuente: ${esc(satSourceName())}.</p>
<div class="frm grid3"><label class="fld"><span>Fecha A (antes)</span><input type="date" data-a value="${day(yA)}"></label><label class="fld"><span>Fecha B (después)</span><input type="date" data-b value="${day(Date.now())}"></label>
<label class="fld"><span>Zona</span><select data-buf><option value="0">Solo el lote</option><option value="0.5">Lote + 500 m alrededor</option><option value="1">Lote + 1 km</option><option value="2">Lote + 2 km</option></select></label></div>
<div class="btns"><button class="btn primary" data-go>Detectar cambios</button></div>
<div data-out></div><div class="map" data-map style="height:360px"></div><div data-tab></div>
${prev.length ? `<h3 class="sec">Análisis guardados</h3><div class="list">${prev.map((r) => `<div class="item"><b>${dateStr(r.dateA)} → ${dateStr(r.dateB)}</b><small>${fmt(r.changedHa, 2)} ha cambiaron · zona ${fmt(r.validHa, 1)} ha${r.bufferKm ? ` (lote + ${r.bufferKm} km)` : ''}</small></div>`).join('')}</div>` : ''}`,
    mount(root) {
      const $ = (s) => root.querySelector(s), map = lotMap($('[data-map]'), lot), layers = {}; let ctl = null, res = null;
      on(root, '[data-go]', 'click', async (e, btn) => {
        const out = $('[data-out]'), buf = +$('[data-buf]').value, P = bufferBox(lotPts(lot), buf);
        const win = (d) => { const t = new Date(d + 'T23:59:59Z'); return { from: new Date(t.getTime() - 40 * 864e5).toISOString(), to: t.toISOString() }; };
        const A = win($('[data-a]').value), B = win($('[data-b]').value);
        btn.disabled = true;
        try {
          out.innerHTML = '<p class="muted">⏳ Fecha A: NDVI…</p>'; const na = await satData(P, { index: 'NDVI', ...A });
          const ra = na.date ? { from: day(na.date) + 'T00:00:00Z', to: day(na.date) + 'T23:59:59Z' } : A;
          out.innerHTML = '<p class="muted">⏳ Fecha A: agua (NDWI)…</p>'; const wa = await satData(P, { index: 'NDWI', ...ra });
          out.innerHTML = '<p class="muted">⏳ Fecha B: NDVI…</p>'; const nb = await satData(P, { index: 'NDVI', ...B });
          const rb = nb.date ? { from: day(nb.date) + 'T00:00:00Z', to: day(nb.date) + 'T23:59:59Z' } : B;
          out.innerHTML = '<p class="muted">⏳ Fecha B: agua (NDWI)…</p>'; const wb = await satData(P, { index: 'NDWI', ...rb });
          const ca = TD.coverClass(na.vals, wa.vals), cb = TD.coverClass(nb.vals, wb.vals), px = (na.resM || 10) ** 2, m = TD.changeMatrix(ca, cb, px);
          if (!m.validHa) throw new Error('No hay píxeles despejados en las dos fechas: prueba otras fechas.');
          const G = { w: na.w, h: na.h }, K = TD.COVER.length;
          Object.values(layers).forEach((l) => l.remove()); ctl?.remove();
          layers[`Cobertura A (${dateStr(na.date || A.to)})`] = L.imageOverlay(gridImage(G, (k) => (ca[k] >= 0 ? [...TD.COVER[ca[k]].c, 230] : null)), na.bounds, { opacity: 0.85 });
          layers[`Cobertura B (${dateStr(nb.date || B.to)})`] = L.imageOverlay(gridImage(G, (k) => (cb[k] >= 0 ? [...TD.COVER[cb[k]].c, 230] : null)), na.bounds, { opacity: 0.85 });
          layers['Cambio'] = L.imageOverlay(gridImage(G, (k) => (m.chg[k] >= 0 ? [...TD.COVER[m.chg[k] % K].c, 255] : ca[k] >= 0 ? [0, 0, 0, 60] : null)), na.bounds, { opacity: 0.9 }).addTo(map);
          ctl = L.control.layers({}, layers, { position: 'topright', collapsed: true }).addTo(map);
          const big = m.net.map((v, i) => [i, v]).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1]))[0];
          out.innerHTML = `<div class="kpis">${kpi('Cambió', fmt(m.changedHa, 2) + ' ha', `${fmt(m.changedHa / m.validHa * 100, 1)} % de ${fmt(m.validHa, 1)} ha`)}${kpi('Mayor cambio', `${big[1] >= 0 ? '+' : ''}${fmt(big[1], 2)} ha`, `${esc(TD.COVER[big[0]].n)} ≈ ${fmt0(Math.abs(TD.canchas(big[1])))} canchas de fútbol`)}${kpi('Fechas', `${dateStr(na.date || A.to)} → ${dateStr(nb.date || B.to)}`, `píxel ${fmt0(na.resM || 10)} m`)}</div>
<p class="small">${TD.COVER.map((c, i) => `${sw(c.c)} ${c.n}: ${fmt(m.before[i], 2)} → ${fmt(m.after[i], 2)} ha (<b>${m.net[i] >= 0 ? '+' : ''}${fmt(m.net[i], 2)}</b>)`).join('<br>')}</p>
<p class="muted small">En el mapa «Cambio» cada píxel que cambió toma el color de su cobertura nueva; los grises no cambiaron. Clases: agua NDWI &gt; 0; densa NDVI ≥ 0,6; rala 0,3–0,6; el resto suelo o construido. Las fechas en distinta época (lluvia/verano) cambian el pasto: compara la misma temporada.</p>`;
          $('[data-tab]').innerHTML = `<h3 class="sec">Matriz de cambio (ha)</h3><div class="scroll"><table class="tbl small"><tr><th>A \\ B</th>${TD.COVER.map((c) => `<th>${sw(c.c)} ${esc(c.n)}</th>`).join('')}</tr>${m.M.map((r, i) => `<tr><td>${sw(TD.COVER[i].c)} ${esc(TD.COVER[i].n)}</td>${r.map((v, j) => `<td${i === j ? ' class="muted"' : ''}>${fmt(v, 2)}</td>`).join('')}</tr>`).join('')}</table></div>
<div class="btns"><button class="btn" data-save>💾 Guardar análisis</button><button class="btn" data-csv>📄 Matriz (CSV)</button></div>`;
          res = { m, dateA: na.date || A.to, dateB: nb.date || B.to, buf };
        } catch (err) { out.innerHTML = `<p class="red">Error: ${esc(err.message)}</p><div class="btns"><button class="btn" data-go>Reintentar</button></div>`; }
        btn.disabled = false;
      });
      on(root, '[data-save]', 'click', async (e, b) => {
        if (!res) return; const r = Object.assign(defaults('cambio', pid), { lotID: lid, dateA: res.dateA, dateB: res.dateB, bufferKm: res.buf, changedHa: +res.m.changedHa.toFixed(3), validHa: +res.m.validHa.toFixed(3), matrixJSON: JSON.stringify(res.m.M.map((r2) => r2.map((v) => +v.toFixed(3)))) });
        await save(r); b.disabled = true; b.textContent = '✅ Guardado';
      });
      on(root, '[data-csv]', 'click', () => { if (!res) return; download(`cambios_${(lot.name || 'lote').replace(/\W+/g, '_')}.csv`, toCSV([['A \\ B (ha)', ...TD.COVER.map((c) => c.n)], ...res.m.M.map((r, i) => [TD.COVER[i].n, ...r.map((v) => +v.toFixed(4))])]), 'text/csv'); });
    },
  };
}
