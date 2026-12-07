// Pruebas de lectura de archivos de dron (node --test web/tests/*.test.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../js/drone.js';

test('XMP de DJI: lee alturas, gimbal y RTK (incluye la errata GpsLongtitude)', () => {
  const x = D.parseXmpAll('<rdf:Description drone-dji:GpsLatitude="2.93" drone-dji:GpsLongtitude="-75.28" drone-dji:RelativeAltitude="+60.10" drone-dji:GimbalPitchDegree="-89.9" drone-dji:RtkFlag="50"><Camera:BandName><rdf:Seq><rdf:li>NIR</rdf:li></rdf:Seq></Camera:BandName></rdf:Description>');
  assert.equal(x['drone-dji:GpsLongtitude'], -75.28);
  assert.equal(x['drone-dji:RelativeAltitude'], 60.1);
  assert.equal(x['drone-dji:RtkFlag'], 50);
  assert.equal(x['Camera:BandName'], 'NIR');
});

test('MRK: posición, altura elipsoidal, calidad y hora UTC', () => {
  const r = D.parseMRK('1\t466417.231147\t[2138]\t    13,N\t    -6,E\t   164,V\t22.38917419,Lat\t114.03997211,Lon\t71.758,Ellh\t0.007537, 0.005843, 0.017312\t50,Q\n');
  assert.equal(r.length, 1);
  assert.equal(r[0].lat, 22.38917419); assert.equal(r[0].lon, 114.03997211); assert.equal(r[0].ellh, 71.758); assert.equal(r[0].q, 50);
  assert.deepEqual(r[0].std, [0.007537, 0.005843, 0.017312]);
  // semana GPS 2138, segundo 466417 → 2021-01-01 09:33:19 UTC (18 s de salto)
  assert.equal(new Date(r[0].utc).toISOString().slice(0, 19), '2021-01-01T09:33:19');
});

test('SRT de DJI: formato nuevo y antiguo', () => {
  const a = D.parseSRT('1\n00:00:00,000 --> 00:00:01,000\n2026-12-05 10:50:00.000\n[latitude: 2.930000] [longitude: -75.280000] [rel_alt: 50.000 abs_alt: 550.000] [gb_yaw: 12.0 gb_pitch: -90.0 gb_roll: 0.0] [focal_len: 24.00]\n\n');
  assert.equal(a[0].lat, 2.93); assert.equal(a[0].relAlt, 50); assert.equal(a[0].pitch, -90); assert.equal(a[0].f35, 24);
  const b = D.parseSRT('1\n00:00:01,000 --> 00:00:02,000\nHOME(-75.2800,2.9300) 2019.06.01 10:00:00\nGPS(-75.2810,2.9310,19) BAROMETER:45.6\n\n');
  assert.equal(b[0].lon, -75.281); assert.equal(b[0].lat, 2.931);
});

test('GSD y huella: 60 m con 24 mm equivalente, foto 4000 px → 2,16 cm/px', () => {
  const m = { relAlt: 60, width: 4000, height: 3000, f35: 24, lat: 2.93, lon: -75.28, yaw: 0, nadir: true };
  // diagonal 2·atan(43,27/48) = 84,0°; horizontal 4:3: tan(h/2) = tan(42°)·0,8 → h = 71,6°
  const hf = D.hfov(m);
  assert.ok(Math.abs(hf - 71.6) < 0.1, 'HFOV ' + hf);
  const g = D.gsdCm(m); // 2·60·tan(35,8°)/4000·100 = 2,16 cm
  assert.ok(Math.abs(g - 2 * 60 * Math.tan(hf / 2 * Math.PI / 180) / 4000 * 100) < 1e-9);
  assert.ok(Math.abs(g - 2.16) < 0.01, 'GSD ' + g);
  const fp = D.footprint(m); assert.equal(fp.length, 4);
});

test('Orden: separa por equipo y por pausa, ordena por hora y calcula traslape', () => {
  const base = Date.UTC(2026, 11, 5, 15, 0, 0), ph = [];
  for (let line = 0; line < 3; line++) for (let k = 0; k < 6; k++) {
    const n = line % 2 ? 5 - k : k;
    ph.push({ name: `DJI_${ph.length + 1}.JPG`, size: 1, seq: ph.length + 1, device: 'dron', make: 'DJI', model: 'FC', serial: 'A', kind: 'rgb', width: 4000, height: 3000, f35: 24, relAlt: 60, nadir: true, pitch: -90,
      lat: 2.93 + (n * 15) / 110574, lon: -75.28 + (line * 25) / 111200, t: base + ph.length * 3000 });
  }
  const late = { ...ph[0], name: 'DJI_99.JPG', t: base + 30 * 60000 };
  const phone = { name: 'IMG_1.jpg', size: 2, device: 'celular', make: 'Apple', model: 'iPhone', kind: 'rgb', t: base, seq: 0 };
  const fl = D.organize([...ph].reverse().concat([late, phone]));
  assert.equal(fl.length, 3);
  const big = fl.find((f) => f.photos.length === 18);
  assert.deepEqual(big.photos.map((p) => p.seq), ph.map((p) => p.seq));
  // huella W = 2·60·tan(35,8°) = 86,4 m y H = 0,75·W = 64,8 m; avance 15 m → 76,9 %; pasadas a 25 m → 71,1 %
  assert.ok(Math.abs(big.overlapFront - 76.9) < 0.5, 'frontal ' + big.overlapFront);
  assert.ok(Math.abs(big.overlapSide - 71.1) < 0.5, 'lateral ' + big.overlapSide);
});

test('geo.txt y gcp_list.txt en el formato de OpenDroneMap', () => {
  const g = D.geoTxt([{ name: 'a.JPG', lat: 2.93, lon: -75.28, absAlt: 560.1, yaw: 10, pitch: -90, roll: 0, posSource: 'MRK (Q 50)', rtkStd: [0.01, 0.012, 0.02] }]);
  assert.equal(g, 'EPSG:4326\na.JPG -75.280000000 2.930000000 560.100 10.00 -90.00 0.00 0.012 0.020\n');
  const c = D.gcpTxt([{ lon: -75.28, lat: 2.93, z: 500, px: 10, py: 20, image: 'a.JPG', code: 'GCP1' }]);
  assert.equal(c, 'EPSG:4326\n-75.280000000 2.930000000 500.000 10.0 20.0 a.JPG GCP1\n');
});

test('NDVI: (NIR − Rojo)/(NIR + Rojo)', () => {
  const nd = D.ndImage({ w: 2, h: 1, data: new Float32Array([0.5, 0.4]) }, { w: 2, h: 1, data: new Float32Array([0.1, 0.4]) });
  assert.ok(Math.abs(nd.data[0] - 0.4 / 0.6) < 1e-6); assert.equal(nd.data[1], 0);
});
