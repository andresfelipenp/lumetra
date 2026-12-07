// Herramientas de manejo tipo OneSoil, gratis y sin señal: notas de campo con foto y GPS, rotación de cultivos,
// clima del lote (lluvia próxima, acumulados desde la siembra, grados-día), fecha y orden de cosecha,
// capas de suelo/EC → zonas → dosis variable, ensayos en franjas, informe semanal, compartir lote y aviso de imagen nueva.
import { freeNewest } from './sat-free.js';
import { esc, fmt, fmt0, dateStr, isoDay, num, toast, list, get, save, remove, defaults, getGPS, kv, toCSV, download, shareOrDownload, CROPS, crop as cropInfo, getFile, pickFiles, parseCSV } from './core.js';
import { kpi, empty, on, lineChart, barChart, card, confirmBox } from './ui.js';
import { uploadFile, loadFile, weather, cfg, cdseToken } from './cloud.js';
import { GeoMath, localXY, quantile } from './calc.js';
import { makeMap, locateControl } from './maps.js';
import { kml, shpPolygons, shpPoints, zip } from './gis.js';
import { pickupRoute } from './views-stones.js';
import { yieldSurface } from './views-field.js';
import { saveZoneMap } from './views-sat.js';
import { gridImage, vegRamp, ZONE_COLORS, ZONE_NAMES } from './zones.js';

const lotPts = (l) => JSON.parse(l?.boundaryJSON || '[]').map(([lat, lon]) => ({ lat, lon }));
const lotsOf = (pid) => list('lot', pid).sort((a, b) => String(a.name).localeCompare(String(b.name)));
const lotName = (id) => get(id)?.name || 'Sin lote';
const DAY = 864e5;
const slug = (t) => String(t || 'lote').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\W+/g, '_');
const today = () => new Date().toISOString().slice(0, 10);

// ======================================================================
// utilidades compartidas (también las usa la IA de enfermedades)
// ======================================================================

/** Reduce una foto a JPEG de máx. 1600 px (las fotos del iPhone pesan 3–6 MB). */
export async function fileToJpeg(file, max = 1600, q = 0.85) {
  const bmp = await createImageBitmap(file);
  const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.();
  return new Promise((res) => c.toBlob(res, 'image/jpeg', q));
}

/** Lote del proyecto que contiene el punto (o null). */
export function lotAt(pid, lat, lon) {
  if (!(lat && lon)) return null;
  return lotsOf(pid).find((l) => { const p = lotPts(l); return p.length >= 3 && GeoMath.contains(p, { lat, lon }); }) || null;
}

/** Botones «Tomar foto» (abre la cámara trasera) y «Galería». La foto llega como evento «lumetra-photo». */
export const cameraButtons = (label = 'Tomar foto') => `<div class="toolbar"><label class="btn primary">📷 ${esc(label)}<input type="file" accept="image/*" capture="environment" data-cam hidden></label><label class="btn">🖼️ Galería<input type="file" accept="image/*" data-cam hidden></label></div>`;
document.addEventListener('change', (e) => {
  const i = e.target; if (!i.matches?.('[data-cam]')) return;
  const f = i.files?.[0]; if (f) i.dispatchEvent(new CustomEvent('lumetra-photo', { detail: f, bubbles: true })); i.value = '';
});

/** Guarda la foto en el teléfono y la sube cuando haya señal (cola persistente). */
export async function storePhoto(name, blob) {
  try { await uploadFile(name, blob); } catch { const q = kv.get('upq', []); if (!q.includes(name)) q.push(name); kv.set('upq', q); }
  return name;
}
export async function retryUploads() {
  const q = kv.get('upq', []); if (!q.length || !navigator.onLine) return;
  const left = [];
  for (const n of q) { try { const b = await getFile(n); if (b) await uploadFile(n, b); } catch { left.push(n); } }
  kv.set('upq', left);
}
window.addEventListener('online', () => setTimeout(retryUploads, 3000));
setTimeout(retryUploads, 8000);

async function photoURL(name) { try { const b = await loadFile(name); return b ? URL.createObjectURL(b) : ''; } catch { return ''; } }

// ======================================================================
// 1. Notas de campo (OneSoil «Notes»): foto, GPS, categoría, estado y ruta para visitarlas
// ======================================================================
export const NOTE_CATS = [['plaga', '🐛', 'Plaga'], ['enfermedad', '🍂', 'Enfermedad'], ['maleza', '🌿', 'Maleza'], ['agua', '💧', 'Agua / drenaje'], ['nutricion', '🧪', 'Nutrición'], ['dano', '⚠️', 'Daño / falla'], ['muestreo', '🧫', 'Muestreo'], ['otro', '📍', 'Otro']];
const catOf = (k) => NOTE_CATS.find((c) => c[0] === k) || NOTE_CATS.at(-1);
const SEV = ['Sin daño', 'Leve', 'Moderado', 'Grave'];
const SEV_COL = ['#30d158', '#ffd60a', '#ff9f0a', '#ff453a'];

export async function notesView({ pid }) {
  const f = kv.get('noteFilter', { st: 'abierta', cat: '', lot: '' });
  const all = list('note', pid).sort((a, b) => b.date.localeCompare(a.date));
  const notes = all.filter((n) => (!f.st || n.status === f.st) && (!f.cat || n.category === f.cat) && (!f.lot || n.lotID === f.lot));
  const lots = lotsOf(pid);
  return {
    title: '📝 Notas de campo', back: `#/p/${pid}`,
    html: `<p class="muted">Toma la foto donde está el problema: la nota guarda el GPS, el lote y la fecha aunque no haya señal. Luego genera la ruta para visitar las abiertas.</p>
<div class="toolbar"><button class="btn primary" data-new>📷 Nueva nota con foto</button><button class="btn" data-new-nofoto>＋ Sin foto</button></div>
<div class="toolbar"><select data-fst><option value="">Todas</option><option value="abierta">Abiertas</option><option value="resuelta">Resueltas</option></select>
<select data-fcat><option value="">Toda categoría</option>${NOTE_CATS.map(([k, i, n]) => `<option value="${k}">${i} ${n}</option>`).join('')}</select>
<select data-flot><option value="">Todos los lotes</option>${lots.map((l) => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select></div>
<div class="map" data-map></div>
<div class="kpis">${kpi('Notas', fmt0(notes.length))}${kpi('Abiertas', fmt0(all.filter((n) => n.status === 'abierta').length))}${kpi('Graves', fmt0(all.filter((n) => n.status === 'abierta' && n.severity >= 3).length))}</div>
<div class="toolbar"><button class="btn" data-route>🧭 Ruta para visitarlas</button><button class="btn" data-kml>KML</button><button class="btn" data-csv>CSV</button><button class="btn" data-shp>SHP</button></div><div data-routeout></div>
<input type="file" accept="image/*" capture="environment" data-quick hidden>
<div class="list">${notes.map((n) => { const c = catOf(n.category); return `<a class="item" href="#/p/${pid}/nota/${n.id}"><b>${c[1]} ${esc(n.title || c[2])}</b><small>${esc(lotName(n.lotID))} · ${dateStr(n.date)} · <span style="color:${SEV_COL[n.severity] || ''}">${SEV[n.severity] || ''}</span> · ${n.status}${JSON.parse(n.photosJSON || '[]').length ? ' · 📷' : ''}</small></a>`; }).join('') || empty('No hay notas con este filtro.')}</div>`,
    mount(root) {
      const $ = (s) => root.querySelector(s);
      $('[data-fst]').value = f.st; $('[data-fcat]').value = f.cat; $('[data-flot]').value = f.lot;
      on(root, '[data-fst],[data-fcat],[data-flot]', 'change', () => { kv.set('noteFilter', { st: $('[data-fst]').value, cat: $('[data-fcat]').value, lot: $('[data-flot]').value }); location.reload(); });
      const map = makeMap($('[data-map]')); locateControl(map);
      const g = L.featureGroup().addTo(map);
      lots.forEach((l) => { const p = lotPts(l); if (p.length >= 3) L.polygon(p.map((q) => [q.lat, q.lon]), { color: '#ffd60a', weight: 1.5, fill: false }).addTo(g); });
      notes.filter((n) => n.latitude).forEach((n) => L.circleMarker([n.latitude, n.longitude], { radius: 8, color: '#fff', weight: 2, fillColor: SEV_COL[n.severity] || '#0a84ff', fillOpacity: 1 })
        .bindPopup(`<b>${catOf(n.category)[1]} ${esc(n.title || catOf(n.category)[2])}</b><br>${dateStr(n.date)}<br><a href="#/p/${pid}/nota/${n.id}">Abrir</a>`).addTo(g));
      setTimeout(() => { map.invalidateSize(); if (g.getLayers().length) map.fitBounds(g.getBounds().pad(0.2)); }, 150);
      async function create(file) {
        const n = defaults('note', pid);
        toast('📍 Tomando GPS…');
        try { const p = await getGPS(12000); Object.assign(n, { latitude: p.lat, longitude: p.lon, accuracyM: p.acc || 0 }); n.lotID = lotAt(pid, p.lat, p.lon)?.id || ''; } catch (e) { toast(e.message, 4000); }
        if (file) { const b = await fileToJpeg(file); const name = `notas/${n.id}_1.jpg`; await storePhoto(name, b); n.photosJSON = JSON.stringify([name]); }
        await save(n); location.hash = `#/p/${pid}/nota/${n.id}`;
      }
      on(root, '[data-new]', 'click', () => $('[data-quick]').click());
      $('[data-quick]').addEventListener('change', (e) => { const fl = e.target.files?.[0]; if (fl) create(fl); });
      on(root, '[data-new-nofoto]', 'click', () => create(null));
      const pts = () => notes.filter((n) => n.latitude);
      on(root, '[data-route]', 'click', async () => {
        const open = pts().filter((n) => n.status === 'abierta'); if (!open.length) return toast('No hay notas abiertas con GPS.');
        let start = null; try { const p = await getGPS(8000); start = { lat: p.lat, lon: p.lon }; } catch {}
        const r = pickupRoute(open.map((n) => ({ lat: n.latitude, lon: n.longitude })), start);
        const seq = r.order.map((i) => open[i]);
        L.polyline([...(start ? [[start.lat, start.lon]] : []), ...seq.map((n) => [n.latitude, n.longitude])], { color: '#0a84ff', weight: 3, dashArray: '6 5' }).addTo(g);
        $('[data-routeout]').innerHTML = `<div class="panel"><b>Ruta: ${fmt(r.dist / 1000, 2)} km · ${seq.length} paradas</b><ol>${seq.map((n) => `<li><a href="#/p/${pid}/nota/${n.id}">${catOf(n.category)[1]} ${esc(n.title || catOf(n.category)[2])}</a> <small>${esc(lotName(n.lotID))}</small></li>`).join('')}</ol>
<a class="btn" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/${seq.slice(0, 10).map((n) => `${n.latitude},${n.longitude}`).join('/')}">Abrir en Google Maps (primeras 10)</a></div>`;
      });
      const props = (n) => ({ categoria: catOf(n.category)[2], titulo: n.title, lote: lotName(n.lotID), fecha: isoDay(n.date), severidad: SEV[n.severity] || '', estado: n.status, texto: n.text });
      on(root, '[data-kml]', 'click', () => download('notas.kml', kml('Notas de campo', pts().map((n) => ({ name: n.title || catOf(n.category)[2], lat: n.latitude, lon: n.longitude, props: props(n) })))));
      on(root, '[data-csv]', 'click', () => download('notas.csv', toCSV([['categoria', 'titulo', 'lote', 'fecha', 'severidad', 'estado', 'lat', 'lon', 'texto'], ...notes.map((n) => { const p = props(n); return [p.categoria, p.titulo, p.lote, p.fecha, p.severidad, p.estado, n.latitude, n.longitude, p.texto]; })])));
      on(root, '[data-shp]', 'click', () => download('notas.zip', zip(shpPoints('notas', pts().map((n) => ({ lat: n.latitude, lon: n.longitude, props: props(n) })),
        [{ name: 'categoria', type: 'C', len: 20 }, { name: 'titulo', type: 'C', len: 60 }, { name: 'lote', type: 'C', len: 40 }, { name: 'fecha', type: 'C', len: 10 }, { name: 'severidad', type: 'C', len: 10 }, { name: 'estado', type: 'C', len: 10 }, { name: 'texto', type: 'C', len: 200 }]))));
    },
  };
}

export async function noteDetail({ pid, rid }) {
  const n = get(rid); if (!n) return { title: 'Nota', back: `#/p/${pid}/notas`, html: empty('Nota no encontrada.') };
  const photos = JSON.parse(n.photosJSON || '[]');
  const lots = lotsOf(pid);
  return {
    title: '📝 ' + (n.title || catOf(n.category)[2]), back: `#/p/${pid}/notas`,
    html: `<div class="photos" data-ph>${photos.map(() => '<div class="ph">⏳</div>').join('')}</div>
${cameraButtons('Añadir foto')}
<div class="frm">
<label class="fld"><span>Categoría</span><select data-k="category">${NOTE_CATS.map(([k, i, t]) => `<option value="${k}" ${k === n.category ? 'selected' : ''}>${i} ${t}</option>`).join('')}</select></label>
<label class="fld"><span>Título</span><input data-k="title" value="${esc(n.title)}" placeholder="ej. Foco de roya junto a la quebrada"></label>
<label class="fld"><span>Lote</span><select data-k="lotID"><option value="">Sin lote</option>${lots.map((l) => `<option value="${l.id}" ${l.id === n.lotID ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></label>
<label class="fld"><span>Severidad</span><select data-k="severity">${SEV.map((s, i) => `<option value="${i}" ${i === n.severity ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
<label class="fld"><span>Estado</span><select data-k="status">${['abierta', 'resuelta'].map((s) => `<option ${s === n.status ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
<label class="fld"><span>Fecha</span><input type="date" data-k="date" value="${isoDay(n.date)}"></label>
<label class="fld wide"><span>Observación / qué hacer</span><textarea data-k="text" rows="4">${esc(n.text)}</textarea></label></div>
<p class="muted">📍 ${n.latitude ? `${fmt(n.latitude, 6)}, ${fmt(n.longitude, 6)} (±${fmt0(n.accuracyM)} m)` : 'Sin GPS'} <button class="btn" data-gps>Actualizar GPS aquí</button>${n.latitude ? ` <a class="btn" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${n.latitude},${n.longitude}">🧭 Cómo llegar</a>` : ''}</p>
<div class="toolbar"><button class="btn primary" data-save>Guardar</button><a class="btn" href="#/p/${pid}/ia">🤖 Diagnosticar con IA</a><button class="btn" data-share>Compartir</button><button class="btn danger" data-del>Eliminar</button></div>`,
    async mount(root) {
      const $ = (s) => root.querySelector(s);
      const urls = await Promise.all(photos.map(photoURL));
      $('[data-ph]').innerHTML = urls.map((u) => (u ? `<a href="${u}" target="_blank"><img src="${u}" alt="foto"></a>` : '<div class="ph">Sin copia local</div>')).join('');
      const read = () => { root.querySelectorAll('[data-k]').forEach((i) => { n[i.dataset.k] = i.dataset.k === 'severity' ? +i.value : i.dataset.k === 'date' ? new Date(i.value + 'T12:00:00').toISOString() : i.value; }); };
      root.addEventListener('lumetra-photo', async (e) => {
        read(); const b = await fileToJpeg(e.detail); const name = `notas/${n.id}_${photos.length + 1}.jpg`;
        await storePhoto(name, b); photos.push(name); n.photosJSON = JSON.stringify(photos); await save(n); location.reload();
      });
      on(root, '[data-gps]', 'click', async () => { try { const p = await getGPS(); read(); Object.assign(n, { latitude: p.lat, longitude: p.lon, accuracyM: p.acc || 0 }); n.lotID = n.lotID || lotAt(pid, p.lat, p.lon)?.id || ''; await save(n); location.reload(); } catch (e) { toast(e.message); } });
      on(root, '[data-save]', 'click', async () => { read(); await save(n); toast('Nota guardada'); location.hash = `#/p/${pid}/notas`; });
      on(root, '[data-del]', 'click', async () => { if (await confirmBox('¿Eliminar esta nota?')) { await remove(n); location.hash = `#/p/${pid}/notas`; } });
      on(root, '[data-share]', 'click', async () => {
        read(); const txt = `${catOf(n.category)[1]} ${n.title || catOf(n.category)[2]} · ${lotName(n.lotID)} · ${dateStr(n.date)}\nSeveridad: ${SEV[n.severity]} · ${n.status}\n${n.text || ''}${n.latitude ? `\nhttps://maps.google.com/?q=${n.latitude},${n.longitude}` : ''}`;
        const files = []; for (const p of photos) { const b = await getFile(p).catch(() => null); if (b) files.push(new File([b], p.split('/').pop(), { type: 'image/jpeg' })); }
        if (navigator.share) { try { await navigator.share({ text: txt, ...(files.length && navigator.canShare?.({ files }) ? { files } : {}) }); return; } catch (e) { if (e.name === 'AbortError') return; } }
        await navigator.clipboard?.writeText(txt); toast('Texto copiado');
      });
    },
  };
}

// ======================================================================
// 2. Rotación de cultivos (OneSoil «Crop rotation»): temporadas por lote, familia y sugerencia
// ======================================================================
const FAMILY = { Arroz: 'Gramínea', Maíz: 'Gramínea', Pasto: 'Gramínea', Frijol: 'Leguminosa', Tomate: 'Solanácea', Papa: 'Solanácea', Pimentón: 'Solanácea' };
const PERENNIAL = ['Café', 'Cacao', 'Mango', 'Plátano', 'Aguacate', 'Cítricos'];
const NEXT = { Gramínea: ['Frijol', 'Tomate', 'Pimentón'], Leguminosa: ['Maíz', 'Arroz', 'Tomate'], Solanácea: ['Maíz', 'Frijol', 'Pasto'] };
export const CYCLE_DAYS = { Arroz: 120, Maíz: 120, Frijol: 90, Tomate: 110, Papa: 130, Pimentón: 120, Pasto: 45 };
const seasonsOf = (lid) => list('season').filter((s) => s.lotID === lid).sort((a, b) => (b.year - a.year) || String(b.season).localeCompare(String(a.season)));

export function rotationAdvice(lot) {
  const ss = seasonsOf(lot.id), last = ss[0]?.crop || lot.crop;
  if (PERENNIAL.includes(last)) return { text: `${last} es perenne: no se rota. Renueva por zoca o resiembra por sectores.`, ok: true };
  const fam = FAMILY[last]; if (!fam) return { text: 'Registra las temporadas para recibir una sugerencia.', ok: true };
  const prev = ss.slice(0, 3).map((s) => FAMILY[s.crop]);
  const mono = prev.length >= 2 && prev.every((f) => f === fam);
  return { text: `${mono ? `⚠️ ${prev.length} temporadas seguidas de ${fam.toLowerCase()}s: aumenta plagas, enfermedades y desgaste del suelo. ` : ''}Siguiente sugerida: ${NEXT[fam].join(', ')} (otra familia que corta el ciclo de plagas${fam === 'Gramínea' ? ' y una leguminosa fija nitrógeno' : ''}).`, ok: !mono, next: NEXT[fam][0] };
}

export async function rotationView({ pid }) {
  const lots = lotsOf(pid), y = new Date().getFullYear(), years = [y - 3, y - 2, y - 1, y, y + 1];
  const cell = (l, yr, s) => { const r = list('season').find((x) => x.lotID === l.id && x.year === yr && x.season === s); return `<td data-cell="${l.id}|${yr}|${s}" class="rot" style="${r ? `background:#${(CROPS.findIndex((c) => c.name === r.crop) * 2654435761 >>> 8).toString(16).padStart(6, '0').slice(0, 6)}33` : ''}">${r ? `${esc(r.crop)}${r.yieldTHa ? `<small>${fmt(r.yieldTHa, 1)} t/ha</small>` : ''}` : '＋'}</td>`; };
  return {
    title: '🔄 Rotación de cultivos', back: `#/p/${pid}`,
    html: `<p class="muted">Toca una casilla para registrar qué se sembró en cada temporada (A = primer semestre, B = segundo). La app avisa monocultivo y sugiere el siguiente cultivo.</p>
<div class="tablewrap"><table class="tbl"><thead><tr><th>Lote</th>${years.map((yr) => `<th colspan="2">${yr}</th>`).join('')}</tr><tr><th></th>${years.map(() => '<th>A</th><th>B</th>').join('')}</tr></thead>
<tbody>${lots.map((l) => `<tr><th>${esc(l.name)}</th>${years.map((yr) => cell(l, yr, 'A') + cell(l, yr, 'B')).join('')}</tr>`).join('')}</tbody></table></div>
${lots.length ? '' : empty('Crea primero los lotes.')}
<h3>Sugerencias</h3><div class="list">${lots.map((l) => { const a = rotationAdvice(l); return `<div class="item"><b>${esc(l.name)}</b><small class="${a.ok ? '' : 'orange'}">${esc(a.text)}</small></div>`; }).join('')}</div>
<button class="btn" data-csv>Exportar CSV</button>`,
    mount(root) {
      on(root, '[data-cell]', 'click', async (e, td) => {
        const [lid, yr, s] = td.dataset.cell.split('|');
        let r = list('season').find((x) => x.lotID === lid && x.year === +yr && x.season === s);
        const { modal } = await import('./ui.js');
        modal(`<h3>${esc(lotName(lid))} · ${yr}-${s}</h3><div class="frm">
<label class="fld"><span>Cultivo</span><select data-c>${CROPS.map((c) => `<option ${c.name === (r?.crop || get(lid)?.crop) ? 'selected' : ''}>${c.name}</option>`).join('')}</select></label>
<label class="fld"><span>Variedad</span><input data-v value="${esc(r?.variety || '')}"></label>
<label class="fld"><span>Siembra</span><input type="date" data-sw value="${isoDay(r?.sowingDate)}"></label>
<label class="fld"><span>Cosecha</span><input type="date" data-hv value="${isoDay(r?.harvestDate)}"></label>
<label class="fld"><span>Rendimiento (t/ha)</span><input type="number" step="any" data-y value="${r?.yieldTHa || ''}"></label></div>
<div class="toolbar"><button class="btn primary" data-ok>Guardar</button>${r ? '<button class="btn danger" data-rm>Quitar</button>' : ''}</div>`, {
          onOpen(box, close) {
            box.querySelector('[data-ok]').onclick = async () => {
              r = r || { ...defaults('season', get(lid)?.projectID || pid), lotID: lid, year: +yr, season: s };
              const v = (q) => box.querySelector(q).value;
              Object.assign(r, { crop: v('[data-c]'), variety: v('[data-v]'), sowingDate: v('[data-sw]') ? v('[data-sw]') + 'T12:00:00Z' : '', harvestDate: v('[data-hv]') ? v('[data-hv]') + 'T12:00:00Z' : '', yieldTHa: num(v('[data-y]')) });
              await save(r); close(); location.reload();
            };
            box.querySelector('[data-rm]')?.addEventListener('click', async () => { await remove(r); location.reload(); });
          },
        });
      });
      on(root, '[data-csv]', 'click', () => download('rotacion.csv', toCSV([['lote', 'anio', 'temporada', 'cultivo', 'variedad', 'siembra', 'cosecha', 't_ha'], ...lots.flatMap((l) => seasonsOf(l.id).map((s) => [l.name, s.year, s.season, s.crop, s.variety, isoDay(s.sowingDate), isoDay(s.harvestDate), s.yieldTHa]))])));
    },
  };
}

// ======================================================================
// 3. Clima del lote: lluvia de las próximas horas (cada 15 min), acumulados desde la siembra, grados-día, cosecha
// ======================================================================
async function climateSince(lat, lon, from) {
  const end = new Date(Date.now() - 6 * DAY).toISOString().slice(0, 10);
  const days = [];
  if (from < end) {
    const q = new URLSearchParams({ latitude: lat.toFixed(4), longitude: lon.toFixed(4), start_date: from, end_date: end, daily: 'temperature_2m_max,temperature_2m_min,precipitation_sum,et0_fao_evapotranspiration', timezone: 'auto' });
    const r = await fetch('https://archive-api.open-meteo.com/v1/archive?' + q); if (!r.ok) throw new Error('No se pudo leer el clima histórico.');
    const D = (await r.json()).daily || {};
    (D.time || []).forEach((t, i) => days.push({ date: t, tmax: D.temperature_2m_max[i], tmin: D.temperature_2m_min[i], rain: D.precipitation_sum[i] || 0, et0: D.et0_fao_evapotranspiration[i] || 0 }));
  }
  const w = await weather(lat, lon);
  const seen = new Set(days.map((d) => d.date));
  w.past.filter((d) => d.date >= from && !seen.has(d.date)).forEach((d) => days.push(d));
  return { days: days.filter((d) => d.tmax != null).sort((a, b) => a.date.localeCompare(b.date)), w };
}
async function nowcast(lat, lon) {
  const q = new URLSearchParams({ latitude: lat.toFixed(4), longitude: lon.toFixed(4), minutely_15: 'precipitation,precipitation_probability', forecast_minutely_15: '16', timezone: 'auto' });
  const r = await fetch('https://api.open-meteo.com/v1/forecast?' + q); if (!r.ok) throw new Error('Sin pronóstico');
  const d = await r.json(), M = d.minutely_15 || {}, off = (d.utc_offset_seconds || 0) * 1000;
  return (M.time || []).map((t, i) => ({ time: Date.parse(t + 'Z') - off, rain: M.precipitation?.[i] || 0, prob: M.precipitation_probability?.[i] ?? null }));
}

export function harvestByCycle(lot) {
  const sow = lot.plantingDate || seasonsOf(lot.id)[0]?.sowingDate; const cyc = kv.get('ciclo_' + lot.id) || CYCLE_DAYS[lot.crop];
  if (!sow || !cyc || PERENNIAL.includes(lot.crop)) return null;
  return { date: new Date(Date.parse(sow) + cyc * DAY).toISOString(), cyc, sow };
}

export async function climaLot({ pid, lid }) {
  const lot = get(lid); if (!lot) return { title: 'Clima', html: empty('Lote no encontrado.') };
  const lat = lot.centerLat, lon = lot.centerLon;
  const C = cropInfo(lot.crop), tb = lot.baseTempC || C.tb || 10, kc = lot.kc || C.kc || 1;
  const sow = isoDay(lot.plantingDate || seasonsOf(lid)[0]?.sowingDate) || new Date(Date.now() - 90 * DAY).toISOString().slice(0, 10);
  const hv = harvestByCycle(lot);
  return {
    title: '🌦️ Clima · ' + (lot.name || 'Lote'), back: `#/p/${pid}/lote/${lid}`,
    html: `${lat ? '' : '<p class="orange">El lote no tiene borde: dibújalo para usar su ubicación.</p>'}
<div class="panel"><h3>Lluvia en las próximas 4 horas (cada 15 min)</h3><div data-now><p class="muted">⏳ Consultando…</p></div>
<p class="muted small">Pronóstico de modelo numérico (Open‑Meteo) por intervalos de 15 min; no es un radar. Úsalo para decidir si aplicar o cosechar en las próximas horas.</p></div>
<div class="panel"><h3>Desde la siembra</h3><div class="toolbar"><label>Siembra <input type="date" data-sow value="${sow}"></label><label>Ciclo (días) <input type="number" data-cyc value="${kv.get('ciclo_' + lid) || CYCLE_DAYS[lot.crop] || ''}" style="width:5rem"></label><button class="btn" data-run>Recalcular</button></div>
<div data-acc><p class="muted">⏳ Cargando clima histórico…</p></div></div>
<p class="muted small">Grados-día = Σ max(0, (Tmáx+Tmín)/2 − Tb) con Tb = ${fmt(tb, 1)} °C (${esc(lot.crop)}). ETc = Kc × ET₀ (FAO‑56) con Kc = ${fmt(kc, 2)}. Balance = lluvia − ETc (sin riego ni escorrentía).</p>`,
    mount(root) {
      const $ = (s) => root.querySelector(s);
      if (!lat) return;
      const cacheK = 'wx_' + lid;
      const paintNow = (rows) => {
        const tot = rows.reduce((a, r) => a + r.rain, 0), first = rows.find((r) => r.rain >= 0.1);
        $('[data-now]').innerHTML = `<div class="kpis">${kpi('Lluvia 4 h', fmt(tot, 1) + ' mm')}${kpi('Empieza', first ? new Date(first.time).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }) : 'sin lluvia')}</div>
${barChart(rows.map((r) => [new Date(r.time).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }), r.rain, r.rain >= 0.5 ? '#0a84ff' : '#64d2ff']), { h: 130, fmtV: (v) => (v ? v.toFixed(1) : '') })}`;
      };
      nowcast(lat, lon).then(paintNow).catch(() => ($('[data-now]').innerHTML = '<p class="muted">Sin señal: el pronóstico de lluvia necesita internet.</p>'));
      async function run() {
        const from = $('[data-sow]').value, cyc = +$('[data-cyc]').value; if (cyc) kv.set('ciclo_' + lid, cyc);
        if (from && !lot.plantingDate) { lot.plantingDate = from + 'T12:00:00Z'; save(lot); }
        const out = $('[data-acc]');
        let data = kv.get(cacheK);
        try { const r = await climateSince(lat, lon, from); data = { from, days: r.days, at: Date.now() }; kv.set(cacheK, data); }
        catch (e) { if (!data) return (out.innerHTML = `<p class="red">${esc(e.message)} Sin datos guardados.</p>`); }
        const days = data.days.filter((d) => d.date >= from);
        let gdd = 0, rain = 0, etc = 0; const sG = [], sR = [], sE = [];
        days.forEach((d) => { const t = Date.parse(d.date); gdd += Math.max(0, (d.tmax + d.tmin) / 2 - tb); rain += d.rain; etc += d.et0 * kc; sG.push([t, gdd]); sR.push([t, rain]); sE.push([t, etc]); });
        const dd = days.length, hvD = cyc ? new Date(Date.parse(from) + cyc * DAY) : null;
        const last7 = days.slice(-7).reduce((a, d) => a + d.rain, 0), gddDay = dd ? gdd / dd : 0;
        out.innerHTML = `<div class="kpis">${kpi('Días', fmt0(dd))}${kpi('Lluvia', fmt0(rain) + ' mm', `últimos 7 días ${fmt0(last7)} mm`)}${kpi('ETc', fmt0(etc) + ' mm')}${kpi('Balance', fmt0(rain - etc) + ' mm', rain - etc < 0 ? '<span class="orange">déficit</span>' : 'excedente')}${kpi('Grados-día', fmt0(gdd), `${fmt(gddDay, 1)} por día`)}${hvD ? kpi('Cosecha estimada', dateStr(hvD), `${fmt0((hvD - Date.now()) / DAY)} días`) : ''}</div>
${lineChart([{ name: 'Lluvia', color: '#0a84ff', pts: sR }, { name: 'ETc', color: '#ff9f0a', pts: sE }], { yLabel: 'mm acumulados', xFmt: (x) => new Date(x).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' }) })}
<p class="muted small">Azul: lluvia acumulada · Naranja: ETc acumulada.</p>
${lineChart([{ name: 'GDD', color: '#30d158', pts: sG }], { yLabel: 'Grados-día', xFmt: (x) => new Date(x).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' }) })}
<p class="muted small">Actualizado ${new Date(data.at).toLocaleString('es-CO')}${navigator.onLine ? '' : ' (sin señal: datos guardados)'}.</p>`;
      }
      on(root, '[data-run]', 'click', run); run();
    },
  };
}

// ======================================================================
// 4. Fecha y orden de cosecha (OneSoil «Harvest date» con NDVI): pico de vigor y caída de la curva
// ======================================================================
export function harvestByNDVI(series) {
  const s = (series || []).filter((x) => Number.isFinite(x.mean)).map((x) => ({ t: Date.parse(x.date), v: x.mean })).sort((a, b) => a.t - b.t).filter((x) => x.t > Date.now() - 240 * DAY);
  if (s.length < 4) return { state: 'Faltan fechas', note: 'Se necesitan al menos 4 fechas despejadas en los últimos 8 meses.' };
  const pk = s.reduce((a, b) => (b.v > a.v ? b : a)), last = s.at(-1), drop = (pk.v - last.v) / pk.v * 100;
  const after = s.filter((x) => x.t >= pk.t);
  const target = Math.max(0.3, pk.v * 0.55);
  let est = null;
  if (after.length >= 3) {
    const n = after.length, mx = after.reduce((a, x) => a + x.t, 0) / n, my = after.reduce((a, x) => a + x.v, 0) / n;
    const b = after.reduce((a, x) => a + (x.t - mx) * (x.v - my), 0) / (after.reduce((a, x) => a + (x.t - mx) ** 2, 0) || 1);
    if (b < 0) est = mx + (target - my) / b;
  }
  const state = last.v <= target ? 'Listo para cosechar' : drop > 10 ? 'Madurando (NDVI bajando)' : last.t - pk.t < 20 * DAY ? 'Cerca del pico de vigor' : 'Creciendo';
  return { state, peak: pk, last, drop, est: est && est > Date.now() - 30 * DAY ? est : null, target };
}

export async function harvestView({ pid }) {
  const rows = lotsOf(pid).map((l) => {
    const perennial = PERENNIAL.includes(l.crop), cyc = harvestByCycle(l), nd = harvestByNDVI(kv.get('ndvi_' + l.id)?.series);
    const when = nd.est || (cyc ? Date.parse(cyc.date) : null);
    return { l, perennial, cyc, nd, when };
  }).sort((a, b) => (a.perennial - b.perennial) || ((a.when ?? 9e15) - (b.when ?? 9e15)));
  return {
    title: '🌾 Fecha y orden de cosecha', back: `#/p/${pid}`,
    html: `<p class="muted">Ordena los lotes por fecha probable de cosecha. Usa la curva NDVI de Sentinel‑2 (pico de vigor y caída al madurar) cuando el lote tiene fechas guardadas en Satélite; si no, la fecha de siembra + ciclo del cultivo.</p>
<div class="list">${rows.map(({ l, perennial, cyc, nd, when }, i) => `<a class="item" href="#/p/${pid}/sat/${l.id}"><b>${perennial ? '·' : i + 1}. ${esc(l.name)} <small>${esc(l.crop)}</small></b>
<small>${perennial ? 'Perenne: cosecha por floración y llenado (registra pesajes).' : `${when ? `📅 ${dateStr(when)} (${fmt0((when - Date.now()) / DAY)} días)` : 'Sin fecha'} · ${nd.peak ? `NDVI pico ${fmt(nd.peak.v, 2)} el ${dateStr(nd.peak.t)}, ahora ${fmt(nd.last.v, 2)} (−${fmt0(nd.drop)} %) · ${nd.state}` : esc(nd.note || '')}${cyc ? ` · por ciclo ${dateStr(cyc.date)}` : ''}`}</small></a>`).join('') || empty('Crea primero los lotes.')}</div>
<p class="muted small">Estimación NDVI: regresión lineal de las fechas posteriores al pico hasta NDVI = máx(0,30; 55 % del pico). Verifica en campo (humedad de grano, color, días de floración).</p>`,
  };
}

// ======================================================================
// 5. Capas del lote → zonas → dosis variable (OneSoil «prescripción por análisis de suelo o EC»)
// ======================================================================
const SOIL_PROPS = [['pH', 'pH', ''], ['organicMatterPct', 'Materia orgánica', '%'], ['pPpm', 'Fósforo', 'ppm'], ['kCmol', 'Potasio', 'cmol/kg'], ['caCmol', 'Calcio', 'cmol/kg'], ['mgCmol', 'Magnesio', 'cmol/kg'], ['alCmol', 'Aluminio', 'cmol/kg'], ['cecCmol', 'CIC', 'cmol/kg'], ['ecDsM', 'Conductividad (EC)', 'dS/m'], ['moisturePct', 'Humedad', '%']];
export async function layersView({ pid }) {
  const lots = lotsOf(pid).filter((l) => lotPts(l).length >= 3);
  return {
    title: '🧪 Capas de suelo y EC → zonas', back: `#/p/${pid}`,
    html: `<p class="muted">Convierte los análisis de suelo con GPS, o un archivo de conductividad eléctrica (EC) / sensor, en un mapa interpolado (IDW) y en zonas. Las zonas se usan en Satélite → Dosis variable para exportar la prescripción (SHP con RATE).</p>
<div class="frm"><label class="fld"><span>Lote</span><select data-lot>${lots.map((l) => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select></label>
<label class="fld"><span>Fuente</span><select data-src><option value="soil">Muestras de suelo del proyecto</option><option value="csv">Archivo CSV (lat, lon, valor)</option></select></label>
<label class="fld"><span>Propiedad</span><select data-prop>${SOIL_PROPS.map(([k, n, u]) => `<option value="${k}">${n}${u ? ` (${u})` : ''}</option>`).join('')}</select></label></div>
<div class="toolbar"><button class="btn primary" data-run>Interpolar</button></div>
<div class="map tall" data-map></div><div class="legend" data-leg></div><div data-out></div>${lots.length ? '' : empty('Dibuja primero el borde de un lote.')}`,
    mount(root) {
      const $ = (s) => root.querySelector(s);
      const map = makeMap($('[data-map]')); locateControl(map); let layer = L.layerGroup().addTo(map), csvRows = null, last = null;
      const draw = () => { layer.clearLayers(); const l = get($('[data-lot]').value); if (!l) return; const b = L.polygon(lotPts(l).map((p) => [p.lat, p.lon]), { color: '#ffd60a', weight: 2, fill: false }).addTo(layer); setTimeout(() => { map.invalidateSize(); map.fitBounds(b.getBounds().pad(0.15)); }, 100); };
      draw(); on(root, '[data-lot]', 'change', draw);
      on(root, '[data-src]', 'change', async () => {
        if ($('[data-src]').value !== 'csv') return;
        const [f] = await pickFiles('.csv,.txt'); if (!f) return;
        const rows = parseCSV(await f.text()), H = rows[0].map((h) => h.toLowerCase().trim());
        const iLat = H.findIndex((h) => /^(lat|latitud|y)$/.test(h)), iLon = H.findIndex((h) => /^(lon|lng|long|longitud|x)$/.test(h));
        const iV = H.findIndex((_, i) => i !== iLat && i !== iLon && rows.slice(1, 6).every((r) => Number.isFinite(parseFloat(String(r[i]).replace(',', '.')))));
        if (iLat < 0 || iLon < 0 || iV < 0) return toast('El CSV necesita columnas lat, lon y una columna numérica.', 4000);
        csvRows = rows.slice(1).map((r) => ({ latitude: num(r[iLat]), longitude: num(r[iLon]), v: num(r[iV]) })).filter((r) => r.latitude && r.longitude);
        $('[data-prop]').innerHTML = `<option value="csv">${esc(rows[0][iV])}</option>`; toast(`${csvRows.length} puntos leídos`);
      });
      on(root, '[data-run]', 'click', () => {
        const l = get($('[data-lot]').value); if (!l) return;
        const key = $('[data-prop]').value, P = SOIL_PROPS.find((p) => p[0] === key) || [key, $('[data-prop]').selectedOptions[0].text, ''];
        const src = $('[data-src]').value === 'csv' && csvRows ? csvRows : list('soil', pid).filter((s) => s.latitude && s[key] > 0 && (s.lotID === l.id || GeoMath.contains(lotPts(l), { lat: s.latitude, lon: s.longitude }))).map((s) => ({ latitude: s.latitude, longitude: s.longitude, v: s[key] }));
        if (src.length < 3) return ($('[data-out]').innerHTML = empty(`Se necesitan al menos 3 puntos con ${esc(P[1])} dentro del lote (hay ${src.length}). Registra muestras de suelo con GPS o importa un CSV.`));
        const S = yieldSurface(src.map((r) => ({ latitude: r.latitude, longitude: r.longitude, kg: r.v })), lotPts(l));
        const lo = S.min, hi = S.max, g = S.grid;
        layer.clearLayers(); draw();
        L.imageOverlay(gridImage(g, (k) => (Number.isFinite(g.vals[k]) ? vegRamp((g.vals[k] - lo) / ((hi - lo) || 1)) : null)), g.bounds, { opacity: 0.85 }).addTo(layer);
        src.forEach((r) => L.circleMarker([r.latitude, r.longitude], { radius: 4, color: '#000', weight: 1, fillColor: '#fff', fillOpacity: 1 }).bindTooltip(fmt(r.v, 2)).addTo(layer));
        $('[data-leg]').innerHTML = `<span>${fmt(lo, 2)}</span><i style="background:linear-gradient(90deg,${[0, 0.5, 1].map((f) => `rgb(${vegRamp(f)})`).join(',')})"></i><span>${fmt(hi, 2)} ${esc(P[1])}</span>`;
        last = { l, S, P };
        $('[data-out]').innerHTML = `<div class="kpis">${kpi('Puntos', fmt0(src.length))}${kpi('Celda', fmt0(S.cell) + ' m')}${kpi('Error LOOCV', S.cv ? fmt(S.cv.rmse, 2) : '—')}</div>
<div class="list">${S.zones.map((z) => `<div class="item"><b><i class="sw" style="background:rgb(${ZONE_COLORS[z.z]})"></i> ${ZONE_NAMES[z.z]}</b><small>${fmt(z.ha, 2)} ha · media ${fmt(z.mean, 2)} ${esc(P[2])}</small></div>`).join('')}</div>
<p class="muted small">Con pocos puntos el mapa es una aproximación: OneSoil y las guías de agricultura de precisión recomiendan ≥ 1 muestra por hectárea o sensores de EC en pasadas.</p>
<div class="toolbar"><button class="btn primary" data-savez>Guardar como mapa de zonas → dosis variable</button></div>`;
      });
      on(root, '[data-savez]', 'click', async () => {
        if (!last) return; const { l, S, P } = last;
        await saveZoneMap(pid, l.id, S.grid, S.grid.vals, S.grid.cls, { source: 'capa', index: P[0], label: `${P[1]} · ${dateStr(new Date())}`, lo: S.min, hi: S.max, unit: P[2] });
        kv.set('satTab', 'rx'); toast('Mapa de zonas guardado'); location.hash = `#/p/${pid}/sat/${l.id}`;
      });
    },
  };
}

// ======================================================================
// 6. Ensayos en franjas (OneSoil «VRA trials»): diseño en bloques al azar, SHP y análisis con pesajes
// ======================================================================
function clipBand(poly, a, b) { // poly en (u,v); conserva a ≤ v ≤ b (Sutherland–Hodgman)
  const cut = (P, inside, inter) => { const out = []; P.forEach((cur, i) => { const prev = P[(i + P.length - 1) % P.length]; const ci = inside(cur), pi = inside(prev); if (ci) { if (!pi) out.push(inter(prev, cur)); out.push(cur); } else if (pi) out.push(inter(prev, cur)); }); return out; };
  const at = (k) => (p, q) => { const t = (k - p[1]) / (q[1] - p[1]); return [p[0] + t * (q[0] - p[0]), k]; };
  return cut(cut(poly, (p) => p[1] >= a, at(a)), (p) => p[1] <= b, at(b));
}
const shuffle = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

export function designStrips(lot, { heading = 0, widthM = 12, treatments, reps = 3 }) {
  const pts = lotPts(lot), c = pts.reduce((a, p) => ({ lat: a.lat + p.lat / pts.length, lon: a.lon + p.lon / pts.length }), { lat: 0, lon: 0 });
  const T = localXY(c.lat, c.lon), th = heading * Math.PI / 180, cs = Math.cos(th), sn = Math.sin(th);
  const toUV = ([x, y]) => [x * sn + y * cs, -x * cs + y * sn]; // u a lo largo del rumbo, v perpendicular
  const fromUV = ([u, v]) => [u * sn - v * cs, u * cs + v * sn];
  const poly = pts.map((p) => toUV(T.xy(p.lat, p.lon))), vs = poly.map((p) => p[1]);
  const v0 = Math.min(...vs), v1 = Math.max(...vs), n = treatments.length * reps, avail = Math.floor((v1 - v0) / widthM);
  if (avail < n) throw new Error(`Caben ${avail} franjas de ${widthM} m y el diseño necesita ${n}. Reduce el ancho, las repeticiones o los tratamientos.`);
  const off = v0 + ((v1 - v0) - n * widthM) / 2, order = [];
  for (let r = 0; r < reps; r++) shuffle(treatments.map((_, i) => i)).forEach((ti) => order.push([r + 1, ti]));
  return order.map(([block, ti], i) => {
    const ring = clipBand(poly, off + i * widthM, off + (i + 1) * widthM).map((p) => { const [lat, lon] = T.ll(...fromUV(p)); return { lat, lon }; });
    return { i: i + 1, block, trt: treatments[ti].name, rate: treatments[ti].rate, pts: ring, areaHa: ring.length >= 3 ? GeoMath.measure(ring).areaM2 / 1e4 : 0 };
  }).filter((s) => s.pts.length >= 3);
}

// p de la distribución F con la beta incompleta regularizada (Numerical Recipes)
function betacf(a, b, x) { let c = 1, d = 1 - (a + b) * x / (a + 1); d = 1 / (Math.abs(d) < 1e-30 ? 1e-30 : d); let h = d; for (let m = 1; m <= 200; m++) { const m2 = 2 * m; let aa = m * (b - m) * x / ((a - 1 + m2) * (a + m2)); d = 1 + aa * d; d = 1 / (Math.abs(d) < 1e-30 ? 1e-30 : d); c = 1 + aa / c; h *= d * c; aa = -(a + m) * (a + b + m) * x / ((a + m2) * (a + 1 + m2)); d = 1 + aa * d; d = 1 / (Math.abs(d) < 1e-30 ? 1e-30 : d); c = 1 + aa / c; const del = d * c; h *= del; if (Math.abs(del - 1) < 3e-9) break; } return h; }
function lgamma(z) { const g = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5]; let x = z, y = z, t = x + 5.5; t -= (x + 0.5) * Math.log(t); let s = 1.000000000190015; g.forEach((c) => (s += c / ++y)); return -t + Math.log(2.5066282746310005 * s / x); }
function ibeta(a, b, x) { if (x <= 0) return 0; if (x >= 1) return 1; const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x)); return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b; }
export const fPValue = (F, d1, d2) => (F > 0 ? ibeta(d2 / 2, d1 / 2, d2 / (d2 + d1 * F)) : 1);

const T975 = (df) => [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.160, 2.145, 2.131, 2.120, 2.110, 2.101, 2.093, 2.086][df - 1] || (df < 30 ? 2.05 : df < 60 ? 2.02 : 1.98);
/** ANOVA de bloques completos al azar: y[bloque][tratamiento]. */
export function anovaRCBD(data, trts, blocks) {
  const cells = []; blocks.forEach((b) => trts.forEach((t) => { const v = data[b]?.[t]; if (Number.isFinite(v)) cells.push({ b, t, v }); }));
  const N = cells.length, t = trts.length, r = blocks.length; if (N !== t * r || t < 2 || r < 2) return null;
  const G = cells.reduce((a, c) => a + c.v, 0) / N;
  const mt = Object.fromEntries(trts.map((x) => [x, cells.filter((c) => c.t === x).reduce((a, c) => a + c.v, 0) / r]));
  const mb = Object.fromEntries(blocks.map((x) => [x, cells.filter((c) => c.b === x).reduce((a, c) => a + c.v, 0) / t]));
  const SST = cells.reduce((a, c) => a + (c.v - G) ** 2, 0), SSt = r * trts.reduce((a, x) => a + (mt[x] - G) ** 2, 0), SSb = t * blocks.reduce((a, x) => a + (mb[x] - G) ** 2, 0);
  const SSe = Math.max(0, SST - SSt - SSb), dft = t - 1, dfe = (t - 1) * (r - 1), MSe = SSe / dfe, F = MSe > 0 ? (SSt / dft) / MSe : Infinity;
  return { means: mt, F, p: Number.isFinite(F) ? fPValue(F, dft, dfe) : 0, cv: G ? Math.sqrt(MSe) / G * 100 : 0, dft, dfe, MSe, lsd: T975(dfe) * Math.sqrt(2 * MSe / r) };
}

export async function trialsView({ pid }) {
  const lots = lotsOf(pid).filter((l) => lotPts(l).length >= 3), trials = list('trial', pid).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return {
    title: '🧪 Ensayos en franjas', back: `#/p/${pid}`,
    html: `<p class="muted">Compara dosis, variedades o productos en tu propio lote con franjas en bloques al azar. Exporta el SHP (campo RATE) a la consola, cosecha cada franja y la app calcula si la diferencia es real (ANOVA) y cuál deja más plata.</p>
<div class="panel"><h3>Nuevo ensayo</h3><div class="frm">
<label class="fld"><span>Nombre</span><input data-name placeholder="ej. Dosis de N 2026B"></label>
<label class="fld"><span>Lote</span><select data-lot>${lots.map((l) => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select></label>
<label class="fld"><span>Producto</span><input data-prod placeholder="Urea 46 %"></label><label class="fld"><span>Unidad</span><input data-unit value="kg/ha"></label>
<label class="fld wide"><span>Tratamientos (nombre=dosis, separados por coma)</span><input data-trts value="Testigo=0, Media=100, Alta=200"></label>
<label class="fld"><span>Repeticiones (bloques)</span><input type="number" data-reps value="3" min="2" max="8"></label>
<label class="fld"><span>Ancho de franja (m) — múltiplo del implemento</span><input type="number" data-w value="12"></label>
<label class="fld"><span>Rumbo de las franjas (°)</span><input type="number" data-hd value="0"></label></div>
<div class="toolbar"><button class="btn primary" data-design>Diseñar franjas</button></div><div class="map tall" data-map></div><div data-dout></div></div>
<h3>Ensayos</h3><div class="list">${trials.map((t) => `<a class="item" href="#/p/${pid}/ensayo/${t.id}"><b>${esc(t.name)}</b><small>${esc(lotName(t.lotID))} · ${JSON.parse(t.treatmentsJSON).length} tratamientos × ${t.reps} bloques · ${t.status}</small></a>`).join('') || empty('Aún no hay ensayos.')}</div>`,
    mount(root) {
      const $ = (s) => root.querySelector(s);
      const map = makeMap($('[data-map]')); const layer = L.layerGroup().addTo(map); let design = null;
      const COLORS = ['#ff453a', '#ffd60a', '#30d158', '#0a84ff', '#bf5af2', '#ff9f0a', '#64d2ff'];
      on(root, '[data-design]', 'click', () => {
        const l = get($('[data-lot]').value); if (!l) return toast('Elige un lote con borde.');
        const treatments = $('[data-trts]').value.split(',').map((s) => s.trim()).filter(Boolean).map((s) => { const [n, r] = s.split('='); return { name: n.trim(), rate: num(r) }; });
        if (treatments.length < 2) return toast('Pon al menos 2 tratamientos.');
        try { design = { l, treatments, reps: +$('[data-reps]').value, widthM: num($('[data-w]').value), heading: num($('[data-hd]').value) }; design.strips = designStrips(l, design); } catch (e) { return toast(e.message, 5000); }
        layer.clearLayers();
        const b = L.polygon(lotPts(l).map((p) => [p.lat, p.lon]), { color: '#ffd60a', weight: 2, fill: false }).addTo(layer);
        design.strips.forEach((s) => L.polygon(s.pts.map((p) => [p.lat, p.lon]), { color: '#000', weight: 0.5, fillColor: COLORS[treatments.findIndex((t) => t.name === s.trt) % COLORS.length], fillOpacity: 0.6 }).bindTooltip(`${s.i}: ${s.trt} (${s.rate}) · bloque ${s.block}`).addTo(layer));
        setTimeout(() => { map.invalidateSize(); map.fitBounds(b.getBounds().pad(0.1)); }, 80);
        $('[data-dout]').innerHTML = `<p>${design.strips.length} franjas · ${treatments.map((t, i) => `<i class="sw" style="background:${COLORS[i % COLORS.length]}"></i> ${esc(t.name)}`).join(' ')}</p><button class="btn primary" data-savet>Guardar ensayo</button>`;
      });
      on(root, '[data-savet]', 'click', async () => {
        const t = defaults('trial', pid);
        Object.assign(t, { name: $('[data-name]').value || 'Ensayo ' + dateStr(new Date()), lotID: design.l.id, product: $('[data-prod]').value, unit: $('[data-unit]').value, reps: design.reps, widthM: design.widthM, heading: design.heading, treatmentsJSON: JSON.stringify(design.treatments), stripsJSON: JSON.stringify(design.strips), resultsJSON: '{}' });
        await save(t); location.hash = `#/p/${pid}/ensayo/${t.id}`;
      });
    },
  };
}

export async function trialDetail({ pid, rid }) {
  const t = get(rid); if (!t) return { title: 'Ensayo', html: empty('No encontrado.') };
  const strips = JSON.parse(t.stripsJSON || '[]'), trts = JSON.parse(t.treatmentsJSON || '[]').map((x) => x.name), res = JSON.parse(t.resultsJSON || '{}');
  const harvest = list('harvest', pid).filter((h) => h.latitude && h.kg > 0);
  return {
    title: '🧪 ' + t.name, back: `#/p/${pid}/ensayos`,
    html: `<div class="map tall" data-map></div>
<div class="toolbar"><button class="btn primary" data-shp>SHP para la consola (RATE)</button><button class="btn" data-kml>KML</button><button class="btn" data-auto>Leer pesajes con GPS dentro de cada franja (${harvest.length})</button></div>
<h3>Rendimiento por franja (t/ha)</h3><div class="tablewrap"><table class="tbl"><thead><tr><th>#</th><th>Bloque</th><th>Tratamiento</th><th>${esc(t.unit)}</th><th>ha</th><th>t/ha</th></tr></thead>
<tbody>${strips.map((s) => `<tr><td>${s.i}</td><td>${s.block}</td><td>${esc(s.trt)}</td><td>${fmt(s.rate, 0)}</td><td>${fmt(s.areaHa, 2)}</td><td><input type="number" step="any" data-y="${s.i}" value="${res[s.i] ?? ''}" style="width:5rem"></td></tr>`).join('')}</tbody></table></div>
<div class="frm"><label class="fld"><span>Precio del producto (COP por ${esc(t.unit.split('/')[0] || 'unidad')})</span><input type="number" data-pp value="${t.priceInput || 0}"></label><label class="fld"><span>Precio de la cosecha (COP/t)</span><input type="number" data-pc value="${t.priceCrop || 0}"></label></div>
<div class="toolbar"><button class="btn primary" data-an>Analizar</button></div><div data-aout></div>`,
    mount(root) {
      const $ = (s) => root.querySelector(s);
      const map = makeMap($('[data-map]')), g = L.featureGroup().addTo(map);
      strips.forEach((s) => L.polygon(s.pts.map((p) => [p.lat, p.lon]), { color: '#000', weight: 0.5, fillColor: ['#ff453a', '#ffd60a', '#30d158', '#0a84ff', '#bf5af2'][trts.indexOf(s.trt) % 5], fillOpacity: 0.55 }).bindTooltip(`${s.i}: ${s.trt}`).addTo(g));
      setTimeout(() => { map.invalidateSize(); if (g.getLayers().length) map.fitBounds(g.getBounds()); }, 100);
      const base = slug(t.name);
      on(root, '[data-shp]', 'click', () => download(base + '.zip', zip(shpPolygons(base, strips.map((s) => ({ pts: s.pts, props: { RATE: s.rate, TRT: s.trt, BLOQUE: s.block, FRANJA: s.i } })), [{ name: 'RATE', type: 'N', len: 10, dec: 2 }, { name: 'TRT', type: 'C', len: 30 }, { name: 'BLOQUE', type: 'N', len: 4 }, { name: 'FRANJA', type: 'N', len: 4 }]))));
      on(root, '[data-kml]', 'click', () => download(base + '.kml', kml(t.name, [], strips.map((s) => ({ name: `${s.i} ${s.trt}`, pts: s.pts, props: { dosis: s.rate, bloque: s.block } })))));
      on(root, '[data-auto]', 'click', () => {
        let n = 0; strips.forEach((s) => {
          const hs = harvest.filter((h) => GeoMath.contains(s.pts, { lat: h.latitude, lon: h.longitude })); if (!hs.length) return;
          const tha = hs.every((h) => h.areaM2 > 0) ? hs.reduce((a, h) => a + h.kg / 1000 / (h.areaM2 / 1e4), 0) / hs.length : hs.reduce((a, h) => a + h.kg, 0) / 1000 / (s.areaHa || 1);
          root.querySelector(`[data-y="${s.i}"]`).value = tha.toFixed(2); n++;
        }); toast(n ? `${n} franjas con pesajes` : 'No hay pesajes con GPS dentro de las franjas.');
      });
      on(root, '[data-an]', 'click', async () => {
        strips.forEach((s) => { const v = root.querySelector(`[data-y="${s.i}"]`).value; if (v !== '') res[s.i] = num(v); else delete res[s.i]; });
        t.resultsJSON = JSON.stringify(res); t.priceInput = num($('[data-pp]').value); t.priceCrop = num($('[data-pc]').value);
        const data = {}; strips.forEach((s) => { if (res[s.i] != null) (data[s.block] ||= {})[s.trt] = res[s.i]; });
        const blocks = [...new Set(strips.map((s) => s.block))], A = anovaRCBD(data, trts, blocks);
        if (!A) return ($('[data-aout]').innerHTML = empty('Completa el rendimiento de todas las franjas (un dato por tratamiento y bloque).'));
        t.status = 'analizado'; await save(t);
        const rate = Object.fromEntries(JSON.parse(t.treatmentsJSON).map((x) => [x.name, x.rate]));
        const ctl = trts[0], profit = (x) => t.priceCrop ? (A.means[x] - A.means[ctl]) * t.priceCrop - (rate[x] - rate[ctl]) * t.priceInput : null;
        const best = trts.reduce((a, b) => (A.means[b] > A.means[a] ? b : a));
        $('[data-aout]').innerHTML = `${barChart(trts.map((x) => [x, A.means[x], x === best ? '#30d158' : '#0a84ff']), { fmtV: (v) => v.toFixed(2) })}
<div class="kpis">${kpi('F', fmt(A.F, 2), `gl ${A.dft}, ${A.dfe}`)}${kpi('p', A.p < 0.001 ? '< 0,001' : fmt(A.p, 3), A.p < 0.05 ? '<span class="green">diferencia significativa</span>' : 'sin diferencia significativa')}${kpi('CV', fmt(A.cv, 1) + ' %')}${kpi('DMS 5 % aprox.', fmt(A.lsd, 2) + ' t/ha')}</div>
<div class="list">${trts.map((x) => `<div class="item"><b>${esc(x)} · ${fmt(A.means[x], 2)} t/ha</b><small>${x === ctl ? 'Referencia' : `${A.means[x] - A.means[ctl] >= 0 ? '+' : ''}${fmt(A.means[x] - A.means[ctl], 2)} t/ha vs ${esc(ctl)}`}${profit(x) != null && x !== ctl ? ` · margen ${profit(x) >= 0 ? '+' : ''}${fmt0(profit(x))} COP/ha` : ''}</small></div>`).join('')}</div>
<p class="muted">${A.p < 0.05 ? `Los tratamientos difieren (p < 0,05). Dos medias difieren si se separan más de la DMS.` : 'Con estos datos no se puede afirmar que algún tratamiento rinda distinto: la variación entre franjas es mayor que el efecto. Repite el ensayo o usa más bloques.'} Diseño de bloques completos al azar (ANOVA de dos vías sin interacción).</p>`;
      });
    },
  };
}

// ======================================================================
// 7. Informe semanal del proyecto (estilo «AI Agronomist» de OneSoil, con reglas propias y sin señal)
// ======================================================================
export function weeklyReport(pid) {
  const items = [], add = (lvl, lot, txt, href) => items.push({ lvl, lot, txt, href });
  const wk = Date.now() - 7 * DAY;
  for (const l of lotsOf(pid)) {
    const nd = kv.get('ndvi_' + l.id)?.series || [];
    if (nd.length >= 2) {
      const a = nd.at(-2), b = nd.at(-1), d = b.mean - a.mean;
      if (d < -0.08) add(0, l, `NDVI bajó de ${fmt(a.mean, 2)} a ${fmt(b.mean, 2)} entre ${dateStr(a.date)} y ${dateStr(b.date)}. Revisa las zonas débiles en campo.`, `#/p/${pid}/sat/${l.id}`);
      else if (d > 0.05) add(2, l, `NDVI subió a ${fmt(b.mean, 2)} (${dateStr(b.date)}): el cultivo está ganando vigor.`, `#/p/${pid}/sat/${l.id}`);
      if (Date.now() - Date.parse(b.date) > 20 * DAY) add(2, l, `La última imagen guardada es del ${dateStr(b.date)}: busca fechas nuevas en Satélite.`, `#/p/${pid}/sat/${l.id}`);
    } else if (lotPts(l).length >= 3) add(2, l, 'Aún no hay curva NDVI guardada: ábrelo en Satélite y busca fechas despejadas.', `#/p/${pid}/sat/${l.id}`);
    const wx = kv.get('wx_' + l.id);
    if (wx?.days?.length) {
      const last7 = wx.days.slice(-7), r = last7.reduce((a, d) => a + d.rain, 0), e = last7.reduce((a, d) => a + d.et0 * (l.kc || cropInfo(l.crop).kc || 1), 0);
      if (e - r > 20 && l.irrigation !== 'Ninguno') add(1, l, `Déficit hídrico de ${fmt0(e - r)} mm en la última semana: programa riego.`, `#/p/${pid}/clima/${l.id}`);
      else if (e - r > 25) add(1, l, `Semana seca: ${fmt0(r)} mm de lluvia contra ${fmt0(e)} mm de ETc.`, `#/p/${pid}/clima/${l.id}`);
      if (r > 80) add(1, l, `Lluvia alta (${fmt0(r)} mm en 7 días): riesgo de enfermedades fungosas y encharcamiento.`, `#/p/${pid}/clima/${l.id}`);
    }
    const hv = harvestByNDVI(nd), cyc = harvestByCycle(l), when = hv.est || (cyc && Date.parse(cyc.date));
    if (when && when - Date.now() < 21 * DAY && when - Date.now() > -10 * DAY) add(1, l, `Cosecha probable el ${dateStr(when)}: alista mano de obra, empaques y transporte.`, `#/p/${pid}/cosecha`);
    const rot = rotationAdvice(l); if (!rot.ok) add(1, l, rot.text, `#/p/${pid}/rotacion`);
  }
  const notes = list('note', pid).filter((n) => n.status === 'abierta');
  notes.filter((n) => n.severity >= 3).forEach((n) => add(0, get(n.lotID), `Nota grave abierta: ${n.title || catOf(n.category)[2]} (${dateStr(n.date)}).`, `#/p/${pid}/nota/${n.id}`));
  const old = notes.filter((n) => Date.parse(n.date) < Date.now() - 14 * DAY); if (old.length) add(1, null, `${old.length} notas llevan más de 2 semanas abiertas: visítalas o ciérralas.`, `#/p/${pid}/notas`);
  const sick = list('crop', pid).filter((c) => Date.parse(c.updatedAt) > wk && c.problemType && c.problemType !== 'Ninguno');
  if (sick.length) add(1, null, `${sick.length} registros de sanidad con problema esta semana (${[...new Set(sick.map((c) => c.problemName || c.problemType))].slice(0, 3).join(', ')}).`, `#/p/${pid}/l/crop`);
  const acts = list('activity', pid).filter((a) => Date.parse(a.date) > wk);
  add(2, null, acts.length ? `${acts.length} labores registradas esta semana (${[...new Set(acts.map((a) => a.type))].join(', ')}).` : 'No se registraron labores esta semana. Registrarlas permite calcular costos por lote.', `#/p/${pid}/l/activity`);
  return items.sort((a, b) => a.lvl - b.lvl);
}

export async function reportView({ pid }) {
  const p = get(pid), items = weeklyReport(pid), LV = [['🔴', 'Crítico'], ['🟠', 'Importante'], ['🟢', 'Sugerencia']];
  const text = () => `Informe semanal · ${p?.name || ''} · ${dateStr(new Date())}\n\n` + items.map((i) => `${LV[i.lvl][0]} ${i.lot ? i.lot.name + ': ' : ''}${i.txt}`).join('\n');
  return {
    title: '📋 Informe semanal', back: `#/p/${pid}`,
    html: `<p class="muted">Resumen automático de la semana con la información guardada en el teléfono (curvas NDVI, clima, notas, sanidad, labores y rotación). Con señal, actualízalo para traer clima y lluvia nuevos.</p>
<div class="kpis">${LV.map(([e, n], k) => kpi(n, `${e} ${items.filter((i) => i.lvl === k).length}`)).join('')}</div>
<div class="list">${items.map((i) => `<a class="item" href="${i.href}"><b>${LV[i.lvl][0]} ${i.lot ? esc(i.lot.name) : 'Proyecto'}</b><small>${esc(i.txt)}</small></a>`).join('') || empty('Sin novedades.')}</div>
<div class="toolbar"><button class="btn primary" data-upd>Actualizar clima con señal</button><button class="btn" data-share>Compartir</button><button class="btn" onclick="print()">Imprimir / PDF</button></div>`,
    mount(root) {
      on(root, '[data-share]', 'click', async () => { const t = text(); if (navigator.share) { try { await navigator.share({ title: 'Informe semanal', text: t }); return; } catch (e) { if (e.name === 'AbortError') return; } } await navigator.clipboard?.writeText(t); toast('Informe copiado'); });
      on(root, '[data-upd]', 'click', async (e, b) => {
        b.disabled = true; b.textContent = '⏳ Actualizando…'; let n = 0;
        for (const l of lotsOf(pid).filter((x) => x.centerLat)) {
          try { const from = isoDay(l.plantingDate) || new Date(Date.now() - 90 * DAY).toISOString().slice(0, 10); const r = await climateSince(l.centerLat, l.centerLon, from); kv.set('wx_' + l.id, { from, days: r.days, at: Date.now() }); n++; } catch {}
        }
        toast(n ? `Clima actualizado en ${n} lotes` : 'Sin señal: se usan los datos guardados'); location.reload();
      });
    },
  };
}

// ======================================================================
// 8. Compartir un lote por enlace (OneSoil «Share field»): todo va dentro del enlace, sin cuenta
// ======================================================================
const b64u = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode(...u8.subarray(i, i + 8192)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
async function pack(obj) { const s = new Blob([JSON.stringify(obj)]).stream().pipeThrough(new CompressionStream('deflate-raw')); return b64u(new Uint8Array(await new Response(s).arrayBuffer())); }
async function unpack(str) { const s = new Blob([unb64u(str)]).stream().pipeThrough(new DecompressionStream('deflate-raw')); return JSON.parse(await new Response(s).text()); }

export async function shareLot(lid) {
  const l = get(lid); if (!l) return;
  const nd = kv.get('ndvi_' + lid)?.series?.slice(-12).map((x) => [isoDay(x.date), +x.mean.toFixed(3)]) || [];
  const notes = list('note').filter((n) => n.lotID === lid && n.latitude).slice(0, 30).map((n) => [+n.latitude.toFixed(6), +n.longitude.toFixed(6), n.category, n.title, isoDay(n.date), n.severity, n.status]);
  const data = { v: 1, n: l.name, c: l.crop, va: l.variety, a: +(l.areaHa || 0).toFixed(3), b: JSON.parse(l.boundaryJSON || '[]').map(([a, o]) => [+a.toFixed(6), +o.toFixed(6)]), nd, no: notes, s: isoDay(l.plantingDate), d: today() };
  const url = location.href.split('#')[0].replace(/\?.*$/, '') + '#/ver/' + await pack(data);
  if (navigator.share) { try { await navigator.share({ title: 'Lote ' + l.name, text: `Lote ${l.name} (${l.crop}) en Lumetra`, url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  await navigator.clipboard?.writeText(url); toast('Enlace copiado: cualquiera lo abre sin cuenta');
}

export async function sharedView({ data }) {
  let d; try { d = await unpack(data); } catch { return { title: 'Lote compartido', html: empty('El enlace está incompleto o dañado.') }; }
  return {
    title: '🔗 ' + (d.n || 'Lote compartido'), back: '#/',
    html: `<p class="muted">Lote compartido desde Lumetra el ${dateStr(d.d)} (solo lectura).</p>
<div class="kpis">${kpi('Cultivo', esc(d.c || '—'), esc(d.va || ''))}${kpi('Área', fmt(d.a, 2) + ' ha')}${d.s ? kpi('Siembra', dateStr(d.s)) : ''}${d.nd?.length ? kpi('NDVI', fmt(d.nd.at(-1)[1], 2), dateStr(d.nd.at(-1)[0])) : ''}</div>
<div class="map tall" data-map></div>
${d.nd?.length > 1 ? lineChart([{ name: 'NDVI', color: '#30d158', dots: true, pts: d.nd.map(([t, v]) => [Date.parse(t), v]) }], { yLabel: 'NDVI', xFmt: (x) => new Date(x).toLocaleDateString('es-CO', { month: 'short', year: '2-digit' }) }) : ''}
<div class="list">${(d.no || []).map(([la, lo, c, t, f, s, st]) => `<div class="item"><b>${catOf(c)[1]} ${esc(t || catOf(c)[2])}</b><small>${dateStr(f)} · ${SEV[s] || ''} · ${esc(st)}</small></div>`).join('')}</div>
<p><a class="btn primary" href="#/">Abrir Lumetra</a></p>`,
    mount(root) {
      const map = makeMap(root.querySelector('[data-map]')), g = L.featureGroup().addTo(map);
      if (d.b?.length >= 3) L.polygon(d.b, { color: '#ffd60a', weight: 2, fillOpacity: 0.1 }).addTo(g);
      (d.no || []).forEach(([la, lo, c, t, f, s]) => L.circleMarker([la, lo], { radius: 7, color: '#fff', weight: 2, fillColor: SEV_COL[s] || '#0a84ff', fillOpacity: 1 }).bindPopup(esc(t || catOf(c)[2])).addTo(g));
      setTimeout(() => { map.invalidateSize(); if (g.getLayers().length) map.fitBounds(g.getBounds().pad(0.2)); }, 120);
    },
  };
}

// ======================================================================
// 9. Aviso de imagen nueva (OneSoil «new image»): una consulta al catálogo de Copernicus al día
// ======================================================================
export async function checkNewImages() {
  if (!navigator.onLine || kv.get('imgCheck') === today()) return;
  kv.set('imgCheck', today());
  const lots = list('lot').filter((l) => lotPts(l).length >= 3); if (!lots.length) return;
  const free = !(cfg.cdseId && cfg.cdseSecret);
  let tok; if (!free) { try { tok = await cdseToken(); } catch { return; } }
  const found = [];
  for (const l of lots.slice(0, 20)) {
    const p = lotPts(l), bbox = [Math.min(...p.map((q) => q.lon)), Math.min(...p.map((q) => q.lat)), Math.max(...p.map((q) => q.lon)), Math.max(...p.map((q) => q.lat))];
    const since = kv.get('imgSeen_' + l.id) || new Date(Date.now() - 10 * DAY).toISOString();
    if (free) { try { const f = await freeNewest(p, since); if (f && f > since) { found.push([l, f]); kv.set('imgSeen_' + l.id, f); } } catch {} continue; }
    try {
      const r = await fetch('https://sh.dataspace.copernicus.eu/api/v1/catalog/1.0.0/search', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok },
        body: JSON.stringify({ collections: ['sentinel-2-l2a'], bbox, datetime: `${since}/${new Date().toISOString()}`, limit: 5, filter: 'eo:cloud_cover < 40', 'filter-lang': 'cql2-text' }) });
      const d = await r.json(); const f = (d.features || []).map((x) => x.properties.datetime).sort().at(-1);
      if (f && f > since) { found.push([l, f]); kv.set('imgSeen_' + l.id, f); }
    } catch {}
  }
  if (!found.length) return;
  const msg = `🛰️ Imagen nueva: ${found.map(([l, f]) => `${l.name} (${dateStr(f)})`).join(', ')}`;
  toast(msg, 6000); kv.set('lastImgAlert', { at: Date.now(), text: msg });
  try { if (Notification?.permission === 'granted') new Notification('Lumetra', { body: msg }); } catch {}
}
