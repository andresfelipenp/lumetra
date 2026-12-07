// Herramientas: clinómetro, carbono, vuelo, hidráulica, visor de nubes, índices RGB, muestreo, coordenadas, riego y calibración.
import { esc, fmt, fmt0, num, toast, list, get, kv, pickFiles, download, shareOrDownload, toCSV, defaults, save } from './core.js';
import { kpi, card, empty, modal, on, barChart } from './ui.js';
import { Allometry, Hydraulics, MANNING_N, flightPlan, sampleSize, rgbIndices, toOrigenNacional, clinoHeight, GeoMath } from './calc.js';
import { parseLAS, parsePLY, mountViewer, CLASS_NAMES } from './viewer.js';
import { loadFile, uploadFile } from './cloud.js';
import { kml } from './gis.js';
import * as TL from './telemetria.js';
import { EQUATIONS, ROOT_SHOOT, ROOT_SHOOT_SOURCE, CARBON_FRACTION, MANGO_RHO, treeCarbon } from './alometria.js';

// ---------- clinómetro con la cámara y el sensor de inclinación ----------
export function clinometerDialog(onResult) {
  modal(`<h2>Clinómetro</h2>
<p class="muted">1) Escribe la distancia horizontal al tronco. 2) Sostén el teléfono vertical, apunta la cruz a la <b>base</b> y toca «Fijar base». 3) Apunta a la <b>punta de la copa</b> y toca «Fijar copa». H = d·(tan α<sub>copa</sub> − tan α<sub>base</sub>).</p>
<div class="clino"><video playsinline muted autoplay data-v></video><div class="cross"></div><div class="ang" data-a>—</div></div>
<div class="grid3"><label class="fld"><span>Distancia horizontal d (m)</span><input type="number" step="any" data-d value="${kv.get('clino_d', 10)}"></label></div>
<div class="btns"><button class="btn" data-start>Activar sensores</button><button class="btn" data-base>Fijar base</button><button class="btn" data-top>Fijar copa</button></div>
<p class="result" data-r></p><div class="btns"><button class="btn primary" data-ok disabled>Usar esta altura</button></div>
<p class="muted">Precisión típica ±3–5 % si la distancia es 1–1,5 veces la altura del árbol. En PC sin sensores escribe los ángulos a mano:</p>
<div class="grid3"><label class="fld"><span>α base (°)</span><input type="number" step="any" data-ab></label><label class="fld"><span>α copa (°)</span><input type="number" step="any" data-at></label></div>`, {
    onOpen(s, close) {
      let angle = null, base = null, top = null, stream = null, H = 0;
      const show = () => {
        const d = num(s.querySelector('[data-d]').value); kv.set('clino_d', d);
        const b = base ?? num(s.querySelector('[data-ab]').value), t = top ?? num(s.querySelector('[data-at]').value);
        if (d > 0 && (top !== null || s.querySelector('[data-at]').value)) {
          H = clinoHeight(d, t, b);
          s.querySelector('[data-r]').innerHTML = `α base = ${fmt(b, 1)}° · α copa = ${fmt(t, 1)}° → <b>H = ${fmt(H, 2)} m</b>`;
          s.querySelector('[data-ok]').disabled = !(H > 0);
        }
      };
      const handler = (e) => { if (e.beta == null) return; angle = e.beta - 90; s.querySelector('[data-a]').textContent = `${angle >= 0 ? '+' : ''}${angle.toFixed(1)}°`; };
      on(s, '[data-start]', 'click', async () => {
        try { if (typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) { const p = await DeviceOrientationEvent.requestPermission(); if (p !== 'granted') throw new Error('Permiso de movimiento denegado.'); } } catch (e) { toast(e.message); }
        window.addEventListener('deviceorientation', handler);
        try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }); s.querySelector('[data-v]').srcObject = stream; } catch (e) { const { permissionHelp } = await import('./core.js'); toast(e?.name === 'NotAllowedError' ? permissionHelp('cámara') : 'Sin cámara: apunta por el borde superior del teléfono.', 6000); }
      });
      on(s, '[data-base]', 'click', () => { if (angle === null) return toast('Activa los sensores primero.'); base = angle; show(); toast(`Base: ${angle.toFixed(1)}°`); });
      on(s, '[data-top]', 'click', () => { if (angle === null) return toast('Activa los sensores primero.'); top = angle; show(); });
      s.addEventListener('input', show);
      on(s, '[data-ok]', 'click', () => { onResult?.(H); stop(); close(); });
      const stop = () => { window.removeEventListener('deviceorientation', handler); stream?.getTracks().forEach((t) => t.stop()); };
      s.closest('.modal').addEventListener('click', (e) => { if (e.target.classList.contains('modal') || e.target.classList.contains('x')) stop(); });
    },
  });
}

// ---------- índice de herramientas (mismo orden y nombres que la app nativa) ----------
export const TOOL_GROUPS = [
  ['Medir', [
    ['#/t/clino', '📐', 'Clinómetro', 'Altura de árboles con la cámara y el sensor de inclinación'],
    ['#/t/medir', '📏', 'Medir distancia y área', 'Toca puntos sobre el mapa satelital'],
    ['#/t/gps', '📡', 'Ubicación precisa', 'Promedia el GPS (o usa el RTK conectado) con el error al 95 %'],
    ['#/t/coords', '🧭', 'Coordenadas 9377', 'WGS84 → MAGNA-SIRGAS Origen-Nacional'],
    ['#/mapa', '🗺️', 'Mapa de todo', 'Todos los proyectos en un mapa'],
  ]],
  ['Árboles y cultivo', [
    ['#/t/co2', '🌳', 'Biomasa y CO₂', 'Chave 2014 o ecuación propia, con fustes múltiples'],
    ['#/t/densidad', '🌱', 'Densidad de siembra', 'Plantas por hectárea en cuadro o tresbolillo'],
    ['#/t/rgb', '🍃', 'Índices RGB de foto', 'Cobertura, ExG, VARI y GLI'],
    ['#/t/muestra', '🎯', 'Tamaño de muestra', 'Población finita, nivel de confianza y error'],
    ['#/t/ia', '🤖', 'Diagnóstico de enfermedades con IA', 'Foto de la hoja → enfermedad y manejo (sin señal)'],
  ]],
  ['Agua y aplicación', [
    ['#/t/eto', '☀️', 'ET₀ FAO-56 Penman-Monteith', 'Paso a paso, con clima de la estación o del lote'],
    ['#/t/disenoriego', '🧮', 'Diseño de riego', 'Goteo, aspersión, uniformidad, tubería y bomba'],
    ['#/t/etc', '☔', 'Riego (ETc)', 'FAO-56: ETc, lámina bruta, volumen y caudal'],
    ['#/t/riego', '💧', 'Riego por goteo', 'Lámina, tiempo de riego y caudal del sistema'],
    ['#/t/canal', '🌊', 'Canal (Manning)', 'Caudal, velocidad, Froude y tirante normal'],
    ['#/t/calib', '🧴', 'Calibrar aspersora', 'Volumen por hectárea y producto por tanque'],
  ]],
  ['Drones y nubes de puntos', [
    ['#/monitor', '📡', 'Monitor en vivo', 'Sigue el tractor en el mapa'],
    ['#/t/vuelo', '🚁', 'Plan de vuelo', 'LiDAR L2, GSD fotogrametría, aspersión tipo Agras'],
    ['#/visor', '🛰️', 'Visor de nubes', 'LAS 1.0–1.4 y PLY · color por altura, clase, RGB o intensidad'],
  ]],
];
export async function toolsHome() {
  return {
    title: 'Herramientas',
    html: `<p class="muted">Calculadoras que no necesitan proyecto. Lo que se guarda (árboles, lotes, recorridos…) está dentro de cada proyecto.</p>
${TOOL_GROUPS.map(([g, items], k) => `<section class="block b${k + 2} toolsblock"><h2><span class="bn">${k + 1}</span>${g}</h2><div class="tiles">${items.map(([h, i, t]) => `<a class="tile" href="${h}"><span class="ti">${i}</span><span class="tl">${esc(t)}</span></a>`).join('')}</div></section>`).join('')}`,
  };
}

const numIn = (k, l, v, u = '', step = 'any') => `<label class="fld"><span>${esc(l)}</span><div class="inp"><input type="number" inputmode="decimal" step="${step}" data-k="${k}" value="${v}">${u ? `<span class="unit">${esc(u)}</span>` : ''}</div></label>`;
const vals = (root) => Object.fromEntries([...root.querySelectorAll('[data-k]')].map((i) => [i.dataset.k, i.type === 'checkbox' ? i.checked : i.tagName === 'SELECT' ? i.value : num(i.value)]));
const live = (root, fn) => { const f = () => fn(vals(root)); root.addEventListener('input', f); root.addEventListener('change', f); f(); };

export async function clinoTool() {
  return { title: 'Clinómetro', back: '#/t', html: `<div class="panel"><button class="btn primary" data-o>Abrir clinómetro</button><p class="result" data-r></p></div>`, mount(root) { on(root, '[data-o]', 'click', () => clinometerDialog((h) => (root.querySelector('[data-r]').innerHTML = `Altura medida: <b>${fmt(h, 2)} m</b>`))); } };
}

export async function co2Tool() {
  const zones = Object.entries(ROOT_SHOOT).map(([k, z]) => `<option value="${k}">${esc(z.label)} · R = ${z.R}</option>`).join('');
  return {
    title: 'Biomasa y CO₂', back: '#/t',
    html: `<div class="panel grid3">${numIn('d', 'DAP (o fustes abajo)', 25, 'cm')}${numIn('sd', '± error del DAP (1σ)', 1.4, 'cm')}${numIn('h', 'Altura', 6, 'm')}${numIn('sh', '± error de la altura (1σ)', 0.45, 'm')}${numIn('rho', 'Densidad de madera ρ', 0.55, 'g/cm³')}${numIn('db', 'μDPB ramas primarias (Kuyah)', 0, 'cm')}${numIn('rs', 'Raíz:tallo R', 0.334)}${numIn('fc', 'Fracción de carbono', 0.47)}${numIn('a', 'a (potencial)', 0.1)}${numIn('b', 'b (potencial)', 2.4)}
<label class="fld"><span>Ecuación</span><select data-k="eq">${Object.entries(EQUATIONS).map(([k, e]) => `<option value="${k}">${esc(e.label)}</option>`).join('')}</select></label>
<label class="fld"><span>Zona ecológica (IPCC 2019)</span><select data-zone>${zones}</select></label>
<label class="fld"><span>Fustes (cm, separados por espacio)</span><input type="text" data-stems placeholder="opcional"></label></div><div class="panel result" data-r></div>`,
    mount(root) {
      on(root, '[data-zone]', 'change', (e, t) => { const el = root.querySelector('[data-k="rs"]'); el.value = ROOT_SHOOT[t.value].R; });
      live(root, (v) => {
        const st = (root.querySelector('[data-stems]').value.match(/[\d.,]+/g) || []).map(num).filter((x) => x > 0);
        const D = st.length ? Math.sqrt(st.reduce((a, x) => a + x * x, 0)) : v.d;
        const c = treeCarbon({ eq: v.eq, D, sD: v.sd, H: v.h, sH: v.sh, rho: v.rho, sRho: 0.05, Dbranch: v.db, sDbranch: 0.5 + 0.02 * v.db, a: v.a, b: v.b, R: v.rs, sR: 0.04, CF: v.fc, sCF: 0.0128, n: 2000 });
        const E = EQUATIONS[v.eq];
        root.querySelector('[data-r]').innerHTML = `<div class="kpis">${kpi('DAP usado', fmt(D, 1) + ' cm', st.length ? '√Σd²' : '')}${kpi('Biomasa aérea', fmt(c.agbKg, 2) + ' kg')}${kpi('Biomasa total', fmt(c.agbKg * (1 + v.rs), 2) + ' kg')}${kpi('Carbono', fmt(c.agbKg * (1 + v.rs) * v.fc, 2) + ' kg C')}${kpi('CO₂ equivalente', fmt(c.co2Kg, 2) + ' kg', `IC95 % ${fmt(c.lo95, 1)}–${fmt(c.hi95, 1)} kg`)}</div>
<p class="muted"><b>${esc(E.formula)}</b> · CO₂ = AGB·(1 + R)·FC·44/12.</p><p class="muted">Fuente: ${esc(E.source)} Error de la ecuación: ${esc(E.sigmaNote)}. R: ${esc(ROOT_SHOOT_SOURCE)} FC: ${esc(CARBON_FRACTION.source)} Densidad: ${esc(MANGO_RHO.source)}</p>
<p class="muted">Aporte a la incertidumbre: ${Object.entries(c.shares).sort((a, b) => b[1] - a[1]).map(([k, x]) => `${{ D: 'DAP', H: 'altura', rho: 'ρ', modelo: 'ecuación', R: 'R', CF: 'FC' }[k]} ${fmt0(x * 100)} %`).join(' · ')}. Monte Carlo, IPCC (2006) Vol. 1, Cap. 3, Enfoque 2.</p>`;
      });
    },
  };
}

// ---------- vuelo ----------
export async function flightTool({ pid } = {}) {
  const lots = pid ? list('lot', pid).filter((l) => JSON.parse(l.boundaryJSON || '[]').length >= 3) : [];
  return {
    title: 'Planificación de vuelo', back: pid ? `#/p/${pid}` : '#/t',
    html: `<div class="panel">${lots.length ? `<label class="fld"><span>Lote</span><select data-k="lot"><option value="">Área manual</option>${lots.map((l) => `<option value="${l.id}">${esc(l.name)} · ${fmt(l.areaHa, 2)} ha</option>`).join('')}</select></label>` : ''}${numIn('areaHa', 'Área', 3.7, 'ha')}</div>
<div class="panel"><h3>LiDAR (DJI Zenmuse L2)</h3><div class="grid3">${numIn('altura', 'Altura de vuelo', 50, 'm')}${numIn('velocidad', 'Velocidad', 5, 'm/s')}${numIn('traslape', 'Traslape lateral', 75, '%')}${numIn('fov', 'FOV horizontal', 70, '°')}${numIn('tasa', 'Tasa de puntos', 240000, 'pts/s')}<label class="row check"><input type="checkbox" data-k="cruzada" checked> Malla cruzada</label></div><div data-l class="result"></div></div>
<div class="panel"><h3>Fotogrametría (RGB)</h3><div class="grid3">${numIn('sensorMm', 'Ancho del sensor', 17.3, 'mm')}${numIn('focalMm', 'Distancia focal', 12.3, 'mm')}${numIn('imgW', 'Ancho de imagen', 5280, 'px')}${numIn('imgH', 'Alto de imagen', 3956, 'px')}${numIn('frontal', 'Traslape frontal', 80, '%')}${numIn('lateral', 'Traslape lateral', 70, '%')}</div><div data-f class="result"></div></div>
<div class="panel"><h3>Aspersión (tipo Agras)</h3><div class="grid3">${numIn('dosis', 'Volumen de aplicación', 20, 'L/ha')}${numIn('ancho', 'Ancho de aplicación', 7, 'm')}${numIn('velAplic', 'Velocidad', 5, 'm/s')}${numIn('tanque', 'Tanque', 40, 'L')}${numIn('eficiencia', 'Eficiencia de campo', 70, '%')}</div><div data-a class="result"></div></div>
<div class="panel"><h3>Modelo 3D con DJI Mini (cuadrícula + órbita)</h3><p class="muted small">Para sacar un modelo 3D de una casa, un árbol, un acopio o un talud: primero una cuadrícula de ida y vuelta con la cámara a −90° y después una órbita con la cámara inclinada. Con traslapes de 80/70 % ODM o Metashape arman la malla con textura.</p>
<div class="grid3"><label class="fld"><span>Dron</span><select data-m3="dr">${TL.MINI.map((d, i) => `<option value="${i}" ${/4 Pro/.test(d.m) ? 'selected' : ''}>${d.m}</option>`).join('')}</select></label>${numIn('h3', 'Altura de la cuadrícula', 40, 'm')}${numIn('obj3', 'Altura del objeto', 8, 'm')}${numIn('w3', 'Ancho del área', 60, 'm')}${numIn('l3', 'Largo del área', 60, 'm')}${numIn('v3', 'Velocidad', 4, 'm/s')}</div><div data-3d></div>
<div class="btns"><button class="btn" data-orb ${lots.length ? '' : 'disabled'}>KML de la órbita sobre el centro del lote</button></div></div>
<div class="btns"><button class="btn primary" data-kml ${lots.length ? '' : 'disabled'}>KML del lote + líneas de vuelo (DJI Pilot 2)</button></div><p class="muted">Las líneas son de referencia. La ruta definitiva la genera DJI Pilot 2 a partir del polígono del lote.</p>`,
    mount(root) {
      const areaIn = root.querySelector('[data-k=areaHa]');
      live(root, (v) => {
        const l = v.lot ? get(v.lot) : null; if (l) { areaIn.value = l.areaHa.toFixed(3); v.areaHa = l.areaHa; } areaIn.disabled = !!l;
        const r = flightPlan(v);
        root.querySelector('[data-l]').innerHTML = `<div class="kpis">${kpi('Franja', fmt(r.franja, 1) + ' m', '2H·tan(FOV/2)')}${kpi('Separación', fmt(r.espaciado, 1) + ' m')}${kpi('Densidad', fmt0(r.densidad) + ' pts/m²')}${kpi('Tiempo', fmt(r.minLidar, 0) + ' min', `≈ ${r.baterias} baterías (25 min)`)}</div>`;
        root.querySelector('[data-f]').innerHTML = `<div class="kpis">${kpi('GSD', fmt(r.gsd, 2) + ' cm/px')}${kpi('Huella', `${fmt(r.hw, 0)} × ${fmt(r.hh, 0)} m`)}${kpi('Fotos', fmt0(r.fotos))}</div><p class="muted">GSD = ancho del sensor·H / (focal·ancho de imagen).</p>`;
        root.querySelector('[data-a]').innerHTML = `<div class="kpis">${kpi('Caudal de bombas', fmt(r.caudal, 2) + ' L/min')}${kpi('Rendimiento', fmt(r.haH, 2) + ' ha/h')}${kpi('Mezcla total', fmt(r.litros, 0) + ' L', `${r.tanques} tanques`)}${kpi('Tiempo', fmt(r.horas, 2) + ' h')}</div><p class="muted">Caudal = volumen·ancho·velocidad·60/10 000.</p>`;
      });
      const p3 = () => { const v = vals(root), d = TL.MINI[+root.querySelector('[data-m3=dr]').value], P = TL.plan3D({ sensor: d.sensor, H: v.h3, objH: v.obj3, areaW: v.w3, areaH: v.l3, speedMs: v.v3 });
        root.querySelector('[data-3d]').innerHTML = `<div class="kpis">${kpi('GSD', fmt(P.gsdCm, 2) + ' cm/px')}${kpi('Cuadrícula', `${P.lines} líneas × ${P.perLine}`, `${fmt0(P.gridPhotos)} fotos, una cada ${fmt(P.along, 1)} m`)}${kpi('Órbita', `radio ${fmt0(P.radius)} m`, `${fmt0(P.orbitPhotos)} fotos cada ${fmt(P.stepDeg, 0)}°, cámara ${fmt0(P.tiltDeg)}°`)}${kpi('Tiempo', fmt(P.timeMin, 0) + ' min', `${P.batteries} batería${P.batteries > 1 ? 's' : ''}`)}</div>
<p class="small"><b>${d.wp ? '✅' : '⛔'} ${esc(d.m)}:</b> ${esc(d.how)}</p><p class="muted small">Separación entre líneas ${fmt(P.across, 1)} m · huella ${fmt(P.fpW, 0)} × ${fmt(P.fpH, 0)} m · intervalo de disparo ${fmt(P.intervalS, 1)} s. Sin app de misiones: vuela a mano con la cuadrícula de DJI Fly a ${fmt0(v.h3)} m y dispara por tiempo, luego la órbita con «Point of Interest».</p>`; };
      root.addEventListener('input', p3); root.addEventListener('change', p3); p3();
      on(root, '[data-orb]', 'click', () => { const v = vals(root), l = v.lot ? get(v.lot) : lots[0]; if (!l) return; const P = TL.plan3D({ sensor: TL.MINI[+root.querySelector('[data-m3=dr]').value].sensor, H: v.h3, objH: v.obj3, areaW: v.w3, areaH: v.l3 });
        const pts = TL.orbitPoints(l.centerLat, l.centerLon, P.radius, P.stepDeg); download(`orbita_${l.name.replace(/\s+/g, '_')}.kml`, kml(`Órbita ${l.name}`, pts.map((q, i) => ({ name: `Foto ${i + 1} · rumbo ${Math.round(q.heading)}°`, lat: q.lat, lon: q.lon })), [], [{ name: 'Órbita', pts: [...pts, pts[0]] }]), 'application/vnd.google-earth.kml+xml'); });
      on(root, '[data-kml]', 'click', () => {
        const v = vals(root), l = v.lot ? get(v.lot) : lots[0]; if (!l) return;
        const pts = JSON.parse(l.boundaryJSON).map(([lat, lon]) => ({ lat, lon })); const r = flightPlan({ ...v, areaHa: l.areaHa });
        const lines = flightLines(pts, r.espaciado).map((seg, i) => ({ name: `Línea ${i + 1}`, pts: seg }));
        download(`vuelo_${l.name.replace(/\s+/g, '_')}.kml`, kml(`Vuelo ${l.name}`, [], [{ name: l.name, pts, props: { area_ha: l.areaHa.toFixed(3) } }], lines), 'application/vnd.google-earth.kml+xml');
      });
    },
  };
}
/** Líneas paralelas E-O recortadas al polígono (proyección local). */
function flightLines(pts, sp) {
  const lat0 = pts.reduce((a, p) => a + p.lat, 0) / pts.length, lon0 = pts.reduce((a, p) => a + p.lon, 0) / pts.length, k = Math.cos(lat0 * Math.PI / 180), R = 6371008.8 * Math.PI / 180;
  const xy = pts.map((p) => [(p.lon - lon0) * R * k, (p.lat - lat0) * R]), ys = xy.map((p) => p[1]);
  const out = []; let flip = false;
  for (let y = Math.min(...ys) + sp / 2; y < Math.max(...ys); y += sp) {
    const xs = [];
    for (let i = 0; i < xy.length; i++) { const [x1, y1] = xy[i], [x2, y2] = xy[(i + 1) % xy.length]; if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) xs.push(x1 + (y - y1) / (y2 - y1) * (x2 - x1)); }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) { let seg = [[xs[i], y], [xs[i + 1], y]]; if (flip) seg = seg.reverse(); out.push(seg.map(([x, yy]) => ({ lat: lat0 + yy / R, lon: lon0 + x / (R * k) }))); }
    flip = !flip;
  }
  return out;
}

// ---------- canal ----------
export async function channelTool() {
  return {
    title: 'Canal trapezoidal', back: '#/t',
    html: `<div class="panel grid3">${numIn('b', 'Base b', 0.5, 'm')}${numIn('z', 'Talud z (H:V)', 1)}${numIn('y', 'Tirante y', 0.3, 'm')}${numIn('S', 'Pendiente S', 0.001, 'm/m')}${numIn('n', 'n de Manning', 0.025)}${numIn('Q', 'Caudal de diseño (para tirante normal)', 100, 'L/s')}${numIn('bl', 'Borde libre', 0.15, 'm')}</div>
<div class="panel result" data-r></div><p class="muted">n típicos: ${MANNING_N.map(([k, v]) => `${k} ${v}`).join(' · ')}</p>`,
    mount(root) {
      live(root, (v) => {
        const t = Hydraulics.trapezoid(v.b, v.z, v.y), R = t.area / t.wettedPerimeter, Q = Hydraulics.manning(t.area, R, v.S, v.n), V = Q / t.area, Fr = Hydraulics.froude(V, t.area, t.topWidth);
        const yn = Hydraulics.normalDepth(v.Q / 1000, v.b, v.z, v.S, v.n), tn = Hydraulics.trapezoid(v.b, v.z, yn), Vn = v.Q / 1000 / tn.area;
        root.querySelector('[data-r]').innerHTML = `<h3>Con el tirante dado</h3><div class="kpis">${kpi('Área', fmt(t.area, 4) + ' m²')}${kpi('Perímetro mojado', fmt(t.wettedPerimeter, 3) + ' m')}${kpi('Radio hidráulico', fmt(R, 4) + ' m')}${kpi('Caudal', fmt(Q * 1000, 1) + ' L/s')}${kpi('Velocidad', fmt(V, 2) + ' m/s')}${kpi('Froude', fmt(Fr, 2), Fr < 1 ? 'subcrítico' : 'supercrítico')}</div>
<h3>Tirante normal para Q = ${fmt(v.Q, 1)} L/s</h3><div class="kpis">${kpi('yn', fmt(yn, 3) + ' m')}${kpi('Velocidad', fmt(Vn, 2) + ' m/s')}${kpi('Profundidad total', fmt(yn + v.bl, 2) + ' m', 'con borde libre')}${kpi('Ancho superior', fmt(v.b + 2 * v.z * (yn + v.bl), 2) + ' m')}</div>
<p class="muted">Manning SI: Q = (1/n)·A·R^(2/3)·S^(1/2); A = (b + z·y)·y; P = b + 2y·√(1 + z²); tirante normal por bisección.</p>`;
      });
    },
  };
}

// ---------- riego por goteo ----------
export async function dripTool() {
  return {
    title: 'Riego por goteo', back: '#/t',
    html: `<div class="panel grid3">${numIn('et0', 'ET₀', 4.5, 'mm/día')}${numIn('kc', 'Kc', 0.8)}${numIn('kr', 'Factor de cobertura Kr', 0.7)}${numIn('ef', 'Eficiencia', 90, '%')}${numIn('dp', 'Distancia entre plantas', 8, 'm')}${numIn('dh', 'Distancia entre hileras', 8, 'm')}${numIn('ng', 'Goteros por planta', 4)}${numIn('qg', 'Caudal por gotero', 4, 'L/h')}${numIn('area', 'Área', 1, 'ha')}</div><div class="panel result" data-r></div>`,
    mount(root) {
      live(root, (v) => {
        const etc = v.et0 * v.kc * v.kr, bruta = etc / (v.ef / 100), lPlanta = bruta * v.dp * v.dh, t = lPlanta / (v.ng * v.qg), plantas = v.area * 1e4 / (v.dp * v.dh), Qs = plantas * v.ng * v.qg / 3600;
        root.querySelector('[data-r]').innerHTML = `<div class="kpis">${kpi('ETc localizada', fmt(etc, 2) + ' mm/día', 'ET₀·Kc·Kr')}${kpi('Lámina bruta', fmt(bruta, 2) + ' mm/día')}${kpi('Agua por planta', fmt(lPlanta, 1) + ' L/día')}${kpi('Tiempo de riego', `${Math.floor(t)} h ${Math.round((t % 1) * 60)} min`, 'por día')}${kpi('Plantas', fmt0(plantas))}${kpi('Caudal del sistema', fmt(Qs, 2) + ' L/s', 'si riega todo a la vez')}${kpi('Volumen diario', fmt(lPlanta * plantas / 1000, 1) + ' m³')}</div><p class="muted">FAO-56 y Keller (riego localizado). Kr ≈ fracción de suelo sombreada (máx. 1).</p>`;
      });
    },
  };
}

// ---------- requerimiento de riego (ETc), igual que la app nativa ----------
export async function etcTool() {
  const { CROPS } = await import('./core.js');
  return {
    title: 'Requerimiento de riego', back: '#/t',
    html: `<div class="panel grid3"><label class="fld"><span>Cultivo</span><select data-crop>${CROPS.map((c) => `<option value="${c.kc}">${esc(c.name)} (Kc ${c.kc})</option>`).join('')}</select></label>${numIn('et0', 'ET₀', 4, 'mm/día')}${numIn('kc', 'Kc', CROPS[0].kc)}${numIn('rain', 'Lluvia', 0, 'mm/día')}${numIn('ef', 'Eficiencia del sistema', 0.9)}${numIn('area', 'Área', 1, 'ha')}${numIn('h', 'Horas de riego por día', 8, 'h')}</div><div class="panel result" data-r></div>`,
    mount(root) {
      root.querySelector('[data-crop]').addEventListener('change', (e) => { root.querySelector('[data-k=kc]').value = e.target.value; root.dispatchEvent(new Event('input')); });
      live(root, (v) => {
        const etc = v.et0 * v.kc, net = Math.max(0, etc - 0.8 * v.rain), gross = v.ef > 0 ? net / v.ef : 0, vol = gross * v.area * 10;
        root.querySelector('[data-r]').innerHTML = `<div class="kpis">${kpi('ETc = Kc·ET₀', fmt(etc, 2) + ' mm/día')}${kpi('Lámina neta', fmt(net, 2) + ' mm/día')}${kpi('Lámina bruta', fmt(gross, 2) + ' mm/día')}${kpi('Volumen diario', fmt(vol, 1) + ' m³/día')}${kpi('Caudal requerido', fmt(v.h > 0 ? vol * 1000 / (v.h * 3600) : 0, 2) + ' L/s')}</div><p class="muted">1 mm sobre 1 ha = 10 m³. Lluvia efectiva ≈ 80 % de la lluvia diaria. Kc referencial FAO-56 (Allen et al., 1998); ajústalo por etapa.</p>`;
      });
    },
  };
}

// ---------- densidad de siembra, igual que la app nativa ----------
export async function densityTool() {
  return {
    title: 'Densidad de siembra', back: '#/t',
    html: `<div class="panel grid3">${numIn('row', 'Distancia entre surcos', 8, 'm')}${numIn('pl', 'Distancia entre plantas', 8, 'm')}${numIn('area', 'Área', 1, 'ha')}<label class="fld"><span>Arreglo</span><select data-k="tri"><option value="0">Cuadro / rectángulo</option><option value="1">Tresbolillo (triángulo)</option></select></label></div><div class="panel result" data-r></div>`,
    mount(root) {
      live(root, (v) => {
        const tri = v.tri === '1', ha = tri ? (v.pl > 0 ? 1e4 / (0.866025 * v.pl * v.pl) : 0) : (v.row * v.pl > 0 ? 1e4 / (v.row * v.pl) : 0);
        root.querySelector('[data-r]').innerHTML = `<div class="kpis">${kpi('Plantas por hectárea', fmt0(ha))}${kpi('Plantas en el área', fmt0(ha * v.area))}</div><p class="muted">${tri ? 'Tresbolillo: 10 000 / (0,866·d²); usa solo la distancia entre plantas.' : 'Cuadro: 10 000 / (surcos × plantas).'}</p>`;
      });
    },
  };
}

// ---------- calibración de aspersora ----------
export async function calibTool() {
  return {
    title: 'Calibración de aspersora', back: '#/t',
    html: `<div class="panel"><p class="muted">Método del área conocida: aplica agua limpia en un área medida a tu paso normal y mide lo que se gastó.</p><div class="grid3">${numIn('largo', 'Largo del área de prueba', 25, 'm')}${numIn('ancho', 'Ancho de franja', 1, 'm')}${numIn('gasto', 'Agua gastada', 0.6, 'L')}${numIn('tanque', 'Capacidad del tanque', 20, 'L')}${numIn('dosis', 'Dosis del producto', 1.5, 'L o kg/ha')}${numIn('area', 'Área a aplicar', 1, 'ha')}</div></div><div class="panel result" data-r></div>`,
    mount(root) {
      live(root, (v) => {
        const a = v.largo * v.ancho, vol = v.gasto * 1e4 / a, haTanque = v.tanque / vol, prodTanque = v.dosis * haTanque;
        root.querySelector('[data-r]').innerHTML = `<div class="kpis">${kpi('Volumen de aplicación', fmt(vol, 0) + ' L/ha')}${kpi('Área por tanque', fmt(haTanque * 1e4, 0) + ' m²')}${kpi('Producto por tanque', fmt(prodTanque * 1000, 0) + ' mL o g')}${kpi('Tanques para el área', fmt(Math.ceil(v.area / haTanque), 0))}${kpi('Producto total', fmt(v.dosis * v.area, 2) + ' L o kg')}</div><p class="muted">Volumen (L/ha) = gasto·10 000 / área de prueba. Respeta la etiqueta del producto y el periodo de carencia.</p>`;
      });
    },
  };
}

// ---------- índices RGB ----------
export async function rgbTool() {
  return {
    title: 'Índices RGB', back: '#/t',
    html: `<div class="panel"><button class="btn primary" data-p>📷 Tomar o elegir foto</button><p class="muted">Cobertura del dosel (criterio tipo Canopeo), ExG, VARI y GLI. Compara lotes o fechas tomadas con la misma luz y altura. No es NDVI.</p></div><div data-r></div>`,
    mount(root) {
      on(root, '[data-p]', 'click', async () => {
        const [f] = await pickFiles('image/*'); if (!f) return;
        const img = await createImageBitmap(f), sc = Math.min(1, 480 / Math.max(img.width, img.height));
        const cv = document.createElement('canvas'); cv.width = Math.round(img.width * sc); cv.height = Math.round(img.height * sc); const cx = cv.getContext('2d'); cx.drawImage(img, 0, 0, cv.width, cv.height);
        const src = cv.toDataURL('image/jpeg', 0.8), r = rgbIndices(cx.getImageData(0, 0, cv.width, cv.height)); cx.putImageData(r.mask, 0, 0);
        root.querySelector('[data-r]').innerHTML = `<div class="kpis">${kpi('Cobertura', fmt(r.canopyCoverPct, 1) + ' %')}${kpi('ExG', fmt(r.exg, 3))}${kpi('VARI', fmt(r.vari, 3))}${kpi('GLI', fmt(r.gli, 3))}${kpi('Clase', r.greenClass)}</div><div class="photo"><img src="${src}"><img src="${cv.toDataURL()}"></div>`;
      });
    },
  };
}

export async function sampleTool() {
  return {
    title: 'Tamaño de muestra', back: '#/t',
    html: `<div class="panel grid3">${numIn('N', 'Población N', 400)}<label class="fld"><span>Confianza</span><select data-k="z"><option value="1.645">90 % (Z = 1,645)</option><option value="1.96">95 % (Z = 1,96)</option><option value="2.576">99 % (Z = 2,576)</option></select></label>${numIn('e', 'Error e', 0.10)}${numIn('p', 'Proporción p', 0.5)}</div><div class="panel result" data-r></div>`,
    mount(root) { live(root, (v) => { const r = sampleSize(v.N, +v.z, v.e, v.p); root.querySelector('[data-r]').innerHTML = `<p>n = N·Z²·p·q / [e²·(N − 1) + Z²·p·q] = <b>${fmt(r.raw, 2)}</b> → redondeado a la decena: <b>${r.n}</b> (${fmt(r.n / v.N * 100, 1)} % de la población).</p>`; }); },
  };
}

export async function coordsTool() {
  return {
    title: 'Coordenadas EPSG 9377', back: '#/t',
    html: `<div class="panel grid3">${numIn('lat', 'Latitud', 2.9273, '°')}${numIn('lon', 'Longitud', -75.2819, '°')}</div><button class="btn" data-g>📡 Usar mi GPS</button><div class="panel result" data-r></div>
<p class="muted">MAGNA-SIRGAS / Origen-Nacional: Transversa de Mercator, elipsoide GRS80, origen 4° N, 73° O, k₀ = 0,9992, falso Este 5 000 000 m, falso Norte 2 000 000 m (Resolución IGAC 471 de 2020). Para levantamientos oficiales usa la herramienta MAGNA-Pro del IGAC o el GNSS.</p>`,
    mount(root) {
      live(root, (v) => { const c = toOrigenNacional(v.lat, v.lon); root.querySelector('[data-r]').innerHTML = `<div class="kpis">${kpi('Este (X)', fmt(c.x, 3) + ' m')}${kpi('Norte (Y)', fmt(c.y, 3) + ' m')}</div>`; });
      on(root, '[data-g]', 'click', async () => { try { const { getGPS } = await import('./core.js'); const g = await getGPS(); root.querySelector('[data-k=lat]').value = g.lat.toFixed(7); root.querySelector('[data-k=lon]').value = g.lon.toFixed(7); root.dispatchEvent(new Event('input')); } catch (e) { toast(e.message); } });
    },
  };
}

// ---------- visor de nubes ----------
export async function viewerView({ id } = {}) {
  const rec = id ? get(id) : null;
  return {
    title: rec ? rec.name || 'Nube de puntos' : 'Visor de nubes', back: rec ? `#/p/${rec.projectID}/l/scan` : '#/t', full: true,
    html: `<div class="viewer" data-v>${rec ? '<p class="muted center">Cargando nube…</p>' : `<div class="center"><button class="btn primary" data-open>Abrir archivo LAS o PLY</button><p class="muted">Abre nubes de DJI Terra, del análisis en R (clasificadas) o del escáner del iPhone. LAZ comprimido: conviértelo a LAS primero.</p></div>`}</div>
<div class="vbar" data-bar hidden><select data-mode><option value="altura">Color: altura</option><option value="clase">Color: clase</option><option value="rgb">Color: RGB</option><option value="intensidad">Color: intensidad</option></select><input type="range" min="1" max="8" value="2" data-size title="Tamaño de punto"><button class="btn" data-top>Vista superior</button><button class="btn" data-clr>Borrar medida</button></div>
<div class="vinfo" data-info></div>`,
    async mount(root) {
      let v; const el = root.querySelector('[data-v]'), info = root.querySelector('[data-info]');
      const show = async (buf, name, file) => {
        try {
          const c = name.toLowerCase().endsWith('.ply') ? parsePLY(buf) : parseLAS(buf);
          v?.destroy(); let last = null;
          v = await mountViewer(el, c, (p) => {
            if (last) { const d = Math.hypot(p.x - last.x, p.y - last.y), dz = p.z - last.z; info.innerHTML = `Distancia horizontal: <b>${fmt(d, 2)} m</b> · Δz: <b>${fmt(dz, 2)} m</b> · 3D: <b>${fmt(Math.hypot(d, dz), 2)} m</b>`; last = null; }
            else { info.innerHTML = `Punto: X ${fmt(p.x, 3)} · Y ${fmt(p.y, 3)} · Z ${fmt(p.z, 3)} · toca otro punto para medir`; last = p; }
          });
          const s = v.stats;
          root.querySelector('[data-bar]').hidden = false;
          root.querySelector('[data-mode]').value = v.mode;
          info.innerHTML = `${fmt0(c.total)} puntos${c.count < c.total ? ` (se muestran ${fmt0(c.count)})` : ''} · ${c.version}${c.format != null ? ' formato ' + c.format : ''} · Z ${fmt(s.zmin, 2)}–${fmt(s.zmax, 2)} m · ${s.area > 0 ? `densidad ≈ ${fmt(s.density, 1)} pts/m²` : ''}${Object.keys(s.classes).length > 1 ? ' · ' + Object.entries(s.classes).map(([k, n]) => `${CLASS_NAMES[k] || 'Clase ' + k}: ${fmt(n / c.count * 100, 1)} %`).join(' · ') : ''}<br><span class="muted">Arrastra para girar, pellizca o usa la rueda para acercar. Toca dos puntos para medir.</span>`;
          if (file && !rec) {
            const pid = kv.get('lastProject');
            if (pid && get(pid)) { const r = defaults('scan', pid); r.name = name.replace(/\.[^.]+$/, ''); r.fileName = `${r.id}_${name}`; r.pointCount = c.total; r.scanKind = name.toLowerCase().endsWith('.ply') ? 'malla' : 'nube'; await save(r); uploadFile(r.fileName, file).then(() => toast('Nube guardada en el proyecto')).catch((e) => toast(e.message, 5000)); }
          } else if (rec && !rec.pointCount) { rec.pointCount = c.total; save(rec); }
        } catch (e) { el.innerHTML = `<p class="red center">${esc(e.message)}</p>`; }
      };
      if (rec) { try { const b = await loadFile(rec.fileName); show(await b.arrayBuffer(), rec.fileName); } catch (e) { el.innerHTML = `<p class="red center">${esc(e.message)}. Si la nube se hizo en el iPhone y pesa más de 48 MB, solo está en el teléfono.</p>`; } }
      on(root, '[data-open]', 'click', async () => { const [f] = await pickFiles('.las,.ply,.laz'); if (!f) return; el.innerHTML = '<p class="muted center">Leyendo archivo…</p>'; show(await f.arrayBuffer(), f.name, f); });
      on(root, '[data-mode]', 'change', (e, t) => v?.color(t.value));
      on(root, '[data-size]', 'input', (e, t) => v?.setSize(+t.value));
      on(root, '[data-top]', 'click', () => v?.top());
      on(root, '[data-clr]', 'click', () => { v?.clearMarks(); info.innerHTML = ''; });
      return () => v?.destroy();
    },
  };
}
