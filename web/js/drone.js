// Lectura y orden de fotos y archivos de dron (DJI y otras marcas), celular, cámara o PC.
// Sin dependencias y sin señal: EXIF, XMP (drone-dji, Camera, tiff, exif), HEIC, TIFF multiespectral,
// R-JPEG térmico (detección), MRK (RTK/PPK), SRT de video, KML/KMZ de misiones, ZIP y carpetas.
// Fórmulas de huella: ancho en el suelo W = 2·h·tan(HFOV/2); GSD = W / ancho en píxeles.

const R2D = 180 / Math.PI, D2R = Math.PI / 180;
const latin = new TextDecoder('latin1'), utf8 = new TextDecoder();

// ============================== ZIP (lectura) ==============================
/** Lista las entradas de un ZIP sin cargarlo entero (sirve para .zip de fotos y .kmz). */
export async function unzipList(file) {
  const tail = Math.min(file.size, 66000);
  const b = new Uint8Array(await file.slice(file.size - tail).arrayBuffer()), dv = new DataView(b.buffer);
  let e = -1; for (let i = b.length - 22; i >= 0; i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('El ZIP está dañado o es ZIP64 (más de 4 GB): descomprímelo y elige las fotos.');
  const n = dv.getUint16(e + 10, true), size = dv.getUint32(e + 12, true), off = dv.getUint32(e + 16, true);
  const cd = new Uint8Array(await file.slice(off, off + size).arrayBuffer()), c = new DataView(cd.buffer);
  const out = []; let p = 0;
  for (let i = 0; i < n && p + 46 <= cd.length; i++) {
    const method = c.getUint16(p + 10, true), csize = c.getUint32(p + 20, true), usize = c.getUint32(p + 24, true);
    const nl = c.getUint16(p + 28, true), xl = c.getUint16(p + 30, true), cl = c.getUint16(p + 32, true), lo = c.getUint32(p + 42, true);
    const name = utf8.decode(cd.subarray(p + 46, p + 46 + nl));
    if (!name.endsWith('/')) out.push({ name, method, csize, usize, lo });
    p += 46 + nl + xl + cl;
  }
  return out.map((en) => ({ ...en, async blob() {
    const h = new DataView(await file.slice(en.lo, en.lo + 30).arrayBuffer());
    const start = en.lo + 30 + h.getUint16(26, true) + h.getUint16(28, true), raw = file.slice(start, start + en.csize);
    if (en.method === 0) return raw;
    if (en.method !== 8 || typeof DecompressionStream === 'undefined') throw new Error('Compresión ZIP no soportada en este navegador.');
    return new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
  } }));
}

/** Expande .zip y .kmz: devuelve una lista plana de File. */
export async function expandFiles(files, onStep) {
  const out = [];
  for (const f of files) {
    if (/\.zip$/i.test(f.name)) {
      onStep?.(`Abriendo ${f.name}…`);
      for (const en of await unzipList(f)) {
        if (/(^|\/)(__MACOSX|\.)/.test(en.name)) continue;
        const b = await en.blob(); out.push(new File([b], en.name.split('/').pop(), { lastModified: f.lastModified }));
        out[out.length - 1].relPath = en.name;
      }
    } else out.push(f);
  }
  return out;
}

/** Recorre carpetas soltadas sobre la página (PC). */
export async function filesFromDrop(dt) {
  const items = [...(dt.items || [])].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!items.length) return [...(dt.files || [])];
  const out = [];
  const walk = async (en, path = '') => {
    if (en.isFile) { const f = await new Promise((res, rej) => en.file(res, rej)); f.relPath = path + f.name; out.push(f); return; }
    const r = en.createReader(); let batch;
    do { batch = await new Promise((res, rej) => r.readEntries(res, rej)); for (const c of batch) await walk(c, path + en.name + '/'); } while (batch.length);
  };
  for (const en of items) await walk(en);
  return out;
}

// ============================== TIFF / EXIF ==============================
const TSIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8 };
/** Lee un bloque TIFF (EXIF de JPEG/HEIC o archivo .tif). Devuelve {ifd0, exif, gps, le, dv}. */
export function parseTiff(b) {
  const le = b[0] === 0x49, dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const u16 = (o) => dv.getUint16(o, le), u32 = (o) => dv.getUint32(o, le);
  const value = (type, count, off) => {
    const sz = (TSIZE[type] || 1) * count, o = sz > 4 ? u32(off) : off;
    if (o + sz > b.length) return undefined;
    if (type === 2) return latin.decode(b.subarray(o, o + count)).replace(/\0+$/, '').trim();
    if (type === 7 || type === 1) return count > 4 ? b.subarray(o, o + count) : count === 1 ? b[o] : Array.from(b.subarray(o, o + count));
    const one = (i) => {
      const q = o + i * TSIZE[type];
      switch (type) { case 3: return u16(q); case 4: return u32(q); case 9: return dv.getInt32(q, le); case 8: return dv.getInt16(q, le);
        case 5: { const d = u32(q + 4); return d ? u32(q) / d : 0; } case 10: { const d = dv.getInt32(q + 4, le); return d ? dv.getInt32(q, le) / d : 0; }
        case 11: return dv.getFloat32(q, le); case 12: return dv.getFloat64(q, le); default: return b[q]; }
    };
    return count === 1 ? one(0) : Array.from({ length: Math.min(count, 1 << 16) }, (_, i) => one(i));
  };
  const ifd = (o) => {
    const t = {}; if (!o || o + 2 > b.length) return t;
    const n = u16(o); for (let i = 0; i < n; i++) { const q = o + 2 + i * 12; if (q + 12 > b.length) break; try { t[u16(q)] = value(u16(q + 2), u32(q + 4), q + 8); } catch {} }
    return t;
  };
  const ifd0 = ifd(u32(4)), exif = ifd(ifd0[0x8769]), gps = ifd(ifd0[0x8825]);
  return { ifd0, exif, gps };
}

/** XMP genérico: todas las propiedades «prefijo:Nombre» (atributos y elementos), con número si aplica. */
export function parseXmpAll(t) {
  const o = {};
  const put = (k, v) => { if (k.startsWith('xmlns') || k.startsWith('rdf:') || k.startsWith('x:') || k in o) return; v = v.trim(); const n = Number(v); o[k] = v !== '' && Number.isFinite(n) && /^[+-]?[\d.]+(e[+-]?\d+)?$/i.test(v) ? n : v; };
  for (const m of t.matchAll(/([A-Za-z][\w-]*:[A-Za-z][\w]*)\s*=\s*"([^"]*)"/g)) put(m[1], m[2]);
  for (const m of t.matchAll(/<([A-Za-z][\w-]*:[A-Za-z][\w]*)>([^<]+)<\/\1>/g)) put(m[1], m[2]);
  for (const m of t.matchAll(/<([A-Za-z][\w-]*:[A-Za-z][\w]*)>\s*<rdf:(?:Seq|Bag|Alt)>([\s\S]*?)<\/rdf:(?:Seq|Bag|Alt)>/g)) { const li = [...m[2].matchAll(/<rdf:li[^>]*>([^<]*)</g)].map((x) => x[1]); if (li.length) put(m[1], li.join(', ')); }
  return o;
}

const findBytes = (b, pat, from = 0) => { outer: for (let i = from; i <= b.length - pat.length; i++) { for (let j = 0; j < pat.length; j++) if (b[i + j] !== pat[j]) continue outer; return i; } return -1; };
const EXIF_SIG = [0x45, 0x78, 0x69, 0x66, 0, 0];

/** Lee los segmentos de un JPEG: EXIF, XMP y marcas de térmica (APP3 de DJI, FLIR). */
function scanJpeg(b) {
  const r = { tiff: null, xmp: '', app3: 0, flir: false };
  let p = 2;
  while (p + 4 < b.length && b[p] === 0xff) {
    const m = b[p + 1], len = (b[p + 2] << 8) | b[p + 3];
    if (m === 0xda || m === 0xd9 || len < 2) break;
    const seg = b.subarray(p + 4, Math.min(b.length, p + 2 + len));
    if (m === 0xe1) {
      if (seg[0] === 0x45 && seg[1] === 0x78 && seg[4] === 0) r.tiff = seg.subarray(6);
      else { const s = latin.decode(seg.subarray(0, 40)); if (s.includes('ns.adobe.com/xap') || s.includes('xmp')) r.xmp += utf8.decode(seg); else if (s.startsWith('FLIR')) r.flir = true; }
    } else if (m === 0xe3) r.app3 += seg.length;
    else if (m === 0xeb && latin.decode(seg.subarray(0, 4)) === 'FLIR') r.flir = true;
    p += 2 + len;
  }
  return r;
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(+v) ? +v : undefined);
const pick = (x, ...ks) => { for (const k of ks) { const v = num(x[k]); if (v !== undefined) return v; } return undefined; };
const dms = (a) => (Array.isArray(a) && a.length >= 3 ? a[0] + a[1] / 60 + a[2] / 3600 : num(a));

/** Fecha EXIF «AAAA:MM:DD hh:mm:ss» (+ subsegundos y zona) → milisegundos. Sin zona: hora local del equipo. */
export function exifTime(s, sub, off) {
  const m = /^(\d{4})[:-](\d\d)[:-](\d\d)[ T](\d\d):(\d\d):(\d\d)/.exec(s || ''); if (!m) return undefined;
  const ms = sub ? Math.round(+('0.' + String(sub).replace(/\D/g, '')) * 1000) : 0;
  if (off && /^[+-]\d\d:?\d\d$/.test(off)) return Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.${String(ms).padStart(3, '0')}${off.length === 5 ? off.slice(0, 3) + ':' + off.slice(3) : off}`);
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], ms).getTime();
}

const THERMAL_MODELS = /XT2|XT S|ZH20T|H20T|H30T|M2EA|MAVIC2-ENTERPRISE-ADVANCED|M3T|M3TD|M30T|M4T|M4TD|FLIR|Vue|Duo|IR|Boson|TH\b/i;
const MS_MODELS = /M3M|P4M|FC6360|MS600|Sequoia|RedEdge|Altum|Micasense|MS_/i;

/** Lee los metadatos de una foto (JPEG, HEIC, TIFF). No carga la imagen completa salvo TIFF pequeños. */
export async function readMeta(file) {
  const name = file.name || 'foto', ext = (name.split('.').pop() || '').toLowerCase();
  const o = { name, size: file.size, ext, path: file.relPath || file.webkitRelativePath || name };
  const head = new Uint8Array(await file.slice(0, Math.min(file.size, /tiff?$/.test(ext) ? 4 * 1024 * 1024 : 1024 * 1024)).arrayBuffer());
  let tiff = null, xmp = '', scan = null;
  if (head[0] === 0xff && head[1] === 0xd8) { scan = scanJpeg(head); tiff = scan.tiff; xmp = scan.xmp; o.format = 'jpeg'; }
  else if ((head[0] === 0x49 && head[1] === 0x49 && head[2] === 42) || (head[0] === 0x4d && head[1] === 0x4d && head[3] === 42)) { tiff = head; o.format = 'tiff'; }
  else { // HEIC/HEIF, DNG, PNG… → busca el bloque EXIF y el XMP en bruto
    o.format = /hei[cf]/.test(ext) ? 'heic' : ext;
    const i = findBytes(head, EXIF_SIG); if (i >= 0) tiff = head.subarray(i + 6);
    else { const j = findBytes(head, [0x4d, 0x4d, 0, 42]); if (j >= 0 && /hei[cf]|dng/.test(ext)) tiff = head.subarray(j); }
  }
  if (!xmp) { const s = latin.decode(head); const a = s.indexOf('<x:xmpmeta'), z = s.indexOf('</x:xmpmeta>'); if (a >= 0 && z > a) xmp = utf8.decode(head.subarray(a, z + 12)); }
  let t = { ifd0: {}, exif: {}, gps: {} };
  if (tiff) try { t = parseTiff(tiff); } catch {}
  if (!xmp && t.ifd0[700]) xmp = utf8.decode(t.ifd0[700] instanceof Uint8Array ? t.ifd0[700] : new Uint8Array(t.ifd0[700]));
  const x = xmp ? parseXmpAll(xmp) : {};
  const I = t.ifd0, E = t.exif, G = t.gps;
  o.make = (I[0x10f] || x['tiff:Make'] || '').trim(); o.model = (I[0x110] || x['tiff:Model'] || '').trim();
  o.serial = E[0xa431] || x['drone-dji:DroneSerialNumber'] || x['aux:SerialNumber'] || x['exifEX:BodySerialNumber'] || '';
  o.camSerial = x['drone-dji:CameraSerialNumber'] || '';
  o.lens = E[0xa434] || ''; o.software = I[0x131] || '';
  o.width = E[0xa002] || I[256] || x['exif:PixelXDimension'] || 0; o.height = E[0xa003] || I[257] || x['exif:PixelYDimension'] || 0;
  o.orientation = I[0x112] || 1;
  o.focal = num(E[0x920a]) ?? num(x['exif:FocalLength']); o.f35 = num(E[0xa405]) ?? num(x['exif:FocalLengthIn35mmFilm']);
  o.fnum = num(E[0x829d]); o.exposure = num(E[0x829a]); o.iso = Array.isArray(E[0x8827]) ? E[0x8827][0] : num(E[0x8827]);
  o.timeStr = E[0x9003] || I[0x132] || x['exif:DateTimeOriginal'] || x['xmp:CreateDate'] || '';
  o.t = exifTime(o.timeStr, E[0x9291], E[0x9011]);
  // GPS EXIF
  let lat = dms(G[2]), lon = dms(G[4]);
  if (lat !== undefined && G[1] === 'S') lat = -lat; if (lon !== undefined && G[3] === 'W') lon = -lon;
  if (lat && lon) { o.lat = lat; o.lon = lon; }
  const ga = num(G[6]); if (ga !== undefined) o.gpsAlt = G[5] === 1 ? -ga : ga;
  if (G[0x11] !== undefined) o.heading = num(G[0x11]);
  if (G[0x1f] !== undefined) o.hAcc = num(G[0x1f]);
  if (!o.t && G[0x1d] && Array.isArray(G[7])) { const d = G[0x1d].replace(/:/g, '-'); o.t = Date.parse(`${d}T${G[7].map((v) => String(Math.floor(v)).padStart(2, '0')).join(':')}Z`); }
  // DJI y otras marcas (XMP)
  const xl = pick(x, 'drone-dji:GpsLatitude', 'drone-dji:GPSLatitude', 'Camera:GPSLatitude'), xo = pick(x, 'drone-dji:GpsLongitude', 'drone-dji:GpsLongtitude', 'drone-dji:GPSLongitude');
  if (xl && xo) { o.lat = xl; o.lon = xo; }
  o.absAlt = pick(x, 'drone-dji:AbsoluteAltitude', 'Camera:AbsoluteAltitude') ?? o.gpsAlt;
  o.relAlt = pick(x, 'drone-dji:RelativeAltitude', 'Camera:RelativeAltitude', 'Camera:AboveGroundAltitude');
  o.yaw = pick(x, 'drone-dji:GimbalYawDegree', 'Camera:Yaw', 'drone-dji:FlightYawDegree') ?? o.heading;
  o.pitch = pick(x, 'drone-dji:GimbalPitchDegree', 'Camera:Pitch');
  o.roll = pick(x, 'drone-dji:GimbalRollDegree', 'Camera:Roll');
  o.flightYaw = pick(x, 'drone-dji:FlightYawDegree'); o.flightPitch = pick(x, 'drone-dji:FlightPitchDegree'); o.flightRoll = pick(x, 'drone-dji:FlightRollDegree');
  const vx = pick(x, 'drone-dji:FlightXSpeed'), vy = pick(x, 'drone-dji:FlightYSpeed'), vz = pick(x, 'drone-dji:FlightZSpeed');
  if (vx !== undefined) o.speed = Math.hypot(vx, vy || 0, vz || 0);
  o.rtkFlag = pick(x, 'drone-dji:RtkFlag'); // 50 = fijo, 34 = flotante, 16 = simple
  o.rtkStd = [pick(x, 'drone-dji:RtkStdLat'), pick(x, 'drone-dji:RtkStdLon'), pick(x, 'drone-dji:RtkStdHgt')];
  o.lrf = { dist: pick(x, 'drone-dji:LRFTargetDistance'), lat: pick(x, 'drone-dji:LRFTargetLat'), lon: pick(x, 'drone-dji:LRFTargetLon'), alt: pick(x, 'drone-dji:LRFTargetAbsAlt') };
  if (!o.lrf.dist) delete o.lrf;
  o.calFocalPx = pick(x, 'drone-dji:CalibratedFocalLength');
  o.dewarp = x['drone-dji:DewarpData'] || '';
  o.captureId = x['drone-dji:CaptureUUID'] || x['Camera:CaptureId'] || x['MicaSense:CaptureId'] || '';
  o.band = x['Camera:BandName'] || x['drone-dji:BandName'] || '';
  o.wavelength = pick(x, 'Camera:CentralWavelength');
  o.irradiance = pick(x, 'drone-dji:Irradiance', 'Camera:Irradiance');
  o.blackLevel = pick(x, 'drone-dji:BlackLevel', 'Camera:BlackLevel'); o.sensorGain = pick(x, 'drone-dji:SensorGain'); o.expTimeUs = pick(x, 'drone-dji:ExposureTime');
  o.source = x['drone-dji:ImageSource'] || '';
  // tipo de cámara
  const n = name.toUpperCase();
  const isDji = /DJI/i.test(o.make) || Object.keys(x).some((k) => k.startsWith('drone-dji:'));
  o.thermal = /Infrared/i.test(o.source) || !!(scan && (scan.app3 > 50000 || scan.flir)) || /_T\.(JPG|JPEG)$/.test(n) || (THERMAL_MODELS.test(o.model) && o.width && o.width <= 1280 && o.height <= 1024);
  o.ms = !!o.band || /_MS_|\.TIF+$/.test(n) && MS_MODELS.test(o.model + ' ' + n);
  if (o.ms && !o.band) { const mb = n.match(/_MS_(G|R|RE|NIR|B)\./); if (mb) o.band = { G: 'Green', R: 'Red', RE: 'RedEdge', NIR: 'NIR', B: 'Blue' }[mb[1]]; }
  o.zoom = /_Z\.(JPG|JPEG)$/.test(n) || /Zoom/i.test(o.source) || (o.f35 || 0) > 90;
  o.kind = o.thermal ? 'termica' : o.ms ? 'multiespectral' : o.zoom ? 'zoom' : 'rgb';
  o.device = isDji || o.relAlt !== undefined ? 'dron' : /apple|samsung|xiaomi|motorola|huawei|google|oppo|vivo|realme|honor|oneplus|tecno|infinix/i.test(o.make) ? 'celular' : o.make ? 'camara' : 'desconocido';
  o.seq = +(n.match(/_(\d{4})(?:_[A-Z]+)?\.[A-Z]+$/) || n.match(/(\d{3,5})\.[A-Z]+$/) || [])[1] || 0;
  o.xmp = x; // todo lo demás queda disponible
  if (o.pitch !== undefined) o.nadir = Math.abs(o.pitch + 90) <= 15;
  return o;
}

// ============================== geometría ==============================
export const toXY = (lat0, lon0) => (lat, lon) => [(lon - lon0) * 111320 * Math.cos(lat0 * D2R), (lat - lat0) * 110574];
export const toLL = (lat0, lon0) => (x, y) => [lat0 + y / 110574, lon0 + x / (111320 * Math.cos(lat0 * D2R))];
export const dist = (a, b) => { const k = toXY(a.lat, a.lon), [x, y] = k(b.lat, b.lon); return Math.hypot(x, y); };
const bearing = (a, b) => { const [x, y] = toXY(a.lat, a.lon)(b.lat, b.lon); return (Math.atan2(x, y) * R2D + 360) % 360; };

/** Campo de visión horizontal (°) desde la focal equivalente 35 mm (diagonal 43,27 mm). Sin dato: 73,7° (24 mm). */
export function hfov(m) {
  const w = m.width || 4000, h = m.height || 3000;
  if (m.calFocalPx && m.width) return 2 * Math.atan(m.width / 2 / m.calFocalPx) * R2D;
  const f35 = m.f35 || (m.kind === 'termica' ? 40 : m.kind === 'multiespectral' ? 25 : 24);
  const diag = 2 * Math.atan(43.27 / (2 * f35)); const k = w / Math.hypot(w, h);
  return 2 * Math.atan(Math.tan(diag / 2) * k) * R2D;
}
/** Altura sobre el terreno usada para la huella (m). */
export const agl = (m) => (m.relAlt > 1 ? m.relAlt : undefined);
/** GSD en cm/píxel: GSD = 2·h·tan(HFOV/2)/ancho. */
export const gsdCm = (m) => (agl(m) && m.width ? 2 * agl(m) * Math.tan(hfov(m) / 2 * D2R) / m.width * 100 : undefined);
/** Huella en el suelo (4 esquinas lat/lon) de una foto nadiral, terreno plano, rotada con el rumbo del gimbal. */
export function footprint(m) {
  const h = agl(m); if (!h || !m.lat || m.nadir === false) return null;
  const w = m.width || 4000, hh = m.height || 3000, W = 2 * h * Math.tan(hfov(m) / 2 * D2R), H = W * hh / w, t = (m.yaw || 0) * D2R;
  const back = toLL(m.lat, m.lon);
  return [[-W / 2, H / 2], [W / 2, H / 2], [W / 2, -H / 2], [-W / 2, -H / 2]].map(([r, u]) => back(r * Math.cos(t) + u * Math.sin(t), -r * Math.sin(t) + u * Math.cos(t)));
}
/** Envolvente convexa (monotone chain) en metros → área en m². */
export function hullArea(pts) {
  if (pts.length < 3) return 0;
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]); const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = []; for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  const h = lo.slice(0, -1).concat(up.slice(0, -1)); let a = 0; for (let i = 0; i < h.length; i++) { const [x1, y1] = h[i], [x2, y2] = h[(i + 1) % h.length]; a += x1 * y2 - x2 * y1; }
  return { area: Math.abs(a) / 2, hull: h };
}
const median = (a) => { if (!a.length) return undefined; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// ============================== orden por vuelo ==============================
/** Interpola posición por hora para fotos sin GPS entre fotos con GPS del mismo grupo (≤ 120 s). */
function fillByTime(ph) {
  const withG = ph.filter((p) => p.lat && p.t);
  for (const p of ph) {
    if (p.lat || !p.t) continue;
    let a, b; for (const q of withG) { if (q.t <= p.t && (!a || q.t > a.t)) a = q; if (q.t >= p.t && (!b || q.t < b.t)) b = q; }
    if (a && b && b.t - a.t <= 120000) { const k = b.t === a.t ? 0 : (p.t - a.t) / (b.t - a.t); p.lat = a.lat + k * (b.lat - a.lat); p.lon = a.lon + k * (b.lon - a.lon); if (a.relAlt !== undefined) p.relAlt = a.relAlt + k * ((b.relAlt ?? a.relAlt) - a.relAlt); p.posSource = 'interpolada por hora'; }
  }
}

/**
 * Ordena fotos desordenadas: quita duplicados, separa por equipo (marca, modelo, serie) y por pausas de más de
 * `gapMin` minutos (cambio de batería = vuelo nuevo), ordena por hora y número de archivo, y calcula el resumen.
 */
export function organize(metas, { gapMin = 4 } = {}) {
  const seen = new Set(), uniq = [];
  for (const m of metas) { const k = `${m.name}|${m.size}|${m.t || ''}`; if (seen.has(k)) continue; seen.add(k); uniq.push(m); }
  const byDev = new Map();
  for (const m of uniq) { const k = m.device === 'celular' || m.device === 'camara' ? `${m.device}|${m.make}|${m.model}` : `${m.make}|${m.model}|${m.serial}`; if (!byDev.has(k)) byDev.set(k, []); byDev.get(k).push(m); }
  const groups = [];
  for (const list of byDev.values()) {
    list.sort((a, b) => (a.t || 0) - (b.t || 0) || a.seq - b.seq || a.name.localeCompare(b.name));
    const gap = (list[0].device === 'dron' ? gapMin : 60) * 60000;
    let cur = null;
    for (const m of list) {
      if (!cur || (m.t && cur.last && m.t - cur.last > gap)) { cur = { photos: [], last: 0 }; groups.push(cur); }
      cur.photos.push(m); if (m.t) cur.last = m.t;
    }
  }
  const out = groups.map((g) => summarize(g.photos)).sort((a, b) => (a.start || 0) - (b.start || 0));
  out.forEach((f, i) => (f.n = i + 1));
  return out;
}

/** Resumen de un vuelo: duración, área, altura, GSD, traslapes y avisos de calidad. */
export function summarize(photos) {
  fillByTime(photos);
  const f = { photos, start: photos.find((p) => p.t)?.t, end: [...photos].reverse().find((p) => p.t)?.t };
  const m0 = photos[0];
  f.device = m0.device; f.make = m0.make; f.model = m0.model; f.serial = m0.serial;
  f.kinds = [...new Set(photos.map((p) => p.kind))];
  f.bands = [...new Set(photos.map((p) => p.band).filter(Boolean))];
  const g = photos.filter((p) => p.lat);
  f.noGps = photos.length - g.length;
  f.durationS = f.start && f.end ? (f.end - f.start) / 1000 : 0;
  if (g.length) {
    f.center = [g.reduce((a, p) => a + p.lat, 0) / g.length, g.reduce((a, p) => a + p.lon, 0) / g.length];
    const k = toXY(f.center[0], f.center[1]), pts = [];
    for (const p of g) { const fp = footprint(p); (fp || [[p.lat, p.lon]]).forEach(([la, lo]) => pts.push(k(la, lo))); }
    const h = hullArea(pts); f.areaHa = (h.area || 0) / 1e4; f.hull = (h.hull || []).map(([x, y]) => toLL(f.center[0], f.center[1])(x, y));
    let L = 0; for (let i = 1; i < g.length; i++) L += dist(g[i - 1], g[i]); f.pathM = L;
  }
  const alts = photos.map(agl).filter(Boolean); f.altM = median(alts); f.altSpread = alts.length ? Math.max(...alts) - Math.min(...alts) : 0;
  const main = photos.filter((p) => p.kind === (f.kinds.includes('rgb') ? 'rgb' : f.kinds[0]));
  f.gsdCm = median(main.map(gsdCm).filter(Boolean));
  f.nadirPct = photos.filter((p) => p.pitch !== undefined).length ? photos.filter((p) => p.nadir).length / photos.filter((p) => p.pitch !== undefined).length * 100 : undefined;
  f.rtkFixPct = photos.some((p) => p.rtkFlag !== undefined) ? photos.filter((p) => p.rtkFlag === 50).length / photos.length * 100 : undefined;
  // traslape frontal y lateral (aprox.): separación entre fotos y entre pasadas frente al tamaño de la huella
  const seq = main.filter((p) => p.lat && agl(p));
  if (seq.length >= 4) {
    const lines = []; let cur = [seq[0]];
    for (let i = 1; i < seq.length; i++) {
      const b1 = cur.length >= 2 ? bearing(cur[cur.length - 2], cur[cur.length - 1]) : null, b2 = bearing(seq[i - 1], seq[i]);
      const turn = b1 === null ? 0 : Math.abs(((b2 - b1 + 540) % 360) - 180);
      if (turn > 35 || dist(seq[i - 1], seq[i]) > 3 * (median(cur.slice(1).map((p, j) => dist(cur[j], p))) || 1e9)) { lines.push(cur); cur = []; }
      cur.push(seq[i]);
    }
    lines.push(cur);
    const fpW = 2 * f.altM * Math.tan(hfov(m0) / 2 * D2R), fpH = fpW * (m0.height || 3) / (m0.width || 4);
    const along = median(lines.flatMap((l) => l.slice(1).map((p, j) => dist(l[j], p))).filter((d) => d > 0.3));
    if (along) {
      // la cámara de DJI en mapeo va con el lado largo perpendicular al avance → avance contra el lado corto
      f.overlapFront = Math.max(0, Math.min(99, (1 - along / fpH) * 100));
    }
    const long = lines.filter((l) => l.length >= 3);
    if (long.length >= 2) {
      const mids = long.map((l) => l[l.length >> 1]);
      const sp = mids.map((m, i) => Math.min(...long.filter((_, j) => j !== i).flatMap((l) => l.map((p) => dist(m, p))))).filter((d) => d > 0.5);
      const s = median(sp); if (s) f.overlapSide = Math.max(0, Math.min(99, (1 - s / fpW) * 100));
    }
    f.lines = lines.length;
  }
  // avisos de calidad (tipo «Reporte de alineación» de Metashape, antes de procesar)
  const w = [];
  if (f.noGps) w.push(`${f.noGps} foto(s) sin GPS: ubícalas en el mapa o se usarán sin posición.`);
  if (f.overlapFront !== undefined && f.overlapFront < 70) w.push(`Traslape frontal ≈ ${Math.round(f.overlapFront)} %: para ortomosaico se recomienda ≥ 75 % (≥ 80 % en cultivos altos y bosque).`);
  if (f.overlapSide !== undefined && f.overlapSide < 60) w.push(`Traslape lateral ≈ ${Math.round(f.overlapSide)} %: se recomienda ≥ 65–70 %.`);
  if (f.altSpread > 15) w.push(`La altura varió ${Math.round(f.altSpread)} m dentro del vuelo: GSD desigual.`);
  if (f.nadirPct !== undefined && f.nadirPct < 80 && f.device === 'dron') w.push(`Solo ${Math.round(f.nadirPct)} % de fotos con cámara a −90°: las oblicuas ayudan al 3D pero no al mosaico rápido.`);
  if (photos.some((p) => (p.exposure || 0) > 1 / 250) && f.device === 'dron') w.push('Hay fotos con exposición más lenta que 1/250 s: posible desenfoque por movimiento.');
  if (f.rtkFixPct !== undefined && f.rtkFixPct < 95) w.push(`RTK fijo solo en ${Math.round(f.rtkFixPct)} % de fotos: usa el archivo MRK + PPK o puntos de control (GCP).`);
  f.warnings = w;
  return f;
}

// ============================== MRK (RTK/PPK de DJI) ==============================
/** Archivo «*_Timestamp.MRK»: índice, tiempo GPS, correcciones de antena y posición por foto con su calidad (Q 50 = fijo). */
export function parseMRK(text) {
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    const idx = line.match(/^\s*(\d+)\s+([\d.]+)\s+\[(\d+)\]/); if (!idx) continue;
    const g = (tag) => { const m = line.match(new RegExp(`(-?[\\d.]+),\\s*${tag}\\b`)); return m ? +m[1] : undefined; };
    const std = line.match(/([\d.]+),\s*([\d.]+),\s*([\d.]+)\s+\d+,\s*Q/);
    const sow = +idx[2], week = +idx[3];
    rows.push({ i: +idx[1], utc: Date.UTC(1980, 0, 6) + (week * 604800 + sow - 18) * 1000, lat: g('Lat'), lon: g('Lon'), ellh: g('Ellh'), q: g('Q'), std: std ? [+std[1], +std[2], +std[3]] : null });
  }
  return rows;
}
/** Asigna las posiciones del MRK a las fotos de un vuelo por número de foto. Devuelve cuántas se corrigieron. */
export function applyMRK(flight, rows) {
  const bySeq = new Map(rows.map((r) => [r.i, r])); let n = 0;
  const ph = flight.photos.filter((p) => p.kind !== 'multiespectral' || p.band === 'NIR' || !p.band);
  ph.forEach((p, k) => {
    const r = bySeq.get(p.seq) || (rows.length === ph.length ? rows[k] : null);
    if (r?.lat && r?.lon) { p.lat = r.lat; p.lon = r.lon; p.absAlt = r.ellh; p.rtkFlag = r.q; p.rtkStd = r.std || p.rtkStd; p.posSource = `MRK (Q ${r.q})`; n++; }
  });
  return n;
}
/** Reconoce a qué vuelo pertenece un MRK: el de cantidad de fotos y horario más parecidos. */
export function matchMRK(flights, rows) {
  if (!rows.length) return null;
  const t0 = rows[0].utc, t1 = rows[rows.length - 1].utc;
  let best = null, bs = Infinity;
  for (const f of flights) {
    if (f.device !== 'dron') continue;
    const dn = Math.abs(f.photos.length - rows.length) / Math.max(rows.length, 1);
    // la hora de la foto es local sin zona: se compara la duración y se tolera el huso horario (múltiplos de 30 min)
    const dd = Math.abs((f.durationS || 0) - (t1 - t0) / 1000) / Math.max(60, (t1 - t0) / 1000);
    const off = f.start ? Math.abs(((f.start - t0) % 1800000 + 2700000) % 1800000 - 900000) / 900000 : 1;
    const s = dn * 2 + dd + (1 - off);
    if (s < bs) { bs = s; best = f; }
  }
  return best;
}

// ============================== SRT de video DJI ==============================
/** Subtítulos .SRT de DJI: posición, alturas, gimbal y cámara de cada cuadro (formatos nuevos y antiguos). */
export function parseSRT(text) {
  const out = [];
  for (const blk of text.split(/\r?\n\r?\n/)) {
    const tm = blk.match(/(\d\d):(\d\d):(\d\d)[,.](\d{3})\s*-->/); if (!tm) continue;
    const s = +tm[1] * 3600 + +tm[2] * 60 + +tm[3] + +tm[4] / 1000;
    const v = (k) => { const m = blk.match(new RegExp(`\\b${k}\\s*[:=]\\s*\\[?(-?[\\d.]+)`)); return m ? +m[1] : undefined; };
    let lat = v('latitude'), lon = v('longitude') ?? v('longtitude'), rel = v('rel_alt'), abs = v('abs_alt');
    const gps = blk.match(/GPS\s*\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)/); if (gps && !lat) { lon = +gps[1]; lat = +gps[2]; abs = +gps[3]; }
    const h = blk.match(/\bH\s*[:=]?\s*(-?[\d.]+)\s*m/); if (h && rel === undefined) rel = +h[1];
    const date = blk.match(/(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)(?:[.,](\d+))?/);
    out.push({ s, lat, lon, relAlt: rel, absAlt: abs, yaw: v('gb_yaw'), pitch: v('gb_pitch'), roll: v('gb_roll'), f35: v('focal_len'), iso: v('iso'), t: date ? exifTime(date[1].replace(/-/g, ':'), date[2]) : undefined });
  }
  return out.filter((r) => r.lat && r.lon);
}

/** Saca fotos de un video MP4 de dron cada `every` segundos con la posición del SRT. */
export async function framesFromVideo(file, srt, { every = 2, maxW = 1920, onStep } = {}) {
  const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = URL.createObjectURL(file);
  await new Promise((res, rej) => { v.onloadedmetadata = res; v.onerror = () => rej(new Error('El navegador no puede leer este video (prueba MP4 H.264).')); });
  const s = Math.min(1, maxW / v.videoWidth), cv = document.createElement('canvas'); cv.width = Math.round(v.videoWidth * s); cv.height = Math.round(v.videoHeight * s);
  const out = [], base = file.name.replace(/\.\w+$/, '');
  for (let t = 0.5, i = 1; t < v.duration; t += every, i++) {
    await new Promise((res) => { v.onseeked = res; v.currentTime = t; });
    cv.getContext('2d').drawImage(v, 0, 0, cv.width, cv.height);
    const blob = await new Promise((res) => cv.toBlob(res, 'image/jpeg', 0.9));
    const r = srt.reduce((a, b) => (Math.abs(b.s - t) < Math.abs(a.s - t) ? b : a), srt[0]) || {};
    const name = `${base}_cuadro_${String(i).padStart(4, '0')}.jpg`;
    const f = new File([blob], name, { type: 'image/jpeg' });
    out.push({ file: f, meta: { name, size: blob.size, format: 'jpeg', make: 'DJI', model: 'Video', device: 'dron', kind: 'rgb', seq: i, width: cv.width, height: cv.height, lat: r.lat, lon: r.lon, relAlt: r.relAlt, absAlt: r.absAlt, yaw: r.yaw, pitch: r.pitch ?? -90, nadir: r.pitch === undefined ? undefined : Math.abs(r.pitch + 90) <= 15, f35: r.f35, t: r.t || (srt[0]?.t ? srt[0].t + t * 1000 : undefined), posSource: 'SRT del video', xmp: {} } });
    onStep?.(`Cuadro ${i} de ${Math.floor(v.duration / every)}`);
  }
  URL.revokeObjectURL(v.src);
  return out;
}

// ============================== KML / KMZ de misiones ==============================
/** Misiones DJI (KMZ de Pilot 2 / Fly / FlightHub: wpmz/template.kml + waylines.wpml) o KML de otras apps. */
export async function parseMission(file) {
  let texts = [];
  if (/\.kmz$/i.test(file.name) || /\.zip$/i.test(file.name)) { for (const e of await unzipList(file)) if (/\.(kml|wpml)$/i.test(e.name)) texts.push([e.name, await (await e.blob()).text()]); }
  else texts = [[file.name, await file.text()]];
  const res = { name: file.name.replace(/\.\w+$/, ''), polygons: [], lines: [], points: [], params: {} };
  for (const [n, t] of texts) {
    const doc = new DOMParser().parseFromString(t, 'application/xml');
    const coords = (el) => el.textContent.trim().split(/\s+/).map((c) => c.split(',').map(Number)).filter((c) => c.length >= 2 && Number.isFinite(c[0])).map(([lon, lat, h]) => ({ lat, lon, h }));
    doc.querySelectorAll('Polygon outerBoundaryIs coordinates, Polygon coordinates').forEach((c) => { const p = coords(c); if (p.length >= 3 && !res.polygons.some((q) => q.length === p.length && q[0].lat === p[0].lat)) res.polygons.push(p); });
    doc.querySelectorAll('LineString coordinates').forEach((c) => res.lines.push(coords(c)));
    doc.querySelectorAll('Placemark').forEach((pm) => {
      const pt = pm.querySelector('Point coordinates'); if (!pt) return;
      const c = coords(pt)[0]; if (!c) return;
      const g = (tag) => { const e = pm.getElementsByTagName('wpml:' + tag)[0]; return e ? +e.textContent : undefined; };
      res.points.push({ ...c, h: g('executeHeight') ?? g('height') ?? c.h, speed: g('waypointSpeed'), idx: g('index'), file: n });
    });
    const P = (tag) => { const e = doc.getElementsByTagName('wpml:' + tag)[0]; return e ? e.textContent.trim() : undefined; };
    Object.assign(res.params, Object.fromEntries([['Altura de vuelo (m)', P('globalShootHeight') || P('globalHeight') || P('executeHeight')], ['Velocidad (m/s)', P('autoFlightSpeed') || P('globalTransitionalSpeed')], ['Traslape frontal (%)', P('orthoCameraOverlapH')], ['Traslape lateral (%)', P('orthoCameraOverlapW')], ['Dirección de pasadas (°)', P('direction')], ['Tipo de plantilla', P('templateType')], ['Dron', P('droneEnumValue') ? `código ${P('droneEnumValue')}` : undefined], ['Fin de misión', P('finishAction')]].filter(([, v]) => v !== undefined)));
  }
  return res;
}

// ============================== TIFF multiespectral (16 bits) ==============================
/** Decodifica un TIFF de una banda sin compresión (DJI P4M / M3M, MicaSense) a Float32 reducido a `maxW`. */
export async function readBand(file, maxW = 320) {
  const b = new Uint8Array(await file.arrayBuffer()), dv = new DataView(b.buffer), le = b[0] === 0x49;
  const { ifd0: I } = parseTiff(b);
  const w = I[256], h = I[257], bps = Array.isArray(I[258]) ? I[258][0] : I[258] || 8, comp = I[259] || 1;
  if (comp !== 1) throw new Error(`TIFF comprimido (tipo ${comp}): se procesa en la nube con ODM.`);
  const offs = [].concat(I[273] || []), rps = I[278] || h, step = Math.max(1, Math.ceil(w / maxW)), W = Math.floor(w / step), H = Math.floor(h / step);
  const out = new Float32Array(W * H), bytes = bps / 8;
  for (let y = 0; y < H; y++) {
    const sy = y * step, strip = Math.floor(sy / rps), base = offs[strip] + (sy - strip * rps) * w * bytes;
    for (let x = 0; x < W; x++) { const o = base + x * step * bytes; out[y * W + x] = bytes === 2 ? dv.getUint16(o, le) : b[o]; }
  }
  return { w: W, h: H, data: out };
}
/** Reflectancia aproximada de una banda: (DN − negro) / (ganancia · exposición) / irradiancia del sensor de luz. */
export function reflectance(band, m) {
  const k = 1 / (((m.sensorGain || 1) * ((m.expTimeUs || 1000) / 1e6)) * (m.irradiance || 1));
  const bl = m.blackLevel || 0, d = band.data, out = new Float32Array(d.length);
  for (let i = 0; i < d.length; i++) out[i] = Math.max(0, d[i] - bl) * k;
  return { ...band, data: out };
}
/** NDVI = (NIR − Rojo)/(NIR + Rojo) y NDRE = (NIR − RE)/(NIR + RE) píxel a píxel. */
export function ndImage(a, b) {
  const n = Math.min(a.data.length, b.data.length), out = new Float32Array(n); let s = 0, c = 0;
  for (let i = 0; i < n; i++) { const t = a.data[i] + b.data[i]; out[i] = t > 0 ? (a.data[i] - b.data[i]) / t : NaN; if (t > 0) { s += out[i]; c++; } }
  return { w: a.w, h: a.h, data: out, mean: c ? s / c : NaN };
}
/** Rampa rojo-amarillo-verde para índices de −0,1 a 0,9. */
export function ndviColor(v) {
  if (!Number.isFinite(v)) return [0, 0, 0, 0];
  const t = Math.max(0, Math.min(1, (v + 0.1) / 1.0));
  const r = t < 0.5 ? 215 : Math.round(215 - (t - 0.5) * 2 * 190), g = t < 0.5 ? Math.round(48 + t * 2 * 170) : Math.round(218 - (t - 0.5) * 2 * 70);
  return [r, g, 40, 255];
}

// ============================== exportar para ODM / Metashape ==============================
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b, c = 0xffffffff) => { for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return c; };
/** ZIP sin compresión que no carga las fotos en memoria a la vez (las fotos JPEG no comprimen más). */
export async function zipBlobs(entries, onStep) {
  const enc = new TextEncoder(), parts = [], central = []; let off = 0, i = 0;
  for (const [name, data] of entries) {
    const blob = data instanceof Blob ? data : new Blob([data]);
    let c = 0xffffffff; for (let p = 0; p < blob.size; p += 8 << 20) c = crc32(new Uint8Array(await blob.slice(p, p + (8 << 20)).arrayBuffer()), c);
    c = (c ^ 0xffffffff) >>> 0;
    const nb = enc.encode(name), h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint32(14, c, true); h.setUint32(18, blob.size, true); h.setUint32(22, blob.size, true); h.setUint16(26, nb.length, true);
    parts.push(h.buffer, nb, blob);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint32(16, c, true); ch.setUint32(20, blob.size, true); ch.setUint32(24, blob.size, true); ch.setUint16(28, nb.length, true); ch.setUint32(42, off, true);
    central.push(ch.buffer, nb); off += 30 + nb.length + blob.size;
    if (off > 4.2e9) throw new Error('El paquete pasa de 4 GB: divide el vuelo (elige menos fotos) o súbelas en dos partes.');
    onStep?.(`Empaquetando ${++i} de ${entries.length}`);
  }
  const cs = central.reduce((a, b) => a + (b.byteLength ?? b.length), 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, entries.length, true); e.setUint16(10, entries.length, true); e.setUint32(12, cs, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...central, e.buffer], { type: 'application/zip' });
}
/** geo.txt de ODM (EPSG:4326): imagen lon lat alt yaw pitch roll [precisión horizontal vertical]. */
export function geoTxt(photos) {
  const rows = photos.filter((p) => p.lat && p.posSource).map((p) => [p.name, p.lon.toFixed(9), p.lat.toFixed(9), (p.absAlt ?? 0).toFixed(3), (p.yaw ?? 0).toFixed(2), (p.pitch ?? -90).toFixed(2), (p.roll ?? 0).toFixed(2), p.rtkStd?.[0] ? Math.max(p.rtkStd[0], p.rtkStd[1]).toFixed(3) : '', p.rtkStd?.[2] ? p.rtkStd[2].toFixed(3) : ''].join(' ').trim());
  return rows.length ? 'EPSG:4326\n' + rows.join('\n') + '\n' : '';
}
/** gcp_list.txt de ODM: geo_x geo_y geo_z píxel_x píxel_y imagen nombre (EPSG:4326, z elipsoidal o msnm según el GCP). */
export function gcpTxt(marks) {
  return marks.length ? 'EPSG:4326\n' + marks.map((m) => `${m.lon.toFixed(9)} ${m.lat.toFixed(9)} ${(m.z || 0).toFixed(3)} ${m.px.toFixed(1)} ${m.py.toFixed(1)} ${m.image} ${m.code}`).join('\n') + '\n' : '';
}
/** Fotos cuya huella contiene el punto y su píxel aproximado (inverso de la huella). Para marcar GCP. */
export function photosSeeing(photos, lat, lon) {
  const out = [];
  for (const p of photos) {
    const h = agl(p); if (!h || !p.lat || p.nadir === false) continue;
    const w = p.width || 4000, hh = p.height || 3000, gsd = 2 * h * Math.tan(hfov(p) / 2 * D2R) / w, t = (p.yaw || 0) * D2R;
    const [E, N] = toXY(p.lat, p.lon)(lat, lon), r = E * Math.cos(t) - N * Math.sin(t), u = E * Math.sin(t) + N * Math.cos(t);
    const px = w / 2 + r / gsd, py = hh / 2 - u / gsd;
    if (px > 0 && px < w && py > 0 && py < hh) out.push({ p, px, py, d: Math.hypot(px - w / 2, py - hh / 2) });
  }
  return out.sort((a, b) => a.d - b.d);
}
