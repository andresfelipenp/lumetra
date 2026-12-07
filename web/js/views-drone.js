// Fotos de dron, celular o PC → vuelos ordenados, mapa rápido en el teléfono (sin señal), índices, IA y
// procesamiento tipo Metashape en la nube (OpenDroneMap en GitHub Actions). Sirve con cualquier marca;
// con DJI aprovecha todo el XMP (alturas, gimbal, RTK, MRK, multiespectral, térmica, telémetro).
import { esc, fmt, fmt0, toast, list, get, save, remove, defaults, kv, putFile, getFile, dateTimeStr, download, getGPS } from './core.js';
import { kpi, empty, on, modal, confirmBox, lineChart } from './ui.js';
import { makeMap, locateControl } from './maps.js';
import { uploadFile, loadFile } from './cloud.js';
import { rgbIndices } from './calc.js';
import { geojson, ptFeature, polyFeature } from './gis.js';
import { lotAt } from './views-agro.js';
import * as D from './drone.js';
import * as TL from './telemetria.js';
import { computeTrack } from './views-field.js';

const REPO = 'andresfelipenp/lumetra';
const ODM_URL = `https://github.com/${REPO}/actions/workflows/fotogrametria-odm.yml`;
const KIND_L = { rgb: '📷 RGB', termica: '🌡️ Térmica', multiespectral: '🌈 Multiespectral', zoom: '🔭 Zoom' };
const DEV_L = { dron: '🚁 Dron', celular: '📱 Celular', camara: '📸 Cámara', desconocido: '🖼️ Imagen' };
const IMG = /\.(jpe?g|tiff?|heic|heif|dng|png)$/i;

// Archivos originales de esta sesión (no se guardan enteros en el teléfono: pesan GB).
const session = { files: new Map(), flights: [], misc: null };
const fkey = (m) => `${m.name}|${m.size}`;
export const originals = (flight) => (flight.photosArr || []).map((p) => session.files.get(`${p.name}|${p.size}`)).filter(Boolean);

/** Archivos que llegan por «Compartir» (Android/PC) o desde la app nativa. */
export async function takeShared() {
  try {
    const c = await caches.open('lumetra-compartido'), ks = await c.keys(), files = [];
    for (const k of ks) { const r = await c.match(k); const b = await r.blob(); files.push(new File([b], decodeURIComponent(k.url.split('/').pop()), { type: b.type })); await c.delete(k); }
    return files;
  } catch { return []; }
}
window.lumetraDroneFiles = (files) => {
  session.incoming = [...files];
  const ps = list('project'), pid = ps.find((p) => p.id === kv.get('lastProject'))?.id || ps.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))[0]?.id;
  if (pid) { const to = `#/p/${pid}/dron`; if (location.hash === to) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = to; }
  else { toast('Crea o elige un proyecto: las fotos compartidas se importan al abrir «Fotos de dron».', 6000); location.hash = '#/proyectos'; }
};

const time = (t) => (t ? new Date(t).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' }) : 'sin hora');
const dur = (s) => (s ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : '—');
const pc = (v) => (v === undefined ? '—' : fmt0(v) + ' %');
const flightName = (f) => `${DEV_L[f.device] || ''} ${f.model || f.make || 'Fotos'} · ${time(f.start)}`;

// ======================================================================
// Pantalla principal: importar y lista de vuelos
// ======================================================================
export async function droneHome({ pid }) {
  const flights = list('flight', pid).sort((a, b) => (b.startAt || '').localeCompare(a.startAt || ''));
  const ios = /iPhone|iPad/.test(navigator.userAgent);
  return {
    title: '📸 Fotos de dron y cámara', back: `#/p/${pid}`,
    html: `<p class="muted">Sube las fotos como vengan (desordenadas, de varios vuelos, del dron, del celular o del PC). La app las ordena por equipo, hora y GPS, lee todos los metadatos (altura, coordenadas, gimbal, RTK, cámara, bandas) y arma el mapa. Todo funciona sin señal y se sincroniza al volver la red.</p>
<div class="panel drop" data-drop>
<div class="toolbar">
<label class="btn primary">📷 Tomar foto<input type="file" accept="image/*" capture="environment" multiple data-in hidden></label>
<label class="btn">🖼️ Fotos del celular<input type="file" accept="image/*,.heic,.heif,.dng" multiple data-in hidden></label>
<label class="btn">📁 Archivos DJI y otros<input type="file" multiple data-in hidden></label>
${ios ? '' : '<label class="btn">🗂️ Carpeta completa<input type="file" webkitdirectory multiple data-in hidden></label>'}
</div>
<p class="muted small">Acepta JPG, HEIC, DNG, TIF multiespectral, térmicas R-JPEG, .MRK (RTK/PPK), .SRT + .MP4 de video, .KMZ/.KML de misiones, .OBS/.NAV/.BIN (RINEX/PPK) y .ZIP con todo adentro.${ios ? ' En el iPhone: en «Archivos DJI» elige la carpeta del dron desde la app Archivos o la tarjeta SD con el adaptador.' : ' En el PC también puedes arrastrar la tarjeta SD o la carpeta DCIM aquí.'}</p>
</div>
<div data-proc></div>
<h3 class="sec">Vuelos y lotes de fotos guardados</h3>
<div class="list">${flights.map((f) => `<a class="item" href="#/p/${pid}/dron/${f.id}"><b>${esc(f.name)}</b><small>${fmt0(f.photoCount)} fotos · ${f.areaHa ? fmt(f.areaHa, 2) + ' ha · ' : ''}${f.altM ? 'h ' + fmt0(f.altM) + ' m · ' : ''}${f.gsdCm ? 'GSD ' + fmt(f.gsdCm, 1) + ' cm · ' : ''}${esc((f.kinds || '').split(',').map((k) => KIND_L[k] || k).join(' '))}${f.odmStatus ? ' · ODM: ' + esc(f.odmStatus) : ''}</small></a>`).join('') || empty('Aún no hay fotos importadas.')}</div>
<details class="panel"><summary><b>Conectar el dron o la cuenta DJI</b></summary>${connectHelp()}</details>`,
    mount(root) {
      const proc = root.querySelector('[data-proc]');
      const run = (files) => importFiles(pid, files, proc);
      root.addEventListener('change', (e) => { if (e.target.matches('[data-in]') && e.target.files?.length) { run([...e.target.files]); e.target.value = ''; } });
      const dz = root.querySelector('[data-drop]');
      dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('on'); });
      dz.addEventListener('dragleave', () => dz.classList.remove('on'));
      dz.addEventListener('drop', async (e) => { e.preventDefault(); dz.classList.remove('on'); run(await D.filesFromDrop(e.dataTransfer)); });
      if (session.incoming?.length) { const f = session.incoming; session.incoming = null; run(f); }
      else takeShared().then((f) => f.length && run(f));
    },
  };
}

/** Qué conexión directa permite DJI según el equipo (resumen honesto). */
function connectHelp() {
  return `<table class="tbl small"><tr><th>Equipo</th><th>Cómo llegan las fotos a Lumetra</th></tr>
<tr><td>Cualquier dron o cámara (DJI Mini, Air, Mavic, Avata, Phantom, Inspire, Autel, Parrot, celular)</td><td>Importar aquí: fotos, carpeta o ZIP. En Android y PC con la app instalada: <b>Compartir → Lumetra</b> desde la galería o DJI Fly.</td></tr>
<tr><td>DJI Fly en el celular (Mini/Air/Mavic con RC-N1/N2)</td><td>Descarga las fotos a la galería del celular (Álbum → descargar) y compártelas o súbelas aquí. Las originales de la tarjeta SD traen más datos que las del álbum.</td></tr>
<tr><td>Controles con pantalla (DJI RC, RC 2, RC Pro)</td><td>Pasa las fotos por cable USB-C o la tarjeta SD al PC/celular. No permiten instalar apps ajenas (salvo RC Pro y RC Plus con Android abierto).</td></tr>
<tr><td>Empresariales con DJI Pilot 2 (Matrice 4, M30, M350/M300, Mavic 3 Enterprise/Multispectral) y Dock</td><td>DJI Cloud API: Pilot 2 sube cada foto sola a la nube de Lumetra al tomarla. Requiere licencia de desarrollador DJI (gratis) y un servidor MQTT; queda como fase 2.</td></tr>
<tr><td>Transmisión en vivo con SDK</td><td>DJI Mobile SDK v5 solo existe para Android (DJI dejó iOS en 2023): no es posible en el iPhone.</td></tr>
<tr><td>«Iniciar sesión con DJI»</td><td>DJI no ofrece inicio de sesión ni API de fotos para apps de terceros; la cuenta DJI/SkyPixel no se puede conectar.</td></tr></table>`;
}

// ======================================================================
// Importación: leer, ordenar, revisar y guardar
// ======================================================================
async function importFiles(pid, files, out) {
  const step = (s) => (out.innerHTML = `<div class="panel"><p class="muted">⏳ ${esc(s)}</p></div>`);
  try {
    files = await D.expandFiles(files, step);
    const misc = { mrk: [], srt: [], video: [], mission: [], ppk: [], other: [] };
    const imgs = [];
    for (const f of files) {
      const n = f.name;
      if (IMG.test(n)) imgs.push(f);
      else if (/\.mrk$/i.test(n)) misc.mrk.push(f);
      else if (/\.srt$/i.test(n)) misc.srt.push(f);
      else if (/\.(mp4|mov)$/i.test(n)) misc.video.push(f);
      else if (/\.(kmz|kml|wpml)$/i.test(n)) misc.mission.push(f);
      else if (/\.(obs|nav|rnx|\d\do|\d\dn|\d\dg|bin|ubx)$/i.test(n)) misc.ppk.push(f);
      else misc.other.push(f);
    }
    const metas = [];
    for (let i = 0; i < imgs.length; i++) {
      if (i % 10 === 0) step(`Leyendo metadatos ${i + 1} de ${imgs.length}…`);
      try { const m = await D.readMeta(imgs[i]); metas.push(m); session.files.set(fkey(m), imgs[i]); } catch (e) { console.warn(imgs[i].name, e); }
    }
    // video + SRT → fotos
    for (const v of misc.video) {
      const s = misc.srt.find((x) => x.name.replace(/\.\w+$/, '').toUpperCase() === v.name.replace(/\.\w+$/, '').toUpperCase());
      if (!s) continue;
      const srt = D.parseSRT(await s.text()); if (!srt.length) continue;
      const every = Math.max(1, Math.round(+(prompt(`Video ${v.name}: ¿cada cuántos segundos saco una foto para el mapa? (con 70 % de traslape a 5 m/s y 60 m de altura ≈ 3 s)`, '3') || 0)));
      if (!every) continue;
      const fr = await D.framesFromVideo(v, srt, { every, onStep: step });
      fr.forEach(({ file, meta }) => { metas.push(meta); session.files.set(fkey(meta), file); });
    }
    const flights = D.organize(metas);
    // MRK → posiciones RTK/PPK por foto
    const notes = [];
    for (const f of misc.mrk) {
      const rows = D.parseMRK(await f.text()), fl = D.matchMRK(flights, rows);
      if (fl) { const n = D.applyMRK(fl, rows); Object.assign(fl, D.summarize(fl.photos)); fl.mrk = f.name; notes.push(`${f.name}: ${n} posiciones RTK/PPK aplicadas al vuelo ${fl.n} (${rows.filter((r) => r.q === 50).length} con solución fija).`); }
      else notes.push(`${f.name}: no encontré el vuelo al que pertenece.`);
    }
    const missions = [];
    for (const f of misc.mission) { try { missions.push(await D.parseMission(f)); } catch (e) { notes.push(`${f.name}: ${e.message}`); } }
    if (misc.ppk.length) notes.push(`${misc.ppk.length} archivo(s) de PPK/RINEX (${misc.ppk.map((f) => f.name).slice(0, 3).join(', ')}…): quedan con el vuelo. El post-proceso PPK necesita además el RINEX de una base (IGAC/estación propia) y se corre en la nube; si tu dron tenía RTK fijo, el MRK ya basta.`);
    if (misc.srt.length && !misc.video.length) for (const s of misc.srt) { const srt = D.parseSRT(await s.text()); if (srt.length) missions.push({ name: s.name + ' (ruta del video)', polygons: [], points: [], lines: [srt.map((r) => ({ lat: r.lat, lon: r.lon, h: r.relAlt }))], params: { 'Altura relativa media (m)': fmt(srt.reduce((a, r) => a + (r.relAlt || 0), 0) / srt.length, 1) } }); }
    if (misc.other.length) notes.push(`Ignorados: ${misc.other.slice(0, 5).map((f) => f.name).join(', ')}${misc.other.length > 5 ? '…' : ''}`);
    session.flights = flights; session.misc = { ...misc, missions, notes };
    review(pid, out);
  } catch (e) { console.error(e); out.innerHTML = `<div class="panel"><p class="red">${esc(e.message)}</p></div>`; }
}

function review(pid, out) {
  const { flights, misc } = session;
  if (!flights.length && !misc.missions.length) { out.innerHTML = `<div class="panel"><p class="orange">No encontré fotos ni misiones en lo que elegiste.</p>${misc.notes.map((n) => `<p class="muted">${esc(n)}</p>`).join('')}</div>`; return; }
  out.innerHTML = `<div class="panel"><h3>Encontré ${flights.length} vuelo(s) o grupo(s) de fotos${misc.missions.length ? ` y ${misc.missions.length} misión(es)` : ''}</h3>
${misc.notes.map((n) => `<p class="muted">• ${esc(n)}</p>`).join('')}
<div class="map" data-rmap style="height:260px"></div>
<div class="list">${flights.map((f, i) => `<label class="item check"><input type="checkbox" data-f="${i}" checked> <span><b>${f.n}. ${esc(flightName(f))}</b><small>${fmt0(f.photos.length)} fotos · ${dur(f.durationS)}${f.areaHa ? ' · ' + fmt(f.areaHa, 2) + ' ha' : ''}${f.altM ? ' · h ' + fmt0(f.altM) + ' m' : ''}${f.gsdCm ? ' · GSD ' + fmt(f.gsdCm, 1) + ' cm' : ''} · ${f.kinds.map((k) => KIND_L[k]).join(' ')}${f.bands.length ? ' (' + f.bands.join(', ') + ')' : ''}${f.overlapFront !== undefined ? ` · traslape ${pc(f.overlapFront)}/${pc(f.overlapSide)}` : ''}${f.rtkFixPct !== undefined ? ` · RTK fijo ${pc(f.rtkFixPct)}` : ''}${f.mrk ? ' · MRK ✅' : ''}</small>${f.warnings.map((w) => `<small class="orange">⚠️ ${esc(w)}</small>`).join('')}</span></label>`).join('')}</div>
${misc.missions.map((m, i) => `<div class="item"><b>🗺️ ${esc(m.name)}</b><small>${m.polygons.length} polígono(s), ${m.points.length} punto(s) de paso · ${Object.entries(m.params).map(([k, v]) => `${esc(k)}: ${esc(v)}`).join(' · ')}</small>${m.polygons.length ? `<button class="btn small" data-lot="${i}">Crear lote con el polígono</button>` : ''}</div>`).join('')}
${flights.some((f) => f.noGps) ? '<p class="muted">Las fotos sin GPS se ubican después tocando el mapa del vuelo, o con el GPS del teléfono si son de hoy.</p>' : ''}
<label class="row check small"><input type="checkbox" data-auto ${kv.get('dronAuto', true) ? 'checked' : ''}> Guardar y armar la telemetría solo, apenas cargo las fotos</label>
<div class="btns"><button class="btn primary" data-save>Guardar y armar los mapas</button></div></div>`;
  const map = makeMap(out.querySelector('[data-rmap]')); const all = [];
  const COL = ['#ffd60a', '#0a84ff', '#ff375f', '#30d158', '#bf5af2', '#ff9f0a', '#64d2ff'];
  flights.forEach((f, i) => {
    const pts = f.photos.filter((p) => p.lat).map((p) => [p.lat, p.lon]); all.push(...pts);
    if (pts.length > 1) L.polyline(pts, { color: COL[i % COL.length], weight: 2 }).addTo(map);
    pts.forEach((p) => L.circleMarker(p, { radius: 3, color: COL[i % COL.length], weight: 1, fillOpacity: 0.9 }).addTo(map));
    if (f.hull?.length > 2) L.polygon(f.hull, { color: COL[i % COL.length], weight: 1, fillOpacity: 0.08 }).bindTooltip(`Vuelo ${f.n}`).addTo(map);
  });
  misc.missions.forEach((m) => { m.polygons.forEach((p) => { L.polygon(p.map((q) => [q.lat, q.lon]), { color: '#fff', dashArray: '5 4', weight: 2, fillOpacity: 0 }).addTo(map); all.push(...p.map((q) => [q.lat, q.lon])); }); m.lines.forEach((l) => { L.polyline(l.map((q) => [q.lat, q.lon]), { color: '#fff', weight: 1, dashArray: '2 4' }).addTo(map); all.push(...l.map((q) => [q.lat, q.lon])); }); });
  if (all.length) map.fitBounds(all, { maxZoom: 18, padding: [20, 20] });
  on(out, '[data-lot]', 'click', async (e, t) => {
    const m = misc.missions[+t.dataset.lot], p = m.polygons[0];
    const r = Object.assign(defaults('lot', pid), { name: m.name.slice(0, 40), boundaryJSON: JSON.stringify(p.map((q) => [q.lat, q.lon])) });
    await save(r); t.disabled = true; t.textContent = '✅ Lote creado'; toast('Lote creado con el polígono de la misión');
  });
  on(out, '[data-save]', 'click', async (e, b) => {
    b.disabled = true;
    const sel = [...out.querySelectorAll('[data-f]:checked')].map((c) => flights[+c.dataset.f]);
    let last = null;
    for (const f of sel) last = await saveFlight(pid, f, misc, (s) => (b.textContent = s));
    toast(`${sel.length} vuelo(s) guardado(s)`);
    const to = sel.length === 1 ? `#/p/${pid}/dron/${last.id}` : `#/p/${pid}/dron`;
    if (location.hash === to) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = to;
  });
  out.addEventListener('change', (e) => { if (e.target.matches('[data-auto]')) kv.set('dronAuto', e.target.checked); });
  // telemetría automática: con la opción activa se guarda solo, sin esperar el toque
  if (kv.get('dronAuto', true) && flights.length) setTimeout(() => out.querySelector('[data-save]')?.click(), 400);
}

// ======================================================================
// Guardado: miniaturas, índices RGB, mosaico rápido, NDVI multiespectral
// ======================================================================
const compact = (p) => {
  const o = { name: p.name, size: p.size, t: p.t, lat: p.lat && +p.lat.toFixed(8), lon: p.lon && +p.lon.toFixed(8), relAlt: p.relAlt, absAlt: p.absAlt, yaw: p.yaw, pitch: p.pitch, roll: p.roll, kind: p.kind, band: p.band || undefined, w: p.width, h: p.height, f35: p.f35, focal: p.focal, calFocalPx: p.calFocalPx, iso: p.iso, exp: p.exposure, fnum: p.fnum, rtk: p.rtkFlag, rtkStd: p.rtkStd?.[0] !== undefined ? p.rtkStd : undefined, pos: p.posSource, seq: p.seq, speed: p.speed !== undefined ? +p.speed.toFixed(2) : undefined, fyaw: p.flightYaw, nadir: p.nadir, model: p.model, make: p.make, device: p.device, lrf: p.lrf, irr: p.irradiance };
  Object.keys(o).forEach((k) => o[k] === undefined && delete o[k]);
  return o;
};
const asMeta = (c) => ({ ...c, width: c.w, height: c.h, posSource: c.pos, rtkFlag: c.rtk });

async function bitmapOf(file) {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { return null; } // HEIC solo se decodifica en Safari
}

/** Mosaico rápido sin fotogrametría: cada foto nadiral se proyecta sobre el terreno plano con su GPS, altura y rumbo. */
function mosaicCanvas(photos, maxPx = 3000) {
  const fps = photos.map((p) => D.footprint(p)).filter(Boolean); if (!fps.length) return null;
  const lats = fps.flat().map((q) => q[0]), lons = fps.flat().map((q) => q[1]);
  const b = { s: Math.min(...lats), n: Math.max(...lats), w: Math.min(...lons), e: Math.max(...lons) };
  const k = D.toXY(b.s, b.w), [Wm, Hm] = k(b.n, b.e), sc = maxPx / Math.max(Wm, Hm);
  const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(Wm * sc)); cv.height = Math.max(1, Math.round(Hm * sc));
  return { cv, ctx: cv.getContext('2d'), bounds: [[b.s, b.w], [b.n, b.e]], k, sc, Hm };
}
function drawOn(M, p, img, crop = 1) {
  const h = D.agl(p); if (!h || !p.lat || p.nadir === false) return;
  const W = 2 * h * Math.tan(D.hfov(p) / 2 * Math.PI / 180), H = W * (p.height || img.height) / (p.width || img.width);
  const [x, y] = M.k(p.lat, p.lon), c = M.ctx;
  c.save(); c.translate(x * M.sc, (M.Hm - y) * M.sc); c.rotate((p.yaw || 0) * Math.PI / 180);
  const sw = img.width * crop, sh = img.height * crop;
  c.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, -W * crop / 2 * M.sc, -H * crop / 2 * M.sc, W * crop * M.sc, H * crop * M.sc);
  c.restore();
}
const varColor = (v) => D.ndviColor(Number.isFinite(v) ? v * 2 + 0.1 : NaN); // VARI ≈ −0,1…0,4 → rampa del NDVI
function variImage(small) {
  const d = small.getContext('2d').getImageData(0, 0, small.width, small.height), o = new ImageData(d.width, d.height);
  for (let i = 0; i < d.width * d.height; i++) { const R = d.data[i * 4], G = d.data[i * 4 + 1], B = d.data[i * 4 + 2], dv = G + R - B; const c = varColor(Math.abs(dv) > 3 ? (G - R) / dv : NaN); o.data.set(c, i * 4); }
  const c = document.createElement('canvas'); c.width = d.width; c.height = d.height; c.getContext('2d').putImageData(o, 0, 0); return c;
}
const toBlob = (cv, type = 'image/jpeg', q = 0.85) => new Promise((r) => cv.toBlob(r, type, q));

/** La misión corresponde al vuelo si alguna foto cae dentro de su recuadro (+150 m). */
function near(m, f) {
  const pts = [...m.polygons.flat(), ...m.lines.flat(), ...m.points]; if (!pts.length) return false;
  const d = 150 / 111000, la = pts.map((p) => p.lat), lo = pts.map((p) => p.lon);
  return f.photos.some((p) => p.lat && p.lat > Math.min(...la) - d && p.lat < Math.max(...la) + d && p.lon > Math.min(...lo) - d && p.lon < Math.max(...lo) + d);
}
async function saveFlight(pid, f, misc, step) {
  const r = defaults('flight', pid);
  const crop = (f.overlapFront ?? 0) >= 60 && (f.overlapSide ?? 60) >= 50 ? 0.72 : 1;
  const rgb = f.photos.filter((p) => p.kind === 'rgb' || p.kind === 'zoom'), th = f.photos.filter((p) => p.kind === 'termica');
  const M = mosaicCanvas(rgb.filter((p) => p.kind === 'rgb')), MV = mosaicCanvas(rgb.filter((p) => p.kind === 'rgb'), 1200), MT = mosaicCanvas(th, 2000);
  const thumbs = [];
  const photos = f.photos.map(compact);
  for (let i = 0; i < f.photos.length; i++) {
    const p = f.photos[i], c = photos[i]; if (p.kind === 'multiespectral') continue;
    step(`Foto ${i + 1} de ${f.photos.length}…`);
    const file = session.files.get(fkey(p)); const bmp = file && await bitmapOf(file); if (!bmp) continue;
    const s = Math.min(1, 480 / Math.max(bmp.width, bmp.height)), t = document.createElement('canvas'); t.width = Math.round(bmp.width * s); t.height = Math.round(bmp.height * s);
    t.getContext('2d').drawImage(bmp, 0, 0, t.width, t.height); bmp.close?.();
    const sm = document.createElement('canvas'); sm.width = Math.round(t.width / 3); sm.height = Math.round(t.height / 3); sm.getContext('2d').drawImage(t, 0, 0, sm.width, sm.height);
    if (p.kind !== 'termica') { const ix = rgbIndices(sm.getContext('2d').getImageData(0, 0, sm.width, sm.height)); c.cover = +ix.canopyCoverPct.toFixed(1); c.vari = +ix.vari.toFixed(4); c.exg = +ix.exg.toFixed(4); }
    const name = `dron/${r.id}/${i}.jpg`; c.thumb = name; thumbs.push([name, await toBlob(t, 'image/jpeg', 0.8)]);
    if (p.kind === 'rgb') { if (M) drawOn(M, p, t, crop); if (MV) drawOn(MV, p, variImage(sm), crop); }
    if (p.kind === 'termica' && MT) drawOn(MT, p, t, crop);
  }
  // multiespectral: NDVI y NDRE por captura (reflectancia aproximada con el sensor de luz)
  const ms = f.photos.filter((p) => p.kind === 'multiespectral' && p.band);
  let MN = null;
  if (ms.length) {
    const caps = new Map();
    for (const p of ms) { const key = p.captureId || `${Math.round((p.t || 0) / 700)}`; if (!caps.has(key)) caps.set(key, {}); caps.get(key)[p.band.replace(/\s/g, '').toLowerCase()] = p; }
    MN = mosaicCanvas([...caps.values()].map((c) => c.nir || c.red).filter(Boolean), 2000); let k = 0;
    for (const c of caps.values()) {
      step(`NDVI captura ${++k} de ${caps.size}…`);
      if (!c.nir || !c.red) continue;
      try {
        const nir = D.reflectance(await D.readBand(session.files.get(fkey(c.nir))), c.nir), red = D.reflectance(await D.readBand(session.files.get(fkey(c.red))), c.red);
        const nd = D.ndImage(nir, red); const ci = photos[f.photos.indexOf(c.nir)]; ci.ndvi = +nd.mean.toFixed(4);
        if (c.rededge) { const re = D.reflectance(await D.readBand(session.files.get(fkey(c.rededge))), c.rededge); ci.ndre = +D.ndImage(nir, re).mean.toFixed(4); }
        const cv = document.createElement('canvas'); cv.width = nd.w; cv.height = nd.h; const img = new ImageData(nd.w, nd.h);
        for (let i = 0; i < nd.data.length; i++) img.data.set(D.ndviColor(nd.data[i]), i * 4);
        cv.getContext('2d').putImageData(img, 0, 0); if (MN) drawOn(MN, { ...c.nir, width: nd.w, height: nd.h }, cv, crop);
      } catch (e) { r.notes = (r.notes ? r.notes + '\n' : '') + e.message; }
    }
  }
  // archivos: miniaturas y mapas (se guardan en el teléfono y suben solos con señal)
  const files = [...thumbs];
  const layer = async (key, M2, type = 'image/png') => { if (!M2) return; const name = `dron/${r.id}/${key}.${type === 'image/png' ? 'png' : 'jpg'}`; files.push([name, await toBlob(M2.cv, type, 0.85)]); r[key + 'File'] = name; r[key + 'Bounds'] = JSON.stringify(M2.bounds); };
  await layer('mosaic', M, 'image/png'); await layer('vari', MV); await layer('thermal', MT); await layer('ndvi', MN);
  for (const [n, b] of files) { await putFile(n, b); uploadFile(n, b).catch(() => {}); }
  const lot = f.center ? lotAt(pid, f.center[0], f.center[1]) : null;
  Object.assign(r, {
    name: flightName(f).replace(/^\S+\s/, ''), device: f.device, make: f.make, model: f.model, serial: f.serial,
    startAt: f.start ? new Date(f.start).toISOString() : '', endAt: f.end ? new Date(f.end).toISOString() : '', durationS: Math.round(f.durationS || 0),
    photoCount: f.photos.length, kinds: f.kinds.join(','), bands: f.bands.join(','), areaHa: +(f.areaHa || 0).toFixed(3), pathM: Math.round(f.pathM || 0),
    altM: f.altM ? +f.altM.toFixed(1) : 0, gsdCm: f.gsdCm ? +f.gsdCm.toFixed(2) : 0, overlapFront: f.overlapFront !== undefined ? Math.round(f.overlapFront) : null, overlapSide: f.overlapSide !== undefined ? Math.round(f.overlapSide) : null,
    rtkFixPct: f.rtkFixPct !== undefined ? Math.round(f.rtkFixPct) : null, nadirPct: f.nadirPct !== undefined ? Math.round(f.nadirPct) : null,
    latitude: f.center?.[0] || 0, longitude: f.center?.[1] || 0, hullJSON: JSON.stringify((f.hull || []).map(([a, b]) => [+a.toFixed(7), +b.toFixed(7)])),
    lotID: lot?.id || '', warningsJSON: JSON.stringify(f.warnings), photosJSON: JSON.stringify(photos),
    missionJSON: JSON.stringify(misc.missions.filter((m) => near(m, f)).map((m) => ({ name: m.name, polygons: m.polygons.map((p) => p.map((q) => [q.lat, q.lon])), lines: m.lines.map((l) => l.map((q) => [q.lat, q.lon])), params: m.params }))),
    filesJSON: JSON.stringify({ mrk: f.mrk || '', ppk: misc.ppk.map((x) => x.name), srt: misc.srt.map((x) => x.name), video: misc.video.map((x) => x.name) }),
  });
  await autoTelemetry(pid, r, photos);
  await save(r);
  session.saved = session.saved || {}; session.saved[r.id] = f.photos.map(fkey);
  return r;
}

// ======================================================================
// Telemetría automática (reels «telemetría con carga de fotos»): cada foto trae hora, GPS, altura, gimbal y
// velocidad; con eso se arma el perfil del vuelo o de la caminata y queda como recorrido (igual que el tractor).
// ======================================================================
const lotRings = (pid) => list('lot', pid).map((l) => ({ id: l.id, name: l.name, ring: JSON.parse(l.boundaryJSON || '[]') })).filter((l) => l.ring.length > 2);
/** Resumen de telemetría en el vuelo y recorrido creado solo (si hay ruta: ≥ 5 fotos con GPS y ≥ 30 s). */
async function autoTelemetry(pid, r, photos) {
  const T = TL.telemetry(photos, lotRings(pid)), s = T.summary;
  r.telJSON = JSON.stringify({ durationS: Math.round(s.durationS || 0), distM: Math.round(s.distM || 0), maxHomeM: Math.round(s.maxHomeM || 0), altMax: s.altMax, vMed: s.vMed, vMax: s.vMax, intervalS: s.intervalS, lostPhotos: s.lostPhotos || 0, oblique: s.oblique || 0, nadir: s.nadir || 0, mode: s.mode || '', byLot: s.byLot || {} });
  if (!r.lotID) { const best = Object.entries(s.byLot || {}).filter(([k]) => k !== 'Fuera de los lotes').sort((a, b) => b[1] - a[1])[0]; if (best) r.lotID = lotRings(pid).find((l) => l.name === best[0])?.id || ''; }
  if (kv.get('telTrack', true) && T.pts.length >= 5 && s.durationS >= 30 && !r.trackID) {
    const t = defaults('track', pid), widthM = Math.max(1, Math.round(((r.gsdCm || 0) / 100) * (Math.max(...photos.map((p) => p.w || 0)) || 0)) || 6);
    Object.assign(t, { name: `${r.device === 'dron' ? '🚁 Vuelo' : '📷 Fotos'} ${r.model || ''} ${r.startAt ? new Date(r.startAt).toLocaleDateString('es-CO') : ''}`.replace(/\s+/g, ' ').trim(), lotID: r.lotID || '', operation: 'Inspección', implementWidthM: widthM, device: `${r.make || ''} ${r.model || ''}`.trim() || 'Fotos', startedAt: r.startAt || t.startedAt, endedAt: r.endAt || '', status: 'terminado', gnssSource: r.rtkFixPct > 50 ? 'RTK del dron' : 'GPS de las fotos', pointsJSON: JSON.stringify(TL.toTrackPoints(T.pts, r.rtkFixPct > 50 ? 0.05 : 3)), samplesJSON: JSON.stringify(photos.filter((p) => p.lat && p.cover !== undefined).map((p) => ({ lat: p.lat, lon: p.lon, cover: p.cover, exg: p.exg, vari: p.vari }))), notes: `Creado solo con la telemetría de ${photos.length} fotos (vuelo ${r.id}).`, flightID: r.id });
    try { computeTrack(t); } catch (e) { console.warn(e); }
    r.trackID = t.id; await save(t, { silent: true });
  }
  return T;
}

function telemetryPanel(root, pid, r, ph) {
  const T = TL.telemetry(ph, lotRings(pid)), s = T.summary, pts = T.pts, out = root.querySelector('[data-telout]');
  if (!pts.length) { out.innerHTML = empty('Estas fotos no traen GPS: ubícalas en el mapa (pestaña «Más») para armar la telemetría.'); return; }
  const tx = (p) => (Number.isFinite(p.s) ? p.s : p.i);
  const series = (key, color, name) => [{ name, color, pts: pts.filter((p) => Number.isFinite(p[key])).map((p) => [tx(p), p[key]]) }];
  const mmss = (x) => `${Math.floor(x / 60)}:${String(Math.round(x % 60)).padStart(2, '0')}`;
  const lots = Object.entries(s.byLot).map(([k, n]) => `${esc(k)}: <b>${fmt0(n)}</b>`).join(' · ');
  out.innerHTML = `<div class="kpis">${kpi('Duración', dur(s.durationS), `${fmt0(s.samples)} disparos`)}${kpi('Distancia', fmt0(s.distM) + ' m', `máx. ${fmt0(s.maxHomeM)} m del despegue`)}${kpi('Altura', Number.isFinite(s.altMax) ? `${fmt(s.altMin, 1)} – ${fmt(s.altMax, 1)} m` : '—', 'sobre el despegue')}${kpi('Velocidad', Number.isFinite(s.vMed) ? fmt(s.vMed, 1) + ' m/s' : '—', Number.isFinite(s.vMax) ? `máx. ${fmt(s.vMax, 1)} m/s` : '')}${kpi('Disparo', Number.isFinite(s.intervalS) ? `cada ${fmt(s.intervalS, 1)} s` : '—', Number.isFinite(s.distStepM) ? `cada ${fmt(s.distStepM, 1)} m` : '')}${kpi('Fotos perdidas', fmt0(s.lostPhotos), s.gaps.length ? `${s.gaps.length} hueco(s)` : 'ninguna')}${kpi('Cámara', `${fmt0(s.nadir)} cenital · ${fmt0(s.oblique)} oblicua`, esc(s.mode))}</div>
<p class="muted small">Fotos por lote: ${lots || '—'}</p>
${s.gaps.length ? `<p class="orange small">⚠️ ${s.gaps.map((g) => `después de ${esc(g.name)} pasaron ${fmt(g.dt, 0)} s (≈ ${g.lost} foto${g.lost > 1 ? 's' : ''} sin tomar)`).join(' · ')}. Revisa la tarjeta o repite esa franja.</p>` : ''}
<h4>Altura (m) contra tiempo</h4>${lineChart(series('alt', '#0a84ff', 'Altura'), { h: 150, xFmt: mmss })}
<h4>Velocidad (m/s)</h4>${lineChart(series('v', '#ff9f0a', 'Velocidad'), { h: 130, xFmt: mmss, yMin: 0 })}
<h4>Distancia al despegue (m)</h4>${lineChart(series('home', '#30d158', 'Distancia'), { h: 130, xFmt: mmss, yMin: 0 })}
<div class="btns"><button class="btn" data-telcsv>📄 Telemetría (CSV)</button><button class="btn" data-telgpx>🧭 Ruta (GPX)</button>${r.trackID && get(r.trackID) ? `<a class="btn" href="#/p/${pid}/recorrido/${r.trackID}">🚜 Ver como recorrido</a>` : '<button class="btn" data-teltrack>🚜 Guardar como recorrido</button>'}<a class="btn" href="#/p/${pid}/conteo/nuevo?vuelo=${r.id}">🌴 Contar plantas en este vuelo</a></div>
<label class="row check small"><input type="checkbox" data-telauto ${kv.get('dronAuto', true) ? 'checked' : ''}> Guardar y armar la telemetría apenas cargo las fotos (sin revisar)</label>`;
  on(out, '[data-telcsv]', 'click', () => download(`telemetria_${(r.name || 'vuelo').replace(/\W+/g, '_').slice(0, 30)}.csv`, TL.telemetryCSV(pts), 'text/csv'));
  on(out, '[data-telgpx]', 'click', () => download(`ruta_${(r.name || 'vuelo').replace(/\W+/g, '_').slice(0, 30)}.gpx`, TL.telemetryGPX(pts, r.name), 'application/gpx+xml'));
  on(out, '[data-teltrack]', 'click', async () => { r.trackID = ''; const kvOld = kv.get('telTrack', true); kv.set('telTrack', true); await autoTelemetry(pid, r, ph); kv.set('telTrack', kvOld); await save(r); toast('Recorrido creado con la telemetría'); location.hash = `#/p/${pid}/recorrido/${r.trackID}`; });
  out.addEventListener('change', (e) => { if (e.target.matches('[data-telauto]')) kv.set('dronAuto', e.target.checked); });
}

// ======================================================================
// Detalle del vuelo: mapa con capas, fotos, IA, índices y nube (ODM)
// ======================================================================
export async function droneFlight({ pid, fid }) {
  const r = get(fid); if (!r) return { title: 'Vuelo', back: `#/p/${pid}/dron`, html: empty('No encontré este vuelo.') };
  const ph = JSON.parse(r.photosJSON || '[]'), warn = JSON.parse(r.warningsJSON || '[]');
  const loaded = ph.filter((p) => session.files.has(`${p.name}|${p.size}`)).length;
  const gcps = list('gcp', pid), marks = JSON.parse(r.gcpMarksJSON || '[]');
  const vari = ph.filter((p) => p.vari !== undefined), ndvi = ph.filter((p) => p.ndvi !== undefined);
  return {
    title: '📸 ' + (r.name || 'Vuelo'), back: `#/p/${pid}/dron`,
    html: `<div class="kpis">${kpi('Fotos', fmt0(r.photoCount), esc((r.kinds || '').split(',').map((k) => KIND_L[k] || k).join(' ')))}${kpi('Fecha', r.startAt ? dateTimeStr(r.startAt) : '—', dur(r.durationS))}${kpi('Área', fmt(r.areaHa, 2) + ' ha', r.pathM ? fmt0(r.pathM) + ' m recorridos' : '')}${kpi('Altura', r.altM ? fmt0(r.altM) + ' m' : '—', r.gsdCm ? 'GSD ' + fmt(r.gsdCm, 1) + ' cm/px' : '')}${kpi('Traslape', r.overlapFront != null ? `${r.overlapFront} / ${r.overlapSide ?? '—'} %` : '—', 'frontal / lateral')}${kpi('Posición', r.rtkFixPct != null ? `RTK fijo ${r.rtkFixPct} %` : 'GPS', esc(r.make + ' ' + r.model))}${vari.length ? kpi('VARI medio', fmt(vari.reduce((a, p) => a + p.vari, 0) / vari.length, 3), `cobertura ${fmt0(vari.reduce((a, p) => a + (p.cover || 0), 0) / vari.length)} %`) : ''}${ndvi.length ? kpi('NDVI medio', fmt(ndvi.reduce((a, p) => a + p.ndvi, 0) / ndvi.length, 3), ndvi.some((p) => p.ndre !== undefined) ? 'NDRE ' + fmt(ndvi.filter((p) => p.ndre !== undefined).reduce((a, p) => a + p.ndre, 0) / Math.max(1, ndvi.filter((p) => p.ndre !== undefined).length), 3) : '') : ''}</div>
${warn.map((w) => `<p class="orange small">⚠️ ${esc(w)}</p>`).join('')}
<div class="map" data-map style="height:380px"></div>
<p class="muted small" data-hint>Toca un punto para ver la foto y todos sus datos. El mosaico rápido supone terreno plano: sirve para ubicarse y revisar, no para medir con precisión (para eso, el procesamiento en la nube).</p>
<div class="seg" data-tabs><button data-t="ia" class="on">🤖 IA e índices</button><button data-t="tel">📈 Telemetría</button><button data-t="nube">☁️ Mapa preciso</button><button data-t="fotos">🖼️ Fotos y datos</button><button data-t="mas">Más</button></div>
<section data-p="tel" hidden><p class="muted">Armada sola con los metadatos de cada foto (hora, GPS, altura, gimbal y, en DJI, velocidad y rumbo de vuelo). No hace falta conectar el dron.</p><div data-telout></div></section>
<section data-p="ia">
<p class="muted">La IA de enfermedades necesita ver hojas de cerca: usa fotos del celular, del zoom del dron o de vuelos bajos (menos de 8 m). Cada foto se revisa por partes (3×3) y se marca la parte más afectada. Las fotos de vuelos altos se analizan con los índices de color (VARI, ExG, cobertura) y NDVI si son multiespectrales.</p>
<div class="frm"><label class="fld"><span>Cultivo</span><select data-crop></select></label><label class="fld"><span>Fotos</span><select data-which><option value="close">Solo de cerca (celular, zoom, &lt; 8 m)</option><option value="all">Todas</option></select></label></div>
<div class="btns"><button class="btn primary" data-ia>Analizar con IA</button></div><div data-iaout></div>
</section>
<section data-p="nube" hidden>
<p class="muted">Procesamiento tipo Metashape con OpenDroneMap en GitHub Actions (gratis, sin tu PC): alineación de fotos con reporte de calidad, puntos de control (GCP) con error RMSE, nube densa (LAS/LAZ) clasificada en suelo y no suelo, malla 3D con textura (OBJ), MDS y MDT, curvas de nivel, ortomosaico GeoTIFF, mapas de reflectancia multiespectral y el informe PDF.</p>
<div class="frm"><label class="fld"><span>Resolución del ortomosaico (cm/px)</span><input type="number" data-o="res" value="${Math.max(1, Math.round((r.gsdCm || 2.5) * 10) / 10)}" step="0.5"></label>
<label class="fld"><span>Calidad de la nube densa</span><select data-o="q"><option>low</option><option selected>medium</option><option>high</option><option>ultra</option></select></label>
<label class="row check"><input type="checkbox" data-o="mesh" checked> <span>Malla 3D con textura (OBJ)</span></label>
<label class="row check"><input type="checkbox" data-o="fast"> <span>Rápido (solo ortomosaico 2D, sin nube densa)</span></label></div>
<h4>Puntos de control (GCP)</h4>
${gcps.length ? `<p class="muted">Marca cada punto en 2 a 5 fotos (toca el centro de la diana). Con 5 o más GCP bien repartidos el informe da el RMSE y el error baja a unos centímetros.</p><div class="list">${gcps.map((g) => `<div class="item"><b>📍 ${esc(g.code || 'GCP')}</b><small>${fmt(g.latitude, 7)}, ${fmt(g.longitude, 7)} · z ${fmt(g.z, 2)} m · marcado en ${marks.filter((m) => m.code === (g.code || g.id)).length} foto(s)</small><button class="btn small" data-gcp="${g.id}">Marcar en fotos</button></div>`).join('')}</div>` : `<p class="muted">No hay GCP en el proyecto. Regístralos en <a href="#/p/${pid}/l/gcp">Puntos GCP</a> (con GPS RTK o la placa IGAC) y vuelve aquí para marcarlos en las fotos.</p>`}
<h4>Enviar a la nube</h4>
<ol class="muted small"><li>${loaded ? `Fotos originales listas en esta sesión: ${loaded} de ${ph.length}.` : 'Las fotos originales no quedan guardadas en el teléfono (pesan GB): vuelve a elegirlas aquí para empaquetarlas.'} <label class="btn small">Elegir originales<input type="file" multiple data-orig hidden></label></li>
<li><button class="btn small" data-zip>⬇️ Descargar paquete .zip</button> (fotos + geo.txt con posiciones${r.mrk ? ' RTK' : ''} + gcp_list.txt + opciones).</li>
<li>Súbelo a Google Drive y compártelo como «Cualquier persona con el enlace».</li>
<li><a class="btn small" href="${ODM_URL}" target="_blank" rel="noopener">Abrir «Fotogrametría» en GitHub</a> → Run workflow → pega el enlace${'<span data-optsline></span>'}.</li>
<li>Al terminar (20 min a 3 h según fotos) se crea un Release «odm-…» con todos los productos. Baja <b>ortomosaico_web.png</b>, <b>mds_web.png</b> y <b>limites.json</b> y cárgalos aquí; los GeoTIFF, LAZ y OBJ se abren en SIG, QGIS, ArcGIS o el Visor 3D.</li></ol>
<div class="btns"><label class="btn">📥 Cargar resultados de la nube<input type="file" multiple accept=".png,.jpg,.json,.tif,.tiff,.laz,.las,.obj,.pdf" data-res hidden></label></div>
${r.odmStatus ? `<p class="muted">Estado: ${esc(r.odmStatus)}</p>` : ''}
</section>
<section data-p="fotos" hidden><div class="photos grid" data-grid></div><p class="muted small">Toca una foto para ver todos sus metadatos.</p></section>
<section data-p="mas" hidden><div class="btns">
<button class="btn" data-geo>🗂️ Exportar puntos y huellas (GeoJSON)</button><button class="btn" data-csv>📄 Metadatos de todas las fotos (CSV)</button>
<button class="btn" data-here>📍 Ubicar fotos sin GPS con mi posición actual</button><button class="btn danger" data-del>🗑️ Eliminar vuelo</button></div>
<p class="muted small">Datos leídos: ${esc(Object.entries(JSON.parse(r.filesJSON || '{}')).filter(([, v]) => v && v.length).map(([k, v]) => `${k.toUpperCase()}: ${Array.isArray(v) ? v.join(', ') : v}`).join(' · ') || 'solo fotos')}</p></section>`,
    async mount(root) {
      const map = makeMap(root.querySelector('[data-map]')); locateControl(map);
      const over = {}, base = {};
      const addImg = async (key, label, opacity = 1) => {
        const f = r[key + 'File'], b = r[key + 'Bounds']; if (!f || !b) return;
        try { const blob = await getFile(f) || await loadFile(f); if (!blob) return; const l = L.imageOverlay(URL.createObjectURL(blob), JSON.parse(b), { opacity }); over[label] = l; if (key === 'odm' || key === 'mosaic' || !Object.values(over).some((x) => map.hasLayer(x))) l.addTo(map); } catch {}
      };
      await addImg('mosaic', 'Mosaico rápido'); await addImg('vari', 'Vigor VARI (foto RGB)', 0.85); await addImg('ndvi', 'NDVI multiespectral', 0.9); await addImg('thermal', 'Térmica'); await addImg('odm', 'Ortomosaico (nube)'); await addImg('dsm', 'MDS (nube)', 0.8);
      const pts = L.layerGroup().addTo(map), fps = L.layerGroup(), mis = L.layerGroup();
      ph.forEach((p, i) => {
        if (!p.lat) return;
        const col = p.ndvi !== undefined ? `rgb(${D.ndviColor(p.ndvi).slice(0, 3)})` : p.vari !== undefined ? `rgb(${varColor(p.vari).slice(0, 3)})` : p.kind === 'termica' ? '#ff375f' : '#ffd60a';
        L.circleMarker([p.lat, p.lon], { radius: 4, color: '#000', weight: 1, fillColor: col, fillOpacity: 1 }).on('click', () => photoInfo(r, p, i)).addTo(pts);
        const fp = D.footprint(asMeta(p)); if (fp) L.polygon(fp, { color: '#fff', weight: 0.6, fillOpacity: 0 }).addTo(fps);
      });
      const mj = JSON.parse(r.missionJSON || '[]'); mj.forEach((m) => { m.polygons.forEach((p) => L.polygon(p, { color: '#fff', dashArray: '5 4', weight: 2, fillOpacity: 0 }).addTo(mis)); m.lines.forEach((l) => L.polyline(l, { color: '#fff', weight: 1, dashArray: '2 4' }).addTo(mis)); });
      const route = ph.filter((p) => p.lat).map((p) => [p.lat, p.lon]); if (route.length > 1) L.polyline(route, { color: '#ffd60a', weight: 1.5, opacity: 0.7 }).addTo(pts);
      Object.assign(over, { 'Fotos y ruta': pts, 'Huellas de las fotos': fps }); if (mj.length) { over['Misión (KMZ)'] = mis; mis.addTo(map); }
      list('lot', pid).forEach((l) => { const b = JSON.parse(l.boundaryJSON || '[]'); if (b.length > 2) L.polygon(b, { color: '#' + (l.colorHex || '2E9E4F'), weight: 2, fillOpacity: 0 }).bindTooltip(l.name).addTo(map); });
      L.control.layers(base, over, { position: 'topright', collapsed: true }).addTo(map);
      const hull = JSON.parse(r.hullJSON || '[]'); if (r.odmBounds) map.fitBounds(JSON.parse(r.odmBounds)); else if (hull.length > 2) map.fitBounds(hull, { padding: [10, 10] }); else if (route.length) map.fitBounds(route, { maxZoom: 18 });
      // pestañas
      on(root, '[data-t]', 'click', (e, t) => { root.querySelectorAll('[data-t]').forEach((b) => b.classList.toggle('on', b === t)); root.querySelectorAll('[data-p]').forEach((s) => (s.hidden = s.dataset.p !== t.dataset.t)); if (t.dataset.t === 'fotos') grid(); if (t.dataset.t === 'tel' && !telDone) { telDone = true; telemetryPanel(root, pid, r, ph); } });
      let telDone = false;
      // ubicar fotos sin GPS tocando el mapa
      const noG = ph.filter((p) => !p.lat);
      if (noG.length) {
        root.querySelector('[data-hint]').innerHTML = `<b class="orange">${noG.length} foto(s) sin GPS.</b> Toca el mapa donde se tomó «${esc(noG[0].name)}» para ubicarla (o usa Más → mi posición actual).`;
        map.on('click', async (e) => {
          const p = ph.find((x) => !x.lat); if (!p) return;
          p.lat = +e.latlng.lat.toFixed(8); p.lon = +e.latlng.lng.toFixed(8); p.pos = 'ubicada a mano';
          r.photosJSON = JSON.stringify(ph); await save(r); L.circleMarker(e.latlng, { radius: 4, color: '#000', fillColor: '#ffd60a', fillOpacity: 1 }).addTo(pts);
          const left = ph.filter((x) => !x.lat).length; root.querySelector('[data-hint]').innerHTML = left ? `Faltan ${left}: toca dónde se tomó «${esc(ph.find((x) => !x.lat).name)}».` : '✅ Todas las fotos ubicadas.';
        });
      }
      on(root, '[data-here]', 'click', async () => {
        const g = await getGPS().catch(() => null); if (!g) return toast('Sin GPS. Revisa el permiso de ubicación.');
        let n = 0; ph.forEach((p) => { if (!p.lat) { p.lat = g.lat; p.lon = g.lon; p.pos = 'GPS del teléfono'; n++; } });
        r.photosJSON = JSON.stringify(ph); await save(r); toast(`${n} foto(s) ubicadas`); location.reload();
      });
      // IA
      iaTab(root, pid, r, ph);
      // fotos
      let gridDone = false;
      async function grid() {
        if (gridDone) return; gridDone = true; const g = root.querySelector('[data-grid]');
        g.innerHTML = ph.slice(0, 300).map((p, i) => `<button class="ph" data-ph="${i}" title="${esc(p.name)}">${p.thumb ? '' : esc(KIND_L[p.kind] || '')}<small>${esc(p.name)}</small></button>`).join('') + (ph.length > 300 ? `<p class="muted">Se muestran 300 de ${ph.length}.</p>` : '');
        for (let i = 0; i < Math.min(ph.length, 300); i++) { const p = ph[i]; if (!p.thumb) continue; const b = await getFile(p.thumb).catch(() => null) || await loadFile(p.thumb).catch(() => null); if (b) { const el = g.querySelector(`[data-ph="${i}"]`); el.style.backgroundImage = `url(${URL.createObjectURL(b)})`; } }
        on(g, '[data-ph]', 'click', (e, t) => photoInfo(r, ph[+t.dataset.ph], +t.dataset.ph));
      }
      // nube
      const opts = () => ({ res: +root.querySelector('[data-o=res]').value || 3, q: root.querySelector('[data-o=q]').value, mesh: root.querySelector('[data-o=mesh]').checked, fast: root.querySelector('[data-o=fast]').checked });
      const optLine = () => { const o = opts(); root.querySelector('[data-optsline]').textContent = ` y deja resolución ${o.res} cm, calidad ${o.q}${o.mesh ? ', malla sí' : ''}${o.fast ? ', modo rápido' : ''} (también van en el paquete)`; };
      root.querySelectorAll('[data-o]').forEach((i) => i.addEventListener('change', optLine)); optLine();
      root.addEventListener('change', async (e) => {
        if (e.target.matches('[data-orig]')) { let n = 0; for (const f of await D.expandFiles([...e.target.files])) { const k = `${f.name}|${f.size}`; if (ph.some((p) => `${p.name}|${p.size}` === k)) { session.files.set(k, f); n++; } } toast(`${n} de ${ph.length} fotos reconocidas`); }
        if (e.target.matches('[data-res]')) loadResults(r, [...e.target.files]);
      });
      on(root, '[data-zip]', 'click', async (e, b) => {
        const files = ph.map((p) => [p, session.files.get(`${p.name}|${p.size}`)]).filter(([, f]) => f);
        if (!files.length) return toast('Primero elige las fotos originales (paso 1).');
        const meta = ph.map(asMeta), entries = files.map(([p, f]) => [`images/${p.name}`, f]);
        const geo = D.geoTxt(meta.filter((p) => p.posSource && /MRK|mano|interpol|teléfono|SRT/.test(p.posSource))); if (geo) entries.push(['geo.txt', geo]);
        const gm = JSON.parse(r.gcpMarksJSON || '[]'); if (gm.length) entries.push(['gcp_list.txt', D.gcpTxt(gm)]);
        entries.push(['lumetra_odm.json', JSON.stringify({ vuelo: r.name, id: r.id, ...opts(), multiespectral: (r.kinds || '').includes('multiespectral'), termica: (r.kinds || '').includes('termica') }, null, 1)]);
        b.disabled = true; try { const z = await D.zipBlobs(entries, (s) => (b.textContent = s)); download(`lumetra_${(r.name || 'vuelo').replace(/\W+/g, '_').slice(0, 40)}.zip`, z, 'application/zip'); r.odmStatus = `paquete creado ${new Date().toLocaleString('es-CO')}`; await save(r); } catch (err) { toast(err.message, 5000); }
        b.disabled = false; b.textContent = '⬇️ Descargar paquete .zip';
      });
      on(root, '[data-gcp]', 'click', (e, t) => markGcp(r, ph, get(t.dataset.gcp)));
      // más
      on(root, '[data-geo]', 'click', () => {
        const feats = ph.filter((p) => p.lat).map((p) => ptFeature(p.lat, p.lon, { ...p, rtkStd: undefined, lrf: undefined, thumb: undefined }));
        ph.forEach((p) => { const fp = D.footprint(asMeta(p)); if (fp) feats.push(polyFeature(fp.map(([lat, lon]) => ({ lat, lon })), { foto: p.name, tipo: 'huella' })); });
        download(`vuelo_${r.id.slice(0, 8)}.geojson`, geojson(feats), 'application/geo+json');
      });
      on(root, '[data-csv]', 'click', () => {
        const keys = [...new Set(ph.flatMap((p) => Object.keys(p)))].filter((k) => !['rtkStd', 'lrf', 'thumb'].includes(k));
        download(`fotos_${r.id.slice(0, 8)}.csv`, [keys.join(','), ...ph.map((p) => keys.map((k) => JSON.stringify(p[k] ?? '')).join(','))].join('\n') + '\n', 'text/csv');
      });
      on(root, '[data-del]', 'click', async () => { if (await confirmBox('¿Eliminar este vuelo y sus mapas?')) { await remove(r); location.hash = `#/p/${pid}/dron`; } });
    },
  };
}

function photoInfo(r, p, i) {
  const rows = Object.entries(p).filter(([k]) => k !== 'thumb').map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(typeof v === 'object' ? JSON.stringify(v) : v)}</td></tr>`).join('');
  modal(`<h3>${esc(p.name)}</h3><div data-img class="photo"></div><table class="tbl small">${rows}</table><div class="btns"><button class="btn" data-full>Ver metadatos completos (XMP)</button></div><div data-x></div>`, {
    wide: true,
    async onOpen(s) {
      if (p.thumb) { const b = await getFile(p.thumb).catch(() => null) || await loadFile(p.thumb).catch(() => null); if (b) s.querySelector('[data-img]').innerHTML = `<img src="${URL.createObjectURL(b)}" alt="">`; }
      s.querySelector('[data-full]').onclick = async () => {
        const f = session.files.get(`${p.name}|${p.size}`); if (!f) return toast('Elige las fotos originales en «Mapa preciso» para ver todo el XMP.');
        const m = await D.readMeta(f); s.querySelector('[data-x]').innerHTML = `<table class="tbl small">${Object.entries(m.xmp).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(String(v).slice(0, 200))}</td></tr>`).join('')}</table>`;
      };
    },
  });
}

// ---------- IA de enfermedades e índices ----------
async function iaTab(root, pid, r, ph) {
  const IA = await import('./views-ia.js');
  const cat = await IA.models(), sel = root.querySelector('[data-crop]');
  sel.innerHTML = cat.map((c) => `<option value="${c.clave}">${esc(c.cultivo)}</option>`).join('') || '<option value="">Modelos entrenándose…</option>';
  const lot = r.lotID ? get(r.lotID) : null; const guess = cat.find((c) => lot?.crop && c.cultivo.toLowerCase().startsWith(lot.crop.toLowerCase().slice(0, 4))); if (guess) sel.value = guess.clave;
  const out = root.querySelector('[data-iaout]');
  on(root, '[data-ia]', 'click', async (e, b) => {
    const meta = cat.find((c) => c.clave === sel.value); if (!meta) return toast('Aún no hay modelos de IA disponibles.');
    const which = root.querySelector('[data-which]').value;
    const cand = ph.map((p, i) => [p, i]).filter(([p]) => p.kind !== 'termica' && p.kind !== 'multiespectral' && (which === 'all' || p.device !== 'dron' || p.kind === 'zoom' || (p.relAlt !== undefined && p.relAlt < 8)));
    if (!cand.length) return (out.innerHTML = '<p class="orange">No hay fotos tomadas de cerca en este vuelo. Elige «Todas» (resultado poco fiable a más de 8 m) o sube fotos del celular o del zoom.</p>');
    b.disabled = true; const found = [];
    for (let k = 0; k < cand.length; k++) {
      const [p, i] = cand[k]; b.textContent = `Analizando ${k + 1} de ${cand.length}…`;
      const f = session.files.get(`${p.name}|${p.size}`); let bmp = f ? await bitmapOf(f) : null;
      if (!bmp && p.thumb) { const t = await getFile(p.thumb).catch(() => null); if (t) bmp = await createImageBitmap(t); }
      if (!bmp) continue;
      let best = null; const T = 3, tw = bmp.width / T, th = bmp.height / T;
      for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
        const cv = document.createElement('canvas'); cv.width = cv.height = 224; const s = Math.min(tw, th);
        cv.getContext('2d').drawImage(bmp, x * tw + (tw - s) / 2, y * th + (th - s) / 2, s, s, 0, 0, 224, 224);
        const res = await IA.classify(meta.clave, cv, meta), top = res.find((q) => q.clase !== 'sana') || res[0];
        if (!best || top.p > best.p) best = { ...top, x, y, sana: res.find((q) => q.clase === 'sana')?.p };
      }
      bmp.close?.();
      p.ia = { crop: meta.clave, clase: best.clase, p: +best.p.toFixed(3), cell: [best.x, best.y] };
      if (best.clase !== 'sana' && best.p >= 0.6) found.push([p, i, best]);
    }
    r.photosJSON = JSON.stringify(ph); r.iaAt = new Date().toISOString(); await save(r);
    b.disabled = false; b.textContent = 'Analizar con IA';
    out.innerHTML = `<div class="kpis">${kpi('Fotos analizadas', fmt0(cand.length))}${kpi('Con síntomas (≥ 60 %)', fmt0(found.length))}</div>
<div class="list">${found.map(([p, i, bst]) => { const [n, type] = IA.diagInfo(meta.clave, bst.clase); return `<div class="item"><b>${esc(n)} · ${fmt0(bst.p * 100)} %</b><small>${esc(p.name)} · ${type} · parte ${['arriba', 'centro', 'abajo'][bst.y]}-${['izquierda', 'centro', 'derecha'][bst.x]}${p.lat ? '' : ' · sin GPS'}</small></div>`; }).join('') || empty('Sin síntomas claros en las fotos analizadas.')}</div>
${found.length ? '<div class="btns"><button class="btn primary" data-notes>Guardar como notas de campo (con foto y GPS)</button></div>' : ''}<p class="muted small">Orientativo: confirma en campo. Usa productos con registro ICA.</p>`;
    on(out, '[data-notes]', 'click', async (ev, nb) => {
      nb.disabled = true;
      for (const [p, , bst] of found) {
        const [n, type] = IA.diagInfo(meta.clave, bst.clase), lt = p.lat ? lotAt(pid, p.lat, p.lon) : null;
        const note = Object.assign(defaults('note', pid), { category: type === 'Plaga' ? 'plaga' : 'enfermedad', title: `${n} (IA ${fmt0(bst.p * 100)} %)`, text: `Foto ${p.name} del vuelo «${r.name}». ${IA.diagInfo(meta.clave, bst.clase)[2]}`, severity: bst.p > 0.85 ? 3 : 2, latitude: p.lat || 0, longitude: p.lon || 0, lotID: lt?.id || r.lotID || '', date: p.t ? new Date(p.t).toISOString() : new Date().toISOString(), photosJSON: JSON.stringify(p.thumb ? [p.thumb] : []) });
        await save(note);
      }
      toast(`${found.length} nota(s) creadas`); nb.textContent = '✅ Guardadas en Notas de campo';
    });
  });
}

// ---------- GCP: marcar el punto en las fotos ----------
async function markGcp(r, ph, g) {
  const cand = D.photosSeeing(ph.map(asMeta), g.latitude, g.longitude).slice(0, 8);
  if (!cand.length) return toast('Ninguna foto nadiral cubre este punto (revisa sus coordenadas).');
  const code = g.code || g.id, marks = JSON.parse(r.gcpMarksJSON || '[]');
  modal(`<h3>📍 ${esc(code)}: toca el centro de la diana</h3><p class="muted small">Se muestran las ${cand.length} fotos más cercanas; el círculo amarillo es la posición estimada por GPS. Marca al menos 2 fotos.</p><div data-c></div><div class="btns"><button class="btn primary" data-ok>Listo</button></div>`, {
    wide: true,
    async onOpen(s, close) {
      const box = s.querySelector('[data-c]');
      for (const c of cand) {
        const p = ph.find((x) => x.name === c.p.name); if (!p?.thumb) continue;
        const b = await getFile(p.thumb).catch(() => null) || await loadFile(p.thumb).catch(() => null); if (!b) continue;
        const prev = marks.find((m) => m.code === code && m.image === p.name);
        const w = p.w || 4000, h = p.h || 3000;
        const d = document.createElement('div'); d.className = 'gcpimg'; d.innerHTML = `<small>${esc(p.name)}</small><div style="position:relative"><img src="${URL.createObjectURL(b)}" style="width:100%;display:block"><i class="gm est" style="left:${c.px / w * 100}%;top:${c.py / h * 100}%"></i>${prev ? `<i class="gm" style="left:${prev.px / w * 100}%;top:${prev.py / h * 100}%"></i>` : ''}</div>`;
        d.querySelector('img').addEventListener('click', (e) => {
          const rc = e.target.getBoundingClientRect(), px = (e.clientX - rc.left) / rc.width * w, py = (e.clientY - rc.top) / rc.height * h;
          const i = marks.findIndex((m) => m.code === code && m.image === p.name); const m = { code, image: p.name, px, py, lat: g.latitude, lon: g.longitude, z: g.z || 0 };
          if (i >= 0) marks[i] = m; else marks.push(m);
          d.querySelectorAll('.gm:not(.est)').forEach((x) => x.remove()); d.querySelector('div').insertAdjacentHTML('beforeend', `<i class="gm" style="left:${px / w * 100}%;top:${py / h * 100}%"></i>`);
        });
        box.appendChild(d);
      }
      s.querySelector('[data-ok]').onclick = async () => { r.gcpMarksJSON = JSON.stringify(marks); await save(r); close(); toast(`${code}: ${marks.filter((m) => m.code === code).length} marca(s)`); location.reload(); };
    },
  });
}

// ---------- resultados de la nube (ODM) ----------
async function loadResults(r, files) {
  const lim = files.find((f) => /limites.*\.json$|bounds.*\.json$/i.test(f.name));
  let bounds = null;
  let mdsB = null;
  if (lim) { try { const j = JSON.parse(await lim.text()); bounds = j.ortomosaico || j.bounds || (Array.isArray(j) ? j : null); mdsB = j.mds || bounds; } catch {} }
  let n = 0;
  for (const f of files) {
    const name = `dron/${r.id}/odm_${f.name}`;
    if (/ortomosaico_web\.(png|jpg)$/i.test(f.name) && bounds) { await putFile(name, f); uploadFile(name, f).catch(() => {}); r.odmFile = name; r.odmBounds = JSON.stringify(bounds); n++; }
    else if (/mds_web\.(png|jpg)$/i.test(f.name) && bounds) { await putFile(name, f); uploadFile(name, f).catch(() => {}); r.dsmFile = name; r.dsmBounds = JSON.stringify(mdsB); n++; }
    else if (/\.(tif|tiff|laz|las|obj|pdf)$/i.test(f.name)) { await putFile(name, f); if (f.size < 48e6) uploadFile(name, f).catch(() => {}); const ex = JSON.parse(r.odmFilesJSON || '[]'); ex.push(name); r.odmFilesJSON = JSON.stringify([...new Set(ex)]); n++; }
  }
  if (!bounds && files.some((f) => /_web\.(png|jpg)$/i.test(f.name))) return toast('Falta limites.json: cárgalo junto con las imágenes.', 4000);
  r.odmStatus = `resultados cargados ${new Date().toLocaleString('es-CO')}`; await save(r); toast(`${n} archivo(s) del procesamiento cargados`); location.reload();
}
