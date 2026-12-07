// Abre la app servida localmente (origen distinto a las APIs, como en Pages) y pide NDVI real de un lote de Neiva.
import { chromium } from 'playwright';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const raiz = path.resolve('../../web');
const tipos = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webmanifest': 'application/json' };
const srv = http.createServer((q, r) => { const f = path.join(raiz, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html')); fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); r.end(); } else { r.writeHead(200, { 'Content-Type': tipos[path.extname(f)] || 'application/octet-stream' }); r.end(d); } }); }).listen(8812);
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 390, height: 844 } });
const net = []; p.on('response', (r) => { const u = r.url(); if (!u.includes('localhost')) net.push(`${r.status()} ${u.slice(0, 160)}`); });
p.on('console', (m) => console.log('[consola]', m.text().slice(0, 300)));
await p.goto('http://localhost:8812/index.html'); await p.waitForTimeout(3000);
const res = await p.evaluate(async () => {
  const C = await import('./js/cloud.js');
  const pts = [{ lat: 2.9885, lon: -75.304 }, { lat: 2.9885, lon: -75.302 }, { lat: 2.9905, lon: -75.302 }, { lat: 2.9905, lon: -75.304 }];
  const out = { fuente: C.satSourceName() };
  const t0 = performance.now();
  try { const s = await C.satSeries(pts, 'NDVI', 120); out.serie = s.map((x) => `${x.date.slice(0, 10)} ${x.mean.toFixed(3)} ${x.validPct.toFixed(0)}%`); } catch (e) { out.errSerie = e.message; }
  out.tSerie = Math.round(performance.now() - t0);
  try {
    const s = (await C.satSeries(pts, 'NDVI', 120)).filter((x) => x.validPct >= 60).at(-1);
    const d = s.date.slice(0, 10); const g = await C.satData(pts, { index: 'NDVI', from: d + 'T00:00:00Z', to: d + 'T23:59:59Z' });
    const v = [...g.vals].filter(Number.isFinite); out.mapa = { fecha: d, w: g.w, h: g.h, pixeles: v.length, media: v.reduce((a, b) => a + b, 0) / v.length, min: Math.min(...v), max: Math.max(...v) };
    for (const k of ['NDRE', 'NDMI', 'EVI']) { try { const gi = await C.satData(pts, { index: k, from: d + 'T00:00:00Z', to: d + 'T23:59:59Z' }); const vi = [...gi.vals].filter(Number.isFinite); out[k] = vi.length ? (vi.reduce((a, b) => a + b, 0) / vi.length).toFixed(3) : 'sin píxeles'; } catch (e) { out[k] = 'ERROR ' + e.message; } }
  } catch (e) { out.errMapa = e.message; }
  try { const im = await C.ndviImage(pts); const img = document.createElement('img'); img.src = URL.createObjectURL(im.blob); img.style = 'width:360px;image-rendering:pixelated;position:fixed;top:0;left:0;z-index:99999;background:#fff'; img.id = 'ndvi'; document.body.append(img); await img.decode(); out.imagen = { fecha: im.date, bytes: im.blob.size }; } catch (e) { out.errImagen = e.message; }
  return out;
});
console.log(JSON.stringify(res, null, 1));
console.log('Red:\n' + [...new Set(net)].slice(0, 40).join('\n'));
await p.screenshot({ path: 'ndvi.png' });
await b.close(); srv.close();
if (res.errSerie || res.errMapa || res.errImagen || !res.mapa?.pixeles) { console.error('✗ FALLA: el NDVI no trae datos reales'); process.exit(1); }
console.log('✓ NDVI real OK');
