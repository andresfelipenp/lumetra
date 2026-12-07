// Importación y exportación de capas vectoriales: GeoJSON, KML/KMZ, Shapefile (ZIP o archivos sueltos), CSV, GPX y GeoPackage.
// Todo se guarda internamente en GeoJSON con coordenadas WGS84 [lon, lat]; la reproyección se hace al importar/exportar.

import { parseWKT, prjWKT, transformGeom, guessCRS, CRS } from './proj.js';
import { zip } from '../gis.js';

const te = new TextEncoder();

// ---------- ZIP (lectura, con Deflate nativo del navegador) ----------
export async function unzip(buf) {
  const u8 = new Uint8Array(buf), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('ZIP dañado');
  const n = dv.getUint16(eocd + 10, true); let p = dv.getUint32(eocd + 16, true); const out = {};
  for (let i = 0; i < n; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
    const flags = dv.getUint16(p + 8, true), name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nl));
    const ds = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true), data = u8.subarray(ds, ds + csize);
    if (!name.endsWith('/')) {
      if (method === 0) out[name] = data.slice();
      else if (method === 8) { const s = new DecompressionStream('deflate-raw'), w = s.writable.getWriter(); w.write(data); w.close(); out[name] = new Uint8Array(await new Response(s.readable).arrayBuffer()); }
    }
    p += 46 + nl + el + cl;
  }
  return out;
}

// ---------- utilidades ----------
export const FC = (features = []) => ({ type: 'FeatureCollection', features });
/** Campos (nombre y tipo) a partir de las propiedades. */
export function inferFields(features) {
  const f = new Map();
  for (const ft of features) for (const [k, v] of Object.entries(ft.properties || {})) {
    if (v === null || v === undefined || v === '') { if (!f.has(k)) f.set(k, null); continue; }
    const t = typeof v === 'number' ? (Number.isInteger(v) ? 'int' : 'real') : typeof v === 'boolean' ? 'bool' : 'text';
    const cur = f.get(k);
    f.set(k, !cur ? t : cur === t ? cur : cur === 'int' && t === 'real' || cur === 'real' && t === 'int' ? 'real' : 'text');
  }
  return [...f].map(([name, type]) => ({ name, type: type || 'text' }));
}
const geomKind = (g) => (!g ? null : /Point/.test(g.type) ? 'point' : /LineString/.test(g.type) ? 'line' : /Polygon/.test(g.type) ? 'polygon' : 'mixed');
export function layerGeomType(features) {
  const s = new Set(features.map((f) => geomKind(f.geometry)).filter(Boolean));
  return s.size === 1 ? [...s][0] : s.size ? 'mixed' : 'none';
}
const reproj = (features, from) => (from && from !== 4326 && from !== 4686 ? features.map((f) => ({ ...f, geometry: transformGeom(f.geometry, from, 4326) })) : features);
const num = (s) => { if (s === null || s === undefined) return NaN; const t = String(s).trim(); if (!t) return NaN; return +t.replace(/\s/g, '').replace(/,(?=\d{1,}$)/, '.'); };

// ---------- GeoJSON ----------
export function readGeoJSON(text) {
  const g = typeof text === 'string' ? JSON.parse(text) : text;
  const feats = g.type === 'FeatureCollection' ? g.features : g.type === 'Feature' ? [g] : [{ type: 'Feature', geometry: g, properties: {} }];
  const name = g.crs?.properties?.name || '';
  const m = name.match(/EPSG:{1,2}(\d+)/i); const crs = m ? +m[1] : null;
  const fs = feats.filter((f) => f && f.geometry).map((f) => ({ type: 'Feature', geometry: f.geometry, properties: { ...(f.properties || {}) } }));
  return { features: reproj(fs, crs && CRS[crs] ? crs : null), crs: crs || 4326 };
}
export const writeGeoJSON = (features, crs = 4326) => JSON.stringify(crs === 4326 ? FC(features) : { type: 'FeatureCollection', crs: { type: 'name', properties: { name: `urn:ogc:def:crs:EPSG::${crs}` } }, features: features.map((f) => ({ ...f, geometry: transformGeom(f.geometry, 4326, crs) })) });

// ---------- KML / KMZ ----------
export function readKML(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  const tag = (el, n) => [...el.getElementsByTagNameNS('*', n)];
  const coords = (el) => (el?.textContent || '').trim().split(/\s+/).filter(Boolean).map((s) => s.split(',').map(Number)).filter((c) => c.length >= 2 && c.every(Number.isFinite)).map((c) => (c.length > 2 && c[2] !== 0 ? [c[0], c[1], c[2]] : [c[0], c[1]]));
  const ring = (el) => { const c = coords(tag(el, 'coordinates')[0]); if (c.length && (c[0][0] !== c.at(-1)[0] || c[0][1] !== c.at(-1)[1])) c.push(c[0]); return c; };
  const geoms = (pm) => {
    const out = [];
    tag(pm, 'Point').forEach((e) => { const c = coords(tag(e, 'coordinates')[0])[0]; if (c) out.push({ type: 'Point', coordinates: c }); });
    tag(pm, 'LineString').forEach((e) => { const c = coords(tag(e, 'coordinates')[0]); if (c.length >= 2) out.push({ type: 'LineString', coordinates: c }); });
    tag(pm, 'Polygon').forEach((e) => {
      const outer = tag(e, 'outerBoundaryIs')[0], rings = [ring(outer || e)];
      tag(e, 'innerBoundaryIs').forEach((ib) => rings.push(ring(ib)));
      if (rings[0].length >= 4) out.push({ type: 'Polygon', coordinates: rings.filter((r) => r.length >= 4) });
    });
    tag(pm, 'Track').forEach((e) => { const c = tag(e, 'coord').map((x) => x.textContent.trim().split(/\s+/).map(Number)); if (c.length >= 2) out.push({ type: 'LineString', coordinates: c }); });
    return out;
  };
  const features = [];
  tag(doc, 'Placemark').forEach((pm) => {
    const props = {}, nm = [...pm.children].find((c) => c.localName === 'name'), ds = [...pm.children].find((c) => c.localName === 'description');
    if (nm) props.nombre = nm.textContent.trim();
    if (ds && ds.textContent.trim() && !/<table|<html/i.test(ds.textContent)) props.descripcion = ds.textContent.trim().slice(0, 500);
    tag(pm, 'Data').forEach((d) => { const v = tag(d, 'value')[0]?.textContent ?? ''; props[d.getAttribute('name')] = Number.isFinite(num(v)) && /^-?[\d.,]+$/.test(v.trim()) ? num(v) : v; });
    tag(pm, 'SimpleData').forEach((d) => { const v = d.textContent; props[d.getAttribute('name')] = Number.isFinite(num(v)) && /^-?[\d.,]+$/.test(v.trim()) ? num(v) : v; });
    const g = geoms(pm);
    if (g.length === 1) features.push({ type: 'Feature', geometry: g[0], properties: props });
    else if (g.length > 1) {
      const k = new Set(g.map((x) => x.type));
      if (k.size === 1 && k.has('Polygon')) features.push({ type: 'Feature', geometry: { type: 'MultiPolygon', coordinates: g.map((x) => x.coordinates) }, properties: props });
      else if (k.size === 1 && k.has('LineString')) features.push({ type: 'Feature', geometry: { type: 'MultiLineString', coordinates: g.map((x) => x.coordinates) }, properties: props });
      else if (k.size === 1 && k.has('Point')) features.push({ type: 'Feature', geometry: { type: 'MultiPoint', coordinates: g.map((x) => x.coordinates) }, properties: props });
      else g.forEach((x) => features.push({ type: 'Feature', geometry: x, properties: { ...props } }));
    }
  });
  return { features, crs: 4326 };
}
const xe = (s) => String(s ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
const kc = (cs) => cs.map((c) => `${c[0]},${c[1]},${c[2] || 0}`).join(' ');
function kmlGeom(g) {
  switch (g.type) {
    case 'Point': return `<Point><coordinates>${kc([g.coordinates])}</coordinates></Point>`;
    case 'LineString': return `<LineString><tessellate>1</tessellate><coordinates>${kc(g.coordinates)}</coordinates></LineString>`;
    case 'Polygon': return `<Polygon><outerBoundaryIs><LinearRing><coordinates>${kc(g.coordinates[0])}</coordinates></LinearRing></outerBoundaryIs>${g.coordinates.slice(1).map((r) => `<innerBoundaryIs><LinearRing><coordinates>${kc(r)}</coordinates></LinearRing></innerBoundaryIs>`).join('')}</Polygon>`;
    case 'MultiPoint': return `<MultiGeometry>${g.coordinates.map((c) => kmlGeom({ type: 'Point', coordinates: c })).join('')}</MultiGeometry>`;
    case 'MultiLineString': return `<MultiGeometry>${g.coordinates.map((c) => kmlGeom({ type: 'LineString', coordinates: c })).join('')}</MultiGeometry>`;
    case 'MultiPolygon': return `<MultiGeometry>${g.coordinates.map((c) => kmlGeom({ type: 'Polygon', coordinates: c })).join('')}</MultiGeometry>`;
    case 'GeometryCollection': return `<MultiGeometry>${g.geometries.map(kmlGeom).join('')}</MultiGeometry>`;
    default: return '';
  }
}
const kmlColor = (hex, a = 1) => { const h = (hex || '#ffcc00').replace('#', ''); return Math.round(a * 255).toString(16).padStart(2, '0') + h.slice(4, 6) + h.slice(2, 4) + h.slice(0, 2); };
/** colorOf(feature) → '#rrggbb' para respetar la simbología; labelField para el nombre. */
export function writeKML(name, features, { colorOf = () => '#ffcc00', labelField, opacity = 0.35 } = {}) {
  const styles = new Map();
  const sid = (c) => { if (!styles.has(c)) styles.set(c, 's' + styles.size); return styles.get(c); };
  const pms = features.map((f, i) => {
    const c = colorOf(f), p = f.properties || {}, nm = labelField ? p[labelField] : p.nombre ?? p.name ?? `${i + 1}`;
    return `<Placemark><name>${xe(nm)}</name><styleUrl>#${sid(c)}</styleUrl><ExtendedData>${Object.entries(p).map(([k, v]) => `<Data name="${xe(k)}"><value>${xe(v)}</value></Data>`).join('')}</ExtendedData>${kmlGeom(f.geometry)}</Placemark>`;
  }).join('\n');
  const st = [...styles].map(([c, id]) => `<Style id="${id}"><IconStyle><color>${kmlColor(c)}</color></IconStyle><LineStyle><color>${kmlColor(c)}</color><width>2</width></LineStyle><PolyStyle><color>${kmlColor(c, opacity)}</color></PolyStyle></Style>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${xe(name)}</name>${st}\n${pms}\n</Document></kml>`;
}
export const writeKMZ = (name, features, opts) => zip([['doc.kml', writeKML(name, features, opts)]]);

// ---------- GPX ----------
export function readGPX(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml'), features = [];
  const pt = (e) => { const c = [+e.getAttribute('lon'), +e.getAttribute('lat')]; const z = e.getElementsByTagName('ele')[0]; if (z) c.push(+z.textContent); return c; };
  [...doc.getElementsByTagName('wpt')].forEach((w) => features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: pt(w) }, properties: { nombre: w.getElementsByTagName('name')[0]?.textContent || '', fecha: w.getElementsByTagName('time')[0]?.textContent || '' } }));
  [...doc.getElementsByTagName('trk')].forEach((t) => { const segs = [...t.getElementsByTagName('trkseg')].map((s) => [...s.getElementsByTagName('trkpt')].map(pt)).filter((s) => s.length > 1); if (segs.length) features.push({ type: 'Feature', geometry: segs.length === 1 ? { type: 'LineString', coordinates: segs[0] } : { type: 'MultiLineString', coordinates: segs }, properties: { nombre: t.getElementsByTagName('name')[0]?.textContent || 'Track' } }); });
  [...doc.getElementsByTagName('rte')].forEach((r) => { const c = [...r.getElementsByTagName('rtept')].map(pt); if (c.length > 1) features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: c }, properties: { nombre: r.getElementsByTagName('name')[0]?.textContent || 'Ruta' } }); });
  return { features, crs: 4326 };
}

// ---------- CSV ----------
export function sniffCSV(text) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  const first = lines[0] || '';
  const delim = [';', '\t', ',', '|'].map((d) => [d, first.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const split = (l) => { const out = []; let cur = '', q = false; for (let i = 0; i < l.length; i++) { const c = l[i]; if (q) { if (c === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; } else if (c === '"') q = true; else if (c === delim) { out.push(cur); cur = ''; } else cur += c; } out.push(cur); return out.map((s) => s.trim()); };
  const header = split(first), rows = lines.slice(1).map(split);
  const low = header.map((h) => h.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''));
  const find = (re) => low.findIndex((h) => re.test(h));
  const wkt = find(/^(wkt|geom|geometry|geometria|the_geom)$/);
  let xi = find(/^(lon|long|lng|longitud|longitude|x|este|east|easting|e|coord_x|x_9377|x_magna)$/), yi = find(/^(lat|latitud|latitude|y|norte|north|northing|n|coord_y|y_9377|y_magna)$/);
  if (xi < 0) xi = find(/lon|este|^x/); if (yi < 0) yi = find(/lat|norte|^y/);
  const zi = find(/^(z|alt|altura|altitud|elev|elevacion|cota|h)$/);
  let crs = 4326;
  const r0 = rows.find((r) => Number.isFinite(num(r[xi])) && Number.isFinite(num(r[yi])));
  if (r0) crs = guessCRS(num(r0[xi]), num(r0[yi]));
  return { header, rows, delim, xi, yi, zi, wkt, crs };
}
export function parseWKTGeom(s) {
  const t = String(s).trim().toUpperCase().replace(/\s+Z\b|\s+M\b|\s+ZM\b/, '');
  const m = t.match(/^(\w+)\s*\((.*)\)$/s); if (!m) return null;
  const nums = (q) => q.trim().split(/\s*,\s*/).map((p) => p.trim().split(/\s+/).map(Number));
  const groups = (q) => { const out = []; let d = 0, st = 0; for (let i = 0; i < q.length; i++) { if (q[i] === '(') { if (!d++) st = i + 1; } else if (q[i] === ')') { if (!--d) out.push(q.slice(st, i)); } } return out; };
  const body = m[2];
  switch (m[1]) {
    case 'POINT': return { type: 'Point', coordinates: nums(body)[0] };
    case 'LINESTRING': return { type: 'LineString', coordinates: nums(body) };
    case 'POLYGON': return { type: 'Polygon', coordinates: groups(body).map(nums) };
    case 'MULTIPOINT': return { type: 'MultiPoint', coordinates: body.includes('(') ? groups(body).map((g) => nums(g)[0]) : nums(body) };
    case 'MULTILINESTRING': return { type: 'MultiLineString', coordinates: groups(body).map(nums) };
    case 'MULTIPOLYGON': return { type: 'MultiPolygon', coordinates: groups(body).map((p) => groups(p).map(nums)) };
    default: return null;
  }
}
/** CSV → capa. opts: {xi, yi, zi, wkt, crs} (de sniffCSV, el usuario puede corregir). */
export function readCSV(text, opts) {
  const s = { ...sniffCSV(text), ...(opts || {}) }, features = [];
  for (const r of s.rows) {
    let g = null;
    if (s.wkt >= 0 && r[s.wkt]) g = parseWKTGeom(r[s.wkt]);
    else { const x = num(r[s.xi]), y = num(r[s.yi]); if (Number.isFinite(x) && Number.isFinite(y)) { g = { type: 'Point', coordinates: [x, y] }; const z = num(r[s.zi]); if (s.zi >= 0 && Number.isFinite(z)) g.coordinates.push(z); } }
    if (!g) continue;
    const props = {};
    s.header.forEach((h, i) => { if (i === s.wkt) return; const v = r[i] ?? ''; const n = num(v); props[h || `campo${i + 1}`] = v !== '' && Number.isFinite(n) && /^[-+]?[\d\s.,]+([eE][-+]?\d+)?$/.test(v) ? n : v; });
    features.push({ type: 'Feature', geometry: g, properties: props });
  }
  return { features: reproj(features, s.crs), crs: s.crs };
}
const csvq = (v) => { const s = String(v ?? ''); return /[",;\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
function wktOf(g) {
  const c = (p) => p.slice(0, 2).map((v) => +v.toFixed(8)).join(' '), cs = (a) => a.map(c).join(', '), rs = (a) => a.map((r) => `(${cs(r)})`).join(', ');
  switch (g.type) {
    case 'Point': return `POINT (${c(g.coordinates)})`;
    case 'LineString': return `LINESTRING (${cs(g.coordinates)})`;
    case 'Polygon': return `POLYGON (${rs(g.coordinates)})`;
    case 'MultiPoint': return `MULTIPOINT (${g.coordinates.map((p) => `(${c(p)})`).join(', ')})`;
    case 'MultiLineString': return `MULTILINESTRING (${rs(g.coordinates)})`;
    case 'MultiPolygon': return `MULTIPOLYGON (${g.coordinates.map((p) => `(${rs(p)})`).join(', ')})`;
    default: return '';
  }
}
/** CSV con X/Y (puntos) o WKT (líneas y polígonos) en el CRS pedido. */
export function writeCSV(features, fields, crs = 4326) {
  const pts = features.every((f) => f.geometry?.type === 'Point');
  const head = [...fields.map((f) => f.name), ...(pts ? (crs === 4326 ? ['lon', 'lat'] : ['x', 'y']) : ['wkt'])];
  const rows = features.map((f) => {
    const g = transformGeom(f.geometry, 4326, crs);
    const tail = pts ? g.coordinates.slice(0, 2).map((v) => v.toFixed(crs === 4326 || CRS[crs]?.geographic ? 8 : 3)) : [wktOf(g)];
    return [...fields.map((fl) => f.properties?.[fl.name]), ...tail].map(csvq).join(',');
  });
  return '﻿' + [head.map(csvq).join(','), ...rows].join('\n') + '\n';
}

// ---------- Shapefile ----------
const ringArea = (r) => { let a = 0; for (let i = 0, n = r.length - 1; i < n; i++) a += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]; return a / 2; };
const inRing = (p, r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) c = !c; } return c; };
function readDBF(u8, cpg) {
  if (!u8) return [];
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), n = dv.getUint32(4, true), hl = dv.getUint16(8, true), rl = dv.getUint16(10, true);
  const enc = /utf-?8/i.test(cpg || '') ? 'utf-8' : u8[29] === 0x57 || u8[29] === 0x03 || u8[29] === 0 ? (cpg ? 'windows-1252' : 'utf-8') : 'windows-1252';
  let dec; try { dec = new TextDecoder(enc, { fatal: enc === 'utf-8' }); } catch { dec = new TextDecoder('windows-1252'); }
  const fb = new TextDecoder('windows-1252');
  const s = (a) => { try { return dec.decode(a); } catch { return fb.decode(a); } };
  const fields = [];
  for (let o = 32; o < hl - 1 && u8[o] !== 0x0d; o += 32) fields.push({ name: s(u8.subarray(o, o + 11)).replace(/\0.*$/s, '').trim(), type: String.fromCharCode(u8[o + 11]), len: u8[o + 16], dec: u8[o + 17] });
  const rows = [];
  for (let i = 0; i < n; i++) {
    let o = hl + i * rl; if (u8[o] === 0x2a) { rows.push(null); continue; } o++;
    const r = {};
    for (const f of fields) {
      const raw = s(u8.subarray(o, o + f.len)).trim(); o += f.len;
      r[f.name] = f.type === 'N' || f.type === 'F' ? (raw === '' || /^\*+$/.test(raw) ? null : +raw) : f.type === 'L' ? /^[YyTt]/.test(raw) : f.type === 'D' && raw.length === 8 ? `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}` : raw;
    }
    rows.push(r);
  }
  return rows;
}
function readSHPGeoms(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), len = dv.getInt32(24) * 2, out = [];
  let o = 100;
  while (o + 8 <= len && o + 8 <= u8.length) {
    const cl = dv.getInt32(o + 4) * 2, s = o + 8, t = dv.getInt32(s, true);
    const base = t % 10, hasZ = t >= 11 && t <= 18;
    let g = null;
    if (base === 1) { const c = [dv.getFloat64(s + 4, true), dv.getFloat64(s + 12, true)]; if (hasZ) c.push(dv.getFloat64(s + 20, true)); g = { type: 'Point', coordinates: c }; }
    else if (base === 8) { const np = dv.getInt32(s + 36, true), pts = []; for (let i = 0; i < np; i++) pts.push([dv.getFloat64(s + 40 + i * 16, true), dv.getFloat64(s + 48 + i * 16, true)]); if (hasZ) { const zo = s + 40 + np * 16 + 16; pts.forEach((p, i) => p.push(dv.getFloat64(zo + i * 8, true))); } g = { type: 'MultiPoint', coordinates: pts }; }
    else if (base === 3 || base === 5) {
      const np = dv.getInt32(s + 36, true), npt = dv.getInt32(s + 40, true), parts = [];
      for (let i = 0; i < np; i++) parts.push(dv.getInt32(s + 44 + i * 4, true));
      const po = s + 44 + np * 4, pts = [];
      for (let i = 0; i < npt; i++) pts.push([dv.getFloat64(po + i * 16, true), dv.getFloat64(po + 8 + i * 16, true)]);
      if (hasZ) { const zo = po + npt * 16 + 16; pts.forEach((p, i) => p.push(dv.getFloat64(zo + i * 8, true))); }
      const rings = parts.map((st, i) => pts.slice(st, i + 1 < np ? parts[i + 1] : npt));
      if (base === 3) g = rings.length === 1 ? { type: 'LineString', coordinates: rings[0] } : { type: 'MultiLineString', coordinates: rings };
      else {
        // anillo exterior horario (área negativa en sentido matemático); huecos antihorarios
        const polys = [], holes = [];
        rings.filter((r) => r.length >= 4).forEach((r) => (ringArea(r) <= 0 ? polys.push([r]) : holes.push(r)));
        if (!polys.length) holes.splice(0).forEach((h) => polys.push([h.slice().reverse()]));
        holes.forEach((h) => { const host = polys.find((p) => inRing(h[0], p[0])) || polys[0]; host.push(h); });
        polys.forEach((p) => { p[0] = ringArea(p[0]) < 0 ? p[0].slice().reverse() : p[0]; for (let i = 1; i < p.length; i++) if (ringArea(p[i]) > 0) p[i] = p[i].slice().reverse(); }); // GeoJSON: exterior antihorario
        g = polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys };
      }
    }
    out.push(g);
    o = s + cl;
  }
  return out;
}
/** files: { 'x.shp': Uint8Array, 'x.dbf': …, 'x.prj': … } → [{ name, features, crs }] (una capa por .shp). */
export function readShapefiles(files) {
  const layers = [];
  const dec = (u) => (u ? new TextDecoder().decode(u) : '');
  for (const k of Object.keys(files).filter((n) => /\.shp$/i.test(n) && !/__MACOSX/.test(n))) {
    const b = k.slice(0, -4), f = (ext) => files[Object.keys(files).find((n) => n.toLowerCase() === (b + ext).toLowerCase())];
    const geoms = readSHPGeoms(f('.shp')), rows = readDBF(f('.dbf'), dec(f('.cpg')));
    const prj = dec(f('.prj')); const crs = prj ? parseWKT(prj) : null;
    let features = geoms.map((g, i) => (g && rows[i] !== null ? { type: 'Feature', geometry: g, properties: rows[i] || {} } : null)).filter(Boolean);
    let c = crs;
    if (!c && features[0]) { const p = features[0].geometry.coordinates.flat(3); c = guessCRS(p[0], p[1]); }
    features = reproj(features, c);
    layers.push({ name: b.split('/').pop(), features, crs: c || 4326, prjMissing: !prj });
  }
  return layers;
}

function dbfWrite(fields, rows) {
  const recLen = 1 + fields.reduce((a, f) => a + f.len, 0), hdrLen = 32 + 32 * fields.length + 1;
  const buf = new Uint8Array(hdrLen + recLen * rows.length + 1), dv = new DataView(buf.buffer), d = new Date();
  buf[0] = 0x03; buf[1] = d.getFullYear() - 1900; buf[2] = d.getMonth() + 1; buf[3] = d.getDate();
  dv.setUint32(4, rows.length, true); dv.setUint16(8, hdrLen, true); dv.setUint16(10, recLen, true); buf[29] = 0x00;
  fields.forEach((f, i) => { const o = 32 + i * 32; buf.set(te.encode(f.dbf), o); buf[o + 11] = f.t.charCodeAt(0); buf[o + 16] = f.len; buf[o + 17] = f.dec || 0; });
  buf[hdrLen - 1] = 0x0d;
  rows.forEach((r, ri) => {
    let o = hdrLen + ri * recLen; buf[o++] = 0x20;
    fields.forEach((f) => {
      const v = r[f.name]; let s;
      buf.fill(0x20, o, o + f.len);
      if (f.t === 'N') { s = v === null || v === undefined || v === '' || !Number.isFinite(+v) ? '' : (+v).toFixed(f.dec); if (s.length > f.len) s = (+v).toExponential(Math.max(0, f.len - 7)); buf.set(te.encode(s.padStart(f.len, ' ')), o); }
      else if (f.t === 'L') buf[o] = v ? 0x54 : 0x46;
      else { let b = te.encode(String(v ?? '')); if (b.length > f.len) { b = b.slice(0, f.len); while (b.length && (b[b.length - 1] & 0xc0) === 0x80) b = b.slice(0, -1); if (b.length && b[b.length - 1] >= 0xc0) b = b.slice(0, -1); } buf.set(b, o); }
      o += f.len;
    });
  });
  buf[buf.length - 1] = 0x1a;
  return buf;
}
function dbfFields(features, fields) {
  const used = new Set();
  return fields.map((fl) => {
    let n = fl.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w]/g, '_').slice(0, 10) || 'campo';
    let k = 1; while (used.has(n.toUpperCase())) { const sfx = String(k++); n = n.slice(0, 10 - sfx.length) + sfx; } used.add(n.toUpperCase());
    const vals = features.map((f) => f.properties?.[fl.name]).filter((v) => v !== null && v !== undefined && v !== '');
    if (fl.type === 'bool') return { name: fl.name, dbf: n, t: 'L', len: 1 };
    if ((fl.type === 'int' || fl.type === 'real') && vals.every((v) => Number.isFinite(+v))) {
      const dec = fl.type === 'int' ? 0 : Math.min(8, Math.max(0, ...vals.map((v) => (String(+v).split('.')[1] || '').length)));
      const ip = Math.max(1, ...vals.map((v) => String(Math.trunc(Math.abs(+v))).length + (+v < 0 ? 1 : 0)));
      return { name: fl.name, dbf: n, t: 'N', len: Math.min(19, ip + (dec ? dec + 1 : 0)), dec };
    }
    return { name: fl.name, dbf: n, t: 'C', len: Math.min(254, Math.max(1, ...vals.map((v) => te.encode(String(v)).length))) };
  });
}
/** Escribe Shapefile(s): una capa por tipo de geometría (puntos, líneas, polígonos). Devuelve [[nombre, bytes]]. */
export function writeShapefile(base, features, fields, crs = 4326) {
  const groups = { point: [], line: [], polygon: [] };
  features.forEach((f) => { const k = geomKind(f.geometry); if (groups[k]) groups[k].push(f); });
  const nonEmpty = Object.entries(groups).filter(([, v]) => v.length), files = [];
  for (const [k, fs] of nonEmpty) {
    const name = nonEmpty.length > 1 ? `${base}_${{ point: 'puntos', line: 'lineas', polygon: 'poligonos' }[k]}` : base;
    const geoms = fs.map((f) => transformGeom(f.geometry, 4326, crs));
    const recs = geoms.map((g) => {
      if (k === 'point') {
        const pts = g.type === 'Point' ? [g.coordinates] : g.coordinates;
        if (pts.length === 1) { const b = new DataView(new ArrayBuffer(20)); b.setInt32(0, 1, true); b.setFloat64(4, pts[0][0], true); b.setFloat64(12, pts[0][1], true); return { t: 1, b, box: [pts[0][0], pts[0][1], pts[0][0], pts[0][1]] }; }
        const b = new DataView(new ArrayBuffer(40 + 16 * pts.length)), box = bboxOf(pts); b.setInt32(0, 8, true); box.forEach((v, i) => b.setFloat64(4 + i * 8, v, true)); b.setInt32(36, pts.length, true); pts.forEach((p, i) => { b.setFloat64(40 + i * 16, p[0], true); b.setFloat64(48 + i * 16, p[1], true); }); return { t: 8, b, box };
      }
      let parts;
      if (k === 'line') parts = g.type === 'LineString' ? [g.coordinates] : g.coordinates;
      else {
        const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
        parts = polys.flatMap((p) => p.map((r, i) => { const a = ringArea(r); return (i === 0 ? a > 0 : a < 0) ? r.slice().reverse() : r; })); // exterior horario, huecos antihorarios
      }
      const all = parts.flat(), np = parts.length, n = all.length, t = k === 'line' ? 3 : 5;
      const b = new DataView(new ArrayBuffer(44 + 4 * np + 16 * n)), box = bboxOf(all);
      b.setInt32(0, t, true); box.forEach((v, i) => b.setFloat64(4 + i * 8, v, true)); b.setInt32(36, np, true); b.setInt32(40, n, true);
      let st = 0; parts.forEach((p, i) => { b.setInt32(44 + i * 4, st, true); st += p.length; });
      all.forEach((p, i) => { b.setFloat64(44 + 4 * np + i * 16, p[0], true); b.setFloat64(52 + 4 * np + i * 16, p[1], true); });
      return { t, b, box };
    });
    const type = recs.some((r) => r.t === 8) ? 8 : recs[0].t;
    const total = 100 + recs.reduce((a, r) => a + 8 + r.b.byteLength, 0), shp = new DataView(new ArrayBuffer(total)), shx = new DataView(new ArrayBuffer(100 + 8 * recs.length));
    const box = recs.reduce((a, r) => [Math.min(a[0], r.box[0]), Math.min(a[1], r.box[1]), Math.max(a[2], r.box[2]), Math.max(a[3], r.box[3])], [Infinity, Infinity, -Infinity, -Infinity]);
    [shp, shx].forEach((dv, i) => { dv.setInt32(0, 9994); dv.setInt32(24, (i ? 100 + 8 * recs.length : total) / 2); dv.setInt32(28, 1000, true); dv.setInt32(32, type, true); box.forEach((v, j) => dv.setFloat64(36 + j * 8, v, true)); });
    let o = 100;
    recs.forEach((r, i) => {
      shx.setInt32(100 + i * 8, o / 2); shx.setInt32(104 + i * 8, r.b.byteLength / 2);
      shp.setInt32(o, i + 1); shp.setInt32(o + 4, r.b.byteLength / 2);
      new Uint8Array(shp.buffer).set(new Uint8Array(r.b.buffer), o + 8); o += 8 + r.b.byteLength;
    });
    const df = dbfFields(fs, fields.length ? fields : [{ name: 'id', type: 'int' }]);
    const rows = fs.map((f, i) => (fields.length ? f.properties || {} : { id: i + 1 }));
    files.push([name + '.shp', new Uint8Array(shp.buffer)], [name + '.shx', new Uint8Array(shx.buffer)], [name + '.dbf', dbfWrite(df, rows)], [name + '.prj', prjWKT(crs)], [name + '.cpg', 'UTF-8']);
  }
  return files;
}
const bboxOf = (pts) => pts.reduce((a, p) => [Math.min(a[0], p[0]), Math.min(a[1], p[1]), Math.max(a[2], p[0]), Math.max(a[3], p[1])], [Infinity, Infinity, -Infinity, -Infinity]);

// ---------- WKB (GeoPackage) ----------
function readWKB(dv, o) {
  const le = dv.getUint8(o) === 1; let t = dv.getUint32(o + 1, le); o += 5;
  let dim = 2;
  if (t & 0x80000000) { dim++; } if (t & 0x40000000) dim++; if (t & 0x20000000) { o += 4; }
  t &= 0x0fffffff;
  if (t > 3000) { dim = 4; t -= 3000; } else if (t > 2000) { dim = 3; t -= 2000; } else if (t > 1000) { dim = 3; t -= 1000; }
  const pt = () => { const c = []; for (let i = 0; i < dim; i++) c.push(dv.getFloat64(o + i * 8, le)); o += dim * 8; return c.slice(0, Math.min(dim, 3)); };
  const u32 = () => { const v = dv.getUint32(o, le); o += 4; return v; };
  const ring = () => { const n = u32(), r = []; for (let i = 0; i < n; i++) r.push(pt()); return r; };
  let g;
  if (t === 1) g = { type: 'Point', coordinates: pt() };
  else if (t === 2) g = { type: 'LineString', coordinates: ring() };
  else if (t === 3) { const n = u32(), rs = []; for (let i = 0; i < n; i++) rs.push(ring()); g = { type: 'Polygon', coordinates: rs }; }
  else if (t >= 4 && t <= 7) {
    const n = u32(), parts = [];
    for (let i = 0; i < n; i++) { const r = readWKB(dv, o); o = r.o; parts.push(r.g); }
    g = t === 7 ? { type: 'GeometryCollection', geometries: parts } : { type: ['MultiPoint', 'MultiLineString', 'MultiPolygon'][t - 4], coordinates: parts.map((p) => p.coordinates) };
  } else throw new Error('Tipo WKB no soportado: ' + t);
  return { g, o };
}
function writeWKB(g) {
  const parts = [];
  const w = (g2) => {
    const T = { Point: 1, LineString: 2, Polygon: 3, MultiPoint: 4, MultiLineString: 5, MultiPolygon: 6 }[g2.type];
    const h = new DataView(new ArrayBuffer(5)); h.setUint8(0, 1); h.setUint32(1, T, true); parts.push(h);
    const pt = (c) => { const d = new DataView(new ArrayBuffer(16)); d.setFloat64(0, c[0], true); d.setFloat64(8, c[1], true); parts.push(d); };
    const n = (k) => { const d = new DataView(new ArrayBuffer(4)); d.setUint32(0, k, true); parts.push(d); };
    const ring = (r) => { n(r.length); r.forEach(pt); };
    if (T === 1) pt(g2.coordinates);
    else if (T === 2) ring(g2.coordinates);
    else if (T === 3) { n(g2.coordinates.length); g2.coordinates.forEach(ring); }
    else { n(g2.coordinates.length); g2.coordinates.forEach((c) => w({ type: ['Point', 'LineString', 'Polygon'][T - 4], coordinates: c })); }
  };
  w(g);
  const len = parts.reduce((a, p) => a + p.byteLength, 0), out = new Uint8Array(len); let o = 0;
  parts.forEach((p) => { out.set(new Uint8Array(p.buffer), o); o += p.byteLength; });
  return out;
}

// ---------- GeoPackage (sql.js, cargado solo cuando se usa) ----------
let SQLp;
export function loadSQL() {
  if (SQLp) return SQLp;
  SQLp = new Promise((res, rej) => {
    const base = new URL('../../lib/sqljs/', import.meta.url).href;
    const go = () => window.initSqlJs({ locateFile: (f) => base + f }).then(res, rej);
    if (window.initSqlJs) return go();
    const s = document.createElement('script'); s.src = base + 'sql-wasm.js'; s.onload = go; s.onerror = () => { SQLp = null; rej(new Error('No se pudo cargar el lector de GeoPackage')); }; document.head.appendChild(s);
  });
  return SQLp;
}
export async function readGPKG(buf) {
  const SQL = await loadSQL(), db = new SQL.Database(new Uint8Array(buf)), layers = [];
  try {
    const q = (sql) => { const r = db.exec(sql)[0]; return r ? r.values.map((v) => Object.fromEntries(r.columns.map((c, i) => [c, v[i]]))) : []; };
    const srs = Object.fromEntries(q('SELECT srs_id, organization, organization_coordsys_id, definition FROM gpkg_spatial_ref_sys').map((r) => [r.srs_id, r]));
    const tiles = q("SELECT table_name FROM gpkg_contents WHERE data_type IN ('tiles','2d-gridded-coverage')");
    for (const gc of q("SELECT c.table_name, g.column_name, g.srs_id FROM gpkg_contents c JOIN gpkg_geometry_columns g ON g.table_name = c.table_name WHERE c.data_type = 'features'")) {
      const s = srs[gc.srs_id]; let crs = s && /EPSG/i.test(s.organization) ? +s.organization_coordsys_id : null;
      if (!crs || !CRS[crs]) crs = s?.definition ? parseWKT(s.definition) : crs;
      const res = db.exec(`SELECT * FROM "${gc.table_name.replace(/"/g, '""')}"`)[0]; const features = [];
      if (res) {
        const gi = res.columns.indexOf(gc.column_name);
        for (const row of res.values) {
          const b = row[gi]; if (!b || b.length < 8) continue;
          const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), flags = b[3], env = [0, 32, 48, 48, 64][(flags >> 1) & 7] || 0;
          if (flags & 0x10) continue; // geometría vacía
          let g; try { g = readWKB(dv, 8 + env).g; } catch { continue; }
          const props = {}; res.columns.forEach((c, i) => { if (i !== gi && c !== 'fid') props[c] = row[i] instanceof Uint8Array ? '' : row[i]; });
          features.push({ type: 'Feature', geometry: g, properties: props });
        }
      }
      layers.push({ name: gc.table_name, features: reproj(features, crs && CRS[crs] ? crs : null), crs: crs || 4326 });
    }
    if (!layers.length && tiles.length) throw new Error('Este GeoPackage solo trae teselas ráster: expórtalo como GeoTIFF');
  } finally { db.close(); }
  return layers;
}
/** Escribe un GeoPackage con una tabla por capa: layers = [{ name, features, fields }]. */
export async function writeGPKG(layers, crs = 4326) {
  const SQL = await loadSQL(), db = new SQL.Database();
  const c = CRS[crs], org = crs < 990000 ? 'EPSG' : 'NONE', wkt = prjWKT(crs);
  db.run('PRAGMA application_id = 1196444487; PRAGMA user_version = 10200;');
  db.run(`CREATE TABLE gpkg_spatial_ref_sys (srs_name TEXT NOT NULL, srs_id INTEGER PRIMARY KEY, organization TEXT NOT NULL, organization_coordsys_id INTEGER NOT NULL, definition TEXT NOT NULL, description TEXT);
CREATE TABLE gpkg_contents (table_name TEXT NOT NULL PRIMARY KEY, data_type TEXT NOT NULL, identifier TEXT UNIQUE, description TEXT DEFAULT '', last_change DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), min_x DOUBLE, min_y DOUBLE, max_x DOUBLE, max_y DOUBLE, srs_id INTEGER, CONSTRAINT fk_gc_r_srs_id FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys(srs_id));
CREATE TABLE gpkg_geometry_columns (table_name TEXT NOT NULL, column_name TEXT NOT NULL, geometry_type_name TEXT NOT NULL, srs_id INTEGER NOT NULL, z TINYINT NOT NULL, m TINYINT NOT NULL, CONSTRAINT pk_geom_cols PRIMARY KEY (table_name, column_name));`);
  const ins = db.prepare('INSERT INTO gpkg_spatial_ref_sys VALUES (?,?,?,?,?,?)');
  ins.run(['Undefined cartesian SRS', -1, 'NONE', -1, 'undefined', '']); ins.run(['Undefined geographic SRS', 0, 'NONE', 0, 'undefined', '']);
  ins.run(['WGS 84 geodetic', 4326, 'EPSG', 4326, prjWKT(4326), 'WGS84']);
  if (crs !== 4326) ins.run([c?.name || 'CRS', crs, org, crs, wkt, c?.name || '']);
  ins.free();
  const used = new Set();
  for (const L of layers) {
    let tn = (L.name || 'capa').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w]/g, '_').replace(/^(\d)/, '_$1').slice(0, 50) || 'capa';
    while (used.has(tn.toLowerCase())) tn += '_'; used.add(tn.toLowerCase());
    const kinds = new Set(L.features.map((f) => f.geometry?.type));
    const gtype = kinds.size === 1 ? [...kinds][0].toUpperCase() : 'GEOMETRY';
    const fl = L.fields.filter((f) => !/^(fid|geom)$/i.test(f.name));
    const typ = (t) => (t === 'int' ? 'INTEGER' : t === 'real' ? 'REAL' : t === 'bool' ? 'BOOLEAN' : 'TEXT');
    db.run(`CREATE TABLE "${tn}" (fid INTEGER PRIMARY KEY AUTOINCREMENT, geom ${gtype}${fl.map((f) => `, "${f.name.replace(/"/g, '')}" ${typ(f.type)}`).join('')})`);
    let box = [Infinity, Infinity, -Infinity, -Infinity];
    const st = db.prepare(`INSERT INTO "${tn}" (geom${fl.map((f) => `, "${f.name.replace(/"/g, '')}"`).join('')}) VALUES (?${fl.map(() => ',?').join('')})`);
    for (const f of L.features) {
      if (!f.geometry || f.geometry.type === 'GeometryCollection') continue;
      const g = transformGeom(f.geometry, 4326, crs), b = [Infinity, Infinity, -Infinity, -Infinity];
      flatPts(g).forEach(([x, y]) => { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); });
      box = [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])];
      const wkb = writeWKB(g), head = new Uint8Array(8 + 32), hv = new DataView(head.buffer);
      head[0] = 0x47; head[1] = 0x50; head[2] = 0; head[3] = 0b00000011; hv.setInt32(4, crs, true); b.forEach((v, i) => hv.setFloat64(8 + i * 8, v, true));
      const blob = new Uint8Array(head.length + wkb.length); blob.set(head); blob.set(wkb, head.length);
      st.run([blob, ...fl.map((x) => { const v = f.properties?.[x.name]; return v === undefined || v === '' && x.type !== 'text' ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v; })]);
    }
    st.free();
    db.run('INSERT INTO gpkg_contents (table_name, data_type, identifier, min_x, min_y, max_x, max_y, srs_id) VALUES (?,?,?,?,?,?,?,?)', [tn, 'features', L.name || tn, ...box.map((v) => (Number.isFinite(v) ? v : null)), crs]);
    db.run('INSERT INTO gpkg_geometry_columns VALUES (?,?,?,?,?,?)', [tn, 'geom', gtype, crs, 0, 0]);
  }
  const out = db.export(); db.close();
  return new Blob([out], { type: 'application/geopackage+sqlite3' });
}
export function flatPts(g) {
  if (!g) return [];
  if (g.type === 'Point') return [g.coordinates];
  if (g.type === 'GeometryCollection') return g.geometries.flatMap(flatPts);
  const out = []; const f = (c) => (typeof c[0] === 'number' ? out.push(c) : c.forEach(f)); f(g.coordinates); return out;
}

// ---------- detección por extensión ----------
/** Lista de File → [{ name, features, crs, kind:'vector' } | { name, buffer, kind:'raster' }] */
export async function readAny(files) {
  const out = [], loose = {};
  for (const f of files) {
    const n = f.name, ext = (n.match(/\.([^.]+)$/)?.[1] || '').toLowerCase(), base = n.replace(/\.[^.]+$/, '');
    if (['shp', 'dbf', 'shx', 'prj', 'cpg'].includes(ext)) { loose[n] = new Uint8Array(await f.arrayBuffer()); continue; }
    if (ext === 'zip') {
      const z = await unzip(await f.arrayBuffer());
      const shp = readShapefiles(z); shp.forEach((l) => out.push({ ...l, kind: 'vector' }));
      for (const [zn, data] of Object.entries(z)) {
        if (/\.(geojson|json)$/i.test(zn)) out.push({ name: zn.replace(/\.[^.]+$/, ''), ...readGeoJSON(new TextDecoder().decode(data)), kind: 'vector' });
        else if (/\.kml$/i.test(zn)) out.push({ name: zn.replace(/\.[^.]+$/, ''), ...readKML(new TextDecoder().decode(data)), kind: 'vector' });
        else if (/\.tiff?$/i.test(zn)) out.push({ name: zn.replace(/\.[^.]+$/, ''), buffer: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), kind: 'raster' });
      }
      continue;
    }
    if (ext === 'kmz') { const z = await unzip(await f.arrayBuffer()); const k = Object.keys(z).find((x) => /\.kml$/i.test(x)); if (k) out.push({ name: base, ...readKML(new TextDecoder().decode(z[k])), kind: 'vector' }); continue; }
    if (ext === 'kml') { out.push({ name: base, ...readKML(await f.text()), kind: 'vector' }); continue; }
    if (ext === 'gpx') { out.push({ name: base, ...readGPX(await f.text()), kind: 'vector' }); continue; }
    if (ext === 'geojson' || ext === 'json') { out.push({ name: base, ...readGeoJSON(await f.text()), kind: 'vector' }); continue; }
    if (ext === 'csv' || ext === 'txt') { out.push({ name: base, csvText: await f.text(), kind: 'csv' }); continue; }
    if (ext === 'gpkg') { (await readGPKG(await f.arrayBuffer())).forEach((l) => out.push({ ...l, name: l.name || base, kind: 'vector' })); continue; }
    if (ext === 'tif' || ext === 'tiff') { out.push({ name: base, buffer: await f.arrayBuffer(), kind: 'raster' }); continue; }
    throw new Error(`Formato .${ext} no soportado`);
  }
  if (Object.keys(loose).length) readShapefiles(loose).forEach((l) => out.push({ ...l, kind: 'vector' }));
  return out;
}
