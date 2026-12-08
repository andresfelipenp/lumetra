// Lumetra · sol, sombras, viento y entorno del lote (funciones puras, sin DOM).
// Posición del sol: algoritmo de NOAA (Meeus, «Astronomical Algorithms», cap. 25) con la ecuación del tiempo;
// error < 0,1° entre 1950 y 2050. Sombras: trazado de rayos sobre el DEM hacia el sol.
// Rosa de vientos: frecuencias por sector (16 rumbos) y clases de velocidad (m/s).

const RAD = Math.PI / 180, DEG = 180 / Math.PI;

/** Día juliano de una fecha (ms o Date). */
export const julian = (t) => +t / 864e5 + 2440587.5;

/** Posición del sol. az en grados desde el norte, sentido horario (0 N, 90 E); alt sobre el horizonte, con refracción. */
export function sunPosition(t, lat, lon) {
  const jc = (julian(t) - 2451545) / 36525;
  const L0 = (280.46646 + jc * (36000.76983 + jc * 0.0003032)) % 360;
  const M = 357.52911 + jc * (35999.05029 - 0.0001537 * jc);
  const e = 0.016708634 - jc * (0.000042037 + 0.0000001267 * jc);
  const C = Math.sin(M * RAD) * (1.914602 - jc * (0.004817 + 0.000014 * jc)) + Math.sin(2 * M * RAD) * (0.019993 - 0.000101 * jc) + Math.sin(3 * M * RAD) * 0.000289;
  const om = 125.04 - 1934.136 * jc, lam = L0 + C - 0.00569 - 0.00478 * Math.sin(om * RAD);
  const eps0 = 23 + (26 + (21.448 - jc * (46.815 + jc * (0.00059 - jc * 0.001813))) / 60) / 60, eps = eps0 + 0.00256 * Math.cos(om * RAD);
  const dec = Math.asin(Math.sin(eps * RAD) * Math.sin(lam * RAD)) * DEG;
  const y = Math.tan(eps / 2 * RAD) ** 2;
  const eqt = 4 * DEG * (y * Math.sin(2 * L0 * RAD) - 2 * e * Math.sin(M * RAD) + 4 * e * y * Math.sin(M * RAD) * Math.cos(2 * L0 * RAD) - 0.5 * y * y * Math.sin(4 * L0 * RAD) - 1.25 * e * e * Math.sin(2 * M * RAD)); // minutos
  const d = new Date(+t), minUTC = d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60;
  let tst = (minUTC + eqt + 4 * lon) % 1440; if (tst < 0) tst += 1440;
  const ha = tst / 4 - 180; // ángulo horario
  const cz = Math.sin(lat * RAD) * Math.sin(dec * RAD) + Math.cos(lat * RAD) * Math.cos(dec * RAD) * Math.cos(ha * RAD);
  const zen = Math.acos(Math.max(-1, Math.min(1, cz))) * DEG;
  let az = Math.atan2(Math.sin(ha * RAD), Math.cos(ha * RAD) * Math.sin(lat * RAD) - Math.tan(dec * RAD) * Math.cos(lat * RAD)) * DEG + 180;
  az = ((az % 360) + 360) % 360;
  const h = 90 - zen;
  // refracción atmosférica (NOAA)
  let rf = 0; const te = Math.tan(h * RAD);
  if (h > 85) rf = 0; else if (h > 5) rf = 58.1 / te - 0.07 / te ** 3 + 0.000086 / te ** 5; else if (h > -0.575) rf = 1735 + h * (-518.2 + h * (103.4 + h * (-12.79 + h * 0.711))); else rf = -20.774 / te;
  return { az, alt: h + rf / 3600, dec, eqt };
}

/** Amanecer, mediodía solar y atardecer (ms) del día civil que contiene t, con el centro del sol a −0,833°. */
export function sunTimes(t, lat, lon, tzMin = -300) {
  const L = new Date(+t + tzMin * 6e4), d0 = Date.UTC(L.getUTCFullYear(), L.getUTCMonth(), L.getUTCDate()); // 0 h UTC de la fecha local
  let noon = d0 + (720 - 4 * lon) * 6e4; const { dec, eqt } = sunPosition(noon, lat, lon);
  noon -= eqt * 6e4;
  const c = (Math.cos(90.833 * RAD) - Math.sin(lat * RAD) * Math.sin(dec * RAD)) / (Math.cos(lat * RAD) * Math.cos(dec * RAD));
  if (c >= 1) return { noon, rise: null, set: null, dayH: 0, polar: 'noche' };
  if (c <= -1) return { noon, rise: null, set: null, dayH: 24, polar: 'día' };
  const H = Math.acos(c) * DEG; // grados
  const rise = noon - H * 4 * 6e4, set = noon + H * 4 * 6e4;
  return { noon, rise, set, dayH: (set - rise) / 36e5, noonAlt: sunPosition(noon, lat, lon).alt };
}

/** Trayectoria del sol en un día: puntos cada `stepMin` con el sol sobre el horizonte. */
export function sunPath(t, lat, lon, stepMin = 10, tzMin = -300) {
  const T = sunTimes(t, lat, lon, tzMin); if (!T.rise) return [];
  const out = [];
  for (let s = T.rise; s <= T.set + 1; s += stepMin * 6e4) { const p = sunPosition(s, lat, lon); if (p.alt > -1) out.push({ t: s, ...p }); }
  return out;
}

/** Radiación solar extraterrestre diaria Ra (MJ m⁻² día⁻¹), FAO-56 ec. 21. */
export function raDaily(t, lat) {
  const doy = Math.floor((+t - Date.UTC(new Date(+t).getUTCFullYear(), 0, 0)) / 864e5);
  const dr = 1 + 0.033 * Math.cos(2 * Math.PI * doy / 365), d = 0.409 * Math.sin(2 * Math.PI * doy / 365 - 1.39), f = lat * RAD;
  const ws = Math.acos(Math.max(-1, Math.min(1, -Math.tan(f) * Math.tan(d))));
  return 24 * 60 / Math.PI * 0.082 * dr * (ws * Math.sin(f) * Math.sin(d) + Math.cos(f) * Math.cos(d) * Math.sin(ws));
}

/**
 * Celdas en sombra con el sol en (az, alt). Z: elevaciones (filas de norte a sur), dx/dy: tamaño de celda en m.
 * Se avanza por el rayo hacia el sol paso a paso (media celda) hasta salir de la malla o superar la cota máxima.
 * Devuelve Uint8Array: 1 sombra proyectada, 2 ladera de espaldas al sol (autosombra), 0 sol.
 */
export function shadowMask(Z, w, h, dx, dy, az, alt) {
  const out = new Uint8Array(w * h); if (alt <= 0) return out.fill(1);
  let zmax = -Infinity; for (const v of Z) if (v > zmax) zmax = v;
  const sx = Math.sin(az * RAD), sy = -Math.cos(az * RAD); // +x este, +fila sur
  const st = Math.min(dx, dy) / 2, tanA = Math.tan(alt * RAD), stepX = sx * st / dx, stepY = sy * st / dy, dz = st * tanA;
  for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) {
    const k = i * w + j, z0 = Z[k]; if (!Number.isFinite(z0)) continue;
    // autosombra: normal · sol < 0
    const zl = Z[i * w + Math.max(0, j - 1)], zr = Z[i * w + Math.min(w - 1, j + 1)], zu = Z[Math.max(0, i - 1) * w + j], zd = Z[Math.min(h - 1, i + 1) * w + j];
    if ([zl, zr, zu, zd].every(Number.isFinite)) {
      const gx = (zr - zl) / (2 * dx), gy = (zd - zu) / (2 * dy); // dz/dx (este), dz/dfila (sur)
      const dot = -gx * sx * Math.cos(alt * RAD) - gy * sy * Math.cos(alt * RAD) + Math.sin(alt * RAD);
      if (dot <= 0) { out[k] = 2; continue; }
    }
    let x = j, y = i, z = z0;
    for (;;) {
      x += stepX; y += stepY; z += dz;
      if (z > zmax) break;
      const jj = Math.round(x), ii = Math.round(y);
      if (jj < 0 || ii < 0 || jj >= w || ii >= h) break;
      const zz = Z[ii * w + jj];
      if (Number.isFinite(zz) && zz > z) { out[k] = 1; break; }
    }
  }
  return out;
}

/** Horas de sol directo por celda en un día (pasos de `stepMin`), y potencial horario sin relieve para comparar. */
export function sunHours(Z, w, h, dx, dy, t, lat, lon, { stepMin = 20, tzMin = -300 } = {}) {
  const P = sunPath(t, lat, lon, stepMin, tzMin), H = new Float32Array(w * h), dt = stepMin / 60;
  for (const p of P) { if (p.alt <= 0) continue; const m = shadowMask(Z, w, h, dx, dy, p.az, p.alt); for (let k = 0; k < H.length; k++) if (!m[k]) H[k] += dt; }
  return { H, possible: P.filter((p) => p.alt > 0).length * dt, steps: P.length };
}

export const RUMBOS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSO', 'SO', 'OSO', 'O', 'ONO', 'NO', 'NNO'];
export const rumbo = (deg) => RUMBOS[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];

/** Rosa de vientos: dir (grados DE DONDE viene), vel (m/s). Calma < calm. bins: límites de clase en m/s. */
export function windRose(dir, vel, { calm = 0.5, bins = [2, 4, 6, 8] } = {}) {
  const n = Math.min(dir.length, vel.length), F = Array.from({ length: 16 }, () => new Array(bins.length + 1).fill(0));
  let calms = 0, valid = 0, sumV = 0, ux = 0, uy = 0;
  for (let k = 0; k < n; k++) {
    const d = dir[k], v = vel[k]; if (!Number.isFinite(d) || !Number.isFinite(v)) continue;
    valid++; sumV += v;
    if (v < calm) { calms++; continue; }
    const s = Math.round((((d % 360) + 360) % 360) / 22.5) % 16; let b = bins.findIndex((x) => v < x); if (b < 0) b = bins.length;
    F[s][b]++; ux += v * Math.sin(d * RAD); uy += v * Math.cos(d * RAD);
  }
  const pct = F.map((r) => r.map((c) => valid ? 100 * c / valid : 0)), tot = pct.map((r) => r.reduce((a, b) => a + b, 0));
  const top = tot.indexOf(Math.max(...tot));
  const res = valid ? ((Math.atan2(ux, uy) * DEG) + 360) % 360 : NaN;
  return { pct, tot, calmPct: valid ? 100 * calms / valid : 0, n: valid, meanV: valid ? sumV / valid : NaN, prevail: top, prevailDeg: top * 22.5, resultant: res, bins };
}

/** Rumbo de las líneas de una barrera rompevientos: perpendicular al viento dominante (grados 0–180). */
export const barrierBearing = (windFromDeg) => (((windFromDeg + 90) % 180) + 180) % 180;

/** Recomendación de orientación de surcos según la latitud: N–S reparte la luz entre las dos caras de la hilera. */
export function rowAdvice(lat, slopeAspect) {
  const a = Math.abs(lat);
  const base = a < 23.5 ? 'Cerca del ecuador el sol pasa casi por encima: los surcos norte–sur reciben luz pareja en las dos caras (mañana al oriente, tarde al occidente).' : `A ${a.toFixed(0)}° de latitud el sol va por el ${lat > 0 ? 'sur' : 'norte'}: los surcos norte–sur evitan que una cara quede siempre en sombra.`;
  return Number.isFinite(slopeAspect) ? base + ' En ladera manda la conservación de suelo: siembra en contorno (a través de la pendiente) aunque pierdas algo de luz.' : base;
}

// ---------------- Entorno con OpenStreetMap (Overpass) ----------------
/** Consulta Overpass QL para un rectángulo [s, w, n, e]. */
export function overpassQuery([s, w, n, e]) {
  const bb = `${s.toFixed(5)},${w.toFixed(5)},${n.toFixed(5)},${e.toFixed(5)}`;
  // construcciones solo con su centro (en un pueblo son miles de polígonos y Overpass responde 504)
  return `[out:json][timeout:60];(way["highway"](${bb});way["waterway"](${bb});way["natural"="water"](${bb});node["place"~"city|town|village|hamlet"](${bb});way["power"="line"](${bb});node["amenity"~"school|hospital|clinic|fuel|marketplace|police"](${bb}););out geom qt 4000;way["building"](${bb});out center qt 1500;`;
}
const HW = { motorway: 'Autopista', trunk: 'Vía nacional', primary: 'Vía principal', secondary: 'Vía secundaria', tertiary: 'Vía terciaria', unclassified: 'Vía rural', residential: 'Calle', service: 'Vía de servicio', track: 'Carreteable / trocha', path: 'Camino', footway: 'Sendero', living_street: 'Calle' };
/** Clasifica un elemento de Overpass en una de las capas de Lumetra. */
export function osmClass(el) {
  const t = el.tags || {};
  if (t.highway) { const pav = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'].includes(t.highway) || /asphalt|paved|concrete/.test(t.surface || ''); return { layer: 'vias', label: HW[t.highway] || 'Vía', sub: pav ? 'pavimentada' : 'destapada', paved: pav }; }
  if (t.waterway) return { layer: 'agua', label: t.waterway === 'river' ? 'Río' : t.waterway === 'stream' ? 'Quebrada' : t.waterway === 'canal' || t.waterway === 'ditch' ? 'Canal / acequia' : 'Cauce' };
  if (t.natural === 'water') return { layer: 'agua', label: t.water === 'reservoir' ? 'Embalse' : t.water === 'pond' ? 'Jagüey / estanque' : 'Cuerpo de agua' };
  if (t.place) return { layer: 'poblados', label: { city: 'Ciudad', town: 'Pueblo', village: 'Vereda / caserío', hamlet: 'Caserío' }[t.place] || 'Poblado' };
  if (t.building) return { layer: 'construcciones', label: 'Construcción' };
  if (t.power) return { layer: 'energia', label: 'Línea eléctrica' };
  if (t.amenity) return { layer: 'servicios', label: { school: 'Escuela', hospital: 'Hospital', clinic: 'Centro de salud', fuel: 'Estación de combustible', marketplace: 'Plaza de mercado', police: 'Policía' }[t.amenity] || 'Servicio' };
  if (t.landuse) return { layer: 'uso', label: t.landuse };
  return null;
}
const hav = (a, b) => { const R = 6371008.8, la1 = a[0] * RAD, la2 = b[0] * RAD, dl = (b[1] - a[1]) * RAD, dp = la2 - la1; const x = Math.sin(dp / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dl / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
/** Distancia (m) de un punto [lat, lon] a una polilínea [[lat, lon], …] en plano local. */
export function distToLine(p, line) {
  if (line.length === 1) return hav(p, line[0]);
  const mx = 111320 * Math.cos(p[0] * RAD), my = 110574; let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const ax = (line[i - 1][1] - p[1]) * mx, ay = (line[i - 1][0] - p[0]) * my, bx = (line[i][1] - p[1]) * mx, by = (line[i][0] - p[0]) * my;
    const vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy, u = L2 ? Math.max(0, Math.min(1, -(ax * vx + ay * vy) / L2)) : 0;
    best = Math.min(best, Math.hypot(ax + u * vx, ay + u * vy));
  }
  return best;
}
/** Resumen del entorno: lo más cercano de cada tipo al centro del lote. */
export function osmSummary(elements, center) {
  const feats = [];
  for (const el of elements || []) {
    const c = osmClass(el); if (!c) continue;
    const geom = el.type === 'node' ? [[el.lat, el.lon]] : el.geometry ? el.geometry.map((g) => [g.lat, g.lon]) : el.center ? [[el.center.lat, el.center.lon]] : [];
    if (!geom.length) continue;
    feats.push({ ...c, id: el.type + '/' + el.id, name: el.tags?.name || '', geom, d: distToLine(center, geom), closed: geom.length > 3 && geom[0][0] === geom.at(-1)[0] && geom[0][1] === geom.at(-1)[1] });
  }
  const near = (f) => feats.filter(f).sort((a, b) => a.d - b.d)[0] || null;
  return {
    feats,
    via: near((f) => f.layer === 'vias' && !/Sendero|Camino/.test(f.label)),
    viaPav: near((f) => f.layer === 'vias' && f.paved),
    agua: near((f) => f.layer === 'agua'),
    poblado: near((f) => f.layer === 'poblados'),
    energia: near((f) => f.layer === 'energia'),
    servicio: near((f) => f.layer === 'servicios'),
    nConstr: feats.filter((f) => f.layer === 'construcciones').length,
    kmVias: feats.filter((f) => f.layer === 'vias').reduce((s, f) => s + f.geom.slice(1).reduce((a, p, i) => a + hav(f.geom[i], p), 0), 0) / 1000,
  };
}
/** GeoJSON con las capas del entorno (para el SIG o exportar). */
export function osmGeoJSON(feats) {
  return { type: 'FeatureCollection', features: feats.map((f) => ({ type: 'Feature', properties: { capa: f.layer, tipo: f.label, nombre: f.name, distancia_m: Math.round(f.d), osm: f.id },
    geometry: f.geom.length === 1 ? { type: 'Point', coordinates: [f.geom[0][1], f.geom[0][0]] } : f.closed && f.layer !== 'vias' ? { type: 'Polygon', coordinates: [f.geom.map((p) => [p[1], p[0]])] } : { type: 'LineString', coordinates: f.geom.map((p) => [p[1], p[0]]) } })) };
}
