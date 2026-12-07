// Segunda fuente gratuita (Earth Search): UTM y lectura parcial de COG (Range + Deflate + predictor 2).
// Correr: node --test web/tests/sat-cog.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import { utm, cogWindow } from '../js/sat-cog.js';
import { fromWGS } from '../js/sig/proj.js';

test('UTM igual al proyector del SIG (zona 18N y 18S) al milímetro', () => {
  for (const [lon, lat] of [[-75.308, 3.333], [-75.303, 2.9895], [-72.1, 7.9], [-77.5, 0.2]]) {
    const [x, y] = utm(lon, lat, 18, false), [x2, y2] = fromWGS(lon, lat, 32618);
    assert.ok(Math.abs(x - x2) < 0.001 && Math.abs(y - y2) < 0.001, `${lon},${lat}: ${x},${y} vs ${x2},${y2}`);
  }
  const [, ys] = utm(-75.3, -2.1, 18, true), [, ys2] = fromWGS(-75.3, -2.1, 32718);
  assert.ok(Math.abs(ys - ys2) < 0.001);
});

/** TIFF con teselas 16×16, uint16, Deflate + predictor 2, georreferencia UTM: valor = 1000 + fila*10 + col. */
function makeCOG({ W = 48, H = 32, TW = 16, ox = 300000, oy = 400000, px = 10 } = {}) {
  const across = Math.ceil(W / TW), down = Math.ceil(H / TW), tiles = [];
  for (let ty = 0; ty < down; ty++) for (let tx = 0; tx < across; tx++) {
    const buf = Buffer.alloc(TW * TW * 2);
    for (let r = 0; r < TW; r++) {
      let prev = 0;
      for (let c = 0; c < TW; c++) {
        const R = ty * TW + r, C = tx * TW + c, v = R < H && C < W ? 1000 + R * 10 + C : 0;
        buf.writeUInt16LE(c === 0 ? v : (v - prev) & 0xffff, (r * TW + c) * 2); prev = v;
      }
    }
    tiles.push(zlib.deflateSync(buf));
  }
  const tags = [[256, 3, [W]], [257, 3, [H]], [258, 3, [16]], [259, 3, [8]], [262, 3, [1]], [277, 3, [1]], [317, 3, [2]], [322, 3, [TW]], [323, 3, [TW]],
    [324, 4, null], [325, 4, tiles.map((t) => t.length)], [339, 3, [1]], [33550, 12, [px, px, 0]], [33922, 12, [0, 0, 0, ox, oy, 0]]];
  const n = tags.length, ifdSize = 2 + n * 12 + 4; let extra = 8 + ifdSize; const extras = [];
  const vals = (type, v) => { const sz = type === 3 ? 2 : type === 4 ? 4 : 8, b = Buffer.alloc(sz * v.length); v.forEach((x, i) => (type === 3 ? b.writeUInt16LE(x, i * 2) : type === 4 ? b.writeUInt32LE(x, i * 4) : b.writeDoubleLE(x, i * 8))); return b; };
  let dataStart = extra; for (const [, type, v] of tags) { const len = (type === 3 ? 2 : type === 4 ? 4 : 8) * (v ? v.length : tiles.length); if (len > 4) dataStart += len; }
  const offs = []; let o = dataStart; for (const t of tiles) { offs.push(o); o += t.length; }
  const ifd = Buffer.alloc(ifdSize); ifd.writeUInt16LE(n, 0);
  tags.forEach(([tag, type, v], i) => {
    v = v || offs; const b = vals(type, v), e = 2 + i * 12;
    ifd.writeUInt16LE(tag, e); ifd.writeUInt16LE(type, e + 2); ifd.writeUInt32LE(v.length, e + 4);
    if (b.length <= 4) b.copy(ifd, e + 8); else { ifd.writeUInt32LE(extra, e + 8); extras.push(b); extra += b.length; }
  });
  const head = Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0]);
  return Buffer.concat([head, ifd, ...extras, ...tiles]);
}

test('lee solo las teselas del lote con peticiones Range y remuestrea a la malla', async () => {
  const cog = makeCOG(), pedidos = [];
  const srv = http.createServer((q, r) => {
    const m = /bytes=(\d+)-(\d+)/.exec(q.headers.range || ''); pedidos.push(q.headers.range);
    if (!m) { r.writeHead(200); r.end(cog); return; }
    const a = +m[1], b = Math.min(+m[2], cog.length - 1);
    r.writeHead(206, { 'Content-Range': `bytes ${a}-${b}/${cog.length}` }); r.end(cog.subarray(a, b + 1));
  }).listen(0);
  const href = `http://127.0.0.1:${srv.address().port}/b04.tif`;
  try {
    // malla de 4×4 celdas sobre las columnas 20–27 y filas 4–11 (cae en la segunda tesela de la primera fila)
    const toLL = (x, y) => { // inversa numérica sencilla para armar la malla de prueba
      let lon = -75 + (x - 500000) / 111320, lat = y / 110574;
      for (let i = 0; i < 6; i++) { const [xx, yy] = utm(lon, lat, 18, false); lon += (x - xx) / 111320; lat += (y - yy) / 110574; }
      return [lon, lat];
    };
    const [w, n] = toLL(300000 + 20 * 10, 400000 - 4 * 10), [e, s] = toLL(300000 + 28 * 10, 400000 - 12 * 10);
    const G = { w: 4, h: 4, bounds: [[s, w], [n, e]] };
    const v = await cogWindow({ href, nodata: 0 }, 32618, G);
    // centro de la celda (i, j) → columna 20 + 2i + 1, fila 4 + 2j + 1 (dentro de ±1 por la curvatura de la cuadrícula)
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
      const want = 1000 + (4 + 2 * j + 1) * 10 + (20 + 2 * i + 1), got = v[j * 4 + i];
      assert.ok(Math.abs(got - want) <= 11, `celda ${i},${j}: ${got} vs ${want}`);
    }
    assert.equal(pedidos.filter((p) => p && !p.startsWith('bytes=0-')).length, 1, 'una sola tesela descargada');
  } finally { srv.close(); }
});
