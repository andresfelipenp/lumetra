// SIG de punta a punta: lote NUEVO en otra zona (montaña, Caldas) + datos importados (GeoJSON de puntos, línea y
// polígonos) y CADA geoproceso ejecutado hasta ver su resultado (capa nueva, tabla o gráfico), en el orden del menú.
// El DEM se descarga de Copernicus (Planetary Computer). Sin red (DEM_LOCAL=1) se importa un GeoTIFF sintético.
// Uso: node pruebas/web/sig.mjs <url-base> <salida> [web|app]
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const { chromium, webkit, devices } = createRequire(import.meta.url)('playwright');
const MOTOR = process.env.MOTOR === 'webkit' ? webkit : chromium;
const BASE = process.argv[2] || 'http://127.0.0.1:8080/';
const OUT = process.argv[3] || 'resultados-sig';
const MODE = process.argv[4] || 'web';
const DEM_LOCAL = process.env.DEM_LOCAL === '1';
fs.mkdirSync(path.join(OUT, 'capturas'), { recursive: true });

// Zona de prueba: ladera cafetera cerca de Chinchiná (Caldas), ~1.300–1.500 m: relieve real para pendiente y curvas.
const C = { lat: 4.985, lon: -75.62 };
const d = (m) => m / 111320;
const lote = [[C.lat - d(150), C.lon - d(180)], [C.lat - d(140), C.lon + d(170)], [C.lat + d(160), C.lon + d(190)], [C.lat + d(150), C.lon - d(160)]];
const poly = (pts) => ({ type: 'Polygon', coordinates: [[...pts.map(([la, lo]) => [lo, la]), [pts[0][1], pts[0][0]]]] });
const fc = (features) => JSON.stringify({ type: 'FeatureCollection', features });
const puntos = []; let s = 7; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
for (let i = 0; i < 24; i++) { const la = C.lat + d(-130 + rnd() * 270), lo = C.lon + d(-150 + rnd() * 320); puntos.push({ type: 'Feature', properties: { id: i + 1, ph: +(4.6 + rnd() * 1.6).toFixed(2), mo: +(3 + rnd() * 6).toFixed(1) }, geometry: { type: 'Point', coordinates: [lo, la] } }); }
const IN = path.join(OUT, 'datos'); fs.mkdirSync(IN, { recursive: true });
const F = {
  puntos: path.join(IN, 'muestras_suelo.geojson'),
  linea: path.join(IN, 'camino.geojson'),
  zonas: path.join(IN, 'zonas_manejo.geojson'),
};
fs.writeFileSync(F.puntos, fc(puntos));
fs.writeFileSync(F.linea, fc([{ type: 'Feature', properties: { nombre: 'camino' }, geometry: { type: 'LineString', coordinates: [[C.lon - d(260), C.lat - d(220)], [C.lon - d(40), C.lat - d(20)], [C.lon + d(90), C.lat + d(60)], [C.lon + d(280), C.lat + d(240)]] } }]));
fs.writeFileSync(F.zonas, fc([
  { type: 'Feature', properties: { zona: 'A', ha: 0 }, geometry: poly([[C.lat - d(200), C.lon - d(220)], [C.lat - d(200), C.lon + d(20)], [C.lat + d(200), C.lon + d(20)], [C.lat + d(200), C.lon - d(220)]]) },
  { type: 'Feature', properties: { zona: 'B', ha: 0 }, geometry: poly([[C.lat - d(200), C.lon - d(40)], [C.lat - d(200), C.lon + d(240)], [C.lat + d(200), C.lon + d(240)], [C.lat + d(200), C.lon - d(40)]]) },
]));

const browser = await MOTOR.launch();
const ctx = await browser.newContext({ ...devices['iPhone 15 Pro'], locale: 'es-CO', timezoneId: 'America/Bogota', geolocation: { latitude: C.lat, longitude: C.lon }, permissions: ['geolocation'], serviceWorkers: 'block' });
if (MODE === 'app') await ctx.addInitScript(() => { window.webkit = { messageHandlers: { lumetra: { postMessage: () => {} } } }; });
const page = await ctx.newPage();
const errs = []; page.on('pageerror', (e) => errs.push(e.message));
const res = []; let n = 0;
const shot = async (name) => { await page.screenshot({ path: path.join(OUT, 'capturas', `${String(++n).padStart(2, '0')}-${name.replace(/[^\w-]+/g, '_')}.png`) }).catch(() => {}); };
const reg = (nombre, ok, detalle) => { res.push({ nombre, ok, detalle }); console.log(`${ok ? 'OK   ' : 'FALLA'} ${nombre}: ${detalle}`); };

await page.goto(BASE + (MODE === 'app' ? 'index.html?app=1' : ''), { waitUntil: 'load' });
await page.waitForTimeout(2600);
await page.click('[data-local]'); await page.waitForTimeout(600);
await page.click('[data-new]'); await page.fill('.modal input[name="name"]', 'Finca ladera Caldas'); await page.click('.modal [data-ok]'); await page.waitForTimeout(1000);
const pid = (await page.evaluate(() => location.hash)).split('/')[2];
// lote nuevo (como lo deja la herramienta de dibujar lote)
await page.evaluate(async ({ pid, lote }) => { const c = await import('./js/core.js'); const l = c.defaults('lot', pid); Object.assign(l, { name: 'Lote ladera', boundaryJSON: JSON.stringify(lote) }); await c.save(l); }, { pid, lote });
await page.evaluate((h) => { location.hash = h; }, `#/p/${pid}/sig/mapa`); await page.waitForTimeout(2500);
await shot('SIG abierto');
if (!(await page.$('[data-mode="add"]'))) { reg('Abrir SIG', false, (await page.evaluate(() => document.querySelector('#main')?.innerText || '')).slice(0, 200)); await browser.close(); process.exit(1); }
await page.evaluate(([lat, lon]) => { const m = document.querySelector('.leaflet-container'); m?._leaflet_map?.setView?.([lat, lon], 16); }, [C.lat, C.lon]).catch(() => {});

const toastTxt = () => page.evaluate(() => document.querySelector('#toast')?.textContent || '');
const capas = () => page.evaluate(async (pid) => (await import('./js/core.js')).list('gislayer', pid).map((l) => ({ id: l.id, name: l.name, type: l.type, count: l.count })), pid);
// los botones de la barra alternan: si el panel ya estaba abierto, un toque lo cierra
async function abrir(modo, espera) {
  for (let i = 0; i < 3; i++) { if (await page.$(espera)) return; await page.click(`[data-mode="${modo}"]`); await page.waitForTimeout(600); }
  if (!(await page.$(espera))) throw new Error(`no abre ${modo}`);
}
async function importar(file) {
  await abrir('add', '.sg-tools [data-a="file"]');
  const fcP = page.waitForEvent('filechooser', { timeout: 8000 }); await page.click('.sg-tools [data-a="file"]'); const ch = await fcP; await ch.setFiles(file);
  await page.waitForTimeout(2500);
  for (let i = 0; i < 3; i++) { const ok = await page.$('.modal [data-ok]'); if (!ok) break; await ok.click(); await page.waitForTimeout(1200); }
}
const elegir = async (sel, texto) => {
  const el = await page.$(`.sg-form [data-${sel}]`); if (!el) return false;
  const v = await el.evaluate((s, t) => { const o = [...s.options].find((o) => o.textContent.includes(t)); if (o) { s.value = o.value; s.dispatchEvent(new Event('change', { bubbles: true })); } return !!o; }, texto);
  return v;
};
async function herramienta(k, nombre, sets = {}, { espera = 60000, quiere = null } = {}) {
  const antes = (await capas()).length;
  try {
    if (!(await page.$(`[data-t="${k}"]`))) { const back = await page.$('.sg-form [data-back]'); if (back) { await back.click(); await page.waitForTimeout(400); } }
    await abrir('tools', `[data-t="${k}"]`);
    await page.click(`[data-t="${k}"]`); await page.waitForTimeout(500);
    for (const [s, v] of Object.entries(sets)) {
      if (['a', 'b', 'g', 'x', 'm', 'f'].includes(s)) { if (!(await elegir(s, v))) throw new Error(`no hay opción «${v}» en ${s}`); }
      else { await page.fill(`.sg-form [data-${s}]`, String(v)); }
    }
    await page.evaluate(() => { const t = document.querySelector('#toast'); if (t) t.textContent = ''; });
    await page.click('.sg-form [data-run]');
    await page.waitForFunction(() => document.querySelector('.sg-form [data-run]')?.textContent === 'Ejecutar', null, { timeout: espera });
    await page.waitForTimeout(700);
    const t = await toastTxt(), despues = await capas(), outTxt = await page.evaluate(() => document.querySelector('.sg-form [data-out]')?.innerText || '');
    const nuevas = despues.slice(antes);
    const ok = !/^Error|vacío/i.test(t) && (nuevas.length > 0 || outTxt.length > 10 || /agregad|actualiz/i.test(t)) && (!quiere || quiere(nuevas, outTxt));
    reg(nombre, ok, `${t}${nuevas.length ? ' · capa: ' + nuevas.map((c) => `${c.name} (${c.type}${c.count ? ', ' + c.count : ''})`).join(', ') : ''}${outTxt ? ' · ' + outTxt.replace(/\s+/g, ' ').slice(0, 160) : ''}`);
    await shot(nombre);
    return nuevas;
  } catch (e) { reg(nombre, false, e.message.split('\n')[0] + ' · ' + (await toastTxt())); await shot(nombre); return []; }
}

// --- importar datos ---
for (const [k, f] of Object.entries(F)) { await importar(f); }
const cs = await capas();
reg('Importar GeoJSON (puntos, línea, polígonos)', ['muestras_suelo', 'camino', 'zonas_manejo'].every((nm) => cs.some((c) => c.name.includes(nm))), cs.map((c) => `${c.name} (${c.count})`).join(', '));

// --- DEM ---
let dem = [];
if (!DEM_LOCAL) dem = await herramienta('dem', 'Descargar DEM Copernicus del lote nuevo', { g: 'Lotes' }, { espera: 180000, quiere: (nv) => nv.some((c) => c.type === 'raster') });
else {
  const tif = path.join(IN, 'dem_sintetico.tif');
  const b64 = await page.evaluate(async ({ C }) => { const G = await import('./js/sig/geotiff.js'); const A = await import('./js/sig/analysis.js'); const w = 120, h = 110, px = 0.00009; const r = A.newRaster(w, h, C.lon - w * px / 2, C.lat + h * px / 2, px, px, 4326);
    for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) r.bands[0][i * w + j] = 1350 + i * 1.6 - j * 0.9 + 25 * Math.sin(j / 14) * Math.cos(i / 17); r.names = ['Elevación (m)'];
    const bl = await G.writeGeoTIFF(r); const u = new Uint8Array(await bl.arrayBuffer()); let s = ''; for (const x of u) s += String.fromCharCode(x); return btoa(s); }, { C });
  fs.writeFileSync(tif, Buffer.from(b64, 'base64')); await importar(tif);
  const r = (await capas()).filter((c) => c.type === 'raster'); reg('DEM (GeoTIFF importado, sin red)', r.length > 0, r.map((c) => c.name).join(', ')); dem = r;
}
const DEM = dem.find((c) => c.type === 'raster')?.name || 'DEM';

// --- en el orden del menú ---
const P = 'muestras_suelo', Z = 'zonas_manejo', Lin = 'camino', Lot = 'Lotes';
await herramienta('buffer', 'Buffer', { a: P, d: 15 });
await herramienta('intersect', 'Intersección', { a: P, b: Z });
await herramienta('union', 'Unión', { a: Z, b: Lot });
await herramienta('clip', 'Recortar', { a: P, b: Lot });
await herramienta('erase', 'Borrar (diferencia)', { a: Z, b: Lot });
await herramienta('dissolve', 'Disolver', { a: Z });
await herramienta('hull', 'Envolvente convexa', { a: P });
await herramienta('centroids', 'Centroides', { a: Z });
await herramienta('simplify', 'Simplificar', { a: Lin, d: 5 });
await herramienta('count', 'Contar puntos en polígonos', { a: Z, b: P });
await herramienta('grid', 'Malla de muestreo', { a: Lot, d: 40 });
await herramienta('merge', 'Fusionar capas', { a: Z, b: Lot });
await herramienta('idw', 'IDW (pH)', { a: P, f: 'ph', b: Lot, d: 5 }, { quiere: (nv) => nv.some((c) => / ph/.test(c.name)) });
await herramienta('kriging', 'Kriging ordinario (pH)', { a: P, f: 'ph', b: Lot, d: 5 }, { espera: 120000, quiere: (nv) => nv.some((c) => / ph/.test(c.name)) });
await herramienta('contours', 'Curvas de nivel', { a: DEM, d: 5 }, { quiere: (nv) => nv.some((c) => c.count > 0) });
await herramienta('algebra', 'Álgebra de mapas', { e: 'A * 1', n: 'Álgebra prueba' });
const pend = await herramienta('slope', 'Pendiente', { a: DEM });
await herramienta('aspect', 'Orientación', { a: DEM });
await herramienta('hillshade', 'Sombreado', { a: DEM });
await herramienta('sinks', 'Zonas donde se encharca (relleno de depresiones)', { a: DEM, d: 0.05 }, { quiere: (nv, o) => nv.some((c) => c.type === 'raster' && /Encharcamiento/.test(c.name)) || /No hay hondonadas/.test(o) });
await herramienta('flow', 'Escurrimiento (D8 + acumulación)', { a: DEM }, { quiere: (nv) => nv.some((c) => c.type === 'raster' && /Escurrimiento/.test(c.name)) });
const recl = await herramienta('reclass', 'Reclasificar (pendiente en 4 clases)', { a: pend[0]?.name || 'Pendiente', e: '0, 3, 1\n3, 12, 2\n12, 25, 3\n25, 90, 4' });
await herramienta('zonal', 'Estadística zonal (DEM por zona)', { a: DEM, b: Z });
await herramienta('vectorize', 'Ráster a polígonos', { a: recl[0]?.name || 'Reclasificado' }, { espera: 120000 });
await herramienta('profile', 'Perfil de elevación', { a: Lin, b: DEM }, { quiere: (nv, out) => /Longitud/.test(out) });
await herramienta('sample', 'Extraer valores a puntos', { a: P, b: DEM });
// el mismo flujo de Andrés: Pendiente pidiendo el DEM desde la herramienta (sin DEM previo) sobre otra área
if (!DEM_LOCAL) await herramienta('aspect', 'Orientación con DEM descargado desde la herramienta (zonas importadas)', { a: 'Descargar DEM', g: Z }, { espera: 180000, quiere: (nv) => nv.filter((c) => c.type === 'raster').length >= 2 });

// barra de herramientas completa a la vista en el iPhone
{ const b = await page.evaluate(() => [...document.querySelectorAll('.sg-bar button')].map((e) => { const r = e.getBoundingClientRect(); return { t: e.innerText.trim(), ok: r.left >= 0 && r.right <= innerWidth + 1 }; }));
  reg('Barra del SIG completa en pantalla', b.length >= 8 && b.every((x) => x.ok), b.map((x) => `${x.t}${x.ok ? '' : ' (FUERA)'}`).join(' · ')); }
// Medir: dos toques en el mapa → distancia
try {
  if (await page.$('.sg-form [data-close], .sg-h [data-close]')) await page.click('.sg-h [data-close]').catch(() => {});
  await abrir('measure', '.sg-h'); const m = await page.$('.leaflet-container'); const bb = await m.boundingBox();
  await page.touchscreen.tap(bb.x + bb.width * 0.3, bb.y + bb.height * 0.3); await page.waitForTimeout(500); await page.touchscreen.tap(bb.x + bb.width * 0.7, bb.y + bb.height * 0.35); await page.waitForTimeout(800);
  const t = await page.evaluate(() => document.querySelector('.sg-h')?.parentElement?.innerText || ''); reg('Medir distancia', /Distancia \d/.test(t) && !/Distancia 0,00 m/.test(t), (t.match(/Distancia [^\n]*/) || [''])[0]); await shot('Medir');
} catch (e) { reg('Medir distancia', false, e.message.split('\n')[0]); }
// Imprimir: vista previa y PDF descargado
try {
  await page.click('.sg-h [data-close]').catch(() => {}); await abrir('print', '[data-go="pdf"]');
  await page.click('[data-go="prev"]'); await page.waitForSelector('[data-pv] img', { timeout: 60000 });
  const dl = page.waitForEvent('download', { timeout: 90000 }); await page.click('[data-go="pdf"]'); const f = await dl; const fp = path.join(OUT, 'mapa.pdf'); await f.saveAs(fp);
  const head = fs.readFileSync(fp).subarray(0, 5).toString(); reg('Imprimir mapa a PDF', head === '%PDF-' && fs.statSync(fp).size > 20000, `${f.suggestedFilename()} · ${Math.round(fs.statSync(fp).size / 1024)} KB`); await shot('Imprimir');
} catch (e) { reg('Imprimir mapa a PDF', false, e.message.split('\n')[0]); }

// Erosión USLE del lote nuevo: curvas con el DEM 30 m (red real)
if (!DEM_LOCAL) try {
  const lid = await page.evaluate(async (pid) => (await import('./js/core.js')).list('lot', pid).find((l) => l.name === 'Lote ladera')?.id, pid);
  await page.evaluate((h) => { location.hash = h; }, `#/p/${pid}/erosion/${lid}`); await page.waitForSelector('[data-dem]', { timeout: 30000 });
  await page.click('[data-dem]'); await page.waitForFunction(() => /Elevación \d/.test(document.querySelector('[data-demi]')?.textContent || '') || /rror|falló|No se/.test(document.querySelector('[data-demi]')?.textContent || ''), null, { timeout: 180000 });
  const t = await page.evaluate(() => document.querySelector('[data-demi]').textContent), lin = await page.evaluate(() => document.querySelectorAll('[data-map] path.leaflet-interactive').length);
  reg('Erosión: curvas del lote con DEM 30 m', /DEM 30 m/.test(t) && lin > 3, `${t} · ${lin} trazos`); await shot('Erosion DEM');
} catch (e) { reg('Erosión: curvas del lote con DEM 30 m', false, e.message.split('\n')[0]); }

if (errs.length) reg('Errores de JavaScript', false, [...new Set(errs)].slice(0, 5).join(' | '));
fs.writeFileSync(path.join(OUT, 'sig.json'), JSON.stringify(res, null, 1));
const malos = res.filter((r) => !r.ok);
console.log(`\nSIG (${MODE}): ${res.length - malos.length}/${res.length} herramientas OK`);
await browser.close();
process.exit(malos.length ? 1 : 0);
