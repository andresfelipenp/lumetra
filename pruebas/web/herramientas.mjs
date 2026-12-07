// Cada herramienta con SU flujo y un resultado que se comprueba con la fórmula hecha aparte (no basta con que abra).
// Lote nuevo en Neiva; calculadoras con valores distintos a los de fábrica; obra civil con CSV importado; pesajes,
// recorrido del tractor con GPS que se mueve, foto RGB, exportes (KML, Excel, CSV) y el informe.
// Uso: node pruebas/web/herramientas.mjs <url-base> <salida> [web|app]
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const { chromium, webkit, devices } = createRequire(import.meta.url)('playwright');
const MOTOR = process.env.MOTOR === 'webkit' ? webkit : chromium;
const BASE = process.argv[2] || 'http://127.0.0.1:8080/';
const OUT = process.argv[3] || 'resultados-herramientas';
const MODE = process.argv[4] || 'web';
fs.mkdirSync(path.join(OUT, 'capturas'), { recursive: true });
const C = { lat: 2.93, lon: -75.28 }, dg = (m) => m / 111320;

const browser = await MOTOR.launch();
const ctx = await browser.newContext({ ...devices['iPhone 15 Pro'], locale: 'es-CO', timezoneId: 'America/Bogota', geolocation: { latitude: C.lat, longitude: C.lon, accuracy: 4 }, permissions: ['geolocation'], serviceWorkers: 'block', acceptDownloads: true });
if (MODE === 'app') await ctx.addInitScript(() => { window.webkit = { messageHandlers: { lumetra: { postMessage: (m) => { (window.__nat ||= []).push(m); } } } }; });
await ctx.addInitScript(() => { window.print = () => { window.__printed = (window.__printed || 0) + 1; }; });
const page = await ctx.newPage();
const errs = []; page.on('pageerror', (e) => errs.push(e.message));
page.on('dialog', (d) => d.accept());
const res = []; let n = 0;
const shot = async (name) => { await page.screenshot({ path: path.join(OUT, 'capturas', `${String(++n).padStart(2, '0')}-${name.replace(/[^\w-]+/g, '_')}.png`) }).catch(() => {}); };
const reg = (nombre, ok, detalle) => { res.push({ nombre, ok, detalle }); console.log(`${ok ? 'OK   ' : 'FALLA'} ${nombre}: ${detalle}`); };
const go = async (h, t = 1500) => { await page.evaluate(() => { location.hash = '#/acerca'; }); await page.waitForTimeout(200); await page.evaluate((x) => { location.hash = x; }, h); await page.waitForTimeout(t); };
const txt = () => page.evaluate(() => (document.querySelector('#main') || document.body).innerText);
const set = async (k, v) => page.evaluate(([k, v]) => {
  const el = document.querySelector(`#main [data-k="${k}"], #main [name="${k}"]`); if (!el) throw new Error('sin campo ' + k);
  if (el.type === 'checkbox') el.checked = !!v; else el.value = v;
  el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
}, [k, String(v)]);
const fill = async (o) => { for (const [k, v] of Object.entries(o)) await set(k, v); await page.waitForTimeout(400); };
// número en formato es-CO → regex tolerante (1.234,5)
const nre = (x, dec) => { const s = x.toLocaleString('es-CO', { minimumFractionDigits: dec, maximumFractionDigits: dec }); return s.replace(/\./g, '\\.?').replace(/,/, ','); };
const tiene = (t, x, dec) => new RegExp(`(^|[^\\d])${nre(x, dec)}([^\\d]|$)`).test(t);
const nums = (t) => [...t.matchAll(/-?\d{1,3}(?:\.\d{3})*(?:,\d+)?|-?\d+(?:,\d+)?/g)].map((m) => parseFloat(m[0].replace(/\./g, '').replace(',', '.')));
const cerca = (t, x, tol) => nums(t).some((v) => Math.abs(v - x) <= tol);
async function prueba(nombre, fn) { try { const [ok, det] = await fn(); reg(nombre, ok, det); await shot(nombre); } catch (e) { reg(nombre, false, e.message.split('\n')[0]); await shot(nombre); } }
const download = async (accion) => { const [f] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), accion()]); const fp = path.join(OUT, f.suggestedFilename()); await f.saveAs(fp); return { nombre: f.suggestedFilename(), bytes: fs.statSync(fp).size, fp }; };
const archivo = async (selector, files) => { const fc = page.waitForEvent('filechooser', { timeout: 15000 }); await page.click(selector); await (await fc).setFiles(files); };

await page.goto(BASE + (MODE === 'app' ? 'index.html?app=1' : ''), { waitUntil: 'load' });
await page.waitForTimeout(2600);
await page.click('[data-local]'); await page.waitForTimeout(600);
await page.click('[data-new]'); await page.fill('.modal input[name="name"]', 'Finca herramientas'); await page.click('.modal [data-ok]'); await page.waitForTimeout(1000);
const pid = (await page.evaluate(() => location.hash)).split('/')[2];
const lote = [[C.lat - dg(100), C.lon - dg(100)], [C.lat - dg(100), C.lon + dg(100)], [C.lat + dg(100), C.lon + dg(100)], [C.lat + dg(100), C.lon - dg(100)]];
const lid = await page.evaluate(async ({ pid, lote }) => { const c = await import('./js/core.js'); const l = c.defaults('lot', pid); Object.assign(l, { name: 'Lote prueba', crop: 'Maíz', boundaryJSON: JSON.stringify(lote) }); await c.save(l); return l.id; }, { pid, lote });

// ---------------- Herramientas (calculadoras) ----------------
await prueba('Densidad de siembra 4 × 3 m', async () => { await go('#/t/densidad'); await fill({ row: 4, pl: 3, area: 2.5 }); const t = await txt(); return [tiene(t, 833, 0) && tiene(t, 2083, 0), '10 000/(4·3) = 833 pl/ha; ×2,5 ha = 2 083']; });
await prueba('ETc y caudal de riego', async () => { await go('#/t/etc'); await fill({ et0: 5, kc: 1.1, rain: 1, ef: 0.9, area: 2, h: 10 }); const t = await txt();
  // ETc 5,5; lluvia efectiva 80 % → neta 4,7; bruta 5,22; volumen 104,4 m³/d; caudal 104 444/(10·3600) = 2,90 L/s
  return [tiene(t, 5.5, 2) && tiene(t, 4.7, 2) && tiene(t, 5.22, 2) && tiene(t, 104.4, 1) && tiene(t, 2.9, 2), t.match(/[\d,.]+ mm\/día \| ETc[^|]*/)?.[0] || t.slice(0, 120)]; });
await prueba('Riego por goteo', async () => { await go('#/t/riego'); await fill({ et0: 5, kc: 1, kr: 0.5, ef: 80, dp: 3, dh: 4, ng: 2, qg: 2, area: 1 }); const t = await txt();
  // ETc loc 2,5; bruta 3,125 mm; por planta 3,125·12 = 37,5 L; tiempo 37,5/4 = 9,375 h = 9 h 22 min; 833 plantas
  return [tiene(t, 2.5, 2) && tiene(t, 37.5, 1) && /9 h 2[23] min/.test(t) && tiene(t, 833, 0), (t.match(/\d+ h \d+ min/) || [''])[0]]; });
await prueba('Canal (Manning)', async () => { await go('#/t/canal'); await fill({ b: 1, z: 1.5, y: 0.5, S: 0.002, n: 0.03, Q: 500, bl: 0.2 }); const t = await txt();
  const A = (1 + 1.5 * 0.5) * 0.5, P = 1 + 2 * 0.5 * Math.sqrt(1 + 2.25), R = A / P, Q = (1 / 0.03) * A * R ** (2 / 3) * Math.sqrt(0.002) * 1000;
  return [tiene(t, A, 4) && tiene(t, Q, 1), `A ${A.toFixed(4)} m², Q ${Q.toFixed(1)} L/s`]; });
await prueba('Tamaño de muestra', async () => { await go('#/t/muestra'); await fill({ N: 1000, z: 1.96, e: 0.05, p: 0.5 }); const t = await txt();
  const nn = (1000 * 1.96 ** 2 * 0.25) / (0.0025 * 999 + 1.96 ** 2 * 0.25); return [tiene(t, nn, 2) && /280/.test(t), `n = ${nn.toFixed(2)} → 280`]; });
await prueba('Calibración de fumigadora', async () => { await go('#/t/calib'); await fill({ largo: 20, ancho: 2, gasto: 1.2, tanque: 20, dosis: 2, area: 3 }); const t = await txt();
  // 1,2 L / 40 m² = 300 L/ha; área por tanque 666,7 m²; producto por tanque 2·0,06667 = 133 mL; 45 tanques; total 6
  return [tiene(t, 300, 0) && tiene(t, 667, 0) && tiene(t, 133, 0) && tiene(t, 45, 0), '300 L/ha · 667 m²/tanque · 133 mL · 45 tanques']; });
await prueba('Plan de vuelo (LiDAR y foto)', async () => { await go('#/t/vuelo'); await fill({ altura: 80, traslape: 60, fov: 70 }); const t = await txt();
  const fr = 2 * 80 * Math.tan((35 * Math.PI) / 180), gsd = (17.3 * 80) / (12.3 * 5280) * 100; return [tiene(t, fr, 1) && tiene(t, gsd, 2), `franja ${fr.toFixed(1)} m, GSD ${gsd.toFixed(2)} cm/px`]; });
await prueba('CO₂ de un árbol (Chave 2014)', async () => { await go('#/t/co2'); await fill({ d: 30, h: 12, rho: 0.6 }); const t = await txt();
  const agb = 0.0673 * (0.6 * 900 * 12) ** 0.976; // kg
  return [tiene(t, agb, 0) || tiene(t, agb / 1000, 3) || tiene(t, agb, 1), `AGB esperado ${agb.toFixed(1)} kg · ${(t.match(/[\d.,]+ kg[^|]*/) || [''])[0]}`]; });
await prueba('ET₀ FAO-56', async () => { await go('#/t/eto'); await fill({ tmax: 34, tmin: 23, rhmax: 80, rhmin: 40, uz: 2, zm: 2, n: 8, lat: 2.93, z: 442 }); const t = await txt();
  const A = await page.evaluate(async () => { const a = await import('./js/agri.js'); return Object.keys(a).filter((k) => /eto/i.test(k)); }); const v = parseFloat((t.match(/(\d+,\d+)\s*mm\/d/) || [])[1]?.replace(',', '.'));
  return [v > 3 && v < 8, `ET₀ ${v} mm/día (rango físico 3–8 en Neiva; fórmula probada en agri.test) · ${A.join(',')}`]; });
await prueba('Coordenadas MAGNA Origen Nacional', async () => { await go('#/t/coords'); await fill({ lat: 4.5981, lon: -74.0758 }); const t = await txt();
  // Bogotá Plaza de Bolívar: E 4 880 713, N 2 066 175 (Origen Nacional; a mano: Δλ −1,0758° ≈ −119,3 km × 0,9992) en EPSG:9377 (sig.test compara con PROJ al mm)
  const e = parseFloat(t.match(/([\d.]+),\d+ m\s+Este/)?.[1].replace(/\./g, '')), nn = parseFloat(t.match(/([\d.]+),\d+ m\s+Norte/)?.[1].replace(/\./g, ''));
  return [Math.abs(e - 4880713) < 50 && Math.abs(nn - 2066175) < 50, `E ${e} N ${nn}`]; });
await prueba('Coordenadas con mi GPS', async () => { await go('#/t/coords'); await page.click('[data-g]'); await page.waitForTimeout(2500); const v = await page.evaluate(() => document.querySelector('[data-k=lat],[name=lat]').value); return [Math.abs(parseFloat(v) - C.lat) < 0.001, `lat ${v}`]; });
await prueba('GPS promediado 30 s', async () => { await go('#/t/gps'); await page.selectOption('[data-secs]', '30'); await page.click('[data-go]');
  await page.waitForSelector('[data-savebox]:not([hidden])', { timeout: 60000 }); const t = await txt(); return [/2\.930+, -75\.280+/.test(t) && /Error 95/.test(t), (t.match(/2\.93\d*, -75\.\d+/) || [''])[0] + ' · ' + (t.match(/[\d,]+ c?m\s+Error 95/) || [''])[0].replace(/\s+/g, ' ')]; });
const foto = (() => { const d = process.env.FOTOS || 'fotos'; const f = fs.existsSync(d) ? fs.readdirSync(d).filter((x) => /\.(jpe?g|png)$/i.test(x)) : []; return f.length ? path.join(d, f[0]) : null; })();
await prueba('Índices RGB de una foto', async () => { if (!foto) return [false, 'sin foto de prueba (pruebas/web/fotos)']; await go('#/t/rgb'); await archivo('[data-p]', foto); await page.waitForFunction(() => /Cobertura[^|]*\|?\s*[\d,]+\s?%|[\d,]+\s?%\s*\|?\s*Cobertura/.test(document.querySelector('#main').innerText), null, { timeout: 30000 }); const t = await txt(); const c = parseFloat((t.match(/([\d,]+) %\s+Cobertura/) || [])[1]?.replace(',', '.')); return [c > 0 && c <= 100 && /ExG/.test(t), `cobertura ${c} % (foto sintética: 42,7 % de píxeles verdes contados aparte)`]; });
await prueba('Clinómetro abre', async () => { await go('#/t/clino'); await page.click('[data-o]'); await page.waitForTimeout(1500); const t = await txt(); return [!/rror/.test(t), 'Usa el sensor de inclinación del teléfono: el valor real solo se puede ver en el iPhone · ' + t.replace(/\n/g, ' ').slice(0, 100)]; });

// ---------------- Lotes / Campo ----------------
await prueba('KML del lote con líneas de vuelo', async () => { await go(`#/p/${pid}/vuelo`); await set('lot', lid); await page.waitForTimeout(800); const d = await download(() => page.click('[data-kml]')); const k = fs.readFileSync(d.fp, 'utf8'); return [/<kml/.test(k) && /LineString/.test(k), `${d.nombre} ${d.bytes} B`]; });
await prueba('Pesajes con GPS → mapa de rendimiento', async () => {
  for (const [i, [dy, dx, kg]] of [[-50, -50, 120], [40, -60, 180], [-30, 50, 90], [50, 50, 150]].entries()) {
    await go(`#/p/${pid}/e/harvest/nuevo`); await fill({ lotID: lid, amount: kg, unit: 'kg', unitKg: 1, areaM2: 100, latitude: (C.lat + dg(dy)).toFixed(6), longitude: (C.lon + dg(dx)).toFixed(6), accuracyM: 3 }); await page.click('[data-save]'); await page.waitForTimeout(900);
  }
  await go(`#/p/${pid}/rendimiento`, 2500); const t = await txt(); const capa = await page.evaluate(() => document.querySelectorAll('#main .leaflet-overlay-pane img, #main .leaflet-overlay-pane canvas, #main .leaflet-overlay-pane path').length);
  // 540 kg en 400 m² → promedio 13,5 t/ha
  return [!/al menos 3 pesajes/.test(t) && capa > 0, `${capa} capas · ${(t.match(/[\d,]+ t\/ha[^|]*/) || [''])[0]}`]; });
await prueba('Recorrido del tractor con GPS en movimiento', async () => {
  await go(`#/p/${pid}/recorrido/nuevo`); await fill({ name: 'Abonada prueba', lotID: lid, implementWidthM: 6 }); await set('live', '');
  await page.click('[data-start]'); await page.waitForTimeout(1500);
  // 3 pasadas de 140 m separadas 6 m, a ~10 m/s como máximo (el filtro de saltos descarta > 15 m/s)
  for (let k = 0; k < 45; k++) { const pasada = Math.floor(k / 15), x = (k % 15) * 10 - 70; await ctx.setGeolocation({ latitude: C.lat + dg(-60 + pasada * 6), longitude: C.lon + dg(pasada % 2 ? -x : x), accuracy: 3 }); await page.waitForTimeout(1100); }
  await page.click('[data-end]'); await page.waitForTimeout(800); await page.click('.modal [data-a=ok]').catch(() => {}); await page.waitForTimeout(2500);
  await ctx.setGeolocation({ latitude: C.lat, longitude: C.lon, accuracy: 4 });
  const t = await txt(); const ha = parseFloat((t.match(/([\d,]+) ha\s+Área neta/) || [])[1]?.replace(',', '.'));
  // 3 pasadas de ~135 m × 6 m ≈ 0,24 ha
  return [ha > 0.1 && ha < 0.4, `área neta ${ha} ha (3 pasadas de 140 m × 6 m ≈ 0,25 ha)`]; });
await prueba('Exportar recorrido a KML', async () => { const d = await download(() => page.click('[data-kml]')); return [/LineString/.test(fs.readFileSync(d.fp, 'utf8')), `${d.nombre} ${d.bytes} B`]; });
await prueba('Fecha de cosecha por lote', async () => { await go(`#/p/${pid}/cosecha`); const t = await txt(); return [/Lote prueba/.test(t) && /(\d{1,2} de \w+|ciclo|días|Perenne)/.test(t), t.split('\n').find((l) => /Lote prueba/.test(l)) || '']; });

// ---------------- Obra civil ----------------
const csvTopo = path.join(OUT, 'topo.csv');
{ const L = []; for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) L.push(`${(C.lat + dg(i * 20)).toFixed(7)},${(C.lon + dg(j * 20)).toFixed(7)},${(500 + i * 1 + j * 0.5).toFixed(2)},P${i}${j}`); fs.writeFileSync(csvTopo, L.join('\n')); }
let topoId = '';
await prueba('Topografía: importar CSV → TIN y curvas', async () => { await go(`#/p/${pid}/civil/topo/nuevo`); await set('name', 'Lote topo'); await set('source', 'rtk').catch(() => {}); await archivo('[data-imp]', csvTopo); await page.waitForTimeout(2000); await page.click('[data-save]').catch(() => {}); await page.waitForTimeout(1200);
  topoId = (await page.evaluate(() => location.hash)).split('/').pop(); const t = await txt();
  // 36 puntos, desnivel 5 + 2,5 = 7,5 m, área 100×100 = 1,0 ha
  return [cerca(t, 36, 0) && cerca(t, 7.5, 0.01) && cerca(t, 0.996, 0.01), (t.match(/Desnivel[^|]*\|[^|]*|[\d,]+ m \| Desnivel/) || [''])[0] + ' · ' + (t.match(/[\d,]+ ha/) || [''])[0]]; });
await prueba('Corte y relleno contra plataforma', async () => { await go(`#/p/${pid}/civil/corte/nuevo`); await set('name', 'Explanación'); await page.selectOption('[data-k=surveyID],[name=surveyID]', { index: 1 }); await fill({ z0: 503.75, cell: 2 }); await page.click('[data-calc]'); await page.waitForTimeout(2500); const t = await txt();
  // plano 500 + 0,05·y + 0,025·x en 100 × 100 m; plataforma a 503,75 → corte = ∫∫ max(0, z − 503,75) = 6 771 m³ (integral numérica aparte)
  const vols = [...t.matchAll(/([\d.]+,?\d*)\s*m³/g)].map((m) => parseFloat(m[1].replace(/\./g, '').replace(',', '.'))).filter((x) => x > 100);
  return [vols.some((v) => Math.abs(v - 6771) / 6771 < 0.03), `volúmenes ${vols.slice(0, 4).join(' · ')} m³ (a mano, integral numérica: 6 771)`]; });
await prueba('Vía: rasante con curvas verticales', async () => { await go(`#/p/${pid}/civil/via/nuevo`); await set('name', 'Vía interna'); await page.click('[data-calc]'); await page.waitForTimeout(1500); const t = await txt();
  // PIV (0,100) (200,106) (400,102): pendientes +3 % y −2 %
  return [/3,0+ ?%/.test(t) && /-?−?2,0+ ?%/.test(t), (t.match(/[-−]?\d,\d+ ?%/g) || []).slice(0, 4).join(' ')]; });
await prueba('Hidrología: caudal por método racional', async () => { await go(`#/p/${pid}/civil/hidro/nuevo`); await fill({ name: 'Quebrada', areaKm2: 2, perimKm: 6.5, lengthKm: 2.5, hMax: 1500, hMin: 1300, C: 0.4 }); await page.waitForTimeout(800); const t = await txt();
  const q = (t.match(/([\d,]+)\s*m³\/s/) || [])[1]; return [!!q && parseFloat(q.replace(',', '.')) > 0, `Q = ${q} m³/s · ${(t.match(/[\d,]+ mm\/h/) || [''])[0]}`]; });
await prueba('Agregados: pila cónica', async () => { await go(`#/p/${pid}/civil/agregado/nuevo`); await fill({ name: 'Arena', shape: 'cono', r: 3, h: 2, bulk: 1.55, truckM3: 6 }); const t = await txt();
  const V = (Math.PI * 9 * 2) / 3; return [cerca(t, V, 0.06) && cerca(t, V * 1.55, 0.1), `esperado V ${V.toFixed(2)} m³, ${(V * 1.55).toFixed(1)} t · app: ${(t.match(/[\d,.]+ m³[^\n]*/) || [''])[0]}`]; });
await prueba('Bitácora de obra con GPS', async () => { await go(`#/p/${pid}/civil/bitacora/nuevo`); await fill({ front: 'Vía', activity: 'Afirmado', crew: 6, progressPct: 30 }); await page.click('[data-save]'); await page.waitForTimeout(1200); await go(`#/p/${pid}/civil/bitacora`); const t = await txt(); return [/Afirmado|Vía/.test(t), t.split('\n').find((l) => /Afirmado|Vía/.test(l)) || '']; });
await prueba('Laboratorio: límites de Atterberg → LL, LP, IP y carta', async () => { await go(`#/p/${pid}/civil/lab/nuevo?t=atterberg`); await set('sampleCode', 'AP-1');
  // w = (húmedo − seco)/(seco − recipiente): 45, 42, 39 % a 15, 25, 35 golpes; LP 22 y 23 % → 22,5
  const LLp = [[15, 49], [25, 48.4], [35, 47.8]], PLp = [32.2, 32.3];
  await page.evaluate(({ LLp, PLp }) => { const put = (tr, k, v) => { const i = tr.querySelector(`[data-c=${k}]`); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); };
    const ll = [...document.querySelectorAll('[data-ll] tbody tr')], pl = [...document.querySelectorAll('[data-pl] tbody tr')];
    LLp.forEach(([N, w], i) => { put(ll[i], 'N', N); put(ll[i], 'wet', w); put(ll[i], 'dry', 40); put(ll[i], 'tare', 20); });
    PLp.forEach((w, i) => { put(pl[i], 'wet', w); put(pl[i], 'dry', 30); put(pl[i], 'tare', 20); }); }, { LLp, PLp });
  await page.waitForTimeout(800); const t = await txt();
  const xs = [15, 25, 35].map(Math.log10), ys = [45, 42, 39], mx = xs.reduce((a, b) => a + b) / 3, my = 42, b = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / xs.reduce((a, x) => a + (x - mx) ** 2, 0), LL = my + b * (Math.log10(25) - mx);
  const ll = parseFloat((t.match(/([\d,]+) %\s+Límite líquido/) || [])[1]?.replace(',', '.')), lp = parseFloat((t.match(/([\d,]+) %\s+Límite plástico/) || [])[1]?.replace(',', '.'));
  return [Math.abs(ll - LL) < 0.3 && Math.abs(lp - 22.5) < 0.05 && /\bCL\b|arcilla de baja/i.test(t), `LL app ${ll} (a mano ${LL.toFixed(1)}), LP ${lp} (22,5), IP ${(ll - lp).toFixed(1)}, ${/\bCL\b/.test(t) ? 'CL' : 'sin grupo'}`]; });

// ---------------- Ingeniería agrícola del lote ----------------
await prueba('Encalado (Cochrane, Salinas y Sánchez)', async () => { await go(`#/p/${pid}/fertil`); await fill({ ph: 4.8, al: 2.5, ca: 1, mg: 0.3, ras: 25, d: 0.2, rhob: 1.2, prnt: 0.8 }); const t = await txt();
  // 1,5·[2,5 − 0,25·3,8] = 2,325 cmol·… → CaCO₃ 1,5·1,55·0,5 g·2 400 t = 2,79 t/ha; material PRNT 0,8 → 3,49 t/ha
  return [cerca(t, 3.49, 0.01) || cerca(t, 3487.5, 1), `esperado 3,49 t/ha de cal · app: ${(t.match(/[\d,.]+ t\/ha[^\n]*/) || [''])[0]}`]; });
await prueba('Costos, ingreso y margen del lote', async () => { await go(`#/p/${pid}/costos/${lid}`, 2000); await fill({ cat: 'Insumos', cname: 'Urea', cop: 1000000 }); await page.click('[data-add]'); await page.waitForTimeout(3000);
  await set('price', 2000); await page.waitForTimeout(3500); const t = await txt();
  // 540 kg pesados × 2 000 = 1 080 000; margen 80 000; costo/kg 1 852
  return [/1\.080\.000/.test(t) && /80\.000/.test(t) && /1\.852/.test(t), `ingreso ${(t.match(/\$\s?1\.080\.000/) || ['—'])[0]} · margen ${(t.match(/\$\s?80\.000/) || ['—'])[0]} · costo/kg ${(t.match(/\$\s?1\.852/) || ['—'])[0]}`]; });

// ---------------- Análisis y entrega ----------------
await prueba('Informe del proyecto a PDF', async () => { await go(`#/p/${pid}/reporte`, 2500); await page.click('[data-print]'); await page.waitForTimeout(1500); const p = await page.evaluate(() => (window.__printed || 0) + (window.__nat || []).filter((m) => /print/.test(JSON.stringify(m))).length); const t = await txt(); return [p > 0 && /Lote prueba/.test(t) && /4,0\d? ha|3,9\d ha/.test(t), `impresión ${p} · ${(t.match(/[\d,]+ ha/) || [''])[0]}`]; });
await prueba('Excel del proyecto', async () => { await go(`#/p/${pid}/excel`); await page.click('[data-all]').catch(() => {}); const d = await download(() => page.click('[data-go]')); const b = fs.readFileSync(d.fp); return [b.subarray(0, 2).toString() === 'PK' && d.bytes > 3000, `${d.nombre} ${d.bytes} B`]; });
await prueba('Informe semanal', async () => { await go(`#/p/${pid}/informe`); const t = await txt(); return [/Lote prueba/.test(t) && /Sugerencia|Crítico/.test(t), t.split('\n').filter((l) => /Lote prueba/.test(l)).slice(0, 1).join('')]; });

if (errs.length) reg('Errores de JavaScript', false, [...new Set(errs)].slice(0, 5).join(' | '));
fs.writeFileSync(path.join(OUT, 'herramientas.json'), JSON.stringify(res, null, 1));
const malos = res.filter((r) => !r.ok);
console.log(`\nHerramientas (${MODE}): ${res.length - malos.length}/${res.length} OK`);
await browser.close();
process.exit(malos.length ? 1 : 0);
