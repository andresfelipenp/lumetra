// Verifica que cada herramienta que depende de internet traiga DATOS REALES (no solo que abra).
// Lote de prueba en Neiva (Huila). Corre en GitHub Actions, que tiene red real.
// Uso: node pruebas/web/datos-reales.mjs <url-base> <salida> [web|app]
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const { chromium, webkit, devices } = createRequire(import.meta.url)('playwright');
// MOTOR=webkit: el mismo motor de Safari y de la app nativa del iPhone (WKWebView)
const MOTOR = process.env.MOTOR === 'webkit' ? webkit : chromium;

const BASE = process.argv[2] || 'http://127.0.0.1:8080/';
const OUT = process.argv[3] || 'resultados-datos';
const MODE = process.argv[4] || 'web';
fs.mkdirSync(path.join(OUT, 'capturas'), { recursive: true });

const browser = await MOTOR.launch();
const ctx = await browser.newContext({ ...devices['iPhone 15 Pro'], locale: 'es-CO', timezoneId: 'America/Bogota',
  geolocation: { latitude: 2.9273, longitude: -75.2819 }, permissions: ['geolocation'], serviceWorkers: 'block' });
if (MODE === 'app') await ctx.addInitScript(() => { window.webkit = { messageHandlers: { lumetra: { postMessage: () => {} } } }; });
const page = await ctx.newPage();
const red = [];   // peticiones a servicios externos
page.on('response', (r) => { const u = new URL(r.url()); if (u.hostname !== '127.0.0.1') red.push({ host: u.hostname, path: u.pathname.slice(0, 60), status: r.status() }); });
page.on('requestfailed', (r) => { const u = new URL(r.url()); if (u.hostname !== '127.0.0.1') red.push({ host: u.hostname, path: u.pathname.slice(0, 60), status: 'FALLÓ ' + (r.failure()?.errorText || '') }); });
let jsErr = [];
page.on('pageerror', (e) => jsErr.push(e.message));

const resultados = [];
let n = 0;
const shot = async (name) => { const f = `${String(++n).padStart(2, '0')}-${name.replace(/[^\w-]+/g, '_')}.png`; await page.screenshot({ path: path.join(OUT, 'capturas', f), fullPage: true }).catch(() => {}); return f; };
const texto = () => page.evaluate(() => (document.querySelector('#main')?.innerText || '').replace(/\s+\n/g, '\n').trim());
const MALO = /no se pudo|error|sin internet|sin pronóstico|failed|conecta tu cuenta|no hubo fechas|sin datos|no hay datos|necesita al menos/i;

/** Abre una pantalla, toca (opcional) y espera datos. `bueno` = regex que demuestra datos reales. */
async function verificar(nombre, hash, { tocar = [], dentro = '#main', bueno, espera = 60000, despues, limpiar = false } = {}) {
  jsErr = []; const red0 = red.length;
  if (hash) { await page.evaluate((h) => { location.hash = h; }, hash); await page.waitForTimeout(1500); }
  // limpiar: vacía el contenedor antes de tocar, así un texto viejo no cuenta como resultado nuevo
  if (limpiar) await page.evaluate((sel) => document.querySelectorAll(sel).forEach((e) => { e.innerHTML = ''; }), dentro);
  for (const sel of tocar) { await page.click(sel, { timeout: 5000 }).catch((e) => jsErr.push('no se pudo tocar ' + sel)); await page.waitForTimeout(800); }
  const t0 = Date.now(); let t = '';
  const leer = () => page.evaluate((sel) => [...document.querySelectorAll(sel)].map((e) => e.innerText).join('\n').replace(/\s+\n/g, '\n').trim(), dentro).catch(() => '');
  while (Date.now() - t0 < espera) {
    t = await leer();
    if (bueno.test(t) && !/cargando|procesando|generando|consultando|descargando|buscando/i.test(t)) break;
    await page.waitForTimeout(1500);
  }
  if (despues && bueno.test(t)) { await despues(); t = (await leer()) || t; }
  const ok = bueno.test(t) && !/^(error|no se pudo)/im.test(t);
  const malo = (t.match(MALO) || [])[0];
  const externas = red.slice(red0).filter((r) => !/arcgisonline|openstreetmap|opentopomap/.test(r.host));
  const r = { nombre, hash, ok, segundos: Math.round((Date.now() - t0) / 1000), aviso: ok ? '' : (malo || 'no aparecieron datos'),
    extracto: t.split('\n').filter(Boolean).slice(0, 14).join(' · ').slice(0, 600), red: externas, errores: jsErr, captura: await shot(nombre) };
  resultados.push(r);
  console.log(`${ok ? 'OK   ' : 'FALLA'} ${nombre} (${r.segundos} s) ${ok ? '' : '→ ' + r.aviso}`);
  console.log('      ' + r.extracto.slice(0, 300));
  if (externas.length) console.log('      red: ' + externas.map((x) => `${x.host}${x.path} ${x.status}`).join(' | '));
  return r;
}

await page.goto(BASE + (MODE === 'app' ? 'index.html?app=1' : ''), { waitUntil: 'load' });
await page.waitForTimeout(2600);
await page.click('[data-local]');
await page.waitForTimeout(800);
await page.click('[data-new]');
await page.fill('.modal input[name="name"]', 'Finca Neiva (prueba de datos)');
await page.click('.modal [data-ok]');
await page.waitForTimeout(1000);
const pid = (await page.evaluate(() => location.hash)).split('/')[2];
// lote real de ~4 ha en zona agrícola al norte de Neiva
const lid = await page.evaluate(async (pid) => {
  const c = await import('./js/core.js');
  const l = c.defaults('lot', pid);
  const pts = [[2.9905, -75.3040], [2.9905, -75.3020], [2.9885, -75.3020], [2.9885, -75.3040]];
  Object.assign(l, { name: 'Lote Neiva', crop: 'Café', areaHa: 4.9, perimeterM: 888, centerLat: 2.9895, centerLon: -75.3030, boundaryJSON: JSON.stringify(pts), plantingDate: '2026-06-01' });
  await c.save(l);
  // segundo lote de ciclo corto (maíz) para que la fecha de cosecha se calcule por siembra + ciclo
  const m = c.defaults('lot', pid);
  Object.assign(m, { name: 'Lote maíz', crop: 'Maíz', areaHa: 2.4, centerLat: 2.9870, centerLon: -75.3010, plantingDate: '2026-09-15',
    boundaryJSON: JSON.stringify([[2.9878, -75.3018], [2.9878, -75.3002], [2.9862, -75.3002], [2.9862, -75.3018]]) });
  await c.save(m);
  return l.id;
}, pid);

// mapas base: deben bajar teselas
await page.evaluate((h) => { location.hash = h; }, `#/p/${pid}/mapa`);
await page.waitForTimeout(6000);
const teselas = red.filter((r) => /arcgisonline|openstreetmap|opentopomap/.test(r.host));
const tesOK = teselas.filter((r) => r.status === 200).length;
resultados.push({ nombre: 'Mapa base (teselas satelitales)', hash: `#/p/${pid}/mapa`, ok: tesOK > 3, aviso: tesOK > 3 ? '' : `solo ${tesOK} teselas`, extracto: `${tesOK} de ${teselas.length} teselas descargadas`, captura: await shot('mapa-base') });
console.log(`${tesOK > 3 ? 'OK   ' : 'FALLA'} Mapa base: ${tesOK}/${teselas.length} teselas`);

await verificar('Clima del lote (pronóstico y riego)', `#/p/${pid}/lote/${lid}`, { tocar: ['[data-t="clima"]'], dentro: '[data-w]', bueno: /\d+(,\d+)?\s*°/ });
await verificar('Lluvia próximas 4 h y grados-día', `#/p/${pid}/clima/${lid}`, { bueno: /\d+(,\d+)?\s*mm/ });
await verificar('NDVI: serie de 12 meses', `#/p/${pid}/lote/${lid}`, { tocar: ['[data-t="ndvi"]', '[data-ndvi]'], dentro: '[data-nd]', bueno: /NDVI más reciente[\s\S]*\d,\d/, espera: 150000 });
await verificar('NDVI: mapa reciente', `#/p/${pid}/lote/${lid}`, { tocar: ['[data-t="ndvi"]', '[data-ndvimg]'], dentro: '[data-ndm]', bueno: /NDVI medio[\s\S]*\d,\d/, espera: 150000 });
await verificar('NDVI contrastado (pestaña NDVI del lote)', null, { tocar: ['[data-ndcon]'], dentro: '[data-ndm]', bueno: /NDVI medio[\s\S]*\d,\d/, espera: 150000, limpiar: true });
await verificar('Satélite: buscar fechas despejadas', `#/p/${pid}/sat/${lid}`, { tocar: ['[data-dates]'], bueno: /(\d{1,2} (de )?[a-zé]{3,}\.?( de)? \d{4})|(20\d\d-\d\d-\d\d)/i, espera: 150000 });
// abrir la primera fecha y ver el mapa del índice con su media
await verificar('Satélite: mapa del índice en una fecha', null, { tocar: ['#main [data-d], #main button[data-date], #main .dates button, #main .chips button'], dentro: '[data-info]', bueno: /media\s+\d/, espera: 120000,
  despues: async () => {
    const guardar = async () => { await page.click('[data-savedate]', { timeout: 5000 }).catch(() => jsErr.push('no se pudo tocar [data-savedate]')); await page.waitForTimeout(4000); };
    await guardar();
    const chips = await page.$$('#main [data-d]');
    if (chips[1]) {
      await chips[1].click();
      await page.waitForFunction(() => { const t = document.querySelector('[data-info]')?.innerText || ''; return /media\s+\d/.test(t) && !/Descargando/.test(t); }, null, { timeout: 90000 }).catch(() => {});
      await guardar();
    }
  } });
// NDVI contrastado (estiramiento de colores) sobre la misma fecha
const nMapas = () => page.evaluate(async () => (await import('./js/core.js')).list('zonemap').length).catch(() => -1);
{ const n = await nMapas(); resultados.push({ nombre: 'Satélite: guardar 2 fechas como mapa', ok: n >= 2, aviso: n >= 2 ? '' : `solo ${n} mapas guardados`, segundos: 0, extracto: '', red: [], errores: [] }); console.log(`${n >= 2 ? 'OK   ' : 'FALLA'} Satélite: guardar 2 fechas como mapa → ${n} mapas`); }
await verificar('Satélite: NDVI contrastado', null, { tocar: ['[data-stretch]'], dentro: '[data-info]', bueno: /media\s+\d/, espera: 90000, limpiar: true });
await verificar('Satélite: color real', null, { tocar: ['[data-tc]'], dentro: '[data-leg]', bueno: /Color real/i, espera: 90000, limpiar: true });
await verificar('Satélite: comparar dos fechas', null, { tocar: ['[data-cmp]'], dentro: '[data-cmpout]', bueno: /\d,\d/, espera: 150000, limpiar: true });
await verificar('Satélite: zonas débiles', null, { tocar: ['[data-t="deb"]', '[data-deb]'], dentro: '[data-debout]', bueno: /\d/, espera: 180000, limpiar: true });
await verificar('Satélite: zonas de productividad', null, { tocar: ['[data-t="zon"]', '[data-zrun]'], dentro: '[data-zout]', bueno: /\d,\d|\d+\s*ha/, espera: 240000, limpiar: true,
  despues: async () => { await page.click('[data-zsave]', { timeout: 5000 }).catch(() => jsErr.push('no se pudo tocar [data-zsave]')); await page.waitForTimeout(3000); } });
console.log(`      mapas guardados del lote: ${await nMapas()}`);
// la prescripción y el muestreo usan los mapas guardados: se vuelve a abrir la pantalla para que los liste
await page.evaluate(() => { location.hash = '#/'; }); await page.waitForTimeout(1200);
await verificar('Satélite: dosis variable (prescripción)', `#/p/${pid}/sat/${lid}`, { tocar: ['[data-t="rx"]', '[data-rcalc]'], dentro: '[data-rout]', bueno: /\d+(,\d+)?\s*ha/, espera: 60000 });
await verificar('Satélite: puntos de muestreo por zona', null, { tocar: ['[data-t="mue"]', '[data-mrun]'], dentro: '[data-mout]', bueno: /Z\d-\d/, espera: 60000 });
await verificar('Suelo SoilGrids (pH, textura, carbono)', `#/p/${pid}/suelo/${lid}`, { tocar: ['[data-q]'], dentro: '[data-out]', bueno: /\d+,\d/, espera: 240000 });
await verificar('Comparar fechas guardadas', `#/p/${pid}/comparar/${lid}`, { bueno: /\d+,\d/, espera: 60000 });
await verificar('Fecha probable de cosecha', `#/p/${pid}/cosecha`, { bueno: /\d{1,2} (de )?[a-zé]{3,}|20\d\d/i, espera: 60000 });

// La versión publicada no tiene este arreglo hasta fusionar: CDSE_CAIDO=0 lo omite allí.
if (process.env.CDSE_CAIDO !== '0') {
// Caso de Andrés (13:44): hay claves de Copernicus guardadas pero el teléfono no llega a Copernicus.
// La app debe pasar sola a la fuente gratuita (misma Sentinel-2) y mostrar el NDVI, no un error.
await page.evaluate(async () => { const c = await import('./js/core.js'); c.kv.set('cfg_cdseClientID', 'cliente-prueba'); c.kv.set('cfg_cdseClientSecret', 'secreto-prueba'); c.kv.del?.('cdsePause'); c.kv.set('cdsePause', 0); });
// lote nuevo (sin nada en caché) al lado del primero
const lid2 = await page.evaluate(async (pid) => { const c = await import('./js/core.js'); const l = c.defaults('lot', pid);
  Object.assign(l, { name: 'Lote Neiva 2', crop: 'Maíz', boundaryJSON: JSON.stringify([[2.9925, -75.3040], [2.9925, -75.3020], [2.9908, -75.3020], [2.9908, -75.3040]]) }); await c.save(l); return l.id; }, pid);
await page.route(/dataspace\.copernicus\.eu/, (r) => r.abort('connectionrefused'));
await verificar('NDVI con Copernicus caído → fuente gratuita (caso de Andrés)', `#/p/${pid}/lote/${lid2}`, { tocar: ['[data-t="ndvi"]', '[data-ndvi]'], dentro: '[data-nd]', bueno: /NDVI más reciente[\s\S]*\d,\d/, espera: 150000 });
await verificar('Satélite con Copernicus caído → fechas de la fuente gratuita', `#/p/${pid}/sat/${lid2}`, { tocar: ['[data-t="img"]', '[data-dates]'], dentro: '[data-series]', bueno: /(\d{1,2} (de )?[a-zé]{3,}\.?( de)? \d{4})|(20\d\d-\d\d-\d\d)/i, espera: 150000 });
{ const t = await page.evaluate(() => document.querySelector('#main').innerText); const ok = !/no pudo contactar a Copernicus/.test(t);
  resultados.push({ nombre: 'Sin el mensaje «no pudo contactar a Copernicus»', ok, extracto: ok ? 'no aparece' : 'aparece' }); console.log(`${ok ? 'OK   ' : 'FALLA'} Sin el mensaje de Copernicus caído`); }
await page.unroute(/dataspace\.copernicus\.eu/);
}

const res = { modo: MODE, pid, lid, resultados, red: red.filter((r) => !/arcgisonline|openstreetmap|opentopomap/.test(r.host)) };
fs.writeFileSync(path.join(OUT, 'datos.json'), JSON.stringify(res, null, 1));
const malos = resultados.filter((r) => !r.ok);
console.log(`\nDATOS REALES (${MODE}): ${resultados.length - malos.length}/${resultados.length} con datos. Sin datos: ${malos.map((r) => r.nombre).join(', ') || 'ninguno'}`);
await browser.close();
process.exit(malos.length ? 1 : 0);
