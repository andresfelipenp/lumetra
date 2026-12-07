// Pantallas de ingeniería agrícola: ET₀ FAO-56, balance hídrico del lote, diseño de riego (goteo, aspersión, uniformidad),
// fertilización por análisis de suelo, erosión USLE con curvas de nivel y costos por lote.
// Todo calcula sin señal; el clima y la elevación se guardan en el teléfono la última vez que hubo red.
// Cada cálculo guardado es un registro (sube a Supabase solo) con historial y comparación A contra B.
import { esc, fmt, fmt0, dateStr, num, toast, list, get, save, defaults, kv, getGPS, nowISO } from './core.js';
import { kpi, empty, on, lineChart, barChart, modal } from './ui.js';
import * as A from './agri.js';
import { cameraButtons, storePhoto, fileToJpeg } from './views-agro.js';
import { makeMap } from './maps.js';
import { METRICS } from './views-compare.js';

const lotsOf = (pid) => list('lot', pid).sort((a, b) => String(a.name).localeCompare(String(b.name)));
const lotPts = (l) => JSON.parse(l?.boundaryJSON || '[]');
const numIn = (k, l, v, u = '', h = '') => `<label class="fld"><span>${esc(l)}</span><div class="inp"><input type="number" inputmode="decimal" step="any" data-k="${k}" value="${v}">${u ? `<span class="unit">${esc(u)}</span>` : ''}</div>${h ? `<small>${h}</small>` : ''}</label>`;
const selIn = (k, l, opts, v) => `<label class="fld"><span>${esc(l)}</span><select data-k="${k}">${opts.map((o) => { const [val, lab] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(val)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(lab)}</option>`; }).join('')}</select></label>`;
const vals = (root) => Object.fromEntries([...root.querySelectorAll('[data-k]')].map((i) => [i.dataset.k, i.type === 'checkbox' ? i.checked : i.tagName === 'SELECT' || i.type === 'text' || i.type === 'date' ? i.value : num(i.value)]));
const live = (root, fn) => { const f = () => { try { fn(vals(root)); } catch (e) { console.error(e); } }; root.addEventListener('input', f); root.addEventListener('change', f); f(); };
const setV = (root, k, v) => { const i = root.querySelector(`[data-k="${k}"]`); if (i && v !== undefined && v !== null && v !== '') i.value = v; };
const okTag = (ok, y = 'Cumple', n = 'No cumple') => `<span class="tag ${ok ? '' : 'red'}">${ok ? '✓ ' + y : '✗ ' + n}</span>`;
const today = () => new Date().toISOString().slice(0, 10);
const lotSel = (pid, lid, k = 'lot') => { const ls = lotsOf(pid); return ls.length ? selIn(k, 'Lote', [['', '— Sin lote —'], ...ls.map((l) => [l.id, `${l.name || 'Lote'} · ${fmt(l.areaHa, 2)} ha`])], lid || '') : ''; };

// ---------------- datos en línea con caché para usar sin señal ----------------
const OM = 'https://api.open-meteo.com/v1/';
/** Clima diario completo para Penman-Monteith (92 días + 7 de pronóstico). Sin red: última copia guardada. */
export async function dailyClimate(lat, lon, key) {
  const ck = 'wxpm_' + (key || `${lat.toFixed(3)}_${lon.toFixed(3)}`), cached = kv.get(ck);
  if (!navigator.onLine && cached) return { ...cached, offline: true };
  const full = 'temperature_2m_max,temperature_2m_min,relative_humidity_2m_max,relative_humidity_2m_min,wind_speed_10m_mean,shortwave_radiation_sum,precipitation_sum,et0_fao_evapotranspiration';
  const q = (daily) => new URLSearchParams({ latitude: lat.toFixed(4), longitude: lon.toFixed(4), daily, past_days: '92', forecast_days: '7', timezone: 'auto', wind_speed_unit: 'ms' });
  try {
    let r = await fetch(OM + 'forecast?' + q(full));
    if (r.status === 400) r = await fetch(OM + 'forecast?' + q('temperature_2m_max,temperature_2m_min,shortwave_radiation_sum,precipitation_sum,et0_fao_evapotranspiration'));
    if (!r.ok) throw new Error('clima');
    const d = await r.json(), D = d.daily || {};
    const days = (D.time || []).map((t, i) => ({ date: t, tmax: D.temperature_2m_max?.[i], tmin: D.temperature_2m_min?.[i], rhmax: D.relative_humidity_2m_max?.[i], rhmin: D.relative_humidity_2m_min?.[i], u2: Number.isFinite(D.wind_speed_10m_mean?.[i]) ? A.FAO56.u2(D.wind_speed_10m_mean[i], 10) : undefined, rs: D.shortwave_radiation_sum?.[i], rain: D.precipitation_sum?.[i] || 0, et0om: D.et0_fao_evapotranspiration?.[i] })).filter((x) => Number.isFinite(x.tmax) && Number.isFinite(x.tmin));
    const out = { days, elevation: d.elevation, fetchedAt: nowISO() }; kv.set(ck, out); return out;
  } catch (e) { if (cached) return { ...cached, offline: true }; throw new Error('Sin clima: conéctate una vez para descargarlo (luego funciona sin señal).'); }
}
/** Elevación (Copernicus DEM GLO-90 vía Open-Meteo) para hasta 100 puntos por llamada. */
export async function elevations(pts) {
  const out = [];
  for (let i = 0; i < pts.length; i += 100) {
    const c = pts.slice(i, i + 100), url = `${OM}elevation?latitude=${c.map((p) => p[0].toFixed(5)).join(',')}&longitude=${c.map((p) => p[1].toFixed(5)).join(',')}`;
    let r = null; // un reintento: Open-Meteo responde 429 sin CORS cuando hay muchas consultas seguidas (el navegador lo ve como error de red)
    for (let k = 0; k < 2 && !r?.ok; k++) { if (k) await new Promise((ok) => setTimeout(ok, 2500)); r = await fetch(url).catch(() => null); }
    if (!r?.ok) throw new Error('No se pudo leer la elevación (¿hay internet?). Toca de nuevo para reintentar.'); out.push(...(await r.json()).elevation);
  }
  return out;
}
/** ET₀ PM de cada día con los datos que haya; si falta humedad o viento usa los valores sustitutos de FAO-56 (cap. 3). */
export function etoDays(days, lat, z) {
  return days.map((d) => {
    const r = A.FAO56.eto({ tmax: d.tmax, tmin: d.tmin, rhmax: d.rhmax, rhmin: d.rhmin, u2: Number.isFinite(d.u2) ? d.u2 : 2, rs: Number.isFinite(d.rs) ? d.rs : undefined, lat, z: z || 0, date: d.date + 'T12:00:00Z' });
    return { ...d, et0: r.ETo, pm: r };
  });
}

// ---------------- historial y comparación A vs B de cada herramienta ----------------
/** cols: [campo, etiqueta, decimales, unidad]. Devuelve HTML; histMount activa selección y comparación. */
function histBlock(kind, pid, lid, cols, title = 'Historial y comparación') {
  const rs = list(kind, pid).filter((r) => !lid || r.lotID === lid).sort((a, b) => (b.date || b.createdAt).localeCompare(a.date || a.createdAt));
  if (!rs.length) return `<div class="panel"><h3>${title}</h3>${empty('Aún no has guardado cálculos aquí. Guarda uno para empezar el historial.')}</div>`;
  const [k0, l0, d0, u0] = cols[0], pts = rs.filter((r) => Number.isFinite(r[k0])).map((r) => [Date.parse(r.date || r.createdAt), r[k0]]).reverse();
  return `<div class="panel" data-hist="${kind}"><h3>${title}</h3>
${pts.length > 1 ? lineChart([{ name: l0, color: '#30d158', pts, dots: true }], { yLabel: `${l0} ${u0 || ''}`, xFmt: (x) => new Date(x).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: '2-digit' }) }) : ''}
<p class="muted">Marca dos para compararlos (A = el más antiguo).</p>
<div class="tblwrap"><table class="tbl"><tr><th></th><th>Fecha</th><th>Lote</th>${cols.map((c) => `<th>${esc(c[1])}</th>`).join('')}</tr>
${rs.map((r) => `<tr><td><input type="checkbox" data-cmp="${r.id}"></td><td>${dateStr(r.date || r.createdAt)}${r._synced ? '' : ' ☁︎'}</td><td>${esc(get(r.lotID)?.name || '—')}</td>${cols.map(([k, , d]) => `<td>${typeof r[k] === 'number' ? fmt(r[k], d) : esc(r[k] ?? '—')}</td>`).join('')}</tr>`).join('')}</table></div>
<div data-cmpout></div></div>`;
}
function histMount(root, cols) {
  root.querySelectorAll('[data-hist]').forEach((box) => {
    box.addEventListener('change', (e) => {
      if (!e.target.matches('[data-cmp]')) return;
      const ids = [...box.querySelectorAll('[data-cmp]:checked')].map((x) => x.dataset.cmp);
      if (ids.length > 2) { e.target.checked = false; return toast('Solo dos a la vez.'); }
      const out = box.querySelector('[data-cmpout]'); if (ids.length < 2) { out.innerHTML = ''; return; }
      const [a, b] = ids.map(get).sort((x, y) => (x.date || x.createdAt).localeCompare(y.date || y.createdAt));
      out.innerHTML = `<h3 class="sub">A ${dateStr(a.date || a.createdAt)} contra B ${dateStr(b.date || b.createdAt)}</h3><table class="tbl"><tr><th></th><th>A</th><th>B</th><th>B − A</th><th>%</th></tr>${cols.filter(([k]) => typeof a[k] === 'number').map(([k, l, d, u]) => { const dv = b[k] - a[k]; return `<tr><td>${esc(l)} ${esc(u || '')}</td><td>${fmt(a[k], d)}</td><td>${fmt(b[k], d)}</td><td class="${dv > 0 ? 'green' : dv < 0 ? 'red' : ''}">${dv > 0 ? '+' : ''}${fmt(dv, d)}</td><td>${a[k] ? fmt((100 * dv) / Math.abs(a[k]), 1) : '—'}</td></tr>`; }).join('')}</table>`;
    });
  });
}
/** Botones de cámara + lista de fotos que se guardan con el registro (cola sin señal). */
function photoMount(root, photos, prefix) {
  root.addEventListener('lumetra-photo', async (e) => {
    try { const b = await fileToJpeg(e.detail), name = `${prefix}/${Date.now()}.jpg`; const { putFile } = await import('./core.js'); await putFile(name, b); await storePhoto(name, b); photos.push(name); const el = root.querySelector('[data-photos]'); if (el) el.textContent = `📷 ${photos.length} foto(s) adjunta(s); se guardan al guardar el cálculo.`; toast('Foto agregada'); } catch (err) { toast('No se pudo leer la foto: ' + err.message); }
  });
}
async function saveRec(kind, pid, fields) { const r = { ...defaults(kind, pid), ...fields, date: nowISO() }; await save(r); toast('Guardado. Se sube a la nube cuando haya señal.'); return r; }

// ======================================================================
// ET₀ FAO-56 paso a paso
// ======================================================================
export async function etoTool({ pid, lid } = {}) {
  const l = lid ? get(lid) : null;
  return {
    title: 'ET₀ FAO-56 Penman-Monteith', back: pid ? `#/b/3` : '#/t',
    html: `<div class="panel"><p class="muted">Evapotranspiración de referencia con la ecuación FAO-56 (Allen et al., 1998, ec. 6). Escribe tus datos de estación o trae el clima del lote. Unidades SI.</p>
<div class="grid3">${numIn('tmax', 'T máxima', 32, '°C')}${numIn('tmin', 'T mínima', 22, '°C')}${numIn('rhmax', 'HR máxima', 85, '%')}${numIn('rhmin', 'HR mínima', 45, '%')}${numIn('uz', 'Viento', 2, 'm/s')}${numIn('zm', 'Altura del anemómetro', 10, 'm')}
${selIn('radm', 'Radiación', [['n', 'Horas de sol n'], ['rs', 'Radiación medida Rs'], ['hg', 'Solo temperatura (Hargreaves)']], 'n')}${numIn('n', 'Horas de sol n', 6, 'h')}${numIn('rs', 'Rs', 18, 'MJ/m²·d')}
${numIn('lat', 'Latitud', l?.centerLat ? l.centerLat.toFixed(4) : 2.93, '°', 'Sur negativo')}${numIn('z', 'Altitud', 442, 'm')}<label class="fld"><span>Fecha</span><input type="date" data-k="date" value="${today()}"></label>
${numIn('krs', 'k Hargreaves', 0.16, '', '0,16 interior · 0,19 costa')}</div>
<div class="toolbar"><button class="btn" data-gps>📍 Mi ubicación</button>${l ? `<button class="btn primary" data-wx>🌦️ Clima del lote (92 días)</button>` : ''}</div></div>
<div class="panel result" data-r></div><div data-wxr></div>`,
    mount(root) {
      live(root, (v) => {
        const o = { tmax: v.tmax, tmin: v.tmin, rhmax: v.rhmax, rhmin: v.rhmin, uz: v.uz, zm: v.zm, lat: v.lat, z: v.z, date: v.date + 'T12:00:00Z', krs: v.krs };
        if (v.radm === 'n') o.n = v.n; else if (v.radm === 'rs') o.rs = v.rs;
        const r = A.FAO56.eto(o), hg = A.FAO56.hargreaves(v.tmax, v.tmin, v.lat, r.J);
        root.querySelector('[data-r]').innerHTML = `<div class="kpis">${kpi('ET₀ Penman-Monteith', fmt(r.ETo, 2) + ' mm/d')}${kpi('ET₀ Hargreaves', fmt(hg, 2) + ' mm/d', 'control')}${kpi('Déficit de presión', fmt(r.vpd, 3) + ' kPa')}${kpi('Rn', fmt(r.Rn, 2) + ' MJ/m²·d')}</div>
<details open><summary>Paso a paso</summary><table class="tbl wrap">
<tr><td>Día juliano J</td><td>${r.J}</td></tr><tr><td>P = 101,3·((293 − 0,0065z)/293)^5,26</td><td>${fmt(r.P, 2)} kPa</td></tr><tr><td>γ = 0,665·10⁻³·P</td><td>${fmt(r.gamma, 4)} kPa/°C</td></tr>
<tr><td>Tmedia</td><td>${fmt(r.T, 2)} °C</td></tr><tr><td>Δ = 4098·e°(T)/(T + 237,3)²</td><td>${fmt(r.delta, 4)} kPa/°C</td></tr>
<tr><td>es = [e°(Tmáx) + e°(Tmín)]/2</td><td>${fmt(r.es, 3)} kPa</td></tr><tr><td>ea (HRmáx y HRmín, ec. 17)</td><td>${fmt(r.ea, 3)} kPa</td></tr>
<tr><td>u₂ = u_z·4,87/ln(67,8z − 5,42)</td><td>${fmt(r.u2, 3)} m/s</td></tr><tr><td>Ra (ec. 21) · N (ec. 34)</td><td>${fmt(r.Ra, 2)} MJ/m²·d · ${fmt(r.N, 1)} h</td></tr>
<tr><td>Rs (${esc(r.rsFrom)})</td><td>${fmt(r.Rs, 2)} MJ/m²·d</td></tr><tr><td>Rso = (0,75 + 2·10⁻⁵z)·Ra</td><td>${fmt(r.Rso, 2)}</td></tr>
<tr><td>Rns = 0,77·Rs</td><td>${fmt(r.Rns, 2)}</td></tr><tr><td>Rnl (ec. 39)</td><td>${fmt(r.Rnl, 2)}</td></tr><tr><td>Rn = Rns − Rnl</td><td>${fmt(r.Rn, 2)}</td></tr>
<tr><td><b>ET₀ = [0,408Δ(Rn − G) + γ·900/(T+273)·u₂(es − ea)] / [Δ + γ(1 + 0,34u₂)]</b></td><td><b>${fmt(r.ETo, 2)} mm/d</b></td></tr></table></details>
<p class="muted">Verificada con los ejemplos 17 y 18 de FAO-56 (pruebas automáticas). Si la estación mide a 2 m, pon 2 en la altura del anemómetro.</p>`;
      });
      on(root, '[data-gps]', 'click', async () => { try { const g = await getGPS(); setV(root, 'lat', g.lat.toFixed(5)); if (g.alt) setV(root, 'z', Math.round(g.alt)); root.dispatchEvent(new Event('input')); toast(`Precisión ±${Math.round(g.acc)} m`); } catch (e) { toast(e.message, 5000); } });
      on(root, '[data-wx]', 'click', async () => {
        const out = root.querySelector('[data-wxr]'); out.innerHTML = '<div class="panel"><p class="muted">Descargando clima…</p></div>';
        try {
          const w = await dailyClimate(l.centerLat, l.centerLon, l.id), z = w.elevation ?? num(root.querySelector('[data-k=z]').value), d = etoDays(w.days, l.centerLat, z);
          const both = d.filter((x) => Number.isFinite(x.et0om)), diff = both.length ? both.reduce((a, x) => a + (x.et0 - x.et0om), 0) / both.length : NaN;
          const rmse = both.length ? Math.sqrt(both.reduce((a, x) => a + (x.et0 - x.et0om) ** 2, 0) / both.length) : NaN;
          out.innerHTML = `<div class="panel"><h3>ET₀ diaria del lote ${w.offline ? '<span class="tag">sin señal: copia guardada</span>' : ''}</h3>
${lineChart([{ name: 'Lumetra PM', color: '#30d158', pts: d.map((x) => [Date.parse(x.date), x.et0]) }, { name: 'Open-Meteo', color: '#ff9f0a', pts: both.map((x) => [Date.parse(x.date), x.et0om]) }], { yLabel: 'mm/d', xFmt: (x) => new Date(x).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' }) })}
<div class="kpis">${kpi('ET₀ media', fmt(d.reduce((a, x) => a + x.et0, 0) / d.length, 2) + ' mm/d')}${kpi('Sesgo vs Open-Meteo', fmt(diff, 2) + ' mm/d')}${kpi('RMSE', fmt(rmse, 2) + ' mm/d')}${kpi('Altitud usada', fmt0(z) + ' m')}</div>
<p class="muted">Verde: calculada aquí con FAO-56. Naranja: la de Open-Meteo (también FAO-56, con datos horarios). Una diferencia pequeña confirma los datos. Guardado en el teléfono para usar sin señal.</p></div>`;
        } catch (e) { out.innerHTML = `<div class="panel"><p class="red">${esc(e.message)}</p></div>`; }
      });
    },
  };
}

// ======================================================================
// Balance hídrico del lote y cuándo regar
// ======================================================================
const TEXTURE_MAP = { Arenosa: 'Arena', 'Franco arenosa': 'Franco arenoso', Franca: 'Franco', 'Franco limosa': 'Franco limoso', 'Franco arcillosa': 'Franco arcilloso', 'Arcillo arenosa': 'Arcilla', Arcillosa: 'Arcilla', Limosa: 'Limo' };
function lotTexture(pid, l) { const s = list('soil', pid).filter((x) => x.lotID === l?.id && x.texture).sort((a, b) => b.date.localeCompare(a.date))[0]; return TEXTURE_MAP[s?.texture] || (A.SOIL_WATER[l?.soilType] ? l.soilType : 'Franco'); }

export async function waterBalanceView({ pid, lid }) {
  const lots = lotsOf(pid), l = get(lid) || lots.find((x) => x.centerLat) || null;
  if (!l) return { title: 'Balance hídrico', back: '#/b/1', html: `<div class="panel">${empty('Dibuja un lote primero: el balance usa su ubicación para el clima.')}<a class="btn primary" href="#/p/${pid}/lotes">Ir a lotes</a></div>` };
  const ki = A.kcInfo(l.crop), tex = lotTexture(pid, l), [fc, wp] = A.SOIL_WATER[tex], season = list('season', pid).filter((s) => s.lotID === l.id && s.sowingDate).sort((a, b) => b.sowingDate.localeCompare(a.sowingDate))[0];
  const cols = [['drMm', 'Agotamiento Dr', 1, 'mm'], ['rawMm', 'RAW', 1, 'mm'], ['irrNetMm', 'Riego neto sugerido', 1, 'mm'], ['ksToday', 'Ks', 2, ''], ['rain30', 'Lluvia 30 d', 0, 'mm'], ['etc30', 'ETc 30 d', 0, 'mm']];
  return {
    title: 'Balance hídrico y riego', back: `#/p/${pid}/lote/${l.id}`,
    html: `<div class="panel"><div class="grid3">${lotSel(pid, l.id)}${selIn('tex', 'Textura del suelo', Object.keys(A.SOIL_WATER), tex)}${numIn('fc', 'θ capacidad de campo', fc, 'm³/m³')}${numIn('wp', 'θ punto de marchitez', wp, 'm³/m³')}
${numIn('zr', 'Profundidad de raíces Zr', ki.zr, 'm')}${numIn('p', 'Fracción p (sin estrés)', ki.p)}${numIn('kc', 'Kc (0 = curva FAO por etapa)', A.KC_FAO[l.crop]?.L.some((x) => x) ? 0 : ki.mid)}
<label class="fld"><span>Fecha de siembra (cultivos anuales)</span><input type="date" data-k="sow" value="${(season?.sowingDate || l.plantingDate || '').slice(0, 10)}"></label>${numIn('cn', 'Número de curva CN (0 = sin escorrentía)', 0)}
${numIn('ea', 'Eficiencia del riego', l.irrigation === 'Goteo' ? 0.9 : l.irrigation === 'Aspersión' ? 0.75 : 0.6)}${numIn('rate', 'Lámina que aplica tu sistema', l.irrigation === 'Goteo' ? 2 : 8, 'mm/h')}${numIn('dr0', 'Agotamiento inicial (hace 92 días)', 0, 'mm', '0 = suelo a capacidad de campo')}</div>
<p class="muted">${esc(l.crop || 'Cultivo')}: Kc ${ki.ini}/${ki.mid}/${ki.end}, Zr ${ki.zr} m, p ${ki.p} (FAO-56 tablas 12 y 22).${ki.note ? ' ' + esc(ki.note) + '.' : ''} Riegos registrados como labor «Riego» en mm se descuentan solos.</p>
<div class="toolbar"><button class="btn primary" data-load>🌦️ Calcular con el clima del lote</button></div></div>
<div data-r></div>${histBlock('waterbal', pid, l.id, cols)}`,
    mount(root) {
      let w = null, last = null;
      on(root, '[data-k=lot]', 'change', (e, t) => { if (t.value) location.hash = `#/p/${pid}/balance/${t.value}`; });
      on(root, '[data-k=tex]', 'change', (e, t) => { const [a, b] = A.SOIL_WATER[t.value]; setV(root, 'fc', a); setV(root, 'wp', b); run(); });
      const run = () => {
        if (!w) return; const v = vals(root), sow = v.sow ? Date.parse(v.sow) : NaN;
        const ds = etoDays(w.days, l.centerLat, w.elevation), irrs = list('activity', pid).filter((a) => a.lotID === l.id && a.type === 'Riego' && a.unit === 'mm');
        const days = ds.map((d) => ({ ...d, irr: irrs.filter((a) => a.date.slice(0, 10) === d.date).reduce((s, a) => s + (a.dose || 0), 0) }));
        const off = Number.isFinite(sow) ? Math.round((Date.parse(days[0].date) - sow) / 864e5) : 400;
        const o = { thFC: v.fc, thWP: v.wp, zr: v.zr, p: v.p, crop: l.crop, dayOffset: off, cn: v.cn || 0, dr0: v.dr0 };
        if (v.kc > 0) o.kc = v.kc;
        const t0 = today(), past = days.filter((d) => d.date < t0), fut = days.filter((d) => d.date >= t0);
        const bp = A.waterBalance(past, o), drNow = bp.totals.drEnd, lastRow = bp.rows[bp.rows.length - 1];
        // proyección con el pronóstico, regando automáticamente al llegar a RAW
        const bf = A.waterBalance(fut, { ...o, dayOffset: off + past.length, dr0: drNow, auto: { ea: v.ea, mad: 1 } });
        const firstIrr = bf.rows.find((x) => x.irr > 0), RAW = lastRow?.RAW || 0, TAW = lastRow?.TAW || 0;
        const needNow = drNow >= RAW, net = needNow ? drNow : 0, gross = net / (v.ea || 0.9), m3 = gross * 10 * (l.areaHa || 0);
        const r30 = past.slice(-30), rain30 = r30.reduce((a, x) => a + x.rain, 0), etc30 = bp.rows.slice(-30).reduce((a, x) => a + x.etc, 0);
        last = { lotID: l.id, crop: l.crop, texture: vals(root).tex, thFC: v.fc, thWP: v.wp, zr: v.zr, p: v.p, drMm: drNow, tawMm: TAW, rawMm: RAW, ksToday: lastRow?.ks ?? 1, irrNetMm: net, irrGrossMm: gross, rain30, etc30 };
        const X = (x) => new Date(x).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' });
        const all = [...bp.rows, ...bf.rows];
        root.querySelector('[data-r]').innerHTML = `<div class="panel"><h3>Hoy ${w.offline ? '<span class="tag">sin señal: clima guardado</span>' : ''}</h3>
<div class="banner ${needNow ? 'warn' : ''}">${needNow ? `💧 <b>Regar hoy ${fmt(net, 1)} mm netos</b> = ${fmt(gross, 1)} mm brutos · ${fmt(m3, 0)} m³ en el lote · ${v.rate > 0 ? fmt(gross / v.rate, 1) + ' h de riego' : ''}` : firstIrr ? `✅ No regar hoy. Según el pronóstico, el próximo riego es el <b>${dateStr(firstIrr.date + 'T12:00')}</b> (${fmt(firstIrr.irr, 1)} mm netos).` : '✅ No regar: con el pronóstico de 7 días el suelo no llega al umbral.'}</div>
<div class="kpis">${kpi('Agotamiento Dr', fmt(drNow, 1) + ' mm')}${kpi('RAW (umbral)', fmt(RAW, 1) + ' mm', `p ajustado ${fmt(lastRow?.RAW / TAW, 2)}`)}${kpi('TAW', fmt(TAW, 1) + ' mm', '1000·(θcc − θpmp)·Zr')}${kpi('Ks hoy', fmt(lastRow?.ks ?? 1, 2), 'ETc ajustada = Ks·Kc·ET₀')}${kpi('Lluvia 30 d', fmt(rain30, 0) + ' mm')}${kpi('ETc 30 d', fmt(etc30, 0) + ' mm')}${kpi('Días con estrés', fmt0(bp.totals.stressDays), 'últimos 92')}${kpi('Percolación', fmt(bp.totals.dp, 0) + ' mm')}</div>
${lineChart([{ name: 'Dr', color: '#0a84ff', pts: all.map((x) => [Date.parse(x.date), x.dr]) }, { name: 'RAW', color: '#ff9f0a', pts: all.map((x) => [Date.parse(x.date), x.RAW]) }, { name: 'TAW', color: '#ff453a', pts: all.map((x) => [Date.parse(x.date), x.TAW]) }], { yLabel: 'mm', xFmt: X, yMin: 0 })}
<p class="muted">Azul: agotamiento del suelo (0 = capacidad de campo). Naranja: umbral de riego RAW. Rojo: punto de marchitez (TAW). Los últimos 7 días son pronóstico con riego automático.</p>
${barChart(all.slice(-21).map((x) => [x.date.slice(8), x.rain, '#0a84ff']), { fmtV: (q) => (q ? q.toFixed(0) : '') })}<p class="muted">Lluvia diaria (mm), últimas 3 semanas.</p>
<div class="toolbar"><button class="btn primary" data-save>💾 Guardar estado de hoy</button><button class="btn" data-irr>💧 Registrar riego aplicado</button></div>
<p class="muted">FAO-56 cap. 8 (ec. 85): Dr,i = Dr,i−1 − (P − RO) − I + ETc + DP. ${o.cn ? 'Escorrentía por número de curva SCS.' : 'Sin escorrentía (CN = 0).'}</p></div>`;
      };
      on(root, '[data-load]', 'click', async () => { root.querySelector('[data-r]').innerHTML = '<div class="panel"><p class="muted">Descargando clima…</p></div>'; try { w = await dailyClimate(l.centerLat, l.centerLon, l.id); run(); } catch (e) { root.querySelector('[data-r]').innerHTML = `<div class="panel"><p class="red">${esc(e.message)}</p></div>`; } });
      root.addEventListener('input', (e) => { if (e.target.closest('[data-hist]')) return; run(); });
      on(root, '[data-save]', 'click', async () => { if (!last) return; await saveRec('waterbal', pid, last); location.reload(); });
      on(root, '[data-irr]', 'click', () => modal(`<h2>Riego aplicado</h2><label class="fld"><span>Lámina neta aplicada (mm)</span><input type="number" inputmode="decimal" step="any" data-mm value="${last ? last.irrNetMm.toFixed(1) : ''}"></label><div class="btns"><button class="btn primary" data-ok>Registrar</button></div>`, {
        onOpen(sh, close) { on(sh, '[data-ok]', 'click', async () => { const mm = num(sh.querySelector('[data-mm]').value); if (!(mm > 0)) return toast('Escribe la lámina.'); await save({ ...defaults('activity', pid), lotID: l.id, type: 'Riego', date: nowISO(), dose: mm, unit: 'mm', areaHa: l.areaHa || 0, notes: 'Registrado desde Balance hídrico' }); close(); toast('Riego registrado'); run(); }); },
      }));
      histMount(root, cols);
      if (kv.get('wxpm_' + l.id)) root.querySelector('[data-load]').click();
    },
  };
}

// ======================================================================
// Diseño de riego: goteo, aspersión y prueba de uniformidad
// ======================================================================
export async function irrigationDesign({ pid } = {}) {
  const tab = kv.get('irrTab', 'goteo'), photos = [];
  const cols = [['euPct', 'EU / CU', 1, '%'], ['dhPct', 'ΔH lateral', 1, '%'], ['qSysLs', 'Caudal del sector', 2, 'L/s'], ['hoursDay', 'Tiempo de riego', 2, 'h'], ['pumpKw', 'Potencia de bomba', 2, 'kW']];
  const pipes = A.PIPE_ID.map(([n, d]) => [d, `${n} (Ø int. ${fmt(d * 1000, 1)} mm)`]);
  return {
    title: 'Diseño de riego', back: pid ? '#/b/3' : '#/t',
    html: `<div class="seg hubtabs">${[['goteo', '💧 Goteo'], ['asp', '🌧️ Aspersión'], ['unif', '🧪 Prueba en campo'], ['tubo', '🔧 Tubería y bomba']].map(([k, t]) => `<button data-tab="${k}" class="${tab === k ? 'on' : ''}">${t}</button>`).join('')}</div>
${pid ? `<div class="panel">${lotSel(pid, '')}</div>` : ''}
<section data-p="goteo" ${tab === 'goteo' ? '' : 'hidden'}><div class="panel"><h3>Necesidad de agua</h3><div class="grid3">${numIn('g_et0', 'ET₀', 4.5, 'mm/d')}${numIn('g_kc', 'Kc', 0.95)}${numIn('g_pw', 'Fracción sombreada / mojada Kr', 0.6, '', 'Keller: Kr = mín(1; 1,34·cobertura)')}${numIn('g_ea', 'Eficiencia', 0.9)}${numIn('g_dp', 'Distancia entre plantas', 3, 'm')}${numIn('g_dh', 'Distancia entre hileras', 3, 'm')}${numIn('g_ng', 'Goteros por planta', 4)}${numIn('g_area', 'Área del sector', 1, 'ha')}</div></div>
<div class="panel"><h3>Lateral (manguera)</h3><div class="grid3">${numIn('g_q', 'Caudal del gotero', 2, 'L/h')}${numIn('g_k', 'k del gotero (q = k·Hˣ)', 0.632, '', 'Del catálogo; 0 = usa q fijo')}${numIn('g_x', 'Exponente x', 0.5, '', '0 autocompensado · 0,5 turbulento')}${numIn('g_s', 'Separación entre goteros', 0.75, 'm')}${numIn('g_n', 'Goteros por lateral', 100)}${selIn('g_D', 'Manguera', pipes, 0.0136)}${numIn('g_C', 'C Hazen-Williams', 140)}${numIn('g_H0', 'Presión de operación', 10, 'm')}${numIn('g_slope', 'Pendiente a favor del flujo', 0, '%')}</div></div><div class="panel result" data-g></div></section>
<section data-p="asp" ${tab === 'asp' ? '' : 'hidden'}><div class="panel"><div class="grid3">${numIn('a_q', 'Caudal del aspersor', 1200, 'L/h')}${numIn('a_se', 'Separación entre aspersores', 12, 'm')}${numIn('a_sl', 'Separación entre laterales', 15, 'm')}${selIn('a_tex', 'Textura (infiltración)', Object.keys(A.SOIL_WATER), 'Franco')}${numIn('a_dn', 'Lámina neta por riego', 30, 'mm')}${numIn('a_ea', 'Eficiencia', 0.75)}${numIn('a_n', 'Aspersores por lateral', 8)}${selIn('a_D', 'Tubería del lateral', pipes, 0.0389)}${numIn('a_H0', 'Presión del aspersor', 30, 'm')}${numIn('a_slope', 'Pendiente a favor', 0, '%')}${numIn('a_x', 'Exponente x', 0.5)}</div></div><div class="panel result" data-a></div></section>
<section data-p="unif" ${tab === 'unif' ? '' : 'hidden'}><div class="panel"><p class="muted">Aspersión: pon pluviómetros en cuadrícula, riega 1 h y anota la lámina (mm) de cada uno. Goteo: mide el caudal (L/h) de 16 goteros repartidos en el sector (método de Merriam y Keller, 1978). Separa los valores con espacio o coma.</p>
<label class="fld"><span>Mediciones</span><textarea rows="3" data-k="u_vals" type="text">12 11 13 10 12 9 11 12 13 10 11 12 8 12 11 10</textarea></label>${selIn('u_sys', 'Sistema', [['asp', 'Aspersión (mm)'], ['got', 'Goteo (L/h)']], 'asp')}
${cameraButtons('Foto de la prueba')}<p class="muted" data-photos></p></div><div class="panel result" data-u></div></section>
<section data-p="tubo" ${tab === 'tubo' ? '' : 'hidden'}><div class="panel"><div class="grid3">${numIn('t_q', 'Caudal', 5, 'L/s')}${numIn('t_L', 'Longitud', 200, 'm')}${numIn('t_C', 'C Hazen-Williams', 150)}${numIn('t_eps', 'Rugosidad ε', 0.0015, 'mm')}${numIn('t_hmax', 'Pérdida máxima admisible', 5, 'm')}${numIn('t_dz', 'Desnivel bomba → punto más alto', 10, 'm')}${numIn('t_Hop', 'Presión requerida al final', 10, 'm')}${numIn('t_loc', 'Pérdidas locales (% de la fricción)', 10, '%')}${numIn('t_eta', 'Eficiencia de la bomba', 0.65)}</div></div><div class="panel result" data-t></div></section>
<div class="panel"><div class="toolbar"><button class="btn primary" data-save>💾 Guardar diseño</button></div></div>
${pid ? histBlock('irrdesign', pid, '', cols, 'Diseños guardados') : ''}`,
    mount(root) {
      let cur = {};
      photoMount(root, photos, 'riego');
      on(root, '[data-tab]', 'click', (e, t) => { kv.set('irrTab', t.dataset.tab); root.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('on', x === t)); root.querySelectorAll('section[data-p]').forEach((s) => (s.hidden = s.dataset.p !== t.dataset.tab)); });
      live(root, (v) => {
        // ---- goteo
        const qE = v.g_k > 0 && v.g_x > 0 ? A.emitterQ(v.g_k, v.g_x, v.g_H0) : v.g_q;
        const etc = v.g_et0 * v.g_kc * v.g_pw, gross = etc / (v.g_ea || 0.9), lPl = gross * v.g_dp * v.g_dh, tR = lPl / (v.g_ng * qE), plants = (v.g_area * 1e4) / (v.g_dp * v.g_dh), qSys = (plants * v.g_ng * qE) / 3600;
        const lat = A.lateralDesign({ n: v.g_n, s: v.g_s, q: qE, D: +v.g_D, C: v.g_C, H0: v.g_H0, x: v.g_x || 0.5, slope: v.g_slope / 100 }), mx = A.maxLateralLength({ s: v.g_s, q: qE, D: +v.g_D, C: v.g_C, H0: v.g_H0, slope: v.g_slope / 100 });
        const eu = A.emissionUniformity(0.05, 1, 1 - lat.qvar, 1);
        root.querySelector('[data-g]').innerHTML = `<div class="kpis">${kpi('ETc localizada', fmt(etc, 2) + ' mm/d', 'ET₀·Kc·Kr')}${kpi('Agua por planta', fmt(lPl, 1) + ' L/d')}${kpi('Caudal del gotero', fmt(qE, 2) + ' L/h', v.g_k > 0 ? 'k·H₀ˣ' : '')}${kpi('Tiempo de riego', `${Math.floor(tR)} h ${Math.round((tR % 1) * 60)} min`, 'por día')}${kpi('Caudal del sector', fmt(qSys, 2) + ' L/s')}${kpi('Plantas', fmt0(plants))}</div>
<h3 class="sub">Lateral de ${fmt(lat.L, 1)} m ${okTag(lat.ok, 'ΔH ≤ 20 %', 'ΔH > 20 %: acorta o sube diámetro')}</h3>
<div class="kpis">${kpi('Pérdida hf', fmt(lat.hf, 2) + ' m', `F = ${fmt(lat.F, 3)} (Christiansen)`)}${kpi('ΔH en el lateral', fmt(lat.dHpct, 1) + ' %', `${fmt(lat.dH, 2)} m`)}${kpi('Presión a la entrada', fmt(lat.Hin, 2) + ' m')}${kpi('Variación de caudal', fmt(lat.qvar * 100, 1) + ' %')}${kpi('EU de diseño', fmt(eu, 1) + ' %', 'Keller, Cv 0,05')}${kpi('Longitud máxima', fmt(mx.L, 0) + ' m', `${mx.n} goteros`)}${kpi('Velocidad de entrada', fmt(lat.V, 2) + ' m/s')}</div>
${lineChart([{ name: 'H', color: '#0a84ff', pts: lat.H.map((h, i) => [(i + 1) * v.g_s, h]) }], { yLabel: 'Presión (m) a lo largo del lateral', h: 150 })}
<p class="muted">Hazen-Williams: hf = 10,67·L·Q^1,852/(C^1,852·D^4,87), salida por salida. Criterio: variación de presión ≤ 20 % (≈ 10 % de caudal con x = 0,5; Keller y Bliesner, 1990). EU ≥ 90 % excelente, 80–90 % buena (ASABE EP405).</p>`;
        // ---- aspersión
        const rate = A.sprinklerRate(v.a_q, v.a_se, v.a_sl), inf = A.SOIL_WATER[v.a_tex][2], dg = v.a_dn / (v.a_ea || 0.75), hrs = rate > 0 ? dg / rate : 0;
        const la = A.lateralDesign({ n: v.a_n, s: v.a_se, q: v.a_q, D: +v.a_D, C: 140, H0: v.a_H0, x: v.a_x, slope: v.a_slope / 100 });
        root.querySelector('[data-a]').innerHTML = `<div class="kpis">${kpi('Intensidad de aplicación', fmt(rate, 2) + ' mm/h', 'q/(Se·Sl)')}${kpi('Infiltración básica', fmt(inf, 1) + ' mm/h', 'referencial por textura')}${kpi('Lámina bruta', fmt(dg, 1) + ' mm')}${kpi('Tiempo por posición', fmt(hrs, 2) + ' h')}${kpi('Caudal del lateral', fmt(la.Qlh / 3600, 2) + ' L/s')}${kpi('ΔH lateral', fmt(la.dHpct, 1) + ' %')}</div>
<p>${okTag(rate <= inf, 'No encharca', 'Encharca: baja el caudal o separa más')} ${okTag(la.ok, 'Lateral uniforme', 'Lateral con ΔH > 20 %')}</p>
<p class="muted">Intensidad ≤ infiltración básica para evitar escorrentía (Keller y Bliesner, 1990). Mide la infiltración en campo con cilindros (ASTM D3385) para afinar; la de la tabla es solo de referencia.</p>`;
        // ---- uniformidad
        const xs = (String(root.querySelector('[data-k=u_vals]').value).match(/[\d.,]+/g) || []).map((s) => num(s)).filter((x) => x > 0);
        const cu = A.christiansenCU(xs), du = A.distributionUniformity(xs), sys = v.u_sys;
        const mean = xs.reduce((a, b) => a + b, 0) / (xs.length || 1), cv = xs.length > 1 ? Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1)) / mean : 0;
        const grade = (x) => (x >= 90 ? 'Excelente' : x >= 80 ? 'Buena' : x >= 70 ? 'Aceptable' : 'Mala: revisar');
        root.querySelector('[data-u]').innerHTML = xs.length < 4 ? empty('Escribe al menos 4 mediciones.') : `<div class="kpis">${kpi('Mediciones', fmt0(xs.length))}${kpi('Media', fmt(mean, 2) + (sys === 'asp' ? ' mm' : ' L/h'))}${kpi('CU Christiansen', fmt(cu, 1) + ' %', grade(cu))}${kpi('DU cuarto inferior', fmt(du, 1) + ' %', grade(du))}${kpi('Coef. de variación', fmt(cv * 100, 1) + ' %')}</div>
${barChart(xs.map((x, i) => [i + 1, x, x < mean * 0.8 ? '#ff453a' : '#30d158']), { fmtV: (q) => q.toFixed(1) })}<p class="muted">CU = 100·(1 − Σ|x − x̄|/(n·x̄)) (Christiansen, 1942). DU = media del 25 % más bajo / media. ${sys === 'got' ? 'En goteo, el DU es la EU de campo (Merriam y Keller, 1978).' : 'Aspersión: CU ≥ 85 % recomendado para cultivos de alto valor.'} En rojo, los puntos con menos del 80 % de la media.</p>`;
        // ---- tubería y bomba
        const Q = v.t_q / 1000, pick = A.pickDiameter(Q, v.t_L, v.t_C, v.t_hmax);
        const D = pick ? pick[1] : 0.2023, hf = A.hazenWilliams(Q, D, v.t_L, v.t_C), dw = A.darcy(Q, D, v.t_L, v.t_eps / 1000), tdh = v.t_dz + v.t_Hop + hf * (1 + v.t_loc / 100), kw = A.pumpPower(Q, tdh, v.t_eta);
        root.querySelector('[data-t]').innerHTML = `<div class="kpis">${kpi('Diámetro sugerido', pick ? esc(pick[0]) : 'Más de 8"', `hf ≤ ${fmt(v.t_hmax, 1)} m y V ≤ 1,5 m/s`)}${kpi('Velocidad', fmt(A.velocity(Q, D), 2) + ' m/s')}${kpi('hf Hazen-Williams', fmt(hf, 2) + ' m')}${kpi('hf Darcy-Weisbach', fmt(dw.hf, 2) + ' m', `f = ${fmt(dw.f, 4)} · Re = ${fmt0(dw.Re)}`)}${kpi('Altura dinámica total', fmt(tdh, 1) + ' m')}${kpi('Potencia de la bomba', fmt(kw, 2) + ' kW', `${fmt(kw / 0.7457, 2)} HP`)}</div>
<p class="muted">Darcy-Weisbach con Colebrook-White (agua a 20 °C) como control de Hazen-Williams. P = ρ·g·Q·H/η. Verifica el diámetro interno en el catálogo (NTC 382 para PVC presión).</p>`;
        cur = { lotID: v.lot || '', system: kv.get('irrTab', 'goteo'), euPct: kv.get('irrTab') === 'unif' ? cu : eu, duPct: du, dhPct: kv.get('irrTab') === 'asp' ? la.dHpct : lat.dHpct, qSysLs: kv.get('irrTab') === 'asp' ? la.Qlh / 3600 : qSys, hoursDay: kv.get('irrTab') === 'asp' ? hrs : tR, pumpKw: kw, inputsJSON: JSON.stringify(v) };
      });
      on(root, '[data-save]', 'click', async () => { if (!pid) return toast('Abre esta herramienta desde un proyecto para guardar.'); await saveRec('irrdesign', pid, { ...cur, photosJSON: JSON.stringify(photos) }); location.reload(); });
      histMount(root, cols);
    },
  };
}

// ======================================================================
// Fertilización por análisis de suelo
// ======================================================================
/** Saturación de aluminio tolerada (RAS, %) referencial por cultivo (Cochrane et al., 1980; ICA, 1992). */
/** Rendimiento meta típico en Colombia para empezar (t/ha); cámbialo por el tuyo. */
export const YIELD0 = { 'Café': 2, 'Cacao': 1, 'Mango': 15, 'Arroz': 7, 'Maíz': 6, 'Plátano': 20, 'Aguacate': 12, 'Cítricos': 25, 'Tomate': 60, 'Papa': 25, 'Pimentón': 30, 'Frijol': 1.5, 'Pasto': 15, 'Otro': 5 };
export const RAS = { 'Café': 25, 'Cacao': 20, 'Mango': 20, 'Arroz': 60, 'Maíz': 25, 'Plátano': 15, 'Aguacate': 10, 'Cítricos': 10, 'Tomate': 15, 'Papa': 30, 'Pimentón': 15, 'Frijol': 10, 'Pasto': 60, 'Otro': 20 };
export async function fertView({ pid, sid } = {}) {
  const soils = list('soil', pid).sort((a, b) => b.date.localeCompare(a.date)), s = (sid && get(sid)) || soils[0] || defaults('soil', pid), l = get(s.lotID);
  const cropN = l?.crop || 'Café', up = A.UPTAKE[cropN] || A.UPTAKE['Otro'], photos = [];
  const cols = [['nKg', 'N', 0, 'kg/ha'], ['p2o5Kg', 'P₂O₅', 0, 'kg/ha'], ['k2oKg', 'K₂O', 0, 'kg/ha'], ['limeT', 'Cal', 2, 't/ha'], ['yieldT', 'Meta', 1, 't/ha']];
  return {
    title: 'Fertilización por análisis de suelo', back: '#/b/2',
    html: `<div class="panel">${soils.length ? selIn('sid', 'Análisis de suelo', soils.map((x) => [x.id, `${x.sampleCode || 'Muestra'} · ${get(x.lotID)?.name || 'sin lote'} · ${dateStr(x.date)}`]), s.id) : '<p class="muted">No hay muestras de suelo guardadas: escribe los valores del laboratorio (o regístralas en Campo → Muestras de suelo).</p>'}
${cameraButtons('Foto del reporte del laboratorio')}<p class="muted" data-photos></p>
<h3 class="sec">Análisis</h3><div class="grid3">${numIn('ph', 'pH', s.pH || 5.2)}${numIn('om', 'Materia orgánica', s.organicMatterPct || 3, '%')}${numIn('p', 'P Bray II', s.pPpm || 10, 'mg/kg')}${numIn('k', 'K', s.kCmol || 0.2, 'cmol/kg')}${numIn('ca', 'Ca', s.caCmol || 2, 'cmol/kg')}${numIn('mg', 'Mg', s.mgCmol || 0.6, 'cmol/kg')}${numIn('al', 'Al', s.alCmol || 1, 'cmol/kg')}${numIn('alt', 'Altitud del lote', 1000, 'm', 'Define clima para interpretar la MO')}</div>
<h3 class="sec">Cultivo</h3><div class="grid3">${selIn('crop', 'Cultivo', Object.keys(A.UPTAKE), A.UPTAKE[cropN] ? cropN : 'Otro')}${numIn('y', `Rendimiento meta (${up[3]})`, YIELD0[cropN] ?? 5, 't/ha')}${numIn('months', 'Duración del ciclo', 12, 'meses')}${numIn('ras', 'Saturación de Al tolerada RAS', RAS[cropN] ?? 20, '%')}
${numIn('nUp', 'Extracción N', up[0], 'kg/t')}${numIn('pUp', 'Extracción P₂O₅', up[1], 'kg/t')}${numIn('kUp', 'Extracción K₂O', up[2], 'kg/t')}</div>
<details><summary>Parámetros del suelo y eficiencias</summary><div class="grid3">${numIn('d', 'Profundidad de la capa', 0.2, 'm')}${numIn('rhob', 'Densidad aparente', s.bulkDensity || 1.2, 't/m³')}${numIn('minr', 'Mineralización de la MO', 0.02, '/año')}${numIn('pav', 'Fracción de P disponible', 0.5)}${numIn('kav', 'Fracción de K disponible', 0.3)}${numIn('eN', 'Eficiencia N', A.EFF.N)}${numIn('eP', 'Eficiencia P', A.EFF.P)}${numIn('eK', 'Eficiencia K', A.EFF.K)}${selIn('lime', 'Enmienda', A.LIMES.map(([n, f]) => [f, n]), 1)}${numIn('prnt', 'PRNT del material', 0.8)}</div></details></div>
<div class="panel result" data-r></div><div class="panel"><div class="toolbar"><button class="btn primary" data-save>💾 Guardar plan</button></div></div>${histBlock('fertplan', pid, '', cols)}`,
    mount(root) {
      let cur = {};
      photoMount(root, photos, 'suelo');
      on(root, '[data-k=sid]', 'change', (e, t) => (location.hash = `#/p/${pid}/fertil/${t.value}`));
      on(root, '[data-k=crop]', 'change', (e, t) => { const u = A.UPTAKE[t.value]; setV(root, 'nUp', u[0]); setV(root, 'pUp', u[1]); setV(root, 'kUp', u[2]); setV(root, 'ras', RAS[t.value] ?? 20); setV(root, 'y', YIELD0[t.value] ?? 5); root.querySelector('[data-k=y]').closest('.fld').querySelector('span').textContent = `Rendimiento meta (${u[3]})`; });
      live(root, (v) => {
        const clim = A.climateByAltitude(v.alt), ex = A.exchange({ ca: v.ca, mg: v.mg, k: v.k, al: v.al });
        const lime = A.limeRequirement({ al: v.al, ca: v.ca, mg: v.mg, ras: v.ras, d: v.d, rhob: v.rhob, prnt: v.prnt });
        const limeF = +v.lime, limeMat = limeF > 0 ? lime.caco3 / limeF / (v.prnt || 1) : 0;
        const fp = A.fertPlan({ crop: v.crop, uptake: [v.nUp, v.pUp, v.kUp], yieldT: v.y, om: v.om, p: v.p, k: v.k, d: v.d, rhob: v.rhob, months: v.months, minRate: v.minr, pAvail: v.pav, kAvail: v.kav, eff: { N: v.eN, P: v.eP, K: v.eK } });
        const mix = A.fertMix(fp.dose), u = A.UPTAKE[v.crop] || A.UPTAKE['Otro'];
        const row = (n, val, unit, key) => `<tr><td>${n}</td><td>${fmt(val, 2)} ${unit}</td><td>${A.interpret(key, val)}</td></tr>`;
        root.querySelector('[data-r]').innerHTML = `<h3>Interpretación (ICA, 1992)</h3><table class="tbl wrap"><tr><th>Parámetro</th><th>Valor</th><th>Nivel</th></tr>${row('pH', v.ph, '', 'pH')}${row(`MO (clima ${clim === 'calido' ? 'cálido' : clim})`, v.om, '%', 'mo_' + clim)}${row('P Bray II', v.p, 'mg/kg', 'p')}${row('K', v.k, 'cmol/kg', 'k')}${row('Ca', v.ca, 'cmol/kg', 'ca')}${row('Mg', v.mg, 'cmol/kg', 'mg')}${row('Saturación de Al', ex.alSat, '%', 'al_sat')}</table>
<div class="kpis">${kpi('CICE', fmt(ex.cice, 2) + ' cmol/kg')}${kpi('Ca/Mg', fmt(ex.caMg, 1), 'ideal 3–5')}${kpi('Mg/K', fmt(ex.mgK, 1), 'ideal 2–10')}${kpi('(Ca+Mg)/K', fmt(ex.camgK, 1), 'ideal 10–40')}</div>
<h3>Encalado</h3><div class="kpis">${kpi('Al a neutralizar', fmt(lime.cmol, 2) + ' cmol/kg', `Al − RAS·(Al+Ca+Mg)/100`)}${kpi('CaCO₃ equivalente', fmt(lime.caco3, 2) + ' t/ha', `factor ${fmt(lime.factor, 2)}`)}${kpi('Material a aplicar', limeF > 0 ? fmt(limeMat, 2) + ' t/ha' : '—', limeF > 0 ? `PRNT ${fmt(v.prnt * 100, 0)} %` : 'El yeso no corrige Al en la capa')}</div>
<p class="muted">Cochrane, Salinas y Sánchez (1980): CaCO₃ = 1,5·[Al − RAS(Al+Ca+Mg)/100] × masa de suelo; con ${fmt(v.d, 2)} m y ρb ${fmt(v.rhob, 2)} el factor es ${fmt(lime.factor, 2)} (1,8 con 0,20 m y 1,2). Aplica la cal 1–2 meses antes de sembrar e incorpórala.</p>
<h3>Nutrientes (método del balance)</h3><table class="tbl wrap"><tr><th></th><th>Extrae el cultivo</th><th>Aporta el suelo</th><th>Eficiencia</th><th><b>Dosis</b></th></tr>
<tr><td>N</td><td>${fmt0(fp.need.N)}</td><td>${fmt0(fp.supply.N)}</td><td>${fmt(v.eN * 100, 0)} %</td><td><b>${fmt0(fp.dose.N)} kg/ha</b></td></tr>
<tr><td>P₂O₅</td><td>${fmt0(fp.need.P2O5)}</td><td>${fmt0(fp.supply.P2O5)}</td><td>${fmt(v.eP * 100, 0)} %</td><td><b>${fmt0(fp.dose.P2O5)} kg/ha</b></td></tr>
<tr><td>K₂O</td><td>${fmt0(fp.need.K2O)}</td><td>${fmt0(fp.supply.K2O)}</td><td>${fmt(v.eK * 100, 0)} %</td><td><b>${fmt0(fp.dose.K2O)} kg/ha</b></td></tr></table>
<h3>Con fertilizantes simples</h3><div class="kpis">${kpi('DAP 18-46-0', fmt0(mix.dap) + ' kg/ha')}${kpi('Urea 46 %', fmt0(mix.urea) + ' kg/ha')}${kpi('KCl 60 %', fmt0(mix.kcl) + ' kg/ha')}${kpi('Total', fmt(mix.bultos50, 1) + ' bultos/ha', '50 kg')}</div>
<p class="muted">Dosis = (extracción × rendimiento − aporte del suelo)/eficiencia. Extracción referencial: ${esc(u[4])}. El N se fracciona en 2–3 aplicaciones; P y K al inicio. Valores editables: calibra con tus ensayos (Campo → Ensayos en franjas) y con la recomendación de tu laboratorio (Agrosavia, Cenicafé, ICA). ${mix.extraN > 0 ? 'El DAP ya aporta más N del necesario.' : ''}</p>`;
        cur = { lotID: s.lotID || '', soilID: s.id && soils.length ? s.id : '', crop: v.crop, yieldT: v.y, nKg: fp.dose.N, p2o5Kg: fp.dose.P2O5, k2oKg: fp.dose.K2O, limeT: limeMat, ureaKg: mix.urea, dapKg: mix.dap, kclKg: mix.kcl, alSatPct: ex.alSat, inputsJSON: JSON.stringify(v) };
      });
      on(root, '[data-save]', 'click', async () => { await saveRec('fertplan', pid, { ...cur, photosJSON: JSON.stringify(photos) }); location.reload(); });
      histMount(root, cols);
    },
  };
}

// ======================================================================
// Erosión USLE, terrazas y curvas de nivel del lote
// ======================================================================
export async function erosionView({ pid, lid }) {
  const lots = lotsOf(pid).filter((x) => lotPts(x).length >= 3), l = get(lid) || lots[0] || null, photos = [];
  const cols = [['aT', 'Pérdida A', 1, 't/ha·año'], ['slopePct', 'Pendiente', 1, '%'], ['C', 'C', 3, ''], ['P', 'P', 2, ''], ['hiM', 'Distancia entre curvas', 1, 'm']];
  const soil = list('soil', pid).find((x) => x.lotID === l?.id && x.organicMatterPct > 0);
  const dem = l ? kv.get('dem_' + l.id) : null;
  return {
    title: 'Erosión y curvas de nivel', back: l ? `#/p/${pid}/lote/${l.id}` : '#/b/1',
    html: `<div class="panel">${lotSel(pid, l?.id)}<div class="grid3">${numIn('Pa', 'Lluvia anual', 1300, 'mm', 'Neiva ≈ 1300 mm')}${numIn('R', 'Erosividad R (0 = calcular)', 0, 'MJ·mm/(ha·h·año)')}
${numIn('silt', '% limo + arena muy fina', 40, '%')}${numIn('clay', '% arcilla', 30, '%')}${numIn('om', 'Materia orgánica', soil?.organicMatterPct || 2.5, '%')}${selIn('st', 'Estructura', [[1, '1 granular muy fina'], [2, '2 granular fina'], [3, '3 granular media/gruesa'], [4, '4 bloques, laminar o masiva']], 2)}${selIn('pe', 'Permeabilidad', [[1, '1 rápida'], [2, '2 moderada a rápida'], [3, '3 moderada'], [4, '4 lenta a moderada'], [5, '5 lenta'], [6, '6 muy lenta']], 3)}
${numIn('s', 'Pendiente', dem?.slope ? dem.slope.toFixed(1) : 12, '%')}${numIn('lam', 'Longitud de la pendiente λ', 40, 'm')}${selIn('C', 'Cobertura (C)', A.C_FACTOR.map(([n, c]) => [c, `${n} · ${c}`]), 0.2)}${selIn('prac', 'Práctica (P)', [['ninguna', 'Ninguna'], ['contorno', 'Siembra en contorno'], ['franjas', 'Franjas en contorno'], ['terrazas', 'Terrazas']], 'ninguna')}${numIn('T', 'Pérdida tolerable', 10, 't/ha·año')}${numIn('X', 'X (curvas a nivel)', 0.6, '', 'ASAE: 0,4–0,8')}${numIn('Y', 'Y (curvas a nivel)', 2, '', '1 a 4')}</div>
${cameraButtons('Foto de surcos o cárcavas')}<p class="muted" data-photos></p></div>
<div class="panel result" data-r></div>
${l ? `<div class="panel"><h3>Curvas de nivel del lote</h3><div class="toolbar"><button class="btn primary" data-dem>⛰️ Bajar elevación y trazar curvas</button>${numIn('eq', 'Equidistancia', 2, 'm')}</div><div class="map" data-map style="height:320px"></div><p class="muted" data-demi>${dem ? `Elevación guardada: ${dem.n} puntos, ${fmt(dem.min, 0)}–${fmt(dem.max, 0)} m, pendiente media ${fmt(dem.slope, 1)} %.` : 'Usa el modelo Copernicus GLO-30 (30 m; si falla, GLO-90): sirve para pendiente y curvas generales del lote. Para curvas de detalle importa un DEM de dron (bloque Obra civil → Topografía o SIG).'}</p></div>` : ''}
<div class="panel"><div class="toolbar"><button class="btn primary" data-save>💾 Guardar cálculo</button></div></div>${histBlock('erosion', pid, l?.id || '', cols)}`,
    mount(root) {
      let cur = {}, map = null, layer = null;
      photoMount(root, photos, 'erosion');
      on(root, '[data-k=lot]', 'change', (e, t) => { if (t.value) location.hash = `#/p/${pid}/erosion/${t.value}`; });
      live(root, (v) => {
        const R = v.R > 0 ? v.R : A.rFromAnnual(v.Pa), K = A.kFactor({ siltVfs: v.silt, clay: v.clay, om: v.om, structure: +v.st, perm: +v.pe }), LS = A.lsFactor(v.lam, v.s), P = A.pFactor(v.s, v.prac), C = +v.C;
        const u = A.usle({ R, K: K.Ksi, LS, C, P }), ts = A.terraceSpacing(v.s, v.X, v.Y), Cmax = R * K.Ksi * LS * P > 0 ? v.T / (R * K.Ksi * LS * P) : 0;
        root.querySelector('[data-r]').innerHTML = `<div class="kpis">${kpi('Pérdida de suelo A', fmt(u.A, 1) + ' t/ha·año', u.cls)}${kpi('Equivale a', fmt(u.mmYear, 2) + ' mm/año')}${kpi('R', fmt0(R), v.R > 0 ? 'dato' : 'Renard y Freimund')}${kpi('K', fmt(K.Ksi, 4), `${fmt(K.Kus, 3)} en unidades EE. UU.`)}${kpi('LS', fmt(LS, 2))}${kpi('C · P', `${fmt(C, 3)} · ${fmt(P, 2)}`)}</div>
<p>${okTag(u.A <= v.T, `Bajo la tolerancia de ${fmt(v.T, 0)} t/ha`, `Supera la tolerancia de ${fmt(v.T, 0)} t/ha`)} ${u.A > v.T ? `Para cumplir, C debe bajar a ${fmt(Cmax, 3)} o menos (cobertura, sombrío, barreras vivas).` : ''}</p>
<h3 class="sub">Curvas a nivel / terrazas</h3><div class="kpis">${kpi('Intervalo vertical IV', fmt(ts.VI, 2) + ' m', 'IV = 0,3048(X·S + Y)')}${kpi('Distancia horizontal IH', fmt(ts.HI, 1) + ' m', 'IH = IV·100/S')}${kpi('Curvas por 100 m de ladera', fmt(ts.HI > 0 ? 100 / ts.HI : 0, 1))}</div>
<p class="muted">USLE: A = R·K·LS·C·P (Wischmeier y Smith, 1978, AH-537). LS con λ/22,13 y m según pendiente; K por el nomograma (MO limitada a 4 %). Clasificación FAO (1980): &lt; 10 ligera, 10–50 moderada, 50–200 alta. Traza las curvas en campo con agronivel (caballete en A) o con el GPS del recorrido.</p>`;
        cur = { lotID: l?.id || '', slopePct: v.s, lambdaM: v.lam, R, K: K.Ksi, LS, C, P, aT: u.A, cls: u.cls, viM: ts.VI, hiM: ts.HI, inputsJSON: JSON.stringify(v) };
      });
      const draw = (d) => {
        if (!map) { map = makeMap(root.querySelector('[data-map]')); const poly = L.polygon(lotPts(l), { color: '#fff', weight: 2, fillOpacity: 0.05 }).addTo(map); map.fitBounds(poly.getBounds().pad(0.15)); }
        layer?.remove(); if (!d) return; layer = L.layerGroup().addTo(map);
        const eq = num(root.querySelector('[data-k=eq]').value) || 2, lv = []; for (let z = Math.ceil(d.min / eq) * eq; z <= d.max; z += eq) lv.push(z);
        const toLL = ([c, r]) => [d.lat0 + r * d.dlat, d.lon0 + c * d.dlon];
        A.contours(d.z, lv).forEach((c, i) => c.segs.forEach((s) => L.polyline(s.map(toLL), { color: i % 5 === 0 ? '#ffd60a' : '#ff9f0a', weight: i % 5 === 0 ? 2.5 : 1.5 }).addTo(layer)));
        lv.forEach((z, i) => { if (i % 5) return; const c = A.contours(d.z, [z])[0].segs[0]; if (c) L.marker(toLL(c[0]), { icon: L.divIcon({ className: 'lbl', html: `<span style="white-space:nowrap">${z} m</span>` }) }).addTo(layer); });
      };
      if (l) {
        draw(dem);
        on(root, '[data-k=eq]', 'input', () => draw(kv.get('dem_' + l.id)));
        on(root, '[data-dem]', 'click', async () => {
          const info = root.querySelector('[data-demi]'); info.textContent = 'Descargando elevación…';
          try {
            const pts = lotPts(l), lats = pts.map((p) => p[0]), lons = pts.map((p) => p[1]); let d, src;
            try {
              // DEM Copernicus GLO-30 (30 m) del lote, el mismo del SIG
              const { demCopernicus } = await import('./sig/dem.js');
              const r = await demCopernicus([Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)], { pad: false, cell: 10, max: 120 });
              const z = Array.from({ length: r.h }, (_, i) => Array.from(r.bands[0].subarray((r.h - 1 - i) * r.w, (r.h - i) * r.w)));
              const lat0 = r.oy - r.h * r.py + r.py / 2, lon0 = r.ox + r.px / 2, el = [...r.bands[0]].filter(Number.isFinite);
              const dx = Math.min(r.py * 111320, r.px * 111320 * Math.cos((lat0 * Math.PI) / 180));
              d = { z, lat0, lon0, dlat: r.py, dlon: r.px, n: el.length, min: Math.min(...el), max: Math.max(...el), slope: A.gridSlope(z, dx), at: nowISO() }; src = 'DEM 30 m Copernicus';
            } catch (e30) {
              const n = 10, lat0 = Math.min(...lats), lon0 = Math.min(...lons), dlat = (Math.max(...lats) - lat0) / (n - 1), dlon = (Math.max(...lons) - lon0) / (n - 1);
              const grid = []; for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) grid.push([lat0 + r * dlat, lon0 + c * dlon]);
              const el = await elevations(grid), z = Array.from({ length: n }, (_, r) => el.slice(r * n, r * n + n));
              const dx = Math.min(dlat * 111320, dlon * 111320 * Math.cos((lat0 * Math.PI) / 180));
              d = { z, lat0, lon0, dlat, dlon, n: el.length, min: Math.min(...el), max: Math.max(...el), slope: A.gridSlope(z, dx), at: nowISO() }; src = 'DEM 90 m (Open-Meteo)';
            }
            const slope = d.slope;
            kv.set('dem_' + l.id, d); setV(root, 's', slope.toFixed(1)); root.dispatchEvent(new Event('input'));
            info.textContent = `Elevación ${fmt(d.min, 0)}–${fmt(d.max, 0)} m (${d.n} puntos, ${src}). Pendiente media ${fmt(slope, 1)} %. Guardado para usar sin señal.`; draw(d);
          } catch (e) { info.textContent = e.message; }
        });
      }
      on(root, '[data-save]', 'click', async () => { await saveRec('erosion', pid, { ...cur, photosJSON: JSON.stringify(photos) }); location.reload(); });
      histMount(root, cols);
    },
  };
}

// ======================================================================
// Costos por lote
// ======================================================================
const ACT_CAT = { 'Siembra': 'Insumos', 'Fertilización': 'Insumos', 'Aplicación fitosanitaria': 'Insumos', 'Riego': 'Riego y energía', 'Labranza': 'Maquinaria', 'Poda': 'Mano de obra', 'Control de malezas': 'Mano de obra', 'Cosecha': 'Mano de obra', 'Muestreo': 'Otro', 'Otra': 'Otro' };
function lotCosts(pid, l, year) {
  const inY = (d) => !year || String(d || '').startsWith(String(year));
  const acts = list('activity', pid).filter((a) => a.lotID === l.id && a.costCOP > 0 && inY(a.date)).map((a) => ({ cat: ACT_CAT[a.type] || 'Otro', cop: a.costCOP, name: a.type, date: a.date }));
  const extra = list('costitem', pid).filter((c) => c.lotID === l.id && inY(c.date)).map((c) => ({ cat: c.category, cop: c.costCOP, name: c.name, date: c.date, id: c.id }));
  const kg = list('harvest', pid).filter((h) => (h.lotID === l.id) && inY(h.date)).reduce((a, h) => a + (h.kg || 0), 0);
  return { items: [...acts, ...extra], kg };
}
export async function costsView({ pid, lid }) {
  const lots = lotsOf(pid), y = kv.get('costYear', new Date().getFullYear()), prices = kv.get('cropPrice', {});
  const cols = [['perHa', 'Costo/ha', 0, 'COP'], ['marginHa', 'Margen/ha', 0, 'COP'], ['perKg', 'Costo/kg', 0, 'COP'], ['bc', 'B/C', 2, ''], ['kg', 'Cosecha', 0, 'kg']];
  const rows = lots.map((l) => { const c = lotCosts(pid, l, y), s = A.costSummary({ ...c, price: prices[l.crop] || 0, areaHa: l.areaHa }); return { l, c, s }; });
  const sel = rows.find((r) => r.l.id === lid) || rows[0];
  return {
    title: 'Costos por lote', back: '#/b/3',
    html: `<div class="panel"><div class="grid3">${selIn('year', 'Año', [['', 'Todos'], ...[0, 1, 2, 3].map((i) => new Date().getFullYear() - i)], y)}</div>
${lots.length ? `<div class="tblwrap"><table class="tbl"><tr><th>Lote</th><th>Costo</th><th>Costo/ha</th><th>Ingreso</th><th>Margen/ha</th><th>B/C</th></tr>${rows.map(({ l, s }) => `<tr><td><a href="#/p/${pid}/costos/${l.id}">${esc(l.name || 'Lote')}</a></td><td>$${fmt0(s.total)}</td><td>$${fmt0(s.perHa)}</td><td>$${fmt0(s.income)}</td><td class="${s.income ? (s.marginHa < 0 ? 'red' : 'green') : ''}">${s.income ? '$' + fmt0(s.marginHa) : '—'}</td><td>${s.income ? fmt(s.bc, 2) : '—'}</td></tr>`).join('')}</table></div>
${barChart(rows.map(({ l, s }) => [l.name || 'Lote', s.perHa / 1e6, s.income && s.marginHa < 0 ? '#ff453a' : '#30d158']), { fmtV: (q) => q.toFixed(1) + ' M' })}<p class="muted">Costo por hectárea (millones COP). Rojo: margen negativo.</p>` : empty('Crea lotes para ver sus costos.')}</div>
${sel ? `<div class="panel"><h3>${esc(sel.l.name || 'Lote')} · ${esc(sel.l.crop || '')} · ${fmt(sel.l.areaHa, 2)} ha</h3>
<div class="grid3">${numIn('price', `Precio de venta de ${sel.l.crop || 'la cosecha'}`, prices[sel.l.crop] || 0, 'COP/kg')}</div>${prices[sel.l.crop] ? '' : '<p class="orange">Escribe el precio de venta para calcular ingreso, margen y punto de equilibrio.</p>'}
<div class="kpis">${kpi('Costo total', '$' + fmt0(sel.s.total))}${kpi('Costo/ha', '$' + fmt0(sel.s.perHa))}${kpi('Cosecha', fmt0(sel.c.kg) + ' kg')}${kpi('Costo por kg', '$' + fmt0(sel.s.perKg))}${kpi('Ingreso', '$' + fmt0(sel.s.income))}${kpi('Margen', '$' + fmt0(sel.s.margin), `${fmt(sel.s.roi, 1)} % sobre costo`)}${kpi('Equilibrio', fmt0(sel.s.breakEvenKg) + ' kg', 'con el precio actual')}${kpi('B/C', fmt(sel.s.bc, 2), '> 1 rentable')}</div>
${barChart(Object.entries(sel.s.byCat).map(([k, v]) => [k, v / 1e6]), { fmtV: (q) => q.toFixed(2) })}<p class="muted">Costos por categoría (millones COP). Salen de las labores con costo, más los costos que agregues aquí.</p>
<h3 class="sub">Agregar costo</h3><div class="grid3">${selIn('cat', 'Categoría', A.COST_CATS, 'Insumos')}<label class="fld"><span>Concepto</span><input type="text" data-k="cname" placeholder="Ej. arriendo, jornales, análisis"></label>${numIn('cop', 'Valor', 0, 'COP')}</div>
<div class="toolbar"><button class="btn" data-add>＋ Agregar</button><button class="btn primary" data-save>💾 Guardar corte</button><a class="btn" href="#/p/${pid}/e/activity/nuevo?lote=${sel.l.id}">🧑‍🌾 Registrar labor</a></div>
<div class="tblwrap"><table class="tbl"><tr><th>Fecha</th><th>Concepto</th><th>Categoría</th><th>Valor</th></tr>${sel.c.items.sort((a, b) => String(b.date).localeCompare(String(a.date))).map((i) => `<tr><td>${dateStr(i.date)}</td><td>${esc(i.name)}</td><td>${esc(i.cat)}</td><td>$${fmt0(i.cop)}</td></tr>`).join('') || '<tr><td colspan="4">Sin costos este año.</td></tr>'}</table></div></div>` : ''}
${sel ? histBlock('costplan', pid, sel.l.id, cols, 'Cortes guardados y comparación') : ''}`,
    mount(root) {
      on(root, '[data-k=year]', 'change', (e, t) => { kv.set('costYear', t.value); location.reload(); });
      on(root, '[data-k=price]', 'change', (e, t) => { const p = kv.get('cropPrice', {}); p[sel.l.crop] = num(t.value); kv.set('cropPrice', p); location.reload(); });
      on(root, '[data-add]', 'click', async () => {
        const v = vals(root); if (!(v.cop > 0)) return toast('Escribe el valor.');
        await save({ ...defaults('costitem', pid), lotID: sel.l.id, category: v.cat, name: v.cname || v.cat, costCOP: v.cop, date: nowISO() }); toast('Costo agregado'); location.reload();
      });
      on(root, '[data-save]', 'click', async () => { const s = sel.s; await saveRec('costplan', pid, { lotID: sel.l.id, season: String(y || 'todos'), price: prices[sel.l.crop] || 0, kg: sel.c.kg, totalCOP: s.total, incomeCOP: s.income, marginCOP: s.margin, perHa: s.perHa, marginHa: s.marginHa, perKg: s.perKg, bc: s.bc, itemsJSON: JSON.stringify(s.byCat) }); location.reload(); });
      histMount(root, cols);
    },
  };
}

// ---------------- métricas para Historial (todas las herramientas) ----------------
const T = (r) => Date.parse(r.date || r.createdAt);
METRICS.push(
  { key: 'wb_dr', group: '💧 Agua y riego', label: 'Agotamiento del suelo Dr', unit: 'mm', agg: 'mean', dec: 1, rows: (pid) => list('waterbal', pid).map((r) => ({ lotID: r.lotID, t: T(r), v: r.drMm })) },
  { key: 'wb_irr', group: '💧 Agua y riego', label: 'Riego neto sugerido', unit: 'mm', agg: 'sum', dec: 1, rows: (pid) => list('waterbal', pid).map((r) => ({ lotID: r.lotID, t: T(r), v: r.irrNetMm })) },
  { key: 'irr_mm', group: '💧 Agua y riego', label: 'Riego aplicado', unit: 'mm', agg: 'sum', dec: 1, rows: (pid) => list('activity', pid).filter((a) => a.type === 'Riego' && a.unit === 'mm').map((a) => ({ lotID: a.lotID, t: T(a), v: a.dose })) },
  { key: 'irr_eu', group: '💧 Agua y riego', label: 'Uniformidad (EU/CU)', unit: '%', agg: 'mean', dec: 1, rows: (pid) => list('irrdesign', pid).map((r) => ({ lotID: r.lotID, t: T(r), v: r.euPct })) },
  ...[['nKg', 'Dosis de N'], ['p2o5Kg', 'Dosis de P₂O₅'], ['k2oKg', 'Dosis de K₂O']].map(([f, n]) => ({ key: 'fp_' + f, group: '🧪 Fertilización', label: n, unit: 'kg/ha', agg: 'mean', dec: 0, rows: (pid) => list('fertplan', pid).map((r) => ({ lotID: r.lotID, t: T(r), v: r[f] })) })),
  { key: 'fp_lime', group: '🧪 Fertilización', label: 'Cal recomendada', unit: 't/ha', agg: 'mean', dec: 2, rows: (pid) => list('fertplan', pid).map((r) => ({ lotID: r.lotID, t: T(r), v: r.limeT })) },
  { key: 'er_a', group: '⛰️ Erosión', label: 'Pérdida de suelo (USLE)', unit: 't/ha·año', agg: 'mean', dec: 1, rows: (pid) => list('erosion', pid).map((r) => ({ lotID: r.lotID, t: T(r), v: r.aT })) },
  { key: 'cp_ha', group: '💰 Labores', label: 'Costo por hectárea', unit: 'COP/ha', agg: 'mean', dec: 0, rows: (pid) => list('costplan', pid).map((r) => ({ lotID: r.lotID, t: T(r), v: r.perHa })) },
  { key: 'cp_mg', group: '💰 Labores', label: 'Margen por hectárea', unit: 'COP/ha', agg: 'mean', dec: 0, rows: (pid) => list('costplan', pid).map((r) => ({ lotID: r.lotID, t: T(r), v: r.marginHa })) },
);
