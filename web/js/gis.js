// Exportación SIG: GeoJSON, KML, Shapefile (ESRI, WGS84) y ZIP. Importación de KML/GeoJSON para lotes.

// ---------- ZIP (sin compresión) ----------
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const enc = new TextEncoder();
export function zip(files) {
  const parts = [], central = []; let off = 0;
  for (const [name, data] of files) {
    const nb = enc.encode(name), d = typeof data === 'string' ? enc.encode(data) : new Uint8Array(data), c = crc32(d);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint32(14, c, true); h.setUint32(18, d.length, true); h.setUint32(22, d.length, true); h.setUint16(26, nb.length, true);
    parts.push(new Uint8Array(h.buffer), nb, d);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint32(16, c, true); ch.setUint32(20, d.length, true); ch.setUint32(24, d.length, true); ch.setUint16(28, nb.length, true); ch.setUint32(42, off, true);
    central.push(new Uint8Array(ch.buffer), nb);
    off += 30 + nb.length + d.length;
  }
  const csize = central.reduce((a, b) => a + b.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, csize, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...central, new Uint8Array(e.buffer)], { type: 'application/zip' });
}

// ---------- GeoJSON / KML ----------
export function geojson(features) { return JSON.stringify({ type: 'FeatureCollection', features }, null, 1); }
export const ptFeature = (lat, lon, props) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: props });
export const polyFeature = (pts, props) => { const r = pts.map((p) => [p.lon, p.lat]); r.push(r[0]); return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [r] }, properties: props }; };

const x = (s) => String(s ?? '').replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
export function kml(name, points = [], polys = [], lines = []) {
  const desc = (p) => Object.entries(p).map(([k, v]) => `<Data name="${x(k)}"><value>${x(v)}</value></Data>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${x(name)}</name>
<Style id="lote"><LineStyle><color>ff00ffff</color><width>2</width></LineStyle><PolyStyle><color>4000ff00</color></PolyStyle></Style>
${polys.map((p) => `<Placemark><name>${x(p.name)}</name><styleUrl>#lote</styleUrl><ExtendedData>${desc(p.props || {})}</ExtendedData><Polygon><outerBoundaryIs><LinearRing><coordinates>${[...p.pts, p.pts[0]].map((q) => `${q.lon},${q.lat},0`).join(' ')}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>`).join('\n')}
${lines.map((l) => `<Placemark><name>${x(l.name)}</name><LineString><coordinates>${l.pts.map((q) => `${q.lon},${q.lat},0`).join(' ')}</coordinates></LineString></Placemark>`).join('\n')}
${points.map((p) => `<Placemark><name>${x(p.name)}</name><ExtendedData>${desc(p.props || {})}</ExtendedData><Point><coordinates>${p.lon},${p.lat},0</coordinates></Point></Placemark>`).join('\n')}
</Document></kml>`;
}

/** Lee polígonos de un KML o GeoJSON → [{name, pts:[{lat,lon}]}] */
export function readPolygons(text) {
  const out = [];
  const t = text.trim();
  if (t.startsWith('{')) {
    const g = JSON.parse(t);
    const feats = g.type === 'FeatureCollection' ? g.features : g.type === 'Feature' ? [g] : [{ geometry: g, properties: {} }];
    for (const f of feats) {
      const geo = f.geometry; if (!geo) continue;
      const rings = geo.type === 'Polygon' ? [geo.coordinates[0]] : geo.type === 'MultiPolygon' ? geo.coordinates.map((p) => p[0]) : [];
      rings.forEach((r) => out.push({ name: f.properties?.name || f.properties?.nombre || 'Lote', pts: r.slice(0, -1).map(([lon, lat]) => ({ lat, lon })) }));
    }
  } else {
    const doc = new DOMParser().parseFromString(t, 'application/xml');
    [...doc.getElementsByTagName('Placemark')].forEach((pm) => {
      const name = pm.getElementsByTagName('name')[0]?.textContent || 'Lote';
      [...pm.getElementsByTagName('Polygon')].forEach((pg) => {
        const c = pg.getElementsByTagName('coordinates')[0]?.textContent.trim().split(/\s+/).map((s) => s.split(',').map(Number)) || [];
        const pts = c.filter((p) => p.length >= 2).map(([lon, lat]) => ({ lat, lon }));
        if (pts.length > 3 && pts[0].lat === pts.at(-1).lat && pts[0].lon === pts.at(-1).lon) pts.pop();
        if (pts.length >= 3) out.push({ name, pts });
      });
    });
  }
  return out;
}

// ---------- Shapefile ----------
const PRJ = 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';

function dbf(fields, rows) {
  // fields: [{name, type:'C'|'N', len, dec}]
  const recLen = 1 + fields.reduce((a, f) => a + f.len, 0), hdrLen = 32 + 32 * fields.length + 1;
  const buf = new Uint8Array(hdrLen + recLen * rows.length + 1), dv = new DataView(buf.buffer), d = new Date();
  buf[0] = 0x03; buf[1] = d.getFullYear() - 1900; buf[2] = d.getMonth() + 1; buf[3] = d.getDate();
  dv.setUint32(4, rows.length, true); dv.setUint16(8, hdrLen, true); dv.setUint16(10, recLen, true);
  fields.forEach((f, i) => {
    const o = 32 + i * 32; buf.set(enc.encode(f.name.slice(0, 10)), o); buf[o + 11] = f.type.charCodeAt(0); buf[o + 16] = f.len; buf[o + 17] = f.dec || 0;
  });
  buf[hdrLen - 1] = 0x0d;
  rows.forEach((r, ri) => {
    let o = hdrLen + ri * recLen; buf[o++] = 0x20;
    fields.forEach((f) => {
      let s; const v = r[f.name];
      if (f.type === 'N') { s = Number.isFinite(+v) ? (+v).toFixed(f.dec || 0) : ''; s = s.slice(0, f.len).padStart(f.len, ' '); buf.set(enc.encode(s), o); }
      else { let b = enc.encode(String(v ?? '')); if (b.length > f.len) b = b.slice(0, f.len); buf.fill(0x20, o, o + f.len); buf.set(b, o); }
      o += f.len;
    });
  });
  buf[buf.length - 1] = 0x1a;
  return buf;
}

function shpHeader(dv, type, lenWords, box) {
  dv.setInt32(0, 9994, false); dv.setInt32(24, lenWords, false); dv.setInt32(28, 1000, true); dv.setInt32(32, type, true);
  dv.setFloat64(36, box[0], true); dv.setFloat64(44, box[1], true); dv.setFloat64(52, box[2], true); dv.setFloat64(60, box[3], true);
}
const bbox = (xy) => xy.length ? [Math.min(...xy.map((p) => p[0])), Math.min(...xy.map((p) => p[1])), Math.max(...xy.map((p) => p[0])), Math.max(...xy.map((p) => p[1]))] : [0, 0, 0, 0];

/** Puntos → archivos .shp .shx .dbf .prj .cpg */
export function shpPoints(base, items, fields) {
  const n = items.length, shp = new DataView(new ArrayBuffer(100 + n * 28)), shx = new DataView(new ArrayBuffer(100 + n * 8));
  const box = bbox(items.map((i) => [i.lon, i.lat]));
  shpHeader(shp, 1, (100 + n * 28) / 2, box); shpHeader(shx, 1, (100 + n * 8) / 2, box);
  items.forEach((it, i) => {
    const o = 100 + i * 28;
    shp.setInt32(o, i + 1, false); shp.setInt32(o + 4, 10, false); shp.setInt32(o + 8, 1, true); shp.setFloat64(o + 12, it.lon, true); shp.setFloat64(o + 20, it.lat, true);
    shx.setInt32(100 + i * 8, o / 2, false); shx.setInt32(104 + i * 8, 10, false);
  });
  return [[base + '.shp', new Uint8Array(shp.buffer)], [base + '.shx', new Uint8Array(shx.buffer)], [base + '.dbf', dbf(fields, items.map((i) => i.props))], [base + '.prj', PRJ], [base + '.cpg', 'UTF-8']];
}

/** Polígonos (un anillo exterior, sentido horario) → .shp .shx .dbf .prj .cpg */
export function shpPolygons(base, items, fields) {
  const rings = items.map((it) => {
    let r = it.pts.map((p) => [p.lon, p.lat]);
    let a = 0; for (let i = 0; i < r.length; i++) { const [x1, y1] = r[i], [x2, y2] = r[(i + 1) % r.length]; a += x1 * y2 - x2 * y1; }
    if (a > 0) r = r.reverse(); // horario
    r.push(r[0]); return r;
  });
  const sizes = rings.map((r) => 44 + 4 + 16 * r.length);
  const total = 100 + sizes.reduce((a, s) => a + 8 + s, 0);
  const shp = new DataView(new ArrayBuffer(total)), shx = new DataView(new ArrayBuffer(100 + 8 * items.length));
  const box = bbox(rings.flat());
  shpHeader(shp, 5, total / 2, box); shpHeader(shx, 5, (100 + 8 * items.length) / 2, box);
  let o = 100;
  rings.forEach((r, i) => {
    const b = bbox(r);
    shx.setInt32(100 + i * 8, o / 2, false); shx.setInt32(104 + i * 8, sizes[i] / 2, false);
    shp.setInt32(o, i + 1, false); shp.setInt32(o + 4, sizes[i] / 2, false);
    let p = o + 8; shp.setInt32(p, 5, true); p += 4;
    b.forEach((v) => { shp.setFloat64(p, v, true); p += 8; });
    shp.setInt32(p, 1, true); shp.setInt32(p + 4, r.length, true); shp.setInt32(p + 8, 0, true); p += 12;
    r.forEach(([lx, ly]) => { shp.setFloat64(p, lx, true); shp.setFloat64(p + 8, ly, true); p += 16; });
    o += 8 + sizes[i];
  });
  return [[base + '.shp', new Uint8Array(shp.buffer)], [base + '.shx', new Uint8Array(shx.buffer)], [base + '.dbf', dbf(fields, items.map((i) => i.props))], [base + '.prj', PRJ], [base + '.cpg', 'UTF-8']];
}
