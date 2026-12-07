// Recorrido automático de la web de Lumetra en un iPhone emulado (Playwright).
// Uso: node pruebas/web/recorrido.mjs <url-base> <salida> [web|app]
//   web: Safari normal (PWA, service worker, prueba sin red)
//   app: como dentro de la app nativa (?app=1 + puente window.webkit.messageHandlers.lumetra simulado)
// Visita cada pestaña, cada bloque del proyecto y cada herramienta; vuelve con «‹ Atrás»;
// toca los botones de cada pantalla; mide tiempos; falla si hay errores JS, pantallas vacías o cuelgues.
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.argv[2] || 'http://127.0.0.1:8080/';
const OUT = process.argv[3] || 'resultados-web';
const MODE = process.argv[4] || 'web';
fs.mkdirSync(path.join(OUT, 'capturas'), { recursive: true });

const fallos = [], pantallas = [], avisos = [];
const lento = 3000;          // ms: pantalla lenta
const colgado = 10000;       // ms: se considera colgada
const PELIGRO = /promediar|conectar|bluetooth|puerto serie|dictar|micr[oó]fono|imprimir|eliminar|borrar|salir|cerrar sesi|restaurar|restablec|subir|sincroniz|ingresar|crear cuenta|actualizar|grabar|iniciar|detener|compartir|enviar|descargar copia/i;

const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const ctx = await browser.newContext({
  ...devices['iPhone 15 Pro'],
  locale: 'es-CO', timezoneId: 'America/Bogota',
  geolocation: { latitude: 2.9273, longitude: -75.2819 }, permissions: ['geolocation', 'camera'],
  acceptDownloads: true,
  serviceWorkers: MODE === 'web' ? 'allow' : 'block',
});
const puente = [];
if (MODE === 'app') {
  await ctx.exposeFunction('__lumetraNative', (m) => { puente.push(m); });
  await ctx.addInitScript(() => { window.webkit = { messageHandlers: { lumetra: { postMessage: (m) => window.__lumetraNative(m) } } }; });
}
const page = await ctx.newPage();
let errs = [];
page.on('pageerror', (e) => errs.push('JS: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|tile|favicon/i.test(m.text())) errs.push('consola: ' + m.text()); });
page.on('filechooser', () => {});
page.on('dialog', (d) => d.dismiss().catch(() => {}));

const url = BASE + (MODE === 'app' ? 'index.html?app=1' : '');
let n = 0;
const shot = async (name) => { const f = `${String(++n).padStart(3, '0')}-${name.replace(/[^\w-]+/g, '_').slice(0, 60)}.png`; await page.screenshot({ path: path.join(OUT, 'capturas', f) }).catch(() => {}); return f; };
const cerrarModales = () => page.evaluate(() => { for (const m of document.querySelectorAll('.modal')) m.parentNode.removeChild(m); }).catch(() => {});
const responde = () => Promise.race([page.evaluate(() => 1).then(() => true).catch(() => false), new Promise((r) => setTimeout(() => r(false), colgado))]);

async function esperarRender(prevMain) {
  const t0 = Date.now();
  await page.waitForFunction((old) => { const m = document.querySelector('#main'); return m && m !== old && m.innerText.trim().length > 0; }, prevMain, { timeout: colgado }).catch(() => {});
  return Date.now() - t0;
}

async function ir(hash, etiqueta) {
  errs = [];
  await cerrarModales();
  const old = await page.evaluateHandle(() => document.querySelector('#main'));
  const t0 = Date.now();
  await page.evaluate((h) => { if (location.hash === h) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = h; }, hash);
  const msr = await esperarRender(old);
  const ok = await responde();
  const ms = Date.now() - t0;
  if (process.env.DEBUG) console.log(hash, msr, ms);
  const info = await page.evaluate(() => ({
    titulo: document.querySelector('#title')?.textContent || '',
    texto: (document.querySelector('#main')?.innerText || '').trim(),
    desborde: document.documentElement.scrollWidth > window.innerWidth + 2,
    hash: location.hash,
  })).catch(() => ({ texto: '', titulo: '', hash }));
  const r = { hash, etiqueta, titulo: info.titulo, ms, errores: [...errs] };
  if (!ok) fallos.push(`${hash}: CUELGUE (no responde en ${colgado / 1000} s)`);
  if (/^Error:/m.test(info.texto)) fallos.push(`${hash}: pantalla con error: ${info.texto.split('\n').find((l) => l.startsWith('Error'))}`);
  if (/Página no encontrada/.test(info.texto)) fallos.push(`${hash}: ruta no encontrada (enlace roto)`);
  if (info.texto.length < 15 && !String(info.hash).includes('/nativa/')) fallos.push(`${hash}: pantalla vacía`);
  if (errs.length) fallos.push(`${hash}: ${errs.join(' | ')}`);
  if (ms > lento) avisos.push(`${hash}: lenta (${ms} ms)`);
  if (info.desborde) avisos.push(`${hash}: contenido más ancho que la pantalla`);
  r.captura = await shot(etiqueta || hash);
  pantallas.push(r);
  return info;
}

async function probarAtras(hash) {
  const back = await page.$('#back:not([hidden])');
  if (!back) return;
  const href = await back.getAttribute('href');
  const old = await page.evaluateHandle(() => document.querySelector('#main'));
  await back.click({ timeout: 3000 }).catch(() => fallos.push(`${hash}: no se pudo tocar «‹ Atrás»`));
  await esperarRender(old);
  const h = await page.evaluate(() => location.hash);
  if (h !== href && !(href === '#/' && (h === '' || h === '#/'))) fallos.push(`${hash}: «‹ Atrás» llevó a ${h} en vez de ${href}`);
}

const enlaces = () => page.evaluate(() => [...new Set([...document.querySelectorAll('#main a[href^="#/"]')].map((a) => a.getAttribute('href')))]);

async function probarBotones(hash) {
  const total = await page.evaluate(() => document.querySelectorAll('#main button').length);
  for (let i = 0; i < Math.min(total, 25); i++) {
    errs = [];
    const txt = await page.evaluate((i) => { const b = document.querySelectorAll('#main button')[i]; if (!b) return null; if (b.matches('[data-go],[data-a],[data-b],[data-con]')) return 'Promediar/Conectar (omitido)'; return (b.innerText || b.getAttribute('aria-label') || '').trim(); }, i);
    if (txt === null || PELIGRO.test(txt)) continue;
    const b = (await page.$$('#main button'))[i];
    if (!b || !(await b.isVisible().catch(() => false))) continue;
    await b.click({ timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(350);
    if (!(await responde())) { fallos.push(`${hash}: CUELGUE al tocar «${txt}»`); break; }
    if (await page.$('.modal')) await shot(`${hash}-${txt}`);
    if (errs.length) fallos.push(`${hash}: al tocar «${txt}»: ${errs.join(' | ')}`);
    await cerrarModales();
    const h = await page.evaluate(() => location.hash);
    if (h !== hash) { await ir(hash, hash + ' (vuelta)'); pantallas.pop(); }
  }
}

// ---------- arranque ----------
const t0 = Date.now();
await page.goto(url, { waitUntil: 'load' });
await page.waitForSelector('#main', { timeout: 20000 });
await page.waitForTimeout(1600);
await shot('inicio-bienvenida');
const tArranque = Date.now() - t0;
await page.click('[data-local]');
await page.waitForTimeout(500);
await shot('inicio-sin-cuenta');

// crear un proyecto de prueba
await page.click('[data-new]');
await page.fill('.modal input[name="name"]', 'Finca de prueba').catch(() => page.fill('.modal input', 'Finca de prueba'));
await page.click('.modal [data-ok]');
await page.waitForTimeout(800);
const pid = (await page.evaluate(() => location.hash)).split('/')[2];
if (!pid) fallos.push('No se pudo crear el proyecto de prueba');
// datos de ejemplo para que existan las pantallas de lote, satélite, suelo y árbol
if (pid) await page.evaluate(async (pid) => {
  const c = await import('./js/core.js');
  const l = c.defaults('lot', pid);
  Object.assign(l, { name: 'Lote 1', crop: 'Café', areaHa: 1.2, perimeterM: 440, centerLat: 2.9275, centerLon: -75.2815,
    boundaryJSON: JSON.stringify([[2.927, -75.282], [2.928, -75.282], [2.928, -75.281], [2.927, -75.281]]) });
  await c.save(l);
  const t = c.defaults('tree', pid); Object.assign(t, { lotID: l.id, code: 'A1', dbhCm: 22, heightM: 7, latitude: 2.9274, longitude: -75.2816 }); await c.save(t);
  const s = c.defaults('soil', pid); Object.assign(s, { lotID: l.id, sampleCode: 'S1', pH: 5.2, organicMatterPct: 4, latitude: 2.9274, longitude: -75.2816 }); await c.save(s);
}, pid).catch((e) => fallos.push('No se pudieron crear datos de ejemplo: ' + e.message));

// ---------- recorrido por anchura ----------
const vistos = new Set();
const barra = await page.evaluate(() => [...document.querySelectorAll('nav a[href^="#/"], header a[href^="#/"]:not(#back)')].map((a) => a.getAttribute('href')));
const cola = [...new Set(['#/', ...barra, '#/mapa', '#/t', '#/perfil', ...(pid ? [`#/p/${pid}`] : [])])];
const limite = Number(process.env.LIMITE || 260);
while (cola.length && vistos.size < limite) {
  const h = cola.shift();
  if (vistos.has(h)) continue;
  vistos.add(h);
  await ir(h, h);
  if (h.includes('/nativa/')) continue;
  for (const l of await enlaces()) if (!vistos.has(l) && !cola.includes(l)) cola.push(l);
  await probarBotones(h);
  await ir(h, h + ' (recarga)').catch(() => {});
  pantallas.pop();
  await probarAtras(h);
}

// ---------- puente con la app nativa ----------
if (MODE === 'app' && pid) {
  for (const k of ['arbol', 'acopio', 'seccion', 'escaner', 'ia']) {
    puente.length = 0;
    await ir(`#/p/${pid}/nativa/${k}`, `nativa-${k}`);
    await page.waitForTimeout(400);
    if (!puente.some((m) => m.type === 'open' && m.key === k && m.pid === pid)) fallos.push(`#/p/${pid}/nativa/${k}: no pidió abrir la pantalla nativa`);
  }
}

// ---------- sin red ----------
let sinRed = 'no aplica';
if (MODE === 'web') {
  await page.waitForTimeout(2500); // que el service worker termine de guardar
  await ctx.setOffline(true);
  const t1 = Date.now();
  try {
    await page.reload({ waitUntil: 'load', timeout: 20000 });
    await page.waitForSelector('#main', { timeout: 15000 });
    await page.evaluate(() => { location.hash = '#/'; });
    await page.waitForFunction(() => (document.querySelector('#main')?.innerText || '').includes('Finca de prueba'), null, { timeout: 15000 });
    sinRed = `OK: abre sin red en ${Date.now() - t1} ms y muestra el proyecto guardado`;
    await shot('sin-red-inicio');
    await ir(`#/p/${pid}`, 'sin-red-proyecto');
    await ir('#/t', 'sin-red-herramientas');
  } catch (e) { sinRed = 'FALLA: ' + e.message.split('\n')[0]; fallos.push('Sin red: ' + sinRed); await shot('sin-red-falla'); }
  await ctx.setOffline(false);
}

const res = { modo: MODE, arranqueMs: tArranque, pantallas: pantallas.length, fallos: [...new Set(fallos)], avisos: [...new Set(avisos)], sinRed, lista: pantallas };
fs.writeFileSync(path.join(OUT, 'resultado.json'), JSON.stringify(res, null, 1));
console.log(`Modo ${MODE}: ${pantallas.length} pantallas, ${res.fallos.length} fallos, ${res.avisos.length} avisos. Sin red: ${sinRed}`);
res.fallos.forEach((f) => console.log('FALLO  ' + f));
res.avisos.forEach((f) => console.log('aviso  ' + f));
await browser.close();
process.exit(res.fallos.length ? 1 : 0);
