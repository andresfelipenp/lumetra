// Flujo real de fotos: tomar/elegir foto → procesar → ver el resultado de cada herramienta.
// Usa fotos reales (PlantVillage para hojas; foto de dron con EXIF si hay). Nombre de archivo: <Clase>__<n>.jpg
// Uso: node pruebas/web/fotos.mjs <url-base> <carpeta-fotos> <salida> [web|app]
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const { chromium, webkit, devices } = createRequire(import.meta.url)('playwright');
// MOTOR=webkit: el mismo motor de Safari y de la app nativa del iPhone (WKWebView)
const MOTOR = process.env.MOTOR === 'webkit' ? webkit : chromium;

const BASE = process.argv[2] || 'http://127.0.0.1:8080/';
const FOTOS = process.argv[3] || 'fotos';
const OUT = process.argv[4] || 'resultados-fotos';
const MODE = process.argv[5] || 'web';
fs.mkdirSync(path.join(OUT, 'capturas'), { recursive: true });
const todas = fs.readdirSync(FOTOS).filter((f) => /\.(jpe?g|png)$/i.test(f)).map((f) => path.join(FOTOS, f));
const hojas = todas.filter((f) => /___/.test(path.basename(f)));
const unaHoja = hojas[0] || todas[0];
if (!unaHoja) { console.log('Sin fotos de prueba'); process.exit(1); }

const browser = await MOTOR.launch();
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
/** Ancho real del contenido al ancho del iPhone: si algo es más ancho que la pantalla, iOS encoge TODA la página. */
const ancho = () => page.evaluate(() => { const W = innerWidth, sw = document.documentElement.scrollWidth, m = document.querySelector('#main')?.getBoundingClientRect().width || 0;
  const anchos = [...document.querySelectorAll('#main img, #main canvas, #main video, #main table, #main .panel')].map((e) => e.getBoundingClientRect().width).filter((w) => w > W + 2);
  return { W, sw, m: Math.round(m), ok: sw <= W + 1 && m >= W * 0.85 && !anchos.length, anchos: anchos.map(Math.round) }; });
const reg = async (nombre, ok, detalle) => { const a = await ancho().catch(() => ({ ok: true })); if (!a.ok) { ok = false; detalle += ` · DISEÑO ROTO: página ${a.sw} px en pantalla de ${a.W} px, contenido ${a.m} px${a.anchos?.length ? ', elementos de ' + a.anchos.join('/') + ' px' : ''}`; }
  const r = { nombre, ok: !!ok && !errs.length, detalle, errores: [...errs], captura: await shot(nombre) }; res.push(r); console.log(`${r.ok ? 'OK   ' : 'FALLA'} ${nombre}: ${detalle}${errs.length ? ' · errores: ' + errs.join(' | ') : ''}`); errs = []; };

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

// Fotos como las de la cámara del iPhone (4032×3024): una hoja que llena el cuadro y una foto de noche de un
// camino con gaviones (como la que tomó Andrés). Las de PlantVillage miden 256 px y no revelaban el desborde.
const gen = async (tipo) => {
  const src = tipo === 'hoja' ? 'data:image/jpeg;base64,' + fs.readFileSync(unaHoja).toString('base64') : null;
  const b64 = await page.evaluate(async ({ tipo, src }) => {
    const cv = document.createElement('canvas'); cv.width = 4032; cv.height = 3024; const g = cv.getContext('2d');
    if (tipo === 'hoja') { const im = new Image(); im.src = src; await im.decode(); g.drawImage(im, 0, 0, 4032, 3024); }
    else { g.fillStyle = '#0b0b0b'; g.fillRect(0, 0, 4032, 3024); for (let i = 0; i < 60000; i++) { const v = 20 + Math.random() * 70; g.fillStyle = `rgb(${v},${v},${v * 0.95})`; g.fillRect(Math.random() * 4032, 1400 + Math.random() * 1624, 14, 10); }
      g.fillStyle = '#1d2a14'; for (let i = 0; i < 4000; i++) g.fillRect(Math.random() * 4032, 600 + Math.random() * 900, 30, 20); g.fillStyle = '#ffb347'; g.beginPath(); g.arc(3700, 1500, 25, 0, 7); g.fill(); }
    return cv.toDataURL('image/jpeg', 0.85).split(',')[1];
  }, { tipo, src });
  const f = path.join(OUT, `camara-${tipo}.jpg`); fs.writeFileSync(f, Buffer.from(b64, 'base64')); return f;
};
const grande = await gen('hoja'), noche = await gen('noche');

for (const [ETQ, FOTO] of [['', unaHoja], [' (foto de cámara 4032 px)', grande]]) {
// 1. Cultivo y sanidad: foto → cobertura e índices RGB + máscara
try {
  await ir(`#/p/${pid}/e/crop/nuevo`);
  await foto('[data-photo]', FOTO);
  await page.waitForFunction(() => +(document.querySelector('[name="canopyCoverPct"]')?.value || 0) > 0 && document.querySelectorAll('[data-ph] img').length >= 2, null, { timeout: 20000 });
  const v = await page.evaluate(() => ['canopyCoverPct', 'exg', 'vari', 'gli', 'greenIndexClass'].map((k) => `${k}=${document.querySelector(`[name="${k}"]`)?.value}`).join(' '));
  await reg('Cultivo y sanidad: foto → índices' + ETQ, true, v);
} catch (e) { await reg('Cultivo y sanidad: foto → índices' + ETQ, false, e.message.split('\n')[0]); }

// 2. Herramienta Índices RGB
try {
  await ir('#/t/rgb');
  await foto('[data-p]', FOTO);
  await page.waitForSelector('[data-r] .kpis', { timeout: 20000 });
  await reg('Índices RGB' + ETQ, true, (await page.innerText('[data-r]')).replace(/\s+/g, ' ').slice(0, 160));
} catch (e) { await reg('Índices RGB' + ETQ, false, e.message.split('\n')[0]); }

// 3. Foto en un registro cualquiera (árbol)
try {
  await ir(`#/p/${pid}/e/tree/nuevo`);
  if (await page.$('[data-addphoto]')) {
    await foto('[data-addphoto]', FOTO);
    await page.waitForSelector('[data-thumbs] img', { timeout: 20000 });
    await reg('Foto en registro de árbol' + ETQ, true, 'miniatura visible');
  } else await reg('Foto en registro de árbol' + ETQ, true, 'este registro no tiene botón de foto (omitido)');
} catch (e) { await reg('Foto en registro de árbol' + ETQ, false, e.message.split('\n')[0]); }

// 4. Nota de campo con foto
try {
  await ir(`#/p/${pid}/notas`);
  await foto('[data-new]', FOTO);
  await page.waitForFunction(() => /\/nota\//.test(location.hash) && document.querySelectorAll('#main img').length > 0, null, { timeout: 25000 });
  const imgs = await page.evaluate(() => document.querySelectorAll('#main img').length);
  await reg('Nota de campo con foto' + ETQ, imgs > 0, `${imgs} fotos visibles en la nota, con GPS: ${await page.evaluate(() => /Sin GPS/.test(document.querySelector('#main').innerText) ? 'no' : 'sí')}`);
} catch (e) { await reg('Nota de campo con foto' + ETQ, false, e.message.split('\n')[0]); }

}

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
    await page.waitForFunction(() => /\d+\s*%|no apta/.test(document.querySelector('.diag h3')?.innerText || '') || document.querySelector('#main p.red'), null, { timeout: 60000 });
    const h = await page.evaluate(() => document.querySelector('.diag h3')?.innerText || document.querySelector('#main p.red')?.innerText);
    iaRes.push(`${path.basename(f)} → ${h}`);
    if (iaRes.length <= 3) await shot('IA ' + path.basename(f));
  } catch (e) { iaRes.push(`${path.basename(f)} → FALLA ${e.message.split('\n')[0]}`); }
}
if (hojas.length) await reg('IA de enfermedades (fotos reales)', iaRes.length && !iaRes.some((x) => /FALLA|red|no apta/.test(x)), iaRes.join(' || '));

fs.writeFileSync(path.join(OUT, 'fotos.json'), JSON.stringify(res, null, 1));
// 6. IA con fotos de cámara: la hoja grande se diagnostica y el diagnóstico queda a la vista; la foto de
//    noche de un camino NO se diagnostica (debe decir que no es apta).
for (const [nombre, f, quiere] of [['IA: hoja en foto de cámara 4032 px', grande, /\d+\s*%/], ['IA: foto de noche de un camino (debe rechazarla)', noche, /no apta/i]]) {
  try {
    await ir('#/'); await ir(`#/p/${pid}/ia`);
    const cult = /^Corn/.test(path.basename(unaHoja)) ? 'maiz' : /^Potato/.test(path.basename(unaHoja)) ? 'papa' : /^Tomato/.test(path.basename(unaHoja)) ? 'tomate' : '';
    const sl = await page.$('#main select'); if (sl && cult) await sl.selectOption(cult).catch(() => {});
    const cam = await page.$('input[data-cam]:not([capture])') || await page.$('input[data-cam]');
    await cam.setInputFiles(f);
    await page.waitForFunction(() => /\d+\s*%|no apta/.test(document.querySelector('.diag h3')?.innerText || '') || document.querySelector('#main p.red'), null, { timeout: 60000 });
    await page.waitForTimeout(900);
    const h = await page.evaluate(() => { const e = document.querySelector('.diag h3') || document.querySelector('#main p.red'); const r = e.getBoundingClientRect(); return { t: e.innerText, visible: r.top >= 0 && r.bottom <= innerHeight }; });
    await reg(nombre, quiere.test(h.t) && h.visible, `${h.t}${h.visible ? '' : ' · el resultado NO queda a la vista'}`);
  } catch (e) { await reg(nombre, false, e.message.split('\n')[0]); }
}

const malos = res.filter((r) => !r.ok);
console.log(`\nFOTOS (${MODE}): ${res.length - malos.length}/${res.length} flujos OK`);
await browser.close();
process.exit(malos.length ? 1 : 0);
