import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as D from '../js/drone.js';
import { telemetry, toTrackPoints, telemetryCSV, telemetryGPX, plan3D, orbitPoints, MINI } from '../js/telemetria.js';

const dir = new URL('./datos/dji/', import.meta.url).pathname;
// metadatos reales de 18 fotos de un DJI Phantom 3 (FC300S), dataset abierto «Brighton Beach» de OpenDroneMap (pierotofy)
const meta = JSON.parse(readFileSync(dir + 'brighton_meta.json', 'utf8'));
const hav = (a, b) => { const R = 6371008.8, r = Math.PI / 180, dp = (b.lat - a.lat) * r, dl = (b.lon - a.lon) * r; const h = Math.sin(dp / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dl / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };

test('Las fotos reales de DJI traen la telemetría (hora, GPS, altura, gimbal, rumbo de vuelo)', async () => {
  const f = new File([readFileSync(dir + 'DJI_0018.JPG')], 'DJI_0018.JPG');
  const m = await D.readMeta(f);
  assert.equal(m.device, 'dron'); assert.equal(m.model, 'FC300S');
  assert.ok(Math.abs(m.lat - 46.8426071) < 1e-6 && Math.abs(m.lon + 91.9945599) < 1e-6);
  assert.equal(m.relAlt, 39.8); assert.equal(m.pitch, -89.9); assert.equal(m.flightYaw, 46);
  assert.equal(new Date(m.t).toISOString(), '2016-06-23T16:31:59.000Z');
});

test('Telemetría del vuelo real: distancia, duración, alejamiento y ritmo de disparo (contra Haversine)', () => {
  const { pts, summary: s } = telemetry(meta);
  let L = 0; for (let i = 1; i < meta.length; i++) L += hav(meta[i - 1], meta[i]);
  const far = Math.max(...meta.map((p) => hav(meta[0], p)));
  assert.equal(pts.length, 18);
  assert.ok(Math.abs(s.distM - L) / L < 0.005, `distancia ${s.distM} vs ${L}`);
  assert.equal(s.durationS, 124);
  assert.ok(Math.abs(s.maxHomeM - far) < 0.5, `alejamiento ${s.maxHomeM} vs ${far}`);
  assert.equal(s.intervalS, 7); assert.equal(s.gaps.length, 0); assert.equal(s.altMax, 40.2); assert.equal(s.altMin, 39.8);
  assert.ok(Math.abs(pts[1].v - hav(meta[0], meta[1]) / 7) < 0.05, 'velocidad ' + pts[1].v);
  assert.equal(pts[0].hdg, 46); // rumbo de vuelo del XMP de DJI
  assert.equal(s.oblique, 0); assert.match(s.mode, /cenital/);
});

test('Fotos perdidas: un hueco de 3 disparos se detecta', () => {
  const cut = meta.filter((_, i) => i < 5 || i > 7);
  const { summary: s } = telemetry(cut);
  assert.equal(s.gaps.length, 1); assert.equal(s.gaps[0].lost, 3); assert.equal(s.lostPhotos, 3);
});

test('Lote de cada foto y oblicuas', () => {
  const c = meta[8], ring = [[c.lat - 3e-4, c.lon - 3e-4], [c.lat - 3e-4, c.lon + 3e-4], [c.lat + 3e-4, c.lon + 3e-4], [c.lat + 3e-4, c.lon - 3e-4]];
  const ph = meta.map((p, i) => ({ ...p, pitch: i % 3 === 0 ? -45 : -90 }));
  const { pts, summary: s } = telemetry(ph, [{ id: 'L1', name: 'Lote prueba', ring }]);
  const inside = meta.filter((p) => Math.abs(p.lat - c.lat) < 3e-4 && Math.abs(p.lon - c.lon) < 3e-4).length;
  assert.equal(s.byLot['Lote prueba'], inside); assert.ok(inside > 0);
  assert.equal(s.oblique, 6); assert.match(s.mode, /mixto/);
  assert.equal(pts.find((p) => p.lot).lotID, 'L1');
});

test('Recorrido, CSV y GPX desde la telemetría', () => {
  const { pts } = telemetry(meta);
  const tp = toTrackPoints(pts); assert.equal(tp.length, 18); assert.deepEqual(tp[0].slice(0, 1), [0]); assert.equal(tp.at(-1)[0], 124); assert.equal(tp[0][5], 1);
  const csv = telemetryCSV(pts).trim().split('\n'); assert.equal(csv.length, 19); assert.match(csv[1], /DJI_0018/);
  const gpx = telemetryGPX(pts); assert.equal((gpx.match(/<trkpt /g) || []).length, 18); assert.match(gpx, /<ele>198\.31<\/ele>/);
});

test('Plan 3D para DJI Mini 4 Pro a 60 m: GSD, huella, separación y órbita (cálculo a mano)', () => {
  const mini4 = MINI.find((m) => m.m === 'Mini 4 Pro');
  const p = plan3D({ sensor: mini4.sensor, H: 60, front: 80, side: 70, areaW: 100, areaH: 100, objH: 10 });
  // GSD = 9,7·60/(6,72·4032)·100 = 2,148 cm; huella 86,61 × 65,18 m; avance 13,04 m; entre líneas 25,98 m
  assert.ok(Math.abs(p.gsdCm - 2.148) < 0.002); assert.ok(Math.abs(p.fpW - 86.607) < 0.01); assert.ok(Math.abs(p.fpH - 65.179) < 0.01);
  assert.ok(Math.abs(p.along - 13.036) < 0.01); assert.ok(Math.abs(p.across - 25.982) < 0.01);
  assert.equal(p.lines, Math.ceil(100 / 25.982) + 1); assert.equal(p.perLine, Math.ceil(100 / 13.036) + 1);
  assert.ok(p.orbitPhotos >= 24 && p.orbitPhotos <= 72); assert.ok(p.tiltDeg < -20 && p.tiltDeg > -60);
  const o = orbitPoints(2.93, -75.28, p.radius, p.stepDeg); assert.equal(o.length, p.orbitPhotos);
  assert.ok(Math.abs(hav({ lat: 2.93, lon: -75.28 }, o[0]) - p.radius) / p.radius < 0.006); // esfera vs. elipsoide (0,56 %)
  assert.equal(o[0].heading, 180);
});
