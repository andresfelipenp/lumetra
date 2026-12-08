// Lumetra web · núcleo: utilidades, almacenamiento local (IndexedDB) y esquema de registros.
// El formato de cada registro es idéntico al de la app iOS (tabla public.records de Supabase),
// así la web y el iPhone comparten la misma cuenta y los mismos datos.

export const APP = {
  name: 'Lumetra',
  version: '2.0.0',
  tagline: 'Agricultura de precisión con LiDAR, satélite e IA',
  creator: 'Andrés Felipe Narváez Perdomo',
  role: 'Estudiante de Ingeniería Agrícola · Universidad Surcolombiana',
  company: 'Cofundador de MANDingeniería · Dueño y administrador de la app',
  place: 'Neiva, Huila, Colombia',
};

// ---------- utilidades ----------
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** Dentro de la app nativa Lumetra LiDAR (WKWebView con puente «lumetra»). */
export const inApp = () => !!window.webkit?.messageHandlers?.lumetra;
export const callNative = (msg) => { try { window.webkit.messageHandlers.lumetra.postMessage(msg); return true; } catch { return false; } };
export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
  const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
})).toUpperCase();
export const nowISO = () => new Date().toISOString();
export const num = (v) => { const n = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
export const fmt = (v, d = 2) => (Number.isFinite(+v) ? (+v).toLocaleString('es-CO', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—');
export const fmt0 = (v) => fmt(v, 0);
export const dateStr = (iso) => { if (!iso) return '—'; const d = new Date(iso); return isNaN(d) ? '—' : d.toLocaleDateString('es-CO', { year: 'numeric', month: 'short', day: 'numeric' }); };
export const dateTimeStr = (iso) => { if (!iso) return '—'; const d = new Date(iso); return isNaN(d) ? '—' : d.toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' }); };
export const isoDay = (iso) => (iso ? new Date(iso).toISOString().slice(0, 10) : '');

export function toast(msg, ms = 2600) {
  let t = $('#toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
  t.textContent = msg; t.classList.add('show');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), ms);
}

export function download(name, data, type = 'text/plain;charset=utf-8') {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/** Comparte archivos con el menú del sistema (iPhone) o los descarga (PC). */
export async function shareOrDownload(files) {
  const fs = files.map(([n, d, t]) => new File([d], n, { type: t || 'text/plain' }));
  if (navigator.canShare && navigator.canShare({ files: fs })) {
    try { await navigator.share({ files: fs, title: 'Lumetra' }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  files.forEach(([n, d, t]) => download(n, d, t));
}

export function pickFiles(accept, multiple = false) {
  return new Promise((res) => {
    // En iPhone (Safari y la app) un <input> que no está en la página puede no avisar al elegir la foto:
    // se agrega oculto al documento y se quita al terminar.
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept; i.multiple = multiple;
    i.style.cssText = 'position:fixed;left:-9999px;width:1px;height:1px;opacity:0';
    document.body.appendChild(i);
    const done = (files) => { i.remove(); res(files); };
    i.addEventListener('change', () => {
      const files = [...(i.files || [])];
      if (files.length && /image/.test(accept)) toast('Procesando foto…', 8000);
      done(files);
    }, { once: true });
    i.addEventListener('cancel', () => done([]), { once: true });
    i.click();
  });
}

/** CSV simple con comillas dobles opcionales (igual que la app iOS). */
export function parseCSV(text) {
  const rows = []; let row = [], field = '', q = false;
  text = text.replace(/\r\n/g, '\n').replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += c; }
    else if (c === '"') q = true;
    else if (c === ',' || c === ';') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}
export const csvCell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
export const toCSV = (rows) => rows.map((r) => r.map(csvCell).join(',')).join('\n') + '\n';

// ---------- GPS ----------
/** Texto para un permiso denegado; dentro de la app abre Ajustes del iPhone. */
export function permissionHelp(what) {
  if (inApp()) { callNative({ type: 'settings' }); return `Permiso de ${what} denegado. Actívalo en Ajustes → Lumetra LiDAR → ${what === 'cámara' ? 'Cámara' : 'Ubicación'} (te abrimos Ajustes).`; }
  return /iPhone|iPad/.test(navigator.userAgent) ? `Permiso de ${what} denegado. Actívalo en Ajustes → Safari → ${what === 'cámara' ? 'Cámara' : 'Ubicación'} → Permitir.` : `Permiso de ${what} denegado. Toca el candado de la barra de direcciones y permite ${what}.`;
}

/** Abre la cámara del teléfono (en PC: la cámara web o elegir archivo). */
export const takePhoto = () => pickFiles('image/*');

/**
 * Receptor GNSS externo (RTK por Bluetooth/USB, ver #/dispositivos): última posición NMEA recibida.
 * getGPS la prefiere si llegó hace menos de 3 s y tiene solución; así todos los registros usan el RTK sin cambios.
 */
export const extGNSS = { fix: null, device: '', listeners: new Set(),
  set(f) { this.fix = f; this.listeners.forEach((fn) => { try { fn(f); } catch {} }); },
  fresh(maxAgeMs = 3000) { const f = this.fix; return f && f.quality > 0 && Number.isFinite(f.lat) && Date.now() - f.t < maxAgeMs ? f : null; },
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); } };

/**
 * Posición promediada (método validado en analisis/simulacion: 30 s → 2,0 m RMS a cielo abierto vs 3,7 m de una
 * sola lectura). Usa el RTK externo si está conectado. onUpdate(avg, segundos). Devuelve {lat, lon, alt, r95, n, method, ext}.
 */
export function collectFix({ seconds = 30, maxAcc = 25, onUpdate, signal } = {}) {
  return new Promise((res, rej) => {
    const fixes = [], t0 = Date.now(); let wid = null, offExt = null, tick = null, done = false;
    const finish = (err) => {
      if (done) return; done = true; clearInterval(tick); offExt?.(); if (wid != null) navigator.geolocation.clearWatch(wid);
      if (err && !fixes.length) return rej(err);
      const a = averageFixes(fixes, { maxAcc }); if (!a) return rej(err || new Error('No llegó ninguna lectura de GPS.'));
      const ext = fixes.some((f) => f.ext);
      res({ ...a, ext, method: ext ? `RTK externo (${fixes.at(-1).src}) promedio ${Math.round((Date.now() - t0) / 1000)} s` : `GPS promedio ${Math.round((Date.now() - t0) / 1000)} s (${a.nUsed} lecturas)` });
    };
    const add = (f) => { fixes.push(f); const a = averageFixes(fixes, { maxAcc }); if (a) onUpdate?.(a, Math.round((Date.now() - t0) / 1000)); };
    offExt = extGNSS.on((x) => { if (x.quality > 0 && Number.isFinite(x.lat)) add({ lat: x.lat, lon: x.lon, alt: x.alt, acc: x.acc, t: Date.now(), ext: true, src: x.qualityText }); });
    if (navigator.geolocation) wid = navigator.geolocation.watchPosition(
      (p) => { if (!extGNSS.fresh()) add({ lat: p.coords.latitude, lon: p.coords.longitude, alt: p.coords.altitude, acc: p.coords.accuracy, t: p.timestamp || Date.now() }); },
      (e) => { if (e.code === 1) finish(new Error(permissionHelp('ubicación'))); },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
    else if (!extGNSS.fresh()) return rej(new Error('Este navegador no da ubicación.'));
    tick = setInterval(() => { if (Date.now() - t0 > seconds * 1000) finish(fixes.length ? null : new Error('No se obtuvo la ubicación GPS. Sal a cielo abierto e inténtalo de nuevo.')); }, 250);
    signal?.addEventListener('abort', () => finish(new Error('Cancelado')));
  });
}

export function getGPS(timeout = 15000) {
  const x = extGNSS.fresh();
  if (x) return Promise.resolve({ lat: x.lat, lon: x.lon, acc: x.acc, alt: x.alt, src: x.qualityText, ext: true });
  return new Promise((res, rej) => {
    if (!navigator.geolocation) return rej(new Error('Este navegador no da ubicación.'));
    navigator.geolocation.getCurrentPosition(
      (p) => res({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, alt: p.coords.altitude }),
      (e) => rej(new Error(e.code === 1 ? permissionHelp('ubicación') : 'No se obtuvo la ubicación GPS. Sal a cielo abierto e inténtalo de nuevo.')),
      { enableHighAccuracy: true, timeout, maximumAge: 0 });
  });
}

// ---------- configuración y estado local ----------
export const kv = {
  get(k, d = null) { try { const v = localStorage.getItem('lm_' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { localStorage.setItem('lm_' + k, JSON.stringify(v)); },
  del(k) { localStorage.removeItem('lm_' + k); },
};

// ---------- IndexedDB ----------
let db;
export const recs = new Map();
const listeners = new Set();
export const onChange = (f) => { listeners.add(f); return () => listeners.delete(f); };
const emit = () => listeners.forEach((f) => { try { f(); } catch (e) { console.error(e); } });

function idb(store, mode, fn) {
  return new Promise((res, rej) => {
    const tx = db.transaction(store, mode);
    const r = fn(tx.objectStore(store));
    tx.oncomplete = () => res(r && 'result' in r ? r.result : undefined);
    const fail = () => rej(tx.error || new Error('No se pudo guardar en el teléfono (almacenamiento lleno o modo privado).'));
    tx.onerror = fail; tx.onabort = fail;
  });
}

export async function openDB() {
  db = await new Promise((res, rej) => {
    const r = indexedDB.open('lumetra', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('records')) d.createObjectStore('records', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('files')) d.createObjectStore('files');
    };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  const all = await idb('records', 'readonly', (s) => s.getAll());
  all.forEach((r) => recs.set(r.id, r));
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
}

// Safari en modo privado (y WebKit efímero) no guarda Blobs en IndexedDB: se guardan como bytes y se rearman al leer.
export const putFile = async (name, blob) => {
  try { return await idb('files', 'readwrite', (s) => s.put(blob, name)); }
  catch { const buf = await blob.arrayBuffer(); return idb('files', 'readwrite', (s) => s.put({ _bytes: true, type: blob.type || 'application/octet-stream', buf }, name)); }
};
export const getFile = (name) => idb('files', 'readonly', (s) => s.get(name)).then((v) => (v && v._bytes ? (v.buf ? new Blob([v.buf], { type: v.type }) : undefined) : v));

const UP = (v) => (typeof v === 'string' ? v.toUpperCase() : v);

/** Guarda un registro (lo marca para subir a la nube). */
export async function save(rec, { silent = false } = {}) {
  const k = KINDS[rec.kind];
  if (k?.compute) k.compute(rec);
  rec.updatedAt = nowISO();
  rec._synced = false;
  rec._rev = (recs.get(rec.id)?._rev || rec._rev || 0) + 1; // revisión local: evita marcar como subido algo editado durante la subida
  recs.set(rec.id, rec);
  await idb('records', 'readwrite', (s) => s.put(rec));
  if (!silent) emit();
  return rec;
}
export async function saveMany(list) { for (const r of list) await save(r, { silent: true }); emit(); }
export async function remove(rec) { rec.removed = true; return save(rec); }

/** Registro llegado de la nube: gana el más reciente. */
export async function ingest(d) {
  if (!d || !d.id || !d.kind) return false;
  d.id = UP(d.id); if (d.projectID) d.projectID = UP(d.projectID); if (d.lotID) d.lotID = UP(d.lotID);
  const cur = recs.get(d.id);
  if (cur && cur.updatedAt && d.updatedAt && new Date(cur.updatedAt) > new Date(d.updatedAt)) return false;
  if (cur && !cur._synced && cur.updatedAt === d.updatedAt) return false; // es nuestra propia copia pendiente
  const merged = { ...(cur || defaults(d.kind, d.projectID)), ...d, _synced: true, _rev: cur?._rev || 0 };
  recs.set(d.id, merged);
  await idb('records', 'readwrite', (s) => s.put(merged));
  return true;
}
/** Marca como respaldados solo los registros que no cambiaron desde que se enviaron ([id, rev]). */
export async function markSynced(sent) {
  await idb('records', 'readwrite', (s) => sent.forEach(([id, rev]) => { const r = recs.get(id); if (r && (rev === undefined || (r._rev || 0) === rev)) { r._synced = true; s.put(r); } }));
}
export const emitChange = emit;

export function payload(r) { const o = { ...r }; delete o._synced; delete o._rev; return o; }
export const pending = () => [...recs.values()].filter((r) => !r._synced);

export function list(kind, projectID) {
  const out = [];
  for (const r of recs.values()) if (r.kind === kind && !r.removed && (!projectID || UP(r.projectID) === UP(projectID))) out.push(r);
  return out;
}
export const get = (id) => recs.get(UP(id));

// ---------- esquema de registros (mismos campos que la app iOS) ----------
export const CROPS = [
  { name: 'Café', sci: 'Coffea arabica', varieties: ['Castillo', 'Cenicafé 1', 'Colombia', 'Caturra', 'Tabi', 'Geisha', 'Otra'], stages: ['Almácigo', 'Levante', 'Floración', 'Fruto verde', 'Maduración', 'Cosecha', 'Zoca'], problems: ['Broca', 'Roya', 'Mancha de hierro', 'Llaga macana', 'Minador', 'Ojo de gallo'], kc: 0.95, tb: 10 },
  { name: 'Cacao', sci: 'Theobroma cacao', varieties: ['CCN-51', 'ICS-95', 'FSV-41', 'FEAR-5', 'TCS-01', 'Otra'], stages: ['Vivero', 'Crecimiento', 'Floración', 'Fructificación', 'Cosecha'], problems: ['Monilia', 'Escoba de bruja', 'Mazorca negra', 'Monalonion'], kc: 1.05, tb: 10 },
  { name: 'Mango', sci: 'Mangifera indica', varieties: ['Tommy Atkins', 'Keitt', 'Kent', 'Azúcar', 'Hilacha', 'Otra'], stages: ['Vegetativo', 'Inducción floral', 'Floración', 'Cuajado', 'Llenado', 'Cosecha'], problems: ['Antracnosis', 'Mosca de la fruta', 'Oídio', 'Escoba de bruja (malformación)'], kc: 0.80, tb: 10 },
  { name: 'Arroz', sci: 'Oryza sativa', varieties: ['Fedearroz 67', 'Fedearroz 68', 'Fedearroz 70', 'Otra'], stages: ['Germinación', 'Plántula', 'Macollamiento', 'Primordio', 'Floración', 'Llenado', 'Madurez'], problems: ['Piricularia', 'Hoja blanca', 'Sogata', 'Añublo de la vaina', 'Malezas'], kc: 1.20, tb: 10 },
  { name: 'Maíz', sci: 'Zea mays', varieties: ['Híbrido amarillo', 'Híbrido blanco', 'Criollo', 'Otra'], stages: ['VE', 'V3', 'V6', 'V10', 'VT', 'R1', 'R3', 'R6'], problems: ['Gusano cogollero', 'Mancha de asfalto', 'Roya', 'Tizón foliar'], kc: 1.20, tb: 10 },
  { name: 'Plátano', sci: 'Musa AAB', varieties: ['Hartón', 'Dominico hartón', 'FHIA-21', 'Otra'], stages: ['Colino', 'Vegetativo', 'Floración', 'Llenado', 'Cosecha'], problems: ['Sigatoka negra', 'Moko', 'Picudo', 'Fusarium R4T'], kc: 1.10, tb: 14 },
  { name: 'Aguacate', sci: 'Persea americana', varieties: ['Hass', 'Lorena', 'Choquette', 'Otra'], stages: ['Vegetativo', 'Floración', 'Cuajado', 'Crecimiento de fruto', 'Cosecha'], problems: ['Phytophthora', 'Antracnosis', 'Trips', 'Monalonion'], kc: 0.85, tb: 10 },
  { name: 'Cítricos', sci: 'Citrus spp.', varieties: ['Naranja Valencia', 'Tahití', 'Mandarina Oneco', 'Otra'], stages: ['Vegetativo', 'Floración', 'Cuajado', 'Crecimiento de fruto', 'Cosecha'], problems: ['HLB (sospecha)', 'Ácaro tostador', 'Gomosis', 'Mosca de la fruta'], kc: 0.70, tb: 13 },
  { name: 'Tomate', sci: 'Solanum lycopersicum', varieties: ['Chonto', 'Milano', 'Larga vida', 'Cherry', 'Otra'], stages: ['Plántula', 'Vegetativo', 'Floración', 'Cuajado', 'Llenado', 'Cosecha'], problems: ['Tizón tardío', 'Tizón temprano', 'Mancha bacteriana', 'Moho foliar', 'Mosca blanca'], kc: 1.0, tb: 10 },
  { name: 'Papa', sci: 'Solanum tuberosum', varieties: ['Diacol Capiro', 'Pastusa Suprema', 'Criolla', 'Otra'], stages: ['Emergencia', 'Vegetativo', 'Tuberización', 'Llenado', 'Madurez'], problems: ['Gota (tizón tardío)', 'Tizón temprano', 'Polilla guatemalteca', 'Punta morada'], kc: 1.0, tb: 10 },
  { name: 'Pimentón', sci: 'Capsicum annuum', varieties: ['Nathalie', 'California Wonder', 'Otra'], stages: ['Plántula', 'Vegetativo', 'Floración', 'Fructificación', 'Cosecha'], problems: ['Mancha bacteriana', 'Antracnosis', 'Ácaros', 'Trips'], kc: 1.0, tb: 10 },
  { name: 'Frijol', sci: 'Phaseolus vulgaris', varieties: ['Cargamanto', 'Radical', 'Otra'], stages: ['V1', 'V3', 'R5', 'R6', 'R8', 'R9'], problems: ['Antracnosis', 'Mancha angular', 'Mosca blanca'], kc: 1.15, tb: 10 },
  { name: 'Pasto', sci: 'Varios', varieties: ['Brachiaria', 'Kikuyo', 'Estrella', 'Otra'], stages: ['Rebrote', 'Crecimiento', 'Punto de corte', 'Sobremaduro'], problems: ['Salivazo', 'Malezas', 'Sobrepastoreo'], kc: 0.95, tb: 10 },
  { name: 'Otro', sci: '', varieties: ['Otra'], stages: ['Vegetativo', 'Reproductivo', 'Cosecha'], problems: [], kc: 1.0, tb: 10 },
];
export const crop = (n) => CROPS.find((c) => c.name === n) || CROPS[CROPS.length - 1];
export const PROBLEM_TYPES = ['Ninguno', 'Plaga', 'Enfermedad', 'Deficiencia nutricional', 'Estrés hídrico', 'Maleza', 'Daño mecánico'];
export const SEVERITY = ['0 · Sano', '1 · Muy leve', '2 · Leve', '3 · Moderado', '4 · Severo', '5 · Muy severo'];
export const OPERATIONS = ['Labranza', 'Siembra', 'Fertilización', 'Aspersión', 'Encalado', 'Guadaña / control de malezas', 'Cosecha', 'Riego', 'Inspección', 'Otra'];
export const TRACK_EVENTS = [['maleza', '🌿', 'Maleza'], ['plaga', '🐛', 'Plaga'], ['enfermedad', '🍂', 'Enfermedad'], ['piedra', '🪨', 'Piedra / obstáculo'], ['agua', '💧', 'Encharcamiento'], ['falla', '⚙️', 'Falla de máquina'], ['otro', '📍', 'Otro']];
/** Unidades de cosecha y su peso en kg (editable en cada pesaje). */
export const HARVEST_UNITS = [['kg', 1], ['arroba', 12.5], ['bulto 50 kg', 50], ['caneca', 0], ['carga 125 kg', 125], ['t', 1000]];
export const ACTIVITY_TYPES = ['Siembra', 'Fertilización', 'Aplicación fitosanitaria', 'Riego', 'Labranza', 'Poda', 'Control de malezas', 'Cosecha', 'Muestreo', 'Otra'];

const base = (kind, projectID) => ({ id: uid(), kind, projectID: projectID ? UP(projectID) : '', createdAt: nowISO(), updatedAt: nowISO(), removed: false });

export function defaults(kind, projectID) {
  const b = base(kind, projectID);
  switch (kind) {
    case 'project': b.projectID = b.id; return { ...b, name: '', location: '', notes: '' };
    case 'tree': return { ...b, lotID: '', treeNumber: 0, variety: '', inSample: false, repeatSelected: false, quadrant: '', source: 'campo',
      heightClinoM: 0, crownAxisMajorM: 0, crownAxisMinorM: 0, stemsJSON: '[]', rep2HeightM: 0, rep2DbhCm: 0, rep2CrownM: 0,
      code: '', species: 'Mangifera indica', latitude: 0, longitude: 0, dbhCm: 0, dbhTapeCm: 0, measureHeightM: 1.3, heightM: 0, crownDiameterM: 0,
      woodDensity: 0.55, rootShoot: 0.334, rsZone: 'tropical-seco', carbonFraction: 0.47, equation: 'chave2014', coefA: 0.1, coefB: 2.4, branchDiamCm: 0, agbKg: 0, co2Kg: 0, co2LoKg: 0, co2HiKg: 0, dbhSigmaCm: 0, gpsR95M: 0, gpsMethod: '', crownBaseM: 0, rowNumber: 0,
      fitRmseMm: 0, arcCoverage: 0, pointCount: 0, plotID: '', notes: '' };
    case 'lot': return { ...b, name: '', code: '', group: '', crop: 'Café', variety: '', plantSpacing: '', irrigation: 'Ninguno', soilType: '', colorHex: '2E9E4F',
      boundaryJSON: '[]', areaHa: 0, perimeterM: 0, centerLat: 0, centerLon: 0, baseTempC: 10, kc: 0.95, notes: '' };
    case 'activity': return { ...b, lotID: '', type: 'Fertilización', date: nowISO(), crop: '', product: '', dose: 0, unit: 'kg/ha', areaHa: 0, laborHours: 0, costCOP: 0, yieldT: 0, notes: '' };
    case 'soil': return { ...b, lotID: '', sampleCode: '', depthCm: 20, date: nowISO(), latitude: 0, longitude: 0, pH: 0, organicMatterPct: 0, pPpm: 0, kCmol: 0, caCmol: 0, mgCmol: 0, alCmol: 0, cecCmol: 0, ecDsM: 0, texture: '', bulkDensity: 0, moisturePct: 0, lab: '', notes: '' };
    case 'crop': return { ...b, aiLabel: '', aiConfidence: 0, diagnosisConfirmed: false, lotID: '', crop: 'Café', variety: '', lot: '', stage: '', canopyCoverPct: 0, exg: 0, vari: 0, gli: 0, greenIndexClass: '', cropHeightM: 0, problemType: 'Ninguno', problemName: '', incidencePct: 0, severity: 0, photoFile: '', latitude: 0, longitude: 0, notes: '' };
    case 'gcp': return { ...b, code: '', type: 'control', latitude: 0, longitude: 0, x: 0, y: 0, z: 0, epsg: 9377, photoFile: '', notes: '' };
    case 'section': return { ...b, lotID: '', name: '', sectionType: 'Canal', topWidthM: 0, depthM: 0, waterDepthM: 0, areaM2: 0, wettedPerimeterM: 0, hydraulicRadiusM: 0, slope: 0.001, manningN: 0.025, flowLs: 0, velocityMs: 0, profileJSON: '[]', latitude: 0, longitude: 0, notes: '' };
    case 'stockpile': return { ...b, name: '', material: 'Compost', volumeM3: 0, radiusM: 0, maxHeightM: 0, coveragePct: 0, bulkDensity: 0.6, massT: 0, latitude: 0, longitude: 0, notes: '' };
    case 'track': return { ...b, name: '', lotID: '', operation: 'Fertilización', implementWidthM: 6, device: '', startedAt: nowISO(), endedAt: '', status: 'grabando',
      durationS: 0, workTimeS: 0, distanceM: 0, workDistanceM: 0, areaWorkedHa: 0, appliedHa: 0, overlapPct: 0, avgSpeedKmh: 0, fieldCapHaH: 0, lotCoveragePct: 0,
      gnssSource: 'celular', pointsJSON: '[]', eventsJSON: '[]', samplesJSON: '[]', notes: '' };
    case 'harvest': return { ...b, lotID: '', date: nowISO(), product: 'Café cereza', amount: 0, unit: 'kg', unitKg: 1, kg: 0, plants: 0, areaM2: 0, picker: '', moisturePct: 0,
      latitude: 0, longitude: 0, accuracyM: 0, notes: '' };
    case 'stone': return { ...b, type: 'piedra', code: '', deltaT: 0, severity: '', lotID: '', latitude: 0, longitude: 0, sizeM: 0, score: 0, source: '', picked: false, pickedAt: '', notes: '' };
    case 'soilgrid': return { ...b, lotID: '', latitude: 0, longitude: 0, source: 'ISRIC SoilGrids 2.0 (250 m)', layersJSON: '{}', fetchedAt: '', notes: '' };
    case 'note': return { ...b, lotID: '', category: 'plaga', title: '', text: '', severity: 1, status: 'abierta', date: nowISO(), latitude: 0, longitude: 0, accuracyM: 0, photosJSON: '[]' };
    case 'season': return { ...b, lotID: '', year: new Date().getFullYear(), season: 'A', crop: '', variety: '', sowingDate: '', harvestDate: '', yieldTHa: 0, notes: '' };
    case 'trial': return { ...b, name: '', lotID: '', product: '', unit: 'kg/ha', reps: 3, widthM: 12, heading: 0, treatmentsJSON: '[]', stripsJSON: '[]', resultsJSON: '{}', priceInput: 0, priceCrop: 0, status: 'diseñado', notes: '' };
    case 'flight': return { ...b, name: '', device: 'dron', make: '', model: '', serial: '', startAt: '', endAt: '', durationS: 0, photoCount: 0, kinds: '', bands: '', areaHa: 0, pathM: 0, altM: 0, gsdCm: 0, overlapFront: null, overlapSide: null, rtkFixPct: null, nadirPct: null, latitude: 0, longitude: 0, hullJSON: '[]', lotID: '', warningsJSON: '[]', photosJSON: '[]', missionJSON: '[]', filesJSON: '{}', gcpMarksJSON: '[]', mosaicFile: '', mosaicBounds: '', variFile: '', variBounds: '', ndviFile: '', ndviBounds: '', thermalFile: '', thermalBounds: '', odmFile: '', odmBounds: '', dsmFile: '', dsmBounds: '', odmFilesJSON: '[]', odmStatus: '', notes: '' };
    case 'scan': return { ...b, name: '', scanKind: 'nube', fileName: '', pointCount: 0, faceCount: 0 };
    // agrícola: balance hídrico, diseño de riego, fertilización, erosión y costos
    case 'waterbal': return { ...b, lotID: '', date: nowISO(), crop: '', texture: '', thFC: 0, thWP: 0, zr: 0, p: 0, drMm: 0, tawMm: 0, rawMm: 0, ksToday: 1, irrNetMm: 0, irrGrossMm: 0, rain30: 0, etc30: 0, notes: '' };
    case 'irrdesign': return { ...b, lotID: '', date: nowISO(), name: '', system: 'goteo', euPct: 0, duPct: 0, dhPct: 0, qSysLs: 0, hoursDay: 0, pumpKw: 0, inputsJSON: '{}', photosJSON: '[]', notes: '' };
    case 'fertplan': return { ...b, lotID: '', soilID: '', date: nowISO(), crop: '', yieldT: 0, nKg: 0, p2o5Kg: 0, k2oKg: 0, limeT: 0, ureaKg: 0, dapKg: 0, kclKg: 0, alSatPct: 0, inputsJSON: '{}', photosJSON: '[]', notes: '' };
    case 'erosion': return { ...b, lotID: '', date: nowISO(), slopePct: 0, lambdaM: 0, R: 0, K: 0, LS: 0, C: 0, P: 1, aT: 0, cls: '', viM: 0, hiM: 0, inputsJSON: '{}', photosJSON: '[]', notes: '' };
    case 'costplan': return { ...b, lotID: '', date: nowISO(), season: '', price: 0, kg: 0, totalCOP: 0, incomeCOP: 0, marginCOP: 0, perHa: 0, marginHa: 0, perKg: 0, bc: 0, itemsJSON: '{}', notes: '' };
    case 'entorno': return { ...b, lotID: '', date: nowISO(), latitude: 0, longitude: 0, solDate: '', summary: '', datosJSON: '{}', texto: '' };
    case 'gemelo': return { ...b, lotID: '', date: nowISO(), mode: 'reservorio', radKm: 1.5, source: '', cellM: 0, latitude: 0, longitude: 0, damMode: '', crestZ: 0, spillZ: 0, bottomZ: 0, levelZ: 0, volM3: 0, fullM3: 0, areaHa: 0, depthMax: 0, fillM3: 0, damH: 0, damLenM: 0, curveJSON: '[]', nLinks: 0, rainMm: 0, rainH: 0, qpMax: 0, linksJSON: '[]', notes: '' };
    case 'costitem': return { ...b, lotID: '', date: nowISO(), category: 'Insumos', name: '', costCOP: 0, notes: '' };
    // carbono MRV: proyecto, parcelas permanentes y monitoreos (instantáneas por parcela)
    case 'cproject': return { ...b, name: '', method: 'VM0047', client: '', renareID: '', standardID: '', startDate: nowISO(), creditYears: 30, permanentPlots: true, confidence: 90, allowablePct: 10, bufferPct: 20, pbPct: 0,
      baselineT: 0, leakagePct: 0, leakageT: 0, projEmissionsT: 0, priceUSD: 0, strataJSON: '[]', checklistJSON: '{}', notes: '' };
    case 'cplot': return { ...b, code: '', stratum: '', shape: 'circ', radiusM: 12.62, sideAM: 20, sideBM: 25, latitude: 0, longitude: 0, accuracyM: 0, lotID: '', slopePct: 0, photosJSON: '[]', notes: '' };
    case 'cmonitor': return { ...b, date: nowISO(), label: '', isBaseline: false, plotsJSON: '[]', resultsJSON: '{}', stockT: 0, dC: 0, uncPct: 0, crNow: 0, issuable: 0, approval: 'pendiente', approvedBy: '', notes: '' };
    // equipo, tareas y notas de voz
    case 'task': return { ...b, title: '', type: 'Inspección', lotID: '', startDate: nowISO(), dueDate: nowISO(), assignee: '', priority: 2, status: 'pendiente', repeatDays: 0,
      doneAt: '', doneBy: '', approvedBy: '', approvedAt: '', reviewNote: '', latitude: 0, longitude: 0, photosJSON: '[]', notes: '' };
    case 'voice': return { ...b, title: '', lotID: '', date: nowISO(), audioFile: '', mime: '', durationS: 0, transcript: '', latitude: 0, longitude: 0, accuracyM: 0, category: 'general' };
    // inventario de insumos y maquinaria
    case 'input': return { ...b, name: '', category: 'Fertilizante', unit: 'kg', minStock: 0, unitCostCOP: 0, supplier: '', ingredient: '', toxCategory: '', registryICA: '', reEntryH: 0, withdrawalDays: 0, batch: '', expiry: '', notes: '' };
    case 'stockmove': return { ...b, inputID: '', date: nowISO(), type: 'entrada', qty: 0, unitCostCOP: 0, lotID: '', taskID: '', notes: '' };
    case 'machine': return { ...b, name: '', type: 'Tractor', brand: '', model: '', serial: '', year: 0, hourMeter: 0, fuel: 'ACPM', serviceEveryH: 250, lastServiceH: 0, lastServiceDate: '', costHourCOP: 0, notes: '' };
    case 'machlog': return { ...b, machineID: '', date: nowISO(), type: 'uso', hours: 0, hourMeter: 0, fuelL: 0, costCOP: 0, lotID: '', operator: '', notes: '' };
    // formularios personalizables
    case 'formdef': return { ...b, name: '', icon: '📋', fieldsJSON: '[]', gps: true, photo: true, notes: '' };
    case 'formrec': return { ...b, formID: '', lotID: '', date: nowISO(), valuesJSON: '{}', latitude: 0, longitude: 0, accuracyM: 0, photosJSON: '[]', approval: '', approvedBy: '' };
    // ---------- obra civil (views-civil.js) ----------
    case 'survey': return { ...b, name: '', source: 'gps', contourM: 1, maxEdgeM: 0, pointsJSON: '[]', areaM2: 0, zMin: 0, zMax: 0, slopePct: 0, lotID: '', notes: '' };
    case 'earthwork': return { ...b, name: '', mode: 'cuadricula', swell: 1.25, shrink: 0.9, surveyID: '', surveyBID: '', designType: 'plano', z0: 0, sxPct: 0, syPct: 0, cell: 1, polyJSON: '[]', stationsJSON: '[]', cut: 0, fill: 0, net: 0, areaM2: 0, calcAt: '', notes: '' };
    case 'road': return { ...b, name: '', speed: 60, maxGradePct: 10, crownM: 7, pivsJSON: '[]', surveyID: '', alignJSON: '[]', groundCSV: '', dz1: 3, dz2: 1.5, dy: 0.3, dS: 0, dn: 0.016, dVmax: 4.5, dWidth: 5, dC: 0.85, dI: 150, dL: 100, cut: 0, fill: 0, notes: '' };
    case 'hydro': return { ...b, name: '', polyJSON: '[]', areaKm2: 0, perimKm: 0, lengthKm: 0, hMax: 0, hMin: 0, hMean: 0, idfMode: 'regional', region: 'andina', M: 70, K: 0, m: 0, c: 0, n: 0, T: 25, tcMethod: 'promedio', C: 0.4, CN: 75, slope: 0, tcMin: 0, iMmH: 0, qM3s: 0, p24: 0, notes: '' };
    case 'civlog': return { ...b, date: nowISO(), front: '', activity: '', weather: '☀️ Soleado', crew: 0, equipment: '', progressPct: 0, author: '', materials: '', incidents: '', notes: '', latitude: 0, longitude: 0, accuracyM: 0, photosJSON: '[]' };
    case 'crack': return { ...b, code: '', element: 'Muro', exposure: 'humedo', date: nowISO(), widthMm: 0, lengthM: 0, pattern: 'Vertical', moving: 'Sin testigo', refMm: 85.6, refPxJSON: '', scaleMmPx: 0, latitude: 0, longitude: 0, accuracyM: 0, photosJSON: '[]', notes: '' };
    case 'aggregate': return { ...b, name: '', material: 'Arena de río', bulk: 1.55, shape: 'cono', r: 3, b: 4, L: 10, A1: 0, A2: 0, h: 2, truckM3: 6, priceM3: 0, volumeM3: 0, massT: 0, trips: 0, mix: '1:2:3', concM3: 1, wc: 0.5, waste: 5, latitude: 0, longitude: 0, accuracyM: 0, photosJSON: '[]', notes: '' };
    case 'lab': return { ...b, testType: 'granulometria', sampleCode: '', date: nowISO(), location: '', depthM: 0, operator: '', dataJSON: '{}', summary: '', notes: '' };
    default: return b;
  }
}

// cálculos que se rehacen al guardar (mismas fórmulas que la app iOS)
import { Allometry, Hydraulics, GeoMath } from './calc.js';
import { treeCarbon, EQUATIONS } from './alometria.js';
import { averageFixes } from './gnss.js';
/** Incertidumbre de medición por método (σ, 1 desviación). Valores de la simulación Monte Carlo (analisis/simulacion). */
export function measurementSigma(t) {
  const D = t.dbhCm || 0, H = t.heightM > 0 ? t.heightM : t.heightClinoM || 0;
  const sD = t.dbhSigmaCm > 0 ? t.dbhSigmaCm : t.fitRmseMm > 0 ? 1.4 : 0.3 + 0.01 * D; // LiDAR v2: RMSE 1,4 cm · cinta: ±(0,3 cm + 1 %)
  const sH = t.heightM > 0 ? 0.05 * H + 0.15 : 0.08 * H + 0.2; // LiDAR/clinómetro AR con corrección de copa · clinómetro manual
  return { sD, sH };
}
/** CO₂ del árbol con IC95 % (ecuación, R:S y FC con fuente; ver carbon.js). */
export function treeCarbonOf(t, n = 600) {
  const H = t.heightM > 0 ? t.heightM : t.heightClinoM, { sD, sH } = measurementSigma(t);
  const eq = EQUATIONS[t.equation] ? t.equation : 'chave2014';
  return treeCarbon({ eq, D: t.dbhCm, sD, H, sH, rho: t.woodDensity, sRho: 0.05, Dbranch: t.branchDiamCm, sDbranch: 0.5 + 0.02 * (t.branchDiamCm || 0), a: t.coefA, b: t.coefB, R: t.rootShoot, sR: 0.04, CF: t.carbonFraction, sCF: 0.0128, n, seed: 11 });
}
export const KINDS = {
  project: { label: 'Proyecto' },
  tree: {
    label: 'Árbol',
    compute(t) {
      const stems = JSON.parse(t.stemsJSON || '[]').filter((d) => d > 0);
      if (stems.length) t.dbhCm = Math.round(Math.sqrt(stems.reduce((a, d) => a + d * d, 0)) * 10) / 10;
      if (t.source !== 'UAV-LiDAR' || !(t.agbKg > 0)) {
        const H = t.heightM > 0 ? t.heightM : t.heightClinoM;
        const c = treeCarbonOf(t);
        t.agbKg = c.agbKg; t.co2Kg = c.co2Kg; t.co2LoKg = c.lo95; t.co2HiKg = c.hi95;
      }
    },
  },
  lot: {
    label: 'Lote',
    compute(l) {
      const pts = JSON.parse(l.boundaryJSON || '[]').map(([lat, lon]) => ({ lat, lon }));
      if (pts.length) { const m = GeoMath.measure(pts); l.areaHa = m.areaM2 / 1e4; l.perimeterM = m.perimeterM; l.centerLat = m.center.lat; l.centerLon = m.center.lon; }
    },
  },
  section: {
    label: 'Sección',
    compute(s) {
      const prof = JSON.parse(s.profileJSON || '[]');
      let r;
      if (prof.length >= 2) {
        const zs = prof.map((p) => p.z);
        const wl = Math.min(...zs) + (s.waterDepthM || 0);
        r = Hydraulics.analyze(prof, wl);
        s.depthM = Math.max(...zs) - Math.min(...zs);
        s.topWidthM = prof[prof.length - 1].s - prof[0].s;
      } else r = { area: s.areaM2, wettedPerimeter: s.wettedPerimeterM };
      s.areaM2 = r.area; s.wettedPerimeterM = r.wettedPerimeter;
      s.hydraulicRadiusM = r.wettedPerimeter > 0 ? r.area / r.wettedPerimeter : 0;
      const Q = Hydraulics.manning(s.areaM2, s.hydraulicRadiusM, s.slope, s.manningN);
      s.flowLs = Q * 1000; s.velocityMs = s.areaM2 > 0 ? Q / s.areaM2 : 0;
    },
  },
  stockpile: { label: 'Acopio', compute(s) { s.massT = s.volumeM3 * s.bulkDensity; } },
  harvest: { label: 'Pesaje', compute(h) { h.kg = (h.amount || 0) * (h.unitKg || 0); } },
  track: { label: 'Recorrido' }, zonemap: { label: 'Mapa de zonas' }, stone: { label: 'Piedra' }, soilgrid: { label: 'Suelo SoilGrids' },
  crop: { label: 'Monitoreo' }, activity: { label: 'Labor' }, soil: { label: 'Muestra de suelo' }, gcp: { label: 'Punto de control' }, scan: { label: 'Nube / escaneo' },
  note: { label: 'Nota de campo' }, season: { label: 'Temporada' }, trial: { label: 'Ensayo en franjas' },
  cproject: { label: 'Proyecto de carbono' }, cplot: { label: 'Parcela permanente' }, cmonitor: { label: 'Monitoreo de carbono' },
  task: { label: 'Tarea' }, voice: { label: 'Nota de voz' }, input: { label: 'Insumo' }, stockmove: { label: 'Movimiento de inventario' },
  machine: { label: 'Máquina' }, machlog: { label: 'Bitácora de máquina' }, formdef: { label: 'Formulario' }, formrec: { label: 'Respuesta de formulario' },
  waterbal: { label: 'Balance hídrico' }, irrdesign: { label: 'Diseño de riego' }, fertplan: { label: 'Plan de fertilización' }, erosion: { label: 'Erosión USLE' }, costplan: { label: 'Costos del lote' }, costitem: { label: 'Costo' }, gemelo: { label: 'Gemelo 3D (reservorio / quebradas)' }, plantmap: { label: 'Conteo de plantas' }, imgstat: { label: 'Análisis de imagen' }, sat3: { label: 'Diagnóstico NDVI·NDMI·NDRE' }, cambio: { label: 'Cambios entre fechas' }, entorno: { label: 'Sol, viento y entorno' },
  // obra civil
  survey: { label: 'Levantamiento' }, earthwork: { label: 'Corte y relleno' }, road: { label: 'Vía' }, hydro: { label: 'Cuenca' }, civlog: { label: 'Bitácora de obra' }, crack: { label: 'Fisura' }, aggregate: { label: 'Agregados' }, lab: { label: 'Ensayo de laboratorio' },
};

export const treeHeight = (t) => (t.heightClinoM > 0 ? t.heightClinoM : t.heightM);
export const fieldCrown = (t) => (t.crownAxisMajorM > 0 && t.crownAxisMinorM > 0 ? Math.sqrt(t.crownAxisMajorM * t.crownAxisMinorM) : t.crownDiameterM);
