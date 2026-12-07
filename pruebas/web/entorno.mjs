// Sol, sombras, viento y entorno del lote (reel «deja de usar solo Google Maps para analizar tu terreno»), de punta a
// punta. Sin red: relieve sintético con una cuchilla de 400 m al oriente (verdad calculada aparte), viento y
// OpenStreetMap con respuestas fijas. Con RED=1 (GitHub Actions): relieve Copernicus, viento ERA5 de Open-Meteo y
// OpenStreetMap reales para un lote en Neiva.
// Uso: node pruebas/web/entorno.mjs <url-base> <salida> [web|app]
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const { chromium, webkit, devices } = createRequire(import.meta.url)('playwright');
const MOTOR = process.env.MOTOR === 'webkit' ? webkit : chromium;
const RED = process.env.RED === '1';
const BASE = process.argv[2] || 'http://127.0.0.1:8080/';
const OUT = process.argv[3] || 'resultados-entorno';
const MODE = process.argv[4] || 'web';
fs.mkdirSync(path.join(OUT, 'capturas'), { recursive: true });
const C = { lat: 2.93, lon: -75.28 };
const mla = (m) => m / 110574, mlo = (m) => m / (111320 * Math.cos(C.lat * Math.PI / 180));

const browser = await MOTOR.launch();
const ctx = await browser.newContext({ ...devices['iPhone 15 Pro'], locale: 'es-CO', timezoneId: 'America/Bogota', geolocation: { latitude: C.lat, longitude: C.lon, accuracy: 3 }, permissions: ['geolocation'], serviceWorkers: 'block', acceptDownloads: true });
if (MODE === 'app') await ctx.addInitScript(() => { window.webkit = { messageHandlers: { lumetra: { postMessage: (m) => { (window.__nat ||= []).push(m); } } } }; });
if (!RED) {
  // viento: 8760 h, 70 % del E (3–6 m/s), 20 % del O (1,5 m/s), 10 % calma
  const time = [], v = [], d = [], g = [];
  for (let k = 0; k < 8760; k++) { const t = new Date(Date.UTC(2025, 11, 1) + k * 36e5); time.push(t.toISOString().slice(0, 13) + ':00'); const r = k % 10; if (r < 7) { d.push(88 + (k % 5)); v.push(3 + (k % 4)); } else if (r < 9) { d.push(270); v.push(1.5); } else { d.push(0); v.push(0.2); } g.push(v.at(-1) * 1.6); }
  await ctx.route(/archive-api\.open-meteo\.com/, (r) => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ hourly: { time, wind_speed_10m: v, wind_direction_10m: d, wind_gusts_10m: g } }) }));
  const els = [
    { type: 'way', id: 1, tags: { highway: 'track' }, geometry: [{ lat: C.lat + mla(200), lon: C.lon - 0.01 }, { lat: C.lat + mla(200), lon: C.lon + 0.01 }] },
    { type: 'way', id: 2, tags: { highway: 'primary', name: 'Vía Neiva' }, geometry: [{ lat: C.lat - mla(1500), lon: C.lon - 0.01 }, { lat: C.lat - mla(1500), lon: C.lon + 0.01 }] },
    { type: 'way', id: 3, tags: { waterway: 'stream', name: 'Qda. La Toma' }, geometry: [{ lat: C.lat - 0.01, lon: C.lon + mlo(350) }, { lat: C.lat + 0.01, lon: C.lon + mlo(350) }] },
    { type: 'node', id: 4, lat: C.lat, lon: C.lon - mlo(1800), tags: { place: 'village', name: 'Fortalecillas' } },
    { type: 'way', id: 5, tags: { building: 'yes' }, geometry: [{ lat: C.lat + mla(60), lon: C.lon }, { lat: C.lat + mla(70), lon: C.lon }, { lat: C.lat + mla(70), lon: C.lon + mlo(10) }, { lat: C.lat + mla(60), lon: C.lon }] },
    { type: 'way', id: 6, tags: { power: 'line' }, geometry: [{ lat: C.lat - 0.01, lon: C.lon - mlo(600) }, { lat: C.lat + 0.01, lon: C.lon - mlo(600) }] },
  ];
  await ctx.route(/overpass/, (r) => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ elements: els }) }));
}
const page = await ctx.newPage();
const errs = []; page.on('pageerror', (e) => errs.push(e.message));
const res = []; let n = 0;
const shot = async (name) => { await page.screenshot({ path: path.join(OUT, 'capturas', `${String(++n).padStart(2, '0')}-${name.replace(/[^\w-]+/g, '_')}.png`) }).catch(() => {}); };
const reg = (nombre, ok, detalle) => { res.push({ nombre, ok, detalle }); console.log(`${ok ? 'OK   ' : 'FALLA'} ${nombre}: ${detalle}`); };
async function prueba(nombre, fn) { try { const [ok, det] = await fn(); reg(nombre, ok, det); } catch (e) { reg(nombre, false, e.message.split('\n')[0]); } await shot(nombre); }
const go = async (h, t = 1500) => { await page.evaluate(() => { location.hash = '#/acerca'; }); await page.waitForTimeout(200); await page.evaluate((x) => { location.hash = x; }, h); await page.waitForTimeout(t); };
const num = (s) => parseFloat(String(s).replace(/\./g, '').replace(',', '.'));
const kpiVal = (label) => page.evaluate((l) => { const k = [...document.querySelectorAll('#main .kpi')].find((x) => x.querySelector('span')?.textContent.trim() === l && x.offsetParent); return k ? { v: k.querySelector('b')?.textContent, s: k.querySelector('small')?.textContent || '' } : null; }, label);
const outTxt = (k) => page.evaluate((k) => document.querySelector(`[data-out="${k}"]`)?.innerText || '', k);
const waitOut = async (k, re, s = 150) => { for (let i = 0; i < s * 2; i++) { const t = await outTxt(k); if (re.test(t) || /Error:/.test(t)) return t; await page.waitForTimeout(500); } return outTxt(k); };
const download = async (accion) => { let f; try { [f] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), accion()]); } catch { [f] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), accion()]); } const fp = path.join(OUT, f.suggestedFilename()); await f.saveAs(fp); return fp; };
const anchos = [];
const ancho = () => page.evaluate(() => {
  if (document.documentElement.scrollWidth <= innerWidth + 2) return '';
  const w = [...document.querySelectorAll('#main *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 2).map((e) => `${e.tagName.toLowerCase()}${e.className && typeof e.className === 'string' ? '.' + e.className.split(' ')[0] : ''}(${Math.round(e.getBoundingClientRect().right)})`);
  return `ancho ${document.documentElement.scrollWidth}>${innerWidth}: ${w.slice(-4).join(' ')}`;
}).then((m) => { if (m) { anchos.push(m); console.log('ANCHO ' + m); } return !m; });
const tab = async (t) => { await page.click(`[data-tab="${t}"]`); await page.waitForTimeout(300); };
const setHour = (h) => page.evaluate((h) => { const r = document.querySelector('[data-hour]'); r.value = h; r.dispatchEvent(new Event('input', { bubbles: true })); }, h);

await page.goto(BASE + (MODE === 'app' ? 'index.html?app=1' : ''), { waitUntil: 'load' });
await page.waitForTimeout(2600);
await page.click('[data-local]'); await page.waitForTimeout(600);
await page.click('[data-new]'); await page.fill('.modal input[name="name"]', 'Finca entorno'); await page.click('.modal [data-ok]'); await page.waitForTimeout(1000);
const pid = (await page.evaluate(() => location.hash)).split('/')[2];
const core = (fn, arg) => page.evaluate(async ([src, a]) => { const c = await import('./js/core.js'); return new Function('c', 'a', `return (async () => { ${src} })()`)(c, a); }, [fn, arg]);
// lote de 300 × 300 m centrado en C
const ring = [[C.lat - mla(150), C.lon - mlo(150)], [C.lat - mla(150), C.lon + mlo(150)], [C.lat + mla(150), C.lon + mlo(150)], [C.lat + mla(150), C.lon - mlo(150)]];
const lid = await core(`const l = c.defaults('lot', a.pid); Object.assign(l, { name: 'Lote entorno', crop: 'Cacao', areaHa: 9, boundaryJSON: JSON.stringify(a.ring) }); await c.save(l); return l.id;`, { pid, ring });
if (!RED) {
  // relieve sintético en la caché del gemelo: celdas de 30 m, 61 × 61; cuchilla N–S de 400 m a 450 m al oriente del centro
  await core(`const w = 61, h = 61, cm = 30, la = cm / 110574, lo = cm / (111320 * Math.cos(a.lat * Math.PI / 180));
    const G = { w, h, ox: a.lon - 30.5 * lo, oy: a.lat + 30.5 * la, px: lo, py: la }; G.bbox = [G.ox, G.oy - h * la, G.ox + w * lo, G.oy]; G.fuente = 'sintético'; G.at = new Date().toISOString();
    const Z = new Float32Array(w * h); for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) Z[i * w + j] = 500 + (j >= 45 && j <= 47 ? 400 : 0);
    c.kv.set('gemelo_' + a.lid + '_1_glo30', G); await c.putFile('gemelo_' + a.lid + '_1_glo30.z', new Blob([Z.buffer]));`, { lid, lat: C.lat, lon: C.lon });
}

await prueba('Recorrido del sol (7 dic 2026, Neiva)', async () => {
  await go(`#/p/${pid}/entorno/${lid}`, 2000);
  await page.fill('[data-date]', '2026-12-07'); await page.dispatchEvent('[data-date]', 'change'); await setHour(9); await page.waitForTimeout(400);
  const am = await kpiVal('Amanecer'), at = await kpiVal('Atardecer'), hl = await kpiVal('Horas de luz'), md = await kpiVal('Sol al mediodía'), s9 = await kpiVal('Sol a las 09:00');
  const layers = await page.evaluate(() => document.querySelectorAll('[data-map] path.leaflet-interactive').length);
  // verdad aparte: mediodía solar 11:52 (EoT +8,7 min); cos H = (sin −0,833° − sin φ sin δ)/(cos φ cos δ) con φ 2,93°, δ −22,6° → H 89,68° → día 11,96 h; a las 9:00 (hora solar 9:08, ángulo horario −43°) altura 40,9° y azimut 123,6°; sol al mediodía 90 − 2,93 − 22,6 = 64,5° por el sur
  const ok = /^05:5\d$/.test(am?.v) && /^17:[45]\d$/.test(at?.v) && Math.abs(num(hl?.v) - 11.96) < 0.04 && Math.abs(num(md?.v) - 64.5) < 0.6 && /sur/.test(md?.s) && /11:5[1-3]/.test(hl?.s) && /azimut 12[2-5]°/.test(s9?.s) && Math.abs(num(s9?.v) - 40.9) < 0.5 && layers >= 4;
  return [ok && await ancho(), `amanecer ${am?.v} · atardecer ${at?.v} · ${hl?.v} (${hl?.s}) · mediodía ${md?.v} ${md?.s} · 9:00 ${s9?.v} ${s9?.s} · ${layers} trazos en el mapa`];
});
await prueba('Sombras del relieve a una hora', async () => {
  await tab('sombra'); await setHour(6.5); await page.click('[data-sh]');
  const t1 = await waitOut('sombra', /Lote en sombra/), a = await kpiVal('Lote en sombra a las 06:30');
  await setHour(12); await page.click('[data-sh]'); await page.waitForTimeout(800); await waitOut('sombra', /a las 12:00/); const b = await kpiVal('Lote en sombra a las 12:00');
  const img = await page.evaluate(() => document.querySelectorAll('[data-map] img.leaflet-image-layer').length);
  if (RED) return [!/Error/.test(t1) && Number.isFinite(num(a?.v)) && Number.isFinite(num(b?.v)) && img >= 1, `6:30 ${a?.v} (${a?.s}) · 12:00 ${b?.v} · capa ${img}`];
  return [num(a?.v) >= 95 && num(b?.v) <= 1 && img === 1, `6:30 → ${a?.v} en sombra (esperado 100 %: la cuchilla tapa el sol a 8°) · 12:00 → ${b?.v} (esperado 0 %) · capa ${img}`];
});
await prueba('Horas de sol del día en el lote', async () => {
  await page.click('[data-shd]'); const t = await waitOut('sombra', /Sol directo/, 200); const k = await kpiVal('Sol directo en el lote');
  const h = num(k?.v), pos = num((k?.s || '').match(/de ([\d,]+) h/)?.[1]);
  // sin red: la cuchilla (400 m a ~490 m por el rayo del ESE) tapa el sol hasta que sube a atan(400/490) ≈ 39°, ~8:40 → ≈ 9 h de sol
  if (RED) return [!/Error/.test(t) && h > 0 && h <= pos + 0.01 && pos > 11 && pos < 12.5, `${k?.v} ${k?.s}`];
  return [h > 8.2 && h < 9.8 && pos > 11.5 && pos < 12, `${k?.v} ${k?.s} (esperado ≈ 9 h de ~11,7)`];
});
await prueba('Rosa de vientos de 12 meses', async () => {
  await tab('viento'); await page.click('[data-wind]'); const t = await waitOut('viento', /Viento dominante/, 120);
  const dom = await kpiVal('Viento dominante'), cal = await kpiVal('Calmas'), rose = await page.evaluate(() => document.querySelectorAll('[data-out="viento"] svg.rose path').length), best = (t.match(/Mejores horas: ([^\n.]+)/) || [])[1] || '';
  const W = await page.evaluate(() => window.__entorno?.wind);
  if (RED) return [W && W.n > 8000 && /^del /.test(dom?.v) && rose >= 3 && best.length > 0, `${dom?.v} ${dom?.s} · calmas ${cal?.v} · ${W?.n} h · ${rose} pétalos · fumigar ${best}`];
  return [dom?.v === 'del E' && Math.abs(num(dom?.s) - 70) < 0.5 && Math.abs(num(cal?.v) - 10) < 0.5 && W.barrier === 0 && rose >= 4 && /barrera rompevientos/i.test(t), `${dom?.v} ${dom?.s} (esperado E 70 %) · calmas ${cal?.v} (10 %) · barrera ${W?.barrier}° · ${rose} pétalos · fumigar ${best}`];
});
await prueba('Entorno con OpenStreetMap (vías, agua, poblados) → SIG y GeoJSON', async () => {
  await tab('entorno'); await page.selectOption('[data-rad]', RED ? '5' : '2'); await page.click('[data-osm]'); const t = await waitOut('entorno', /Vía más cercana/, 160);
  const via = await kpiVal('Vía más cercana'), agua = await kpiVal('Agua más cercana'), pob = await kpiVal('Poblado'), O = await page.evaluate(() => window.__entorno?.osm);
  await page.click('[data-osmsig]'); await page.waitForTimeout(1500);
  const gis = await core(`return c.list('gislayer', a).filter((l) => /Entorno OSM/.test(l.name)).map((l) => ({ n: l.count, st: l.style?.mode }));`, pid);
  const gj = JSON.parse(fs.readFileSync(await download(() => page.click('[data-osmgj]')), 'utf8'));
  if (RED) return [O && O.n > 20 && O.via && O.via.d < 1500 && O.poblado && gis[0]?.n > 10 && gj.features.length >= gis[0].n, `${O?.n} elementos · vía ${via?.v} ${via?.s} · agua ${agua?.v} ${agua?.s} · poblado ${pob?.v} ${pob?.s} · ${O?.nConstr} construcciones · SIG ${gis[0]?.n} · GeoJSON ${gj.features.length}`];
  const ok = Math.abs(O.via.d - 200) < 3 && Math.abs(O.viaPav.d - 1500) < 5 && Math.abs(O.agua.d - 350) < 3 && O.agua.label === 'Quebrada' && Math.abs(O.poblado.d - 1800) < 10 && Math.abs(O.energia.d - 600) < 5 && O.nConstr === 1 && gis[0]?.n === 6 && gis[0]?.st === 'cat' && gj.features.length === 6;
  return [ok && await ancho(), `vía ${via?.v} (${via?.s}) · pavimentada ${fmtM(O?.viaPav?.d)} · agua ${agua?.v} (${agua?.s}) · poblado ${pob?.v} · energía ${fmtM(O?.energia?.d)} · SIG ${gis[0]?.n} elementos (${gis[0]?.st}) · GeoJSON ${gj.features.length}`];
});
function fmtM(d) { return d == null ? '—' : Math.round(d) + ' m'; }
await prueba('Análisis del sitio: junta todo, guarda y descarga', async () => {
  await tab('informe'); await page.click('[data-inf]'); const t = await waitOut('informe', /Recomendaciones/, 200);
  await page.click('[data-infsave]'); await page.waitForTimeout(800);
  const rec = await core(`const r = c.list('entorno', a)[0]; return r && { s: r.summary, d: JSON.parse(r.datosJSON || '{}') };`, pid);
  const txt = fs.readFileSync(await download(() => page.click('[data-inftxt]')), 'utf8');
  const ok = /Viento: dominante del/.test(t) && /Sombras del relieve/.test(t) && /Entorno \(OpenStreetMap/.test(t) && /Fumiga preferiblemente/.test(t) && !/Sin calcular/.test(t) && rec?.d?.viento && rec?.d?.sombras && rec?.d?.entorno && /ANÁLISIS DEL SITIO/.test(txt) && (RED || /ronda hídrica|concesión de aguas/.test(t));
  return [ok && await ancho(), `guardado «${rec?.s}» · texto ${txt.split('\n').length} líneas · ${(t.match(/\n/g) || []).length} líneas en pantalla`];
});
await prueba('Desde el lote y el bloque Lotes', async () => {
  await go(`#/p/${pid}/lote/${lid}`, 1500); const a = await page.evaluate((l) => !!document.querySelector(`a[href$="/entorno/${l}"]`), lid);
  await go(`#/p/${pid}`, 1500); const b = await page.evaluate(() => !!document.querySelector('a[href$="/entorno"]'));
  await go(`#/p/${pid}/entorno`, 1200); const c = await page.evaluate((l) => !!document.querySelector(`a[href$="/entorno/${l}"]`), lid);
  return [a && b && c, `herramienta en el lote ${a} · en el tablero ${b} · selector de lote ${c}`];
});
reg('Sin errores de JavaScript', errs.length === 0, errs.slice(0, 3).join(' | ') || 'ninguno');
const okN = res.filter((r) => r.ok).length;
fs.writeFileSync(path.join(OUT, 'entorno.json'), JSON.stringify({ motor: MOTOR.name(), modo: MODE, red: RED, res, anchos }, null, 1));
console.log(`ENTORNO ${MODE}/${MOTOR.name()}${RED ? ' red' : ''}: ${okN}/${res.length} OK`);
await browser.close();
process.exit(okN === res.length ? 0 : 1);
