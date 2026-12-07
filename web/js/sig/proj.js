// Sistemas de coordenadas para el SIG de Lumetra (sin librerías, funciona sin señal).
// Transversa de Mercator con la serie de Krüger de 6.º orden (Karney 2011): error < 1 mm a ±10° del meridiano.
// MAGNA-SIRGAS usa GRS80; su diferencia con WGS84 es < 0,1 mm en el elipsoide y se toma como el mismo datum.
// Datum Bogotá 1975 (Internacional 1924) → WGS84 con traslación geocéntrica EPSG:1125 (307, 304, −318 m; exactitud ≈ 6 m).

const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const GRS80 = { a: 6378137, f: 1 / 298.257222101 }, WGS84 = { a: 6378137, f: 1 / 298.257223563 }, INTL = { a: 6378388, f: 1 / 297 };

function krueger(ell) {
  const n = ell.f / (2 - ell.f), n2 = n * n, n3 = n2 * n, n4 = n3 * n, n5 = n4 * n, n6 = n5 * n;
  const A = ell.a / (1 + n) * (1 + n2 / 4 + n4 / 64 + n6 / 256);
  const al = [0, n / 2 - 2 * n2 / 3 + 5 * n3 / 16 + 41 * n4 / 180 - 127 * n5 / 288 + 7891 * n6 / 37800,
    13 * n2 / 48 - 3 * n3 / 5 + 557 * n4 / 1440 + 281 * n5 / 630 - 1983433 * n6 / 1935360,
    61 * n3 / 240 - 103 * n4 / 140 + 15061 * n5 / 26880 + 167603 * n6 / 181440,
    49561 * n4 / 161280 - 179 * n5 / 168 + 6601661 * n6 / 7257600,
    34729 * n5 / 80640 - 3418889 * n6 / 1995840,
    212378941 * n6 / 319334400];
  const be = [0, n / 2 - 2 * n2 / 3 + 37 * n3 / 96 - n4 / 360 - 81 * n5 / 512 + 96199 * n6 / 604800,
    n2 / 48 + n3 / 15 - 437 * n4 / 1440 + 46 * n5 / 105 - 1118711 * n6 / 3870720,
    17 * n3 / 480 - 37 * n4 / 840 - 209 * n5 / 4480 + 5569 * n6 / 90720,
    4397 * n4 / 161280 - 11 * n5 / 504 - 830251 * n6 / 7257600,
    4583 * n5 / 161280 - 108847 * n6 / 3991680,
    20648693 * n6 / 638668800];
  return { A, al, be, e: Math.sqrt(ell.f * (2 - ell.f)) };
}

function tmFactory(p) {
  const K = krueger(p.ell), { A, al, be, e } = K, k0 = p.k0, lon0 = p.lon0 * D2R;
  const fwdRaw = (phi, lam) => {
    const s = Math.sin(phi), t = Math.sinh(Math.atanh(s) - e * Math.atanh(e * s));
    const xi1 = Math.atan2(t, Math.cos(lam)), eta1 = Math.atanh(Math.sin(lam) / Math.sqrt(1 + t * t));
    let xi = xi1, eta = eta1;
    for (let j = 1; j <= 6; j++) { xi += al[j] * Math.sin(2 * j * xi1) * Math.cosh(2 * j * eta1); eta += al[j] * Math.cos(2 * j * xi1) * Math.sinh(2 * j * eta1); }
    return [eta, xi];
  };
  const xi0 = fwdRaw(p.lat0 * D2R, 0)[1];
  return {
    fwd(lon, lat) { const [eta, xi] = fwdRaw(lat * D2R, lon * D2R - lon0); return [p.FE + k0 * A * eta, p.FN + k0 * A * (xi - xi0)]; },
    inv(x, y) {
      const xi = (y - p.FN) / (k0 * A) + xi0, eta = (x - p.FE) / (k0 * A);
      let xi1 = xi, eta1 = eta;
      for (let j = 1; j <= 6; j++) { xi1 -= be[j] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta); eta1 -= be[j] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta); }
      const sh = Math.sinh(eta1), c = Math.cos(xi1), tp = Math.sin(xi1) / Math.sqrt(sh * sh + c * c);
      const lam = Math.atan2(sh, c), e2 = e * e;
      let tau = tp;
      for (let i = 0; i < 6; i++) {
        const sig = Math.sinh(e * Math.atanh(e * tau / Math.sqrt(1 + tau * tau)));
        const ti = tau * Math.sqrt(1 + sig * sig) - sig * Math.sqrt(1 + tau * tau);
        const d = (tp - ti) / Math.sqrt(1 + ti * ti) * (1 + (1 - e2) * tau * tau) / ((1 - e2) * Math.sqrt(1 + tau * tau));
        tau += d; if (Math.abs(d) < 1e-14) break;
      }
      return [(lam + lon0) * R2D, Math.atan(tau) * R2D];
    },
  };
}

// ---- cambio de datum (traslación geocéntrica) ----
function toECEF(lon, lat, h, ell) { const e2 = ell.f * (2 - ell.f), p = lat * D2R, l = lon * D2R, N = ell.a / Math.sqrt(1 - e2 * Math.sin(p) ** 2); return [(N + h) * Math.cos(p) * Math.cos(l), (N + h) * Math.cos(p) * Math.sin(l), (N * (1 - e2) + h) * Math.sin(p)]; }
function fromECEF(X, Y, Z, ell) {
  const e2 = ell.f * (2 - ell.f), lon = Math.atan2(Y, X), p = Math.hypot(X, Y);
  let lat = Math.atan2(Z, p * (1 - e2)), h = 0;
  for (let i = 0; i < 8; i++) { const N = ell.a / Math.sqrt(1 - e2 * Math.sin(lat) ** 2); h = p / Math.cos(lat) - N; lat = Math.atan2(Z, p * (1 - e2 * N / (N + h))); }
  return [lon * R2D, lat * R2D, h];
}
const shift = (ell, t) => ({
  toWGS(lon, lat) { const [X, Y, Z] = toECEF(lon, lat, 0, ell); const r = fromECEF(X + t[0], Y + t[1], Z + t[2], WGS84); return [r[0], r[1]]; },
  fromWGS(lon, lat) { const [X, Y, Z] = toECEF(lon, lat, 0, WGS84); const r = fromECEF(X - t[0], Y - t[1], Z - t[2], ell); return [r[0], r[1]]; },
});

// ---- catálogo ----
const MAGNA_LAT0 = 4.596200416666666, BOG_LAT0 = 4.599047222222222;
const geo = (code, name, datum) => ({ code, name, geographic: true, units: '°', datum });
const tm = (code, name, p, extra = {}) => ({ code, name, units: 'm', tm: p, ...extra });
const B75 = shift(INTL, [307, 304, -318]);

export const CRS = {};
const add = (c) => { CRS[c.code] = c; return c; };
add(geo(4326, 'WGS84 (lat/lon)'));
add(geo(4686, 'MAGNA-SIRGAS (lat/lon)'));
add(geo(4218, 'Bogotá 1975 (lat/lon)', B75));
add(tm(9377, 'MAGNA-SIRGAS Origen Nacional (CTM12)', { ell: GRS80, lat0: 4, lon0: -73, k0: 0.9992, FE: 5000000, FN: 2000000 }));
[[3114, 'Oeste-Oeste', -80], [3115, 'Oeste', -77], [3116, 'Bogotá', -74], [3117, 'Este Central', -71], [3118, 'Este-Este', -68]].forEach(([c, n, l]) =>
  add(tm(c, `MAGNA-SIRGAS Colombia ${n}`, { ell: GRS80, lat0: MAGNA_LAT0, lon0: l - 0.07750791666666667, k0: 1, FE: 1000000, FN: 1000000 })));
[[21896, 'Oeste', -77], [21897, 'Bogotá', -74], [21898, 'Este', -71], [21899, 'Este-Este', -68]].forEach(([c, n, l]) =>
  add(tm(c, `Bogotá 1975 Colombia ${n}`, { ell: INTL, lat0: BOG_LAT0, lon0: l - 0.08091666666666667, k0: 1, FE: 1000000, FN: 1000000 }, { datum: B75 })));
[17, 18, 19].forEach((z) => add(tm(32600 + z, `WGS84 UTM ${z}N`, { ell: WGS84, lat0: 0, lon0: -183 + 6 * z, k0: 0.9996, FE: 500000, FN: 0 })));
[17, 18, 19].forEach((z) => add(tm(32700 + z, `WGS84 UTM ${z}S`, { ell: WGS84, lat0: 0, lon0: -183 + 6 * z, k0: 0.9996, FE: 500000, FN: 10000000 })));
add({ code: 3857, name: 'Web Mercator (Google/OSM)', units: 'm', merc: true });

const impl = new Map();
function engine(code) {
  if (impl.has(code)) return impl.get(code);
  const c = CRS[code]; if (!c) throw new Error('Sistema de coordenadas no soportado: EPSG ' + code);
  let fwd, inv; // fwd: lon/lat WGS84 → x/y; inv: x/y → lon/lat WGS84
  const d = c.datum;
  if (c.geographic) { fwd = d ? (lo, la) => d.fromWGS(lo, la) : (lo, la) => [lo, la]; inv = d ? (x, y) => d.toWGS(x, y) : (x, y) => [x, y]; }
  else if (c.merc) {
    const R = 6378137;
    fwd = (lo, la) => [R * lo * D2R, R * Math.log(Math.tan(Math.PI / 4 + Math.max(-85.0511, Math.min(85.0511, la)) * D2R / 2))];
    inv = (x, y) => [x / R * R2D, (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * R2D];
  } else {
    const t = tmFactory(c.tm);
    fwd = d ? (lo, la) => { const [a, b] = d.fromWGS(lo, la); return t.fwd(a, b); } : t.fwd;
    inv = d ? (x, y) => { const [a, b] = t.inv(x, y); return d.toWGS(a, b); } : t.inv;
  }
  const e = { fwd, inv }; impl.set(code, e); return e;
}

/** [x, y] de un CRS a otro (EPSG). Para lat/lon el orden es [lon, lat]. */
export function transform(x, y, from, to) {
  if (from === to) return [x, y];
  const [lo, la] = engine(from).inv(x, y);
  return engine(to).fwd(lo, la);
}
export const toWGS = (x, y, from) => engine(from).inv(x, y);
export const fromWGS = (lon, lat, to) => engine(to).fwd(lon, lat);
export const crsName = (code) => (CRS[code] ? `EPSG:${code} · ${CRS[code].name}` : `EPSG:${code}`);
export const isGeographic = (code) => !!CRS[code]?.geographic;

/** Transforma todas las coordenadas de una geometría GeoJSON (devuelve copia). */
export function transformGeom(g, from, to) {
  if (!g || from === to) return g;
  const f = (c) => (typeof c[0] === 'number' ? [...transform(c[0], c[1], from, to), ...c.slice(2)] : c.map(f));
  if (g.type === 'GeometryCollection') return { ...g, geometries: g.geometries.map((x) => transformGeom(x, from, to)) };
  return { ...g, coordinates: f(g.coordinates) };
}

/** CRS métrico recomendado para un punto lon/lat: Origen Nacional dentro de Colombia, si no UTM. */
export function metricCRS(lon, lat) {
  if (lon > -82 && lon < -66 && lat > -4.5 && lat < 13.5) return 9377;
  const z = Math.max(17, Math.min(19, Math.floor((lon + 180) / 6) + 1));
  if (Math.floor((lon + 180) / 6) + 1 === z) return lat >= 0 ? 32600 + z : 32700 + z;
  return 3857;
}

/** Adivina el CRS de coordenadas sueltas (CSV, puntos tipeados). */
export function guessCRS(x, y) {
  if (Math.abs(x) <= 180 && Math.abs(y) <= 90) return 4326;
  if (x > 3.8e6 && x < 6.2e6 && y > 0.9e6 && y < 3.2e6) return 9377;
  if (x > 0.2e6 && x < 1.9e6 && y > 0.3e6 && y < 2.1e6) return 3116;
  if (x > 1.6e5 && x < 8.4e5 && y >= 0 && y < 1.5e6) return 32618;
  return 4326;
}

// ---- WKT (.prj) ----
const ESRI_GEO = { GRS80: 'GEOGCS["GCS_MAGNA",DATUM["D_MAGNA",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]', WGS84: 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]', INTL: 'GEOGCS["GCS_Bogota",DATUM["D_Bogota",SPHEROID["International_1924",6378388.0,297.0]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]' };
const geoWkt = (ell) => (ell === GRS80 ? ESRI_GEO.GRS80 : ell === INTL ? ESRI_GEO.INTL : ESRI_GEO.WGS84);
/** WKT estilo ESRI para el .prj del Shapefile. */
export function prjWKT(code) {
  const c = CRS[code];
  if (!c || code === 4326) return ESRI_GEO.WGS84;
  if (code === 4686) return ESRI_GEO.GRS80;
  if (code === 4218) return ESRI_GEO.INTL;
  if (c.merc) return 'PROJCS["WGS_1984_Web_Mercator_Auxiliary_Sphere",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Mercator_Auxiliary_Sphere"],PARAMETER["False_Easting",0.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",0.0],PARAMETER["Standard_Parallel_1",0.0],PARAMETER["Auxiliary_Sphere_Type",0.0],UNIT["Meter",1.0]]';
  const p = c.tm, nm = c.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w]+/g, '_');
  return `PROJCS["${nm}",${geoWkt(p.ell)},PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",${p.FE.toFixed(1)}],PARAMETER["False_Northing",${p.FN.toFixed(1)}],PARAMETER["Central_Meridian",${p.lon0}],PARAMETER["Scale_Factor",${p.k0}],PARAMETER["Latitude_Of_Origin",${p.lat0}],UNIT["Meter",1.0]]`;
}

let customN = 0;
/** Lee un WKT (.prj, GeoPackage, GeoTIFF) y devuelve el código EPSG; si no está en el catálogo pero es TM, lo registra. */
export function parseWKT(wkt) {
  if (!wkt) return null;
  const w = String(wkt);
  const auth = [...w.matchAll(/(?:AUTHORITY|ID)\["EPSG",\s*"?(\d+)"?\]/gi)].map((m) => +m[1]);
  const last = auth.at(-1); // la autoridad del sistema completo va al final
  if (last && CRS[last]) return last;
  const up = w.toUpperCase(), par = (n) => { const m = w.match(new RegExp(`PARAMETER\\["${n}",\\s*(-?[\\d.eE+-]+)\\]`, 'i')); return m ? +m[1] : null; };
  const sph = w.match(/SPHEROID\["[^"]*",\s*([\d.]+),\s*([\d.]+)/i), ell = sph ? (Math.abs(+sph[1] - 6378388) < 1 ? INTL : Math.abs(+sph[2] - 298.257222101) < 1e-6 ? GRS80 : WGS84) : WGS84;
  const isB = ell === INTL || /BOGOTA/.test(up) && !/MAGNA/.test(up);
  if (!/PROJCS|PROJCRS/.test(up)) return isB ? 4218 : /MAGNA/.test(up) ? 4686 : 4326;
  if (/MERCATOR_AUXILIARY|PSEUDO|WEB_MERCATOR|POPULAR VISUALISATION/.test(up)) return 3857;
  if (!/TRANSVERSE/.test(up)) return null;
  const p = { lat0: par('latitude_of_origin') ?? 0, lon0: par('central_meridian') ?? 0, k0: par('scale_factor') ?? 1, FE: par('false_easting') ?? 0, FN: par('false_northing') ?? 0 };
  for (const c of Object.values(CRS)) {
    const t = c.tm; if (!t) continue;
    if (Math.abs(t.lat0 - p.lat0) < 1e-6 && Math.abs(t.lon0 - p.lon0) < 1e-6 && Math.abs(t.k0 - p.k0) < 1e-9 && Math.abs(t.FE - p.FE) < 0.01 && Math.abs(t.FN - p.FN) < 0.01 && (t.ell === INTL) === (ell === INTL)) return c.code;
  }
  const code = 990000 + ++customN;
  add(tm(code, (w.match(/PROJCR?S\["([^"]+)"/i)?.[1] || 'Transversa de Mercator').replace(/_/g, ' '), { ell, ...p }, ell === INTL ? { datum: B75 } : {}));
  return code;
}

/** Lista para selectores: [[código, nombre]]. */
export const crsOptions = (all = true) => Object.values(CRS).filter((c) => all || c.code < 990000).map((c) => [c.code, crsName(c.code)]);

/** Factor de escala de la proyección en un punto (para reducir distancias de cuadrícula a terreno). */
export function scaleFactor(lon, lat, code) {
  const c = CRS[code]; if (!c?.tm) return 1;
  const d = 1e-5, [x1, y1] = fromWGS(lon, lat, code), [x2, y2] = fromWGS(lon + d, lat, code);
  const ground = geodesic(lon, lat, lon + d, lat).dist;
  return Math.hypot(x2 - x1, y2 - y1) / ground;
}

// ---- geodesia (Vincenty, elipsoide WGS84) ----
/** Distancia (m) y azimut (°) entre dos puntos lon/lat sobre el elipsoide WGS84 (Vincenty 1975). */
export function geodesic(lon1, lat1, lon2, lat2) {
  const { a, f } = WGS84, b = a * (1 - f), L = (lon2 - lon1) * D2R;
  const U1 = Math.atan((1 - f) * Math.tan(lat1 * D2R)), U2 = Math.atan((1 - f) * Math.tan(lat2 * D2R));
  const sU1 = Math.sin(U1), cU1 = Math.cos(U1), sU2 = Math.sin(U2), cU2 = Math.cos(U2);
  let lam = L, it = 0, sS, cS, sig, sA, c2A, c2Sm, lamP;
  do {
    const sl = Math.sin(lam), cl = Math.cos(lam);
    sS = Math.sqrt((cU2 * sl) ** 2 + (cU1 * sU2 - sU1 * cU2 * cl) ** 2);
    if (sS === 0) return { dist: 0, az: 0 };
    cS = sU1 * sU2 + cU1 * cU2 * cl; sig = Math.atan2(sS, cS);
    sA = cU1 * cU2 * sl / sS; c2A = 1 - sA * sA; c2Sm = c2A ? cS - 2 * sU1 * sU2 / c2A : 0;
    const C = f / 16 * c2A * (4 + f * (4 - 3 * c2A));
    lamP = lam; lam = L + (1 - C) * f * sA * (sig + C * sS * (c2Sm + C * cS * (-1 + 2 * c2Sm * c2Sm)));
  } while (Math.abs(lam - lamP) > 1e-12 && ++it < 200);
  const u2 = c2A * (a * a - b * b) / (b * b), A = 1 + u2 / 16384 * (4096 + u2 * (-768 + u2 * (320 - 175 * u2))), B = u2 / 1024 * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
  const dS = B * sS * (c2Sm + B / 4 * (cS * (-1 + 2 * c2Sm * c2Sm) - B / 6 * c2Sm * (-3 + 4 * sS * sS) * (-3 + 4 * c2Sm * c2Sm)));
  const az = Math.atan2(cU2 * Math.sin(lam), cU1 * sU2 - sU1 * cU2 * Math.cos(lam)) * R2D;
  return { dist: b * A * (sig - dS), az: (az + 360) % 360 };
}

/** Proyección azimutal equivalente de Lambert sobre el elipsoide (Snyder 1987, ec. 24-xx): áreas exactas. */
export function laea(lon0, lat0) {
  const { a, f } = WGS84, e2 = f * (2 - f), e = Math.sqrt(e2);
  const q = (s) => (1 - e2) * (s / (1 - e2 * s * s) - Math.log((1 - e * s) / (1 + e * s)) / (2 * e));
  const qp = q(1), Rq = a * Math.sqrt(qp / 2), p0 = lat0 * D2R, b1 = Math.asin(q(Math.sin(p0)) / qp);
  const m1 = Math.cos(p0) / Math.sqrt(1 - e2 * Math.sin(p0) ** 2), D = a * m1 / (Rq * Math.cos(b1));
  return (lon, lat) => {
    const b = Math.asin(q(Math.sin(lat * D2R)) / qp), dl = (lon - lon0) * D2R;
    const B = Rq * Math.sqrt(2 / (1 + Math.sin(b1) * Math.sin(b) + Math.cos(b1) * Math.cos(b) * Math.cos(dl)));
    return [B * D * Math.cos(b) * Math.sin(dl), B / D * (Math.cos(b1) * Math.sin(b) - Math.sin(b1) * Math.cos(b) * Math.cos(dl))];
  };
}
