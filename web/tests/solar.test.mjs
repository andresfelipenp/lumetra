import test from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../js/solar.js';

const near = (a, b, tol, m = '') => assert.ok(Math.abs(a - b) <= tol, `${m} ${a} vs ${b} (±${tol})`);

test('declinación: equinoccio ≈ 0°, solsticio ≈ 23,44°', () => {
  near(S.sunPosition(Date.parse('2026-03-20T14:46Z'), 0, 0).dec, 0, 0.05, 'equinoccio');
  near(S.sunPosition(Date.parse('2026-06-21T08:24Z'), 0, 0).dec, 23.44, 0.02, 'solsticio jun');
  near(S.sunPosition(Date.parse('2026-12-21T20:50Z'), 0, 0).dec, -23.44, 0.02, 'solsticio dic');
});
test('ecuación del tiempo: +16,4 min el 3 nov, −14,2 min el 11 feb', () => {
  near(S.sunPosition(Date.parse('2026-11-03T12:00Z'), 0, 0).eqt, 16.4, 0.2);
  near(S.sunPosition(Date.parse('2026-02-11T12:00Z'), 0, 0).eqt, -14.2, 0.2);
});
test('Neiva, equinoccio: al mediodía el sol a 90 − 2,93° y el día dura ~12,1 h', () => {
  const t = S.sunTimes(Date.parse('2026-03-20T17:00Z'), 2.9273, -75.2819);
  near(t.noonAlt, 90 - 2.9273, 0.3, 'altura mediodía');
  near(t.dayH, 12.12, 0.05, 'duración del día (con refracción)');
  const noonLocal = new Date(t.noon - 5 * 36e5); // Bogotá UTC−5: 12:00 + 4·(75,28−75) min − EoT(−7,5) ≈ 12:08,6
  near(noonLocal.getUTCHours() * 60 + noonLocal.getUTCMinutes(), 12 * 60 + 8.6, 1.5, 'mediodía solar');
});
test('Neiva, 7 dic: mediodía 11:52 y día de 11,96 h (cos H con δ −22,6°); sol por el sur', () => {
  const t = S.sunTimes(Date.parse('2026-12-07T17:00Z'), 2.9273, -75.2819), nl = new Date(t.noon - 5 * 36e5);
  near(nl.getUTCHours() * 60 + nl.getUTCMinutes(), 11 * 60 + 52.5, 1.5, 'mediodía');
  near(t.dayH, 11.96, 0.03, 'día');
  const p = S.sunPosition(t.noon, 2.9273, -75.2819);
  near(p.az, 180, 1, 'azimut al mediodía'); near(p.alt, 90 - 2.9273 - 22.6, 0.4, 'altura (dec −22,6°)');
  const m = S.sunPosition(t.rise + 36e5, 2.9273, -75.2819); assert.ok(m.az > 100 && m.az < 125, 'mañana por el ESE ' + m.az);
});
test('Ra de FAO-56 (ej. 8: 20° S, 3 sep → 32,2 MJ/m²/día)', () => {
  near(S.raDaily(Date.parse('2026-09-03T12:00Z'), -20), 32.2, 0.2);
});
test('sombras: un muro de 10 m al oriente da sombra en la mañana y no en la tarde', () => {
  const w = 40, h = 20, Z = new Float32Array(w * h).fill(100);
  for (let i = 0; i < h; i++) Z[i * w + 30] = 110; // muro norte–sur en la columna 30, celdas de 1 m
  const am = S.shadowMask(Z, w, h, 1, 1, 90, 30); // sol al oriente a 30°: sombra de 10/tan30 = 17,3 m hacia el occidente
  assert.equal(am[10 * w + 25], 1); assert.equal(am[10 * w + 14], 1); assert.equal(am[10 * w + 11], 0); assert.equal(am[10 * w + 35], 0);
  const pm = S.shadowMask(Z, w, h, 1, 1, 270, 30);
  assert.equal(pm[10 * w + 25], 0); assert.equal(pm[10 * w + 35], 1);
  const flat = S.sunHours(new Float32Array(100).fill(5), 10, 10, 30, 30, Date.parse('2026-12-07T17:00Z'), 2.93, -75.28);
  near(flat.H[55], flat.possible, 1e-3); near(flat.possible, 11.9, 0.4);
});
test('ladera norte en Colombia en diciembre: autosombra cuando el sol está bajo por el sur', () => {
  const w = 10, h = 10, Z = new Float32Array(w * h); for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) Z[i * w + j] = 100 + 2 * i; // sube hacia el sur → cara al norte, pendiente 2 m/m (63°)
  const m = S.shadowMask(Z, w, h, 1, 1, 180, 40); assert.equal(m[55], 2);
  const m2 = S.shadowMask(Z, w, h, 1, 1, 0, 40); assert.equal(m2[55], 0);
});
test('rosa de vientos: dominante del E, calmas y resultante', () => {
  const dir = [], vel = [];
  for (let k = 0; k < 70; k++) { dir.push(90 + (k % 5) - 2); vel.push(3 + (k % 4)); }
  for (let k = 0; k < 20; k++) { dir.push(270); vel.push(1.5); }
  for (let k = 0; k < 10; k++) { dir.push(0); vel.push(0.2); }
  const r = S.windRose(dir, vel);
  assert.equal(r.n, 100); near(r.calmPct, 10, 1e-9); assert.equal(S.RUMBOS[r.prevail], 'E'); near(r.tot[r.prevail], 70, 1e-9); near(r.tot[12], 20, 1e-9);
  near(r.resultant, 90, 3); near(r.tot.reduce((a, b) => a + b, 0) + r.calmPct, 100, 1e-9);
  assert.equal(S.rumbo(350), 'N'); assert.equal(S.rumbo(200), 'SSO'); near(S.barrierBearing(90), 0, 1e-9); near(S.barrierBearing(45), 135, 1e-9);
});
test('entorno OSM: lo más cercano de cada tipo y GeoJSON', () => {
  const c = [2.93, -75.28], m = (dm) => dm / 111320, ma = (dm) => dm / 110574;
  const els = [
    { type: 'way', id: 1, tags: { highway: 'track' }, geometry: [{ lat: 2.93 + ma(200), lon: -75.29 }, { lat: 2.93 + ma(200), lon: -75.27 }] },
    { type: 'way', id: 2, tags: { highway: 'primary', name: 'Vía Neiva' }, geometry: [{ lat: 2.93 - ma(1500), lon: -75.29 }, { lat: 2.93 - ma(1500), lon: -75.27 }] },
    { type: 'way', id: 3, tags: { waterway: 'stream', name: 'Qda. La Toma' }, geometry: [{ lat: 2.92, lon: -75.28 + m(350) }, { lat: 2.94, lon: -75.28 + m(350) }] },
    { type: 'node', id: 4, lat: 2.93, lon: -75.28 + m(3000), tags: { place: 'village', name: 'Fortalecillas' } },
    { type: 'way', id: 5, tags: { building: 'yes' }, geometry: [{ lat: 2.9301, lon: -75.2801 }, { lat: 2.9302, lon: -75.2801 }, { lat: 2.9302, lon: -75.2802 }, { lat: 2.9301, lon: -75.2801 }] },
    { type: 'way', id: 6, tags: { foo: 'x' }, geometry: [{ lat: 1, lon: 1 }] },
    { type: 'way', id: 7, tags: { building: 'house' }, center: { lat: 2.931, lon: -75.281 } },
  ];
  const s = S.osmSummary(els, c);
  near(s.via.d, 200, 2); assert.equal(s.via.label, 'Carreteable / trocha'); near(s.viaPav.d, 1500, 5); assert.equal(s.viaPav.name, 'Vía Neiva');
  near(s.agua.d, 350, 3); assert.equal(s.agua.label, 'Quebrada'); near(s.poblado.d, 3000, 20); assert.equal(s.nConstr, 2); near(s.kmVias, 2 * 0.02 * 111.32 * Math.cos(2.93 * Math.PI / 180), 0.05);
  const g = S.osmGeoJSON(s.feats); assert.equal(g.features.length, 6); assert.equal(g.features.find((f) => f.properties.capa === 'construcciones').geometry.type, 'Polygon');
  assert.match(S.overpassQuery([2.9, -75.3, 2.95, -75.25]), /highway.*2\.90000,-75\.30000,2\.95000,-75\.25000/); assert.match(S.overpassQuery([2.9, -75.3, 2.95, -75.25]), /building.*out center/);
});
