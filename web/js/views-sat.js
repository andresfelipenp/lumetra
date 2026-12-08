// Satélite por lote (Sentinel-2, gratis con cuenta de Copernicus): fechas despejadas, índices, comparación de fechas,
// zonas débiles recurrentes, zonas de productividad multianuales, prescripción de dosis variable y muestreo de suelo por zonas.
import { esc, fmt, fmt0, dateStr, num, toast, list, get, save, saveMany, defaults, kv, toCSV, download, OPERATIONS } from './core.js';
import { kpi, empty, on, lineChart, card } from './ui.js';
import { SAT_INDEX, satData, satSeries, satTrueColor, cfg, useFree, satSourceName, statsDiagText, seriesNote } from './cloud.js';
import { access } from './plans.js';
import { smooth, classify, zoneStats, zonePolygons, samplePoints, gridImage, vegRamp, divRamp, ZONE_COLORS, ZONE_NAMES, prescribe, vraPotential, vraEconomics, packCls, unpackCls, cellLatLon } from './zones.js';
import { quantile, linreg } from './calc.js';
import { geojson, kml, shpPolygons, shpPoints, zip } from './gis.js';
import { makeMap, locateControl } from './maps.js';

const slug = (t) => String(t || 'lote').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\W+/g, '_');
const lotPts = (l) => JSON.parse(l?.boundaryJSON || '[]').map(([lat, lon]) => ({ lat, lon }));
const day = (d) => new Date(d).toISOString().slice(0, 10);
const range1 = (d) => ({ from: day(d) + 'T00:00:00Z', to: day(d) + 'T23:59:59Z' });
const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode(...u8.subarray(i, i + 8192)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const quant = (vals, lo, hi) => Uint8Array.from(vals, (v) => (Number.isFinite(v) ? 1 + Math.round((Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo) * 254) : 0));
const dequant = (q, lo, hi) => Float32Array.from(q, (v) => (v ? lo + (v - 1) / 254 * (hi - lo) : NaN));
/** Valor de la malla en un punto (vecino más cercano). */
const at = (g, vals, lat, lon) => { const [[s, w], [n, e]] = g.bounds; const i = Math.floor((lon - w) / (e - w) * g.w), j = Math.floor((n - lat) / (n - s) * g.h); return i >= 0 && j >= 0 && i < g.w && j < g.h ? vals[j * g.w + i] : NaN; };
const zoneMaps = (lotID) => list('zonemap').filter((z) => z.lotID === lotID).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
export const zoneGrid = (zm) => ({ w: zm.w, h: zm.h, bounds: zm.bounds, cls: unpackCls(zm.cls), vals: zm.q ? dequant(unb64(zm.q), zm.lo, zm.hi) : null });

/** Guarda una malla de zonas como registro «zonemap» (lo leen la prescripción y el muestreo). */
export async function saveZoneMap(pid, lotID, g, vals, cls, meta) {
  const z = { ...defaults('zonemap', pid), lotID, w: g.w, h: g.h, bounds: g.bounds, cls: packCls(cls), lo: meta.lo, hi: meta.hi, q: b64(quant(vals, meta.lo, meta.hi)),
    source: meta.source, index: meta.index || '', label: meta.label, unit: meta.unit || '', zonesJSON: JSON.stringify(zoneStats(g, vals, cls)) };
  await save(z); return z;
}

// ---------- elegir lote ----------
export async function satHome({ pid }) {
  const lots = list('lot', pid).filter((l) => lotPts(l).length >= 3);
  return {
    title: 'Satélite y zonas', back: `#/p/${pid}`,
    html: `<p class="muted">Fuente: ${esc(satSourceName())}.${useFree() && access.has('satelite') ? ' Gratis y sin cuenta.' : ''} Las zonas, prescripciones y muestreos guardados funcionan sin señal.</p>
<p class="muted">Sentinel‑2 pasa cada ~5 días con píxeles de 10 m: sirve para ver zonas dentro del lote, no plantas individuales. Las nubes y sombras se filtran con la capa de clasificación (SCL).</p>
<p class="muted"><small>Contiene datos modificados de Copernicus Sentinel ${new Date().getFullYear()}.</small></p>
<div class="cards">${lots.map((l) => card(`#/p/${pid}/sat/${l.id}`, '🛰️', l.name || 'Lote', `${esc(l.crop)} · ${fmt(l.areaHa, 2)} ha · ${zoneMaps(l.id).length} mapas de zonas`)).join('') || empty('Dibuja primero el borde de un lote.')}</div>`,
  };
}

// ---------- módulo por lote ----------
export async function satLot({ pid, lid }) {
  const lot = get(lid); if (!lot) return { title: 'Lote', html: empty('Lote no encontrado.') };
  const pts = lotPts(lot); if (pts.length < 3) return { title: lot.name, back: `#/p/${pid}/sat`, html: empty('El lote no tiene borde.') };
  const tab = kv.get('satTab') || 'img';
  const zms = zoneMaps(lid);
  const idxOpts = Object.entries(SAT_INDEX).map(([k, v]) => `<option value="${k}">${esc(v.name)}</option>`).join('');
  // zonas débiles/de manejo: solo índices donde «más alto = mejor cultivo» (NDWI y BSI se leen al revés)
  const idxOptsV = Object.entries(SAT_INDEX).filter(([, v]) => !v.inv).map(([k, v]) => `<option value="${k}">${esc(v.name)}</option>`).join('');
  return {
    title: '🛰️ ' + (lot.name || 'Lote'), back: `#/p/${pid}/sat`,
    html: `<div class="map tall" data-map></div><div class="legend" data-leg></div><p class="muted" data-info>Toca el mapa para ver el valor del píxel.</p>
<div class="tabs">${[['img', 'Imágenes'], ['deb', 'Zonas débiles'], ['zon', 'Zonas de productividad'], ['rx', 'Dosis variable'], ['mue', 'Muestreo de suelo']].map(([k, l]) => `<button data-t="${k}" class="${k === tab ? 'on' : ''}">${l}</button>`).join('')}</div>
<section data-p="img" ${tab === 'img' ? '' : 'hidden'}>
 <div class="toolbar"><select data-idx>${idxOpts}</select><select data-days><option value="120">4 meses</option><option value="365" selected>12 meses</option><option value="730">2 años</option></select><button class="btn primary" data-dates>Buscar fechas despejadas</button></div>
 <p class="muted" data-ihelp></p><div data-series></div>
 <div class="toolbar"><label class="row check"><input type="checkbox" data-stretch checked> <span>Contrastado (realza diferencias dentro del lote; quítalo para ver el valor absoluto)</span></label><button class="btn" data-tc>Color real</button><button class="btn" data-savedate>💾 Guardar esta fecha como mapa</button><a class="btn" href="#/p/${pid}/historial">📈 Historial</a><a class="btn" href="#/p/${pid}/comparar/${lid}">🗺️ Comparar mapas</a></div>
 <div class="panel"><h3>Comparar dos fechas</h3><div class="toolbar"><select data-da></select><span>→</span><select data-db></select><button class="btn" data-cmp>Comparar</button></div><div data-cmpout></div></div>
</section>
<section data-p="deb" ${tab === 'deb' ? '' : 'hidden'}>
 <p class="muted">Busca las zonas que salen por debajo del resto del lote en varias fechas despejadas (no en una sola, que puede ser una nube mal filtrada). Una zona que se repite merece visita: drenaje, compactación, plagas, fallas de riego o de fertilización.</p>
 <div class="toolbar"><select data-didx>${idxOptsV}</select><select data-dn><option value="4">últimas 4 fechas</option><option value="6" selected>últimas 6 fechas</option><option value="8">últimas 8 fechas</option></select><button class="btn primary" data-deb>Calcular zonas débiles</button></div><div data-debout></div>
</section>
<section data-p="zon" ${tab === 'zon' ? '' : 'hidden'}>
 <p class="muted">Zonas de productividad estables: percentil del índice por píxel en todas las pasadas despejadas de varios años, suavizado 3×3 y dividido en terciles (baja, media, alta). En cultivos perennes (café, cacao, frutales) usa la mediana; en anuales, el percentil 90 (pico de vigor de cada ciclo).</p>
 <div class="toolbar"><select data-zidx>${idxOptsV}</select><select data-zy><option value="1">1 año</option><option value="2">2 años</option><option value="3" selected>3 años</option><option value="5">5 años</option></select><select data-zp><option value="0.5">Mediana</option><option value="0.9">Percentil 90 (pico)</option></select><button class="btn primary" data-zrun>Calcular zonas</button></div>
 <div data-zout></div>
 <h3>Mapas de zonas guardados</h3><div class="list" data-zlist>${zms.map((z) => `<a class="item" data-zm="${z.id}"><b>${esc(z.label)}</b><small>${z.source} · ${dateStr(z.createdAt)} · ${JSON.parse(z.zonesJSON).map((x) => `${ZONE_NAMES[x.z]} ${fmt(x.ha, 2)} ha`).join(' · ')}</small></a>`).join('') || empty('Aún no hay mapas de zonas. Calcula uno arriba o créalo desde el mapa de rendimiento.')}</div>
</section>
<section data-p="rx" ${tab === 'rx' ? '' : 'hidden'}>${zms.length ? `
 <div class="frm"><label class="fld"><span>Mapa de zonas</span><select data-rzm>${zms.map((z) => `<option value="${z.id}">${esc(z.label)}</option>`).join('')}</select></label>
 <div class="grid3"><label class="fld"><span>Labor</span><select data-rop>${['Fertilización', 'Siembra', 'Encalado / enmienda', 'Aspersión', 'Riego'].map((o) => `<option>${o}</option>`).join('')}</select></label>
 <label class="fld"><span>Producto</span><input data-rprod placeholder="ej. Urea 46 %"></label><label class="fld"><span>Unidad</span><select data-runit><option>kg/ha</option><option>L/ha</option><option>semillas/ha</option><option>plantas/ha</option><option>mm</option></select></label>
 <label class="fld"><span>Dosis base</span><input type="number" step="any" data-rbase value="200"></label>
 <label class="fld"><span>Estrategia</span><select data-rstr><option value="optimizar">Optimizar: −% baja, +% alta</option><option value="ahorro">Ahorro: solo −% en la baja</option><option value="manual">Manual por zona</option></select></label>
 <label class="fld"><span>Invertir (más dosis en la zona baja)</span><select data-rinv><option value="0">No</option><option value="1">Sí (enmiendas correctivas)</option></select></label>
 <label class="fld"><span>% en zona baja</span><input type="number" step="any" data-rlow value="10"></label><label class="fld"><span>% en zona alta</span><input type="number" step="any" data-rhigh value="10"></label>
 <label class="fld"><span>Manual: baja / media / alta</span><input data-rman placeholder="180 200 220"></label></div>
 <h3 class="sec">Economía (opcional)</h3><div class="grid3"><label class="fld"><span>Precio del insumo (COP por unidad)</span><input type="number" step="any" data-rprice value="0"></label><label class="fld"><span>Rendimiento esperado (t/ha)</span><input type="number" step="any" data-ryield value="0"></label><label class="fld"><span>Precio de venta (COP/t)</span><input type="number" step="any" data-rcrop value="0"></label><label class="fld"><span>Respuesta esperada en zona alta (%)</span><input type="number" step="any" data-rresp value="2"></label></div></div>
 <button class="btn primary" data-rcalc>Calcular prescripción</button><div data-rout></div>` : empty('Primero calcula o guarda un mapa de zonas.')}
</section>
<section data-p="mue" ${tab === 'mue' ? '' : 'hidden'}>${zms.length ? `
 <p class="muted">Muestreo dirigido por zonas: los puntos caen en el centro de cada zona (lo más lejos posible de su borde), separados entre sí. Mezcla en cada punto 10–15 submuestras en un radio de ~10 m a 0–20 cm de profundidad (ICA / guías de muestreo de suelos) y rotula con el código.</p>
 <div class="toolbar"><select data-mzm>${zms.map((z) => `<option value="${z.id}">${esc(z.label)}</option>`).join('')}</select><label>Puntos por zona <input type="number" data-mn value="3" min="1" max="10" style="width:4rem"></label><label>Separación mínima (m) <input type="number" data-msep value="30" style="width:5rem"></label><button class="btn primary" data-mrun>Generar puntos</button></div><div data-mout></div>` : empty('Primero calcula o guarda un mapa de zonas.')}
</section>`,
    mount(root) {
      const $ = (s) => root.querySelector(s);
      const map = makeMap($('[data-map]')); locateControl(map);
      const border = L.polygon(pts.map((p) => [p.lat, p.lon]), { color: '#ffd60a', weight: 2, fill: false }).addTo(map);
      setTimeout(() => { map.invalidateSize(); map.fitBounds(border.getBounds().pad(0.15)); }, 120);
      let overlay = null, cur = null; const marks = L.layerGroup().addTo(map), cache = new Map();
      const show = (g, color, legend, valsForClick, fmtV) => {
        overlay?.remove(); overlay = L.imageOverlay(gridImage(g, color), g.bounds, { opacity: 0.85 }).addTo(map); overlay.getElement().style.imageRendering = 'pixelated';
        $('[data-leg]').innerHTML = legend || ''; cur = valsForClick ? { g, vals: valsForClick, fmtV } : null;
      };
      const vegLegend = (lo, hi, name, inv) => `<span>${fmt(lo, 2)}</span><i style="background:linear-gradient(90deg,${[0, 0.3, 0.5, 0.7, 1].map((f) => `rgb(${vegRamp(inv ? 1 - f : f)})`).join(',')})"></i><span>${fmt(hi, 2)} ${esc(name)}</span>`;
      const zoneLegend = () => ZONE_NAMES.map((n, i) => `<span><i class="sw" style="background:rgb(${ZONE_COLORS[i]})"></i>${n}</span>`).join(' ');
      map.on('click', (e) => {
        if (!cur) return; const v = at(cur.g, cur.vals, e.latlng.lat, e.latlng.lng);
        L.popup().setLatLng(e.latlng).setContent(`${Number.isFinite(v) ? cur.fmtV(v) : 'Sin dato'}<br><a href="#" data-note="${e.latlng.lat},${e.latlng.lng}">📝 Nota de campo aquí</a>`).openOn(map);
      });
      document.addEventListener('click', noteHandler);
      async function noteHandler(e) {
        const a = e.target.closest?.('[data-note]'); if (!a) return; e.preventDefault();
        const [lat, lon] = a.dataset.note.split(',').map(Number);
        const c = defaults('crop', pid); Object.assign(c, { lotID: lid, crop: lot.crop, latitude: lat, longitude: lon, notes: 'Revisar: zona señalada desde el satélite.' });
        await save(c); location.hash = `#/p/${pid}/e/crop/${c.id}`;
      }
      const busy = (el, m) => (el.innerHTML = `<p class="muted">⏳ ${m}</p>`);
      const fail = (el, e) => (el.innerHTML = `<p class="red">${esc(e.message)}</p>`);
      on(root, '[data-t]', 'click', (e, b) => { kv.set('satTab', b.dataset.t); root.querySelectorAll('[data-t]').forEach((x) => x.classList.toggle('on', x === b)); root.querySelectorAll('[data-p]').forEach((s) => (s.hidden = s.dataset.p !== b.dataset.t)); marks.clearLayers(); map.closePopup(); });

      // ---- imágenes por fecha ----
      const help = () => ($('[data-ihelp]').textContent = SAT_INDEX[$('[data-idx]').value].help);
      help(); on(root, '[data-idx]', 'change', () => { help(); $('[data-dates]').click(); });
      if (tab === 'img') setTimeout(() => $('[data-dates]')?.click(), 300); // carga sola al abrir: el índice se ve sin tocar nada
      let series = [];
      async function getDate(idx, d) {
        const key = idx + d; if (cache.has(key)) return cache.get(key);
        const r = await satData(pts, { index: idx, ...range1(d) }); cache.set(key, r); return r;
      }
      let curDate = null;
      async function showDate(d) {
        curDate = d;
        const idx = $('[data-idx]').value, I = SAT_INDEX[idx];
        $('[data-info]').textContent = `⏳ Descargando ${I.name} del ${dateStr(d)}…`;
        try {
          const g = await getDate(idx, d), v = [...g.vals].filter(Number.isFinite).sort((a, b) => a - b);
          if (!v.length) throw new Error('Esa fecha no tiene píxeles despejados sobre el lote.');
          const st = $('[data-stretch]').checked, lo = st ? quantile(v, 0.02) : I.lo, hi = st ? quantile(v, 0.98) : I.hi;
          show(g, (k) => { if (!Number.isFinite(g.vals[k])) return null; const f = (g.vals[k] - lo) / ((hi - lo) || 1); return vegRamp(I.inv ? 1 - f : f); }, vegLegend(lo, hi, I.name, I.inv), g.vals, (x) => `${I.name} ${fmt(x, 3)}`);
          $('[data-info]').innerHTML = `${I.name} · ${dateStr(d)} · media ${fmt(v.reduce((a, b) => a + b, 0) / v.length, 3)} · ${fmt0(v.length)} píxeles de ${fmt0(g.resM)} m. Toca el mapa para ver un valor o dejar una nota.`;
        } catch (e) { $('[data-info]').innerHTML = `<span class="red">${esc(e.message)}</span>`; }
      }
      let buscando = null; // evita dos búsquedas iguales a la vez (la automática al abrir y un toque al botón)
      on(root, '[data-dates]', 'click', async () => {
        const clave = $('[data-idx]').value + '|' + $('[data-days]').value; if (buscando === clave) return; buscando = clave;
        try { await buscarFechas(); } finally { if (buscando === clave) buscando = null; }
      });
      const buscarFechas = async () => {
        const out = $('[data-series]'), idx = $('[data-idx]').value; busy(out, `Buscando fechas despejadas de ${SAT_INDEX[idx].name} (10–40 s)…`); $('[data-info]').textContent = '⏳ Cargando imagen satelital…';
        try {
          const all = await satSeries(pts, idx, +$('[data-days]').value);
          series = all.filter((x) => x.validPct >= 60);
          if (series.length) { kv.set(`sat_${idx}_${lid}`, { series, at: Date.now() }); if (idx === 'NDVI') kv.set('ndvi_' + lid, { series, at: Date.now() }); }
          if (!series.length) return (out.innerHTML = empty(all.diag ? statsDiagText(all.diag) : 'No hubo fechas con al menos 60 % del lote despejado.'));
          out.innerHTML = `${seriesNote(all) ? `<p class="muted">${esc(seriesNote(all))}</p>` : ''}${lineChart([{ name: SAT_INDEX[idx].name, color: '#30d158', dots: true, pts: series.map((x) => [Date.parse(x.date), x.mean]) }], { yLabel: SAT_INDEX[idx].name, xFmt: (x) => new Date(x).toLocaleDateString('es-CO', { month: 'short', year: '2-digit' }) })}
<div class="chips">${series.slice().reverse().map((x) => `<button class="chip" data-d="${x.date}">${dateStr(x.date)} · ${fmt(x.mean, 2)} <small>${fmt0(x.validPct)} %</small></button>`).join('')}</div>`;
          const opts = series.map((x) => `<option value="${x.date}">${dateStr(x.date)}</option>`).join('');
          $('[data-da]').innerHTML = opts; $('[data-db]').innerHTML = opts; $('[data-db]').selectedIndex = series.length - 1; $('[data-da]').selectedIndex = Math.max(0, series.length - 2);
          showDate(series.at(-1).date);
        } catch (e) { fail(out, e); $('[data-info]').innerHTML = `<span class="red">⚠️ ${esc(e.message)}</span>`; }
      };
      on(root, '[data-d]', 'click', (e, b) => { root.querySelectorAll('[data-d]').forEach((x) => x.classList.toggle('on', x === b)); showDate(b.dataset.d); });
      on(root, '[data-stretch]', 'change', () => { const b = root.querySelector('[data-d].on') || root.querySelector('[data-d]'); if (b) showDate(b.dataset.d); });
      on(root, '[data-tc]', 'click', async () => {
        const d = root.querySelector('[data-d].on')?.dataset.d || series.at(-1)?.date; if (!d) return toast('Primero busca las fechas despejadas.');
        try { const r = await satTrueColor(pts, range1(d).from, range1(d).to); overlay?.remove(); overlay = L.imageOverlay(URL.createObjectURL(r.blob), r.bounds).addTo(map); cur = null; $('[data-leg]').innerHTML = `Color real · ${dateStr(d)}`; } catch (e) { toast(e.message); }
      });
      on(root, '[data-savedate]', 'click', async () => {
        if (!curDate) return toast('Busca las fechas despejadas y elige una.');
        const idx = $('[data-idx]').value, I = SAT_INDEX[idx], g = await getDate(idx, curDate);
        const sm = smooth(g, g.vals), { cls } = classify(g, sm);
        await saveZoneMap(pid, lid, g, g.vals, cls, { source: 'satélite', index: idx, label: `${I.name} ${dateStr(curDate)}`, lo: I.lo, hi: I.hi, unit: '' });
        toast('Mapa guardado: compáralo en «Comparar mapas»');
      });
      on(root, '[data-cmp]', 'click', async () => {
        const out = $('[data-cmpout]'), idx = $('[data-idx]').value, A = $('[data-da]').value, B = $('[data-db]').value, I = SAT_INDEX[idx];
        if (!A || !B || A === B) return toast('Elige dos fechas distintas (busca primero las fechas despejadas).');
        busy(out, 'Comparando…');
        try {
          const [ga, gb] = await Promise.all([getDate(idx, A), getDate(idx, B)]);
          const diff = Float32Array.from(gb.vals, (v, k) => v - ga.vals[k]); // fecha B − fecha A
          const v = [...diff].filter(Number.isFinite); if (!v.length) throw new Error('Sin píxeles comunes despejados.');
          const m = Math.max(0.05, quantile(v.map(Math.abs).sort((a, b) => a - b), 0.98));
          show(ga, (k) => (Number.isFinite(diff[k]) ? divRamp(diff[k] / m) : null), `<span>−${fmt(m, 2)}</span><i style="background:linear-gradient(90deg,rgb(${divRamp(-1)}),#fff,rgb(${divRamp(1)}))"></i><span>+${fmt(m, 2)} (cambio de ${esc(I.name)})</span>`, diff, (x) => `Cambio ${x >= 0 ? '+' : ''}${fmt(x, 3)}`);
          const down = v.filter((x) => x < -0.05).length / v.length * 100, up = v.filter((x) => x > 0.05).length / v.length * 100;
          out.innerHTML = `<div class="kpis">${kpi('Cambio medio', (v.reduce((a, b) => a + b, 0) / v.length >= 0 ? '+' : '') + fmt(v.reduce((a, b) => a + b, 0) / v.length, 3))}${kpi('Área que bajó > 0,05', fmt(down, 1) + ' %', down > 15 ? '<span class="orange">revisa en campo</span>' : '')}${kpi('Área que subió > 0,05', fmt(up, 1) + ' %')}</div><p class="muted">Rojo: bajó de ${dateStr(A)} a ${dateStr(B)} · verde: subió. Cambios menores a ±0,05 suelen ser ruido (atmósfera, ángulo solar).</p>`;
        } catch (e) { fail(out, e); }
      });

      // ---- zonas débiles recurrentes ----
      on(root, '[data-deb]', 'click', async () => {
        const out = $('[data-debout]'), idx = $('[data-didx]').value, N = +$('[data-dn]').value, I = SAT_INDEX[idx];
        busy(out, `Buscando fechas despejadas de ${SAT_INDEX[idx].name} (10–40 s)…`); $('[data-info]').textContent = '⏳ Cargando imagen satelital…';
        try {
          const ser = (await satSeries(pts, idx, 365)).filter((x) => x.validPct >= 70).slice(-N);
          if (ser.length < 3) throw new Error('Se necesitan al menos 3 fechas despejadas en el último año.');
          let g0 = null; const cnt = [], obs = [];
          for (const [n, x] of ser.entries()) {
            busy(out, `Descargando fecha ${n + 1} de ${ser.length}…`);
            const g = await getDate(idx, x.date); g0 = g0 || g;
            const v = [...g.vals].filter(Number.isFinite).sort((a, b) => a - b), med = quantile(v, 0.5);
            const mad = quantile(v.map((y) => Math.abs(y - med)).sort((a, b) => a - b), 0.5) * 1.4826 || 0.01; // desviación robusta
            g.vals.forEach((y, k) => { if (!Number.isFinite(y)) return; obs[k] = (obs[k] || 0) + 1; if ((y - med) / mad < -1) cnt[k] = (cnt[k] || 0) + 1; });
          }
          const freq = Float32Array.from({ length: g0.w * g0.h }, (_, k) => (obs[k] >= 2 ? (cnt[k] || 0) / obs[k] : NaN));
          show(g0, (k) => (Number.isFinite(freq[k]) ? (freq[k] >= 0.5 ? [215, 48, 39, 230] : freq[k] > 0 ? [254, 224, 139, 160] : [26, 152, 80, 90]) : null), '<span><i class="sw" style="background:rgb(215,48,39)"></i>Débil en ≥ 50 % de las fechas</span> <span><i class="sw" style="background:rgb(254,224,139)"></i>a veces</span> <span><i class="sw" style="background:rgb(26,152,80)"></i>normal</span>', freq, (x) => `Débil en ${fmt0(x * 100)} % de las fechas`);
          const weak = Int8Array.from(freq, (f) => (f >= 0.5 ? 0 : -1)), nWeak = weak.filter((c) => c === 0).length, tot = freq.filter(Number.isFinite).length;
          const ha = nWeak * g0.resM * g0.resM / 1e4;
          const spots = nWeak ? samplePoints(g0, weak, 6, 40, 1) : [];
          marks.clearLayers(); spots.forEach((p, i) => L.marker([p.lat, p.lon], { title: 'Revisar ' + (i + 1) }).bindPopup(`Revisar ${i + 1}<br><a href="#" data-note="${p.lat},${p.lon}">📝 Nota de campo aquí</a>`).addTo(marks));
          out.innerHTML = `<div class="kpis">${kpi('Fechas analizadas', fmt0(ser.length), `${dateStr(ser[0].date)} – ${dateStr(ser.at(-1).date)}`)}${kpi('Área débil recurrente', fmt(ha, 2) + ' ha', fmt(nWeak / (tot || 1) * 100, 1) + ' % del lote')}${kpi('Puntos para revisar', fmt0(spots.length))}</div>
<p class="muted">Débil = ${esc(I.name)} más de una desviación robusta por debajo de la mediana del lote en esa fecha. ${spots.length ? 'Los marcadores son los centros de las manchas más grandes: ve con el GPS y registra lo que encuentres.' : 'No hay manchas que se repitan: el lote se comporta parejo.'}</p>
${spots.length ? `<div class="btns"><button class="btn" data-spkml>Descargar puntos (KML)</button></div>` : ''}`;
          root._spots = spots;
        } catch (e) { fail(out, e); }
      });
      on(root, '[data-spkml]', 'click', () => download(`revisar_${slug(lot.name)}.kml`, kml('Puntos a revisar', root._spots.map((p, i) => ({ name: 'Revisar ' + (i + 1), lat: p.lat, lon: p.lon, props: { lote: lot.name } }))), 'application/vnd.google-earth.kml+xml'));

      // ---- zonas de productividad ----
      let lastZ = null;
      const showZones = (g, vals, cls, label) => {
        show(g, (k) => (cls[k] >= 0 ? [...ZONE_COLORS[cls[k]], 220] : null), zoneLegend(), vals, (x) => `${label}: ${fmt(x, 3)}`);
      };
      const zoneTable = (st, unit) => `<table class="tbl"><tr><th>Zona</th><th>Área</th><th>%</th><th>Media</th></tr>${st.map((z) => `<tr><td><i class="sw" style="background:rgb(${ZONE_COLORS[z.z]})"></i>${ZONE_NAMES[z.z]}</td><td>${fmt(z.ha, 2)} ha</td><td>${fmt(z.pct, 0)} %</td><td>${fmt(z.mean, 3)} ${esc(unit)}</td></tr>`).join('')}</table>`;
      on(root, '[data-zrun]', 'click', async () => {
        const out = $('[data-zout]'), idx = $('[data-zidx]').value, y = +$('[data-zy]').value, p = +$('[data-zp]').value, I = SAT_INDEX[idx];
        busy(out, `Procesando ${y} años de imágenes en Copernicus (puede tardar un minuto)…`);
        try {
          const to = new Date(), from = new Date(Date.now() - y * 365.25 * 864e5);
          const g = await satData(pts, { index: idx, from: from.toISOString(), to: to.toISOString(), mode: 'pct', p });
          const sm = smooth(g, g.vals); if (!sm.some(Number.isFinite)) throw new Error('No hubo suficientes pasadas despejadas.');
          const { cls } = classify(g, sm), st = zoneStats(g, sm, cls), pot = vraPotential(st);
          const label = `${I.name} ${p === 0.5 ? 'mediana' : 'p90'} ${from.getFullYear()}–${to.getFullYear()}`;
          lastZ = { g, sm, cls, label, idx, I };
          showZones(g, sm, cls, I.name);
          out.innerHTML = `${zoneTable(st, '')}${pot ? `<div class="kpis">${kpi('Potencial de dosis variable', pot.label, `contraste ${fmt(pot.contrast, 1)} % · tratable ${fmt0(pot.treat)} %`)}</div>` : ''}${correlation(g, sm)}<div class="btns"><button class="btn primary" data-zsave>Guardar mapa de zonas</button></div>`;
        } catch (e) { fail(out, e); }
      });
      /** Correlación con los pesajes del lote (valida las zonas con cosecha real). */
      function correlation(g, vals) {
        const hs = list('harvest', pid).filter((h) => h.lotID === lid && h.latitude && h.kg > 0);
        if (hs.length < 5) return '<p class="muted">Con 5 o más pesajes georreferenciados en este lote verás aquí la correlación entre las zonas y la cosecha real.</p>';
        const xy = hs.map((h) => [at(g, vals, h.latitude, h.longitude), h.areaM2 > 0 ? h.kg / h.areaM2 * 10 : h.plants > 0 ? h.kg / h.plants : h.kg]).filter(([x]) => Number.isFinite(x));
        if (xy.length < 5) return '';
        const r = linreg(xy.map((a) => a[0]), xy.map((a) => a[1])); if (!r) return '';
        const rr = Math.sign(r.b) * Math.sqrt(Math.max(0, r.r2));
        return `<div class="kpis">${kpi('Correlación con la cosecha', 'r = ' + fmt(rr, 2), `${xy.length} pesajes · R² ${fmt(r.r2, 2)}`)}</div><p class="muted">${rr > 0.5 ? 'Las zonas explican bien la cosecha: úsalas con confianza.' : rr > 0.3 ? 'Relación moderada: úsalas, y valida con más pesajes.' : 'Relación débil: el índice satelital no está reflejando la cosecha en este lote (sombra, arvenses o manejo). Prefiere zonas desde el mapa de rendimiento.'}</p>`;
      }
      on(root, '[data-zsave]', 'click', async () => {
        if (!lastZ) return; const { g, sm, cls, label, I } = lastZ;
        await saveZoneMap(pid, lid, g, sm, cls, { source: 'satélite', index: lastZ.idx, label, lo: I.lo, hi: I.hi, unit: '' });
        toast('Mapa de zonas guardado'); location.reload();
      });
      on(root, '[data-zm]', 'click', (e, a) => {
        const zm = get(a.dataset.zm), z = zoneGrid(zm); showZones(z, z.vals || new Float32Array(z.w * z.h), z.cls, zm.label);
        $('[data-zout]').innerHTML = zoneTable(JSON.parse(zm.zonesJSON), zm.unit) + (z.vals ? correlation(z, z.vals) : '');
      });

      // ---- prescripción ----
      on(root, '[data-rcalc]', 'click', () => {
        const zm = get($('[data-rzm]').value), z = zoneGrid(zm), st = JSON.parse(zm.zonesJSON);
        const base = num($('[data-rbase]').value), unit = $('[data-runit]').value, prod = $('[data-rprod]').value || 'Producto', op = $('[data-rop]').value;
        const rx = prescribe(st, { base, strategy: $('[data-rstr]').value, pLow: num($('[data-rlow]').value), pHigh: num($('[data-rhigh]').value), manual: ($('[data-rman]').value.match(/[\d.,]+/g) || []).map(num), invert: $('[data-rinv]').value === '1' });
        const price = num($('[data-rprice]').value), ec = vraEconomics(rx, { base, price, yieldT: num($('[data-ryield]').value), cropPrice: num($('[data-rcrop]').value), respPct: num($('[data-rresp]').value) }), pot = vraPotential(st);
        const rate = (k) => rx.find((r) => r.z === z.cls[k])?.rate;
        const rmin = Math.min(...rx.map((r) => r.rate)), rmax = Math.max(...rx.map((r) => r.rate));
        show(z, (k) => (z.cls[k] >= 0 ? [...vegRamp(rmax > rmin ? (rate(k) - rmin) / (rmax - rmin) : 0.5), 220] : null), vegLegend(rmin, rmax, unit), Float32Array.from(z.cls, (c, k) => (c >= 0 ? rate(k) : NaN)), (x) => `${fmt(x, 1)} ${unit}`);
        $('[data-rout]').innerHTML = `<table class="tbl"><tr><th>Zona</th><th>Área</th><th>Dosis</th><th>Total</th></tr>${rx.map((r) => `<tr><td><i class="sw" style="background:rgb(${ZONE_COLORS[r.z]})"></i>${ZONE_NAMES[r.z]}</td><td>${fmt(r.ha, 2)} ha</td><td>${fmt(r.rate, 1)} ${esc(unit)}</td><td>${fmt(r.rate * r.ha, 1)} ${esc(unit.split('/')[0])}</td></tr>`).join('')}</table>
<div class="kpis">${kpi('Total de producto', fmt(ec.product, 1) + ' ' + esc(unit.split('/')[0]), `vs ${fmt(rx.reduce((s, r) => s + r.ha * base, 0), 1)} con dosis fija`)}${pot ? kpi('Potencial', pot.label, `contraste ${fmt(pot.contrast, 1)} %`) : ''}${price ? (ec.saving >= 0 ? kpi('Ahorro en insumo', '$' + fmt0(ec.saving)) : kpi('Costo extra en insumo', '$' + fmt0(-ec.saving))) + kpi('Beneficio estimado', '$' + fmt0(ec.net), '$' + fmt0(ec.perHa) + '/ha') : ''}</div>
<p class="muted">Estimación simplificada: la respuesta real depende del cultivo, el clima y la máquina. Deja una franja de control con la dosis fija y compárala en la cosecha (pesajes) o con el NDVI.</p>
<div class="btns"><button class="btn primary" data-rshp>Shapefile para el controlador</button><button class="btn" data-rgj>GeoJSON</button><button class="btn" data-rkml>KML</button><button class="btn" data-rcsv>CSV por zona</button><button class="btn" data-rsave>Guardar como labor planificada</button></div>`;
        root._rx = { zm, z, rx, unit, prod, op, base };
      });
      const rxFeat = () => { const { z, rx } = root._rx; return zonePolygons(z, z.cls).map((p) => ({ pts: p.pts, props: { zona: ZONE_NAMES[p.z], RATE: +rx[p.z].rate.toFixed(2) } })); };
      const rxName = () => `prescripcion_${slug(lot.name)}_${new Date().toISOString().slice(0, 10)}`;
      on(root, '[data-rshp]', 'click', () => { const n = rxName(); download(n + '.zip', zip(shpPolygons(n, rxFeat(), [{ name: 'zona', type: 'C', len: 6 }, { name: 'RATE', type: 'N', len: 12, dec: 2 }])), 'application/zip'); });
      on(root, '[data-rgj]', 'click', () => download(rxName() + '.geojson', geojson(rxFeat().map((f) => { const r = f.pts.map((p) => [p.lon, p.lat]); r.push(r[0]); return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [r] }, properties: { ...f.props, unidad: root._rx.unit, producto: root._rx.prod } }; })), 'application/geo+json'));
      on(root, '[data-rkml]', 'click', () => download(rxName() + '.kml', kml('Prescripción ' + lot.name, [], rxFeat().map((f) => ({ name: `${f.props.zona} ${f.props.RATE} ${root._rx.unit}`, pts: f.pts, props: f.props }))), 'application/vnd.google-earth.kml+xml'));
      on(root, '[data-rcsv]', 'click', () => download(rxName() + '.csv', toCSV([['zona', 'area_ha', 'dosis', 'unidad', 'total'], ...root._rx.rx.map((r) => [ZONE_NAMES[r.z], r.ha.toFixed(3), r.rate.toFixed(2), root._rx.unit, (r.rate * r.ha).toFixed(2)])])));
      on(root, '[data-rsave]', 'click', async () => {
        const { rx, unit, prod, op } = root._rx, a = defaults('activity', pid);
        Object.assign(a, { lotID: lid, type: ACT[op] || 'Otra', product: prod, dose: rx.reduce((s, r) => s + r.rate * r.ha, 0) / rx.reduce((s, r) => s + r.ha, 0), unit: unit === 'kg/ha' || unit === 'L/ha' ? unit : 'kg/ha', areaHa: rx.reduce((s, r) => s + r.ha, 0),
          notes: `Dosis variable por zonas (${root._rx.zm.label}): ` + rx.map((r) => `${ZONE_NAMES[r.z]} ${fmt(r.rate, 1)} ${unit} en ${fmt(r.ha, 2)} ha`).join('; ') });
        await save(a); toast('Labor planificada guardada en «Labores y costos»');
      });

      // ---- muestreo de suelo ----
      on(root, '[data-mrun]', 'click', () => {
        const zm = get($('[data-mzm]').value), z = zoneGrid(zm);
        const sp = samplePoints(z, z.cls, Math.max(1, Math.min(10, +$('[data-mn]').value || 3)), num($('[data-msep]').value) || 30);
        marks.clearLayers(); show(z, (k) => (z.cls[k] >= 0 ? [...ZONE_COLORS[z.cls[k]], 150] : null), zoneLegend());
        sp.forEach((p) => L.marker([p.lat, p.lon], { title: `Z${p.z + 1}-${p.n}` }).bindTooltip(`Z${p.z + 1}-${p.n}`, { permanent: true, direction: 'top' }).addTo(marks));
        $('[data-mout]').innerHTML = `<div class="list">${sp.map((p) => `<div class="item"><b>Z${p.z + 1}-${p.n} · ${ZONE_NAMES[p.z]}</b><small>${p.lat.toFixed(6)}, ${p.lon.toFixed(6)} · a ${fmt0(p.edgeM)} m del borde de la zona</small></div>`).join('')}</div>
<div class="btns"><button class="btn primary" data-msave>Crear las ${sp.length} muestras en «Suelos»</button><button class="btn" data-mkml>KML para navegar</button><button class="btn" data-mcsv>CSV</button></div>`;
        root._sp = { sp, zm };
      });
      on(root, '[data-msave]', 'click', async () => {
        const { sp, zm } = root._sp, pre = (lot.code || lot.name || 'L').replace(/\W+/g, '').slice(0, 6).toUpperCase();
        await saveMany(sp.map((p) => Object.assign(defaults('soil', pid), { lotID: lid, sampleCode: `${pre}-Z${p.z + 1}-${p.n}`, latitude: p.lat, longitude: p.lon, depthCm: 20, notes: `Muestreo por zonas (${zm.label}), zona ${ZONE_NAMES[p.z]}.` })));
        toast(`${sp.length} muestras creadas. Llena los resultados del laboratorio cuando lleguen.`); location.hash = `#/p/${pid}/l/soil`;
      });
      on(root, '[data-mkml]', 'click', () => download('muestreo_suelo.kml', kml('Muestreo ' + lot.name, root._sp.sp.map((p) => ({ name: `Z${p.z + 1}-${p.n}`, lat: p.lat, lon: p.lon, props: { zona: ZONE_NAMES[p.z] } }))), 'application/vnd.google-earth.kml+xml'));
      on(root, '[data-mcsv]', 'click', () => download('muestreo_suelo.csv', toCSV([['codigo', 'zona', 'lat', 'lon'], ...root._sp.sp.map((p) => [`Z${p.z + 1}-${p.n}`, ZONE_NAMES[p.z], p.lat.toFixed(7), p.lon.toFixed(7)])])));

      // al abrir: mostrar el último mapa de zonas guardado
      if (zms[0]) { const z = zoneGrid(zms[0]); show(z, (k) => (z.cls[k] >= 0 ? [...ZONE_COLORS[z.cls[k]], 200] : null), zoneLegend() + ` · ${esc(zms[0].label)}`, z.vals, (x) => `${zms[0].label}: ${fmt(x, 3)}`); }
      return () => document.removeEventListener('click', noteHandler);
    },
  };
}
const ACT = { 'Fertilización': 'Fertilización', 'Siembra': 'Siembra', 'Encalado / enmienda': 'Fertilización', 'Aspersión': 'Aplicación fitosanitaria', 'Riego': 'Riego' };
