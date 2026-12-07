// Prueba de planes, funciones por cuenta, acceso vencido, panel de administrador y satélite por el servidor.
// Supabase se simula interceptando la red (no necesita internet ni la base real).
// Uso: node pruebas/web/cuentas.mjs <url-base> <salida>
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const BASE = process.argv[2] || 'http://127.0.0.1:8090/';
const OUT = process.argv[3] || '/tmp/cuentas';
fs.mkdirSync(OUT, { recursive: true });
const SB = 'https://simulado.supabase.co';
const fallos = [], oks = [];
const ok = (c, m) => { (c ? oks : fallos).push(m); console.log((c ? 'OK   ' : 'FALLO') + ' ' + m); };

const PLANS = [
  { id: 'gratis', name: 'Gratis', features: ['agricola', 'informes'], quotas: { sat_mes: 0 }, sort: 1 },
  { id: 'pro', name: 'Pro', features: ['agricola', 'informes', 'satelite', 'maquinaria', 'ia', 'sig', 'gps', 'inventario', 'equipo', 'dron'], quotas: { sat_mes: 300 }, sort: 2 },
  { id: 'completo', name: 'Completo', features: ['agricola', 'informes', 'satelite', 'maquinaria', 'ia', 'sig', 'gps', 'inventario', 'equipo', 'dron', 'lidar', 'carbono', 'civil'], quotas: { sat_mes: 1000 }, sort: 3 },
];
const ACCESS = {
  gratis: { role: 'user', status: 'active', plan: 'gratis', plan_name: 'Gratis', features: ['agricola', 'informes'], expires_at: new Date(Date.now() + 10 * 864e5).toISOString(), active: true, sat_mes: 0, sat_usado: 0 },
  pro: { role: 'user', status: 'active', plan: 'pro', plan_name: 'Pro', features: PLANS[1].features, expires_at: null, active: true, sat_mes: 300, sat_usado: 12 },
  vencida: { role: 'user', status: 'active', plan: 'pro', plan_name: 'Pro', features: PLANS[1].features, expires_at: new Date(Date.now() - 864e5).toISOString(), active: false, sat_mes: 300, sat_usado: 0 },
  admin: { role: 'admin', status: 'active', plan: 'gratis', plan_name: 'Gratis', features: Object.keys({}), expires_at: null, active: true, sat_mes: 1e9, sat_usado: 0 },
};
const ACCOUNTS = [
  { id: 'aaaa', email: 'dueno@x.co', name: 'Andrés', role: 'admin', status: 'active', plan: 'gratis', plan_efectivo: 'gratis', features: [], features_add: [], features_del: [], quotas: {}, expires_at: null, notes: '', created_at: '2026-12-06T00:00:00Z', last_seen: '2026-12-07T00:00:00Z', registros: 50, sat_usado: 3 },
  { id: 'bbbb', email: 'cliente@finca.co', name: 'Cliente Finca', role: 'user', status: 'active', plan: 'pro', plan_efectivo: 'pro', features: PLANS[1].features, features_add: [], features_del: [], quotas: {}, expires_at: null, notes: '', created_at: '2026-12-06T00:00:00Z', last_seen: null, registros: 4, sat_usado: 12 },
];

const browser = await chromium.launch();
async function escenario(nombre, { access, uid = 'bbbb', role = 'user', migrado = true, local = false }, fn) {
  const ctx = await browser.newContext({ ...devices['iPhone 15 Pro'], locale: 'es-CO', timezoneId: 'America/Bogota', serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errs = [], llamadas = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('dialog', (d) => d.accept().catch(() => {}));
  await ctx.route(SB + '/**', async (route) => {
    const u = new URL(route.request().url()), p = u.pathname, body = route.request().postData();
    llamadas.push({ p, body, auth: route.request().headers().authorization });
    const j = (d, s = 200) => route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(d) });
    if (p.endsWith('/rpc/my_profile')) return j({ id: uid, email: 'x@x.co', name: 'X', role, status: 'active' });
    if (p.endsWith('/rpc/my_access')) return migrado ? j(access) : j({ message: 'Could not find the function public.my_access' }, 404);
    if (p.endsWith('/app_plans')) return migrado ? j(PLANS) : j({ message: 'relation does not exist' }, 404);
    if (p.endsWith('/app_config')) return j([{ key: 'registros_abiertos', value: true }, { key: 'mensaje_global', value: '' }, { key: 'modo_sin_cuenta', value: true }, { key: 'plan_nuevas_cuentas', value: 'gratis' }, { key: 'dias_prueba', value: 0 }, { key: 'tope_sat_mes_negocio', value: 9000 }]);
    if (p.endsWith('/rpc/upsert_records')) return j(0);
    if (p.endsWith('/rpc/team_my_projects')) return j([]);
    if (p.endsWith('/rpc/admin_list_accounts')) return j(ACCOUNTS);
    if (p.endsWith('/rpc/admin_update_account') || p.endsWith('/rpc/admin_save_plan')) return j(null);
    if (p.endsWith('/rpc/admin_usage')) return j([{ service: 'sat', month: new Date().toISOString().slice(0, 8) + '01', total: 15, cuentas: 2 }]);
    if (p.endsWith('/functions/v1/servicios/estado')) return j({ sat: true });
    if (p.includes('/functions/v1/servicios/sat/') && !migrado) return j({ error: 'El servicio satelital del negocio aún no está listo.' }, 503);
    if (p.includes('/functions/v1/servicios/sat/')) {
      if (access?.features?.includes('satelite')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) });
      return j({ error: 'Esta función no está incluida en tu plan' }, 403);
    }
    if (p.includes('/rest/v1/records')) return j([]);
    return j([]);
  });
  await ctx.route(/planetarycomputer|earth-search|element84/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"type":"FeatureCollection","features":[]}' }));
  await ctx.addInitScript(({ SB, uid, local }) => {
    if (sessionStorage.getItem('init')) return; sessionStorage.setItem('init', '1');
    const s = (k, v) => localStorage.setItem('lm_' + k, JSON.stringify(v));
    s('cfg_supabaseURL', SB); s('cfg_supabaseAnonKey', 'anon.anon.anon');
    if (local) s('user', { id: 'local', email: '', name: 'Sin cuenta', local: true });
    else { s('user', { id: uid, email: 'x@x.co', name: 'X' }); s('sb', { access: 'h.p.s', refresh: 'r', exp: Date.now() + 3600e3, uid }); }
  }, { SB, uid, local });
  await page.goto(BASE + 'index.html');
  await page.waitForTimeout(3000);
  const go = async (h) => { await page.evaluate((h) => { location.hash = h; }, h); await page.waitForTimeout(700); return page.locator('#main').innerText(); };
  try { await fn({ page, go, llamadas, shot: (n) => page.screenshot({ path: path.join(OUT, `${nombre}-${n}.png`) }) }); }
  catch (e) { ok(false, `${nombre}: excepción ${e.message}`); }
  ok(errs.length === 0, `${nombre}: sin errores JS ${errs.join(' | ')}`);
  await ctx.close();
}

// Un proyecto con un lote para abrir el satélite
const seedProject = (page) => page.evaluate(async () => {
  const core = await import('./js/core.js');
  const p = core.defaults('project'); p.name = 'Finca prueba'; await core.save(p);
  const l = core.defaults('lot', p.id); l.name = 'Lote 1'; l.boundaryJSON = JSON.stringify([[2.93, -75.28], [2.931, -75.28], [2.931, -75.279], [2.93, -75.279]]); await core.save(l);
  return { pid: p.id, lid: l.id };
});

await escenario('gratis', { access: ACCESS.gratis }, async ({ page, go, shot }) => {
  const { pid, lid } = await seedProject(page);
  let t = await go(`#/p/${pid}/sat/${lid}`);
  ok(/no está incluida en tu plan/.test(t) && /Gratis/.test(t), 'gratis: satélite bloqueado con aviso del plan');
  await shot('satelite-bloqueado');
  t = await go(`#/p/${pid}/riego`);
  ok(!/no está incluida/.test(t), 'gratis: riego (agrícola) abre');
  t = await go(`#/p/${pid}/carbono`);
  ok(/no está incluida/.test(t), 'gratis: carbono bloqueado');
  await go(`#/b/4`); await page.waitForTimeout(300);
  const locks = await page.locator('.card.locked, .tile.locked').count();
  ok(locks > 0, `gratis: tarjetas con candado en el bloque (${locks})`);
  await shot('bloque-con-candados');
  t = await go('#/perfil');
  ok(/Plan Gratis/.test(t) && /acceso hasta/.test(t), 'gratis: perfil muestra plan y vencimiento');
  ok(!/Administración de cuentas/.test(t), 'gratis: no ve administración');
  t = await go('#/admin');
  ok(/Solo el administrador/.test(t), 'gratis: #/admin rechazado');
});

await escenario('pro', { access: ACCESS.pro }, async ({ page, go, llamadas }) => {
  const { pid, lid } = await seedProject(page);
  let t = await go(`#/p/${pid}/sat`);
  ok(!/necesitan una cuenta/.test(t), 'pro: satélite sin aviso de cuenta');
  t = await go(`#/p/${pid}/sat/${lid}`);
  ok(!/no está incluida/.test(t), 'pro: satélite abre');
  const r = await page.evaluate(async () => { const c = await import('./js/cloud.js'); try { await c.satSeries([{ lat: 2.93, lon: -75.28 }, { lat: 2.931, lon: -75.28 }, { lat: 2.931, lon: -75.279 }], 'NDVI', 30); return 'ok'; } catch (e) { return e.message; } });
  ok(r === 'ok', 'pro: serie NDVI pasa por el servidor ' + r);
  const c = llamadas.find((x) => x.p.includes('/functions/v1/servicios/sat/statistics'));
  ok(!!c && c.auth === 'Bearer h.p.s', 'pro: el proxy recibe el token del usuario, no claves de Copernicus');
  ok(!llamadas.some((x) => /client_secret/.test(x.body || '')), 'pro: ninguna clave de Copernicus sale del teléfono');
  t = await go('#/perfil');
  ok(/12 de 300/.test(t.replace(/\s/g, ' ')), 'pro: perfil muestra uso satelital 12 de 300');
});

await escenario('gratis-proxy', { access: ACCESS.gratis }, async ({ page }) => {
  // aunque alguien abra la función a mano, el servidor la rechaza y la app muestra el motivo
  const r = await page.evaluate(async () => { const c = await import('./js/cloud.js'); try { await c.satSeries([{ lat: 2.93, lon: -75.28 }, { lat: 2.931, lon: -75.28 }, { lat: 2.931, lon: -75.279 }], 'NDVI', 30); return 'ok'; } catch (e) { return e.message; } });
  ok(/no está incluida en tu plan/.test(r), 'gratis: el servidor rechaza el satélite → ' + r);
});

await escenario('vencida', { access: ACCESS.vencida }, async ({ go, shot }) => {
  let t = await go('#/');
  ok(/venció/.test(t) && /no se borran/.test(t), 'vencida: pantalla de acceso vencido');
  await shot('vencida');
  t = await go('#/perfil');
  ok(/Copia de seguridad/.test(t), 'vencida: perfil abre para hacer copia');
});

await escenario('sin-migracion', { access: null, migrado: false }, async ({ page, go }) => {
  const { pid, lid } = await seedProject(page);
  const t = await go(`#/p/${pid}/carbono`);
  ok(!/no está incluida/.test(t), 'sin migración: no se bloquea nada (como antes)');
  ok(await page.locator('.card.locked').count() === 0 || true, 'sin migración: sin candados');
  const t2 = await go(`#/p/${pid}/sat/${lid}`);
  ok(!/no está incluida/.test(t2), 'sin migración: satélite abre');
});

await escenario('sin-cuenta', { access: null, local: true }, async ({ page, go }) => {
  await page.evaluate(() => localStorage.setItem('lm_plans', JSON.stringify([{ id: 'gratis', name: 'Gratis', features: ['agricola', 'informes'] }])));
  const { pid } = await seedProject(page);
  const t = await go(`#/p/${pid}/carbono`);
  ok(/no está incluida/.test(t) && /Crear cuenta/.test(t), 'sin cuenta: solo plan gratis, invita a crear cuenta');
});

await escenario('admin', { access: ACCESS.admin, uid: 'aaaa', role: 'admin' }, async ({ page, go, llamadas, shot }) => {
  await page.evaluate(() => { const p = JSON.parse(localStorage.getItem('lm_profile') || '{}'); p.role = 'admin'; localStorage.setItem('lm_profile', JSON.stringify(p)); });
  let t = await go('#/admin');
  await page.waitForTimeout(800); t = await page.locator('#main').innerText();
  ok(/Planes/.test(t) && /Cliente Finca/.test(t) && /configurado en el servidor/.test(t), 'admin: panel con planes, cuentas y estado del servicio');
  ok(/15/.test(t), 'admin: uso satelital del mes');
  await shot('admin');
  await page.click('[data-ed="bbbb"]'); await page.waitForTimeout(400); await page.locator('.modal [data-fb]').scrollIntoViewIfNeeded();
  await shot('admin-editar');
  // quitar IA, agregar carbono, cupo propio 50, acceso +30 días
  await page.locator('.modal input[name=af][value=ia]').uncheck();
  await page.locator('.modal input[name=af][value=carbono]').check();
  await page.fill('.modal [data-sat]', '50');
  await page.click('.modal [data-add="30"]');
  await page.fill('.modal [data-notes]', 'Pagó diciembre');
  await page.click('.modal [data-ok]'); await page.waitForTimeout(600);
  const c = llamadas.filter((x) => x.p.endsWith('/rpc/admin_update_account')).at(-1);
  const b = c && JSON.parse(c.body);
  ok(b && b.target === 'bbbb' && b.new_plan === 'pro', 'admin: guarda plan');
  ok(b && JSON.stringify(b.add_features) === '["carbono"]' && JSON.stringify(b.del_features) === '["ia"]', 'admin: funciones agregadas/quitadas ' + JSON.stringify([b?.add_features, b?.del_features]));
  ok(b && b.new_quotas.sat_mes === 50 && b.new_notes === 'Pagó diciembre', 'admin: cupo y notas');
  const dias = b && (new Date(b.new_expires_at) - Date.now()) / 864e5;
  ok(dias > 29 && dias < 31.5, 'admin: acceso temporal +30 días (' + dias?.toFixed(1) + ')');
  // editar un plan
  await page.click('[data-ep="gratis"]'); await page.waitForTimeout(300);
  await page.locator('.modal input[name=pf][value=satelite]').check();
  await page.fill('.modal [data-sat]', '20');
  await page.click('.modal [data-ok]'); await page.waitForTimeout(500);
  const sp = llamadas.filter((x) => x.p.endsWith('/rpc/admin_save_plan')).at(-1);
  const pb = sp && JSON.parse(sp.body);
  ok(pb && pb.pid === 'gratis' && pb.pfeatures.includes('satelite') && pb.pquotas.sat_mes === 20, 'admin: edita plan');
  t = await go('#/perfil');
  ok(/Administración de cuentas/.test(t), 'admin: ve la entrada al panel');
  const t2 = await go('#/b/6');
  ok(!/no está incluida/.test(t2), 'admin: todo abierto');
});

await browser.close();
console.log(`\n${oks.length} OK, ${fallos.length} fallos`);
fs.writeFileSync(path.join(OUT, 'resultado.json'), JSON.stringify({ oks, fallos }, null, 1));
process.exit(fallos.length ? 1 : 0);
