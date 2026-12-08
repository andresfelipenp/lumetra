// Recorrido automático de la web de Lumetra en un iPhone emulado (Playwright).
// Uso: node pruebas/web/recorrido.mjs <url-base> <salida> [web|app]
//   web: Safari normal (PWA, service worker, prueba sin red)
//   app: como dentro de la app nativa (?app=1 + puente window.webkit.messageHandlers.lumetra simulado)
// Visita cada pestaña, cada bloque del proyecto y cada herramienta; vuelve con «‹ Atrás»;
// toca los botones de cada pantalla; mide tiempos; falla si hay errores JS, pantallas vacías o cuelgues.
import { createRequire } from 'node:module';
const { chromium, webkit, devices } = createRequire(import.meta.url)('playwright');
// MOTOR=webkit: el mismo motor de Safari y de la app nativa del iPhone (WKWebView)
const MOTOR = process.env.MOTOR === 'webkit' ? webkit : chromium;
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.argv[2] || 'http://127.0.0.1:8080/';
const OUT = process.argv[3] || 'resultados-web';
const MODE = process.argv[4] || 'web';
fs.mkdirSync(path.join(OUT, 'capturas'), { recursive: true });

const fallos = [], pantallas = [], avisos = [], calculos = {};
const lento = 3000;          // ms: pantalla lenta
const colgado = 10000;       // ms: se considera colgada
// vigilante: si la página se bloquea (bucle en el hilo principal) page.evaluate no vuelve nunca → cortar con el último paso
const ultimo = { t: Date.now(), donde: 'arranque' }; const paso = (d) => { ultimo.t = Date.now(); ultimo.donde = d; };
setInterval(() => {
  if (Date.now() - ultimo.t < 240000) return;
  const f = `CUELGUE TOTAL: la página dejó de responder 4 min en «${ultimo.donde}»`; console.log('FALLO  ' + f);
  try { fs.writeFileSync(path.join(OUT, 'resultado.json'), JSON.stringify({ modo: MODE, cortado: true, fallos: [f], lista: pantallas }, null, 1)); } catch {}
  console.log(`Modo ${MODE}: ${pantallas.length} pantallas, 1 fallos (corrida cortada).`); process.exit(1);
}, 15000).unref();
const PELIGRO = /promediar|conectar|bluetooth|puerto serie|dictar|micr[oó]fono|imprimir|eliminar|borrar|salir|cerrar sesi|restaurar|restablec|subir|sincroniz|ingresar|crear cuenta|actualizar|grabar|iniciar|detener|compartir|enviar|descargar copia/i;

// valores rotos que un usuario vería: NaN, undefined, Infinity, [object Object]
const BASURA = /\bNaN\b|\bundefined\b|(?<![\w∞])-?Infinity\b|\[object \w+\]/;
const revisarPantalla = (hash, txt) => page.evaluate(() => ({ t: document.querySelector('#main')?.innerText || '', w: document.documentElement.scrollWidth > innerWidth + 2 })).then(({ t, w }) => {
  const m = t.match(BASURA); if (m) fallos.push(`${hash}: al tocar «${txt}» aparece «${m[0]}»`);
  if (w) fallos.push(`${hash}: al tocar «${txt}» el contenido queda más ancho que la pantalla`);
}).catch(() => {});
const browser = await MOTOR.launch(process.env.MOTOR === 'webkit' ? {} : { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const ctx = await browser.newContext({
  ...devices['iPhone 15 Pro'],
  locale: 'es-CO', timezoneId: 'America/Bogota',
  geolocation: { latitude: 2.9273, longitude: -75.2819 }, permissions: process.env.MOTOR === 'webkit' ? ['geolocation'] : ['geolocation', 'camera'],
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
// WebKit informa como error de página cada fetch a otro dominio que se corta al navegar o recargar
// («... due to access control checks»): no es un error de la app, que maneja el fallo de red en pantalla.
page.on('pageerror', (e) => { if (!/due to access control checks/.test(e.message)) errs.push('JS: ' + e.message); });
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
  paso(`abrir ${hash}`); errs = [];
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
  if (info.desborde) fallos.push(`${hash}: DISEÑO ROTO: contenido más ancho que la pantalla (iOS encoge toda la página)`);
  const basura = info.texto.match(BASURA); if (basura) fallos.push(`${hash}: muestra «${basura[0]}» en pantalla`);
  r.captura = await shot(etiqueta || hash);
  pantallas.push(r);
  return info;
}

async function probarAtras(hash) {
  // en la app, las pantallas nativas (IA, LiDAR, Face ID) abren la nativa y vuelven atrás solas a los 250 ms:
  // esperar ese regreso; si ya volvió, no hay «Atrás» que probar
  if (await page.$('#main .nativeonly')) { await page.waitForTimeout(800); if (await page.evaluate((x) => location.hash !== x, hash)) return; }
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

// LLENAR=1: antes de tocar los botones llena los campos vacíos como lo haría un usuario (números
// razonables, texto corto), para que cada herramienta CALCULE de verdad y se vea si da NaN o se rompe.
const LLENAR = !!process.env.LLENAR;
async function llenarCampos() {
  await page.evaluate(() => {
    const set = (el, v) => { const d = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value'); d.set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
    for (const el of document.querySelectorAll('#main input, #main textarea')) {
      if (el.disabled || el.readOnly || el.offsetParent === null || el.value) continue;
      const t = (el.type || 'text').toLowerCase(), n = `${el.name} ${el.placeholder} ${el.closest('label')?.innerText || ''}`.toLowerCase();
      if (t === 'number') { const mn = +el.min || 0, mx = el.max ? +el.max : NaN; let v = /pendiente|%/.test(n) ? 8 : /prof|espesor|di[aá]metro|dap/.test(n) ? 25 : /lat/.test(n) ? 2.93 : /lon/.test(n) ? -75.28 : 12; if (Number.isFinite(mx) && v > mx) v = mx; if (v < mn) v = mn; set(el, String(v)); }
      else if (t === 'text' || t === 'search' || el.tagName === 'TEXTAREA') set(el, 'Prueba');
      else if (t === 'date') set(el, '2026-11-20');
    }
  }).catch(() => {});
}
async function probarBotones(hash) {
  if (LLENAR) {
    // muchas calculadoras responden al escribir (sin botón): el resultado que aparece al llenar también cuenta
    const t0 = await page.evaluate(() => document.querySelector('#main')?.innerText || '').catch(() => '');
    await llenarCampos(); await page.waitForTimeout(900);
    // los formularios que ya traen valores: cambiar el primer número (+20 %) y ver que el resultado se recalcule
    await page.evaluate(() => { const el = [...document.querySelectorAll('#main input[type=number], #main input[inputmode=decimal]')].find((e) => e.offsetParent && !e.disabled && !e.readOnly && Number.isFinite(+String(e.value).replace(',', '.')) && +String(e.value).replace(',', '.') > 0);
      if (!el) return; const v = +String(el.value).replace(',', '.') * 1.2; const d = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value'); d.set.call(el, String(+v.toFixed(3))); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }).catch(() => {});
    await page.waitForTimeout(700);
    const t1 = await page.evaluate(() => document.querySelector('#main')?.innerText || '').catch(() => '');
    const nuevo = t1.split('\n').filter((l) => l.trim() && /\d/.test(l) && !t0.includes(l)).join(' · ').slice(0, 240);
    if (nuevo) (calculos[hash] ||= []).push({ boton: '(al escribir)', resultado: nuevo });
  }
  const total = await page.evaluate(() => document.querySelectorAll('#main button').length);
  for (let i = 0; i < Math.min(total, 25); i++) {
    errs = [];
    const txt = await page.evaluate((i) => { const b = document.querySelectorAll('#main button')[i]; if (!b) return null; if (b.matches('[data-go],[data-a],[data-b],[data-con]')) return 'Promediar/Conectar (omitido)'; return (b.innerText || b.getAttribute('aria-label') || '').trim(); }, i);
    if (txt === null || PELIGRO.test(txt)) continue;
    const b = (await page.$$('#main button'))[i];
    if (!b || !(await b.isVisible().catch(() => false))) continue;
    const antes = LLENAR ? await page.evaluate(() => document.querySelector('#main')?.innerText || '').catch(() => '') : '';
    paso(`${hash} · tocar «${txt}»`); await b.click({ timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(LLENAR ? 1500 : 350);
    if (LLENAR && !(await page.$('.modal'))) {
      const despues = await page.evaluate(() => document.querySelector('#main')?.innerText || '').catch(() => '');
      if (despues !== antes && /\d/.test(despues)) {
        const nuevo = despues.split('\n').filter((l) => l.trim() && !antes.includes(l)).join(' · ').slice(0, 240);
        (calculos[hash] ||= []).push({ boton: txt, resultado: nuevo });
        if (calculos[hash].length === 1) await shot(`${hash}-resultado-${txt}`);
      }
    }
    if (!(await responde())) { fallos.push(`${hash}: CUELGUE al tocar «${txt}»`); break; }
    if (await page.$('.modal')) await shot(`${hash}-${txt}`);
    if (errs.length) fallos.push(`${hash}: al tocar «${txt}»: ${errs.join(' | ')}`);
    await revisarPantalla(hash, txt);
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

const res = { modo: MODE, arranqueMs: tArranque, pantallas: pantallas.length, fallos: [...new Set(fallos)], avisos: [...new Set(avisos)], sinRed, calculos, lista: pantallas };
fs.writeFileSync(path.join(OUT, 'resultado.json'), JSON.stringify(res, null, 1));
if (LLENAR) {
  const sin = [...new Set(pantallas.map((p) => p.hash.replace(/ \(.*$/, '')))].filter((h) => !calculos[h]);
  console.log(`Herramientas que mostraron un resultado al llenar y calcular: ${Object.keys(calculos).length}`);
  for (const [h, c] of Object.entries(calculos)) console.log(`  ✓ ${h}: ${c.map((x) => `«${x.boton}» → ${x.resultado.slice(0, 120)}`).join(' | ')}`);
  console.log(`Pantallas sin resultado nuevo al tocar sus botones (${sin.length}): ${sin.join(' ')}`);
}
console.log(`Modo ${MODE}: ${pantallas.length} pantallas, ${res.fallos.length} fallos, ${res.avisos.length} avisos. Sin red: ${sinRed}`);
res.fallos.forEach((f) => console.log('FALLO  ' + f));
res.avisos.forEach((f) => console.log('aviso  ' + f));
await browser.close();
process.exit(res.fallos.length ? 1 : 0);
