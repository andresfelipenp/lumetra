// Graba el video tutorial de Lumetra: escenas de la app real (iPhone emulado y PC), con datos de ejemplo y red real
// (mapas Esri, Sentinel-2, DEM Copernicus, Open-Meteo, SoilGrids, OpenStreetMap). La voz se genera frase por frase
// con edge-tts ANTES de mostrar cada paso (la grabación se pausa mientras tanto), así cada paso dura lo que dura su
// frase. Las esperas de red también se pausan: el video salta directo al resultado.
// Uso: node pruebas/video/grabar.mjs <url-base> <salida> <parte|todas>
//   TTS=0 → sin voz (duración estimada, para probar sin red).
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ESCENAS } from './escenas.mjs';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const DIR = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.argv[2] || 'http://127.0.0.1:8080/';
const OUT = path.resolve(process.argv[3] || 'video-out');
const PARTE = process.argv[4] || 'todas';
const SOLO = process.env.SOLO ? process.env.SOLO.split(',') : null;
const TTS = process.env.TTS !== '0';
const VOZ = process.env.VOZ || 'es-CO-SalomeNeural';
fs.mkdirSync(path.join(OUT, 'cap'), { recursive: true }); fs.mkdirSync(path.join(OUT, 'voz'), { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LOG = []; const log = (s) => { console.log(s); LOG.push(s); };

// ---------- voz ----------
// Lo que se escribe en pantalla se queda igual; para la voz, los símbolos se dicen en palabras.
const DICHO = [[/CO₂e?/g, 'CO dos'], [/m³\/s/g, 'metros cúbicos por segundo'], [/m³/g, 'metros cúbicos'], [/m²/g, 'metros cuadrados'], [/t\/ha/g, 'toneladas por hectárea'], [/kg\/ha/g, 'kilos por hectárea'],
  [/L\/ha/g, 'litros por hectárea'], [/ha\/h/g, 'hectáreas por hora'], [/mm\/día/g, 'milímetros por día'], [/L\/s/g, 'litros por segundo'], [/km²/g, 'kilómetros cuadrados'], [/ET₀/g, 'E T cero'], [/ETc/g, 'E T c'],
  [/(\d) ?°C/g, '$1 grados'], [/(\d)°/g, '$1 grados'], [/±/g, 'más o menos '], [/≈/g, 'cerca de '], [/→/g, ', '], [/·/g, ', '], [/«|»/g, ''], [/\bvs\.?\b/g, 'contra'], [/\bDAP\b/g, 'DAP'], [/\bSIG\b/g, 'SIG'],
  [/\bGPS\b/g, 'G P S'], [/\bIA\b/g, 'I A'], [/\bPDF\b/g, 'P D F'], [/\bKML\b/g, 'K M L'], [/\bSHP\b/g, 'S H P'], [/\bCSV\b/g, 'C S V'], [/\bRTK\b/g, 'R T K'], [/\bDEM\b/g, 'modelo de elevación'], [/\bUSLE\b/g, 'U S L E'],
  [/\bIDW\b/g, 'I D W'], [/\bTIN\b/g, 'TIN'], [/\bLiDAR\b/g, 'láidar'], [/\bApp\b/g, 'app'], [/\bOSM\b/g, 'OpenStreetMap'], [/\bMRV\b/g, 'M R V'], [/\bUSCS\b/g, 'U S C S'], [/\bINVÍAS\b/g, 'Invías'], [/%/g, ' por ciento']];
const hablar = (t) => DICHO.reduce((s, [a, b]) => s.replace(a, b), t);
function durMedia(f) { return parseFloat(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString()); }
async function voz(text) {
  const h = crypto.createHash('sha1').update(VOZ + '|' + text).digest('hex').slice(0, 16), f = path.join(OUT, 'voz', h + '.mp3');
  if (!TTS) return { file: null, dur: 1.2 + text.length * 0.062 };
  if (!fs.existsSync(f)) {
    for (let i = 0; i < 4; i++) {
      try { execFileSync('edge-tts', ['--voice', VOZ, '--rate=+4%', '--text', hablar(text), '--write-media', f], { stdio: 'pipe', timeout: 60000 }); if (fs.statSync(f).size > 1000) break; } catch (e) { log(`  voz: reintento ${i + 1} (${String(e.message).slice(0, 80)})`); await sleep(2000 * (i + 1)); }
    }
  }
  if (!fs.existsSync(f)) { log('  VOZ FALLÓ: ' + text.slice(0, 60)); return { file: null, dur: 1.2 + text.length * 0.062 }; }
  return { file: path.relative(OUT, f), dur: durMedia(f) };
}

// ---------- grabación (screencast CDP) con pausas ----------
let pg, ctx, cdp, browser, rec = null;
const ahora = () => (Date.now() - rec.t0 - rec.pausa) / 1000;
async function empezar(id, meta) {
  const dir = path.join(OUT, 'cap', id); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  rec = { id, dir, frames: [], cues: [], t0: Date.now(), pausa: 0, on: true, p0: 0, errores: [], meta };
  cdp.removeAllListeners('Page.screencastFrame');
  cdp.on('Page.screencastFrame', (f) => {
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
    if (!rec || !rec.on) { if (rec) rec.ultimo = f.data; return; }
    const file = path.join(dir, `f${String(rec.frames.length).padStart(5, '0')}.jpg`);
    fs.writeFileSync(file, Buffer.from(f.data, 'base64')); rec.frames.push({ t: ahora(), file: path.relative(OUT, file) });
  });
  const vp = pg.viewportSize();
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 86, maxWidth: Math.round(vp.width * 2), maxHeight: Math.round(vp.height * 2), everyNthFrame: 1 });
  await sleep(300);
  // asegurar un primer cuadro aunque la pantalla esté quieta
  await pg.evaluate(() => { const d = document.createElement('i'); d.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:.01'; document.body.appendChild(d); setTimeout(() => d.remove(), 120); }).catch(() => {});
  await sleep(250);
}
function pausar() { if (rec && rec.on) { rec.on = false; rec.p0 = Date.now(); } }
function seguir() {
  if (rec && !rec.on) {
    rec.pausa += Date.now() - rec.p0; rec.on = true;
    // el cuadro más reciente recibido durante la pausa abre el tramo nuevo (si la pantalla cambió)
    if (rec.ultimo) { const file = path.join(rec.dir, `f${String(rec.frames.length).padStart(5, '0')}.jpg`); fs.writeFileSync(file, Buffer.from(rec.ultimo, 'base64')); rec.frames.push({ t: ahora(), file: path.relative(OUT, file) }); rec.ultimo = null; }
  }
}
async function terminar(extra = 700) {
  await sleep(extra);
  const fin = ahora(); rec.on = false;
  await cdp.send('Page.stopScreencast').catch(() => {});
  const vp = pg.viewportSize();
  fs.writeFileSync(path.join(rec.dir, 'meta.json'), JSON.stringify({ ...rec.meta, frames: rec.frames, cues: rec.cues, fin, vp, errores: rec.errores }));
  log(`${rec.id}: ${rec.frames.length} cuadros, ${fin.toFixed(1)} s, ${rec.cues.length} frases${rec.errores.length ? ', ERRORES: ' + rec.errores.join(' | ') : ''}`);
  rec = null;
}

// ---------- ayudas para las escenas ----------
const H = {
  sleep, log,
  get pg() { return pg; }, get ctx() { return ctx; },
  async paso(fn) { try { await fn(); } catch (e) { const m = String(e.message).split('\n')[0].slice(0, 160); if (rec) rec.errores.push(m); log('   × ' + m); } },
  async say(text, fn) {
    pausar(); const v = await voz(text); seguir();
    const tc = ahora(); rec.cues.push({ t: tc, text, voz: v.file, dur: v.dur });
    if (fn) await H.paso(fn);
    const falta = v.dur + 0.55 - (ahora() - tc); if (falta > 0) await sleep(falta * 1000);
  },
  // espera un resultado de red sin grabar el tiempo muerto
  async espera(cond, ms = 120000, arg) {
    if (process.env.ESPERA_MAX) ms = Math.min(ms, +process.env.ESPERA_MAX);
    pausar(); const t = Date.now(); let ok = false;
    while (Date.now() - t < ms) { ok = await pg.evaluate(cond, arg).catch(() => false); if (ok) break; await sleep(1000); }
    await sleep(900); seguir(); if (!ok && rec) { rec.errores.push('espera sin resultado: ' + String(cond).slice(0, 90)); log('   × espera sin resultado: ' + String(cond).slice(0, 90)); }
    return ok;
  },
  txt: (sel = '#main') => pg.evaluate((s) => document.querySelector(s)?.innerText || '', sel),
  async go(h, t = 1300) { await pg.evaluate((x) => { document.querySelectorAll('.modal').forEach((m) => m.remove()); if (location.hash === x) location.hash = '#/acerca'; }, h); await sleep(80); await pg.evaluate((x) => { location.hash = x; window.scrollTo(0, 0); }, h); await sleep(t); },
  async ver(sel, block = 'center') { await pg.locator(sel).first().evaluate((e, b) => e.scrollIntoView({ behavior: 'smooth', block: b }), block); await sleep(700); },
  async tap(sel, after = 700) { const l = typeof sel === 'string' ? pg.locator(sel).first() : sel; await l.evaluate((e) => e.scrollIntoView({ behavior: 'smooth', block: 'center' })); await sleep(450); await l.click({ timeout: 6000 }); await sleep(after); },
  async texto(sel, v) { const l = pg.locator(sel).first(); await l.evaluate((e) => e.scrollIntoView({ behavior: 'smooth', block: 'center' })); await sleep(350); await l.click(); await l.fill(''); await l.pressSequentially(String(v), { delay: 45 }); await sleep(250); },
  // pone un valor sin teclear (campos secundarios): data-k o name
  async poner(o, raiz = '#main') {
    for (const [k, v] of Object.entries(o)) await pg.evaluate(([k, v, r]) => {
      const el = document.querySelector(`${r} [data-k="${k}"], ${r} [name="${k}"]`); if (!el) throw new Error('sin campo ' + k);
      if (el.type === 'checkbox') el.checked = !!v; else el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
    }, [k, String(v), raiz]);
    await sleep(300);
  },
  async elegir(sel, v) { const l = pg.locator(sel).first(); await l.evaluate((e) => e.scrollIntoView({ behavior: 'smooth', block: 'center' })); await sleep(350); await l.selectOption(v); await sleep(500); },
  async bajar(px, pasos = 14) { for (let i = 0; i < pasos; i++) { await pg.evaluate((d) => window.scrollBy(0, d), px / pasos); await sleep(40); } await sleep(350); },
  async hash() { return pg.evaluate(() => location.hash); },
  async arriba() { await pg.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' })); await sleep(500); },
  async archivo(sel, files) { const fc = pg.waitForEvent('filechooser', { timeout: 10000 }); await H.tap(sel, 200); await (await fc).setFiles(files); await sleep(800); },
  async tocarMapa(sel, pts, pausa = 650) { const m = pg.locator(sel).first(); const b = await m.boundingBox(); for (const [fx, fy] of pts) { await m.click({ position: { x: b.width * fx, y: b.height * fy } }); await sleep(pausa); } },
  core: (src, arg) => pg.evaluate(async ([s, a]) => { const c = await import('./js/core.js'); return new Function('c', 'a', `return (async () => { ${s} })()`)(c, a); }, [src, arg]),
  emit: (lat, lon, speed = 0, ts) => pg.evaluate(([a, b, s, t]) => window.__emit(a, b, s, t), [lat, lon, speed, ts]),
  asset: (f) => path.join(DIR, 'assets', f),
  dato: (f) => path.resolve(process.env.RAIZ || path.join(DIR, '..', '..'), f),
  fotos: process.env.FOTOS || path.join(OUT, 'fotos'),
  ID: {},
};

// ---------- navegador ----------
async function abrir(pc) {
  if (ctx) await ctx.close().catch(() => {});
  const base = pc ? { viewport: { width: 1280, height: 760 }, deviceScaleFactor: 1.5 } : { ...devices['iPhone 15 Pro'], deviceScaleFactor: 2 };
  ctx = await browser.newContext({ ...base, locale: 'es-CO', timezoneId: 'America/Bogota', serviceWorkers: 'block', acceptDownloads: true, permissions: ['geolocation'], geolocation: { latitude: 2.9895, longitude: -75.303, accuracy: 4 } });
  await ctx.route(/dataspace\.copernicus\.eu|supabase\.co/, (r) => r.abort());
  if (process.env.SIN_RED === '1') await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
  await ctx.addInitScript(() => {
    // el logo de entrada solo en la primera carga de la pestaña: tras un location.reload() no se repite en el video
    try { if (sessionStorage.getItem('vt_visto')) document.addEventListener('DOMContentLoaded', () => { const st = document.createElement('style'); st.textContent = '#splash{display:none!important}'; document.head.appendChild(st); }); else sessionStorage.setItem('vt_visto', '1'); } catch {}
    // GPS controlado por el guion (lecturas con hora propia para el tractor)
    const cbs = new Map(); let n = 0; window.__pos = { lat: 2.9895, lon: -75.303, acc: 3.5, speed: 0 };
    const mk = (p, ts) => ({ coords: { latitude: p.lat, longitude: p.lon, accuracy: p.acc, speed: p.speed, altitude: 452, heading: null, altitudeAccuracy: 6 }, timestamp: ts || Date.now() });
    const geo = { getCurrentPosition: (ok) => setTimeout(() => ok(mk(window.__pos)), 250), watchPosition: (ok) => { cbs.set(++n, ok); const id = n; const tick = () => { if (!cbs.has(id)) return; if (!window.__manual) ok(mk({ ...window.__pos, lat: window.__pos.lat + (Math.random() - 0.5) * 1.2e-5, lon: window.__pos.lon + (Math.random() - 0.5) * 1.2e-5 })); setTimeout(tick, 1000); }; setTimeout(tick, 200); return id; }, clearWatch: (id) => cbs.delete(id) };
    Object.defineProperty(navigator, 'geolocation', { get: () => geo });
    window.__emit = (lat, lon, speed, ts) => { window.__manual = true; window.__pos = { lat, lon, acc: 2.5, speed }; cbs.forEach((f) => f(mk(window.__pos, ts))); };
    if (window.DeviceOrientationEvent) window.DeviceOrientationEvent.requestPermission = async () => 'granted';
    navigator.vibrate = () => true; window.print = () => { window.__printed = (window.__printed || 0) + 1; };
    // marca visual de cada toque
    addEventListener('pointerdown', (e) => { const d = document.createElement('div'); d.style.cssText = `position:fixed;left:${e.clientX - 22}px;top:${e.clientY - 22}px;width:44px;height:44px;border-radius:50%;background:rgba(255,255,255,.35);border:2px solid rgba(48,209,88,.95);z-index:2147483647;pointer-events:none;transition:all .5s ease-out`; document.documentElement.appendChild(d); requestAnimationFrame(() => { d.style.transform = 'scale(1.6)'; d.style.opacity = '0'; }); setTimeout(() => d.remove(), 650); }, true);
  });
  pg = await ctx.newPage(); pg.setDefaultTimeout(9000);
  pg.on('pageerror', (e) => log('   página: ' + e.message.slice(0, 160)));
  pg.on('dialog', (d) => d.accept('Lote nuevo'));
  cdp = await ctx.newCDPSession(pg);
}

// datos de ejemplo: Finca La Esperanza (Neiva, Huila)
async function sembrar() {
  await pg.goto(BASE, { waitUntil: 'load' }); await sleep(2800);
  await pg.click('[data-local]'); await sleep(700);
  await pg.click('[data-new]'); await pg.fill('.modal input[name="name"]', 'Finca La Esperanza'); await pg.click('.modal [data-ok]'); await sleep(1100);
  const pid = (await pg.evaluate(() => location.hash)).split('/')[2];
  H.ID = await H.core(fs.readFileSync(path.join(DIR, 'semilla.js'), 'utf8'), { pid });
  H.ID.pid = pid;
  await pg.evaluate(() => { location.hash = '#/'; }); await sleep(900);
}

browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const lista = ESCENAS.filter((e) => (PARTE === 'todas' || String(e.parte) === PARTE) && (!SOLO || SOLO.includes(e.id)));
let modo = null;
for (const e of lista) {
  const pc = !!e.pc;
  if (modo !== pc || e.limpio) { await abrir(pc); if (!e.limpio) await sembrar(); else { await pg.goto(BASE, { waitUntil: 'commit' }); } modo = e.limpio ? null : pc; }
  log(`== ${e.id} · ${e.titulo}`);
  try {
    if (e.antes) await H.paso(() => e.antes(H));
    await empezar(e.id, { id: e.id, parte: e.parte, bloque: e.bloque, titulo: e.titulo, pc });
    await e.fn(H);
    await terminar();
  } catch (err) { log(`FALLO ${e.id}: ${err.message.split('\n')[0]}`); if (rec) await terminar(200); }
}
fs.writeFileSync(path.join(OUT, `log-${PARTE}.txt`), LOG.join('\n'));
for (const n of new Set(ESCENAS.map((e) => e.parte))) if (PARTE === 'todas' || String(n) === PARTE) fs.writeFileSync(path.join(OUT, `orden-${n}.json`), JSON.stringify(ESCENAS.filter((e) => e.parte === n).map((e) => ({ id: e.id, titulo: e.titulo }))));
await browser.close();
