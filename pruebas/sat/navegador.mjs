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
    for (const k of ['NDRE', 'NDMI', 'EVI', 'MSAVI', 'NDWI', 'BSI']) { try { const gi = await C.satData(pts, { index: k, from: d + 'T00:00:00Z', to: d + 'T23:59:59Z' }); const vi = [...gi.vals].filter(Number.isFinite); out[k] = vi.length ? (vi.reduce((a, b) => a + b, 0) / vi.length).toFixed(3) : 'sin píxeles'; } catch (e) { out[k] = 'ERROR ' + e.message; } }
  } catch (e) { out.errMapa = e.message; }
  try { // borde automático desde un punto dentro del lote
    const B = await import('./js/boundary.js'); const G = await B.fetchStack(C.satData, 2.9895, -75.303);
    const r = B.detectBoundary(G, 2.9895, -75.303); out.mapaBorde = B.asciiMap(G, r.mask, 2).split('\n'); out.mapaNdvi = B.asciiMap(G, null, 2).split('\n');
    for (const tol of [0.05, 0.12]) { try { const q = B.detectBoundary(G, 2.9895, -75.303, { tol }); out['borde_' + tol] = q.areaPx * (G.resM ** 2) / 1e4; } catch (e) { out['borde_' + tol] = e.message; } }
    try { const q = B.detectBoundary({ ...G, stack: null }, 2.9895, -75.303); out.borde_1fecha = q.areaPx * (G.resM ** 2) / 1e4; } catch (e) { out.borde_1fecha = e.message; }
    out.borde = { vertices: r.pts.length, pixeles: r.areaPx, ha: r.areaPx * (G.resM ** 2) / 1e4, fechas: G.dates, tocaBorde: r.touchesEdge, malla: `${G.w}x${G.h}` };
    // pivote central (Kansas, EE. UU.): círculos de riego como referencia de lote conocido
    const K = await B.fetchStack(C.satData, 37.9466, -100.7905); const kr = B.detectBoundary(K, 37.9466, -100.7905);
    const perim = kr.pts.reduce((a, p, i) => { const q = kr.pts[(i + 1) % kr.pts.length]; return a + Math.hypot((q[0] - p[0]) * 110574, (q[1] - p[1]) * 111320 * Math.cos(37.95 * Math.PI / 180)); }, 0), areaM = kr.areaPx * K.resM ** 2;
    out.pivote = { ha: areaM / 1e4, compacidad: 4 * Math.PI * areaM / perim ** 2, vertices: kr.pts.length, fechas: K.dates }; out.mapaPivote = B.asciiMap(K, kr.mask, 2).split('\n');
  } catch (e) { out.errBorde = e.message; }
  try { const im = await C.ndviImage(pts); const img = document.createElement('img'); img.src = URL.createObjectURL(im.blob); img.style = 'width:360px;image-rendering:pixelated;position:fixed;top:0;left:0;z-index:99999;background:#fff'; img.id = 'ndvi'; document.body.append(img); await img.decode(); out.imagen = { fecha: im.date, bytes: im.blob.size }; } catch (e) { out.errImagen = e.message; }
  return out;
});
console.log(JSON.stringify(res, null, 1));
// ---- Earth Search (segunda fuente gratuita) forzada: lee COG de sentinel-cogs con Range ----
const es = await p.evaluate(async () => {
  const C = await import('./js/cloud.js'), F = await import('./js/sat-free.js');
  const pts = [{ lat: 2.9885, lon: -75.304 }, { lat: 2.9885, lon: -75.302 }, { lat: 2.9905, lon: -75.302 }, { lat: 2.9905, lon: -75.304 }];
  const out = {}; F._setProvider('es'); const t0 = performance.now();
  try { const s = await C.satSeries(pts, 'NDVI', 120); out.proveedor = F.freeProvider(); out.fechas = s.length; out.serie = s.slice(-8).map((x) => `${x.date.slice(0, 10)} ${x.mean.toFixed(3)} ${x.validPct.toFixed(0)}%`);
    const u = s.filter((x) => x.validPct >= 60).at(-1); out.ultima = u ? { fecha: u.date.slice(0, 10), ndvi: u.mean } : null;
  } catch (e) { out.err = e.message; }
  out.ms = Math.round(performance.now() - t0); F._setProvider('pc'); return out;
});
console.log('EARTH SEARCH', JSON.stringify(es, null, 1));
const esOk = !es.err && es.proveedor === 'es' && es.fechas > 0 && es.ultima && es.ultima.ndvi > 0.1 && es.ultima.ndvi < 1 && es.serie.every((x) => { const v = +x.split(' ')[1]; return v >= -1 && v <= 1; });
const pcMap = Object.fromEntries((res.serie || []).map((x) => { const [d, v, c] = x.split(' '); return [d, [+v, parseFloat(c)]]; }));
const dif = (es.serie || []).map((x) => { const [d, v, c] = x.split(' '); return pcMap[d] && parseFloat(c) >= 80 && pcMap[d][1] >= 80 ? Math.abs(+v - pcMap[d][0]) : null; }).filter((x) => x != null);
console.log('Earth Search vs Planetary, misma fecha (|ΔNDVI|):', dif.map((x) => x.toFixed(3)).join(' '));
const esIgual = dif.length > 0 && Math.max(...dif) <= 0.05;
console.log(esOk && esIgual ? `::notice::Earth Search OK: ${es.fechas} fechas, última ${es.ultima.fecha} NDVI ${es.ultima.ndvi.toFixed(3)} (${es.ms} ms)` : `::error::Earth Search falló: ${JSON.stringify(es).slice(0, 400)}`);
// ---- interfaz real: lote de Neiva en modo local, pestaña NDVI y módulo Satélite ----
const ui = {};
const ids = await p.evaluate(async () => {
  const C = await import('./js/cloud.js'), K = await import('./js/core.js');
  C.useLocally();
  const pr = K.defaults('project'); pr.name = 'Prueba Neiva'; await K.save(pr);
  const l = K.defaults('lot', pr.id); l.name = 'Lote Neiva'; l.crop = 'Café'; l.boundaryJSON = JSON.stringify([[2.9885, -75.304], [2.9885, -75.302], [2.9905, -75.302], [2.9905, -75.304]]); l.centerLat = 2.9895; l.centerLon = -75.303; await K.save(l);
  return { pid: pr.id, lid: l.id };
});
await p.goto(`http://localhost:8812/index.html#/p/${ids.pid}/lote/${ids.lid}`); await p.waitForTimeout(3500);
await p.click('[data-t="ndvi"]');
try { await p.waitForSelector('[data-ndm] .kpis', { timeout: 60000 }); ui.mapaNdvi = await p.textContent('[data-ndm]'); } catch { ui.mapaNdvi = 'FALLA: ' + (await p.textContent('[data-ndm]').catch(() => '')); }
try { await p.waitForSelector('[data-nd] .kpis', { timeout: 90000 }); ui.serieNdvi = (await p.textContent('[data-nd] .kpis')); } catch { ui.serieNdvi = 'FALLA: ' + (await p.textContent('[data-nd]').catch(() => '')); }
ui.overlay = await p.locator('.leaflet-image-layer').count();
await p.screenshot({ path: 'lote-ndvi.png', fullPage: true });
await p.check('[data-ndcon]'); await p.waitForTimeout(1500);
try { await p.waitForFunction(() => /contrastado/.test(document.querySelector('[data-ndm]')?.textContent || ''), null, { timeout: 30000 }); ui.contrastado = (await p.textContent('[data-ndm] p')).slice(0, 160); } catch { ui.contrastado = 'FALLA: ' + (await p.textContent('[data-ndm]').catch(() => '')); }
await p.screenshot({ path: 'lote-ndvi-contrastado.png', fullPage: true });
await p.goto(`http://localhost:8812/index.html#/p/${ids.pid}/sat/${ids.lid}`); await p.waitForTimeout(1000);
try { await p.waitForFunction(() => /media/.test(document.querySelector('[data-info]')?.textContent || ''), null, { timeout: 90000 }); ui.satelite = await p.textContent('[data-info]'); } catch { ui.satelite = 'FALLA: ' + (await p.textContent('[data-info]').catch(() => '')) + ' | ' + (await p.textContent('[data-series]').catch(() => '')); }
ui.fechas = await p.locator('[data-d]').count();
await p.screenshot({ path: 'satelite.png', fullPage: true });
await p.selectOption('[data-idx]', 'NDMI');
try { await p.waitForFunction(() => /NDMI.*media/.test(document.querySelector('[data-info]')?.textContent || ''), null, { timeout: 90000 }); ui.ndmi = await p.textContent('[data-info]'); } catch { ui.ndmi = 'FALLA: ' + (await p.textContent('[data-info]').catch(() => '')); }
for (const k of ['MSAVI', 'NDWI', 'BSI']) {
  await p.selectOption('[data-idx]', k);
  try { await p.waitForFunction((k) => new RegExp('media').test(document.querySelector('[data-info]')?.textContent || '') && (document.querySelector('[data-info]')?.textContent || '').includes(k === 'BSI' ? 'BSI' : k), k, { timeout: 90000 }); ui[k] = await p.textContent('[data-info]'); } catch { ui[k] = 'FALLA: ' + (await p.textContent('[data-info]').catch(() => '')); }
}
await p.screenshot({ path: 'satelite-bsi.png', fullPage: true });
// borde automático en la interfaz: botón 🪄, tocar el centro del mapa, aceptar el reemplazo
await p.goto(`http://localhost:8812/index.html#/p/${ids.pid}/lote/${ids.lid}`); await p.waitForTimeout(3000);
await p.evaluate(() => document.getElementById('ndvi')?.remove()); // la imagen de prueba fija tapaba el mapa
await p.click('[data-auto]'); await p.locator('[data-map]').scrollIntoViewIfNeeded(); const bx = await p.locator('[data-map]').boundingBox();
await p.locator('[data-map]').click({ position: { x: bx.width / 2, y: bx.height / 2 }, force: true });
await p.waitForTimeout(800); console.log('DIAG borde tras tocar:', (await p.textContent('[data-area]')).slice(0, 120), '| elemento:', await p.evaluate(({ x, y }) => { const e = document.elementFromPoint(x, y); return (e?.tagName || '') + '.' + String(e?.className?.baseVal ?? e?.className); }, { x: bx.x + bx.width / 2, y: bx.y + bx.height / 2 }), '| bx', JSON.stringify(bx), '| hash', await p.evaluate(() => location.hash));
try {
  await p.waitForFunction(() => /Reemplazar|Borde detectado|No se pudo/.test(document.body.textContent), null, { timeout: 90000 });
  const btn = p.getByRole('button', { name: 'Reemplazar' }); if (await btn.count()) await btn.first().click();
  await p.waitForFunction(() => /Borde detectado|No se pudo/.test(document.querySelector('[data-area]')?.textContent || ''), null, { timeout: 30000 });
  const t = await p.textContent('[data-area]'); ui.bordeAuto = /Borde detectado/.test(t) ? t.slice(0, 220) : 'FALLA: ' + t;
} catch { ui.bordeAuto = 'FALLA: ' + (await p.textContent('[data-area]').catch(() => '')); }
await p.screenshot({ path: 'borde-auto.png', fullPage: true });
console.log('INTERFAZ', JSON.stringify(ui, null, 1));
const uiFalla = Object.values(ui).some((v) => String(v).startsWith('FALLA')) || !ui.overlay || !ui.fechas;
console.log('Red:\n' + [...new Set(net)].slice(0, 40).join('\n'));
await b.close(); srv.close();
if (!esOk || !esIgual) { console.error('✗ FALLA: Earth Search no trae datos'); process.exit(1); }
if (res.errSerie || res.errMapa || res.errImagen || res.errBorde || !res.mapa?.pixeles || uiFalla || ['MSAVI', 'NDWI', 'BSI'].some((k) => String(res[k]).startsWith('ERROR') || res[k] === 'sin píxeles')) { console.error('✗ FALLA: el NDVI no trae datos reales'); process.exit(1); }
console.log('✓ NDVI real OK');
