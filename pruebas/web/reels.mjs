// Herramientas de los reels, de punta a punta con datos reales y resultado comprobado:
// telemetría con 18 fotos DJI reales (Brighton Beach, Phantom 3) → recorrido; conteo de copas en imagen aérea real
// NEON (61 copas marcadas a mano); conteo de palmas en tresbolillo con huecos (lote sintético con verdad conocida) +
// censo palma a palma con flecha, llegada y marcado; análisis de imagen (copa, GVI, copas, segmento); georreferenciar
// una imagen con 4 puntos (RMSE) → capa del SIG y GeoTIFF; plan 3D para DJI Mini; pantallas de satélite (sin red: abren
// y muestran el error con «Reintentar»; con red: datos reales, ver probar-reels.yml).
// Uso: node pruebas/web/reels.mjs <url-base> <salida> [web|app] [carpeta-fotos-dji]
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const { chromium, webkit, devices } = createRequire(import.meta.url)('playwright');
const MOTOR = process.env.MOTOR === 'webkit' ? webkit : chromium;
const RED = process.env.RED === '1'; // con red real (GitHub Actions): satélite y Esri deben dar datos
const BASE = process.argv[2] || 'http://127.0.0.1:8080/';
const OUT = process.argv[3] || 'resultados-reels';
const MODE = process.argv[4] || 'web';
const FOTOS = process.argv[5] || '';
fs.mkdirSync(path.join(OUT, 'capturas'), { recursive: true });
const C = { lat: 2.93, lon: -75.28 }, dg = (m) => m / 111320;

const browser = await MOTOR.launch();
const ctx = await browser.newContext({ ...devices['iPhone 15 Pro'], locale: 'es-CO', timezoneId: 'America/Bogota', geolocation: { latitude: C.lat, longitude: C.lon, accuracy: 3 }, permissions: ['geolocation'], serviceWorkers: 'block', acceptDownloads: true });
if (MODE === 'app') await ctx.addInitScript(() => { window.webkit = { messageHandlers: { lumetra: { postMessage: (m) => { (window.__nat ||= []).push(m); } } } }; });
await ctx.addInitScript(() => { navigator.vibrate = (p) => { (window.__vib ||= []).push(p); return true; }; });
const page = await ctx.newPage();
const errs = []; page.on('pageerror', (e) => errs.push(e.message));
const res = []; let n = 0;
const shot = async (name) => { await page.screenshot({ path: path.join(OUT, 'capturas', `${String(++n).padStart(2, '0')}-${name.replace(/[^\w-]+/g, '_')}.png`) }).catch(() => {}); };
const reg = (nombre, ok, detalle) => { res.push({ nombre, ok, detalle }); console.log(`${ok ? 'OK   ' : 'FALLA'} ${nombre}: ${detalle}`); };
async function prueba(nombre, fn) { try { const [ok, det] = await fn(); reg(nombre, ok, det); } catch (e) { reg(nombre, false, e.message.split('\n')[0]); } await shot(nombre); }
const go = async (h, t = 1500) => { await page.evaluate(() => { location.hash = '#/acerca'; }); await page.waitForTimeout(200); await page.evaluate((x) => { location.hash = x; }, h); await page.waitForTimeout(t); };
const txt = () => page.evaluate(() => (document.querySelector('#main') || document.body).innerText);
const num = (s) => parseFloat(String(s).replace(/\./g, '').replace(',', '.'));
const kpiVal = (label) => page.evaluate((l) => { const k = [...document.querySelectorAll('#main .kpi')].find((x) => x.querySelector('span')?.textContent.trim() === l); return k?.querySelector('b')?.textContent || null; }, label);
const download = async (accion) => { let f; try { [f] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), accion()]); } catch { console.log('AVISO descarga sin evento al primer toque; segundo toque'); [f] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), accion()]); } const fp = path.join(OUT, f.suggestedFilename()); await f.saveAs(fp); return fp; };
// ancho: true si nada se sale de la pantalla; si algo se sale, queda anotado cuál (para corregirlo)
const anchos = [];
const ancho = () => page.evaluate(() => {
  if (document.documentElement.scrollWidth <= innerWidth + 2) return '';
  const w = [...document.querySelectorAll('#main *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 2).map((e) => `${e.tagName.toLowerCase()}${e.className && typeof e.className === 'string' ? '.' + e.className.split(' ')[0] : ''}(${Math.round(e.getBoundingClientRect().right)})`);
  return `ancho ${document.documentElement.scrollWidth}>${innerWidth}: ${w.slice(-4).join(' ')}`;
}).then((m) => { if (m) { anchos.push(m); console.log('ANCHO ' + page.url() + ' ' + m); } return !m; });

await page.goto(BASE + (MODE === 'app' ? 'index.html?app=1' : ''), { waitUntil: 'load' });
await page.waitForTimeout(2600);
await page.click('[data-local]'); await page.waitForTimeout(600);
await page.click('[data-new]'); await page.fill('.modal input[name="name"]', 'Finca reels'); await page.click('.modal [data-ok]'); await page.waitForTimeout(1000);
const pid = (await page.evaluate(() => location.hash)).split('/')[2];
const core = (fn, arg) => page.evaluate(async ([src, a]) => { const c = await import('./js/core.js'); return new Function('c', 'a', `return (async () => { ${src} })()`)(c, a); }, [fn, arg]);

// ============ 1. Telemetría automática al cargar las fotos del dron ============
if (FOTOS && fs.existsSync(FOTOS)) {
  const files = fs.readdirSync(FOTOS).filter((f) => /\.jpe?g$/i.test(f)).sort().map((f) => path.join(FOTOS, f));
  await core(`const l = c.defaults('lot', a.pid); Object.assign(l, { name: 'Playa Brighton', boundaryJSON: JSON.stringify([[46.8418,-91.9958],[46.8418,-91.9935],[46.8436,-91.9935],[46.8436,-91.9958]]) }); await c.save(l);`, { pid });
  await prueba(`Telemetría automática con ${files.length} fotos DJI reales`, async () => {
    await go(`#/p/${pid}/dron`, 1500);
    await page.setInputFiles('input[data-in] >> nth=2', files);
    for (let i = 0; i < 180 && !(await core(`return c.list('flight', a).some((f) => f.telJSON);`, pid)); i++) await page.waitForTimeout(1000);
    const r = await core(`const f = c.list('flight', a.pid).find((x) => x.telJSON), t = JSON.parse(f.telJSON), tr = c.list('track', a.pid).find((x) => x.flightID === f.id); return { fid: f.id, s: t.summary || t, lot: f.lotID && c.get(f.lotID)?.name, tr: tr ? { n: JSON.parse(tr.pointsJSON || tr.samplesJSON || '[]').length, op: tr.operation } : null };`, { pid });
    const s = r.s; globalThis.FID = r.fid;
    const ok = Math.abs(s.distM - 255.57) < 1 && Math.abs(s.durationS - 124) < 1 && Math.abs(s.intervalS - 7) < 0.5 && r.lot === 'Playa Brighton' && r.tr;
    return [ok, `distancia ${s.distM?.toFixed(2)} m (Haversine 255,57), ${s.durationS} s, cada ${s.intervalS} s, lote «${r.lot}», recorrido ${r.tr ? r.tr.op : 'NO creado'}`];
  });
  await prueba('Pestaña Telemetría del vuelo (gráficas + CSV + GPX)', async () => {
    await go(`#/p/${pid}/dron/${globalThis.FID}`, 2500); await page.click('[data-t="tel"]'); await page.waitForTimeout(1500);
    const t = await txt(), svgs = await page.evaluate(() => document.querySelectorAll('[data-p="tel"] svg').length);
    await page.evaluate(() => { const t = document.querySelector('#toast'); if (t) t.remove(); document.querySelector('[data-telcsv]')?.scrollIntoView({ block: 'center' }); });
    const csv = await download(() => page.click('[data-telcsv]')), gpx = await download(() => page.click('[data-telgpx]'));
    const lines = fs.readFileSync(csv, 'utf8').trim().split('\n').length, trk = (fs.readFileSync(gpx, 'utf8').match(/<trkpt/g) || []).length;
    const an = await ancho(); return [svgs >= 3 && lines === 19 && trk === 18 && an, `${svgs} gráficas, CSV ${lines - 1} filas, GPX ${trk} puntos${an ? '' : ' · ' + anchos.at(-1)}`];
  });
} else reg('Telemetría con fotos DJI', false, 'falta la carpeta de fotos (4.º argumento)');

// ============ 2. Conteo de copas en imagen aérea real (NEON OSBS_029, 0,1 m) ============
const neonFid = await page.evaluate(async ({ pid, C }) => {
  const c = await import('./js/core.js'); const b = await (await fetch('tests/datos/OSBS_029.png')).blob(); await c.putFile('dron/neon/mosaic.png', b);
  const d = 40, la = d / 110574, lo = d / (111320 * Math.cos(C.lat * Math.PI / 180)); // 400 px × 0,1 m
  const f = c.defaults('flight', pid); Object.assign(f, { name: 'NEON OSBS 029', mosaicFile: 'dron/neon/mosaic.png', mosaicBounds: JSON.stringify([[C.lat, C.lon], [C.lat + la, C.lon + lo]]) }); await c.save(f); return f.id;
}, { pid, C });
await prueba('Conteo de copas sin marco (NEON real, 61 copas a mano)', async () => {
  await go(`#/p/${pid}/conteo/nuevo`, 1200);
  await page.selectOption('[data-src]', `f:${neonFid}`); await page.selectOption('[data-crop]', String(8)); await page.waitForTimeout(200);
  await page.click('[data-run]'); await page.waitForSelector('[data-save]', { timeout: 60000 });
  const p = num(await kpiVal('Plantas'));
  return [p >= 52 && p <= 70 && await ancho(), `${p} copas detectadas (61 reales; la prueba unitaria mide P 0,73 R 0,72)`];
});

// ============ 3. Conteo de palmas en tresbolillo + censo palma a palma ============
const palm = await page.evaluate(async ({ pid, C }) => {
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const SOIL = [150, 115, 80], LEAF = [55, 120, 40], YOUNG = [112, 118, 72];
  const w = 600, h = 500, ppm = 5, s = 9 * ppm, th = 17 * Math.PI / 180, data = new Uint8ClampedArray(w * h * 4);
  for (let k = 0; k < w * h; k++) { const n = (rnd() - 0.5) * 30; data[k * 4] = SOIL[0] + n; data[k * 4 + 1] = SOIL[1] + n; data[k * 4 + 2] = SOIL[2] + n; data[k * 4 + 3] = 255; }
  const a1 = [s * Math.cos(th), s * Math.sin(th)], a2 = [s * Math.cos(th + Math.PI / 3), s * Math.sin(th + Math.PI / 3)], o = [13, 21], want = { palma: 0, confirmar: 0, hueco: 0 }, margin = 60, nodes = [];
  for (let j = -20; j < 30; j++) for (let i = -20; i < 30; i++) {
    const x = o[0] + i * a1[0] + j * a2[0], y = o[1] + i * a1[1] + j * a2[1]; if (x < -40 || y < -40 || x > w + 40 || y > h + 40) continue;
    const inner = x > margin && y > margin && x < w - margin && y < h - margin, r = rnd(), st = !inner ? 'palma' : r < 0.07 ? 'hueco' : r < 0.14 ? 'confirmar' : 'palma';
    nodes.push({ x, y, st }); if (st === 'hueco') continue;
    const R = st === 'palma' ? 3.6 * ppm : 1.1 * ppm, Cc = st === 'palma' ? LEAF : YOUNG;
    for (let yy = Math.floor(y - R); yy <= y + R; yy++) for (let xx = Math.floor(x - R); xx <= x + R; xx++) {
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue; const d = Math.hypot(xx - x, yy - y); if (d > R) continue;
      const k = yy * w + xx, sh = 1 - 0.35 * d / R; data[k * 4] = Cc[0] * sh + (rnd() - 0.5) * 16; data[k * 4 + 1] = Cc[1] * (0.8 + 0.2 * sh) + (rnd() - 0.5) * 16; data[k * 4 + 2] = Cc[2] * sh + (rnd() - 0.5) * 16;
    }
  }
  // borde del lote lejos de cualquier planta (≥ 4 px): así la verdad no depende de medio píxel en el borde
  let M = margin; const near = (m) => nodes.some((q) => [q.x - m, w - m - q.x, q.y - m, h - m - q.y].some((d) => Math.abs(d) < 4)); while (near(M) && M < margin + 40) M += 0.5;
  for (const q of nodes) if (q.x > M && q.y > M && q.x < w - M && q.y < h - M) want[q.st]++;
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h; cv.getContext('2d').putImageData(new ImageData(data, w, h), 0, 0);
  const blob = await new Promise((r) => cv.toBlob(r, 'image/png')), c = await import('./js/core.js'); await c.putFile('dron/palma/mosaic.png', blob);
  const lat0 = C.lat + 0.01, kx = 111320 * Math.cos(lat0 * Math.PI / 180), N = lat0 + 100 / 110574, W = C.lon, E = C.lon + 120 / kx;
  const px = (X, Y) => [N - (Y / h) * (N - lat0), W + (X / w) * (E - W)], m = M;
  const l = c.defaults('lot', pid); Object.assign(l, { name: 'Lote palma', crop: 'Palma', boundaryJSON: JSON.stringify([px(m, m), px(w - m, m), px(w - m, h - m), px(m, h - m)]) }); await c.save(l);
  const f = c.defaults('flight', pid); Object.assign(f, { name: 'Vuelo palma', lotID: l.id, mosaicFile: 'dron/palma/mosaic.png', mosaicBounds: JSON.stringify([[lat0, W], [N, E]]) }); await c.save(f);
  return { fid: f.id, lid: l.id, want };
}, { pid, C });
let rid = null;
await prueba('Conteo de palmas tresbolillo 9 m (palmas, por confirmar, huecos)', async () => {
  await go(`#/p/${pid}/conteo/nuevo?vuelo=${palm.fid}`, 600); // con ?vuelo= cuenta solo
  await page.waitForSelector('[data-save]', { timeout: 60000 });
  const got = { palma: num(await kpiVal('Plantas')), confirmar: num(await kpiVal('Por confirmar')), hueco: num(await kpiVal('Huecos')) }, t = await txt();
  await page.click('[data-save]'); await page.waitForFunction(() => /\/conteo\/[^/n]/.test(location.hash) && !/nuevo/.test(location.hash), null, { timeout: 15000 }); await page.waitForTimeout(1500);
  rid = (await page.evaluate(() => location.hash)).split('/').pop();
  const ok = got.palma === palm.want.palma && got.confirmar === palm.want.confirmar && got.hueco === palm.want.hueco;
  return [ok && /9,00 m entre plantas|8,9\d m entre plantas|9,0\d m entre plantas/.test(t), `app ${JSON.stringify(got)} · verdad ${JSON.stringify(palm.want)} · ${t.match(/Marco encontrado[^.]*/)?.[0] || ''}`];
});
await prueba('Censo palma a palma: flecha, metros, líneas a cruzar, vibra al llegar, marcar', async () => {
  const rows = await core(`return JSON.parse(c.get(a).plantsJSON);`, rid);
  const p11 = rows.find((q) => q[0] === 1 && q[1] === 1), tgt = rows.find((q) => q[0] === 3 && q[1] === 2);
  await ctx.setGeolocation({ latitude: p11[2], longitude: p11[3], accuracy: 2 });
  await go(`#/p/${pid}/conteo/${rid}`, 1500); await page.click('[data-t="censo"]'); await page.click('[data-start]'); await page.waitForTimeout(1500);
  const here = await page.evaluate(() => document.querySelector('[data-here]')?.innerText || '');
  await page.fill('[data-gl]', '3'); await page.fill('[data-gp]', '2'); await page.click('[data-goto]'); await page.waitForTimeout(800);
  const nav = await page.evaluate(() => document.querySelector('[data-navtx]')?.innerText || ''), dist = num(nav.match(/([\d.,]+) m/)?.[1]);
  const expD = await page.evaluate(async ([a, b]) => (await import('./js/imagen.js')).bearingDist({ lat: a[2], lon: a[3] }, { lat: b[2], lon: b[3] }).dist, [p11, tgt]);
  await ctx.setGeolocation({ latitude: tgt[2], longitude: tgt[3], accuracy: 2 }); await page.waitForTimeout(2500);
  const vib = await page.evaluate(() => (window.__vib || []).length + ((window.__nat || []).filter((m) => m.type === 'haptic').length)), toast = await page.evaluate(() => document.querySelector('#toast')?.textContent || '');
  await page.click('[data-grade="3"]'); await page.waitForTimeout(900);
  const after = await core(`const r = c.get(a); const q = JSON.parse(r.plantsJSON).find((q) => q[0] === 3 && q[1] === 2); return { g: q[5], t: q[6], checked: r.checked };`, rid);
  const ok = /Línea 1 · planta 1/.test(here) && /Línea 3 · planta 2/.test(nav) && Math.abs(dist - expD) < 0.6 && /cruza 2 líneas/.test(nav) && vib >= 1 && after.g === 3 && after.t > 0 && after.checked === 1;
  return [ok && await ancho(), `junto a «${here.split('(')[0].trim()}» · ${nav.replace(/\s+/g, ' ').slice(0, 110)} (esperado ${expD.toFixed(1)} m) · vibró ${vib} · «${toast}» · grado ${after.g}, revisadas ${after.checked}${MODE === 'app' ? ' · háptica nativa' : ''}`];
});
await prueba('Exportar censo (CSV, GeoJSON, KML)', async () => {
  await page.click('[data-t="exp"]');
  const a = await download(() => page.click('[data-x="csv"]')), b = await download(() => page.click('[data-x="geojson"]')), k = await download(() => page.click('[data-x="kml"]'));
  const rows = fs.readFileSync(a, 'utf8').trim().split('\n'), g = JSON.parse(fs.readFileSync(b, 'utf8')), km = (fs.readFileSync(k, 'utf8').match(/<Placemark>/g) || []).length;
  const graded = rows.filter((r) => r.startsWith('3,2,')).map((r) => r.split(',')[5]);
  return [rows.length - 1 === g.features.length && km === g.features.length && graded[0] === '3', `${rows.length - 1} filas, ${g.features.length} puntos GeoJSON, ${km} en KML; L3-P2 grado ${graded[0]}`];
});

// ============ 4. Análisis de imagen (copa, GVI, copas, segmentar con un toque) ============
await prueba('Análisis de imagen NEON: copa, GVI, copas y segmento', async () => {
  await go(`#/p/${pid}/imagen`, 1000); await page.fill('[data-gsd]', '10');
  const fc = page.waitForEvent('filechooser'); await page.click('[data-pick]'); await (await fc).setFiles(path.resolve('web/tests/datos/OSBS_029.png'));
  await page.waitForSelector('[data-v="crowns"]', { timeout: 20000 });
  const cover = num(await kpiVal('Cobertura de copa')), gvi = num(await kpiVal('Verde visible (GVI)'));
  await page.click('[data-v="crowns"]'); await page.waitForTimeout(1500); const cr = num(await kpiVal('Copas'));
  const cvL = page.locator('[data-box] canvas'), box = await cvL.boundingBox(); await cvL.click({ position: { x: box.width * 215 / 400, y: box.height * 78.5 / 400 } }); await page.waitForTimeout(800); // centro de la copa marcada (203,67)–(227,90), verde
  const seg = await kpiVal('Segmento'), segM = num((seg || '').replace(/ m²/, '')); await page.click('[data-save]'); await page.waitForTimeout(600);
  const saved = await core(`return c.list('imgstat', a).length;`, pid);
  return [cover > 15 && cover < 95 && gvi > 5 && cr >= 40 && cr <= 80 && segM >= 2 && segM <= 80 && saved === 1, `copa ${cover} %, GVI ${gvi} %, ${cr} copas, segmento ${seg} al tocar una copa marcada (caja de 5,5 m²), guardado ${saved}`];
});

// ============ 5. Georreferenciar una imagen (4 puntos, afín, RMSE) → SIG y GeoTIFF ============
await prueba('Georreferenciar con 4 puntos → capa del SIG y GeoTIFF', async () => {
  await go(`#/p/${pid}/sig/georef`, 1500);
  const fc = page.waitForEvent('filechooser'); await page.click('[data-pick]'); await (await fc).setFiles(path.resolve('web/tests/datos/OSBS_029.png')); await page.waitForTimeout(1200);
  const cvL = page.locator('[data-box] canvas'), mpL = page.locator('[data-map]');
  for (const [fx, fy] of [[0.15, 0.15], [0.85, 0.2], [0.8, 0.85], [0.2, 0.8]]) {
    const cv = await cvL.boundingBox(); await cvL.click({ position: { x: cv.width * fx, y: cv.height * fy } }); await page.waitForTimeout(250);
    const mp = await mpL.boundingBox(); await mpL.click({ position: { x: mp.width * (0.2 + fx * 0.5), y: mp.height * (0.2 + fy * 0.5) } }); await page.waitForTimeout(350);
  }
  await page.waitForSelector('[data-save]', { timeout: 10000 });
  const t = await txt(), rmse = num((t.match(/([\d.,]+) m\s*RMSE|RMSE\s*([\d.,]+) m/) || []).slice(1).find(Boolean) || await kpiVal('RMSE'));
  await page.click('[data-save]'); await page.waitForTimeout(2500);
  const lay = await core(`return c.list('gislayer', a).filter((l) => /Georreferenciada/.test(l.name)).map((l) => ({ w: l.w, h: l.h, crs: l.crs, src: l.source }));`, pid);
  const tif = await download(() => page.click('[data-tif]')), head = fs.readFileSync(tif).subarray(0, 4).toString('latin1');
  return [lay.length === 1 && head.startsWith('II*') && rmse < 1 && /afín/.test(t), `RMSE ${rmse} m · capa ${lay[0]?.w}×${lay[0]?.h} EPSG:${lay[0]?.crs} · GeoTIFF ${fs.statSync(tif).size} B`];
});

// ============ 6. Plan 3D para DJI Mini (cuadrícula + órbita) ============
await prueba('Plan 3D DJI Mini 4 Pro (GSD, cuadrícula, órbita, KML)', async () => {
  await go(`#/p/${pid}/vuelo`, 1200);
  await page.evaluate(() => { const s = (k, v) => { const e = document.querySelector(`[data-k="${k}"]`); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }; s('h3', 60); s('w3', 100); s('l3', 100); });
  await page.waitForTimeout(400); const g = await kpiVal('GSD'), t = await page.evaluate(() => document.querySelector('[data-3d]')?.innerText || '');
  await page.selectOption('[data-k="lot"]', { index: 1 }).catch(() => {});
  const k = await download(() => page.click('[data-orb]')), pm = (fs.readFileSync(k, 'utf8').match(/<Point>/g) || []).length;
  // a mano: 9,7 mm · 60 m / (6,72 mm · 4032 px) = 2,148 cm/px
  return [/2,1[45]/.test(t) && /Mini 4 Pro/.test(t) && pm >= 24, `GSD ${t.match(/[\d,]+ cm\/px/)?.[0]} (a mano 2,148) · ${t.split('\n').find((x) => /líneas/.test(x)) || ''} · órbita ${pm} fotos en KML`];
});

// ============ 7. Satélite: 3 índices, resolución, cambios ============
await prueba('¿Qué satélite sirve? (píxeles puros del lote de palma)', async () => {
  await go(`#/p/${pid}/resolucion/${palm.lid}`, 2000); const t = await txt();
  const h = await page.evaluate(() => document.querySelectorAll('#main table tr').length);
  return [h >= 6 && /Sentinel/.test(t) && /Landsat/.test(t) && await ancho(), `${h - 1} sensores en la tabla · ${t.match(/[\d,.]+ píxeles[^\n]*/)?.[0] || ''}`];
});
for (const [ruta, nombre, quiere] of [['indices3', 'NDVI, NDMI y NDRE del lote', /Diagnóstico combinado/i], ['cambios', 'Cambios entre fechas en hectáreas', /Matriz de cambio/i]]) {
  await prueba(`${nombre}${RED ? ' (red real)' : ' (sin red: error claro)'}`, async () => {
    await go(`#/p/${pid}/${ruta}/${palm.lid}`, 1200);
    if (ruta === 'cambios') await page.click('[data-go]');
    await page.waitForFunction((src) => new RegExp(src).test(document.querySelector('#main [data-out]')?.innerText || '') || /Diagnóstico combinado|Matriz de cambio/i.test(document.querySelector('#main')?.innerText || ''), 'Error|⚠️', { timeout: RED ? 300000 : 60000 }).catch(() => {});
    const t = await txt(), o = await page.evaluate(() => document.querySelector('#main [data-out]')?.innerText || ''), err = /Error|⚠️/.test(o);
    return RED ? [!err && quiere.test(t), (err ? o : (t.match(quiere) ? t.slice(t.search(quiere)) : t)).replace(/\s+/g, ' ').slice(0, 220)] : [err && /Reintentar/.test(t), `sin red muestra el error y «Reintentar»: ${t.match(/Error[^\n]*/)?.[0]?.slice(0, 120)}`];
  });
}
if (RED) await prueba('Conteo de copas sobre imagen satelital Esri del lote (red real)', async () => {
  // lote en bosque (Amazonas, cerca de Leticia): copas sueltas, modo «sin marco»
  const l2 = await core(`const l = c.defaults('lot', a); Object.assign(l, { name: 'Bosque Leticia', boundaryJSON: JSON.stringify([[-4.1235,-69.9445],[-4.1235,-69.9425],[-4.1218,-69.9425],[-4.1218,-69.9445]]) }); await c.save(l); return l.id;`, pid);
  await go(`#/p/${pid}/conteo/nuevo`, 1000); await page.selectOption('[data-src]', `s:${l2}`); await page.selectOption('[data-lot]', l2); await page.selectOption('[data-crop]', '8');
  await page.click('[data-run]'); await page.waitForFunction(() => document.querySelector('[data-save]') || /⚠️/.test(document.querySelector('[data-out]')?.innerText || ''), null, { timeout: 120000 });
  const t = await page.evaluate(() => document.querySelector('[data-out]').innerText), p = num(await kpiVal('Plantas'));
  return [!/⚠️/.test(t) && p > 20, `${p} copas en ~3,5 ha · ${(t.match(/Imagen: [^·]*/) || [''])[0]}`];
});

reg('Sin errores de JavaScript', errs.length === 0, errs.slice(0, 5).join(' | ') || 'ninguno');
const fallas = res.filter((r) => !r.ok);
fs.writeFileSync(path.join(OUT, 'resultado.json'), JSON.stringify({ modo: MODE, motor: process.env.MOTOR || 'chromium', res }, null, 1));
console.log(`REELS ${MODE}/${process.env.MOTOR || 'chromium'}: ${res.length - fallas.length}/${res.length} OK`);
await browser.close();
process.exit(fallas.length ? 1 : 0);
