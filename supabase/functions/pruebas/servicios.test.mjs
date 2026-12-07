// node --experimental-strip-types --test supabase/functions/pruebas/servicios.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { handle, _resetCache } from '../servicios/index.ts';

const JWT = 'Bearer aaa.bbb.ccc';
const env = (o = {}) => ({ get: (k) => ({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'anon', CDSE_CLIENT_ID: 'id', CDSE_CLIENT_SECRET: 'sec', ...o })[k] });
function mock({ use = { status: 200, body: { ok: true } }, token = 200, sh = 200 } = {}) {
  const calls = [];
  const f = async (url, init) => {
    calls.push({ url, init });
    if (url.includes('/rpc/service_use')) return new Response(JSON.stringify(use.body), { status: use.status });
    if (url.includes('openid-connect/token')) return new Response(JSON.stringify(token === 200 ? { access_token: 'T', expires_in: 600 } : {}), { status: token });
    return new Response(sh === 200 ? new Uint8Array([137, 80, 78, 71]) : '{}', { status: sh, headers: { 'content-type': sh === 200 ? 'image/png' : 'application/json' } });
  };
  return { f, calls };
}
const req = (path, { auth = JWT, body = '{"a":1}', method = 'POST' } = {}) =>
  new Request('https://x.supabase.co/functions/v1/servicios/' + path, { method, headers: auth ? { authorization: auth, accept: 'image/png' } : {}, body: method === 'POST' ? body : undefined });

test('reenvía a Copernicus con el token del negocio y cobra con el del usuario', async () => {
  _resetCache(); const m = mock();
  const r = await handle(req('sat/process'), env(), m.f);
  assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/png');
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
  const use = m.calls.find((c) => c.url.includes('service_use')); assert.equal(use.init.headers.Authorization, JWT);
  const sh = m.calls.find((c) => c.url.startsWith('https://sh.dataspace')); assert.equal(sh.init.headers.Authorization, 'Bearer T');
  assert.equal(sh.url, 'https://sh.dataspace.copernicus.eu/api/v1/process');
  assert.ok(!JSON.stringify(await r.clone().text()).includes('sec'));
});
test('catálogo y estadística usan su ruta', async () => {
  _resetCache(); const m = mock();
  await handle(req('sat/catalog'), env(), m.f); await handle(req('sat/statistics'), env(), m.f);
  const urls = m.calls.filter((c) => c.url.startsWith('https://sh')).map((c) => c.url);
  assert.deepEqual(urls, ['https://sh.dataspace.copernicus.eu/api/v1/catalog/1.0.0/search', 'https://sh.dataspace.copernicus.eu/api/v1/statistics']);
  assert.equal(m.calls.filter((c) => c.url.includes('openid')).length, 1, 'token en caché');
});
test('sin sesión → 401 y no llama a Copernicus', async () => {
  const m = mock(); const r = await handle(req('sat/process', { auth: null }), env(), m.f);
  assert.equal(r.status, 401); assert.equal(m.calls.length, 0);
});
test('plan sin satélite → 403 con mensaje limpio', async () => {
  const m = mock({ use: { status: 400, body: { message: 'PLAN: Esta función no está incluida en tu plan' } } });
  const r = await handle(req('sat/process'), env(), m.f);
  assert.equal(r.status, 403); assert.equal((await r.json()).error, 'Esta función no está incluida en tu plan');
  assert.ok(!m.calls.some((c) => c.url.startsWith('https://sh')));
});
test('cupo agotado → 429', async () => {
  const m = mock({ use: { status: 400, body: { message: 'CUPO: Usaste tu cupo de este mes (2 de 2)' } } });
  assert.equal((await handle(req('sat/process'), env(), m.f)).status, 429);
});
test('vencida → 403', async () => {
  const m = mock({ use: { status: 400, body: { message: 'ACCESO: Tu acceso está restringido o vencido' } } });
  assert.equal((await handle(req('sat/process'), env(), m.f)).status, 403);
});
test('rutas no permitidas → 404 (no es un proxy abierto)', async () => {
  const m = mock();
  for (const p of ['sat/../../evil', 'sat/byoc', 'otra/process']) assert.equal((await handle(req(p), env(), m.f)).status, 404);
  assert.equal((await handle(req('sat/process', { method: 'GET' }), env(), m.f)).status, 404);
  assert.equal(m.calls.length, 0);
});
test('cuerpo inválido o enorme', async () => {
  const m = mock();
  assert.equal((await handle(req('sat/process', { body: 'no json' }), env(), m.f)).status, 400);
  assert.equal((await handle(req('sat/process', { body: '"' + 'x'.repeat(300000) + '"' }), env(), m.f)).status, 413);
});
test('sin secretos → 503 claro', async () => {
  _resetCache(); const m = mock();
  const r = await handle(req('sat/process'), env({ CDSE_CLIENT_ID: '' }), m.f);
  assert.equal(r.status, 503); assert.match((await r.json()).error, /no está configurado/);
});
test('secreto malo → 502', async () => {
  _resetCache(); const m = mock({ token: 401 });
  assert.equal((await handle(req('sat/process'), env(), m.f)).status, 502);
});
test('estado y preflight', async () => {
  const m = mock();
  assert.equal((await handle(new Request('https://x/functions/v1/servicios/sat/process', { method: 'OPTIONS' }), env(), m.f)).status, 200);
  assert.deepEqual(await (await handle(req('estado', { method: 'GET' }), env(), m.f)).json(), { sat: true });
  assert.deepEqual(await (await handle(req('estado', { method: 'GET' }), env({ CDSE_CLIENT_SECRET: '' }), m.f)).json(), { sat: false });
});
test('base sin migración de cuentas → 503 (la app usa la fuente gratuita)', async () => {
  const m = mock({ use: { status: 404, body: { code: 'PGRST202', message: 'Could not find the function public.service_use' } } });
  assert.equal((await handle(req('sat/process'), env(), m.f)).status, 503);
});
