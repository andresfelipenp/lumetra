// Lumetra · telemetría automática a partir de las fotos (dron, celular, cámara).
// Cada foto trae hora, GPS, altura, rumbo, gimbal y (DJI) velocidad: con eso se reconstruye el vuelo o la caminata
// sin conectar el equipo: perfil de altura, velocidad, distancia al punto de despegue, ritmo de disparo, fotos perdidas,
// oblicuas vs. cenitales y el lote de cada foto. El vuelo se puede guardar como recorrido (mismo formato del tractor).
// Funciones puras: se prueban en Node.

const D2R = Math.PI / 180;
const median = (a) => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); if (!s.length) return NaN; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const xyOf = (lat0, lon0) => (lat, lon) => [(lon - lon0) * 111320 * Math.cos(lat0 * D2R), (lat - lat0) * 110574];
const inRing = (ring, lat, lon) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [yi, xi] = ring[i], [yj, xj] = ring[j]; if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) c = !c; } return c; };

/**
 * Serie de telemetría. photos: [{t, lat, lon, relAlt, absAlt, yaw, pitch, speed, kind, device, name}] (como photosJSON del vuelo).
 * lots: [{id, name, ring:[[lat,lon],…]}] para saber en qué lote cayó cada foto.
 */
export function telemetry(photos, lots = []) {
  const P = photos.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon) && p.lat && p.lon)
    .slice().sort((a, b) => (a.t || 0) - (b.t || 0) || (a.seq || 0) - (b.seq || 0) || String(a.name).localeCompare(String(b.name)));
  if (!P.length) return { pts: [], summary: { photos: photos.length, noGps: photos.length } };
  // las fotos multiespectrales y la térmica de la misma captura salen en el mismo instante: una sola muestra por instante
  const uniq = []; for (const p of P) { const q = uniq.at(-1); if (q && p.t && q.t && Math.abs(p.t - q.t) < 400 && Math.hypot(...xyOf(q.lat, q.lon)(p.lat, p.lon)) < 0.5) { q.n++; continue; } uniq.push({ ...p, n: 1 }); }
  const home = uniq[0], k = xyOf(home.lat, home.lon), t0 = home.t || 0;
  const alt0 = Number.isFinite(home.absAlt) ? home.absAlt : NaN;
  const pts = []; let cum = 0;
  uniq.forEach((p, i) => {
    const [x, y] = k(p.lat, p.lon), prev = pts[i - 1];
    const step = prev ? Math.hypot(x - prev.x, y - prev.y) : 0; cum += step;
    const s = p.t && t0 ? (p.t - t0) / 1000 : NaN, dt = prev && Number.isFinite(s) && Number.isFinite(prev.s) ? s - prev.s : NaN;
    const alt = Number.isFinite(p.relAlt) ? p.relAlt : Number.isFinite(p.absAlt) && Number.isFinite(alt0) ? p.absAlt - alt0 : NaN;
    const vCalc = dt > 0 ? step / dt : NaN;
    const v = Number.isFinite(p.speed) ? p.speed : vCalc;
    const vz = prev && dt > 0 && Number.isFinite(alt) && Number.isFinite(prev.alt) ? (alt - prev.alt) / dt : NaN;
    const hdg = Number.isFinite(p.fyaw) ? (p.fyaw + 360) % 360 : prev && step > 0.3 ? (Math.atan2(x - prev.x, y - prev.y) / D2R + 360) % 360 : Number.isFinite(p.yaw) ? (p.yaw + 360) % 360 : NaN;
    const lot = lots.find((l) => l.ring?.length > 2 && inRing(l.ring, p.lat, p.lon));
    pts.push({ i, name: p.name, t: p.t, s, lat: p.lat, lon: p.lon, x, y, alt, absAlt: p.absAlt, home: Math.hypot(x, y), cum, step, dt, v, vz, hdg,
      pitch: p.pitch, oblique: Number.isFinite(p.pitch) ? Math.abs(p.pitch + 90) > 15 : false, kind: p.kind, n: p.n, lot: lot?.name || '', lotID: lot?.id || '' });
  });
  // ritmo de disparo y fotos perdidas: intervalos mayores a 2,2 veces la mediana dentro de una pasada
  const dts = pts.map((p) => p.dt).filter((d) => d > 0), med = median(dts);
  const gaps = Number.isFinite(med) ? pts.filter((p) => p.dt > 2.2 * med && p.dt < 120).map((p) => ({ i: p.i, name: p.name, dt: p.dt, lost: Math.max(1, Math.round(p.dt / med) - 1) })) : [];
  const alts = pts.map((p) => p.alt).filter(Number.isFinite), vs = pts.map((p) => p.v).filter((v) => Number.isFinite(v) && v < 40);
  const byLot = {}; pts.forEach((p) => { const kk = p.lot || 'Fuera de los lotes'; byLot[kk] = (byLot[kk] || 0) + p.n; });
  const ss = pts.map((p) => p.s).filter(Number.isFinite);
  const summary = {
    photos: photos.length, samples: pts.length, noGps: photos.length - P.length,
    durationS: ss.length ? Math.max(...ss) - Math.min(...ss) : 0,
    distM: cum, maxHomeM: Math.max(...pts.map((p) => p.home)),
    altMax: alts.length ? Math.max(...alts) : NaN, altMin: alts.length ? Math.min(...alts) : NaN, altMed: median(alts),
    vMed: median(vs), vMax: vs.length ? Math.max(...vs) : NaN,
    intervalS: med, distStepM: median(pts.map((p) => p.step).filter((d) => d > 0.3)),
    gaps, lostPhotos: gaps.reduce((a, g) => a + g.lost, 0),
    oblique: pts.filter((p) => p.oblique).length, nadir: pts.filter((p) => Number.isFinite(p.pitch) && !p.oblique).length,
    byLot, home: [home.lat, home.lon], start: t0 || null,
  };
  summary.mode = summary.oblique > 0.2 * pts.length && summary.nadir > 0.2 * pts.length ? 'mixto (cuadrícula + oblicuas, sirve para 3D)' : summary.oblique > 0.5 * pts.length ? 'oblicuo (fachadas, 3D)' : 'cenital (mapa 2D)';
  return { pts, summary };
}

/**
 * Convierte la telemetría en un recorrido del mismo formato que el del tractor:
 * puntos [t (s), lat, lon, v (m/s), precisión (m), trabajando 0/1]. El «ancho» es la franja de la foto en el suelo.
 */
export function toTrackPoints(pts, accM = 3) {
  const base = pts.find((p) => Number.isFinite(p.s))?.s || 0;
  return pts.map((p, i) => [Number.isFinite(p.s) ? Math.round((p.s - base) * 10) / 10 : i, +p.lat.toFixed(7), +p.lon.toFixed(7), Number.isFinite(p.v) ? +p.v.toFixed(2) : 0, accM, p.oblique ? 0 : 1]);
}

/** CSV de telemetría (una fila por foto). */
export function telemetryCSV(pts) {
  const H = ['foto', 'hora', 's', 'lat', 'lon', 'altura_m', 'alt_abs_m', 'dist_despegue_m', 'distancia_acum_m', 'velocidad_ms', 'vel_vertical_ms', 'rumbo', 'gimbal_pitch', 'oblicua', 'lote'];
  const f = (v, d = 2) => (Number.isFinite(v) ? (+v).toFixed(d) : '');
  return [H.join(','), ...pts.map((p) => [JSON.stringify(p.name || ''), p.t ? new Date(p.t).toISOString() : '', f(p.s, 1), f(p.lat, 7), f(p.lon, 7), f(p.alt), f(p.absAlt), f(p.home, 1), f(p.cum, 1), f(p.v), f(p.vz), f(p.hdg, 0), f(p.pitch, 0), p.oblique ? 1 : 0, JSON.stringify(p.lot || '')].join(','))].join('\n') + '\n';
}

/** GPX con la ruta (abre en Google Earth, QGIS, Strava, etc.). */
export function telemetryGPX(pts, name = 'Vuelo Lumetra') {
  const e = (s) => String(s).replace(/[<&>"]/g, (c) => ({ '<': '&lt;', '&': '&amp;', '>': '&gt;', '"': '&quot;' })[c]);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Lumetra" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>${e(name)}</name><trkseg>${pts.map((p) => `<trkpt lat="${p.lat.toFixed(7)}" lon="${p.lon.toFixed(7)}">${Number.isFinite(p.absAlt) ? `<ele>${p.absAlt.toFixed(2)}</ele>` : ''}${p.t ? `<time>${new Date(p.t).toISOString()}</time>` : ''}<name>${e(p.name || '')}</name></trkpt>`).join('')}</trkseg></trk></gpx>\n`;
}

// ============================== plan de vuelo 3D (cuadrícula «ida y vuelta» + órbita oblicua) ==============================
/** Drones DJI de la serie Mini y cómo hacer misiones automáticas (estado a dic. 2026; revisar en la app de DJI antes de volar). */
export const MINI = [
  { m: 'Mini (Mavic Mini) / Mini SE', wp: true, how: 'Misiones con Litchi o Dronelink (SDK 4), en Android y iPhone. Revisa que tu versión del SE esté en la lista de la app.', sensor: [6.17, 4.55, 4.49, 4000, 3000] },
  { m: 'Mini 2', wp: true, android: true, how: 'Misiones con Litchi, Dronelink o Maven (SDK 4): Android y iPhone con Litchi/Dronelink.', sensor: [6.17, 4.55, 4.49, 4000, 3000] },
  { m: 'Mini 2 SE', wp: false, how: 'Sin SDK: no admite apps de misiones. Fotos a mano.', sensor: [6.17, 4.55, 4.49, 4000, 3000] },
  { m: 'Mini 3', wp: true, android: true, onlyAndroid: true, how: 'Misiones de mapeo con apps MSDK v5 (Dronelink, Litchi Pilot): solo Android. Waypoints en DJI Fly según el firmware: revísalo en tu control.', sensor: [9.7, 7.3, 6.72, 4032, 3024] },
  { m: 'Mini 3 Pro', wp: true, android: true, onlyAndroid: true, how: 'Waypoints nativos en DJI Fly; misiones de mapeo con apps MSDK v5 (Dronelink, Litchi Pilot, Maven): solo Android.', sensor: [9.7, 7.3, 6.72, 4032, 3024] },
  { m: 'Mini 4K', wp: false, how: 'Sin SDK: no admite misiones. Fotos a mano.', sensor: [6.17, 4.55, 4.49, 4000, 3000] },
  { m: 'Mini 4 Pro', wp: true, android: true, onlyAndroid: true, how: 'Waypoints nativos en DJI Fly (RC 2 o RC-N2). Mapeo por cuadrícula con apps MSDK v5 (solo Android y con RC-N2).', sensor: [9.7, 7.3, 6.72, 4032, 3024] },
  { m: 'Mini 5 Pro', wp: true, how: 'Waypoints nativos en DJI Fly. Aún sin SDK: ni Dronelink ni Litchi lo manejan, así que la cuadrícula se arma con waypoints de DJI Fly o a mano.', sensor: [13.2, 8.8, 8.8, 8192, 6144] },
];

/**
 * Plan 3D: cuadrícula de ida y vuelta (cámara a −90°) + órbita alrededor del objeto (cámara a −30…−45°).
 * sensor [ancho mm, alto mm, focal mm, px ancho, px alto]; H altura (m); front/side traslapes (%); radius de la órbita (m).
 */
export function plan3D({ sensor = [9.7, 7.3, 6.72, 4032, 3024], H = 60, front = 80, side = 70, areaW = 100, areaH = 100, objH = 10, speedMs = 5 }) {
  const [sw, sh, f, pw] = sensor;
  const gsdCm = sw * H / (f * pw) * 100, fpW = sw * H / f, fpH = sh * H / f; // huella en el suelo (lado largo perpendicular al avance)
  const along = fpH * (1 - front / 100), across = fpW * (1 - side / 100);
  const lines = Math.ceil(areaW / across) + 1, perLine = Math.ceil(areaH / along) + 1, gridPhotos = lines * perLine;
  const gridLenM = lines * (areaH + 2 * along) + (lines - 1) * across;
  // órbita: radio para que el objeto quede en cuadro con la cámara inclinada; una foto cada 10° (36 fotos) o lo que dé el traslape
  const tilt = Math.max(20, Math.min(60, Math.atan2(H - objH / 2, Math.max(areaW, areaH) / 2) / D2R));
  const radius = Math.max(areaW, areaH) / 2 + 10, slant = Math.hypot(radius, H - objH / 2), fpOrb = sw * slant / f;
  const stepDeg = Math.min(15, Math.max(5, (fpOrb * (1 - front / 100)) / radius / D2R)), orbitPhotos = Math.ceil(360 / stepDeg);
  const orbitLenM = 2 * Math.PI * radius;
  const timeS = (gridLenM + orbitLenM) / speedMs + (gridPhotos + orbitPhotos) * 0.5;
  return { gsdCm, fpW, fpH, along, across, lines, perLine, gridPhotos, tiltDeg: -tilt, radius, stepDeg, orbitPhotos, orbitLenM, gridLenM, photos: gridPhotos + orbitPhotos, timeMin: timeS / 60, intervalS: along / speedMs, batteries: Math.ceil(timeS / 60 / 25) };
}

/** Puntos de la órbita (lat, lon, rumbo de la cámara hacia el centro) para dibujar o exportar. */
export function orbitPoints(lat, lon, radius, stepDeg) {
  const out = []; for (let a = 0; a < 360 - 1e-9; a += stepDeg) {
    const x = radius * Math.sin(a * D2R), y = radius * Math.cos(a * D2R);
    out.push({ lat: lat + y / 110574, lon: lon + x / (111320 * Math.cos(lat * D2R)), heading: (a + 180) % 360 });
  }
  return out;
}
