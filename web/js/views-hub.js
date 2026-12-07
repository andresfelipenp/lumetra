// Menú principal por bloques (barra inferior) y pantalla secundaria de cada bloque:
// herramientas, resumen para comparar, registros recientes e historial, y ajustes / exportación.
// Patrón de apps de referencia (OneSoil, FieldView, xarvio): el lote en el mapa como centro,
// panel inferior con las herramientas del lote y acciones frecuentes a un toque.
import { esc, fmt, fmt0, dateStr, list, kv, treeHeight } from './core.js';
import { kpi, empty, on } from './ui.js';
import { projectBlocks, tiles, lotTools, KIND_INFO } from './views-project.js';
import { evaluate } from './advisor.js';
import { makeMap, locateControl, measureControl } from './maps.js';
import { CIVIL_INFO, SEG } from './views-civil.js';

/** Proyecto activo: el último abierto o el más reciente. */
export function activeProject() {
  const ps = list('project').sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  return ps.find((p) => p.id === kv.get('lastProject')) || ps[0] || null;
}

const HIST = {
  1: ['lot', 'waterbal', 'erosion', 'gemelo'],
  2: ['tree', 'crop', 'soil', 'stockpile', 'section', 'gcp', 'scan', 'fertplan', 'cplot', 'task', 'voice', 'formrec'],
  3: ['track', 'harvest', 'activity', 'irrdesign', 'costplan', 'machine', 'machlog', 'input', 'stockmove'],
  4: ['flight', 'zonemap', 'stone', 'scan'],
  5: ['cmonitor'],
  6: ['survey', 'earthwork', 'road', 'hydro', 'civlog', 'crack', 'aggregate', 'lab'], // civil
};
const KLABEL = { lot: 'Lote', flight: 'Vuelo / fotos', track: 'Recorrido', zonemap: 'Mapa de zonas', stone: 'Hallazgo térmico', waterbal: 'Balance hídrico', erosion: 'Erosión USLE', gemelo: 'Gemelo 3D', fertplan: 'Plan de fertilización', irrdesign: 'Diseño de riego', costplan: 'Costos del lote', cplot: 'Parcela de carbono', cmonitor: 'Monitoreo de carbono', task: 'Tarea', voice: 'Nota de voz', formrec: 'Formulario', machine: 'Máquina', machlog: 'Bitácora de máquina', input: 'Insumo', stockmove: 'Movimiento de inventario' };
const civ = (r) => CIVIL_INFO[r.kind]; // civil
const link = (pid, r) => (SEG[r.kind] ? `#/p/${pid}/civil/${SEG[r.kind]}/${r.id}` : null) || ({ lot: `#/p/${pid}/lote/${r.id}`, track: `#/p/${pid}/recorrido/${r.id}`, zonemap: `#/p/${pid}/sat`, stone: `#/p/${pid}/piedras`, flight: `#/p/${pid}/dron/${r.id}`, waterbal: `#/p/${pid}/balance/${r.lotID}`, erosion: `#/p/${pid}/erosion/${r.lotID}`, gemelo: `#/p/${pid}/gemelo/${r.lotID}`, fertplan: `#/p/${pid}/fertil`, irrdesign: `#/p/${pid}/riego`, cplot: `#/p/${pid}/parcela/${r.id}`, cmonitor: `#/p/${pid}/monitoreo/${r.id}`, task: `#/p/${pid}/tarea/${r.id}`, voice: `#/p/${pid}/voz/${r.id}`, formrec: `#/p/${pid}/respuesta/${r.id}`, machine: `#/p/${pid}/maquina/${r.id}`, machlog: `#/p/${pid}/maquina/${r.machineID}`, input: `#/p/${pid}/insumo/${r.id}`, stockmove: `#/p/${pid}/insumo/${r.inputID}`, costplan: `#/p/${pid}/costos/${r.lotID}` }[r.kind] || `#/p/${pid}/e/${r.kind}/${r.id}`);
const rname = (r) => { try { if (civ(r)) return civ(r)[2](r); return KIND_INFO[r.kind]?.name(r) || r.name || r.title || r.code || r.label || (KLABEL[r.kind] ? KLABEL[r.kind] + (r.lotID ? ' · ' + (list('lot').find((l) => l.id === r.lotID)?.name || '') : '') : r.kind); } catch { return r.name || r.kind; } };
const rtype = (r) => civ(r)?.[1] || KIND_INFO[r.kind]?.title || KLABEL[r.kind] || r.kind;

function summary(n, pid) {
  const L = (k) => list(k, pid);
  if (n === 1) { const lots = L('lot'); return [kpi('Lotes', fmt0(lots.length)), kpi('Área', fmt(lots.reduce((a, l) => a + (l.areaHa || 0), 0), 2) + ' ha'), kpi('Cultivos', fmt0(new Set(lots.map((l) => l.crop).filter(Boolean)).size)), kpi('Sin borde', fmt0(lots.filter((l) => JSON.parse(l.boundaryJSON || '[]').length < 3).length))]; }
  if (n === 2) { const t = L('tree'), c = L('crop'); return [kpi('Árboles', fmt0(t.length)), kpi('CO₂', fmt(t.filter((x) => x.source !== 'UAV-LiDAR').reduce((a, x) => a + (x.co2Kg || 0), 0) / 1000, 2) + ' t'), kpi('Alertas sanidad', fmt0(c.filter((x) => x.severity >= 3).length)), kpi('Altura media', fmt(t.length ? t.reduce((a, x) => a + treeHeight(x), 0) / t.length : 0, 1) + ' m')]; }
  if (n === 3) { const h = L('harvest'), a = L('activity'); return [kpi('Recorridos', fmt0(L('track').length)), kpi('Cosecha pesada', fmt(h.reduce((s, x) => s + (x.kg || 0), 0) / 1000, 2) + ' t'), kpi('Labores', fmt0(a.length)), kpi('Costos', '$' + fmt0(a.reduce((s, x) => s + (x.costCOP || 0), 0)))]; }
  if (n === 4) return [kpi('Mapas de zonas', fmt0(L('zonemap').length)), kpi('Hallazgos térmicos', fmt0(L('stone').length)), kpi('Nubes de puntos', fmt0(L('scan').length)), kpi('Lotes', fmt0(L('lot').length))];
  if (n === 6) { const ew = L('earthwork'), cr = L('crack'), lg = L('civlog').sort((a, b) => (b.date || '').localeCompare(a.date || '')); return [kpi('Corte', fmt0(ew.reduce((a, e) => a + (e.cut || 0), 0)) + ' m³'), kpi('Relleno', fmt0(ew.reduce((a, e) => a + (e.fill || 0), 0)) + ' m³'), kpi('Fisuras', fmt0(new Set(cr.map((c) => c.code)).size)), kpi('Avance', fmt0(lg[0]?.progressPct || 0) + ' %')]; }
  const adv = evaluate(pid); return [kpi('Consejos', fmt0(adv.length)), kpi('Críticos', fmt0(adv.filter((a) => a.priority === 0).length)), kpi('Árboles en muestra', fmt0(L('tree').filter((t) => t.inSample).length)), kpi('GCP', fmt0(L('gcp').length))];
}

const EXTRA = (n, pid) => ({
  1: [[`#/p/${pid}/lote/nuevo`, '✏️', 'Dibujar lote nuevo'], [`#/p/${pid}/lotes`, '📥', 'Importar KML / GeoJSON'], ['#/t/medir', '📏', 'Medir distancia y área'], [`#/p/${pid}/sig/mapa`, '🌐', 'SIG: capas y geoprocesos'], [`#/p/${pid}/sig`, '🗂️', 'Exportar lotes']],
  2: [[`#/p/${pid}/protocolo`, '📋', 'Protocolo de muestreo'], ['#/t/clino', '📐', 'Clinómetro'], ['#/t/co2', '🧮', 'Calculadora de CO₂'], [`#/p/${pid}/sig`, '🗂️', 'Exportar CSV / SHP']],
  3: [['#/monitor', '📡', 'Monitor en vivo'], ['#/t/calib', '🧴', 'Calibrar aspersora'], ['#/t/riego', '💧', 'Riego por goteo (rápido)'], ['#/t/etc', '☔', 'Riego (ETc) rápido'], [`#/p/${pid}/rendimiento`, '🌽', 'Mapa de rendimiento']],
  4: [[`#/p/${pid}/dron`, '📸', 'Importar fotos de dron'], ['#/perfil', '🔌', 'Conexión Copernicus'], [`#/p/${pid}/vuelo`, '🚁', 'Plan de vuelo'], ['#/visor', '🔭', 'Visor 3D'], [`#/p/${pid}/sig`, '🗂️', 'Exportar prescripción']],
  6: [[`#/p/${pid}/civil/historial`, '📈', 'Historial y comparación'], [`#/p/${pid}/civil/lab`, '🧪', 'Laboratorio'], [`#/p/${pid}/civil/topo`, '📥', 'Importar CSV de topografía'], ['#/perfil', '💾', 'Copia de seguridad']],
  5: [[`#/p/${pid}/importar`, '📥', 'Importar análisis en R'], [`#/p/${pid}/sig/mapa`, '🌐', 'SIG tipo ArcGIS'], [`#/p/${pid}/sig`, '🗂️', 'Exportar a SIG'], ['#/t/muestra', '🧮', 'Tamaño de muestra'], ['#/perfil', '💾', 'Copia de seguridad']],
}[n]);

export async function blockHub({ n }) {
  n = +n;
  const p = activeProject();
  const names = { 1: 'Lotes y mapa', 2: 'Medir en campo', 3: 'Maquinaria y cosecha', 4: 'Satélite y drones', 5: 'Análisis y entrega', 6: 'Obra civil' };
  if (!p) return { title: names[n], html: `<div class="panel">${empty('Crea un proyecto para empezar.')}<a class="btn primary wide" href="#/proyectos">＋ Crear proyecto</a></div>` };
  const pid = p.id, b = projectBlocks(pid).find((x) => x.n === n);
  const recs = HIST[n].flatMap((k) => list(k, pid)).sort((a, c) => (c.updatedAt || c.createdAt || '').localeCompare(a.updatedAt || a.createdAt || ''));
  const lots = list('lot', pid);
  const tab = kv.get('hubTab' + n) || 'tools';
  return {
    title: names[n],
    html: `<div class="projbar slim"><div><small>Proyecto</small><b>${esc(p.name || 'Sin nombre')}</b></div><a class="btn" href="#/proyectos">⇄ Cambiar</a></div>
${n === 1 ? `<div class="map hubmap" data-map></div><div class="sheet inline" data-sheet hidden></div>` : ''}
<div class="seg hubtabs"><button data-tab="tools" class="${tab === 'tools' ? 'on' : ''}">Herramientas</button><button data-tab="hist" class="${tab === 'hist' ? 'on' : ''}">Historial</button><button data-tab="sum" class="${tab === 'sum' ? 'on' : ''}">Resumen</button><button data-tab="cfg" class="${tab === 'cfg' ? 'on' : ''}">Más</button></div>
<section class="block b${n}" data-p="tools" ${tab === 'tools' ? '' : 'hidden'}>${tiles(b.items, '')}
<div class="kpis summary4">${summary(n, pid).join('')}</div>
${recs.length ? `<h3 class="sub">Últimos registros</h3><div class="cards menu">${recs.slice(0, 4).map((r) => `<a class="card" href="${link(pid, r)}"><span class="tx"><b>${esc(rname(r))}</b><small>${esc(rtype(r))} · ${dateStr(r.updatedAt || r.createdAt)}</small></span><span class="chev">›</span></a>`).join('')}</div>` : ''}
${n === 1 && lots.length ? `<h3 class="sub">Tus lotes</h3><div class="cards menu">${lots.map((l) => `<a class="card" href="#/p/${pid}/lote/${l.id}"><span class="ic"><i class="sw" style="background:#${esc(l.colorHex || '30d158')}"></i></span><span class="tx"><b>${esc(l.name || 'Lote')}</b><small>${l.group ? '📁 ' + esc(l.group) + ' · ' : ''}${esc(l.crop || '')} · ${fmt(l.areaHa, 2)} ha</small></span><span class="chev">›</span></a>`).join('')}</div>` : ''}</section>
<section data-p="hist" ${tab === 'hist' ? '' : 'hidden'}>${recs.length ? `<div class="cards menu">${recs.slice(0, 40).map((r) => `<a class="card" href="${link(pid, r)}"><span class="tx"><b>${esc(rname(r))}</b><small>${esc(rtype(r))} · ${dateStr(r.updatedAt || r.createdAt)}${r._synced ? '' : ' · ☁︎ pendiente'}</small></span><span class="chev">›</span></a>`).join('')}</div>${recs.length > 40 ? `<p class="muted">Y ${recs.length - 40} más en cada herramienta.</p>` : ''}` : empty(n === 5 ? 'Aquí aparecen tus consejos y análisis: ábrelos en Herramientas.' : 'Aún no hay registros en este bloque.')}</section>
<section data-p="sum" ${tab === 'sum' ? '' : 'hidden'}><div class="kpis">${summary(n, pid).join('')}</div><p class="muted">Compara entre proyectos cambiando el proyecto activo arriba. Por fechas: Satélite → Comparar fechas.</p></section>
<section class="block b${n}" data-p="cfg" ${tab === 'cfg' ? '' : 'hidden'}>${tiles(EXTRA(n, pid))}</section>`,
    mount(root) {
      on(root, '[data-tab]', 'click', (e, t) => {
        kv.set('hubTab' + n, t.dataset.tab);
        root.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('on', x === t));
        root.querySelectorAll('[data-p]').forEach((s) => (s.hidden = s.dataset.p !== t.dataset.tab));
      });
      if (n !== 1) return;
      const map = makeMap(root.querySelector('[data-map]')); locateControl(map); measureControl(map, () => {});
      const sheet = root.querySelector('[data-sheet]'), g = L.featureGroup().addTo(map);
      lots.forEach((l) => {
        const pts = JSON.parse(l.boundaryJSON || '[]'); if (pts.length < 3) return;
        L.polygon(pts, { color: '#' + (l.colorHex || '30d158'), weight: 2, fillOpacity: 0.25 }).bindTooltip(l.name || 'Lote', { permanent: true, direction: 'center', className: 'lbl' })
          .on('click', (e) => { L.DomEvent.stop(e); sheet.hidden = false;
            sheet.innerHTML = `<div class="sh"><div><b>${esc(l.name || 'Lote')}</b><small>${esc(l.crop || '')} · ${fmt(l.areaHa, 2)} ha</small></div><button class="btn" data-close>✕</button></div>${tiles(lotTools(pid, l.id))}`;
            sheet.querySelector('[data-close]').onclick = () => (sheet.hidden = true);
            sheet.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }).addTo(g);
      });
      if (g.getLayers().length) map.fitBounds(g.getBounds().pad(0.2)); else map.locate({ setView: true, maxZoom: 15 });
    },
  };
}

