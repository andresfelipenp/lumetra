// Pruebas del SIG (web/js/sig/*). Correr: node --test web/tests/*.test.mjs
// Valores de referencia: pyproj 3 / PROJ 9 (EPSG 9377, 3116, 21897 con EPSG:1125) y pyproj.Geod (GRS80).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as PJ from '../js/sig/proj.js';
import * as GE from '../js/sig/geo.js';
import * as AN from '../js/sig/analysis.js';
import * as FM from '../js/sig/formats.js';
import * as TF from '../js/sig/geotiff.js';
import * as C from '../js/civil.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} esperado ${b} ± ${tol}, obtenido ${a}`);
const PTS = [[-75.2819, 2.9273], [-74.08, 4.6], [-69.94, -4.2]];
const REF = {
  9377: [[4746445.1144, 1881735.4426], [4880248.4541, 2066385.7615], [5339617.9998, 1093336.0880]],
  3116: [[866091.5870, 815526.3218], [999723.4702, 1000420.1638], [1459754.7409, 26129.8586]],
  // Bogotá 1975 con la transformación general EPSG:1125 (Helmert 307, 304, −318), la que usa Lumetra.
  // Las regionales (EPSG:15715…) difieren hasta ~15 m: para trabajo fino usar MAGNA-SIRGAS.
  21897: [[866091.4719, 815525.3836], [999723.1081, 1000420.2047], [1459760.3365, 26122.2980]],
};

test('Proyecciones MAGNA-SIRGAS, Bogotá 1975: igual a PROJ con error < 1 cm', () => {
  for (const code of [9377, 3116, 21897]) PTS.forEach(([lon, lat], i) => {
    const [x, y] = PJ.fromWGS(lon, lat, code);
    near(x, REF[code][i][0], 0.01, `E ${code}`); near(y, REF[code][i][1], 0.01, `N ${code}`);
    const [lo, la] = PJ.toWGS(x, y, code); near(lo, lon, 1e-7, 'inversa'); near(la, lat, 1e-7, 'inversa'); // 1e-7° ≈ 1 cm
  });
});

test('Origen Nacional del SIG coincide con el de obra civil (civil.js)', () => {
  PTS.forEach(([lon, lat]) => { const [x, y] = PJ.fromWGS(lon, lat, 9377), o = C.toOrigenNacional(lat, lon); near(x, o.x, 0.01); near(y, o.y, 0.01); });
});

test('Distancia geodésica (Vincenty) y área de polígono = pyproj.Geod', () => {
  near(PJ.geodesic(-75.2819, 2.9273, -74.08, 4.6).dist, 228112.9105, 0.01, 'distancia');
  const g = { type: 'Polygon', coordinates: [[[-75.30, 2.93], [-75.28, 2.93], [-75.28, 2.95], [-75.30, 2.95], [-75.30, 2.93]]] };
  const m = GE.measureGeom(g);
  near(m.area, 4917321.54, 5, 'área m²'); near(m.perimeter, 8870.05, 0.05, 'perímetro');
});

test('WKT .prj: escribe y vuelve a leer la misma proyección', () => {
  for (const code of [9377, 3116]) {
    const c = PJ.parseWKT(PJ.prjWKT(code)), [x, y] = PJ.fromWGS(-75.28, 2.93, c);
    const [x0, y0] = PJ.fromWGS(-75.28, 2.93, code); near(x, x0, 0.001); near(y, y0, 0.001);
  }
});

test('Geoprocesos: buffer de 100 m, intersección y unión de cuadrados', () => {
  const pt = { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [-75.29, 2.94] } };
  const b = GE.buffer([pt], 100)[0];
  near(GE.measureGeom(b.geometry).area, Math.PI * 100 ** 2, Math.PI * 100 ** 2 * 0.01, 'círculo');
  const sq = (x0, y0, d) => ({ type: 'Feature', properties: { n: x0 }, geometry: { type: 'Polygon', coordinates: [[[x0, y0], [x0 + d, y0], [x0 + d, y0 + d], [x0, y0 + d], [x0, y0]]] } });
  const A = [sq(-75.30, 2.93, 0.02)], B = [sq(-75.29, 2.94, 0.02)];
  const aA = GE.measureGeom(A[0].geometry).area;
  const ai = GE.intersect(A, B).reduce((s, f) => s + GE.measureGeom(f.geometry).area, 0);
  near(ai / aA, 0.25, 0.002, 'intersección = 1/4');
  const au = GE.union(A, B).reduce((s, f) => s + GE.measureGeom(f.geometry).area, 0);
  near(au / aA, 1.75, 0.003, 'unión = 7/4');
});

test('Expresiones de la calculadora de campos (seguras)', () => {
  const ev = AN.featureEvaluator('si([ph] < 5.5 y [al] > 1, "encalar", "no")');
  assert.equal(ev({ properties: { ph: 5.1, al: 1.4 }, geometry: null }, 0), 'encalar');
  assert.equal(ev({ properties: { ph: 6.0, al: 0.2 }, geometry: null }, 0), 'no');
  assert.throws(() => AN.compile('constructor.constructor("return process")()'));
});

test('IDW respeta los datos y pendiente de un plano = atan(0,1) = 5,71°', () => {
  const fs = [[0, 0, 10], [100, 0, 20], [0, 100, 30], [100, 100, 40]].map(([x, y, v]) => { const [lo, la] = PJ.toWGS(4746000 + x, 1881000 + y, 9377); return { type: 'Feature', properties: { v }, geometry: { type: 'Point', coordinates: [lo, la] } }; });
  const { raster: r, cv } = AN.idw(fs, 'v', { cell: 10, power: 2 }); assert.equal(cv.n, 4);
  const vals = [...r.bands[0]].filter(Number.isFinite);
  assert.ok(Math.min(...vals) >= 10 - 1e-6 && Math.max(...vals) <= 40 + 1e-6, 'IDW dentro del rango');
  const dem = AN.newRaster(50, 50, 4746000, 1882000, 5, 5, 9377);
  for (let i = 0; i < 50; i++) for (let j = 0; j < 50; j++) dem.bands[0][i * 50 + j] = 0.1 * j * 5;
  const s = AN.terrain(dem, 'slope'); near(s.bands[0][25 * 50 + 25], Math.atan(0.1) * 180 / Math.PI, 0.01, 'pendiente');
});

test('GeoTIFF: escribe float32 comprimido y lo lee igual, con georreferencia', async () => {
  const r = AN.newRaster(37, 23, 4746000, 1882000, 2.5, -2.5, 9377);
  for (let i = 0; i < r.bands[0].length; i++) r.bands[0][i] = i % 11 === 0 ? NaN : Math.sin(i) * 100;
  const b = await TF.readGeoTIFF(await (await TF.writeGeoTIFF(r)).arrayBuffer());
  assert.equal(b.w, 37); assert.equal(b.h, 23); assert.equal(b.crs, 9377); near(b.ox, 4746000, 1e-6); near(b.px, 2.5, 1e-9);
  for (let i = 0; i < r.bands[0].length; i++) { const a = r.bands[0][i], c = b.bands[0][i]; if (Number.isNaN(a)) assert.ok(!Number.isFinite(c)); else near(c, a, 1e-4); }
});

test('Shapefile en Origen Nacional y CSV: ida y vuelta; KML bien formado', async () => {
  const f = { type: 'Feature', properties: { nombre: 'Páramo ñ', clase: 3 }, geometry: { type: 'Polygon', coordinates: [[[-75.30, 2.93], [-75.28, 2.93], [-75.28, 2.95], [-75.30, 2.93]]] } };
  const fields = FM.inferFields([f]);
  const files = FM.writeShapefile('zonas', [f], fields, 9377);
  const obj = {}; for (const [n, d] of files) obj[n] = typeof d === 'string' ? new TextEncoder().encode(d) : new Uint8Array(d);
  const L = FM.readShapefiles(obj)[0];
  assert.equal(L.features[0].properties.nombre, 'Páramo ñ'); assert.equal(L.features[0].properties.clase, 3);
  near(GE.measureGeom(L.features[0].geometry).area, GE.measureGeom(f.geometry).area, 0.5, 'área tras SHP 9377');
  const pts = [{ type: 'Feature', properties: { id: 1, ph: 5.4 }, geometry: { type: 'Point', coordinates: [-75.29, 2.94] } }];
  const csv = FM.writeCSV(pts, FM.inferFields(pts), 9377), back = FM.readCSV(csv, { ...FM.sniffCSV(csv), crs: 9377 });
  const c0 = (back.features || back)[0].geometry.coordinates; near(c0[0], -75.29, 1e-7); near(c0[1], 2.94, 1e-7);
  // KML usa DOMParser (solo navegador): se prueba en la batería Playwright.
  assert.match(FM.writeKML('z', [f], { labelField: 'nombre' }), /<coordinates>-75\.3,2\.93/);
});
