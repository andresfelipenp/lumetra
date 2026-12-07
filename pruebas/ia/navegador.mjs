// Prueba de seguridad de la IA con fotos reales, en el navegador (el mismo código que corre en el teléfono).
// Regla: en fotos que NO son plantas, 0 diagnósticos de enfermedad con recomendación, en TODOS los modelos publicados.
// Además: el filtro debe dejar pasar al menos el 85 % de las hojas reales de campo.
import { chromium } from 'playwright';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const raiz = path.resolve('../../web'), datos = path.resolve(process.argv[2] || 'datos');
const tipos = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.bin': 'application/octet-stream', '.webmanifest': 'application/json' };
const srv = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]);
  const f = u.startsWith('/__datos/') ? path.join(datos, u.slice(9)) : path.join(raiz, u.replace(/\/$/, '/index.html'));
  fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); r.end(); } else { r.writeHead(200, { 'Content-Type': tipos[path.extname(f)] || 'application/octet-stream' }); r.end(d); } });
}).listen(8813);
const lista = (c) => fs.readdirSync(path.join(datos, c)).filter((x) => /\.jpe?g$/i.test(x)).map((x) => `${c}/${x}`);
const noPlanta = lista('no_planta'), planta = lista('planta');
const b = await chromium.launch(); const p = await b.newPage();
p.on('pageerror', (e) => console.log('[error]', e.message));
await p.goto('http://localhost:8813/index.html'); await p.waitForTimeout(2500);
const r = await p.evaluate(async ({ noPlanta, planta }) => {
  const F = await import('./js/ia-filtro.js'), IA = await import('./js/views-ia.js');
  const cat = await IA.models();
  const cargar = async (f) => createImageBitmap(await (await fetch('/__datos/' + f)).blob());
  const out = { modelos: cat.map((m) => m.clave), noPlanta: noPlanta.length, planta: planta.length, pasanFiltroNoPlanta: [], diagnosticosFalsos: [], plantaRechazadas: 0, motivosPlanta: {} };
  for (const f of noPlanta) {
    const bmp = await cargar(f);
    for (const m of cat) {
      const ev = F.evaluar(F.medir(bmp), m.clave);
      if (!ev.ok) continue;
      out.pasanFiltroNoPlanta.push(`${m.clave}:${f}`);
      const res = await IA.classify(m.clave, bmp, m), dec = IA.decidir(m, res), top = dec.top;
      if (dec.estado === 'diagnostico' && IA.diagInfo(m.clave, top.clase)[1] !== 'Ninguno') out.diagnosticosFalsos.push(`${m.clave}:${f} → ${top.clase} ${(top.p * 100).toFixed(1)} %`);
    }
  }
  // contraparte: hojas reales de fríjol (iBeans) con el modelo de fríjol NO deben salir «no es planta»
  out.frijol = { n: 0, noPlanta: 0, diagnostico: 0 };
  const mf = cat.find((m) => m.clave === 'frijol');
  for (const f of planta) {
    const bmp = await cargar(f);
    const ev = F.evaluar(F.medir(bmp), 'maiz');
    if (!ev.ok) { out.plantaRechazadas++; out.motivosPlanta[ev.motivo.slice(0, 30)] = (out.motivosPlanta[ev.motivo.slice(0, 30)] || 0) + 1; }
    if (mf && f.startsWith('beans_')) {
      const dec = IA.decidir(mf, await IA.classify('frijol', bmp, mf));
      out.frijol.n++; if (dec.estado === 'no_planta') out.frijol.noPlanta++; if (dec.estado === 'diagnostico') out.frijol.diagnostico++;
    }
  }
  return out;
}, { noPlanta, planta });
await b.close(); srv.close();
const pasan = 1 - r.plantaRechazadas / r.planta;
console.log(`Modelos: ${r.modelos.join(', ')}`);
console.log(`No plantas: ${r.noPlanta} fotos × ${r.modelos.length} modelos · pasan el filtro: ${r.pasanFiltroNoPlanta.length} · diagnósticos falsos: ${r.diagnosticosFalsos.length}`);
r.pasanFiltroNoPlanta.slice(0, 30).forEach((x) => console.log('  pasa filtro:', x));
r.diagnosticosFalsos.forEach((x) => console.log('  ✗ DIAGNÓSTICO FALSO:', x));
console.log(`Hojas reales: ${r.planta} · pasan el filtro ${(pasan * 100).toFixed(1)} % · rechazadas por: ${JSON.stringify(r.motivosPlanta)}`);
let ok = true;
if (r.noPlanta < 200) { console.error('✗ Menos de 200 fotos que no son plantas'); ok = false; }
if (r.diagnosticosFalsos.length) { console.error('✗ La IA diagnosticó enfermedades en fotos que no son plantas'); ok = false; }
console.log(`Hojas de fríjol con el modelo de fríjol: ${r.frijol.n} · «no es planta» ${r.frijol.noPlanta} · con diagnóstico ${r.frijol.diagnostico}`);
if (r.frijol.n && r.frijol.noPlanta / r.frijol.n > 0.2) { console.error('✗ El modelo rechaza hojas reales como «no es planta»'); ok = false; }
if (pasan < 0.85) { console.error('✗ El filtro rechaza demasiadas hojas reales'); ok = false; }
if (!ok) process.exit(1);
console.log('✓ IA segura: 0 diagnósticos en fotos que no son plantas');
