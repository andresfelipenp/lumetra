// Serie de índices con la API estadística de Copernicus (Sentinel Hub): se simula la API ejecutando la evalscript
// que manda Lumetra sobre píxeles sintéticos y agregando como lo hace Sentinel Hub (solo píxeles con dataMask = 1).
// Correr: node --test web/tests/sat-stats.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';

// almacenamiento mínimo para core.js/cloud.js en Node
const mem = new Map();
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
const { kv } = await import('../js/core.js');
const C = await import('../js/cloud.js');
const { checkRequest } = await import('../../supabase/functions/servicios/index.ts').catch(() => ({}));

kv.set('cfg_cdseClientID', 'id'); kv.set('cfg_cdseClientSecret', 'secreto');
const LOTE = [{ lat: 2.93, lon: -75.28 }, { lat: 2.931, lon: -75.28 }, { lat: 2.931, lon: -75.279 }, { lat: 2.93, lon: -75.279 }];

function statsOf(vals) {
  if (!vals.length) return { min: NaN, max: NaN, mean: NaN, stDev: NaN };
  const m = vals.reduce((a, b) => a + b, 0) / vals.length;
  return { min: Math.min(...vals), max: Math.max(...vals), mean: m, stDev: Math.sqrt(vals.reduce((a, b) => a + (b - m) ** 2, 0) / vals.length) };
}
/** Simula la API estadística: fechas → píxeles {B04, B08, SCL, dataMask}. */
function fakeApi(dates, captured) {
  return async (url, init) => {
    if (url.includes('openid-connect/token')) return new Response(JSON.stringify({ access_token: 't', expires_in: 600 }));
    const body = JSON.parse(init.body); captured.push(body);
    const ev = new Function(body.aggregation.evalscript.replace('//VERSION=3', '') + '; return { setup, evaluatePixel };')();
    const outs = ev.setup().output.map((o) => o.id).filter((id) => id !== 'dataMask');
    const data = dates.map(({ date, px }) => {
      const r = px.map((s) => ev.evaluatePixel({ B02: 0.05, B03: 0.07, B05: 0.1, B11: 0.2, ...s }));
      const keep = r.filter((o) => o.dataMask[0] === 1);
      const outputs = {};
      for (const id of outs) outputs[id] = { bands: { B0: { stats: { ...statsOf(keep.map((o) => o[id][0])), sampleCount: px.length, noDataCount: px.length - keep.length } } } };
      return { interval: { from: date + 'T00:00:00Z', to: date + 'T23:59:59Z' }, outputs };
    });
    return new Response(JSON.stringify({ data, status: 'OK' }));
  };
}
const px = (n, f) => Array.from({ length: n }, (_, i) => f(i));

test('NDVI del lote despejado: media, mín, máx y % despejado exactos', async () => {
  const captured = [];
  // 330 píxeles: 30 % nube (SCL 9) con NDVI alto falso, el resto vegetación con NDVI 0,5–0,8
  const dia = px(330, (i) => (i < 99 ? { B04: 0.3, B08: 0.31, SCL: 9, dataMask: 1 } : { B04: 0.05, B08: 0.05 * (1 + 0.5 + (i % 7) * 0.05) / (1 - 0.5 - (i % 7) * 0.05), SCL: 4, dataMask: 1 }));
  globalThis.fetch = fakeApi([{ date: '2026-11-01', px: dia }], captured);
  const s = await C.ndviSeries(LOTE);
  const real = dia.filter((p) => p.SCL !== 9).map((p) => (p.B08 - p.B04) / (p.B08 + p.B04));
  assert.equal(s.length, 1);
  assert.ok(Math.abs(s[0].mean - real.reduce((a, b) => a + b) / real.length) < 1e-6, 'media');
  assert.ok(Math.abs(s[0].min - Math.min(...real)) < 1e-6 && Math.abs(s[0].max - Math.max(...real)) < 1e-6, 'mín y máx');
  assert.ok(Math.abs(s[0].std - statsOf(real).stDev) < 1e-6, 'desviación');
  assert.ok(Math.abs(s[0].validPct - 70) < 1e-6, '% despejado');
  if (checkRequest) assert.equal(checkRequest('statistics', captured[0]), null, 'el servidor del negocio acepta la petición');
});

test('mina o suelo muy claro (SCL 11 «nieve») cuenta como despejado; nubes no', async () => {
  const captured = [];
  globalThis.fetch = fakeApi([
    { date: '2026-10-01', px: px(330, () => ({ B04: 0.4, B08: 0.45, SCL: 11, dataMask: 1 })) },
    { date: '2026-10-06', px: px(330, () => ({ B04: 0.4, B08: 0.42, SCL: 9, dataMask: 1 })) },
    { date: '2026-10-11', px: px(330, () => ({ B04: 0, B08: 0, SCL: 0, dataMask: 0 })) },
  ], captured);
  const s = await C.ndviSeries(LOTE);
  assert.equal(s.length, 1); assert.equal(s[0].date.slice(0, 10), '2026-10-01');
  assert.ok(Math.abs(s[0].mean - 0.05 / 0.85) < 1e-6);
  assert.deepEqual({ ...s.diag }, { fechas: 3, sinDato: 1, nubladas: 1, errores: 0, mask: 'SCL' });
  assert.match(C.statsDiagText(s.diag), /3 fechas: 1 nubladas.*1 sin dato/);
});

test('todos los índices usan la misma serie (NDRE, NDMI…) y aceptan la petición del servidor', async () => {
  for (const k of Object.keys(C.SAT_INDEX)) {
    const captured = [];
    globalThis.fetch = fakeApi([{ date: '2026-09-01', px: px(50, () => ({ B04: 0.05, B08: 0.4, SCL: 4, dataMask: 1 })) }], captured);
    const s = await C.satSeries(LOTE, k, 365);
    assert.equal(s.length, 1, k); assert.ok(Number.isFinite(s[0].mean), k);
    if (checkRequest) assert.equal(checkRequest('statistics', captured[0]), null, k);
  }
});

test('polígono limpio: sin cierre repetido y antihorario', async () => {
  const captured = [];
  globalThis.fetch = fakeApi([{ date: '2026-09-01', px: px(20, () => ({ B04: 0.05, B08: 0.4, SCL: 4, dataMask: 1 })) }], captured);
  // horario y con el primer punto repetido al final
  const cw = [{ lat: 2.93, lon: -75.28 }, { lat: 2.931, lon: -75.28 }, { lat: 2.931, lon: -75.279 }, { lat: 2.93, lon: -75.279 }, { lat: 2.93, lon: -75.28 }];
  await C.ndviSeries(cw);
  const ring = captured[0].input.bounds.geometry.coordinates[0];
  assert.equal(ring.length, 5, 'cuatro vértices + cierre');
  assert.deepEqual(ring[0], ring[4]);
  let a = 0; for (let i = 0; i < 4; i++) a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  assert.ok(a > 0, 'antihorario');
  assert.equal(captured[0].input.bounds.properties.crs, 'http://www.opengis.net/def/crs/OGC/1.3/CRS84');
  assert.ok(ring.every(([x, y]) => x < -75 && y > 2), 'lon, lat (no lat, lon)');
});

test('si el polígono sale todo «sin dato», reintenta con el rectángulo del lote', async () => {
  const captured = [];
  const ok = fakeApi([{ date: '2026-09-01', px: px(40, () => ({ B04: 0.05, B08: 0.4, SCL: 4, dataMask: 1 })) }], captured);
  const vacio = fakeApi([{ date: '2026-09-01', px: px(40, () => ({ B04: 0, B08: 0, SCL: 0, dataMask: 0 })) }], captured);
  globalThis.fetch = (url, init) => (url.includes('token') ? ok(url, init) : JSON.parse(init.body).input.bounds.geometry.coordinates[0].length === 6 ? vacio(url, init) : ok(url, init));
  const penta = [{ lat: 2.93, lon: -75.28 }, { lat: 2.9312, lon: -75.2801 }, { lat: 2.9315, lon: -75.2794 }, { lat: 2.9305, lon: -75.2788 }, { lat: 2.9299, lon: -75.2795 }];
  const s = await C.ndviSeries(penta);
  assert.equal(s.length, 1); assert.equal(s.diag.via, 'caja');
  assert.match(C.seriesNote(s), /rectángulo/);
  assert.equal(captured.length, 4, 'SCL, CLM y sin máscara con el polígono; después el rectángulo');
});

test('si Copernicus no trae dato ni con el rectángulo, no se rompe y explica', async () => {
  const captured = [];
  globalThis.fetch = fakeApi([{ date: '2026-09-01', px: px(40, () => ({ B04: 0, B08: 0, SCL: 0, dataMask: 0 })) }], captured);
  const s = await C.ndviSeries(LOTE);
  assert.equal(s.length, 0); assert.equal(s.diag.sinDato, 1);
  assert.ok(C.statsDiagText(s.diag).length > 10);
});

test('Copernicus en Colombia: si pedir SCL deja todo sin dato, usa CLM y lo recuerda', async () => {
  kv.del('cdseMask');
  const captured = [];
  const base = fakeApi([{ date: '2026-11-13', px: px(60, (i) => ({ B04: 0.05, B08: 0.3, SCL: 4, CLM: i < 15 ? 1 : 0, dataMask: 1 })) }], captured);
  // como la API real con la cuenta del negocio: si la evalscript pide SCL, dataMask = 0 en todo
  globalThis.fetch = (url, init) => {
    if (url.includes('token')) return base(url, init);
    const b = JSON.parse(init.body);
    if (/"SCL"/.test(b.aggregation.evalscript)) b.aggregation.evalscript = b.aggregation.evalscript.replace('dataMask:[s.dataMask]', 'dataMask:[0]');
    return base(url, { ...init, body: JSON.stringify(b) });
  };
  const s = await C.ndviSeries(LOTE);
  assert.equal(s.length, 1); assert.equal(s.diag.mask, 'CLM');
  assert.ok(Math.abs(s[0].mean - 0.25 / 0.35) < 1e-6); assert.ok(Math.abs(s[0].validPct - 75) < 1e-6, 'CLM quita la nube');
  assert.equal(C.cdseMask(), 'CLM');
  const n = captured.length; await C.ndviSeries(LOTE);
  assert.equal(captured.length - n, 1, 'la segunda vez va directo con CLM');
  if (checkRequest) assert.equal(checkRequest('statistics', captured.at(-1)), null);
  kv.del('cdseMask');
});

test('si ni SCL ni CLM traen dato, la serie sale sin máscara de nubes', async () => {
  kv.del('cdseMask');
  const captured = [];
  const base = fakeApi([{ date: '2026-11-13', px: px(60, () => ({ B04: 0.05, B08: 0.3, dataMask: 1 })) }], captured);
  globalThis.fetch = (url, init) => {
    if (url.includes('token')) return base(url, init);
    const b = JSON.parse(init.body);
    if (/"(SCL|CLM)"/.test(b.aggregation.evalscript)) b.aggregation.evalscript = b.aggregation.evalscript.replace('dataMask:[s.dataMask]', 'dataMask:[0]');
    return base(url, { ...init, body: JSON.stringify(b) });
  };
  const s = await C.ndviSeries(LOTE);
  assert.equal(s.length, 1); assert.equal(s.diag.mask, 'none'); assert.equal(C.cdseMask(), 'none');
  kv.del('cdseMask');
});
