// node --experimental-strip-types --test supabase/functions/pruebas/avisos.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../avisos/index.ts';

const env = (o = {}) => ({ get: (k) => ({ AVISOS_SECRET: 's3creto', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'srv', ...o })[k] });
const ev = (record, extra = {}) => ({ type: 'INSERT', table: 'profiles', schema: 'public', record, ...extra });
function mock({ subs = [{ endpoint: 'https://web.push.apple.com/1', p256dh: 'p', auth: 'a' }, { endpoint: 'https://fcm.googleapis.com/2', p256dh: 'p', auth: 'a' }] } = {}) {
  const calls = [];
  const f = async (url, init = {}) => {
    calls.push({ url, init });
    if (url.includes('/profiles?')) return new Response(JSON.stringify([{ id: 'adm' }]));
    if (url.includes('/push_subs?select')) return new Response(JSON.stringify(subs));
    return new Response(null, { status: 204 });
  };
  return { f, calls };
}
const req = (body, secret = 's3creto') => new Request('https://x/functions/v1/avisos', { method: 'POST', headers: { 'content-type': 'application/json', ...(secret ? { 'x-lumetra-aviso': secret } : {}) }, body: JSON.stringify(body) });

test('cuenta nueva pendiente → push a cada suscripción del administrador', async () => {
  const sent = [], m = mock();
  const r = await handle(req(ev({ name: 'Ana', email: 'ana@finca.co', role: 'user', plan: 'pendiente' })), env(), async (s, p) => sent.push([s, JSON.parse(p)]), m.f);
  assert.equal(r.status, 200); assert.equal((await r.json()).enviados, 2);
  assert.match(sent[0][1].body, /Ana \(ana@finca\.co\)/); assert.equal(sent[0][1].url, './#/admin');
  assert.ok(m.calls[1].url.includes('user_id=in.(adm)'));
});
test('sin secreto o con secreto malo → 401 y no consulta nada', async () => {
  for (const s of [null, 'otro']) { const m = mock(); const r = await handle(req(ev({ plan: 'pendiente' }), s), env(), async () => {}, m.f); assert.equal(r.status, 401); assert.equal(m.calls.length, 0); }
  const m = mock(); assert.equal((await handle(req(ev({ plan: 'pendiente' })), env({ AVISOS_SECRET: '' }), async () => {}, m.f)).status, 401);
});
test('no avisa por el admin ni por cuentas que ya tienen plan', async () => {
  for (const rec of [{ role: 'admin', plan: 'pendiente' }, { role: 'user', plan: 'pro' }]) {
    let n = 0; const m = mock();
    await handle(req(ev(rec)), env(), async () => { n++; }, m.f); assert.equal(n, 0);
  }
  let n = 0; await handle(req(ev({ plan: 'pendiente' }, { type: 'UPDATE' })), env(), async () => { n++; }, mock().f); assert.equal(n, 0);
});
test('suscripción vencida (410) se borra; otros errores no', async () => {
  const m = mock();
  await handle(req(ev({ role: 'user', plan: 'pendiente' })), env(), async (s) => { throw Object.assign(new Error('x'), { statusCode: s.endpoint.includes('apple') ? 410 : 500 }); }, m.f);
  const del = m.calls.filter((c) => c.init.method === 'DELETE');
  assert.equal(del.length, 1); assert.ok(del[0].url.includes(encodeURIComponent('https://web.push.apple.com/1')));
});

// ---------- mensajes del administrador (INSERT en app_messages) ----------
const U = (n) => `00000000-0000-0000-0000-00000000000${n}`;
const future = new Date(Date.now() + 864e5).toISOString(), past = new Date(Date.now() - 864e5).toISOString();
const PROFS = [
  { id: U(1), role: 'admin', status: 'active', plan: 'completo' },
  { id: U(2), role: 'user', status: 'active', plan: 'pro' },
  { id: U(3), role: 'user', status: 'active', plan: 'gratis', trial_plan: 'pro', trial_until: future },
  { id: U(4), role: 'user', status: 'active', plan: 'pro', expires_at: past },
  { id: U(5), role: 'user', status: 'active', plan: 'gratis' },
];
function mockMsg() {
  const calls = [];
  const f = async (url, init = {}) => {
    calls.push({ url, init });
    if (url.includes('/profiles?')) return new Response(JSON.stringify(PROFS));
    if (url.includes('/push_subs?select')) { const ids = decodeURIComponent(url).match(/in\.\(([^)]*)\)/)[1].split(','); return new Response(JSON.stringify(ids.map((id) => ({ endpoint: 'https://push/' + id, p256dh: 'p', auth: 'a' })))); }
    return new Response(null, { status: 204 });
  };
  return { f, calls };
}
const msg = (o) => ({ type: 'INSERT', table: 'app_messages', schema: 'public', record: { id: 'm1', title: 'Hola', body: 'x'.repeat(300), ...o } });
const sentTo = async (o) => { const sent = [], m = mockMsg(); const r = await handle(req(msg(o)), env(), async (s, p) => sent.push([s.endpoint.split('/').pop(), JSON.parse(p)]), m.f); assert.equal(r.status, 200); return sent; };

test('mensaje general → todas las cuentas activas no vencidas (no el admin)', async () => {
  const s = await sentTo({ audience: 'todos' });
  assert.deepEqual(s.map((x) => x[0]).sort(), [U(2), U(3), U(5)]);
  assert.equal(s[0][1].url, './#/mensajes'); assert.equal(s[0][1].title, 'Lumetra · Hola'); assert.ok(s[0][1].body.length <= 180);
});
test('mensaje por plan → plan efectivo (la prueba cuenta), sin vencidas', async () => {
  assert.deepEqual((await sentTo({ audience: 'plan', plan: 'pro' })).map((x) => x[0]).sort(), [U(2), U(3)]);
  assert.deepEqual((await sentTo({ audience: 'plan', plan: 'gratis' })).map((x) => x[0]), [U(5)]);
});
test('mensaje individual → solo esa cuenta; destino inválido no envía', async () => {
  assert.deepEqual((await sentTo({ audience: 'cuenta', target: U(5) })).map((x) => x[0]), [U(5)]);
  assert.equal((await sentTo({ audience: 'cuenta', target: 'x) or (1' })).length, 0);
  assert.equal((await sentTo({ audience: 'otro' })).length, 0);
});
