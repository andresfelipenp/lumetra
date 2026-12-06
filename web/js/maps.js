// Mapas con Leaflet (satélite Esri + OpenStreetMap), medición de distancias y áreas.
import { GeoMath } from './calc.js';
import { fmt } from './core.js';

export function makeMap(el, center = [2.9273, -75.2819], zoom = 15) { // Neiva por defecto
  const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 20, maxNativeZoom: 19, attribution: 'Esri, Maxar' });
  const labels = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { maxZoom: 20, maxNativeZoom: 19 });
  const osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 20, maxNativeZoom: 19, attribution: '© OpenStreetMap' });
  const topo = L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', { maxZoom: 17, attribution: '© OpenTopoMap' });
  const map = L.map(el, { center, zoom, layers: [sat, labels], zoomControl: true, attributionControl: true });
  L.control.layers({ 'Satélite': L.layerGroup([sat, labels]), 'Calles': osm, 'Topográfico': topo }, {}, { position: 'topright' }).addTo(map);
  L.control.scale({ imperial: false }).addTo(map);
  setTimeout(() => map.invalidateSize(), 80);
  return map;
}

export function locateControl(map) {
  const C = L.Control.extend({
    onAdd() {
      const b = L.DomUtil.create('button', 'mapbtn'); b.title = 'Mi ubicación'; b.textContent = '◎';
      L.DomEvent.on(b, 'click', (e) => { L.DomEvent.stop(e); map.locate({ setView: true, maxZoom: 18, enableHighAccuracy: true }); });
      return b;
    },
  });
  new C({ position: 'topleft' }).addTo(map);
  let mk, circle;
  map.on('locationfound', (e) => {
    mk?.remove(); circle?.remove();
    circle = L.circle(e.latlng, { radius: e.accuracy, color: '#0a84ff', weight: 1, fillOpacity: 0.12 }).addTo(map);
    mk = L.circleMarker(e.latlng, { radius: 7, color: '#fff', weight: 2, fillColor: '#0a84ff', fillOpacity: 1 }).addTo(map);
  });
  map.on('locationerror', () => alert('No se obtuvo la ubicación. Revisa el permiso de ubicación del navegador.'));
}

/** Herramienta de medición: toca puntos; muestra distancia acumulada y área. */
export function measureControl(map, out) {
  let active = false, pts = [], line, poly;
  const draw = () => {
    line?.remove(); poly?.remove();
    if (pts.length >= 2) line = L.polyline(pts, { color: '#ffd60a', weight: 3, dashArray: '6 4' }).addTo(map);
    if (pts.length >= 3) poly = L.polygon(pts, { color: '#ffd60a', weight: 1, fillOpacity: 0.15 }).addTo(map);
    let d = 0; for (let i = 1; i < pts.length; i++) d += GeoMath.distance({ lat: pts[i - 1][0], lon: pts[i - 1][1] }, { lat: pts[i][0], lon: pts[i][1] });
    const a = pts.length >= 3 ? GeoMath.measure(pts.map(([lat, lon]) => ({ lat, lon }))).areaM2 : 0;
    out(active ? `Distancia: <b>${fmt(d, 1)} m</b>${a ? ` · Área: <b>${fmt(a, 0)} m²</b> (${fmt(a / 1e4, 3)} ha)` : ''} · <a href="#" data-mclear>borrar</a>` : '');
  };
  const C = L.Control.extend({
    onAdd() {
      const b = L.DomUtil.create('button', 'mapbtn'); b.title = 'Medir distancia y área'; b.textContent = '📏';
      L.DomEvent.on(b, 'click', (e) => { L.DomEvent.stop(e); active = !active; b.classList.toggle('on', active); if (!active) pts = []; draw(); });
      return b;
    },
  });
  new C({ position: 'topleft' }).addTo(map);
  map.on('click', (e) => { if (!active) return; pts.push([e.latlng.lat, e.latlng.lng]); draw(); });
  document.addEventListener('click', (e) => { if (e.target.matches('[data-mclear]')) { e.preventDefault(); pts = []; draw(); } });
  return { get active() { return active; } };
}
