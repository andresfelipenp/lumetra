// Pestaña Mapa: todos los proyectos en un mapa, medición de distancia/área y acceso al monitor en vivo.
import { esc, fmt, list, treeHeight } from './core.js';
import { makeMap, locateControl, measureControl } from './maps.js';
import { lotTools, tiles } from './views-project.js';

export async function globalMap() {
  const projects = list('project');
  return {
    title: 'Mapa', full: true,
    html: `<div class="map full" data-map></div>
<div class="mapinfo" data-info>${projects.length ? `${projects.length} proyectos · toca un lote o árbol para abrirlo · 📏 mide distancia y área` : 'Aún no hay lotes con contorno. 📏 mide distancia y área.'}</div>
<div class="mapfab"><a class="btn" href="#/monitor">📡 Monitor en vivo</a></div>
<div class="sheet" data-sheet hidden></div>`,
    mount(root) {
      const map = makeMap(root.querySelector('[data-map]')); locateControl(map);
      measureControl(map, (h) => (root.querySelector('[data-info]').innerHTML = h || 'Toca 📏 para medir distancia y área.'));
      const sheet = root.querySelector('[data-sheet]');
      // panel inferior con las herramientas del lote (patrón OneSoil / FieldView)
      const openSheet = (p, l) => {
        sheet.hidden = false;
        sheet.innerHTML = `<div class="grab"></div><div class="sh"><div><b>${esc(l.name || 'Lote')}</b><small>${esc(p.name)} · ${esc(l.crop || '')} · ${fmt(l.areaHa, 2)} ha</small></div><button class="btn" data-close>✕</button></div>${tiles(lotTools(p.id, l.id))}<a class="btn wide" href="#/p/${p.id}/lote/${l.id}">Abrir ficha del lote</a>`;
        sheet.querySelector('[data-close]').onclick = () => (sheet.hidden = true);
      };
      map.on('click', () => { if (!sheet.hidden) sheet.hidden = true; });
      const groups = {};
      for (const p of projects) {
        const g = L.featureGroup();
        list('lot', p.id).forEach((l) => {
          const pts = JSON.parse(l.boundaryJSON || '[]'); if (pts.length < 3) return;
          L.polygon(pts, { color: '#' + (l.colorHex || '30d158'), weight: 2, fillOpacity: 0.2 })
            .on('click', (e) => { if (e.originalEvent) L.DomEvent.stop(e); openSheet(p, l); }).addTo(g);
        });
        list('tree', p.id).filter((t) => t.latitude).forEach((t) => L.circleMarker([t.latitude, t.longitude], { radius: 4, color: '#fff', weight: 1, fillColor: '#30d158', fillOpacity: 0.9 })
          .bindPopup(`<b>${esc(t.code || 'Árbol')}</b> · ${esc(p.name)}<br>DAP ${fmt(t.dbhCm, 1)} cm · H ${fmt(treeHeight(t), 1)} m<br><a href="#/p/${p.id}/e/tree/${t.id}">Abrir</a>`).addTo(g));
        if (g.getLayers().length) { g.addTo(map); groups[p.name || 'Proyecto'] = g; }
      }
      if (Object.keys(groups).length) {
        L.control.layers(null, groups, { position: 'topright', collapsed: true }).addTo(map);
        const all = L.featureGroup(Object.values(groups)); map.fitBounds(all.getBounds().pad(0.15));
      } else map.locate({ setView: true, maxZoom: 15 });
    },
  };
}

// Medir distancia y área sin proyecto (igual que en la app nativa).
export async function measureTool() {
  const v = await globalMap();
  return { ...v, title: 'Medir distancia y área', back: '#/t' };
}

