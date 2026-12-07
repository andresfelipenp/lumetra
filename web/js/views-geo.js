// Ubicación precisa sin RTK y dispositivos externos (RTK/GNSS, NTRIP, balizas, básculas, estaciones, sondas).
// Métodos validados con simulación Monte Carlo (analisis/simulacion/sim_gnss.mjs, INFORME_SIMULACION.md).
import { esc, fmt, fmt0, toast, list, get, save, defaults, kv, inApp, callNative, collectFix, extGNSS, permissionHelp } from './core.js';
import { empty, on, kpi, modal } from './ui.js';
import { accuracyLabel, gridFromCorners, bowditch, stepDetector, matchToDrone, toEN, nmeaReader } from './gnss.js';
import { toOrigenNacional } from './calc.js';

const f7 = (v) => (Number.isFinite(v) ? v.toFixed(7) : '—');
const avgBox = (a) => a ? `<div class="kpis">${kpi('Error 95 %', a.r95 < 0.1 ? (a.r95 * 100).toFixed(0) + ' cm' : a.r95.toFixed(2) + ' m')}${kpi('Lecturas', `${a.nUsed}/${a.n}`)}${kpi('Precisión del equipo', '±' + fmt(a.accMedian, 1) + ' m')}${kpi('N efectivo', fmt(a.nEff, 1))}</div><p class="mono">${f7(a.lat)}, ${f7(a.lon)}</p>` : '<p class="muted">Sin lecturas aún.</p>';

/** Botón «promediar» reutilizable: devuelve la posición promediada al terminar. */
function averager(root, sel, seconds, onDone) {
  let ctl = null;
  on(root, sel, 'click', async (e, b) => {
    if (ctl) { ctl.abort(); return; }
    ctl = new AbortController(); const txt = b.textContent, out = root.querySelector(b.dataset.out || '[data-avg]');
    try {
      const a = await collectFix({ seconds: +(root.querySelector('[data-secs]')?.value || seconds), signal: ctl.signal, onUpdate: (x, s) => { b.textContent = `⏹ ${s} s · ±${x.r95.toFixed(2)} m`; if (out) out.innerHTML = avgBox(x); } });
      if (out) out.innerHTML = avgBox(a); onDone?.(a);
    } catch (err) { toast(err.message, 5000); } finally { b.textContent = txt; ctl = null; }
  });
}

// ---------- 1. Ubicación precisa (promediado estático) ----------
export async function gpsTool({ pid } = {}) {
  const ext = extGNSS.fresh();
  return {
    title: 'Ubicación precisa', back: pid ? `#/p/${pid}/ubicacion` : '#/t',
    html: `<div class="panel"><p>Quédate quieto con el teléfono horizontal, a cielo abierto si puedes. Lumetra filtra las lecturas malas (precisión del equipo, atípicos) y promedia.</p>
<p class="muted">Simulación (300 repeticiones): 1 lectura 3,7 m · 30 s 2,0 m · 2 min 1,8 m · 5 min 1,6 m (RMS, cielo abierto). Bajo copa: 5,8 → 3,1 m con 5 min. ${ext ? `<b>Receptor externo activo: ${esc(ext.qualityText)} ±${fmt(ext.acc, 2)} m.</b>` : 'Con un RTK conectado (Perfil → Dispositivos) baja a 1–3 cm.'}</p>
<label class="fld"><span>Duración</span><div class="inp"><select data-secs><option value="30">30 s</option><option value="60">1 min</option><option value="120" selected>2 min</option><option value="300">5 min</option></select></div></label>
<button class="btn primary wide" data-go>📡 Promediar posición</button><div data-avg></div></div>
<div class="panel" data-savebox hidden><h3>Guardar</h3>
${pid ? `<label class="fld"><span>Código</span><div class="inp"><input data-code placeholder="P01"></div></label><label class="fld"><span>Tipo</span><div class="inp"><select data-type><option value="control">control</option><option value="validación">validación</option><option value="base">base</option></select></div></label><button class="btn primary" data-save>📍 Guardar como punto</button>` : ''}
<button class="btn" data-copy>Copiar coordenadas</button></div>`,
    mount(root) {
      let last = null;
      averager(root, '[data-go]', 120, (a) => { last = a; root.querySelector('[data-savebox]').hidden = false; });
      on(root, '[data-copy]', 'click', () => { if (!last) return; navigator.clipboard?.writeText(`${f7(last.lat)}, ${f7(last.lon)}`); toast('Copiado'); });
      on(root, '[data-save]', 'click', async () => {
        if (!last) return; const g = defaults('gcp', pid), c = toOrigenNacional(last.lat, last.lon);
        Object.assign(g, { code: root.querySelector('[data-code]').value.trim() || 'P' + String(list('gcp', pid).length + 1).padStart(2, '0'), type: root.querySelector('[data-type]').value,
          latitude: last.lat, longitude: last.lon, x: +c.x.toFixed(3), y: +c.y.toFixed(3), z: Number.isFinite(last.alt) ? +last.alt.toFixed(2) : 0,
          notes: `${last.method}. ${accuracyLabel(last.r95, last.ext ? 'RTK' : 'GPS')}. Lecturas ${last.nUsed}/${last.n}.` });
        await save(g); toast('Punto guardado'); location.hash = `#/p/${pid}/l/gcp`;
      });
    },
  };
}

// ---------- 2. Centro de ubicación del proyecto ----------
export async function locationHub({ pid }) {
  const p = get(pid); if (!p) return { title: 'Ubicación', html: empty('Proyecto no encontrado.') };
  const trees = list('tree', pid), withPos = trees.filter((t) => t.latitude), lots = list('lot', pid);
  const gcps = list('gcp', pid), ext = extGNSS.fresh();
  const methods = {}; withPos.forEach((t) => { const m = (t.gpsMethod || 'GPS sin promediar').split(' ')[0]; methods[m] = (methods[m] || 0) + 1; });
  return {
    title: 'Ubicación precisa', back: `#/p/${pid}`,
    html: `<div class="kpis">${kpi('Árboles con posición', `${withPos.length}/${trees.length}`)}${kpi('Error 95 % mediano', withPos.length ? fmt(median(withPos.map((t) => t.gpsR95M || t.accuracyM || 0)), 1) + ' m' : '—')}${kpi('Puntos de control', fmt0(gcps.length))}${kpi('Receptor externo', ext ? esc(ext.qualityText) : 'no')}</div>
<p class="muted">Métodos sin RTK ordenados por lo que dio la simulación. Úsalos juntos: marco de plantación para ubicar cada árbol y promediado/control para amarrar y verificar.</p>
<div class="cards menu">
<a class="card" href="#/p/${pid}/gps"><span class="ic">📡</span><span class="tx"><b>Promediar posición (30 s – 5 min)</b><small>Filtro por precisión del equipo y atípicos · 3,7 → 1,6–2,0 m</small></span></a>
<a class="card" href="#/p/${pid}/marco"><span class="ic">🌳</span><span class="tx"><b>Marco de plantación (hilera y número)</b><small>2 puntos promediados + distancias de siembra · ≈1,8 m bajo dosel (vs 4,6 m GPS)</small></span></a>
<a class="card" href="#/p/${pid}/poligonal"><span class="ic">👣</span><span class="tx"><b>Bajo el dosel: pasos + brújula con cierre</b><small>Poligonal de punto abierto a punto abierto (Bowditch) · 2,2 m vs 4,3 m GPS</small></span></a>
<a class="card" href="#/p/${pid}/amarre"><span class="ic">🚁</span><span class="tx"><b>Amarrar a árboles del dron</b><small>Ortofoto o UAV-LiDAR con RTK/GCP · 0,07 m si hay marco de plantación</small></span></a>
<a class="card" href="#/p/${pid}/control"><span class="ic">📍</span><span class="tx"><b>Puntos de control (IGAC, placas, RTK)</b><small>Valida el error real del teléfono y georreferencia drones</small></span></a>
<a class="card" href="#/dispositivos"><span class="ic">🛰️</span><span class="tx"><b>RTK externo, NTRIP y balizas</b><small>u-blox F9P, Emlid, ArduSimple por Bluetooth · 1–3 cm</small></span></a>
</div>
<details class="panel"><summary>Métodos por árbol</summary><p>${Object.entries(methods).map(([k, v]) => `${esc(k)}: ${v}`).join(' · ') || '—'}</p></details>
<details class="panel"><summary>¿Qué no sirve? (según la simulación)</summary><ul>
<li>Un solo punto de control no mejora otras mediciones del celular: su error cambia en minutos. Sirve para validar y para georreferenciar el dron.</li>
<li>«Pegar» cada árbol a la cuadrícula más cercana empeora si el error es ≈ la mitad de la distancia de siembra (5,2 m): por eso se usa hilera y número.</li>
<li>Balizas Bluetooth en las esquinas de un lote de 1 ha: 11,9 m. Solo sirven en espacios de 30 m (vivero): 2,5 m.</li>
<li>Wi-Fi, celdas y barómetro no mejoran la horizontal en campo; el barómetro solo sirve para diferencias de altura.</li></ul></details>`,
  };
}
const median = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : 0; };

// ---------- 3. Marco de plantación ----------
export async function gridView({ pid }) {
  const lots = list('lot', pid);
  const st = kv.get('grid_' + pid, { lot: lots[0]?.id || '', A: null, B: null, nB: 20, sx: 7, sy: 7, side: 1 });
  return {
    title: 'Marco de plantación', back: `#/p/${pid}/ubicacion`,
    html: `<div class="panel"><p>1) Párate junto al <b>árbol 1 de la hilera 1</b> (A) y promedia 2 min. 2) Ve a otro árbol de la <b>misma hilera</b>, lo más lejos posible (B), y promedia. 3) Cada árbol con <b>hilera</b> y <b>número</b> recibe su coordenada: P = A + (n−1)·sx·û + (h−1)·sy·v̂.</p>
<label class="fld"><span>Lote</span><div class="inp"><select data-lot><option value="">Todos</option>${lots.map((l) => `<option value="${l.id}" ${l.id === st.lot ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></div></label>
<div class="btns"><button class="btn" data-a data-out="[data-pa]">📡 Punto A (árbol 1)</button><button class="btn" data-b data-out="[data-pb]">📡 Punto B</button></div>
<div data-pa>${st.A ? avgBox(st.A) : ''}</div><div data-pb>${st.B ? avgBox(st.B) : ''}</div>
<label class="fld"><span>Número del árbol B en la hilera 1</span><div class="inp"><input type="number" data-nb value="${st.nB}"></div></label>
<label class="fld"><span>Distancia entre árboles (sx)</span><div class="inp"><input type="number" step="0.1" data-sx value="${st.sx}"><span class="unit">m</span></div><small>Se recalcula con A y B.</small></label>
<label class="fld"><span>Distancia entre hileras (sy)</span><div class="inp"><input type="number" step="0.1" data-sy value="${st.sy}"><span class="unit">m</span></div></label>
<label class="fld"><span>Las hileras 2, 3… quedan</span><div class="inp"><select data-side><option value="1" ${st.side === 1 ? 'selected' : ''}>a la derecha mirando de A a B</option><option value="-1" ${st.side === -1 ? 'selected' : ''}>a la izquierda mirando de A a B</option></select></div></label>
<button class="btn primary wide" data-apply>Asignar coordenadas a los árboles</button><div data-res></div></div>`,
    mount(root) {
      const q = (s) => root.querySelector(s);
      const store = () => { Object.assign(st, { lot: q('[data-lot]').value, nB: +q('[data-nb]').value, sx: +q('[data-sx]').value, sy: +q('[data-sy]').value, side: +q('[data-side]').value }); kv.set('grid_' + pid, st); };
      averager(root, '[data-a]', 120, (a) => { st.A = a; store(); });
      averager(root, '[data-b]', 120, (a) => { st.B = a; store(); });
      on(root, '[data-apply]', 'click', async () => {
        store(); if (!st.A || !st.B) return toast('Faltan los puntos A y B.');
        const g = gridFromCorners(st.A, st.B, st.nB, st.sx, st.sy, st.side);
        const ts = list('tree', pid).filter((t) => (!st.lot || t.lotID === st.lot) && t.rowNumber > 0 && t.treeNumber > 0);
        if (!ts.length) return toast('Ningún árbol tiene hilera y número (edita el árbol: «Hilera» y «Número»).', 5000);
        const r95 = Math.hypot(st.A.r95, 0.5 * st.B.r95) + 0.3;
        for (const t of ts) { const p = g.at(t.rowNumber, t.treeNumber); Object.assign(t, { latitude: +p.lat.toFixed(8), longitude: +p.lon.toFixed(8), gpsR95M: +r95.toFixed(2), accuracyM: +r95.toFixed(2), gpsMethod: `marco de plantación H${t.rowNumber}-N${t.treeNumber}` }); await save(t, { silent: true }); }
        q('[data-res]').innerHTML = `<p>✅ ${ts.length} árboles ubicados. Distancia real entre árboles: <b>${fmt(g.sxEff, 2)} m</b> · rumbo de la hilera ${fmt(g.headingDeg, 0)}° · error estimado ±${fmt(r95, 1)} m (95 %).</p>${Math.abs(g.sxEff - st.sx) > 0.15 * st.sx ? '<p class="warn">⚠️ La distancia medida difiere más del 15 % de la nominal: revisa el número del árbol B.</p>' : ''}`;
      });
    },
  };
}

// ---------- 4. Poligonal bajo el dosel (pasos + brújula + cierre) ----------
export async function traverseView({ pid }) {
  const trees = list('tree', pid).sort((a, b) => (a.code || '').localeCompare(b.code || ''));
  return {
    title: 'Pasos y brújula', back: `#/p/${pid}/ubicacion`,
    html: `<div class="panel"><p>Bajo la copa el GPS falla (≈4–6 m). Parte de un punto a <b>cielo abierto</b> (A), camina en tramos rectos (cuenta pasos y rumbo con la brújula) y termina en otro punto abierto (B). El error de cierre se reparte (regla de la brújula, Bowditch).</p>
<label class="fld"><span>Longitud de tu paso</span><div class="inp"><input type="number" step="0.01" data-step value="${kv.get('stepLen', 0.7)}"><span class="unit">m</span></div><small>Calíbrala: camina 20 m medidos y divide por los pasos.</small></label>
<button class="btn" data-a data-out="[data-pa]">📡 Punto inicial A (cielo abierto)</button><div data-pa></div>
<div class="panel"><div class="kpis">${kpi('Pasos', '<span data-n>0</span>')}${kpi('Rumbo', '<span data-h>—</span>°')}</div>
<div class="btns"><button class="btn" data-sens>🧭 Activar pasos y brújula</button><button class="btn primary" data-leg>＋ Cerrar tramo</button></div>
<label class="fld"><span>O escribe el tramo</span><div class="inp"><input type="number" data-md placeholder="m"><input type="number" data-mb placeholder="rumbo °"></div></label>
<label class="fld"><span>Al final del tramo hay un árbol</span><div class="inp"><select data-tree><option value="">— ninguno —</option>${trees.map((t) => `<option value="${t.id}">${esc(t.code || 'Árbol ' + t.treeNumber)}</option>`).join('')}</select></div></label>
<ol data-legs></ol></div>
<button class="btn" data-b data-out="[data-pb]">📡 Punto final B (cielo abierto) y cerrar</button><div data-pb></div><div data-res></div></div>`,
    mount(root) {
      const q = (s) => root.querySelector(s); let A = null, heading = NaN, det = stepDetector(), legs = [];
      const draw = () => { q('[data-legs]').innerHTML = legs.map((l) => `<li>${fmt(l.dist, 1)} m a ${fmt0(l.bearing)}°${l.tree ? ' → ' + esc(get(l.tree)?.code || 'árbol') : ''}</li>`).join(''); };
      averager(root, '[data-a]', 120, (a) => { A = a; legs = []; draw(); });
      const onMotion = (e) => { const a = e.accelerationIncludingGravity; if (a) q('[data-n]').textContent = det.push(a.x || 0, a.y || 0, a.z || 0, performance.now()); };
      const onOri = (e) => { const h = e.webkitCompassHeading ?? (e.absolute && e.alpha != null ? (360 - e.alpha) % 360 : NaN); if (Number.isFinite(h)) { heading = h; q('[data-h]').textContent = h.toFixed(0); } };
      on(root, '[data-sens]', 'click', async () => {
        try { for (const E of [window.DeviceMotionEvent, window.DeviceOrientationEvent]) if (E?.requestPermission && (await E.requestPermission()) !== 'granted') throw new Error(permissionHelp('movimiento')); } catch (e) { return toast(e.message, 5000); }
        window.addEventListener('devicemotion', onMotion); window.addEventListener('deviceorientationabsolute', onOri); window.addEventListener('deviceorientation', onOri); toast('Camina; cierra el tramo en cada cambio de rumbo.');
      });
      on(root, '[data-leg]', 'click', () => {
        const md = +q('[data-md]').value, mb = q('[data-mb]').value;
        const L = { dist: md > 0 ? md : det.steps * +q('[data-step]').value, bearing: mb !== '' ? +mb : heading, tree: q('[data-tree]').value };
        if (!(L.dist > 0) || !Number.isFinite(L.bearing)) return toast('Falta distancia (pasos) o rumbo.');
        kv.set('stepLen', +q('[data-step]').value); legs.push(L); det.reset(); q('[data-n]').textContent = 0; q('[data-md]').value = ''; q('[data-mb]').value = ''; q('[data-tree]').value = ''; draw();
      });
      averager(root, '[data-b]', 120, async (B) => {
        if (!A || !legs.length) return toast('Falta el punto A o los tramos.');
        const r = bowditch(A, B, legs), tot = legs.reduce((s, l) => s + l.dist, 0);
        const err95 = Math.hypot(A.r95, B.r95) / 2 + 0.03 * tot / Math.sqrt(legs.length);
        let n = 0;
        for (let i = 0; i < legs.length; i++) if (legs[i].tree) { const t = get(legs[i].tree), p = r.points[i + 1]; Object.assign(t, { latitude: +p.lat.toFixed(8), longitude: +p.lon.toFixed(8), gpsR95M: +err95.toFixed(2), accuracyM: +err95.toFixed(2), gpsMethod: `poligonal pasos+brújula (cierre ${fmt(r.closureM, 1)} m)` }); await save(t, { silent: true }); n++; }
        q('[data-res]').innerHTML = `<p>Error de cierre <b>${fmt(r.closureM, 2)} m</b> en ${fmt(tot, 0)} m (1:${r.precision === Infinity ? '∞' : r.precision}). ${n} árboles actualizados (±${fmt(err95, 1)} m, 95 %).</p>${r.closureM > 0.1 * tot ? '<p class="warn">⚠️ Cierre mayor al 10 % del recorrido: repite (revisa la longitud del paso o metales cerca de la brújula).</p>' : ''}`;
        window.removeEventListener('devicemotion', onMotion); window.removeEventListener('deviceorientation', onOri); window.removeEventListener('deviceorientationabsolute', onOri);
      });
    },
  };
}

// ---------- 5. Amarre a árboles del dron ----------
export async function droneTieView({ pid }) {
  const all = list('tree', pid).filter((t) => t.latitude), drone = all.filter((t) => t.source === 'UAV-LiDAR'), field = all.filter((t) => t.source !== 'UAV-LiDAR');
  return {
    title: 'Amarrar al dron', back: `#/p/${pid}/ubicacion`,
    html: `<div class="panel"><p>Si el dron voló con RTK o con puntos de control, sus copas tienen ±5–10 cm. Cada árbol de campo se asocia a la copa del dron más cercana (después de quitar el desfase común del GPS) y toma su coordenada.</p>
<div class="kpis">${kpi('Árboles de campo con posición', fmt0(field.length))}${kpi('Copas del dron (UAV-LiDAR)', fmt0(drone.length))}</div>
<p class="muted">Simulación: con posiciones de campo por marco de plantación, 100 % bien asociados (0,07 m). Solo con GPS del celular: 60 %. Importa las copas del dron en Análisis → Importar resultados (fuente UAV-LiDAR).</p>
<label class="fld"><span>Distancia máxima de asociación</span><div class="inp"><input type="number" data-max value="3"><span class="unit">m</span></div></label>
<button class="btn" data-calc ${drone.length && field.length ? '' : 'disabled'}>Calcular asociación</button><div data-res></div></div>`,
    mount(root) {
      let plan = null;
      on(root, '[data-calc]', 'click', () => {
        const ref = { lat: field[0].latitude, lon: field[0].longitude }, E = (t) => toEN({ lat: t.latitude, lon: t.longitude }, ref);
        const r = matchToDrone(field.map(E), drone.map(E), +root.querySelector('[data-max]').value || 3), ok = r.matches.filter((m) => m >= 0).length;
        plan = r;
        root.querySelector('[data-res]').innerHTML = `<p>Desfase común del GPS: E ${fmt(r.shift[0], 2)} m · N ${fmt(r.shift[1], 2)} m. Asociados <b>${ok}/${field.length}</b> · residuo RMS ${fmt(r.rmsM, 2)} m.</p>${ok / field.length < 0.8 ? '<p class="warn">⚠️ Menos del 80 % asociado: primero ubica los árboles con el marco de plantación.</p>' : ''}<button class="btn primary" data-apply>Usar coordenadas del dron</button>`;
      });
      on(root, '[data-apply]', 'click', async () => {
        if (!plan) return; let n = 0;
        for (let i = 0; i < field.length; i++) { const j = plan.matches[i]; if (j < 0) continue; const t = field[i], d = drone[j]; Object.assign(t, { latitude: d.latitude, longitude: d.longitude, gpsR95M: 0.25, accuracyM: 0.25, gpsMethod: `amarrado a copa del dron ${d.code || ''}`.trim() }); await save(t, { silent: true }); n++; }
        toast(`${n} árboles amarrados al dron`);
      });
    },
  };
}

// ---------- 6. Puntos de control: error real del teléfono ----------
export async function controlView({ pid }) {
  const g = list('gcp', pid).filter((x) => x.latitude && x.x && x.y);
  const rows = g.map((x) => { const c = toOrigenNacional(x.latitude, x.longitude), dE = c.x - x.x, dN = c.y - x.y; return { x, dE, dN, d: Math.hypot(dE, dN) }; });
  const rms = rows.length ? Math.sqrt(rows.reduce((a, r) => a + r.d * r.d, 0) / rows.length) : NaN;
  return {
    title: 'Puntos de control', back: `#/p/${pid}/ubicacion`,
    html: `<div class="panel"><p>Un punto de control es un sitio con coordenada conocida: mojón del IGAC (consulta geoportal del IGAC, red MAGNA-ECO), placa medida con RTK o un GCP del vuelo. Párate encima, promedia con el teléfono y compara.</p>
<p class="muted">Simulación: corregir otras mediciones del celular con 1 punto no mejora (1,9 → 2,1 m) porque el error del GPS cambia en minutos. El punto sirve para <b>saber</b> el error real del día y para georreferenciar el dron y los mapas.</p>
<a class="btn" href="#/p/${pid}/gps">📡 Promediar sobre un punto</a> <a class="btn" href="#/p/${pid}/e/gcp/nuevo">＋ Punto con coordenada conocida</a></div>
<div class="panel"><h3>Comparación (coordenada conocida X/Y EPSG 9377 vs lat/lon del teléfono)</h3>
${rows.length ? `<table class="tbl"><tr><th>Punto</th><th>ΔE m</th><th>ΔN m</th><th>Error m</th></tr>${rows.map((r) => `<tr><td>${esc(r.x.code)}</td><td>${fmt(r.dE, 2)}</td><td>${fmt(r.dN, 2)}</td><td>${fmt(r.d, 2)}</td></tr>`).join('')}</table><p>Error RMS del teléfono: <b>${fmt(rms, 2)} m</b> (n = ${rows.length}). ${rows.length >= 2 ? `Ajuste Helmert 2D posible con ${rows.length} puntos (para georreferenciar capas).` : ''}</p>` : '<p class="muted">Guarda puntos con X/Y conocidos y también la lat/lon del teléfono.</p>'}</div>`,
  };
}

// ---------- 7. Dispositivos externos (Perfil → Dispositivos) ----------
const DEV_TYPES = [
  ['gnss', '🛰️', 'Receptor GNSS / RTK', 'u-blox ZED-F9P (ArduSimple, SparkFun), Emlid Reach, Bad Elf, Garmin GLO · NMEA 0183'],
  ['ntrip', '📶', 'Correcciones NTRIP', 'Caster RTK (IGAC MAGNA-ECO, RTK2go, propio) → el receptor da RTK fijo'],
  ['beacon', '📍', 'Balizas Bluetooth (iBeacon)', 'Viveros y bodegas (≤30 m): ≈2,5 m. En lotes abiertos no sirven'],
  ['scale', '⚖️', 'Báscula Bluetooth / serial', 'Pesajes directos al registro de cosecha'],
  ['weather', '🌦️', 'Estación meteorológica', 'Davis, Ecowitt, Sencrop… (lluvia, T, HR, viento) para ET₀'],
  ['soil', '🧪', 'Sonda de suelo', 'Humedad, CE, pH (TDR, capacitivas) para el balance hídrico'],
  ['other', '🔌', 'Otro', 'Cualquier equipo con NMEA, CSV o JSON por Bluetooth, USB o Wi-Fi'],
];
const LINKS = [['ble', 'Bluetooth LE (UART NUS)'], ['serial', 'USB / serial (PC)'], ['tcp', 'Wi-Fi / TCP'], ['ntrip', 'Internet (NTRIP)'], ['file', 'Archivo (CSV/NMEA)']];
const devs = () => kv.get('devices', []);
const reader = nmeaReader();
let serialPort = null, bleDev = null;

/** Puente: la app nativa (o Web Serial/Web Bluetooth) entrega líneas NMEA aquí. */
export function feedNMEA(line, device = '') {
  for (const l of String(line).split(/\r?\n/)) { const s = reader.push(l); if (s) { extGNSS.device = device || extGNSS.device; extGNSS.set(s); } }
}
if (typeof window !== 'undefined') {
  window.lumetraNMEA = (line, device) => feedNMEA(line, device);
  window.lumetraDevice = (st) => { kv.set('devState', { ...st, t: Date.now() }); if (st?.message) toast(st.message, 4000); };
  window.lumetraBeacons = (list_) => { window.__lumetraBeacons = list_; };
}

async function connectSerial(dev) {
  if (!navigator.serial) throw new Error('Este navegador no tiene puerto serie: usa Chrome o Edge en el PC, o la app del iPhone.');
  serialPort = await navigator.serial.requestPort(); await serialPort.open({ baudRate: +dev.baud || 38400 });
  const dec = new TextDecoderStream(); serialPort.readable.pipeTo(dec.writable).catch(() => {}); const rd = dec.readable.getReader(); let buf = '';
  (async () => { try { for (;;) { const { value, done } = await rd.read(); if (done) break; buf += value; const parts = buf.split('\n'); buf = parts.pop(); parts.forEach((l) => feedNMEA(l, dev.name)); } } catch {} })();
}
const NUS = '6e400001-b5a3-f393-e0a9-e50e24dcca9e', NUS_TX = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';
async function connectBLE(dev) {
  if (!navigator.bluetooth) throw new Error('Safari no tiene Bluetooth web: conecta desde la app «Lumetra LiDAR» o desde Chrome en el PC.');
  bleDev = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: [NUS] });
  const srv = await (await bleDev.gatt.connect()).getPrimaryService(NUS), ch = await srv.getCharacteristic(NUS_TX), dec = new TextDecoder(); let buf = '';
  ch.addEventListener('characteristicvaluechanged', (e) => { buf += dec.decode(e.target.value); const parts = buf.split('\n'); buf = parts.pop(); parts.forEach((l) => feedNMEA(l, dev.name)); });
  await ch.startNotifications();
}

function liveBox() {
  const x = extGNSS.fix;
  return x && Number.isFinite(x.lat) ? `<div class="kpis">${kpi('Solución', esc(x.qualityText))}${kpi('Precisión', fmt(x.acc, x.acc < 1 ? 3 : 1) + ' m')}${kpi('Satélites', fmt0(x.sats))}${kpi('Hace', fmt0((Date.now() - x.t) / 1000) + ' s')}</div><p class="mono">${f7(x.lat)}, ${f7(x.lon)} · ${esc(extGNSS.device)}</p>`
    : '<p class="muted">Ningún receptor conectado. Todos los registros usan el GPS del teléfono, promediado.</p>';
}
const rerender = () => window.dispatchEvent(new HashChangeEvent('hashchange'));

export async function devicesView() {
  const D = devs();
  return {
    title: 'Dispositivos', back: '#/perfil',
    html: `<div class="panel"><h3>Posición externa</h3><div data-live>${liveBox()}</div>
<p class="muted">Cuando hay un receptor conectado con solución, <b>todas</b> las herramientas (árboles, lotes, pesajes, notas, recorridos) usan su posición automáticamente.</p></div>
<div class="panel"><h3>Mis dispositivos</h3>${D.length ? `<div class="cards menu">${D.map((d, i) => { const t = DEV_TYPES.find((y) => y[0] === d.type) || DEV_TYPES.at(-1); return `<div class="card"><span class="ic">${t[1]}</span><span class="tx"><b>${esc(d.name)}</b><small>${esc(t[2])} · ${esc((LINKS.find((l) => l[0] === d.link) || ['', d.link])[1])}${d.type === 'ntrip' ? ' · ' + esc(d.host + ':' + d.port + '/' + d.mount) : ''}</small></span><button class="btn" data-con="${i}">Conectar</button><button class="btn ghost" data-del="${i}">✕</button></div>`; }).join('')}</div>` : empty('Aún no has agregado dispositivos.')}
<button class="btn primary wide" data-add>＋ Agregar dispositivo</button></div>
<div class="panel"><h3>Tipos que admite Lumetra</h3><ul>${DEV_TYPES.map((t) => `<li>${t[1]} <b>${t[2]}</b>: ${esc(t[3])}</li>`).join('')}</ul>
<p class="muted">Recomendado para la tesis: receptor u-blox ZED-F9P con antena de doble banda y Bluetooth (ArduSimple simpleRTK2B + módulo BT) + NTRIP. En el iPhone, Bluetooth y NTRIP funcionan dentro de la app «Lumetra LiDAR»; en el PC, por USB (Chrome/Edge). Formato: NMEA 0183 (GGA, GST, RMC).</p></div>`,
    mount(root) {
      on(root, '[data-add]', 'click', () => modal(`<h2>Agregar dispositivo</h2>
<label class="fld"><span>Tipo</span><div class="inp"><select data-t>${DEV_TYPES.map((t) => `<option value="${t[0]}">${t[1]} ${t[2]}</option>`).join('')}</select></div></label>
<label class="fld"><span>Nombre</span><div class="inp"><input data-n placeholder="Mi F9P"></div></label>
<label class="fld"><span>Conexión</span><div class="inp"><select data-l>${LINKS.map((l) => `<option value="${l[0]}">${l[1]}</option>`).join('')}</select></div></label>
<div data-ntrip hidden><label class="fld"><span>Servidor (caster)</span><div class="inp"><input data-h placeholder="rtk2go.com"></div></label><label class="fld"><span>Puerto</span><div class="inp"><input type="number" data-p value="2101"></div></label>
<label class="fld"><span>Punto de montaje</span><div class="inp"><input data-m></div></label><label class="fld"><span>Usuario</span><div class="inp"><input data-u></div></label><label class="fld"><span>Contraseña (solo en este teléfono)</span><div class="inp"><input type="password" data-pw></div></label></div>
<div data-beacon hidden><label class="fld"><span>UUID de las balizas</span><div class="inp"><input data-uuid placeholder="FDA50693-A4E2-4FB1-AFCF-C6EB07647825"></div></label><small>Ubica cada baliza (major/minor) con «Ubicación precisa» y escribe sus coordenadas en notas.</small></div>
<label class="fld"><span>Velocidad serie (baudios)</span><div class="inp"><input type="number" data-baud value="38400"></div></label>
<div class="btns"><button class="btn primary" data-ok>Guardar</button></div>`, {
        onOpen(s, close) {
          const q = (k) => s.querySelector(k), sync_ = () => { q('[data-ntrip]').hidden = q('[data-t]').value !== 'ntrip'; q('[data-beacon]').hidden = q('[data-t]').value !== 'beacon'; if (q('[data-t]').value === 'ntrip') q('[data-l]').value = 'ntrip'; };
          q('[data-t]').addEventListener('change', sync_);
          on(s, '[data-ok]', 'click', () => {
            const d = { id: Date.now().toString(36), type: q('[data-t]').value, name: q('[data-n]').value.trim() || q('[data-t]').selectedOptions[0].text.slice(2), link: q('[data-l]').value, baud: +q('[data-baud]').value,
              host: q('[data-h]').value.trim(), port: +q('[data-p]').value || 2101, mount: q('[data-m]').value.trim(), user: q('[data-u]').value.trim(), pass: q('[data-pw]').value, uuid: q('[data-uuid]').value.trim() };
            kv.set('devices', [...devs(), d]); toast('Dispositivo agregado'); close(); rerender();
          });
        },
      }));
      on(root, '[data-del]', 'click', (e, b) => { const D2 = devs(); D2.splice(+b.dataset.del, 1); kv.set('devices', D2); rerender(); });
      on(root, '[data-con]', 'click', async (e, b) => {
        const d = devs()[+b.dataset.con]; if (!d) return;
        try {
          if (inApp()) { callNative({ type: 'device', action: 'connect', device: d }); toast('Conectando desde la app…'); return; }
          if (d.type === 'ntrip') throw new Error('NTRIP necesita conexión TCP directa: solo funciona en la app del iPhone (o configúralo en el propio receptor/Emlid).');
          if (d.type === 'beacon') throw new Error('Las balizas iBeacon solo se leen en la app del iPhone.');
          if (d.link === 'serial') await connectSerial(d); else if (d.link === 'ble') await connectBLE(d); else throw new Error('Esta conexión se configura en el equipo; importa sus datos como archivo.');
          toast('Conectado: esperando NMEA…');
        } catch (err) { toast(err.message, 6000); }
      });
      const live = root.querySelector('[data-live]'), iv = setInterval(() => { live.innerHTML = liveBox(); }, 1000);
      return () => clearInterval(iv);
    },
  };
}
