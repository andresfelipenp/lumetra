// Geometría y geoprocesos: medición geodésica, buffer, intersección, unión, recorte, borrar, disolver,
// envolvente convexa, centroides, simplificar y unión espacial. Se calcula en un CRS métrico
// (Origen Nacional 9377 en Colombia, UTM fuera) y se devuelve en WGS84.

import pc from '../../lib/polygon-clipping.js';
import { transformGeom, metricCRS, geodesic, laea, scaleFactor } from './proj.js';
import { flatPts } from './formats.js';

// ---------- medición geodésica ----------
const ringAreaM2 = (ring, P) => { const r = ring.map(([lo, la]) => P(lo, la)); let a = 0; for (let i = 0; i < r.length - 1; i++) a += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]; return Math.abs(a / 2); };
const lineLen = (cs) => { let d = 0; for (let i = 1; i < cs.length; i++) d += geodesic(cs[i - 1][0], cs[i - 1][1], cs[i][0], cs[i][1]).dist; return d; };
/** Área (m², exacta en el elipsoide con Lambert equivalente), longitud o perímetro (m, Vincenty). */
export function measureGeom(g) {
  if (!g) return { area: 0, length: 0, perimeter: 0 };
  const pts = flatPts(g); if (!pts.length) return { area: 0, length: 0, perimeter: 0 };
  const b = bbox(pts), P = laea((b[0] + b[2]) / 2, (b[1] + b[3]) / 2);
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
  let area = 0, perimeter = 0;
  polys.forEach((p) => p.forEach((r, i) => { area += (i ? -1 : 1) * ringAreaM2(r, P); perimeter += lineLen(r); }));
  return { area, perimeter, length: lines.reduce((a, l) => a + lineLen(l), 0) };
}
export const bbox = (pts) => pts.reduce((a, p) => [Math.min(a[0], p[0]), Math.min(a[1], p[1]), Math.max(a[2], p[0]), Math.max(a[3], p[1])], [Infinity, Infinity, -Infinity, -Infinity]);
export const featuresBBox = (fs) => bbox(fs.flatMap((f) => flatPts(f.geometry)));
const boxHit = (a, b) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

// ---------- helpers de polígonos (en coordenadas métricas) ----------
const polysOf = (g) => (!g ? [] : g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : g.type === 'GeometryCollection' ? g.geometries.flatMap(polysOf) : []);
const linesOf = (g) => (!g ? [] : g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : g.type === 'GeometryCollection' ? g.geometries.flatMap(linesOf) : []);
const pointsOf = (g) => (!g ? [] : g.type === 'Point' ? [g.coordinates] : g.type === 'MultiPoint' ? g.coordinates : g.type === 'GeometryCollection' ? g.geometries.flatMap(pointsOf) : []);
const mp2geom = (mp) => (!mp || !mp.length ? null : mp.length === 1 ? { type: 'Polygon', coordinates: mp[0] } : { type: 'MultiPolygon', coordinates: mp });
const strip = (c) => c.map((r) => r.map((p) => [p[0], p[1]]));
const safe = (fn, ...a) => { try { return fn(...a); } catch (e) { console.warn('polygon-clipping', e); return []; } };
const unionAll = (polys) => {
  if (!polys.length) return [];
  // unión por lotes (más estable y rápida que una sola llamada con miles de piezas)
  let cur = polys.map((p) => [p]);
  while (cur.length > 1) { const nx = []; for (let i = 0; i < cur.length; i += 8) nx.push(safe(pc.union, ...cur.slice(i, i + 8))); cur = nx; }
  return cur[0];
};
export { unionAll };
export const pointInRing = (p, r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) c = !c; } return c; };
export const pointInPoly = (p, poly) => pointInRing(p, poly[0]) && !poly.slice(1).some((h) => pointInRing(p, h));
export const pointInGeom = (p, g) => polysOf(g).some((poly) => pointInPoly(p, poly));

/** Crea un contexto métrico para un conjunto de entidades: toM/fromM transforman geometrías. */
export function metricCtx(features) {
  const b = featuresBBox(features.length ? features : [{ geometry: { type: 'Point', coordinates: [-75.28, 2.93] } }]);
  const crs = metricCRS((b[0] + b[2]) / 2, (b[1] + b[3]) / 2);
  // k: factor de escala de la proyección en el centro (distancia de cuadrícula = k × distancia en terreno)
  const k = scaleFactor((b[0] + b[2]) / 2, (b[1] + b[3]) / 2, crs);
  return { crs, k, toM: (g) => transformGeom(g, 4326, crs), fromM: (g) => transformGeom(g, crs, 4326) };
}

// ---------- buffer ----------
function circle(c, r, seg) { const out = []; for (let i = 0; i < seg; i++) { const a = 2 * Math.PI * i / seg; out.push([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]); } out.push(out[0]); return [out]; }
function capsules(line, r, seg) {
  const out = [];
  for (let i = 1; i < line.length; i++) {
    const [x1, y1] = line[i - 1], [x2, y2] = line[i], L = Math.hypot(x2 - x1, y2 - y1); if (!L) continue;
    const nx = -(y2 - y1) / L * r, ny = (x2 - x1) / L * r;
    out.push([[[x1 + nx, y1 + ny], [x2 + nx, y2 + ny], [x2 - nx, y2 - ny], [x1 - nx, y1 - ny], [x1 + nx, y1 + ny]]]);
  }
  line.forEach((p) => out.push(circle(p, r, seg)));
  return out;
}
/** Buffer de una geometría métrica: dist en m (negativo = hacia adentro en polígonos). */
export function bufferM(g, dist, seg = 24) {
  const r = Math.abs(dist), pieces = [];
  pointsOf(g).forEach((p) => pieces.push(circle(p, r, seg)));
  linesOf(g).forEach((l) => pieces.push(...capsules(l, r, seg)));
  const polys = polysOf(g).map(strip);
  if (!polys.length) return mp2geom(unionAll(pieces));
  const rings = polys.flatMap((p) => p.flatMap((ring) => capsules(ring, r, seg)));
  if (dist >= 0) return mp2geom(unionAll([...polys, ...pieces, ...rings]));
  return mp2geom(safe(pc.difference, polys, unionAll(rings)));
}
export function buffer(features, dist, { dissolve = false, seg = 32 } = {}) {
  const ctx = metricCtx(features);
  const out = features.map((f) => ({ type: 'Feature', properties: { ...f.properties, buffer_m: dist }, geometry: bufferM(ctx.toM(f.geometry), dist * ctx.k, seg) })).filter((f) => f.geometry);
  if (!dissolve) return out.map((f) => ({ ...f, geometry: ctx.fromM(f.geometry) }));
  return [{ type: 'Feature', properties: { buffer_m: dist, n: out.length }, geometry: ctx.fromM(mp2geom(unionAll(out.flatMap((f) => polysOf(f.geometry))))) }];
}

// ---------- recorte de líneas por polígono ----------
function segInter(a, b, c, d) {
  const r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]], den = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(den) < 1e-12) return null;
  const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den, u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
  return t > 0 && t < 1 && u >= 0 && u <= 1 ? t : null;
}
/** Partes de una línea dentro (inside=true) o fuera de un multipolígono. */
export function clipLine(line, mpoly, inside = true) {
  const rings = mpoly.flat(), parts = []; let cur = [];
  const isIn = (p) => mpoly.some((poly) => pointInPoly(p, poly));
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], ts = [0, 1];
    rings.forEach((r) => { for (let k = 1; k < r.length; k++) { const t = segInter(a, b, r[k - 1], r[k]); if (t !== null) ts.push(t); } });
    ts.sort((x, y) => x - y);
    for (let k = 1; k < ts.length; k++) {
      const t0 = ts[k - 1], t1 = ts[k]; if (t1 - t0 < 1e-12) continue;
      const P = (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], mid = P((t0 + t1) / 2);
      if (isIn(mid) === inside) { const p0 = P(t0), p1 = P(t1); if (!cur.length) cur.push(p0); cur.push(p1); }
      else if (cur.length) { if (cur.length > 1) parts.push(cur); cur = []; }
    }
  }
  if (cur.length > 1) parts.push(cur);
  return parts;
}
const linesGeom = (ls) => (!ls.length ? null : ls.length === 1 ? { type: 'LineString', coordinates: ls[0] } : { type: 'MultiLineString', coordinates: ls });
const ptsGeom = (ps) => (!ps.length ? null : ps.length === 1 ? { type: 'Point', coordinates: ps[0] } : { type: 'MultiPoint', coordinates: ps });

/** Intersecta o resta una geometría métrica contra un multipolígono métrico. */
function overlayGeom(g, mp, mode /* 'in' | 'out' */) {
  const polys = polysOf(g).map(strip);
  if (polys.length) return mp2geom(mode === 'in' ? safe(pc.intersection, polys, mp) : safe(pc.difference, polys, mp));
  const ls = linesOf(g); if (ls.length) return linesGeom(ls.flatMap((l) => clipLine(l, mp, mode === 'in')));
  return ptsGeom(pointsOf(g).filter((p) => mp.some((poly) => pointInPoly(p, poly)) === (mode === 'in')));
}

const merge = (a, b, prefix = 'b_') => { const o = { ...a }; for (const [k, v] of Object.entries(b || {})) o[k in o ? prefix + k : k] = v; return o; };

/** Intersección (como ArcGIS Intersect): piezas comunes con los atributos de ambas capas. */
export function intersect(A, B) {
  const ctx = metricCtx([...A, ...B]);
  const Bm = B.map((f) => { const g = ctx.toM(f.geometry); return { f, g, mp: polysOf(g).map(strip), box: bbox(flatPts(g)) }; }).filter((x) => x.mp.length);
  const out = [];
  for (const fa of A) {
    const ga = ctx.toM(fa.geometry), ba = bbox(flatPts(ga));
    for (const b of Bm) {
      if (!boxHit(ba, b.box)) continue;
      const g = overlayGeom(ga, b.mp, 'in');
      if (g) out.push({ type: 'Feature', properties: merge(fa.properties, b.f.properties), geometry: ctx.fromM(g) });
    }
  }
  return out;
}
/** Recorte (Clip): entidades de A dentro del contorno de B, con atributos de A. */
export function clip(A, B) {
  const ctx = metricCtx([...A, ...B]), mask = unionAll(B.flatMap((f) => polysOf(ctx.toM(f.geometry)).map(strip)));
  if (!mask.length) return [];
  const mb = bbox(mask.flat(2));
  return A.map((f) => { const g = ctx.toM(f.geometry); if (!boxHit(bbox(flatPts(g)), mb)) return null; const r = overlayGeom(g, mask, 'in'); return r ? { ...f, properties: { ...f.properties }, geometry: ctx.fromM(r) } : null; }).filter(Boolean);
}
/** Borrar (Erase): A menos B. */
export function erase(A, B) {
  const ctx = metricCtx([...A, ...B]), mask = unionAll(B.flatMap((f) => polysOf(ctx.toM(f.geometry)).map(strip)));
  return A.map((f) => { const g = ctx.toM(f.geometry); const r = mask.length ? overlayGeom(g, mask, 'out') : g; return r ? { ...f, properties: { ...f.properties }, geometry: ctx.fromM(r) } : null; }).filter(Boolean);
}
/** Unión (Union de ArcGIS) entre dos capas de polígonos: A∩B (ambos atributos) + A−B + B−A. */
export function union(A, B) {
  const inter = intersect(A, B);
  const tag = (fs, src) => fs.map((f) => ({ ...f, properties: { ...f.properties, origen: src } }));
  return [...tag(inter, 'A∩B'), ...tag(erase(A, B), 'A'), ...tag(erase(B, A), 'B')];
}
/** Disolver por campo (o todo junto si field es vacío). Suma el área (ha) y cuenta entidades. */
export function dissolve(features, field) {
  const ctx = metricCtx(features), groups = new Map();
  features.forEach((f) => { const k = field ? f.properties?.[field] ?? '' : '*'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(f); });
  const out = [];
  for (const [k, fs] of groups) {
    const gs = fs.map((f) => ctx.toM(f.geometry)), polys = gs.flatMap((g) => polysOf(g).map(strip));
    let g;
    if (polys.length) g = mp2geom(unionAll(polys));
    else if (gs.some((x) => linesOf(x).length)) g = linesGeom(gs.flatMap(linesOf));
    else g = ptsGeom(gs.flatMap(pointsOf));
    if (!g) continue;
    const geom = ctx.fromM(g), m = measureGeom(geom);
    out.push({ type: 'Feature', geometry: geom, properties: { ...(field ? { [field]: k } : {}), n: fs.length, ...(m.area ? { area_ha: +(m.area / 1e4).toFixed(4) } : {}), ...(m.length ? { long_m: +m.length.toFixed(2) } : {}) } });
  }
  return out;
}
/** Envolvente convexa (Andrew). */
export function convexHull(features) {
  const ctx = metricCtx(features), P = features.flatMap((f) => flatPts(ctx.toM(f.geometry))).map((p) => [p[0], p[1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (P.length < 3) return [];
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), lo = [], up = [];
  for (const p of P) { while (lo.length >= 2 && cross(lo.at(-2), lo.at(-1), p) <= 0) lo.pop(); lo.push(p); }
  for (const p of P.slice().reverse()) { while (up.length >= 2 && cross(up.at(-2), up.at(-1), p) <= 0) up.pop(); up.push(p); }
  const ring = [...lo.slice(0, -1), ...up.slice(0, -1)]; ring.push(ring[0]);
  const g = ctx.fromM({ type: 'Polygon', coordinates: [ring] }), m = measureGeom(g);
  return [{ type: 'Feature', geometry: g, properties: { n: features.length, area_ha: +(m.area / 1e4).toFixed(4) } }];
}
/** Centroide de área (polígonos), de longitud (líneas) o medio (puntos), en lon/lat. */
export function centroid(g) {
  const ctx = metricCtx([{ geometry: g }]), m = ctx.toM(g);
  const polys = polysOf(m);
  if (polys.length) {
    let A = 0, cx = 0, cy = 0;
    polys.forEach((p) => p.forEach((r, ri) => { for (let i = 0; i < r.length - 1; i++) { const c = r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]; A += c; cx += (r[i][0] + r[i + 1][0]) * c; cy += (r[i][1] + r[i + 1][1]) * c; } }));
    if (Math.abs(A) > 1e-9) return ctx.fromM({ type: 'Point', coordinates: [cx / (3 * A), cy / (3 * A)] }).coordinates;
  }
  const pts = flatPts(m); const c = [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];
  return ctx.fromM({ type: 'Point', coordinates: c }).coordinates;
}
export const centroids = (features) => features.map((f) => ({ type: 'Feature', properties: { ...f.properties }, geometry: { type: 'Point', coordinates: centroid(f.geometry) } }));

/** Simplificar (Douglas-Peucker) con tolerancia en m. */
export function simplify(features, tol) {
  const ctx = metricCtx(features);
  tol *= ctx.k;
  const dp = (pts) => {
    if (pts.length < 3) return pts;
    let mx = 0, idx = 0; const [a, b] = [pts[0], pts.at(-1)], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-12;
    for (let i = 1; i < pts.length - 1; i++) { const d = Math.abs((b[0] - a[0]) * (a[1] - pts[i][1]) - (a[0] - pts[i][0]) * (b[1] - a[1])) / L; if (d > mx) { mx = d; idx = i; } }
    return mx > tol ? [...dp(pts.slice(0, idx + 1)).slice(0, -1), ...dp(pts.slice(idx))] : [a, b];
  };
  const ring = (r) => { const s = dp(r); return s.length >= 4 ? s : r; };
  const sg = (g) => {
    switch (g.type) {
      case 'LineString': return { ...g, coordinates: dp(g.coordinates) };
      case 'MultiLineString': return { ...g, coordinates: g.coordinates.map(dp) };
      case 'Polygon': return { ...g, coordinates: g.coordinates.map(ring) };
      case 'MultiPolygon': return { ...g, coordinates: g.coordinates.map((p) => p.map(ring)) };
      default: return g;
    }
  };
  return features.map((f) => ({ ...f, geometry: ctx.fromM(sg(ctx.toM(f.geometry))) }));
}

/** Unión espacial: a cada polígono de A le cuenta/promedia los puntos de B que caen dentro. */
export function spatialJoinCount(polysF, pointsF, field) {
  return polysF.map((pf) => {
    const inside = pointsF.filter((p) => pointsOf(p.geometry).some((c) => pointInGeom(c, pf.geometry)));
    const vals = field ? inside.map((p) => +p.properties?.[field]).filter(Number.isFinite) : [];
    const props = { ...pf.properties, n_puntos: inside.length };
    if (field && vals.length) { props[`prom_${field}`.slice(0, 30)] = +(vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(4); props[`suma_${field}`.slice(0, 30)] = +vals.reduce((a, b) => a + b, 0).toFixed(4); }
    return { ...pf, properties: props };
  });
}

/** Malla de puntos o celdas (muestreo) dentro de polígonos: paso en m. */
export function grid(features, stepGround, cells = false) {
  const ctx = metricCtx(features), step = stepGround * ctx.k, mp = features.flatMap((f) => polysOf(ctx.toM(f.geometry)).map(strip));
  if (!mp.length) return [];
  const b = bbox(mp.flat(2)), out = []; let n = 0;
  for (let y = b[1] + step / 2; y < b[3]; y += step) for (let x = b[0] + step / 2; x < b[2]; x += step) {
    if (!mp.some((p) => pointInPoly([x, y], p))) continue;
    n++;
    const g = cells ? { type: 'Polygon', coordinates: [[[x - step / 2, y - step / 2], [x + step / 2, y - step / 2], [x + step / 2, y + step / 2], [x - step / 2, y + step / 2], [x - step / 2, y - step / 2]]] } : { type: 'Point', coordinates: [x, y] };
    out.push({ type: 'Feature', properties: { id: n }, geometry: ctx.fromM(g) });
    if (n > 20000) return out;
  }
  return out;
}
