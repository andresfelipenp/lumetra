// Gemelo digital 3D del terreno (idea del reel «Inteligencia Artificial: Geología»): el lote y su entorno en 3D con
// el modelo de elevación Copernicus GLO-30 (o un DEM de dron del SIG) y la imagen Sentinel-2 encima.
//  · Reservorio: toca el cauce, pon un muro (automático o trazado) y mueve el nivel: volumen, espejo, profundidad,
//    curva cota–área–volumen, terraplén, simulación de llenado e historial del espejo de agua con Sentinel-2.
//  · Quebradas y lluvia: red de drenaje, subcuencas, índice de Melton y caudal pico SCS con lluvia manual,
//    del pronóstico de 16 días o de los últimos 3 meses (Open-Meteo).
// Terreno, imagen y lluvia quedan guardados en el teléfono: sin señal se abre lo último descargado.
import { esc, fmt, fmt0, num, toast, list, get, save, defaults, kv, nowISO, putFile, getFile, download, toCSV, dateStr } from './core.js';
import { kpi, empty, on, lineChart, barChart } from './ui.js';
import * as GM from './gemelo.js';
import { parseNpy, scenes, sceneBands, freeTrueColor } from './sat-free.js';

const lotsOf = (pid) => list('lot', pid).filter((l) => JSON.parse(l.boundaryJSON || '[]').length >= 3).sort((a, b) => String(a.name).localeCompare(String(b.name)));
const lotPts = (l) => JSON.parse(l?.boundaryJSON || '[]'); // [[lat, lon], …]
const numIn = (k, l, v, u = '', h = '') => `<label class="fld"><span>${esc(l)}</span><div class="inp"><input type="number" inputmode="decimal" step="any" data-k="${k}" value="${v}">${u ? `<span class="unit">${esc(u)}</span>` : ''}</div>${h ? `<small>${h}</small>` : ''}</label>`;
const selIn = (k, l, opts, v) => `<label class="fld"><span>${esc(l)}</span><select data-k="${k}">${opts.map(([val, lab]) => `<option value="${esc(val)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(lab)}</option>`).join('')}</select></label>`;
const val = (root, k) => root.querySelector(`[data-k="${k}"]`)?.value ?? '';
const nv = (root, k, d = 0) => { const v = num(val(root, k)); return Number.isFinite(v) && val(root, k) !== '' ? v : d; };
const hm3 = (v) => (v >= 1e6 ? fmt(v / 1e6, 2) + ' hm³' : fmt0(v) + ' m³');

// ---------------- terreno: Copernicus DEM GLO-30 por Planetary Computer (sin cuenta) ----------------
const PC = 'https://planetarycomputer.microsoft.com/api';
async function fetchT(url, opt = {}, ms = 60000, what = 'El terreno') {
  // AbortController + setTimeout (AbortSignal.timeout no existe en Safari < 16); el plazo cubre también la lectura del cuerpo
  const ac = new AbortController(); setTimeout(() => ac.abort(), ms);
  try { return await fetch(url, { ...opt, signal: ac.signal }); }
  catch (e) { throw new Error(ac.signal.aborted ? `${what} tardó más de ${Math.round(ms / 1000)} s en llegar: revisa la señal y vuelve a intentar.` : `Sin conexión: ${what.toLowerCase()} necesita señal la primera vez.`); }
}
/** Malla en grados alrededor del lote: bbox ampliado radKm por lado, celda ≥ 10 m y como mucho `max` celdas por lado. */
export function gridAround(pts, radKm, max = 260) {
  const la = pts.map((p) => p[0]), lo = pts.map((p) => p[1]), lat = (Math.min(...la) + Math.max(...la)) / 2;
  const mLon = 111320 * Math.cos(lat * Math.PI / 180), padLa = radKm * 1000 / 110574, padLo = radKm * 1000 / mLon;
  const w = Math.min(...lo) - padLo, e = Math.max(...lo) + padLo, s = Math.min(...la) - padLa, n = Math.max(...la) + padLa;
  const dxM = (e - w) * mLon, dyM = (n - s) * 110574, c = Math.max(10, dxM / max, dyM / max);
  const W = Math.max(16, Math.round(dxM / c)), H = Math.max(16, Math.round(dyM / c));
  return { w: W, h: H, ox: w, oy: n, px: (e - w) / W, py: (n - s) / H, bbox: [w, s, e, n] };
}
async function demGLO30(G) {
  const [w, s, e, n] = G.bbox;
  const r = await fetchT(`${PC}/stac/v1/search`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ collections: ['cop-dem-glo-30'], bbox: G.bbox, limit: 20 }) });
  if (!r.ok) throw new Error('Catálogo del terreno: error ' + r.status);
  const items = ((await r.json()).features || []).map((f) => f.id); if (!items.length) throw new Error('No hay modelo de elevación Copernicus para esta zona.');
  const N = G.w * G.h, Z = new Float32Array(N).fill(NaN);
  for (const id of items) {
    const q = new URLSearchParams({ collection: 'cop-dem-glo-30', item: id, assets: 'data', resampling: 'bilinear' });
    let rr = await fetchT(`${PC}/data/v1/item/bbox/${w},${s},${e},${n}/${G.w}x${G.h}.npy?${q}`);
    if (rr.status === 404) rr = await fetchT(`${PC}/data/v1/item/crop/${w},${s},${e},${n}/${G.w}x${G.h}.npy?${q}`);
    if (!rr.ok) throw new Error('Servicio del terreno: error ' + rr.status);
    const { shape, data } = parseNpy(await rr.arrayBuffer());
    if (shape.at(-1) !== G.w || shape.at(-2) !== G.h) throw new Error('Terreno: tamaño inesperado');
    const mask = shape.length === 3 && shape[0] > 1 ? data.subarray(N, 2 * N) : null;
    for (let k = 0; k < N; k++) { const v = data[k]; if ((!mask || mask[k] > 0) && Number.isFinite(v) && v > -500 && v < 9000) Z[k] = v; }
  }
  return Z;
}
/** DEM de una capa ráster del SIG (dron, GeoTIFF) remuestreado a la malla en grados (bilineal). */
async function demFromLayer(rec, G) {
  const [{ loadFile }, { readGeoTIFF }, { transform }] = await Promise.all([import('./cloud.js'), import('./sig/geotiff.js'), import('./sig/proj.js')]);
  const r = await readGeoTIFF(await (await loadFile(rec.file)).arrayBuffer()), B = r.bands[0], crs = r.crs || rec.crs || 4326, Z = new Float32Array(G.w * G.h).fill(NaN);
  for (let i = 0; i < G.h; i++) for (let j = 0; j < G.w; j++) {
    const [la, lo] = GM.llOf(G, i, j), [x, y] = crs === 4326 ? [lo, la] : transform(lo, la, 4326, crs);
    const c = (x - r.ox) / r.px - 0.5, rr = (r.oy - y) / r.py - 0.5, c0 = Math.floor(c), r0 = Math.floor(rr);
    if (c0 < 0 || r0 < 0 || c0 + 1 >= r.w || r0 + 1 >= r.h) continue;
    const fx = c - c0, fy = rr - r0, a = B[r0 * r.w + c0], b = B[r0 * r.w + c0 + 1], d = B[(r0 + 1) * r.w + c0], e = B[(r0 + 1) * r.w + c0 + 1];
    if (![a, b, d, e].every(Number.isFinite)) continue;
    Z[i * G.w + j] = a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + d * (1 - fx) * fy + e * fx * fy;
  }
  return Z;
}

/** Terreno del lote: memoria del teléfono primero; si no hay, se descarga y se guarda. */
export async function loadTerrain(l, radKm, src, { refresh = false } = {}) {
  const key = `gemelo_${l.id}_${radKm}_${src}`, meta = kv.get(key);
  if (meta && !refresh) {
    const b = await getFile(key + '.z').catch(() => null);
    if (b) return { ...meta, Z: new Float32Array(await b.arrayBuffer()), cached: true };
  }
  const pts = lotPts(l);
  let G;
  if (src === 'glo30') { G = gridAround(pts, radKm); G.Z = await demGLO30(G); G.fuente = 'Copernicus DEM GLO-30 (ESA, 30 m) · Planetary Computer'; }
  else {
    const rec = get(src); if (!rec) throw new Error('La capa del SIG ya no existe.');
    G = gridAround(pts, radKm, 300); G.Z = await demFromLayer(rec, G); G.fuente = `Capa del SIG: ${rec.name}`;
  }
  let ok = 0; for (const v of G.Z) if (Number.isFinite(v)) ok++;
  if (ok < G.w * G.h * 0.5) throw new Error(src === 'glo30' ? 'El modelo de elevación llegó incompleto para esta zona.' : 'La capa del SIG no cubre el lote y su entorno: reduce el área alrededor.');
  const { Z, ...m } = G; m.at = nowISO(); kv.set(key, m);
  await putFile(key + '.z', new Blob([Z.buffer.slice(0)], { type: 'application/octet-stream' })).catch(() => {});
  return { ...m, Z };
}
/** Imagen Sentinel-2 en color real (la de menos nubes de los últimos 6 meses) sobre la malla, guardada en el teléfono. */
async function loadImage(l, G, key, { refresh = false } = {}) {
  const k = key + '.png';
  if (!refresh) { const b = await getFile(k).catch(() => null); if (b) return b; }
  const [w, s, e, n] = G.bbox, pts = [{ lat: s, lon: w }, { lat: s, lon: e }, { lat: n, lon: e }, { lat: n, lon: w }];
  const W = Math.min(1024, G.w * 3), H = Math.max(16, Math.round(W * G.h / G.w));
  const blob = await freeTrueColor(pts, { w: W, h: H, bounds: [[s, w], [n, e]] }, Date.now() - 180 * 864e5, Date.now());
  await putFile(k, blob).catch(() => {}); return blob;
}

// ---------------- vista 3D (three.js) ----------------
async function mount3D(el, G, onPick) {
  const THREE = await import('three');
  const { OrbitControls } = await import('../lib/three/OrbitControls.js');
  const { w, h, dx, dy } = G, Wm = (w - 1) * dx, Hm = (h - 1) * dy;
  let zmin = Infinity; for (const z of G.Z) if (Number.isFinite(z) && z < zmin) zmin = z;
  const geo = new THREE.PlaneGeometry(Wm, Hm, w - 1, h - 1); geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const setEx = (ex) => { for (let k = 0; k < w * h; k++) { const z = G.Z[k]; pos.setY(k, ((Number.isFinite(z) ? z : zmin) - zmin) * ex); } pos.needsUpdate = true; geo.computeVertexNormals(); geo.computeBoundingSphere(); };
  const cv = document.createElement('canvas'); const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: tex }));
  const wcv = document.createElement('canvas'); wcv.width = w; wcv.height = h; const wtex = new THREE.CanvasTexture(wcv); wtex.colorSpace = THREE.SRGBColorSpace;
  const water = new THREE.Mesh(new THREE.PlaneGeometry(Wm, Hm), new THREE.MeshBasicMaterial({ map: wtex, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  water.geometry.rotateX(-Math.PI / 2); water.visible = false; water.renderOrder = 2;
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x0b1611);
  scene.add(mesh, water, new THREE.AmbientLight(0xffffff, 0.75)); const sun = new THREE.DirectionalLight(0xffffff, 1.1); sun.position.set(-1, 1.6, -1); scene.add(sun);
  const span = Math.max(Wm, Hm);
  const cam = new THREE.PerspectiveCamera(50, (el.clientWidth || 360) / (el.clientHeight || 320), span / 2000, span * 20);
  cam.position.set(span * 0.15, span * 0.55, span * 0.75);
  const ren = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); ren.setPixelRatio(Math.min(devicePixelRatio, 2)); ren.setSize(el.clientWidth || 360, el.clientHeight || 320);
  el.querySelector('canvas')?.remove(); el.prepend(ren.domElement);
  const ctl = new OrbitControls(cam, ren.domElement); ctl.target.set(0, 0, 0); ctl.maxPolarAngle = Math.PI * 0.49; ctl.update();
  let ex = 1.5; setEx(ex);
  const ray = new THREE.Raycaster(); let down = null;
  ren.domElement.addEventListener('pointerdown', (e) => (down = [e.clientX, e.clientY]));
  ren.domElement.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
    const r = ren.domElement.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1), cam);
    const hit = ray.intersectObject(mesh)[0]; if (!hit) return;
    const j = Math.round((hit.point.x + Wm / 2) / dx), i = Math.round((hit.point.z + Hm / 2) / dy);
    if (i >= 0 && j >= 0 && i < h && j < w) onPick?.(i, j);
  });
  let alive = true, dirty = true;
  ctl.addEventListener('change', () => (dirty = true));
  const loop = () => { if (!alive) return; if (dirty) { ren.render(scene, cam); dirty = false; } requestAnimationFrame(loop); }; loop();
  const ro = new ResizeObserver(() => { const W = el.clientWidth, H = el.clientHeight; if (!W || !H) return; cam.aspect = W / H; cam.updateProjectionMatrix(); ren.setSize(W, H); dirty = true; }); ro.observe(el);
  return {
    zmin,
    texCanvas: cv,
    // con texStorage (three ≥ r150) una textura no cambia de tamaño: si el lienzo cambió, se libera y se sube de nuevo
    refreshTex() { if (cv.width !== this._tw || cv.height !== this._th) { tex.dispose(); this._tw = cv.width; this._th = cv.height; } tex.needsUpdate = true; dirty = true; },
    setEx(v) { ex = v; setEx(ex); this.setWater(this._L, this._mask); dirty = true; },
    /** Agua: plano a la cota L recortado por la máscara (color por profundidad). */
    setWater(L, mask) {
      this._L = L; this._mask = mask;
      if (!mask || !Number.isFinite(L)) { water.visible = false; dirty = true; return; }
      const g = wcv.getContext('2d'), im = g.createImageData(w, h); let dmax = 0;
      for (let k = 0; k < w * h; k++) if (mask[k]) dmax = Math.max(dmax, L - G.Z[k]);
      for (let k = 0; k < w * h; k++) {
        if (!mask[k]) continue; const t = Math.min(1, (L - G.Z[k]) / (dmax || 1));
        // somero: cian claro → profundo: azul oscuro
        im.data[k * 4] = 90 * (1 - t) + 10 * t; im.data[k * 4 + 1] = 210 * (1 - t) + 70 * t; im.data[k * 4 + 2] = 255 * (1 - t) + 160 * t; im.data[k * 4 + 3] = 215;
      }
      g.putImageData(im, 0, 0); wtex.needsUpdate = true;
      water.position.y = (L - zmin) * ex + 0.05 * ex; water.visible = true; dirty = true;
    },
    top() { cam.position.set(0, span * 1.25, 0.001); ctl.target.set(0, 0, 0); ctl.update(); dirty = true; },
    reset() { cam.position.set(span * 0.15, span * 0.55, span * 0.75); ctl.target.set(0, 0, 0); ctl.update(); dirty = true; },
    snapshot() { ren.render(scene, cam); return ren.domElement.toDataURL('image/jpeg', 0.85); },
    destroy() { alive = false; ro.disconnect(); ctl.dispose(); geo.dispose(); tex.dispose(); wtex.dispose(); ren.dispose(); ren.forceContextLoss?.(); },
  };
}

// colores de relieve (hipsométrico) y pendiente
const HYPSO = [[0, [46, 110, 60]], [0.25, [120, 160, 80]], [0.5, [205, 190, 120]], [0.75, [170, 120, 80]], [1, [240, 240, 240]]];
const ramp = (stops, t) => { t = Math.max(0, Math.min(1, t)); for (let i = 1; i < stops.length; i++) if (t <= stops[i][0]) { const [a, ca] = stops[i - 1], [b, cb] = stops[i], f = (t - a) / (b - a || 1); return ca.map((c, k) => c + f * (cb[k] - c)); } return stops.at(-1)[1]; };
const SLOPE_CLS = [[3, [52, 199, 89], '0–3 %'], [7, [168, 224, 99], '3–7 %'], [12, [255, 214, 10], '7–12 %'], [25, [255, 159, 10], '12–25 %'], [50, [255, 69, 58], '25–50 %'], [Infinity, [140, 30, 60], '> 50 %']];
function baseCanvas(G, mode) {
  const { w, h } = G, c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'), im = g.createImageData(w, h);
  const hs = GM.hillshade(G.Z, w, h, G.dx, G.dy, 1.5), S = mode === 'pendiente' ? GM.slopePct(G.Z, w, h, G.dx, G.dy) : null;
  let lo = Infinity, hi = -Infinity; for (const z of G.Z) if (Number.isFinite(z)) { lo = Math.min(lo, z); hi = Math.max(hi, z); }
  for (let k = 0; k < w * h; k++) {
    const col = S ? SLOPE_CLS.find((x) => S[k] < x[0])[1] : ramp(HYPSO, (G.Z[k] - lo) / (hi - lo || 1)), sh = 0.45 + 0.65 * hs[k];
    im.data[k * 4] = col[0] * sh; im.data[k * 4 + 1] = col[1] * sh; im.data[k * 4 + 2] = col[2] * sh; im.data[k * 4 + 3] = 255;
  }
  g.putImageData(im, 0, 0); return c;
}

// ---------------- lluvia (Open-Meteo, horaria) ----------------
async function hourlyRain(lat, lon, which) {
  const key = `gemelo_lluvia_${which}_${lat.toFixed(2)}_${lon.toFixed(2)}`;
  const q = new URLSearchParams({ latitude: lat.toFixed(4), longitude: lon.toFixed(4), hourly: 'precipitation', timezone: 'America/Bogota', ...(which === 'pasado' ? { past_days: '92', forecast_days: '1' } : { forecast_days: '16' }) });
  try {
    let r, last;
    for (let a = 0; a < 3 && !r; a++) {
      try { r = await fetchT('https://api.open-meteo.com/v1/forecast?' + q, { cache: 'no-store' }, 25000, 'La lluvia'); if (!r.ok) { last = new Error('Open-Meteo: error ' + r.status); r = null; } }
      catch (e) { last = e; }
      if (!r && a < 2) await new Promise((ok) => setTimeout(ok, 1500 * (a + 1)));
    }
    if (!r) throw new Error('No se pudo bajar la lluvia de Open-Meteo (' + (last?.message || 'sin respuesta') + '). Usa lluvia manual o reintenta con señal.');
    const d = await r.json(), out = { t: d.hourly.time, p: d.hourly.precipitation.map((x) => x || 0), at: nowISO() }; kv.set(key, out); return out;
  } catch (e) { const c = kv.get(key); if (c) return { ...c, offline: true }; throw e; }
}
/** Eventos de lluvia: bloques separados por ≥ 6 h secas. Devuelve [{i0, i1, P, D, Imax}] de mayor a menor. */
export function rainEvents(p, gap = 6) {
  const ev = []; let cur = null, dry = 0;
  p.forEach((x, i) => {
    if (x > 0.1) { if (!cur) cur = { i0: i, i1: i, P: 0, Imax: 0 }; cur.i1 = i; cur.P += x; cur.Imax = Math.max(cur.Imax, x); dry = 0; }
    else if (cur && ++dry >= gap) { ev.push(cur); cur = null; }
  });
  if (cur) ev.push(cur);
  return ev.map((e) => ({ ...e, D: e.i1 - e.i0 + 1 })).sort((a, b) => b.P - a.P);
}

// ---------------- historial del espejo de agua (Sentinel-2, NDWI) ----------------
async function waterHistory(G, extent, curve, onStep) {
  const [w, s, e, n] = G.bbox, pts = [{ lat: s, lon: w }, { lat: s, lon: e }, { lat: n, lon: e }, { lat: n, lon: w }];
  const all = await scenes(pts, Date.now() - 730 * 864e5, Date.now(), 60, 300);
  const byMonth = new Map(); for (const sc of all) { const m = sc.date.slice(0, 7); if (!byMonth.has(m) || sc.cloud < byMonth.get(m).cloud) byMonth.set(m, sc); }
  const pick = [...byMonth.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-24);
  if (!pick.length) throw new Error('No hay imágenes Sentinel-2 de los últimos 2 años sobre el área.');
  const Gs = { w: G.w, h: G.h, bounds: [[s, w], [n, e]] }, cellA = G.dx * G.dy, nExt = extent.reduce((a, x) => a + x, 0), out = []; let fails = 0, lastErr = null;
  for (const [i, sc] of pick.entries()) {
    onStep?.(i + 1, pick.length);
    try {
      const { B, ok } = await sceneBands(sc, Gs, ['B03', 'B04', 'B08', 'SCL']);
      let wet = 0, seen = 0;
      for (let k = 0; k < extent.length; k++) { if (!extent[k] || !ok[k]) continue; seen++; const v = (B.B03[k] - B.B08[k]) / (B.B03[k] + B.B08[k]); if (v > 0) wet++; }
      if (seen < nExt * 0.7) continue; // muy nublado sobre el embalse
      const areaM2 = wet * cellA, pt = GM.curveAt(curve, 'areaM2', areaM2);
      out.push({ date: sc.date.slice(0, 10), areaM2, z: pt.z, volM3: wet ? pt.volM3 : 0, cloud: sc.cloud });
    } catch (e) { fails++; lastErr = e; /* una escena que falla no corta la serie */ }
  }
  if (fails === pick.length) throw lastErr;
  return out;
}

// ---------------- pantalla ----------------
export async function gemeloView({ pid, lid }) {
  const lots = lotsOf(pid), l = get(lid) || lots[0] || null;
  const rasters = list('gislayer', pid).filter((r) => r.type === 'raster' && r.file);
  const saved = list('gemelo', pid).filter((r) => !l || r.lotID === l.id).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  if (!l) return { title: 'Gemelo digital 3D', back: '#/b/1', html: empty(`Primero dibuja un lote con su borde (Lotes → nuevo lote). El gemelo 3D se arma alrededor del lote. <a href="#/p/${pid}/lotes">Ir a lotes</a>`) };
  const radKm = kv.get('gemelo_rad') || 1.5;
  return {
    title: 'Gemelo digital 3D', back: `#/p/${pid}/lote/${l.id}`,
    html: `<div class="panel"><div class="grid3">${selIn('lot', 'Lote', lots.map((x) => [x.id, `${x.name || 'Lote'} · ${fmt(x.areaHa, 2)} ha`]), l.id)}
${selIn('rad', 'Área alrededor del lote', [[0.3, '300 m'], [0.75, '750 m'], [1.5, '1,5 km'], [3, '3 km'], [6, '6 km']], radKm)}
${selIn('src', 'Terreno', [['glo30', 'Copernicus 30 m (automático)'], ...rasters.map((r) => [r.id, `SIG: ${r.name}`])], kv.get('gemelo_src_' + l.id) || 'glo30')}</div>
<div class="toolbar"><button class="btn primary" data-load>⛰️ Cargar terreno 3D</button><button class="btn" data-refresh>🔄 Descargar de nuevo</button></div>
<p class="muted" data-info>El terreno y la imagen se descargan una vez y quedan en el teléfono para usar sin señal.</p></div>
<div class="panel g3dp" data-wrap hidden><div class="g3d" data-3d><div class="g3d-pick" data-pick>Toca el terreno para ver la cota</div></div>
<div class="toolbar g3d-bar"><div class="seg" data-base><button data-b="sat" class="on">Satélite</button><button data-b="relieve">Relieve</button><button data-b="pendiente">Pendiente</button></div>
<label class="fld g3d-ex"><span>Exageración vertical <b data-exv>1,5×</b></span><input type="range" min="1" max="5" step="0.5" value="1.5" data-ex></label>
<button class="btn" data-top>⬇️ Vista de arriba</button><button class="btn" data-reset>↺ Vista inicial</button></div>
<p class="muted" data-legend></p>
<div class="tabs" data-tabs><button data-t="res" class="on">💧 Reservorio</button><button data-t="queb">🌊 Quebradas y lluvia</button></div>
<div data-pane="res">
<p class="muted">1) Toca en el 3D el cauce donde iría el muro (o el fondo de un vaso natural), o usa la salida del agua del lote. 2) Elige el muro. 3) Mueve el nivel.</p>
<div class="toolbar"><button class="btn" data-low>📍 Salida del agua del lote</button><span class="tag" data-seedt>Sin punto</span></div>
<div class="grid3">${selIn('dam', 'Muro', [['auto', 'Muro automático en el punto'], ['manual', 'Trazar muro (2 toques)'], ['none', 'Sin muro (vaso natural)']], 'auto')}
${numIn('hdam', 'Altura del muro', 6, 'm', 'Cota de corona = fondo + altura')}${numIn('fb', 'Borde libre', 0.8, 'm', 'Entre el agua y la corona')}
${numIn('crown', 'Ancho de corona', 3, 'm')}${numIn('talud', 'Taludes', 2.5, 'H:1V')}${numIn('etc', 'Riego: demanda', 4, 'mm/día', 'ETc ÷ eficiencia')}</div>
<div class="toolbar"><button class="btn primary" data-calc>💧 Calcular reservorio</button><button class="btn" data-dam2>✏️ Trazar muro</button><button class="btn" data-sites>🔎 Buscar el mejor sitio cerca del lote</button></div>
<div data-sitesout></div><div data-resout></div></div>
<div data-pane="queb" hidden>
<div class="grid3">${numIn('thr', 'Área mínima para un cauce', 5, 'ha', 'Menor = más quebradas')}
${selIn('cov', 'Cobertura de la cuenca', GM.CN_TABLE.map(([n], i) => [i, n]), 2)}${selIn('hsg', 'Grupo hidrológico del suelo', [[0, 'A · arenoso, infiltra mucho'], [1, 'B · franco'], [2, 'C · franco arcilloso'], [3, 'D · arcilloso o poco profundo']], 1)}
${selIn('rain', 'Lluvia', [['manual', 'Manual'], ['pronostico', 'Pronóstico 16 días (Open-Meteo)'], ['pasado', 'Últimos 3 meses (Open-Meteo)']], 'manual')}
${numIn('P', 'Lluvia del evento', 60, 'mm')}${numIn('D', 'Duración', 3, 'h')}</div>
<div class="toolbar"><button class="btn primary" data-net>🌊 Trazar quebradas y calcular</button></div>
<div data-rainout></div><div data-quebout></div></div>
<div class="toolbar"><button class="btn" data-save disabled>💾 Guardar análisis</button><button class="btn" data-img>📷 Imagen del 3D</button></div></div>
<div class="panel"><h3>Análisis guardados</h3>${saved.length ? `<div class="tblwrap"><table class="tbl"><tr><th>Fecha</th><th>Tipo</th><th>Resultado</th></tr>${saved.slice(0, 15).map((r) => `<tr><td>${dateStr(r.date)}</td><td>${r.mode === 'quebradas' ? '🌊 Quebradas' : '💧 Reservorio'}</td><td>${r.mode === 'quebradas' ? `${fmt0(r.nLinks)} quebradas · lluvia ${fmt0(r.rainMm)} mm · Qp máx ${fmt(r.qpMax, 2)} m³/s` : `${hm3(r.volM3)} a cota ${fmt(r.levelZ, 1)} m · espejo ${fmt(r.areaHa, 2)} ha${r.fillM3 ? ` · terraplén ${fmt0(r.fillM3)} m³` : ''}`}</td></tr>`).join('')}</table></div>` : '<p class="muted">Aún no hay análisis guardados de este lote.</p>'}</div>
<p class="muted">Método: terreno Copernicus GLO-30 (ESA, 2021; resolución real 30 m, remuestreado); reservorio por llenado desde el punto (nivel → celdas conectadas bajo la cota), volumen = Σ(L − z)·área de celda; terraplén por secciones trapeciales h·(b + t·h). Quebradas: relleno de depresiones (Barnes 2014), dirección D8, acumulación; índice de Melton H/√A (Wilford et al. 2004); escorrentía SCS-CN (TR-55) y caudal pico con hidrograma triangular qp = 0,208·A·Q/Tp, Tp = D/2 + 0,6·tc (Kirpich). Con 30 m sirve para prefactibilidad; para diseño use un DEM de dron (capa del SIG) y topografía de campo.</p>`,
    async mount(root) {
      // la vista 3D queda fija arriba en el teléfono: lo que se desplace a la vista no debe quedar debajo de ella
      const sticky = matchMedia('(max-width: 700px)').matches; if (sticky) document.documentElement.style.scrollPaddingTop = 'calc(42vh + 5rem)';
      const S = { G: null, v: null, base: 'sat', img: null, seed: -1, dam2: [], picking: null, res: null, net: null, sel: -1, flow: null, links: null, rain: null, tab: 'res', anim: 0 };
      const info = root.querySelector('[data-info]'), pick = root.querySelector('[data-pick]'), resOut = root.querySelector('[data-resout]'), qOut = root.querySelector('[data-quebout]');
      const lp = lotPts(l);
      on(root, '[data-k=lot]', 'change', (e, t) => { location.hash = `#/p/${pid}/gemelo/${t.value}`; });
      on(root, '[data-k=rad]', 'change', (e, t) => kv.set('gemelo_rad', +t.value));
      on(root, '[data-k=src]', 'change', (e, t) => kv.set('gemelo_src_' + l.id, t.value));

      // ---------- textura: base + cuencas + quebradas + lote + muro + punto ----------
      const toPx = (cv, lat, lon) => [(lon - S.G.ox) / (S.G.px * S.G.w) * cv.width, (S.G.oy - lat) / (S.G.py * S.G.h) * cv.height];
      const cellPx = (cv, k) => { const i = (k / S.G.w) | 0, j = k - i * S.G.w; return [(j + 0.5) / S.G.w * cv.width, (i + 0.5) / S.G.h * cv.height]; };
      const baseImg = async () => {
        if (S.base === 'sat' && S.img) return S.img;
        return baseCanvas(S.G, S.base === 'sat' ? 'relieve' : S.base);
      };
      const compose = async () => {
        if (!S.v) return; const cv = S.v.texCanvas, src = await baseImg();
        const W = Math.min(2048, Math.max(src.width, S.G.w * 4)), H = Math.round(W * S.G.h / S.G.w); if (cv.width !== W) { cv.width = W; cv.height = H; }
        const g = cv.getContext('2d'); g.imageSmoothingEnabled = true; g.drawImage(src, 0, 0, W, H);
        if (S.net && S.sel >= 0) { // subcuenca elegida
          const o = document.createElement('canvas'); o.width = S.G.w; o.height = S.G.h; const og = o.getContext('2d'), im = og.createImageData(S.G.w, S.G.h);
          const up = new Set([S.sel]); let grow = true; while (grow) { grow = false; for (const x of S.net.links) if (!up.has(x.id) && up.has(x.down)) { up.add(x.id); grow = true; } }
          for (let k = 0; k < S.net.basin.length; k++) if (up.has(S.net.basin[k])) { im.data[k * 4] = 255; im.data[k * 4 + 1] = 214; im.data[k * 4 + 2] = 10; im.data[k * 4 + 3] = 80; }
          og.putImageData(im, 0, 0); g.drawImage(o, 0, 0, W, H);
        }
        if (S.net) {
          const qmax = Math.max(1e-9, ...(S.links || []).map((x) => x.r?.qp || 0));
          for (const x of S.net.links) {
            const r = S.rByLink?.[x.id], t = r ? r.qp / qmax : 0, selG = S.sel >= 0 && S.qgroup && S.qgroup[x.id] === S.qgroup[S.sel];
            g.strokeStyle = selG ? '#ffd60a' : r ? `rgb(${Math.round(60 + 195 * t)},${Math.round(170 - 120 * t)},${Math.round(255 - 200 * t)})` : '#5ac8fa';
            g.lineWidth = (0.8 + x.order * 0.9) * W / 1000 * 2; g.lineCap = 'round'; g.beginPath();
            const c0 = cellPx(cv, x.cells[0]); g.moveTo(...c0); for (const k of x.cells.slice(1)) g.lineTo(...cellPx(cv, k));
            if (x.next >= 0) g.lineTo(...cellPx(cv, x.next)); g.stroke();
          }
        }
        g.strokeStyle = '#ffffff'; g.lineWidth = Math.max(2, W / 400); g.setLineDash([W / 120, W / 200]); g.beginPath(); lp.forEach(([la, lo], i) => (i ? g.lineTo(...toPx(cv, la, lo)) : g.moveTo(...toPx(cv, la, lo)))); g.closePath(); g.stroke(); g.setLineDash([]);
        if (S.res?.damCells?.length) { g.fillStyle = '#ff453a'; const s = Math.max(3, W / S.G.w * 1.1); for (const k of S.res.damCells) { const [x, y] = cellPx(cv, k); g.fillRect(x - s / 2, y - s / 2, s, s); } }
        for (const k of S.dam2) { const [x, y] = cellPx(cv, k); g.fillStyle = '#ff9f0a'; g.beginPath(); g.arc(x, y, W / 120, 0, 7); g.fill(); }
        if (S.seed >= 0) { const [x, y] = cellPx(cv, S.seed); g.fillStyle = '#ff453a'; g.strokeStyle = '#fff'; g.lineWidth = W / 500; g.beginPath(); g.arc(x, y, W / 100, 0, 7); g.fill(); g.stroke(); }
        S.v.refreshTex();
      };
      const legend = () => {
        root.querySelector('[data-legend]').innerHTML = S.base === 'pendiente' ? SLOPE_CLS.map(([, c, t]) => `<span class="tag" style="background:rgb(${c.join(',')});color:#000">${t}</span>`).join(' ')
          : `${esc(S.G.fuente)} · celda ${fmt(S.G.dx, 0)} × ${fmt(S.G.dy, 0)} m · ${S.G.w}×${S.G.h} · cota ${fmt0(S.zlo)}–${fmt0(S.zhi)} m${S.base === 'sat' && !S.img ? ' · sin imagen satelital (se muestra el relieve)' : ''}${S.base === 'sat' && S.imgNote ? ' · ' + S.imgNote : ''}. Línea blanca: lote.`;
      };

      // ---------- carga ----------
      const load = async (refresh = false) => {
        const radK = +val(root, 'rad') || 1.5, src = val(root, 'src') || 'glo30';
        info.textContent = refresh ? 'Descargando terreno…' : 'Abriendo terreno…';
        try {
          const T = await loadTerrain(l, radK, src, { refresh });
          const { dx, dy } = GM.cellMeters(T); S.G = { ...T, dx, dy, cellA: dx * dy };
          S.zlo = Infinity; S.zhi = -Infinity; for (const z of S.G.Z) if (Number.isFinite(z)) { S.zlo = Math.min(S.zlo, z); S.zhi = Math.max(S.zhi, z); }
          // celdas sin dato (borde del mar, huecos): cota mínima para que la malla no se rompa
          root.querySelector('[data-wrap]').hidden = false;
          S.v?.destroy(); S.v = await mount3D(root.querySelector('[data-3d]'), S.G, onPick);
          S.seed = -1; S.lm = null; S.res = null; S.net = null; S.links = null; S.rByLink = null; S.qgroup = null; S.sel = -1; S.flow = null; S.dam2 = []; resOut.innerHTML = ''; qOut.innerHTML = '';
          info.textContent = `Terreno ${T.cached ? 'guardado en el teléfono' : 'descargado y guardado'} (${dateStr(T.at)}): ${esc(S.G.fuente)}. Cargando imagen satelital…`;
          S.img = null; S.imgNote = ''; await compose(); legend();
          const key = `gemelo_${l.id}_${radK}_${src}`;
          loadImage(l, S.G, key, { refresh }).then(async (b) => { S.img = await createImageBitmap(b); S.imgNote = 'Imagen Sentinel-2 (menos nubes, últimos 6 meses)'; await compose(); legend(); info.textContent = `Listo: terreno y imagen guardados en el teléfono (${dateStr(T.at)}). Gira con un dedo, acerca con dos.`; })
            .catch((e) => { info.textContent = `Terreno listo. Sin imagen satelital (${e.message}); se muestra el relieve.`; legend(); });
          root.querySelector('[data-save]').disabled = false;
        } catch (e) { info.innerHTML = `<span class="red">${esc(e.message)}</span>`; }
      };
      on(root, '[data-load]', 'click', () => load(false));
      on(root, '[data-refresh]', 'click', () => load(true));
      on(root, '[data-base] button', 'click', async (e, t) => { root.querySelectorAll('[data-base] button').forEach((b) => b.classList.toggle('on', b === t)); S.base = t.dataset.b; await compose(); legend(); });
      on(root, '[data-ex]', 'input', (e, t) => { S.v?.setEx(+t.value); root.querySelector('[data-exv]').textContent = fmt(+t.value, 1) + '×'; });
      on(root, '[data-top]', 'click', () => S.v?.top());
      on(root, '[data-reset]', 'click', () => S.v?.reset());
      on(root, '[data-tabs] button', 'click', (e, t) => { S.tab = t.dataset.t; root.querySelectorAll('[data-tabs] button').forEach((b) => b.classList.toggle('on', b === t)); root.querySelectorAll('[data-pane]').forEach((p) => (p.hidden = p.dataset.pane !== S.tab)); });

      function onPick(i, j) {
        const k = i * S.G.w + j, [la, lo] = GM.llOf(S.G, i, j), z = S.G.Z[k];
        pick.textContent = `${la.toFixed(5)}, ${lo.toFixed(5)} · cota ${Number.isFinite(z) ? fmt(z, 1) : '—'} m`;
        if (S.picking === 'dam2') { S.dam2.push(k); if (S.dam2.length >= 2) { S.picking = null; toast('Muro trazado. Ahora toca «Calcular reservorio».'); root.querySelector('[data-k=dam]').value = 'manual'; } compose(); return; }
        if (S.tab === 'res') { S.seed = k; root.querySelector('[data-seedt]').textContent = `Punto: cota ${fmt(z, 1)} m`; compose(); }
        else if (S.net && S.links) { const lk = S.net.linkOf[k] >= 0 ? S.net.linkOf[k] : S.net.basin[k]; const y = lk >= 0 ? S.links.find((z) => z.g === S.qgroup[lk]) : null; if (y) { S.sel = y.id; compose(); qOut.querySelector(`[data-row="${y.id}"]`)?.scrollIntoView({ block: 'nearest' }); } }
      }
      on(root, '[data-low]', 'click', () => {
        // la celda del lote por donde sale más agua (mayor área aportante): ahí cruza el cauce y ahí va el muro
        if (!S.G) return toast('Primero carga el terreno');
        const lm = lotCell(), { acc } = flow(); let best = -1;
        for (let k = 0; k < lm.length; k++) if (lm[k] && Number.isFinite(S.G.Z[k]) && (best < 0 || acc[k] > acc[best] || (acc[k] === acc[best] && S.G.Z[k] < S.G.Z[best]))) best = k;
        if (best < 0) return toast('El lote es más pequeño que una celda del terreno');
        onPick((best / S.G.w) | 0, best % S.G.w);
        root.querySelector('[data-seedt]').textContent += ` · recibe ${fmt(acc[best] * S.G.cellA / 1e4, 1)} ha`;
      });
      on(root, '[data-dam2]', 'click', () => { if (!S.G) return toast('Primero carga el terreno'); S.dam2 = []; S.picking = 'dam2'; toast('Toca los dos extremos del muro en el 3D'); });

      // ---------- reservorio ----------
      const flow = () => { if (!S.flow) { const F = GM.fillDepressions(S.G.Z, S.G.w, S.G.h), dir = GM.flowD8(F, S.G.w, S.G.h, S.G.dx, S.G.dy); S.flow = { dir, acc: GM.flowAccumulation(dir, S.G.w, S.G.h).acc }; } return S.flow; };
      function autoDam(k, crest) {
        const { w, h, dx, dy, Z } = S.G, { dir, acc } = flow(), i0 = (k / w) | 0, j0 = k - i0 * w;
        const D = [[0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1]];
        const d = dir[k]; if (d < 0) throw new Error('En ese punto el agua sale del área: elige un punto más adentro.');
        // dirección del cauce promediada 4 celdas aguas arriba y 4 aguas abajo (una sola celda D8 solo da 8 rumbos)
        const upOf = (c) => { const ci = (c / w) | 0, cj = c - ci * w; let up = -1; for (const [di, dj] of D) { const i = ci + di, j = cj + dj; if (i < 0 || j < 0 || i >= h || j >= w) continue; const n = i * w + j, dn = dir[n]; if (dn >= 0 && n + D[dn][0] * w + D[dn][1] === c && (up < 0 || acc[n] > acc[up])) up = n; } return up; };
        let a0 = k, b0 = k; for (let s = 0; s < 4; s++) { const u = upOf(a0); if (u >= 0) a0 = u; const dn = dir[b0]; if (dn >= 0) { const n = b0 + D[dn][0] * w + D[dn][1]; if (n >= 0 && n < w * h) b0 = n; } }
        let f = [(((b0 / w) | 0) - ((a0 / w) | 0)) * dy, ((b0 % w) - (a0 % w)) * dx]; if (Math.hypot(...f) < 1e-6) f = [D[d][0] * dy, D[d][1] * dx];
        const fl = Math.hypot(...f), p = [-f[1] / fl, f[0] / fl]; // perpendicular en metros (fila, col)
        const walk = (sg) => { let last = [i0, j0]; for (let t = 0; t < 3000; t += Math.min(dx, dy) / 2) { const i = Math.round(i0 + sg * p[0] * t / dy), j = Math.round(j0 + sg * p[1] * t / dx); if (i < 0 || j < 0 || i >= h || j >= w) return null; last = [i, j]; if (Z[i * w + j] >= crest) return last; } return null; };
        const a = walk(1), b = walk(-1); if (!a || !b) throw new Error('El muro no cierra contra las laderas (ladera abierta o el área termina antes). Usa «Buscar el mejor sitio», baja la altura, amplía el área alrededor del lote o traza el muro a mano.');
        // vaso: la celda vecina aguas arriba con más área aportante
        const cells = GM.lineCells(w, h, a, b), inDam = new Set(cells);
        let up = upOf(k); while (up >= 0 && inDam.has(up)) up = upOf(up);
        if (up < 0) throw new Error('Ese punto no recibe agua de ningún lado (es una loma): tócalo sobre el cauce.');
        return { cells, poolSeed: up };
      }
      function calcRes() {
        if (!S.G) return toast('Primero carga el terreno'); if (S.seed < 0) return toast('Toca el cauce en el 3D o usa «Salida del agua del lote»');
        const { w, h, Z, cellA, dx, dy } = S.G, mode = val(root, 'dam'), z0 = Z[S.seed];
        let damCells = [], poolSeed = S.seed, crest = NaN, Zd = Z, dam = null;
        if (mode !== 'none') {
          crest = z0 + nv(root, 'hdam', 6);
          if (mode === 'auto') ({ cells: damCells, poolSeed } = autoDam(S.seed, crest));
          else { if (S.dam2.length < 2) throw new Error('Toca «Trazar muro» y marca los dos extremos'); const ij = (k) => [(k / w) | 0, k % w]; damCells = GM.lineCells(w, h, ij(S.dam2[0]), ij(S.dam2[1])); if (damCells.includes(poolSeed)) throw new Error('El punto del vaso quedó sobre el muro: tócalo aguas arriba'); }
          const e0 = damCells.main[0], e1 = damCells.main.at(-1), axisM = Math.hypot(((e1 / w | 0) - (e0 / w | 0)) * dy, (e1 % w - e0 % w) * dx) + Math.sqrt(dx * dy);
          dam = GM.applyDam(Z, w, damCells, crest, { crownM: nv(root, 'crown', 3), sideT: nv(root, 'talud', 2.5), cellLenM: axisM / damCells.main.length }); Zd = dam.Z;
        }
        const { m, spill } = GM.fillLevels(Zd, w, h, poolSeed);
        let zb = Infinity; for (let k = 0; k < m.length; k++) if (m[k] < spill && Zd[k] < zb) zb = Zd[k];
        if (!(spill > zb + 0.05)) throw new Error(mode === 'none' ? 'Ahí no hay un vaso natural: el agua sale sin represarse. Elige «Muro automático».' : 'El agua se va por un lado antes de llenar: sube el muro o elige otro punto.');
        const fb = mode === 'none' ? 0 : nv(root, 'fb', 0.8), top = Math.min(spill, mode === 'none' ? spill : crest - fb);
        const curve = GM.stageCurve(Zd, m, zb, spill, cellA, 40), full = GM.poolAt(Zd, m, top, cellA);
        S.res = { m, Zd, zb, spill, top, crest, curve, full, dam, damCells, poolSeed, mode, level: top };
        drawRes(); compose();
      }
      function drawRes() {
        const R = S.res, L = R.level, p = GM.poolAt(R.Zd, R.m, L, S.G.cellA), pct = R.full.volM3 > 0 ? p.volM3 / R.full.volM3 * 100 : 0;
        S.v.setWater(L, GM.poolMask(R.Zd, R.m, L));
        const etc = nv(root, 'etc', 4), haRiego = etc > 0 ? p.volM3 / (etc * 10 * 90) : 0;
        const first = !resOut.querySelector('[data-lvl]');
        const kp = `${kpi('Volumen embalsado', hm3(p.volM3), `${fmt0(pct)} % del útil`)}${kpi('Cota del agua', fmt(L, 1) + ' m', `rebose ${fmt(R.spill, 1)} m`)}${kpi('Espejo de agua', fmt(p.areaM2 / 1e4, 2) + ' ha')}${kpi('Profundidad máx.', fmt(p.depthMax, 1) + ' m', `media ${fmt(p.depthMean, 1)} m`)}
${R.dam ? `${kpi('Muro', fmt(R.dam.hMax, 1) + ' m de alto', `corona ${fmt0(R.dam.lenM)} m a cota ${fmt(R.crest, 1)}`)}${kpi('Terraplén', fmt0(R.dam.fillM3) + ' m³', `agua/tierra ${fmt(R.dam.fillM3 ? p.volM3 / R.dam.fillM3 : 0, 1)} : 1`)}` : ''}${kpi('Riego de verano', fmt(haRiego, 1) + ' ha', `90 días a ${fmt(etc, 1)} mm/día`)}`;
        if (first) {
          resOut.innerHTML = `<div class="kpis" data-rk>${kp}</div>
<label class="fld"><span>Nivel del agua</span><input type="range" data-lvl min="${R.zb}" max="${R.top}" step="${Math.max(0.01, (R.top - R.zb) / 200)}" value="${L}"></label>
<div class="toolbar"><button class="btn" data-fill="0">Vacío</button><button class="btn" data-fill="25">25 %</button><button class="btn" data-fill="50">50 %</button><button class="btn" data-fill="75">75 %</button><button class="btn" data-fill="100">Lleno</button><button class="btn primary" data-sim>▶ Simular llenado</button></div>
<h3 class="sub">Curva cota – volumen y cota – área</h3>${lineChart([{ name: 'Volumen', color: '#0a84ff', pts: R.curve.map((c) => [c.z, c.volM3 / (R.full.volM3 > 1e6 ? 1e6 : 1e3)]) }], { h: 170, yLabel: R.full.volM3 > 1e6 ? 'hm³' : 'miles de m³', xFmt: (x) => fmt(x, 0) + ' m' })}
${lineChart([{ name: 'Área', color: '#34c759', pts: R.curve.map((c) => [c.z, c.areaM2 / 1e4]) }], { h: 140, yLabel: 'ha', xFmt: (x) => fmt(x, 0) + ' m' })}
<div class="toolbar"><button class="btn" data-csv>⬇️ Curva CSV</button><button class="btn" data-hist>🛰️ Historial del espejo (Sentinel-2)</button></div><div data-histout></div>
<p class="muted">${R.mode === 'none' ? 'Vaso natural: el nivel máximo es la cota de rebose.' : `Nivel útil hasta la corona menos el borde libre (${fmt(nv(root, 'fb', 0.8), 1)} m). Si el rebose (${fmt(R.spill, 1)} m) queda bajo la corona, el agua sale por la ladera: ahí va el vertedero o hay que alargar el muro.`} Verificar el muro con un diseño geotécnico (NSR-10 título H) antes de construir.</p>`;
        } else { resOut.querySelector('[data-rk]').innerHTML = kp; resOut.querySelector('[data-lvl]').value = L; }
      }
      // búsqueda de sitios: en cada cañada cercana se prueba el muro automático y se ordena por agua guardada por m³ de tierra
      on(root, '[data-sites]', 'click', async () => {
        const out = root.querySelector('[data-sitesout]'); if (!S.G) return toast('Primero carga el terreno');
        const { w, h, Z, cellA, dx, dy } = S.G, { acc } = flow(), hd = nv(root, 'hdam', 6), fb = nv(root, 'fb', 0.8), lm = lotCell();
        let ci = 0, cj = 0, nl = 0; for (let k = 0; k < lm.length; k++) if (lm[k]) { ci += (k / w) | 0; cj += k % w; nl++; }
        if (nl) { ci /= nl; cj /= nl; } else { ci = h / 2; cj = w / 2; }
        const maxD = Math.min(1500, Math.min(w * dx, h * dy) * 0.45), cand = [];
        for (let k = 0; k < w * h; k++) { const a = acc[k] * cellA; if (a < 2e4 || a > 2e7 || !Number.isFinite(Z[k])) continue; const d = Math.hypot(((k / w | 0) - ci) * dy, (k % w - cj) * dx); if (d <= maxD) cand.push([k, d]); }
        cand.sort((a, b) => a[1] - b[1]); const tryK = cand.filter((_, i) => i % 2 === 0).slice(0, 500), found = [];
        out.innerHTML = `<p class="muted">Probando ${tryK.length} puntos de cañada a menos de ${fmt0(maxD)} m del lote…</p>`;
        for (let t = 0; t < tryK.length; t++) {
          const [k, d] = tryK[t];
          try {
            const crest = Z[k] + hd, { cells, poolSeed } = autoDam(k, crest);
            const e0 = cells.main[0], e1 = cells.main.at(-1), axisM = Math.hypot(((e1 / w | 0) - (e0 / w | 0)) * dy, (e1 % w - e0 % w) * dx) + Math.sqrt(dx * dy);
            if (axisM > 600) continue;
            const dam = GM.applyDam(Z, w, cells, crest, { crownM: nv(root, 'crown', 3), sideT: nv(root, 'talud', 2.5), cellLenM: axisM / cells.main.length });
            const { m, spill } = GM.fillLevels(dam.Z, w, h, poolSeed), top = Math.min(spill, crest - fb), p = GM.poolAt(dam.Z, m, top, cellA);
            if (p.volM3 < 500 || spill < crest - fb - 0.5) continue; // muy pequeño o el agua se va por un lado antes de llegar
            found.push({ k, d, V: p.volM3, A: p.areaM2, fill: dam.fillM3, L: dam.lenM, ratio: p.volM3 / Math.max(1, dam.fillM3), basin: acc[k] * cellA });
          } catch { /* ahí no cierra un muro */ }
          if (t % 25 === 24) { out.innerHTML = `<p class="muted">Probando sitios: ${t + 1} de ${tryK.length} · ${found.length} sirven…</p>`; await new Promise((r) => setTimeout(r, 0)); }
        }
        found.sort((a, b) => b.ratio - a.ratio);
        const best = []; for (const f of found) if (best.every((b) => Math.hypot(((b.k / w | 0) - (f.k / w | 0)) * dy, (b.k % w - f.k % w) * dx) > 150)) { best.push(f); if (best.length === 5) break; }
        S.sites = best;
        out.innerHTML = best.length ? `<h3 class="sub">Mejores sitios para un muro de ${fmt(hd, 1)} m</h3><div class="tblwrap"><table class="tbl"><tr><th></th><th>Agua</th><th>Espejo</th><th>Muro</th><th>Terraplén</th><th>Agua/tierra</th><th>Cuenca</th><th>Distancia</th></tr>${best.map((b, i) => `<tr><td><button class="btn" data-use="${i}">Usar ${i + 1}</button></td><td><b>${hm3(b.V)}</b></td><td>${fmt(b.A / 1e4, 2)} ha</td><td>${fmt0(b.L)} m</td><td>${fmt0(b.fill)} m³</td><td>${fmt(b.ratio, 1)} : 1</td><td>${fmt(b.basin / 1e4, 0)} ha</td><td>${fmt0(b.d)} m</td></tr>`).join('')}</table></div><p class="muted">Agua/tierra = m³ de agua por m³ de terraplén: más alto, más barato el reservorio. Revisa que la cuenca dé el agua para llenarlo (bloque Quebradas y lluvia).</p>`
          : `<p class="muted">Ninguna cañada cercana cierra con un muro de ${fmt(hd, 1)} m (terreno muy abierto). Prueba otra altura, amplía el área alrededor del lote o traza el muro a mano.</p>`;
      });
      on(root, '[data-use]', 'click', (e, t) => { const b = S.sites[+t.dataset.use]; root.querySelector('[data-k=dam]').value = 'auto'; onPick((b.k / S.G.w) | 0, b.k % S.G.w); root.querySelector('[data-calc]').click(); });
      on(root, '[data-calc]', 'click', () => { try { cancelAnimationFrame(S.anim); resOut.innerHTML = ''; calcRes(); root.querySelector('[data-save]').disabled = false; } catch (e) { resOut.innerHTML = `<p class="red">${esc(e.message)}</p>`; } });
      on(root, '[data-lvl]', 'input', (e, t) => { cancelAnimationFrame(S.anim); S.res.level = +t.value; drawRes(); });
      on(root, '[data-fill]', 'click', (e, t) => { cancelAnimationFrame(S.anim); const R = S.res, f = +t.dataset.fill / 100; S.res.level = f <= 0 ? R.zb : GM.curveAt(R.curve, 'volM3', R.full.volM3 * f).z; if (f >= 1) S.res.level = R.top; drawRes(); });
      on(root, '[data-sim]', 'click', () => { const R = S.res, t0 = performance.now(), T = 5000; const step = (t) => { const f = Math.min(1, (t - t0) / T); R.level = f >= 1 ? R.top : GM.curveAt(R.curve, 'volM3', R.full.volM3 * f).z; drawRes(); if (f < 1) S.anim = requestAnimationFrame(step); }; S.anim = requestAnimationFrame(step); });
      on(root, '[data-csv]', 'click', () => download(`curva_cota_volumen_${(l.name || 'lote').replace(/\W+/g, '_')}.csv`, toCSV([['cota_m', 'area_m2', 'volumen_m3'], ...S.res.curve.map((c) => [c.z.toFixed(2), Math.round(c.areaM2), Math.round(c.volM3)])]), 'text/csv'));
      on(root, '[data-hist]', 'click', async () => {
        const out = resOut.querySelector('[data-histout]'), R = S.res; out.innerHTML = '<p class="muted">Buscando imágenes Sentinel-2 de los últimos 2 años…</p>';
        try {
          const ext = GM.poolMask(R.Zd, R.m, R.spill), ser = await waterHistory(S.G, ext, R.curve, (i, n) => (out.innerHTML = `<p class="muted">Midiendo el espejo de agua: imagen ${i} de ${n}…</p>`));
          if (!ser.length) { out.innerHTML = '<p class="muted">No hubo imágenes despejadas sobre el vaso.</p>'; return; }
          const t0 = Date.parse(ser[0].date), x = (d) => (Date.parse(d) - t0) / 864e5;
          out.innerHTML = `<h3 class="sub">Agua vista por el satélite (NDWI &gt; 0 dentro del vaso)</h3>${lineChart([{ name: 'Espejo', color: '#5ac8fa', dots: true, pts: ser.map((s) => [x(s.date), s.areaM2 / 1e4]) }], { h: 150, yLabel: 'ha', xFmt: (v) => dateStr(new Date(t0 + v * 864e5).toISOString()) })}
<div class="tblwrap"><table class="tbl"><tr><th>Fecha</th><th>Espejo</th><th>Cota estimada</th><th>Volumen estimado</th></tr>${ser.map((s) => `<tr><td>${dateStr(s.date)}</td><td>${fmt(s.areaM2 / 1e4, 2)} ha</td><td>${s.areaM2 ? fmt(s.z, 1) + ' m' : '—'}</td><td>${s.areaM2 ? hm3(s.volM3) : 'seco'}</td></tr>`).join('')}</table></div>
<p class="muted">Cada fecha es la imagen con menos nubes del mes; la cota y el volumen salen de la curva cota–área. Si el muro aún no existe, la serie muestra el agua que ya hay (cauce o charcas). El DEM incluye el agua que había cuando se midió (2011–2015): en un embalse existente el volumen bajo esa lámina no se ve.</p>`;
        } catch (e) { out.innerHTML = `<p class="red">${esc(e.message)}</p>`; }
      });

      // ---------- quebradas y lluvia ----------
      const lotCell = () => { if (S.lm) return S.lm; const mask = (S.lm = new Uint8Array(S.G.w * S.G.h)); for (let i = 0; i < S.G.h; i++) for (let j = 0; j < S.G.w; j++) { const [la, lo] = GM.llOf(S.G, i, j); let c = false; for (let a = 0, b = lp.length - 1; a < lp.length; b = a++) { const p = lp[a], q = lp[b]; if ((p[0] > la) !== (q[0] > la) && lo < (q[1] - p[1]) * (la - p[0]) / (q[0] - p[0]) + p[1]) c = !c; } mask[i * S.G.w + j] = c ? 1 : 0; } return mask; };
      async function rainOf() {
        const src = val(root, 'rain'), ro = root.querySelector('[data-rainout]');
        if (src === 'manual') { ro.innerHTML = ''; return { P: nv(root, 'P', 60), D: nv(root, 'D', 3), label: 'manual' }; }
        const c = lp.reduce((a, p) => [a[0] + p[0] / lp.length, a[1] + p[1] / lp.length], [0, 0]);
        ro.innerHTML = '<p class="muted">Bajando la lluvia hora a hora (Open-Meteo)…</p>';
        let r; try { r = await hourlyRain(c[0], c[1], src); } catch (e) { ro.innerHTML = `<p class="red">${esc(e.message)}</p>`; throw e; }
        const ev = rainEvents(r.p), tot = r.p.reduce((a, b) => a + b, 0);
        const days = new Map(); r.t.forEach((t, i) => days.set(t.slice(0, 10), (days.get(t.slice(0, 10)) || 0) + r.p[i]));
        const dd = [...days].slice(src === 'pasado' ? -45 : 0, src === 'pasado' ? undefined : 16);
        if (!ev.length) { ro.innerHTML = `<p class="muted">Sin lluvia en ${src === 'pasado' ? 'los últimos 3 meses' : 'los próximos 16 días'} (total ${fmt(tot, 1)} mm).</p>`; return { P: 0, D: 1, label: 'sin lluvia' }; }
        const pickI = Math.min(ev.length - 1, Math.max(0, +(root.querySelector('[data-ev]')?.value || 0)));
        const e = ev[pickI], lab = `${dateStr(r.t[e.i0])} ${r.t[e.i0].slice(11, 16)}`;
        ro.innerHTML = `<h3 class="sub">Lluvia ${src === 'pasado' ? 'de los últimos 3 meses' : 'pronosticada (16 días)'}: ${fmt(tot, 1)} mm${r.offline ? ' · sin señal: última copia guardada' : ''}</h3>
${barChart(dd.map(([d, v]) => [d.slice(5), v, '#0a84ff']), { h: 140, fmtV: (v) => (v >= 1 ? v.toFixed(0) : '') })}
<label class="fld"><span>Evento a simular</span><select data-ev>${ev.slice(0, 8).map((x, i) => `<option value="${i}" ${i === pickI ? 'selected' : ''}>${dateStr(r.t[x.i0])} ${r.t[x.i0].slice(11, 16)} · ${fmt(x.P, 1)} mm en ${x.D} h (máx. ${fmt(x.Imax, 1)} mm/h)</option>`).join('')}</select></label>`;
        return { P: e.P, D: e.D, label: lab };
      }
      async function calcNet() {
        if (!S.G) return toast('Primero carga el terreno');
        qOut.innerHTML = '<p class="muted">Trazando la red de drenaje…</p>'; await new Promise((r) => setTimeout(r, 30));
        const thrHa = Math.max(0.5, nv(root, 'thr', 5)), thr = Math.max(4, Math.round(thrHa * 1e4 / S.G.cellA));
        S.net = GM.streamNetwork(S.G.Z, S.G.w, S.G.h, S.G.dx, S.G.dy, thr); S.sel = -1;
        const rain = await rainOf(); S.rain = rain;
        const CN = GM.CN_TABLE[+val(root, 'cov')][1][+val(root, 'hsg')], lm = lotCell();
        // una quebrada = cauce principal desde su naciente hasta donde entrega a otra mayor (o sale del área)
        const Q = GM.quebradas(S.net); S.qgroup = Q.group;
        S.links = Q.list.map((q) => { const x = q.link; return { id: x.id, g: q.id, x, lenM: q.lenM, lot: q.links.some((id) => S.net.links[id].cells.some((k) => lm[k])), r: GM.stormResponse({ Pmm: rain.P, Dh: rain.D, CN, areaM2: x.areaM2, lenM: x.lmaxM, sMean: x.sMean }) }; })
          .sort((a, b) => b.r.qp - a.r.qp || b.x.areaM2 - a.x.areaM2);
        S.rByLink = new Array(S.net.links.length); { const byG = new Map(S.links.map((y) => [y.g, y.r])); S.net.links.forEach((x) => (S.rByLink[x.id] = byG.get(Q.group[x.id]))); }
        // al lote le llega el agua de los cauces que lo cruzan
        const intoLot = S.links.filter((y) => y.lot), qmax = S.links[0]?.r.qp || 0;
        qOut.innerHTML = `<div class="kpis">${kpi('Quebradas', fmt0(S.links.length), `cauce desde ${fmt(thrHa, 1)} ha`)}${kpi('Lluvia', fmt(rain.P, 1) + ' mm', `${fmt0(rain.D)} h · ${esc(rain.label)}`)}${kpi('Escorrentía', fmt(S.links[0]?.r.Q || 0, 1) + ' mm', `CN ${CN}`)}${kpi('Caudal pico máx.', fmt(qmax, 2) + ' m³/s')}${kpi('Cauces en el lote', fmt0(intoLot.length), intoLot.length ? `Qp ${fmt(Math.max(...intoLot.map((y) => y.r.qp)), 2)} m³/s` : '')}</div>
<p class="muted">Toca una fila o una quebrada en el 3D para ver su cuenca (amarillo). Color de la quebrada: azul = poco caudal, rojo = mucho.</p>
<div class="tblwrap"><table class="tbl"><tr><th>#</th><th>Orden</th><th>Cuenca</th><th>Long.</th><th>Pend.</th><th>Melton</th><th>Tipo de crecida</th><th>tc</th><th>Qp</th><th>Volumen</th></tr>${S.links.slice(0, 25).map((y, i) => `<tr data-row="${y.id}" style="cursor:pointer"><td>Q${i + 1}${y.lot ? ' 🟩' : ''}</td><td>${y.x.order}</td><td>${fmt(y.x.areaM2 / 1e4, 1)} ha</td><td>${fmt0(y.lenM)} m</td><td>${fmt(y.x.sMean * 100, 1)} %</td><td>${fmt(y.x.melton, 2)}</td><td>${GM.meltonClass(y.x.melton)}</td><td>${fmt0(y.r.tcMin)} min</td><td><b>${fmt(y.r.qp, 2)}</b> m³/s</td><td>${fmt0(y.r.V)} m³</td></tr>`).join('')}</table></div>
<p class="muted">🟩 = cruza el lote. Melton = desnivel de la cuenca ÷ √área (km): ≥ 0,6 la quebrada puede bajar con lodo y piedras (avenida torrencial). Qp con hidrograma SCS: sirve para comparar quebradas y dimensionar pasos y zanjas en prefactibilidad; para obras use la hidrología del bloque Obra civil con la IDF del IDEAM.</p>`;
        root.querySelector('[data-save]').disabled = false;
        await compose();
      }
      on(root, '[data-net]', 'click', async () => { try { await calcNet(); } catch (e) { qOut.innerHTML = `<p class="red">${esc(e.message)}</p>`; } });
      on(root, '[data-ev]', 'change', async () => { try { await calcNet(); } catch (e) { qOut.innerHTML = `<p class="red">${esc(e.message)}</p>`; } });
      on(root, '[data-row]', 'click', (e, t) => { S.sel = +t.dataset.row; compose(); });

      // ---------- guardar e imagen ----------
      on(root, '[data-save]', 'click', async () => {
        if (!S.G) return;
        const base = { ...defaults('gemelo', pid), lotID: l.id, date: nowISO(), radKm: +val(root, 'rad'), source: S.G.fuente, cellM: Math.sqrt(S.G.cellA) };
        let r;
        if (S.tab === 'res') {
          if (!S.res) return toast('Calcula primero el reservorio');
          const R = S.res, p = GM.poolAt(R.Zd, R.m, R.level, S.G.cellA), [la, lo] = GM.llOf(S.G, (S.seed / S.G.w) | 0, S.seed % S.G.w);
          r = { ...base, mode: 'reservorio', latitude: la, longitude: lo, damMode: R.mode, crestZ: Number.isFinite(R.crest) ? R.crest : 0, spillZ: R.spill, bottomZ: R.zb, levelZ: R.level, volM3: p.volM3, fullM3: R.full.volM3, areaHa: p.areaM2 / 1e4, depthMax: p.depthMax, fillM3: R.dam?.fillM3 || 0, damH: R.dam?.hMax || 0, damLenM: R.dam?.lenM || 0,
            curveJSON: JSON.stringify(R.curve.filter((_, i) => i % 2 === 0).map((c) => [+c.z.toFixed(2), Math.round(c.areaM2), Math.round(c.volM3)])) };
        } else {
          if (!S.links) return toast('Calcula primero las quebradas');
          r = { ...base, mode: 'quebradas', nLinks: S.links.length, rainMm: S.rain.P, rainH: S.rain.D, qpMax: S.links[0]?.r.qp || 0,
            linksJSON: JSON.stringify(S.links.slice(0, 15).map((y) => ({ areaHa: +(y.x.areaM2 / 1e4).toFixed(2), lenM: Math.round(y.lenM), melton: +y.x.melton.toFixed(3), qp: +y.r.qp.toFixed(3), V: Math.round(y.r.V), lot: y.lot }))) };
        }
        await save(r); toast('Guardado. Se sube a la nube cuando haya señal.');
      });
      on(root, '[data-img]', 'click', () => { if (!S.v) return; const a = document.createElement('a'); a.href = S.v.snapshot(); a.download = `gemelo3d_${(l.name || 'lote').replace(/\W+/g, '_')}.jpg`; a.click(); });

      // si ya hay terreno guardado se abre solo
      if (kv.get(`gemelo_${l.id}_${+val(root, 'rad') || 1.5}_${val(root, 'src') || 'glo30'}`)) load(false);
      return () => { cancelAnimationFrame(S.anim); S.v?.destroy(); document.documentElement.style.scrollPaddingTop = ''; };
    },
  };
}
