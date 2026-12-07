// Verifica la IA en la web PUBLICADA (GitHub Pages) con un iPhone emulado: cultivos visibles y que cada modelo
// se descarga y responde (sin 404 ni «no es planta» con todo: un cuadro de hoja sintética no debe dar 100 %).
import { chromium, devices } from 'playwright';
const URL = process.argv[2] || 'https://andresfelipenp.github.io/lumetra/';
const b = await chromium.launch();
const ctx = await b.newContext({ ...devices['iPhone 15 Pro'], locale: 'es-CO', timezoneId: 'America/Bogota' });
const p = await ctx.newPage();
const errores = [];
p.on('pageerror', (e) => errores.push(String(e)));
await p.goto(URL + '?v=' + Date.now(), { waitUntil: 'load' });
await p.waitForTimeout(3500);
if (await p.$('[data-local]')) await p.click('[data-local]');
await p.waitForTimeout(1500);
await p.evaluate(() => (location.hash = '#/t/ia'));
await p.waitForSelector('[data-chips]', { timeout: 60000 });
const chips = await p.$$eval('[data-cc]', (x) => x.map((b) => b.textContent.trim()));
const pend = await p.$$eval('[data-chips] button[disabled]', (x) => x.map((b) => b.textContent.trim()));
console.log('Cultivos con diagnóstico:', chips.length, chips.join(', '));
console.log('En entrenamiento:', pend.join(', '));
const r = await p.evaluate(async () => {
  const IA = await import('./js/views-ia.js'); const cat = await IA.models(); const out = {};
  const cv = document.createElement('canvas'); cv.width = cv.height = 224; const g = cv.getContext('2d');
  for (let i = 0; i < 400; i++) { g.fillStyle = `hsl(${90 + Math.random() * 40},${40 + Math.random() * 40}%,${20 + Math.random() * 35}%)`; g.beginPath(); g.ellipse(Math.random() * 224, Math.random() * 224, 4 + Math.random() * 30, 2 + Math.random() * 12, Math.random() * 3, 0, 7); g.fill(); }
  const bmp = await createImageBitmap(cv);
  for (const m of cat) { try { const res = await IA.classify(m.clave, bmp, m); out[m.clave] = res.slice(0, 2).map((x) => `${x.clase} ${(x.p * 100).toFixed(1)}`).join(' / '); } catch (e) { out[m.clave] = 'ERROR ' + e.message; } }
  return out;
});
for (const [k, v] of Object.entries(r)) console.log(`  ${k}: ${v}`);
const rotos = Object.values(r).filter((v) => v.startsWith('ERROR')).length;
const ok = chips.length >= 8 && errores.length === 0 && rotos === 0;
if (errores.length) console.log('Errores JS:', errores.join(' | '));
console.log(ok ? '✓ Pages muestra los cultivos publicados y todos los modelos cargan' : '✗ Faltan cultivos, hay modelos que no cargan o errores');
process.exit(ok ? 0 : 1);
