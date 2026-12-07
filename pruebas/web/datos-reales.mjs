// Verifica que cada herramienta que depende de internet traiga DATOS REALES (no solo que abra).
// Lote de prueba en Neiva (Huila). Corre en GitHub Actions, que tiene red real.
// Uso: node pruebas/web/datos-reales.mjs <url-base> <salida> [web|app]
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const BASE = process.argv[2] || 'http://127.0.0.1:8080/';
const OUT = process.argv[3] || 'resultados-datos';
const MODE = process.argv[4] || 'web';
fs.mkdirSync(path.join(OUT, 'capturas'), { recursive: true });

const browser = await chromium.launch();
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
const MALO = /no se pudo|error|sin internet|sin pronóstico|failed|conecta tu cuenta|requiere tu cuenta|no hubo fechas|sin datos|no hay datos|cargando|procesando|generando/i;

/** Abre una pantalla, toca (opcional) y espera datos. `bueno` = regex que demuestra datos reales. */
async function verificar(nombre, hash, { tocar = [], bueno, espera = 60000 } = {}) {
  jsErr = []; const red0 = red.length;
  await page.evaluate((h) => { location.hash = h; }, hash);
  await page.waitForTimeout(1200);
  for (const sel of tocar) { await page.click(sel, { timeout: 5000 }).catch((e) => jsErr.push('no se pudo tocar ' + sel)); await page.waitForTimeout(800); }
  const t0 = Date.now(); let t = '';
  while (Date.now() - t0 < espera) {
    t = await texto();
    if (bueno.test(t) && !/cargando|procesando|generando|consultando/i.test(t)) break;
    await page.waitForTimeout(1500);
  }
  const ok = bueno.test(t);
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
  await c.save(l); return l.id;
}, pid);

// mapas base: deben bajar teselas
await page.evaluate((h) => { location.hash = h; }, `#/p/${pid}/mapa`);
await page.waitForTimeout(6000);
const teselas = red.filter((r) => /arcgisonline|openstreetmap|opentopomap/.test(r.host));
const tesOK = teselas.filter((r) => r.status === 200).length;
resultados.push({ nombre: 'Mapa base (teselas satelitales)', hash: `#/p/${pid}/mapa`, ok: tesOK > 3, aviso: tesOK > 3 ? '' : `solo ${tesOK} teselas`, extracto: `${tesOK} de ${teselas.length} teselas descargadas`, captura: await shot('mapa-base') });
console.log(`${tesOK > 3 ? 'OK   ' : 'FALLA'} Mapa base: ${tesOK}/${teselas.length} teselas`);

const num = /\d+[,.]?\d*\s*(°C|°|mm|%)/;
await verificar('Lote: pestaña Clima y riego', `#/p/${pid}/lote/${lid}`, { tocar: ['[data-t="clima"]'], bueno: num });
await verificar('Lluvia y grados-día', `#/p/${pid}/clima/${lid}`, { bueno: /(mm|°C|GDD|grados)/i });
await verificar('Lote: NDVI serie 12 meses', `#/p/${pid}/lote/${lid}`, { tocar: ['[data-t="ndvi"]', '[data-ndvi]'], bueno: /NDVI más reciente|Fechas útiles/, espera: 120000 });
await verificar('Lote: mapa NDVI reciente', `#/p/${pid}/lote/${lid}`, { tocar: ['[data-t="ndvi"]', '[data-ndvimg]'], bueno: /NDVI.*\d{4}|\d,\d\d/, espera: 120000 });
await verificar('Satélite del lote', `#/p/${pid}/sat/${lid}`, { bueno: /\d{1,2} (de )?[a-z]{3,}\.? (de )?\d{4}|\b20\d\d-\d\d-\d\d\b|nubes?\s*\d/i, espera: 90000 });
await verificar('Suelo SoilGrids', `#/p/${pid}/suelo/${lid}`, { bueno: /pH|arcilla|carbono/i, espera: 90000 });
await verificar('Comparar fechas', `#/p/${pid}/comparar/${lid}`, { bueno: /\d{4}/, espera: 90000 });
await verificar('Fecha de cosecha', `#/p/${pid}/cosecha`, { bueno: /\d/, espera: 60000 });

const res = { modo: MODE, pid, lid, resultados, red: red.filter((r) => !/arcgisonline|openstreetmap|opentopomap/.test(r.host)) };
fs.writeFileSync(path.join(OUT, 'datos.json'), JSON.stringify(res, null, 1));
const malos = resultados.filter((r) => !r.ok);
console.log(`\nDATOS REALES (${MODE}): ${resultados.length - malos.length}/${resultados.length} con datos. Sin datos: ${malos.map((r) => r.nombre).join(', ') || 'ninguno'}`);
await browser.close();
process.exit(malos.length ? 1 : 0);
