// Gemelo digital 3D de punta a punta en un iPhone emulado (Playwright).
// Uso: node pruebas/gemelo/navegador.mjs <url-base> <salida> [web|app]
//   Con red real (GitHub Actions): terreno Copernicus GLO-30, imagen Sentinel-2 y lluvia de Open-Meteo de verdad.
//   SIMULAR=1: responde esos servicios con datos sintéticos (para probar la interfaz sin red).
// Comprueba resultados, no solo que la pantalla abra: volumen > 0 y creciente con el nivel, «Lleno» = 100 %,
// curva CSV = KPI, quebradas con caudal, historial satelital con fechas, nada más ancho que la pantalla.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const { chromium, webkit, devices } = createRequire(import.meta.url)('playwright');
const MOTOR = process.env.MOTOR === 'webkit' ? webkit : chromium;
const BASE = process.argv[2] || 'http://127.0.0.1:8080/';
const OUT = process.argv[3] || 'resultados-gemelo';
const MODE = process.argv[4] || 'web';
const SIM = process.env.SIMULAR === '1';
fs.mkdirSync(OUT, { recursive: true });

const fallos = [], notas = [];
const fallo = (m) => { fallos.push(m); console.log('FALLO  ' + m); };
const ok = (m) => console.log('OK     ' + m);
const nota = (m) => { notas.push(m); console.log('       ' + m); };

const browser = await MOTOR.launch(process.env.MOTOR === 'webkit' ? {} : { args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ ...devices['iPhone 15 Pro'], locale: 'es-CO', timezoneId: 'America/Bogota', serviceWorkers: 'block', acceptDownloads: true });
if (MODE === 'app') await ctx.addInitScript(() => { window.webkit = { messageHandlers: { lumetra: { postMessage: () => {} } } }; });
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push('JS: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|tile|favicon/i.test(m.text())) errs.push('consola: ' + m.text()); });
const red = [];
page.on('response', (r) => { const u = new URL(r.url()); if (!/127\.0\.0\.1|localhost|arcgisonline|openstreetmap/.test(u.hostname)) red.push(`${u.hostname}${u.pathname.slice(0, 50)} ${r.status()}`); });

// ---------- servicios simulados ----------
function npy(shape, Arr, dtype, fill) {
  const n = shape.reduce((a, b) => a * b, 1), data = new Arr(n); fill(data);
  let hdr = `{'descr': '${dtype}', 'fortran_order': False, 'shape': (${shape.join(', ')}${shape.length === 1 ? ',' : ''}), }`;
  const pad = 64 - ((10 + hdr.length + 1) % 64); hdr += ' '.repeat(pad) + '\n';
  const head = Buffer.alloc(10); head[0] = 0x93; head.write('NUMPY', 1); head[6] = 1; head[7] = 0; head.writeUInt16LE(hdr.length, 8);
  return Buffer.concat([head, Buffer.from(hdr), Buffer.from(data.buffer)]);
}
if (SIM) {
  await ctx.route(/planetarycomputer\.microsoft\.com\/api\/stac\/v1\/search/, async (r) => {
    const b = JSON.parse(r.request().postData() || '{}'), dem = (b.collections || [])[0] === 'cop-dem-glo-30';
    const feats = dem ? [{ id: 'dem-sim', properties: {} }] : Array.from({ length: 6 }, (_, i) => ({ id: 'S2-sim-' + i, properties: { datetime: new Date(Date.now() - i * 40 * 864e5).toISOString(), 'eo:cloud_cover': 5 + i, 's2:processing_baseline': '05.00' } }));
    await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ features: feats, links: [] }) });
  });
  await ctx.route(/planetarycomputer\.microsoft\.com\/api\/data\/v1\/item\/bbox\/.*\.npy/, async (r) => {
    const u = new URL(r.request().url()), [W, H] = u.pathname.match(/\/(\d+)x(\d+)\.npy/).slice(1).map(Number), coll = u.searchParams.get('collection');
    if (coll === 'cop-dem-glo-30') {
      // valle en V que baja al sur con quebradas laterales: cauce en la columna central
      return r.fulfill({ status: 200, contentType: 'application/octet-stream', body: npy([1, H, W], Float32Array, '<f4', (d) => { for (let i = 0; i < H; i++) for (let j = 0; j < W; j++) d[i * W + j] = 800 + 0.6 * (H - i) * 30 / 10 * 0.1 * 10 / 3 + 0.25 * Math.abs(j - W / 2) * 3 + 4 * Math.sin(j / 7) * Math.sin(i / 9); }) });
    }
    const bands = u.searchParams.getAll('assets'), n = bands.length;
    return r.fulfill({ status: 200, contentType: 'application/octet-stream', body: npy([n + 1, H, W], Uint16Array, '<u2', (d) => {
      const N = W * H;
      bands.forEach((b, bi) => { for (let k = 0; k < N; k++) { const j = k % W, water = Math.abs(j - W / 2) < W / 12; d[bi * N + k] = b === 'SCL' ? (water ? 6 : 4) : 1000 + ({ B02: 600, B03: water ? 900 : 700, B04: 500, B08: water ? 300 : 2800 }[b] || 1500); } });
      for (let k = 0; k < N; k++) d[n * N + k] = 1;
    }) });
  });
  await ctx.route(/api\.open-meteo\.com\/v1\/forecast/, async (r) => {
    const n = 16 * 24, t0 = Date.now(), time = [], p = [];
    for (let i = 0; i < n; i++) { time.push(new Date(t0 + i * 36e5 - 5 * 36e5).toISOString().slice(0, 16)); p.push(i >= 50 && i < 54 ? [8, 22, 15, 5][i - 50] : i % 37 === 0 ? 1.2 : 0); }
    await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ hourly: { time, precipitation: p } }) });
  });
}

// ---------- preparar: cuenta local, proyecto y lote ----------
const LOTE = (process.env.LOTE || '2.9560,-75.2160,2.9585,-75.2135').split(',').map(Number); // S, O, N, E
await page.goto(BASE + (MODE === 'app' ? 'index.html?app=1' : ''), { waitUntil: 'load' });
await page.waitForTimeout(2600);
await page.click('[data-local]').catch(() => {});
await page.waitForTimeout(800);
await page.click('[data-new]');
await page.fill('.modal input[name="name"]', 'Finca prueba gemelo 3D');
await page.click('.modal [data-ok]');
await page.waitForTimeout(1000);
const pid = (await page.evaluate(() => location.hash)).split('/')[2];
const lid = await page.evaluate(async ([pid, b]) => {
  const c = await import('./js/core.js'), l = c.defaults('lot', pid), [s, w, n, e] = b;
  Object.assign(l, { name: 'Lote ladera', crop: 'Café', areaHa: 7.7, centerLat: (s + n) / 2, centerLon: (w + e) / 2, boundaryJSON: JSON.stringify([[n, w], [n, e], [s, e], [s, w]]) });
  await c.save(l); return l.id;
}, [pid, LOTE]);
const shot = (f) => page.screenshot({ path: path.join(OUT, f), fullPage: false }).catch(() => {});
const T = () => page.evaluate(() => document.querySelector('#main')?.innerText || '');
const ancho = async (donde) => { const w = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (w > 2) fallo(`${donde}: la página queda ${w} px más ancha que la pantalla`); };
const kpis = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-resout] .kpi')].map((k) => [k.querySelector('span').innerText, k.querySelector('b').innerText + ' ' + (k.querySelector('small')?.innerText || '')])));
const nume = (s) => { const m = String(s).replace(/\./g, '').replace(',', '.').match(/-?\d+(\.\d+)?/); return m ? +m[0] * (/hm³/.test(s) ? 1e6 : 1) : NaN; };

// ---------- 1. el acceso está en el bloque 1 y en las herramientas del lote ----------
await page.evaluate((pid) => (location.hash = `#/p/${pid}`), pid); await page.waitForTimeout(1200);
if (await page.$(`a.tile[href="#/p/${pid}/gemelo"]`)) ok('Tablero: «Gemelo 3D» en el bloque 1'); else fallo('Tablero: falta el acceso al gemelo 3D');
await page.evaluate(([pid, lid]) => (location.hash = `#/p/${pid}/lote/${lid}`), [pid, lid]); await page.waitForTimeout(1500);
if (await page.$(`a[href="#/p/${pid}/gemelo/${lid}"]`)) ok('Ficha del lote: «Gemelo 3D» en las herramientas'); else fallo('Ficha del lote: falta el acceso al gemelo 3D');

// ---------- 2. cargar terreno e imagen ----------
await page.click(`a[href="#/p/${pid}/gemelo/${lid}"]`); await page.waitForTimeout(1200);
await page.selectOption('[data-k=rad]', process.env.RADIO || '1.5');
const t0 = Date.now(); await page.click('[data-load]');
let txt = '';
for (let i = 0; i < 90; i++) { txt = await page.locator('[data-info]').innerText(); if (/Listo:|Sin imagen satelital|red">|incompleto|error|Sin conexión/i.test(txt)) break; await page.waitForTimeout(1000); }
const seg = Math.round((Date.now() - t0) / 1000);
if (/Listo:/.test(txt)) ok(`Terreno + imagen Sentinel-2 en ${seg} s`); else if (/Sin imagen satelital/.test(txt)) { fallo(`Terreno sí, imagen no (${seg} s): ${txt}`); } else fallo(`Terreno no cargó (${seg} s): ${txt}`);
nota((await page.locator('[data-legend]').innerText().catch(() => '')).slice(0, 200));
const lienzo = await page.evaluate(() => { const c = document.querySelector('.g3d canvas'); if (!c) return null; const r = c.getBoundingClientRect(); return { w: r.width, h: r.height, data: c.toDataURL('image/png').length }; });
if (lienzo && lienzo.w > 300 && lienzo.h > 250 && lienzo.data > 15000) ok(`Vista 3D dibujada (${Math.round(lienzo.w)}×${Math.round(lienzo.h)} px)`); else fallo('La vista 3D no se dibujó: ' + JSON.stringify(lienzo));
await shot('01-terreno-satelite.png'); await ancho('Terreno');
for (const b of ['relieve', 'pendiente', 'sat']) { await page.click(`[data-base] [data-b=${b}]`); await page.waitForTimeout(600); if (b !== 'sat') await shot(`02-base-${b}.png`); }
await page.locator('[data-ex]').fill('3'); await page.waitForTimeout(400);
if (/3,0×/.test(await page.locator('[data-exv]').innerText())) ok('Exageración vertical 3×'); else fallo('La exageración vertical no cambió');
// tocar el centro del 3D muestra coordenadas y cota
const box = await page.locator('.g3d canvas').boundingBox();
await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await page.waitForTimeout(500);
const pk = await page.locator('[data-pick]').innerText();
if (/cota \d/.test(pk)) ok('Toque en el 3D: ' + pk); else fallo('Tocar el terreno no dio la cota: ' + pk);

// ---------- 3. reservorio con muro automático en la salida del agua del lote ----------
await page.click('[data-low]'); await page.waitForTimeout(500);
nota('Punto: ' + await page.locator('[data-seedt]').innerText());
let res = null;
await page.fill('[data-k=hdam]', '6'); await page.click('[data-calc]'); await page.waitForTimeout(1500);
let r0 = await page.locator('[data-resout]').innerText();
if (/Volumen embalsado/.test(r0)) res = 'salida del lote, muro 6 m'; else nota('Salida del lote con muro de 6 m: ' + r0.slice(0, 160));
// búsqueda automática del mejor sitio cercano
await page.click('[data-sites]'); let st = '';
for (let i = 0; i < 120; i++) { st = await page.locator('[data-sitesout]').innerText(); if (!/Probando/.test(st)) break; await page.waitForTimeout(1000); }
if (/Mejores sitios/i.test(st)) {
  ok('Búsqueda de sitios: ' + st.split('\n').filter(Boolean).slice(1, 4).join(' | ').slice(0, 300));
  await page.click('[data-use="0"]'); await page.waitForTimeout(2000);
  r0 = await page.locator('[data-resout]').innerText(); if (/Volumen embalsado/.test(r0)) res = 'mejor sitio, muro 6 m'; else fallo('«Usar 1» no calculó: ' + r0.slice(0, 160));
} else if (!res) fallo('Búsqueda de sitios sin resultado: ' + st.slice(0, 200));
else nota('Búsqueda de sitios: ' + st.slice(0, 200));
if (!res) fallo('Reservorio: ni en la salida del lote ni en el mejor sitio hubo resultado');
else {
  const k = await kpis(); ok(`Reservorio (${res}): ` + Object.entries(k).map(([a, b]) => `${a} ${b}`).join(' · '));
  const vFull = nume(k['Volumen embalsado']);
  if (!(vFull > 0)) fallo('Volumen lleno no es > 0');
  if (!/100 %/.test(Object.values(k).join(' '))) fallo('Al calcular, el nivel debe quedar en 100 % del útil');
  if (!k['Terraplén']) fallo('Falta el volumen del terraplén');
  await shot('03-reservorio-lleno.png');
  const vols = [];
  for (const f of ['0', '25', '50', '75', '100']) { await page.click(`[data-fill="${f}"]`); await page.waitForTimeout(400); vols.push(nume((await kpis())['Volumen embalsado'])); }
  nota('Volumen a 0/25/50/75/100 %: ' + vols.join(' / '));
  if (vols[0] !== 0) fallo('Vacío no da 0 m³');
  for (let i = 1; i < vols.length; i++) if (!(vols[i] > vols[i - 1])) fallo('El volumen no crece con el nivel: ' + vols.join(' / '));
  if (Math.abs(vols[2] / vols[4] - 0.5) > 0.03) fallo(`50 % no es la mitad del volumen lleno (${vols[2]} de ${vols[4]})`);
  await page.click('[data-fill="50"]'); await page.waitForTimeout(400); await shot('04-reservorio-50.png');
  // curva CSV: la última fila (rebose) ≥ volumen útil
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }).catch(() => null), page.click('[data-csv]')]);
  if (dl) { const csv = fs.readFileSync(await dl.path(), 'utf8').trim().split('\n'); const last = csv.at(-1).split(',').map(Number); if (csv.length > 20 && last[2] >= vols[4] * 0.999) ok(`Curva CSV: ${csv.length - 1} filas, a cota ${last[0]} m → ${last[2]} m³`); else fallo('Curva CSV no cuadra: ' + csv.at(-1)); } else fallo('No se descargó la curva CSV');
  // simulación de llenado: a mitad de camino el volumen está entre 0 y lleno
  await page.click('[data-sim]'); await page.waitForTimeout(2500); const vm = nume((await kpis())['Volumen embalsado']); await page.waitForTimeout(3200); const ve = nume((await kpis())['Volumen embalsado']);
  if (vm > 0 && vm < ve && Math.abs(ve - vols[4]) / vols[4] < 0.01) ok(`Simular llenado: ${vm} → ${ve} m³`); else fallo(`Simular llenado no avanza bien: ${vm} → ${ve}`);
  // historial del espejo de agua con Sentinel-2
  await page.click('[data-hist]'); let h = '';
  for (let i = 0; i < 150; i++) { h = await page.locator('[data-histout]').innerText(); if (!/Buscando|Midiendo/.test(h)) break; await page.waitForTimeout(1000); }
  if (/Fecha/.test(h) && /\d{4}|ene|feb|mar|abr|may|jun|jul|ago|sept|oct|nov|dic/i.test(h)) ok('Historial del espejo: ' + h.split('\n').slice(2, 6).join(' | ')); else if (/No hubo imágenes despejadas/.test(h)) nota('Historial: sin imágenes despejadas sobre el vaso'); else fallo('Historial del espejo: ' + h.slice(0, 200));
  await shot('05-historial.png');
  await page.click('[data-save]'); await page.waitForTimeout(800);
}
await ancho('Reservorio');

// ---------- 4. quebradas con lluvia real (pronóstico) y manual ----------
await page.click('[data-tabs] [data-t=queb]'); await page.waitForTimeout(300);
await page.selectOption('[data-k=rad]', '1.5'); // más cuenca aguas arriba
await page.click('[data-load]');
for (let i = 0; i < 90; i++) { txt = await page.locator('[data-info]').innerText(); if (/Listo:|Sin imagen satelital|red">/i.test(txt)) break; await page.waitForTimeout(1000); }
await page.click('[data-tabs] [data-t=queb]'); await page.waitForTimeout(300);
await page.fill('[data-k=P]', '80'); await page.fill('[data-k=D]', '2');
await page.click('[data-net]'); await page.waitForTimeout(2500);
let q = await page.locator('[data-quebout]').innerText();
const nq = +(q.match(/(\d+)\s*\n?\s*Quebradas/) || [])[1];
if (/Caudal pico/.test(q) && /m³\/s/.test(q)) ok('Quebradas (lluvia manual 80 mm en 2 h): ' + q.split('\n').filter(Boolean).slice(0, 10).join(' · ').slice(0, 260)); else fallo('Quebradas sin resultado: ' + q.slice(0, 200));
const qp1 = await page.evaluate(() => [...document.querySelectorAll('[data-quebout] tr[data-row] td:nth-child(9)')].map((t) => t.innerText));
if (qp1.length && qp1.every((x, i, a) => i === 0 || parseFloat(a[i - 1].replace(',', '.')) >= parseFloat(x.replace(',', '.')))) ok(`Ranking ordenado por caudal pico (${qp1.length} filas)`); else fallo('El ranking no está ordenado por Qp: ' + qp1.slice(0, 5).join(', '));
await page.click('[data-quebout] tr[data-row]'); await page.waitForTimeout(600); await shot('06-quebradas-cuenca.png');
// más lluvia → más caudal
await page.fill('[data-k=P]', '120'); await page.click('[data-net]'); await page.waitForTimeout(2500);
const qp2 = await page.evaluate(() => [...document.querySelectorAll('[data-quebout] tr[data-row] td:nth-child(9)')].map((t) => parseFloat(t.innerText.replace(',', '.'))));
if (qp2[0] > parseFloat(qp1[0].replace(',', '.'))) ok(`120 mm da más caudal que 80 mm (${qp1[0]} → ${qp2[0]} m³/s)`); else fallo('Más lluvia no da más caudal');
// pronóstico real de 16 días
await page.selectOption('[data-k=rain]', 'pronostico'); await page.click('[data-net]');
for (let i = 0; i < 100; i++) { q = await page.locator('[data-rainout]').innerText(); if (q && !/Bajando/.test(q)) break; await page.waitForTimeout(1000); }
if (!/pronosticada|Sin lluvia en/i.test(q)) console.log('quebout:', (await page.locator('[data-quebout]').innerText()).slice(0, 300));
if (/pronosticada|Sin lluvia en/i.test(q)) ok('Lluvia del pronóstico (Open-Meteo): ' + q.split('\n').slice(0, 2).join(' · ').slice(0, 200)); else fallo('Pronóstico de lluvia: ' + q.slice(0, 200));
await page.waitForTimeout(1500); await shot('07-quebradas-pronostico.png');
await page.click('[data-save]'); await page.waitForTimeout(800);
await ancho('Quebradas');

// ---------- 5. guardado y sin señal ----------
const n = await page.evaluate(async () => (await import('./js/core.js')).list('gemelo').length);
if (n >= 2) ok(`Análisis guardados: ${n}`); else fallo(`Se esperaban 2 análisis guardados y hay ${n}`);
await ctx.setOffline(true);
await page.evaluate(([pid, lid]) => { location.hash = `#/p/${pid}`; setTimeout(() => (location.hash = `#/p/${pid}/gemelo/${lid}`), 300); }, [pid, lid]);
for (let i = 0; i < 20; i++) { txt = await page.locator('[data-info]').innerText().catch(() => ''); if (/guardado en el teléfono|Listo:/.test(txt)) break; await page.waitForTimeout(500); }
if (/guardado en el teléfono|Listo:/.test(txt)) ok('Sin señal: el gemelo abre con el terreno guardado'); else fallo('Sin señal no abrió el terreno guardado: ' + txt);
await shot('08-sin-senal.png');
await ctx.setOffline(false);

if (errs.length) fallo('Errores JS: ' + [...new Set(errs)].slice(0, 5).join(' | '));
nota('Red: ' + [...new Set(red.map((x) => x.replace(/\/[^ ]*/, '')))].join(', '));
fs.writeFileSync(path.join(OUT, 'resultado.json'), JSON.stringify({ modo: MODE, simulado: SIM, fallos, notas }, null, 1));
console.log(`\n${fallos.length ? 'FALLÓ' : 'BIEN'}: ${fallos.length} fallos (${MODE}${SIM ? ', simulado' : ', red real'})`);
await browser.close();
process.exit(fallos.length ? 1 : 0);
