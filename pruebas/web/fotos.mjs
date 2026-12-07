// Flujo real de fotos: tomar/elegir foto → procesar → ver el resultado de cada herramienta.
// Usa fotos reales (PlantVillage para hojas; foto de dron con EXIF si hay). Nombre de archivo: <Clase>__<n>.jpg
// Uso: node pruebas/web/fotos.mjs <url-base> <carpeta-fotos> <salida> [web|app]
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const BASE = process.argv[2] || 'http://127.0.0.1:8080/';
const FOTOS = process.argv[3] || 'fotos';
const OUT = process.argv[4] || 'resultados-fotos';
const MODE = process.argv[5] || 'web';
fs.mkdirSync(path.join(OUT, 'capturas'), { recursive: true });
const todas = fs.readdirSync(FOTOS).filter((f) => /\.(jpe?g|png)$/i.test(f)).map((f) => path.join(FOTOS, f));
const hojas = todas.filter((f) => /___/.test(path.basename(f)));
const unaHoja = hojas[0] || todas[0];
if (!unaHoja) { console.log('Sin fotos de prueba'); process.exit(1); }

const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['iPhone 15 Pro'], locale: 'es-CO', timezoneId: 'America/Bogota',
  geolocation: { latitude: 2.9895, longitude: -75.303 }, permissions: ['geolocation'], serviceWorkers: 'block' });
if (MODE === 'app') await ctx.addInitScript(() => { window.webkit = { messageHandlers: { lumetra: { postMessage: () => {} } } }; });
const page = await ctx.newPage();
let errs = [];
page.on('pageerror', (e) => errs.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/i.test(m.text())) errs.push(m.text()); });
const res = []; let n = 0;
const shot = async (name) => { const f = `${String(++n).padStart(2, '0')}-${name.replace(/[^\w-]+/g, '_')}.png`; await page.screenshot({ path: path.join(OUT, 'capturas', f), fullPage: true }).catch(() => {}); return f; };
const ir = async (h) => { await page.evaluate((h) => { location.hash = h; }, h); await page.waitForTimeout(1500); };
const reg = async (nombre, ok, detalle) => { const r = { nombre, ok: !!ok && !errs.length, detalle, errores: [...errs], captura: await shot(nombre) }; res.push(r); console.log(`${r.ok ? 'OK   ' : 'FALLA'} ${nombre}: ${detalle}${errs.length ? ' · errores: ' + errs.join(' | ') : ''}`); errs = []; };

/** Toca el botón y entrega la foto por el selector de archivos (como al tomarla con la cámara). */
async function foto(selector, file) {
  const fc = page.waitForEvent('filechooser', { timeout: 6000 });
  await page.click(selector, { timeout: 5000 });
  const ch = await fc; await ch.setFiles(file);
}

await page.goto(BASE + (MODE === 'app' ? 'index.html?app=1' : ''), { waitUntil: 'load' });
await page.waitForTimeout(2600);
await page.click('[data-local]'); await page.waitForTimeout(600);
await page.click('[data-new]'); await page.fill('.modal input[name="name"]', 'Finca fotos'); await page.click('.modal [data-ok]'); await page.waitForTimeout(1000);
const pid = (await page.evaluate(() => location.hash)).split('/')[2];

// 1. Cultivo y sanidad: foto → cobertura e índices RGB + máscara
try {
  await ir(`#/p/${pid}/e/crop/nuevo`);
  await foto('[data-photo]', unaHoja);
  await page.waitForFunction(() => +(document.querySelector('[name="canopyCoverPct"]')?.value || 0) > 0 && document.querySelectorAll('[data-ph] img').length >= 2, null, { timeout: 20000 });
  const v = await page.evaluate(() => ['canopyCoverPct', 'exg', 'vari', 'gli', 'greenIndexClass'].map((k) => `${k}=${document.querySelector(`[name="${k}"]`)?.value}`).join(' '));
  await reg('Cultivo y sanidad: foto → índices', true, v);
} catch (e) { await reg('Cultivo y sanidad: foto → índices', false, e.message.split('\n')[0]); }

// 2. Herramienta Índices RGB
try {
  await ir('#/t/rgb');
  await foto('[data-p]', unaHoja);
  await page.waitForSelector('[data-r] .kpis', { timeout: 20000 });
  await reg('Índices RGB', true, (await page.innerText('[data-r]')).replace(/\s+/g, ' ').slice(0, 160));
} catch (e) { await reg('Índices RGB', false, e.message.split('\n')[0]); }

// 3. Foto en un registro cualquiera (árbol)
try {
  await ir(`#/p/${pid}/e/tree/nuevo`);
  if (await page.$('[data-addphoto]')) {
    await foto('[data-addphoto]', unaHoja);
    await page.waitForSelector('[data-thumbs] img', { timeout: 20000 });
    await reg('Foto en registro de árbol', true, 'miniatura visible');
  } else await reg('Foto en registro de árbol', true, 'este registro no tiene botón de foto (omitido)');
} catch (e) { await reg('Foto en registro de árbol', false, e.message.split('\n')[0]); }

// 4. Nota de campo con foto
try {
  await ir(`#/p/${pid}/notas`);
  await foto('[data-new]', unaHoja);
  await page.waitForFunction(() => /\/nota\//.test(location.hash) && document.querySelectorAll('#main img').length > 0, null, { timeout: 25000 });
  const imgs = await page.evaluate(() => document.querySelectorAll('#main img').length);
  await reg('Nota de campo con foto', imgs > 0, `${imgs} fotos visibles en la nota, con GPS: ${await page.evaluate(() => /Sin GPS/.test(document.querySelector('#main').innerText) ? 'no' : 'sí')}`);
} catch (e) { await reg('Nota de campo con foto', false, e.message.split('\n')[0]); }

// 5. IA de enfermedades: cada foto con su clase real → diagnóstico
const iaRes = [];
for (const f of hojas) {
  try {
    await ir(`#/p/${pid}/ia`);
    const cultivo = /^Potato/.test(path.basename(f)) ? 'papa' : /^Tomato/.test(path.basename(f)) ? 'tomate' : /^Corn/.test(path.basename(f)) ? 'maiz' : /^Coffee|cafe/i.test(path.basename(f)) ? 'cafe' : '';
    const sel = await page.$('#main select');
    if (sel && cultivo) { const opts = await sel.evaluate((s) => [...s.options].map((o) => o.value)); if (!opts.includes(cultivo)) { iaRes.push(`${path.basename(f)}: sin modelo de ${cultivo}`); continue; } await sel.selectOption(cultivo); await page.waitForTimeout(600); }
    const cam = await page.$('input[data-cam]:not([capture])') || await page.$('input[data-cam]');
    if (!cam) throw new Error('no hay botón de foto en IA');
    await cam.setInputFiles(f);
    await page.waitForFunction(() => /\d+\s*%/.test(document.querySelector('.diag h3')?.innerText || '') || document.querySelector('#main p.red'), null, { timeout: 60000 });
    const h = await page.evaluate(() => document.querySelector('.diag h3')?.innerText || document.querySelector('#main p.red')?.innerText);
    iaRes.push(`${path.basename(f)} → ${h}`);
    if (iaRes.length <= 3) await shot('IA ' + path.basename(f));
  } catch (e) { iaRes.push(`${path.basename(f)} → FALLA ${e.message.split('\n')[0]}`); }
}
if (hojas.length) await reg('IA de enfermedades (fotos reales)', iaRes.length && !iaRes.some((x) => /FALLA|red/.test(x)), iaRes.join(' || '));

fs.writeFileSync(path.join(OUT, 'fotos.json'), JSON.stringify(res, null, 1));
const malos = res.filter((r) => !r.ok);
console.log(`\nFOTOS (${MODE}): ${res.length - malos.length}/${res.length} flujos OK`);
await browser.close();
process.exit(malos.length ? 1 : 0);
