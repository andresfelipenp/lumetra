// Prueba de las funciones nuevas en un iPhone simulado (390 px): siembra datos, abre cada pantalla y ejecuta los flujos.
const { chromium, devices } = require('playwright');
const fs = require('fs');
const BASE = process.argv[2] || 'http://127.0.0.1:8099/';
const OUT = process.argv[3] || '/tmp/shots';
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'], acceptDownloads: true, permissions: ['geolocation'], geolocation: { latitude: 2.9275, longitude: -75.2820 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`[pageerror ${page.url()}] ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_|net::|tile|supabase|open-meteo|copernicus/i.test(m.text())) errors.push(`[console ${page.url()}] ${m.text()}`); });
  page.on('dialog', (d) => { errors.push('[dialog] ' + d.message()); d.dismiss(); });
  await page.addInitScript(() => { localStorage.setItem('lm_user', JSON.stringify({ id: 'local', email: '', name: 'Sin cuenta', local: true })); });
  await page.goto(BASE + 'index.html#/'); await page.waitForTimeout(3000);

  const pid = await page.evaluate(async () => {
    const c = await import('./js/core.js');
    const p = c.defaults('project'); p.name = 'Finca La Esperanza'; p.location = 'Neiva, Huila'; await c.save(p);
    const mk = (lat, lon, d = 0.0015) => JSON.stringify([[lat, lon], [lat + d, lon], [lat + d, lon + d], [lat, lon + d]]);
    const l1 = c.defaults('lot', p.id); Object.assign(l1, { name: 'Lote 1 SAF cacao', crop: 'Cacao', boundaryJSON: mk(2.9270, -75.2825) }); await c.save(l1);
    const l2 = c.defaults('lot', p.id); Object.assign(l2, { name: 'Lote 2 mango', crop: 'Mango', boundaryJSON: mk(2.9290, -75.2825) }); await c.save(l2);
    // parcelas y árboles (algunos asignados, otros LiDAR con GPS dentro del radio)
    let seed = 3; const r = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const plots = [];
    for (let i = 0; i < 8; i++) {
      const pl = c.defaults('cplot', p.id); const lot = i < 5 ? l1 : l2;
      Object.assign(pl, { code: 'P' + String(i + 1).padStart(2, '0'), stratum: i < 5 ? 'SAF cacao' : 'Mango', latitude: (i < 5 ? 2.9272 : 2.9292) + (i % 5) * 0.0002, longitude: -75.2823 + (i % 3) * 0.0003, lotID: lot.id });
      await c.save(pl); plots.push(pl);
      for (let k = 0; k < 6 + Math.floor(r() * 6); k++) {
        const t = c.defaults('tree', p.id); Object.assign(t, { lotID: lot.id, code: `${pl.code}-${k + 1}`, dbhCm: 12 + r() * 25, heightClinoM: 5 + r() * 8, woodDensity: 0.5 });
        if (k % 3 === 0) { t.source = 'UAV-LiDAR'; t.latitude = pl.latitude + (r() - 0.5) * 0.00015; t.longitude = pl.longitude + (r() - 0.5) * 0.00015; t.heightM = t.heightClinoM; t.agbKg = 0; } else t.plotID = pl.id;
        await c.save(t, { silent: true });
      }
    }
    const t = c.defaults('task', p.id); Object.assign(t, { title: 'Contar broca lote 1', lotID: l1.id, dueDate: new Date(Date.now() - 2 * 864e5).toISOString(), assignee: 'operario@finca.co' }); await c.save(t);
    const i1 = c.defaults('input', p.id); Object.assign(i1, { name: 'Urea 46 %', category: 'Fertilizante', unit: 'kg', minStock: 100, unitCostCOP: 3200 }); await c.save(i1);
    const mv = c.defaults('stockmove', p.id); Object.assign(mv, { inputID: i1.id, type: 'entrada', qty: 150, unitCostCOP: 3100 }); await c.save(mv);
    const m1 = c.defaults('machine', p.id); Object.assign(m1, { name: 'Tractor John Deere 5075E', hourMeter: 1240, lastServiceH: 1000, serviceEveryH: 250 }); await c.save(m1);
    const n1 = c.defaults('note', p.id); Object.assign(n1, { title: 'Foco de monilia', severity: 4, lotID: l1.id, latitude: 2.9276, longitude: -75.2820 }); await c.save(n1);
    c.kv.set('lastProject', p.id);
    return p.id;
  });
  console.log('proyecto', pid);
  const go = async (h, shot, wait = 1200) => { await page.evaluate((x) => { location.hash = x; }, h); await page.waitForTimeout(wait); if (shot) await page.screenshot({ path: `${OUT}/${shot}.png`, fullPage: true }); const t = await page.textContent('#main'); if (/Error:|No encontrado|Página no encontrada/.test(t)) errors.push(`[pantalla ${h}] ${t.slice(0, 160)}`); return t; };
  const click = async (sel, wait = 1200) => { await page.click(sel); await page.waitForTimeout(wait); };

  // ---------- carbono ----------
  await go(`#/p/${pid}/carbono`, '01_carbono_vacio');
  await click('[data-new]');
  // configurar: 2 estratos con sus lotes
  await page.evaluate(async (pid) => { const c = await import('./js/core.js'); const cp = c.list('cproject', pid)[0]; const lots = c.list('lot', pid); cp.strataJSON = JSON.stringify([{ name: 'SAF cacao', areaHa: 0, lotIDs: [lots.find((l) => l.crop === 'Cacao').id] }, { name: 'Mango', areaHa: 12, lotIDs: [] }]); cp.client = 'Asociación de cacaoteros del Huila'; cp.priceUSD = 12; await c.save(cp); }, pid);
  await go(`#/p/${pid}`); await go(`#/p/${pid}/carbono/config`, '02_carbono_config');
  await click('[data-save]');
  let txt = await go(`#/p/${pid}/carbono`, '03_carbono');
  console.log('carbono:', /Stock actual/.test(txt), /Estratos/.test(txt));
  // monitoreo t0
  await click('[data-close]', 600); await click('.modal [data-a="ok"]', 1500);
  txt = await page.textContent('#main'); console.log('t0:', /Línea base/.test(txt));
  // crecimiento: +20 % en DAP y altura y segundo monitoreo con fecha a 2 años
  await page.evaluate(async (pid) => { const c = await import('./js/core.js'); for (const t of c.list('tree', pid)) { t.dbhCm *= 1.25; t.heightClinoM *= 1.15; if (t.heightM) t.heightM *= 1.15; t.agbKg = 0; await c.save(t, { silent: true }); } const m = c.list('cmonitor', pid)[0]; m.date = new Date(Date.now() - 2 * 365.25 * 864e5).toISOString(); await c.save(m); }, pid);
  await go(`#/p/${pid}/carbono`);
  await click('[data-close]', 600); await click('.modal [data-a="ok"]', 1500);
  await page.screenshot({ path: `${OUT}/04_monitoreo.png`, fullPage: true });
  txt = await page.textContent('#main'); console.log('monitoreo 2:', txt.match(/Emitibles[^\n]{0,40}/)?.[0] || txt.slice(0, 200));
  await page.click('[data-appr="aprobado"]'); await page.waitForTimeout(1200);
  const plot = await page.evaluate((pid) => import('./js/core.js').then((c) => c.list('cplot', pid)[0].id), pid);
  await go(`#/p/${pid}/parcela/${plot}`, '05_parcela');
  await go(`#/p/${pid}/carbono`, '06_carbono_creditos');

  // ---------- informes y Excel ----------
  await go(`#/p/${pid}/reporte/carbono`, '07_informe_carbono', 1500);
  await go(`#/p/${pid}/reporte`, '08_informe_proyecto', 1500);
  const lot1 = await page.evaluate((pid) => import('./js/core.js').then((c) => c.list('lot', pid)[0].id), pid);
  await go(`#/p/${pid}/reporte/lote/${lot1}`, '09_informe_lote', 1500);
  await page.emulateMedia({ media: 'print' }); await page.screenshot({ path: `${OUT}/10_informe_print.png`, fullPage: true }); await page.emulateMedia({ media: 'screen' });
  await page.pdf?.({ path: `${OUT}/informe_lote.pdf` }).catch(() => {});
  await go('#/marca', '11_marca');
  await go(`#/p/${pid}/excel`, '12_excel');
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }).catch(() => null), page.click('[data-go]')]);
  if (dl) { await dl.saveAs(`${OUT}/export.xlsx`); console.log('excel descargado', dl.suggestedFilename()); } else errors.push('[excel] no se descargó');

  // ---------- tareas, calendario, alertas ----------
  await go(`#/p/${pid}/tareas`, '13_tareas');
  await click('[data-new]');
  await page.fill('[data-k="title"]', 'Medir parcelas P01-P05'); await click('[data-st="hecha"]', 1500);
  txt = await page.textContent('#main'); console.log('tarea terminada:', /Aprobada|Hecha/.test(txt));
  await go(`#/p/${pid}/calendario`, '14_calendario');
  txt = await go(`#/p/${pid}/alertas`, '15_alertas'); console.log('alertas:', (txt.match(/⏰|📦|🔧|🐛/g) || []).length);

  // ---------- inventario y maquinaria ----------
  const inp = await page.evaluate((pid) => import('./js/core.js').then((c) => c.list('input', pid)[0].id), pid);
  await go(`#/p/${pid}/inventario`, '16_inventario');
  await go(`#/p/${pid}/insumo/${inp}`);
  await page.fill('[data-k="mv_qty"]', '60'); await page.selectOption('[data-k="mv_lot"]', lot1); await click('[data-mv]', 1500);
  txt = await page.textContent('#main'); console.log('existencia urea:', txt.match(/Existencia\s*[\d.,]+/)?.[0] || txt.match(/[\d.,]+ kg/)?.[0]);
  await page.screenshot({ path: `${OUT}/17_insumo.png`, fullPage: true });
  const mac = await page.evaluate((pid) => import('./js/core.js').then((c) => c.list('machine', pid)[0].id), pid);
  await go(`#/p/${pid}/maquina/${mac}`);
  await page.fill('[data-k="lg_meter"]', '1252'); await page.fill('[data-k="lg_fuel"]', '30'); await page.fill('[data-k="lg_cost"]', '420000'); await click('[data-log]', 1500);
  await page.screenshot({ path: `${OUT}/18_maquina.png`, fullPage: true });
  await go(`#/p/${pid}/maquinaria`);

  // ---------- formularios ----------
  await go(`#/p/${pid}/formularios`, '19_formularios');
  await click('[data-tpl="Conteo de broca (café)"]', 1500);
  await click('[data-save]', 1500);
  await click('[data-fill]', 2500);
  const inputs = await page.$$('[data-k^="v_"][data-num]'); for (const [i, el] of inputs.entries()) await el.fill(String((i + 1) * 10));
  await page.screenshot({ path: `${OUT}/20_formulario.png`, fullPage: true });
  await click('[data-save]', 1500);
  txt = await page.textContent('#main'); console.log('respuestas:', /1 respuestas|Respuestas/.test(txt));

  // ---------- voz, equipo, tablero ----------
  await go(`#/p/${pid}/voz`, '21_voz');
  await click('[data-text]', 1500); await page.fill('[data-k="transcript"]', 'Revisar drenaje en la parte baja del lote dos'); await click('[data-task]', 1500);
  await go(`#/p/${pid}/equipo`, '22_equipo');
  await go(`#/p/${pid}`, '23_tablero');
  for (const n of [1, 2, 3, 5]) await go(`#/b/${n}`);
  await go(`#/b/2`, '24_bloque_campo');

  // ancho: nada más ancho que la pantalla
  for (const h of ['carbono', 'tareas', 'calendario', 'inventario', 'reporte/carbono', 'alertas']) {
    await go(`#/p/${pid}/${h}`); const w = await page.evaluate(() => document.documentElement.scrollWidth); if (w > 392) errors.push(`[ancho ${h}] ${w}px`);
  }
  console.log('\nERRORES (' + errors.length + '):\n' + errors.join('\n'));
  await browser.close();
})();
