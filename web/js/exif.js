// Lectura mínima de metadatos de fotos de dron (JPEG): EXIF (GPS, focal 35 mm) y XMP de DJI (altura relativa, rumbo y cabeceo del gimbal).
export async function readPhotoMeta(file) {
  const buf = new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer());
  const out = {};
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return out;
  let p = 2;
  while (p + 4 < buf.length && buf[p] === 0xff) {
    const m = buf[p + 1], len = (buf[p + 2] << 8) | buf[p + 3];
    if (m === 0xda || m === 0xd9) break;
    const seg = buf.subarray(p + 4, p + 2 + len);
    if (m === 0xe1) {
      const head = String.fromCharCode(...seg.subarray(0, 6));
      if (head.startsWith('Exif')) Object.assign(out, parseExif(seg.subarray(6)));
      else { const txt = new TextDecoder().decode(seg); if (txt.includes('x:xmpmeta') || txt.includes('drone-dji')) Object.assign(out, parseXmp(txt)); }
    }
    p += 2 + len;
  }
  return out;
}

export function parseXmp(t) {
  const g = (k) => { const m = t.match(new RegExp(`drone-dji:${k}\\s*=\\s*"([^"]+)"`)) || t.match(new RegExp(`<drone-dji:${k}>([^<]+)<`)); return m ? parseFloat(m[1]) : undefined; };
  const o = { relAlt: g('RelativeAltitude'), absAlt: g('AbsoluteAltitude'), yaw: g('GimbalYawDegree') ?? g('FlightYawDegree'), pitch: g('GimbalPitchDegree'), lat: g('GpsLatitude') ?? g('GPSLatitude'), lon: g('GpsLongitude') ?? g('GPSLongitude') ?? g('GpsLongtitude') };
  Object.keys(o).forEach((k) => o[k] === undefined || Number.isNaN(o[k]) ? delete o[k] : 0);
  return o;
}

export function parseExif(b) {
  const le = b[0] === 0x49, dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const u16 = (o) => dv.getUint16(o, le), u32 = (o) => dv.getUint32(o, le);
  const rat = (o) => { const d = u32(o + 4); return d ? u32(o) / d : 0; };
  const ifd = (o) => { const n = u16(o), e = {}; for (let i = 0; i < n; i++) { const q = o + 2 + i * 12; e[u16(q)] = { type: u16(q + 2), count: u32(q + 4), off: q + 8 }; } return e; };
  const val = (en) => { if (!en) return undefined; const size = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8 }[en.type] * en.count; const o = size > 4 ? u32(en.off) : en.off;
    if (en.type === 5) return Array.from({ length: en.count }, (_, i) => rat(o + i * 8)); if (en.type === 3) return u16(o); if (en.type === 4) return u32(o); if (en.type === 2) return String.fromCharCode(...b.subarray(o, o + en.count - 1)); return b[o]; };
  const out = {};
  try {
    const i0 = ifd(u32(4));
    if (i0[0x8769]) { const ex = ifd(val(i0[0x8769])); const f35 = val(ex[0xa405]); if (f35) out.f35 = f35; const f = val(ex[0x920a]); if (f) out.focal = f[0]; }
    if (i0[0x8825]) {
      const gp = ifd(val(i0[0x8825])), dms = (a) => a && a[0] + a[1] / 60 + a[2] / 3600;
      const lat = dms(val(gp[2])), lon = dms(val(gp[4]));
      if (lat) out.lat = val(gp[1]) === 'S' ? -lat : lat;
      if (lon) out.lon = val(gp[3]) === 'W' ? -lon : lon;
      const alt = val(gp[6]); if (alt) out.gpsAlt = alt[0];
    }
  } catch {}
  return out;
}

/** Campo de visión horizontal a partir de la focal equivalente 35 mm (definida por la diagonal 43,27 mm). */
export function hfovFrom35(f35, w, h) { const diag = 2 * Math.atan(43.27 / (2 * f35)); const k = w / Math.hypot(w, h); return 2 * Math.atan(Math.tan(diag / 2) * k) * 180 / Math.PI; }

/**
 * Proyección de un píxel de una foto nadiral al terreno (terreno plano):
 * ancho en el suelo W = 2·h·tan(HFOV/2); GSD = W / ancho en píxeles.
 * Con rumbo θ (grados desde el norte, horario): E = r·cosθ + u·sinθ ; N = −r·sinθ + u·cosθ,
 * donde r = desplazamiento a la derecha y u = hacia arriba de la imagen, en metros.
 */
export function pixelToGround(meta, w, h, px, py) {
  const gsd = 2 * meta.alt * Math.tan(meta.hfov / 2 * Math.PI / 180) / w;
  const r = (px - w / 2) * gsd, u = (h / 2 - py) * gsd, t = (meta.yaw || 0) * Math.PI / 180;
  const E = r * Math.cos(t) + u * Math.sin(t), N = -r * Math.sin(t) + u * Math.cos(t);
  return { lat: meta.lat + N / 110574, lon: meta.lon + E / (111320 * Math.cos(meta.lat * Math.PI / 180)), gsd };
}
