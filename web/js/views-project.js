// Pantallas de proyecto: resumen, registros, lotes, protocolo de campo, consejos, importación, SIG, mapa y modelos.
import { civilItems } from './views-civil.js';
import { allowed } from './plans.js';
import { collectFix, treeCarbonOf, measurementSigma, esc, fmt, fmt0, dateStr, num, uid, toast, getGPS, takePhoto, list, get, save, saveMany, remove, defaults, kv, toCSV, parseCSV, pickFiles, shareOrDownload, download,
  pending, CROPS, crop, PROBLEM_TYPES, SEVERITY, ACTIVITY_TYPES, HARVEST_UNITS, treeHeight, fieldCrown, onChange } from './core.js';
import { EQUATIONS, ROOT_SHOOT, ROOT_SHOOT_SOURCE, CARBON_FRACTION, MANGO_RHO } from './alometria.js';
import { form, read, modal, confirmBox, kpi, card, empty, lineChart, barChart, scatter, on } from './ui.js';
import { accuracyLabel } from './gnss.js';
import { sampleSize, shuffle, relDiff, stats, powerFit, linreg, pHClass, alSat, soilNotes, rgbIndices, ndviClass, toOrigenNacional, MANNING_N, Hydraulics, GeoMath } from './calc.js';
import { evaluate, LABELS, imported, prioFrom, repeatFails } from './advisor.js';
import { weather, ndviSeries, ndviImage, uploadFile, loadFile, session, satData, statsDiagText, seriesNote } from './cloud.js';
import { geojson, ptFeature, polyFeature, kml, readPolygons, shpPoints, shpPolygons, zip } from './gis.js';
import { makeMap, locateControl, measureControl } from './maps.js';
import { clinometerDialog } from './views-tools.js';

// ---------- esquemas de formulario ----------
const SPECIES = ['Mangifera indica', 'Coffea arabica', 'Theobroma cacao', 'Persea americana', 'Citrus spp.', 'Musa AAB', 'Gliricidia sepium', 'Erythrina poeppigiana', 'Cordia alliodora', 'Otra'];
export const SCHEMA = {
  project: [{ k: 'name', l: 'Nombre' }, { k: 'location', l: 'Ubicación (finca, vereda, municipio)' }, { k: 'notes', l: 'Notas', t: 'area' }],
  tree: [
    { k: 'code', l: 'Código', h: 'El análisis en R empareja por código (ej. M001).' }, { k: 'treeNumber', l: 'Número de inventario (árbol en la hilera)', t: 'int' },
    { k: 'rowNumber', l: 'Hilera', t: 'int', h: 'Con hilera y número, Ubicación precisa → Marco de plantación da la coordenada (≈1,8 m bajo dosel).' },
    { k: 'species', l: 'Especie', list: SPECIES }, { k: 'variety', l: 'Variedad' }, { k: 'lotID', l: 'Lote', t: 'lot' },
    { k: 'plotID', l: 'Parcela permanente (carbono)', t: 'sel', o: (r) => [['', '— Ninguna (o por GPS dentro del radio) —'], ...list('cplot', r.projectID).sort((a, b) => String(a.code).localeCompare(String(b.code))).map((q) => [q.id, `${q.code || 'Parcela'}${q.stratum ? ' · ' + q.stratum : ''}`])] },
    { k: 'source', l: 'Fuente', t: 'sel', o: ['campo', 'iPhone LiDAR', 'UAV-LiDAR'] },
    { k: 'latitude', l: 'Latitud', t: 'num', u: '°' }, { k: 'longitude', l: 'Longitud', t: 'num', u: '°' },
    { k: 'gpsR95M', l: 'Error de posición (95 %)', t: 'num', u: 'm', ro: true }, { k: 'gpsMethod', l: 'Método de posición', ro: true },
    { sec: 'Mediciones de campo' },
    { k: 'dbhCm', l: 'DAP', t: 'num', u: 'cm', h: 'Si escribes fustes arriba, se calcula solo (√Σd²).' }, { k: 'dbhTapeCm', l: 'DAP con cinta (referencia)', t: 'num', u: 'cm' },
    { k: 'measureHeightM', l: 'Altura de medición del DAP', t: 'num', u: 'm' },
    { k: 'heightClinoM', l: 'Altura con clinómetro', t: 'num', u: 'm', h: 'Con el clinómetro se corrige el sesgo de copa ancha (mango): mide la base de copa.' }, { k: 'crownBaseM', l: 'Altura de la base de la copa', t: 'num', u: 'm' }, { k: 'heightM', l: 'Altura (LiDAR u otra)', t: 'num', u: 'm' },
    { k: 'crownAxisMajorM', l: 'Copa: eje mayor', t: 'num', u: 'm' }, { k: 'crownAxisMinorM', l: 'Copa: eje menor', t: 'num', u: 'm' }, { k: 'crownDiameterM', l: 'Diámetro de copa (directo)', t: 'num', u: 'm' },
    { sec: 'Muestreo y repetición (2.º operador)' },
    { k: 'inSample', l: 'En la muestra', t: 'bool' }, { k: 'repeatSelected', l: 'Elegido para la repetición (20 %)', t: 'bool' }, { k: 'quadrant', l: 'Cuadrante', t: 'sel', o: ['', 'NE', 'NO', 'SE', 'SO'] },
    { k: 'rep2DbhCm', l: 'DAP 2.º operador', t: 'num', u: 'cm' }, { k: 'rep2HeightM', l: 'Altura 2.º operador', t: 'num', u: 'm' }, { k: 'rep2CrownM', l: 'Copa 2.º operador', t: 'num', u: 'm' },
    { sec: 'Biomasa y carbono' },
    { k: 'equation', l: 'Ecuación', t: 'sel', o: Object.entries(EQUATIONS).map(([k, e]) => [k, e.label]) },
    { k: 'branchDiamCm', l: 'Diámetro medio de ramas primarias μDPB (solo Kuyah 2024)', t: 'num', u: 'cm' },
    { k: 'rsZone', l: 'Zona ecológica (R:S, IPCC 2019)', t: 'sel', o: Object.entries(ROOT_SHOOT).map(([k, z]) => [k, `${z.label} · R = ${z.R}`]) },
    { k: 'woodDensity', l: 'Densidad de madera ρ', t: 'num', u: 'g/cm³' }, { k: 'coefA', l: 'Coeficiente a', t: 'num' }, { k: 'coefB', l: 'Coeficiente b', t: 'num' },
    { k: 'rootShoot', l: 'Relación raíz:tallo (R:S)', t: 'num' }, { k: 'carbonFraction', l: 'Fracción de carbono (FC)', t: 'num' },
    { k: 'notes', l: 'Notas', t: 'area' },
  ],
  crop: [
    { k: 'crop', l: 'Cultivo', t: 'sel', o: CROPS.map((c) => c.name) }, { k: 'variety', l: 'Variedad', list: [] }, { k: 'lotID', l: 'Lote', t: 'lot' },
    { k: 'stage', l: 'Etapa fenológica', t: 'sel', o: (r) => ['', ...crop(r.crop).stages] }, { k: 'cropHeightM', l: 'Altura del cultivo', t: 'num', u: 'm' },
    { sec: 'Sanidad' },
    { k: 'problemType', l: 'Tipo de problema', t: 'sel', o: PROBLEM_TYPES }, { k: 'problemName', l: 'Problema', list: [] },
    { k: 'incidencePct', l: 'Incidencia', t: 'num', u: '%', h: 'Plantas afectadas / plantas evaluadas × 100' }, { k: 'severity', l: 'Severidad', t: 'sel', int: true, o: SEVERITY.map((s, i) => [i, s]) },
    { k: 'diagnosisConfirmed', l: 'Diagnóstico confirmado en campo', t: 'bool' },
    { sec: 'Índices RGB de la foto (no es NDVI)' },
    { k: 'canopyCoverPct', l: 'Cobertura del dosel', t: 'num', u: '%', ro: true }, { k: 'exg', l: 'ExG', t: 'num', ro: true }, { k: 'vari', l: 'VARI', t: 'num', ro: true }, { k: 'gli', l: 'GLI', t: 'num', ro: true },
    { k: 'greenIndexClass', l: 'Clase de verdor', ro: true },
    { k: 'latitude', l: 'Latitud', t: 'num', u: '°' }, { k: 'longitude', l: 'Longitud', t: 'num', u: '°' }, { k: 'notes', l: 'Notas', t: 'area' },
  ],
  activity: [
    { k: 'type', l: 'Labor', t: 'sel', o: ACTIVITY_TYPES }, { k: 'date', l: 'Fecha', t: 'date' }, { k: 'lotID', l: 'Lote', t: 'lot' }, { k: 'crop', l: 'Cultivo', t: 'sel', o: ['', ...CROPS.map((c) => c.name)] },
    { k: 'product', l: 'Producto / insumo' }, { k: 'dose', l: 'Dosis', t: 'num' }, { k: 'unit', l: 'Unidad de dosis', t: 'sel', o: ['kg/ha', 'L/ha', 'g/planta', 'cc/L', 'mm', 'bultos/ha', 'jornales'] },
    { k: 'areaHa', l: 'Área trabajada', t: 'num', u: 'ha' }, { k: 'laborHours', l: 'Mano de obra', t: 'num', u: 'h' }, { k: 'costCOP', l: 'Costo total', t: 'num', u: 'COP' },
    { k: 'yieldT', l: 'Producción (solo cosecha)', t: 'num', u: 't' }, { k: 'notes', l: 'Notas', t: 'area' },
  ],
  soil: [
    { k: 'sampleCode', l: 'Código de muestra' }, { k: 'lotID', l: 'Lote', t: 'lot' }, { k: 'date', l: 'Fecha', t: 'date' }, { k: 'depthCm', l: 'Profundidad', t: 'num', u: 'cm' },
    { k: 'latitude', l: 'Latitud', t: 'num', u: '°' }, { k: 'longitude', l: 'Longitud', t: 'num', u: '°' },
    { sec: 'Resultados de laboratorio' },
    { k: 'pH', l: 'pH (1:1 agua)', t: 'num' }, { k: 'organicMatterPct', l: 'Materia orgánica', t: 'num', u: '%' }, { k: 'pPpm', l: 'Fósforo (Bray II)', t: 'num', u: 'mg/kg' },
    { k: 'kCmol', l: 'K', t: 'num', u: 'cmol(+)/kg' }, { k: 'caCmol', l: 'Ca', t: 'num', u: 'cmol(+)/kg' }, { k: 'mgCmol', l: 'Mg', t: 'num', u: 'cmol(+)/kg' }, { k: 'alCmol', l: 'Al', t: 'num', u: 'cmol(+)/kg' },
    { k: 'cecCmol', l: 'CIC', t: 'num', u: 'cmol(+)/kg' }, { k: 'ecDsM', l: 'Conductividad eléctrica', t: 'num', u: 'dS/m' },
    { k: 'texture', l: 'Textura', t: 'sel', o: ['', 'Arenosa', 'Franco arenosa', 'Franca', 'Franco limosa', 'Franco arcillosa', 'Arcillo arenosa', 'Arcillosa', 'Limosa'] },
    { k: 'bulkDensity', l: 'Densidad aparente', t: 'num', u: 'g/cm³' }, { k: 'moisturePct', l: 'Humedad gravimétrica', t: 'num', u: '%' }, { k: 'lab', l: 'Laboratorio' }, { k: 'notes', l: 'Notas', t: 'area' },
  ],
  gcp: [
    { k: 'code', l: 'Código', h: 'Ej. GCP01, VAL01' }, { k: 'type', l: 'Tipo', t: 'sel', o: ['control', 'validación', 'base'] },
    { k: 'x', l: 'Este (X)', t: 'num', u: 'm', h: 'Coordenadas del GNSS (MAGNA-SIRGAS Origen-Nacional, EPSG 9377).' }, { k: 'y', l: 'Norte (Y)', t: 'num', u: 'm' }, { k: 'z', l: 'Altura (Z)', t: 'num', u: 'm', zero: true },
    { k: 'epsg', l: 'EPSG', t: 'int' }, { k: 'latitude', l: 'Latitud (GPS del teléfono)', t: 'num', u: '°' }, { k: 'longitude', l: 'Longitud (GPS del teléfono)', t: 'num', u: '°' }, { k: 'notes', l: 'Notas', t: 'area' },
  ],
  section: [
    { k: 'name', l: 'Nombre' }, { k: 'sectionType', l: 'Tipo', t: 'sel', o: ['Canal', 'Surco', 'Acequia', 'Drenaje', 'Quebrada', 'Otro'] }, { k: 'lotID', l: 'Lote', t: 'lot' },
    { k: 'waterDepthM', l: 'Tirante (lámina de agua)', t: 'num', u: 'm' }, { k: 'slope', l: 'Pendiente S', t: 'num', u: 'm/m' }, { k: 'manningN', l: 'n de Manning', t: 'num' },
    { k: 'latitude', l: 'Latitud', t: 'num', u: '°' }, { k: 'longitude', l: 'Longitud', t: 'num', u: '°' }, { k: 'notes', l: 'Notas', t: 'area' },
  ],
  stockpile: [
    { k: 'name', l: 'Nombre' }, { k: 'material', l: 'Material', list: ['Compost', 'Gallinaza', 'Cal', 'Arena', 'Grava', 'Suelo', 'Pulpa de café', 'Cascarilla', 'Otro'] },
    { k: 'volumeM3', l: 'Volumen', t: 'num', u: 'm³', h: 'Usa la calculadora de abajo (cono o prisma) o el LiDAR del iPhone.' }, { k: 'bulkDensity', l: 'Densidad aparente', t: 'num', u: 't/m³' },
    { k: 'massT', l: 'Masa', t: 'num', u: 't', ro: true }, { k: 'radiusM', l: 'Radio de la base', t: 'num', u: 'm' }, { k: 'maxHeightM', l: 'Altura máxima', t: 'num', u: 'm' },
    { k: 'latitude', l: 'Latitud', t: 'num', u: '°' }, { k: 'longitude', l: 'Longitud', t: 'num', u: '°' }, { k: 'notes', l: 'Notas', t: 'area' },
  ],
  harvest: [
    { k: 'date', l: 'Fecha', t: 'date' }, { k: 'lotID', l: 'Lote', t: 'lot' }, { k: 'product', l: 'Producto', list: ['Café cereza', 'Café pergamino seco', 'Cacao en baba', 'Mango', 'Aguacate', 'Plátano', 'Maíz', 'Arroz paddy', 'Frijol', 'Otro'] },
    { k: 'amount', l: 'Cantidad', t: 'num' }, { k: 'unit', l: 'Unidad', t: 'sel', o: HARVEST_UNITS.map(([u]) => u) },
    { k: 'unitKg', l: 'Peso de la unidad', t: 'num', u: 'kg', h: 'kg = 1 · arroba = 12,5 · bulto = 50 · carga = 125. La caneca varía: pésala una vez y escribe su peso.' },
    { k: 'areaM2', l: 'Área que representa', t: 'num', u: 'm²', h: 'Opcional. Con área el mapa sale en t/ha; con plantas, en kg/planta.' }, { k: 'plants', l: 'Plantas cosechadas', t: 'int' },
    { k: 'picker', l: 'Recolector / operario' }, { k: 'moisturePct', l: 'Humedad del grano', t: 'num', u: '%' },
    { k: 'latitude', l: 'Latitud', t: 'num', u: '°' }, { k: 'longitude', l: 'Longitud', t: 'num', u: '°' }, { k: 'accuracyM', l: 'Precisión GPS', t: 'num', u: 'm', ro: true }, { k: 'notes', l: 'Notas', t: 'area' },
  ],
  lot: [
    { k: 'name', l: 'Nombre' }, { k: 'code', l: 'Código' }, { k: 'group', l: 'Grupo de lotes', list: [], h: 'Ej. Finca norte, Arroz 2026-A, Cliente Pérez. Agrupa lotes para verlos y sumarlos juntos.' }, { k: 'crop', l: 'Cultivo', t: 'sel', o: CROPS.map((c) => c.name) }, { k: 'variety', l: 'Variedad' },
    { k: 'plantingDate', l: 'Fecha de siembra', t: 'date' }, { k: 'plantSpacing', l: 'Distancia de siembra', h: 'Ej. 8 x 8 m' },
    { k: 'irrigation', l: 'Riego', t: 'sel', o: ['Ninguno', 'Goteo', 'Aspersión', 'Microaspersión', 'Surcos', 'Gravedad'] }, { k: 'soilType', l: 'Suelo' },
    { k: 'baseTempC', l: 'Temperatura base (grados-día)', t: 'num', u: '°C' }, { k: 'kc', l: 'Kc del cultivo (FAO-56)', t: 'num' }, { k: 'colorHex', l: 'Color en el mapa (hex)' }, { k: 'notes', l: 'Notas', t: 'area' },
  ],
};

export const KIND_INFO = {
  tree: { title: 'Árboles y carbono', icon: '🌳', sub: (r) => `${r.code || '#' + r.treeNumber} · DAP ${fmt(r.dbhCm, 1)} cm · H ${fmt(treeHeight(r), 1)} m · CO₂ ${fmt(r.co2Kg, 1)} kg${r.source !== 'campo' ? ' · ' + r.source : ''}`, name: (r) => r.code || (r.treeNumber ? 'Árbol #' + r.treeNumber : 'Árbol') },
  crop: { title: 'Monitoreo de cultivos', icon: '🌱', sub: (r) => `${r.crop} · ${r.stage || 'sin etapa'} · ${r.problemType !== 'Ninguno' ? `${r.problemName || r.problemType} sev. ${r.severity}/5` : 'sano'} · ${dateStr(r.createdAt)}`, name: (r) => r.crop + (r.problemName ? ' · ' + r.problemName : '') },
  activity: { title: 'Labores y costos', icon: '🧑‍🌾', sub: (r) => `${dateStr(r.date)} · ${r.product || ''} · $${fmt0(r.costCOP)}`, name: (r) => r.type },
  soil: { title: 'Suelos', icon: '🧪', sub: (r) => `pH ${fmt(r.pH, 1)} (${pHClass(r.pH)}) · MO ${fmt(r.organicMatterPct, 1)} % · ${dateStr(r.date)}`, name: (r) => r.sampleCode || 'Muestra' },
  gcp: { title: 'Puntos de control (GCP)', icon: '📍', sub: (r) => `${r.type} · ${r.x ? `X ${fmt(r.x, 2)} Y ${fmt(r.y, 2)}` : 'sin GNSS'} · Z ${fmt(r.z, 2)}`, name: (r) => r.code || 'Punto' },
  section: { title: 'Canales y secciones', icon: '🌊', sub: (r) => `${r.sectionType} · Q ${fmt(r.flowLs, 1)} L/s · V ${fmt(r.velocityMs, 2)} m/s`, name: (r) => r.name || r.sectionType },
  stockpile: { title: 'Acopios', icon: '⛰️', sub: (r) => `${r.material} · ${fmt(r.volumeM3, 2)} m³ · ${fmt(r.massT, 2)} t`, name: (r) => r.name || r.material },
  harvest: { title: 'Pesajes de cosecha', icon: '⚖️', sub: (r) => `${dateStr(r.date)} · ${fmt(r.kg, 1)} kg ${esc(r.product)}${r.picker ? ' · ' + r.picker : ''}${r.latitude ? '' : ' · sin GPS'}`, name: (r) => `${fmt(r.amount, 1)} ${r.unit}${r.picker ? ' · ' + r.picker : ''}` },
  scan: { title: 'Nubes y escaneos 3D', icon: '🛰️', sub: (r) => `${r.scanKind} · ${fmt0(r.pointCount)} puntos · ${dateStr(r.createdAt)}`, name: (r) => r.name || r.fileName },
};

const P = (pid) => get(pid);
const lotName = (id) => (id ? get(id)?.name || '' : '');

// ---------- resumen del proyecto ----------
/** Funciones del proyecto: una sola lista para el tablero (web y app nativa usan la misma). */
export function projectBlocks(pid) {
  const c = (k) => list(k, pid).length, P_ = `#/p/${pid}`;
  const lots = list('lot', pid), crit = evaluate(pid).filter((a) => a.priority === 0).length;
  return [
    { n: 1, t: 'Lotes y mapa', col: 'b1', items: [
      [`${P_}/lotes`, '🗺️', 'Lotes y grupos', lots.length], [`${P_}/mapa`, '🧭', 'Mapa del proyecto'], [`${P_}/sig/mapa`, '🌐', 'SIG: capas y geoprocesos', c('gislayer')],
      [`${P_}/lotes`, '🌦️', 'Clima y NDVI'], [`${P_}/lotes`, '🟫', 'Suelo SoilGrids'],
      [`${P_}/rotacion`, '🔄', 'Rotación de cultivos', c('season')],
      [`${P_}/balance`, '💧', 'Balance hídrico y riego', c('waterbal')], [`${P_}/erosion`, '⛰️', 'Erosión y curvas de nivel', c('erosion')], [`${P_}/gemelo`, '🏔️', 'Gemelo 3D: reservorio y quebradas', c('gemelo')], [`${P_}/entorno`, '☀️', 'Sol, viento y entorno del lote', c('entorno')],
      [`${P_}/calendario`, '📅', 'Calendario agrícola'] ] },
    { n: 2, t: 'Medir en campo', col: 'b2', items: [
      [`${P_}/l/tree`, '🌳', 'Árboles y CO₂', c('tree')], [`${P_}/nativa/arbol`, '📏', 'Árbol con LiDAR', 0, 1],
      [`${P_}/nativa/acopio`, '⛰️', 'Acopio con LiDAR', c('stockpile'), 1], [`${P_}/nativa/seccion`, '🌊', 'Canal con LiDAR', c('section'), 1],
      [`${P_}/nativa/escaner`, '🧊', 'Escáner 3D', 0, 1], [`${P_}/ia`, '🤖', 'IA de enfermedades'],
      [`${P_}/notas`, '📝', 'Notas de campo', list('note', pid).filter((n) => n.status === 'abierta').length],
      [`${P_}/l/crop`, '🌱', 'Cultivo y sanidad', c('crop')], [`${P_}/l/soil`, '🧪', 'Muestras de suelo', c('soil')],
      [`${P_}/fertil`, '🌾', 'Fertilización y cal', c('fertplan')], [`${P_}/ubicacion`, '📡', 'Ubicación precisa sin RTK'],
      [`${P_}/carbono`, '🌍', 'Carbono MRV y créditos', c('cplot')], [`${P_}/tareas`, '✅', 'Tareas de campo', list('task', pid).filter((t) => ['pendiente', 'en curso', 'rechazada'].includes(t.status)).length],
      [`${P_}/voz`, '🎙️', 'Notas de voz', c('voice')], [`${P_}/formularios`, '🧾', 'Formularios propios', c('formdef')] ] },
    { n: 3, t: 'Maquinaria y cosecha', col: 'b3', items: [
      [`${P_}/recorridos`, '🚜', 'Recorridos', c('track')], ['#/monitor', '📡', 'Monitor en vivo'],
      [`${P_}/l/harvest`, '⚖️', 'Pesajes', c('harvest')], [`${P_}/rendimiento`, '🌽', 'Rendimiento'],
      [`${P_}/l/activity`, '🧑‍🌾', 'Labores y costos', c('activity')], ['#/t/calib', '🧴', 'Calibrar aspersora'],
      [`${P_}/riego`, '💧', 'Diseño de riego', c('irrdesign')], [`${P_}/eto`, '☀️', 'ET₀ FAO-56'], [`${P_}/costos`, '💰', 'Costos por lote', c('costplan')],
      [`${P_}/cosecha`, '📅', 'Fecha de cosecha'], [`${P_}/ensayos`, '🧪', 'Ensayos en franjas', c('trial')],
      [`${P_}/maquinaria`, '🛠️', 'Maquinaria y mantenimiento', c('machine')], [`${P_}/inventario`, '📦', 'Inventario de insumos', c('input')] ] },
    { n: 4, t: 'Satélite y drones', col: 'b4', items: [
      [`${P_}/sat`, '🛰️', 'Satélite e índices'], [`${P_}/historial`, '🗓️', 'Comparar fechas e historial'],
      [`${P_}/sat`, '🎯', 'Zonas de manejo'], [`${P_}/sat`, '💊', 'Dosis variable'], [`${P_}/capas`, '🧫', 'Capas suelo/EC → zonas'],
      [`${P_}/dron`, '📸', 'Fotos de dron y cámara', c('flight')], [`${P_}/piedras`, '🌡️', 'Térmica con dron', c('stone')], [`${P_}/vuelo`, '🚁', 'Plan de vuelo'],
      [`${P_}/indices3`, '🧪', 'NDVI, NDMI y NDRE + diagnóstico', c('sat3')], [`${P_}/cambios`, '🔀', 'Cambios entre fechas (ha)', c('cambio')], [`${P_}/resolucion`, '🔍', '¿Qué satélite sirve para mi lote?'],
      [`${P_}/conteo`, '🌴', 'Conteo de plantas y censo con flecha', c('plantmap')], [`${P_}/imagen`, '🔬', 'Análisis de imagen (copa, GVI, segmentar)', c('imgstat')],
      [`${P_}/l/scan`, '☁️', 'Nubes de puntos', c('scan')], ['#/visor', '🔭', 'Visor 3D'] ] },
    { n: 5, t: 'Análisis y entrega', col: 'b5', items: [
      [`${P_}/sig/mapa`, '🌐', 'SIG tipo ArcGIS', c('gislayer')], [`${P_}/sig/georef`, '📍', 'Georreferenciar foto o plano'], [`${P_}/informe`, '📋', 'Informe semanal'], [`${P_}/historial`, '📈', 'Historial y comparación'],
      [`${P_}/consejos`, '💡', 'Consejos', crit], [`${P_}/modelos`, '📈', 'Estadística'],
      [`${P_}/protocolo`, '📋', 'Protocolo tesis'], [`${P_}/l/gcp`, '📍', 'Puntos GCP', c('gcp')],
      ['#/t/co2', '🌳', 'Biomasa y CO₂'], ['#/t/muestra', '🧮', 'Tamaño de muestra'],
      [`${P_}/importar`, '📥', 'Importar resultados'], [`${P_}/sig`, '🗂️', 'Exportar a SIG'],
      [`${P_}/reporte`, '📄', 'Informe PDF con logo'], [`${P_}/excel`, '📊', 'Exportar a Excel'], [`${P_}/carbono`, '🌍', 'Proyecto de carbono'],
      [`${P_}/equipo`, '👥', 'Equipo y roles'], [`${P_}/alertas`, '🔔', 'Alertas'], [`${P_}/tareas`, '✅', 'Tareas y aprobación'] ] },
    // civil: bloque 6 (views-civil.js)
    { n: 6, t: 'Obra civil', col: 'b6', items: civilItems(pid, c) },
  ];
}

/** Herramientas de un lote (panel inferior del mapa y ficha del lote), como en OneSoil/FieldView. */
export const lotTools = (pid, lid) => [
  [`#/p/${pid}/sat/${lid}`, '🛰️', 'Satélite y zonas'], [`#/p/${pid}/lote/${lid}`, '🌦️', 'Clima y NDVI'],
  [`#/p/${pid}/suelo/${lid}`, '🟫', 'Suelo SoilGrids'], [`#/p/${pid}/notas`, '📝', 'Nota de campo con foto'], [`#/p/${pid}/clima/${lid}`, '☔', 'Lluvia y grados-día'],
  [`#/p/${pid}/comparar/${lid}`, '🗺️', 'Comparar mapas'], [`#/p/${pid}/indices3/${lid}`, '🧪', 'NDVI · NDMI · NDRE'], [`#/p/${pid}/cambios/${lid}`, '🔀', 'Cambios en ha'], [`#/p/${pid}/resolucion/${lid}`, '🔍', 'Píxeles del lote'], [`#/p/${pid}/conteo/nuevo?lote=${lid}`, '🌴', 'Contar plantas'], [`#/p/${pid}/e/crop/nuevo?lote=${lid}`, '📷', 'Sanidad con foto'],
  [`#/p/${pid}/e/soil/nuevo?lote=${lid}`, '🧪', 'Muestra de suelo'], [`#/p/${pid}/e/activity/nuevo?lote=${lid}`, '🧑‍🌾', 'Labor o aplicación'],
  [`#/p/${pid}/e/harvest/nuevo?lote=${lid}`, '⚖️', 'Pesaje'], [`#/p/${pid}/recorrido/nuevo`, '🚜', 'Recorrido'],
  [`#/p/${pid}/balance/${lid}`, '💧', '¿Cuándo regar?'], [`#/p/${pid}/erosion/${lid}`, '⛰️', 'Erosión y curvas'], [`#/p/${pid}/gemelo/${lid}`, '🏔️', 'Gemelo 3D: agua y quebradas'], [`#/p/${pid}/entorno/${lid}`, '🌗', 'Sol, sombras, viento y entorno'], [`#/p/${pid}/costos/${lid}`, '💰', 'Costos del lote'], [`#/p/${pid}/eto/${lid}`, '☀️', 'ET₀ del lote'],
  [`#/p/${pid}/reporte/lote/${lid}`, '📄', 'Informe PDF del lote'], [`#/p/${pid}/tareas`, '✅', 'Tareas'],
];

/** Acciones frecuentes a un toque (barra del tablero). */
export const quickActions = (pid) => [
  [`#/p/${pid}/e/crop/nuevo`, '📷', 'Foto de campo'], [`#/p/${pid}/e/tree/nuevo`, '🌳', 'Árbol'],
  [`#/p/${pid}/e/harvest/nuevo`, '⚖️', 'Pesaje'], [`#/p/${pid}/recorrido/nuevo`, '🚜', 'Recorrido'],
];

/** Rejilla de accesos con ícono (tablero). */
export const tiles = (items, col = '') => `<div class="tiles ${col}">${items.map(([h, i, t, n, app]) =>
  `<a class="tile${allowed(h) ? '' : ' locked'}" href="${h}"><span class="ti">${i}</span><span class="tl">${esc(t)}</span>${n ? `<span class="tn">${n > 999 ? '999+' : n}</span>` : ''}${app ? '<span class="tapp">📱</span>' : ''}${allowed(h) ? '' : '<span class="tapp">🔒</span>'}</a>`).join('')}</div>`;

export async function projectHome({ pid, dashboard = false }) {
  const p = P(pid); if (!p) return { title: 'Proyecto', html: empty('Proyecto no encontrado. Si lo creaste en otro equipo, sincroniza primero (Perfil → Nube).') };
  const trees = list('tree', pid), lots = list('lot', pid), adv = evaluate(pid);
  const co2 = trees.filter((t) => t.source !== 'UAV-LiDAR').reduce((a, t) => a + t.co2Kg, 0) / 1000;
  const area = lots.reduce((a, l) => a + l.areaHa, 0);
  const crit = adv.filter((a) => a.priority === 0);
  const nPend = pending().filter((r) => r.projectID === pid || r.id === pid).length;
  const others = list('project').filter((x) => x.id !== pid).length;
  return {
    title: dashboard ? 'Inicio' : p.name || 'Proyecto', back: dashboard ? '' : '#/proyectos',
    html: `<div class="projbar"><div><small>Proyecto activo</small><b>${esc(p.name || 'Sin nombre')}</b>${p.location ? `<small>${esc(p.location)}</small>` : ''}</div><a class="btn" href="#/proyectos">⇄ ${others ? 'Cambiar' : 'Proyectos'}</a></div>
<div class="kpis summary">${kpi('Área', fmt(area, 1) + ' ha', `${lots.length} lotes`)}${kpi('Árboles', fmt0(trees.length))}${kpi('CO₂', fmt(co2, 1) + ' t')}${kpi('Alertas', fmt0(crit.length))}${kpi('Nube', session.local ? 'local' : nPend ? '☁︎ ' + fmt0(nPend) : '✓')}</div>
${crit.length ? `<a class="alertbar" href="#/p/${pid}/consejos">⚠️ ${crit.length} alerta${crit.length > 1 ? 's' : ''}: ${esc(`${crit[0].topic}: ${crit[0].message}`.slice(0, 90))}</a>` : ''}
<div class="quick">${quickActions(pid).map(([h, i, t]) => `<a href="${h}"><span>${i}</span>${esc(t)}</a>`).join('')}</div>
${projectBlocks(pid).map((b) => `<section class="block ${b.col}"><h2><span class="bn">${b.n}</span>${b.t}</h2>${tiles(b.items)}</section>`).join('')}
<div class="btns"><button class="btn" data-edit>✎ Editar proyecto</button><button class="btn danger ghost" data-del>Eliminar</button></div>`,
    mount(root) {
      on(root, '[data-edit]', 'click', () => editDialog('project', p));
      on(root, '[data-del]', 'click', async () => { if (await confirmBox(`¿Eliminar el proyecto «${p.name}»? Sus registros quedan ocultos.`)) { await remove(p); kv.del('lastProject'); location.hash = '#/proyectos'; } });
    },
  };
}

/** Editor genérico en diálogo (proyecto). */
export function editDialog(kind, rec, after) {
  const f = SCHEMA[kind];
  modal(`<h2>${rec._new ? 'Nuevo' : 'Editar'} ${kind === 'project' ? 'proyecto' : ''}</h2><form class="frm">${form(f, rec)}</form><div class="btns"><button class="btn primary" data-ok>Guardar</button></div>`, {
    onOpen(s, close) {
      on(s, '[data-ok]', 'click', async () => { read(s, f, rec); if (kind === 'project' && !rec.name) return toast('Escribe un nombre.'); delete rec._new; await save(rec); close(); after?.(rec); });
    },
  });
}

// ---------- listas de registros ----------
export async function recordList({ pid, kind }) {
  const info = KIND_INFO[kind];
  const rows = list(kind, pid).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  const extra = kind === 'tree' ? treeSummary(rows) : kind === 'activity' ? activitySummary(rows, pid) : kind === 'soil' ? soilSummary(rows, pid) : '';
  return {
    title: info.title, back: `#/p/${pid}`,
    html: `${extra}<div class="toolbar"><input type="search" placeholder="Buscar…" data-q><button class="btn primary" data-new>＋ Nuevo</button>${kind === 'scan' ? '<button class="btn" data-up>Subir LAS/PLY</button>' : ''}<button class="btn" data-csv>CSV</button></div>
<div class="list" data-list>${rows.length ? rows.map((r) => `<a class="item" data-s="${esc((info.name(r) + ' ' + info.sub(r)).toLowerCase())}" href="#/p/${pid}/e/${kind}/${r.id}"><b>${esc(info.name(r))}</b><small>${esc(info.sub(r))}${r.lotID ? ' · ' + esc(lotName(r.lotID)) : ''}</small>${r._synced ? '' : '<i class="dot" title="Sin respaldar"></i>'}</a>`).join('') : empty('Aún no hay registros. Toca «＋ Nuevo».')}</div>`,
    mount(root) {
      on(root, '[data-q]', 'input', (e, t) => { const q = t.value.toLowerCase(); root.querySelectorAll('[data-s]').forEach((a) => (a.style.display = a.dataset.s.includes(q) ? '' : 'none')); });
      on(root, '[data-new]', 'click', () => { location.hash = `#/p/${pid}/e/${kind}/nuevo`; });
      on(root, '[data-csv]', 'click', () => {
        const keys = SCHEMA[kind] ? SCHEMA[kind].filter((f) => f.k).map((f) => f.k) : Object.keys(defaults(kind, pid));
        const extraK = kind === 'tree' ? ['agbKg', 'co2Kg'] : kind === 'soil' ? ['alSat'] : kind === 'section' ? ['areaM2', 'wettedPerimeterM', 'hydraulicRadiusM', 'flowLs', 'velocityMs'] : kind === 'stockpile' ? ['massT'] : [];
        download(`${kind}_${(P(pid).name || 'proyecto').replace(/\s+/g, '_')}.csv`, '﻿' + toCSV([['id', ...keys, ...extraK, 'lote', 'creado'], ...rows.map((r) => [r.id, ...keys.map((k) => r[k]), ...extraK.map((k) => (k === 'alSat' ? alSat(r).toFixed(1) : r[k])), lotName(r.lotID), r.createdAt])]), 'text/csv');
      });
      on(root, '[data-up]', 'click', async () => {
        const [f] = await pickFiles('.las,.ply,.laz'); if (!f) return;
        const r = defaults('scan', pid); r.name = f.name.replace(/\.[^.]+$/, ''); r.fileName = `${r.id}_${f.name}`; r.scanKind = f.name.toLowerCase().endsWith('.ply') ? 'malla' : 'nube';
        toast('Guardando archivo…');
        try { await uploadFile(r.fileName, f); toast('Archivo guardado y respaldado en la nube.'); } catch (e) { toast(e.message, 5000); }
        await save(r); location.hash = `#/visor/${r.id}`;
      });
    },
  };
}

function treeSummary(rows) {
  if (!rows.length) return '';
  const field = rows.filter((t) => t.source !== 'UAV-LiDAR'), co2 = field.reduce((a, t) => a + t.co2Kg, 0), agb = field.reduce((a, t) => a + t.agbKg, 0);
  const d = stats(field.filter((t) => t.dbhCm > 0).map((t) => t.dbhCm)), h = stats(field.map(treeHeight).filter((v) => v > 0));
  return `<div class="kpis">${kpi('Árboles', fmt0(rows.length))}${kpi('Biomasa aérea', fmt(agb / 1000, 2) + ' t')}${kpi('CO₂ eq.', fmt(co2 / 1000, 2) + ' t')}${kpi('DAP medio', fmt(d.mean, 1) + ' cm', `CV ${fmt(d.cv, 0)} %`)}${kpi('Altura media', fmt(h.mean, 1) + ' m')}</div>`;
}
function activitySummary(rows, pid) {
  if (!rows.length) return '';
  const cost = rows.reduce((a, r) => a + r.costCOP, 0), hours = rows.reduce((a, r) => a + r.laborHours, 0);
  const area = list('lot', pid).reduce((a, l) => a + l.areaHa, 0);
  const harvest = rows.filter((r) => r.type === 'Cosecha').reduce((a, r) => a + r.yieldT, 0);
  const byType = {}; rows.forEach((r) => (byType[r.type] = (byType[r.type] || 0) + r.costCOP));
  return `<div class="kpis">${kpi('Costo total', '$' + fmt0(cost))}${kpi('Costo por ha', area ? '$' + fmt0(cost / area) : '—', area ? fmt(area, 2) + ' ha' : 'dibuja los lotes')}${kpi('Mano de obra', fmt(hours, 0) + ' h', fmt(hours / 8, 1) + ' jornales')}${kpi('Producción', fmt(harvest, 2) + ' t', area && harvest ? fmt(harvest / area, 2) + ' t/ha' : '')}${harvest ? kpi('Costo por kg', '$' + fmt0(cost / (harvest * 1000))) : ''}</div>
<div class="panel"><h3>Costos por labor (COP)</h3>${barChart(Object.entries(byType).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, v / 1e6]), { fmtV: (v) => fmt(v, 2) + ' M' })}</div>`;
}
function soilSummary(rows, pid) {
  const lots = list('lot', pid).filter((l) => JSON.parse(l.boundaryJSON || '[]').length >= 3);
  const sg = lots.length ? `<p class="muted">🌍 Suelo estimado por SoilGrids (sin muestrear): ${lots.map((l) => `<a href="#/p/${pid}/suelo/${l.id}">${esc(l.name || 'Lote')}</a>`).join(' · ')}</p>` : '';
  if (!rows.length) return sg;
  const ph = stats(rows.map((r) => r.pH).filter((v) => v > 0)), mo = stats(rows.map((r) => r.organicMatterPct).filter((v) => v > 0));
  return `<div class="kpis">${kpi('Muestras', fmt0(rows.length))}${kpi('pH medio', fmt(ph.mean, 2), pHClass(ph.mean))}${kpi('MO media', fmt(mo.mean, 2) + ' %')}</div>${sg}`;
}

// ---------- editor de registro ----------
export async function recordEdit({ pid, kind, rid, lot }) {
  const isNew = rid === 'nuevo';
  const rec = isNew ? defaults(kind, pid) : structuredClone(get(rid));
  if (!rec) return { title: 'Registro', html: empty('Registro no encontrado.') };
  if (kind === 'lot') return lotDetail({ pid, rid: isNew ? null : rid });
  if (kind === 'scan') { location.hash = `#/visor/${rid}`; return { title: '', html: '' }; }
  if (isNew && kind === 'tree') { const ts = list('tree', pid); rec.treeNumber = 0; const sp = ts[0]?.species; if (sp) rec.species = sp; }
  if (isNew && kind === 'crop') { const l = (lot && get(lot)) || list('lot', pid)[0]; if (l) { rec.crop = l.crop; rec.lotID = l.id; } }
  if (isNew && lot && get(lot)) rec.lotID = lot;
  const f = SCHEMA[kind];
  const info = KIND_INFO[kind];
  const extra = {
    tree: () => `<div class="panel"><h3>Fustes (árbol bifurcado)</h3><p class="muted">Escribe el diámetro de cada fuste a 1,3 m (cm) separados por espacio. DAP equivalente = √Σd².</p><input type="text" data-stems value="${esc(JSON.parse(rec.stemsJSON || '[]').join(' '))}" placeholder="ej. 18.5 22 15"><p data-deq class="muted"></p>
      <button class="btn" data-clino>📐 Medir altura con clinómetro</button><button class="btn" data-gps>📡 Usar mi GPS</button></div><div class="panel result" data-co2></div><div data-rep></div>`,
    crop: () => `<div class="panel"><h3>Foto del cultivo</h3><div class="btns"><button class="btn" data-photo>📷 Tomar o elegir foto</button><button class="btn" data-gps>📡 Usar mi GPS</button></div><div class="photo" data-ph></div><p class="muted">Los índices RGB comparan lotes o fechas con la misma luz y altura. El iPhone y las cámaras normales no tienen banda NIR: esto no es NDVI. El diagnóstico con IA está en la app iOS.</p></div>`,
    soil: () => `<div class="panel result" data-soil></div><button class="btn" data-gps>📡 Usar mi GPS</button>`,
    section: () => `<div class="panel"><h3>Geometría</h3><div class="seg"><button class="on" data-mode="trap">Trapezoidal</button><button data-mode="prof">Perfil medido</button></div>
      <div data-trap class="grid3"><label class="fld"><span>Base b (m)</span><input type="number" step="any" data-b value="0.5"></label><label class="fld"><span>Talud z (H:V)</span><input type="number" step="any" data-z value="1"></label><label class="fld"><span>Profundidad total (m)</span><input type="number" step="any" data-d value="${rec.depthM || 0.6}"></label></div>
      <div data-prof hidden><p class="muted">Pares «distancia cota» en m por línea, de borde a borde (ej. 0 0.6 ↵ 0.4 0 ↵ 1.2 0 ↵ 1.6 0.6).</p><textarea rows="5" data-pts>${esc(JSON.parse(rec.profileJSON || '[]').map((p) => `${p.s} ${p.z}`).join('\n'))}</textarea></div>
      <p class="muted">n típicos: ${MANNING_N.map(([k, v]) => `${k} ${v}`).join(' · ')}</p></div><div class="panel result" data-hyd></div><button class="btn" data-gps>📡 Usar mi GPS</button>`,
    stockpile: () => `<div class="panel"><h3>Calculadora de volumen</h3><div class="seg"><button class="on" data-sm="cono">Cono</button><button data-sm="prisma">Prisma (pila larga)</button></div>
      <div class="grid3"><label class="fld"><span>Radio o ancho/2 (m)</span><input type="number" step="any" data-r value="${rec.radiusM || ''}"></label><label class="fld"><span>Altura (m)</span><input type="number" step="any" data-h value="${rec.maxHeightM || ''}"></label><label class="fld" data-lenw hidden><span>Largo (m)</span><input type="number" step="any" data-len></label></div>
      <button class="btn" data-calc>Calcular volumen</button><p class="muted">Cono: V = π·r²·h/3. Prisma triangular: V = (2r·h/2)·L. Para formas irregulares usa el LiDAR del iPhone.</p><button class="btn" data-gps>📡 Usar mi GPS</button></div>`,
    gcp: () => `<div class="panel"><button class="btn" data-gps>📡 Usar mi GPS</button><button class="btn" data-9377>Convertir lat/lon a EPSG 9377</button><p class="muted">La conversión sirve de referencia. Para la tesis usa las coordenadas del receptor GNSS (RTK/PPK).</p></div>`,
    activity: () => '',
    harvest: () => `<div class="panel"><div class="btns"><button class="btn" data-gps>📡 Usar mi GPS</button><a class="btn" href="#/p/${pid}/rendimiento">🗺️ Ver mapa de rendimiento</a></div><p class="muted">Sin señal no pasa nada: el pesaje queda en el teléfono y sube solo cuando haya red.</p></div>`,
  }[kind]?.() || '';
  const photos = kind === 'crop' || kind === 'scan' ? '' : `<div class="panel"><h3>📷 Fotos</h3><div class="btns"><button class="btn primary" data-addphoto>📷 Tomar foto</button></div><div class="thumbs" data-thumbs></div><p class="muted">Se guardan en el teléfono y suben a tu nube cuando hay señal.</p></div>`;
  return {
    title: isNew ? 'Nuevo · ' + info.title : info.name(rec), back: lot ? `#/p/${pid}/lote/${lot}` : `#/p/${pid}/l/${kind}`,
    html: `<form class="frm" data-f>${form(f, rec)}</form>${extra}${photos}<div class="btns sticky"><button class="btn primary" data-save>Guardar</button>${isNew ? '' : '<button class="btn danger ghost" data-del>Eliminar</button>'}</div>`,
    mount(root) {
      const F = root.querySelector('[data-f]');
      const sync = () => read(F, f, rec);
      const setVal = (k, v) => { const el = F.querySelector(`[name="${k}"]`); if (el) el.value = Number.isFinite(v) ? +v.toFixed(8) : v; };
      // GPS promediado 20 s (o RTK externo si está conectado): queda el error al 95 % en cada registro
      const gps = async (e, btn) => {
        const b = btn || root.querySelector('[data-gps]'), txt = b?.textContent;
        try {
          const g = await collectFix({ seconds: 20, onUpdate: (a, s) => { if (b) b.textContent = `📡 ${s} s · n ${a.nUsed} · ±${a.r95.toFixed(1)} m`; } });
          setVal('latitude', g.lat); setVal('longitude', g.lon); setVal('accuracyM', +g.r95.toFixed(2)); setVal('gpsR95M', +g.r95.toFixed(2)); setVal('gpsMethod', g.method);
          Object.assign(rec, { accuracyM: +g.r95.toFixed(2), gpsR95M: +g.r95.toFixed(2), gpsMethod: g.method });
          toast(accuracyLabel(g.r95, g.ext ? 'RTK' : 'GPS'), 3500);
        } catch (err) { toast(err.message, 5000); } finally { if (b) b.textContent = txt; }
      };
      on(root, '[data-gps]', 'click', gps);
      // fotos de cualquier registro
      const th = root.querySelector('[data-thumbs]');
      const showThumbs = async () => {
        if (!th) return; const names = JSON.parse(rec.photosJSON || '[]');
        th.innerHTML = names.length ? '' : '<p class="muted">Sin fotos.</p>';
        for (const n of names) { try { const b = await loadFile(n); th.insertAdjacentHTML('beforeend', `<img src="${URL.createObjectURL(b)}" alt="foto">`); } catch { th.insertAdjacentHTML('beforeend', '<span class="muted">(foto en la nube)</span>'); } }
      };
      showThumbs();
      on(root, '[data-addphoto]', 'click', async () => {
        const [file] = await takePhoto(); if (!file) return;
        const img = await createImageBitmap(file), sc = Math.min(1, 1600 / Math.max(img.width, img.height));
        const cv = document.createElement('canvas'); cv.width = Math.round(img.width * sc); cv.height = Math.round(img.height * sc); cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        const blob = await new Promise((r2) => cv.toBlob(r2, 'image/jpeg', 0.85));
        const names = JSON.parse(rec.photosJSON || '[]'), name = `${rec.id}_${names.length + 1}.jpg`;
        names.push(name); rec.photosJSON = JSON.stringify(names);
        await uploadFile(name, blob).catch((e) => toast(e.message));
        if (!isNew) { sync(); await save(rec, { silent: true }); }
        showThumbs(); toast('Foto guardada');
        if (!rec.latitude) gps();
      });
      if (isNew && kind === 'harvest') {
        const last = list('harvest', pid).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
        if (last) ['lotID', 'product', 'unit', 'unitKg', 'picker'].forEach((k) => { const el = F.querySelector(`[name="${k}"]`); if (el && last[k]) el.value = last[k]; });
        gps();
      }
      on(root, '[name="unit"]', 'change', (e, t) => { const u = HARVEST_UNITS.find(([n]) => n === t.value); if (u && u[1]) setVal('unitKg', u[1]); });
      on(root, '[data-save]', 'click', async () => {
        sync();
        if (kind === 'tree') { const st = (root.querySelector('[data-stems]').value.match(/[\d.,]+/g) || []).map(num).filter((v) => v > 0); rec.stemsJSON = JSON.stringify(st); if (!rec.code && rec.treeNumber) rec.code = 'M' + String(rec.treeNumber).padStart(3, '0'); }
        if (kind === 'section') applySection();
        if (kind === 'harvest' && !(rec.unitKg > 0)) return toast('Escribe el peso de la unidad en kg (pesa una caneca una vez).', 4500);
        await save(rec); toast('Guardado'); location.hash = `#/p/${pid}/l/${kind}`;
      });
      on(root, '[data-del]', 'click', async () => { if (await confirmBox('¿Eliminar este registro?')) { await remove(get(rec.id)); location.hash = `#/p/${pid}/l/${kind}`; } });

      if (kind === 'tree') {
        const upd = () => {
          sync(); const st = (root.querySelector('[data-stems]').value.match(/[\d.,]+/g) || []).map(num).filter((v) => v > 0);
          if (st.length) { const d = Math.sqrt(st.reduce((a, x) => a + x * x, 0)); root.querySelector('[data-deq]').textContent = `DAP equivalente = √(${st.map((x) => x + '²').join(' + ')}) = ${fmt(d, 1)} cm`; setVal('dbhCm', Math.round(d * 10) / 10); rec.dbhCm = Math.round(d * 10) / 10; }
          const t = { ...rec }; rec.stemsJSON = JSON.stringify(st);
          const H = t.heightM > 0 ? t.heightM : t.heightClinoM;
          // R:S según la zona ecológica elegida (IPCC 2019, Tabla 4.4), si el usuario cambia la zona
          if (zoneChanged && ROOT_SHOOT[t.rsZone]) { setVal('rootShoot', ROOT_SHOOT[t.rsZone].R); rec.rootShoot = t.rootShoot = ROOT_SHOOT[t.rsZone].R; } zoneChanged = false;
          const c = treeCarbonOf(t), E = EQUATIONS[t.equation] || EQUATIONS.chave2014, sh = c.shares, { sD, sH } = measurementSigma(t);
          const top = Object.entries(sh).sort((a, b) => b[1] - a[1]).filter(([, v]) => v > 0.02).map(([k, v]) => `${{ D: 'DAP', H: 'altura', rho: 'densidad ρ', modelo: 'ecuación', R: 'R:S', CF: 'FC' }[k]} ${fmt0(v * 100)} %`).join(' · ');
          root.querySelector('[data-co2]').innerHTML = `<h3>Resultado</h3><div class="kpis">${kpi('Biomasa aérea', fmt(c.agbKg, 1) + ' kg')}${kpi('CO₂ equivalente', fmt(c.co2Kg, 1) + ' kg', c.co2Kg > 0 ? `IC95 % ${fmt(c.lo95, 0)}–${fmt(c.hi95, 0)} kg (±${fmt0(c.relPct)} %)` : '')}${kpi('Copa de campo', fmt(fieldCrown(t), 2) + ' m', 'media geométrica de ejes')}</div>
            <p class="muted"><b>${esc(E.formula)}</b> con D = ${fmt(t.dbhCm, 1)} ± ${fmt(sD, 1)} cm, H = ${fmt(H, 2)} ± ${fmt(sH, 2)} m${E.needs.includes('rho') ? `, ρ = ${t.woodDensity} g/cm³` : ''}${E.needs.includes('Dbranch') ? `, μDPB = ${fmt(t.branchDiamCm, 1)} cm` : ''}. CO₂ = AGB·(1 + R)·FC·44/12 con R = ${t.rootShoot} y FC = ${t.carbonFraction}.</p>
            <p class="muted">Fuente: ${esc(E.source)} Error de la ecuación: ${esc(E.sigmaNote)}. R: ${esc(ROOT_SHOOT_SOURCE)} FC: ${esc(CARBON_FRACTION.source)} Densidad: ${esc(MANGO_RHO.source)}</p>
            ${top ? `<p class="muted">Aporte a la incertidumbre: ${top}. IC por Monte Carlo (IPCC 2006, Vol. 1, Cap. 3, Enfoque 2).</p>` : ''}`;
          const diffs = [['Altura', treeHeight(t), t.rep2HeightM], ['DAP', t.dbhCm, t.rep2DbhCm], ['Copa', fieldCrown(t), t.rep2CrownM]].map(([n, a, b]) => [n, relDiff(a, b)]).filter(([, d]) => d !== null);
          root.querySelector('[data-rep]').innerHTML = diffs.length ? `<div class="panel"><h3>Control de calidad entre operadores (±5 %)</h3>${diffs.map(([n, d]) => `<p>${n}: <b class="${d > 0.05 ? 'red' : 'green'}">${fmt(d * 100, 1)} %</b></p>`).join('')}${repeatFails(t) ? '<p class="red">Diferencia mayor a ±5 %: repite la medición.</p>' : ''}</div>` : '';
        };
        let zoneChanged = false; on(root, '[name="rsZone"]', 'change', () => { zoneChanged = true; });
        root.addEventListener('input', upd); root.addEventListener('change', upd); upd();
        on(root, '[data-clino]', 'click', () => clinometerDialog((h) => { setVal('heightClinoM', +h.toFixed(2)); upd(); }));
      }
      if (kind === 'crop') {
        const ph = root.querySelector('[data-ph]');
        const showPhoto = async () => { if (!rec.photoFile) return; try { const b = await loadFile(rec.photoFile); ph.innerHTML = `<img src="${URL.createObjectURL(b)}" alt="foto">`; } catch { ph.innerHTML = '<p class="muted">Foto no disponible en este dispositivo.</p>'; } };
        showPhoto();
        const refreshLists = () => { const c = crop(F.querySelector('[name=crop]').value); const st = F.querySelector('[name=stage]'); const cur = st.value; st.innerHTML = ['', ...c.stages].map((s) => `<option ${s === cur ? 'selected' : ''}>${esc(s)}</option>`).join(''); F.querySelector('#dl_variety').innerHTML = c.varieties.map((v) => `<option value="${esc(v)}">`).join(''); F.querySelector('#dl_problemName').innerHTML = c.problems.map((v) => `<option value="${esc(v)}">`).join(''); };
        F.querySelector('[name=crop]').addEventListener('change', refreshLists); refreshLists();
        on(root, '[data-photo]', 'click', async () => {
          const [file] = await takePhoto(); if (!file) return;
          const img = await createImageBitmap(file); const sc = Math.min(1, 320 / Math.max(img.width, img.height));
          const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(img.width * sc)); cv.height = Math.max(1, Math.round(img.height * sc));
          const cx = cv.getContext('2d'); cx.drawImage(img, 0, 0, cv.width, cv.height);
          const r = rgbIndices(cx.getImageData(0, 0, cv.width, cv.height)); cx.putImageData(r.mask, 0, 0);
          setVal('canopyCoverPct', +r.canopyCoverPct.toFixed(1)); setVal('exg', +r.exg.toFixed(3)); setVal('vari', +r.vari.toFixed(3)); setVal('gli', +r.gli.toFixed(3)); setVal('greenIndexClass', r.greenClass);
          Object.assign(rec, { canopyCoverPct: +r.canopyCoverPct.toFixed(1), exg: +r.exg.toFixed(3), vari: +r.vari.toFixed(3), gli: +r.gli.toFixed(3), greenIndexClass: r.greenClass });
          // foto reducida (máx. 1600 px) para no llenar la nube
          const s2 = Math.min(1, 1600 / Math.max(img.width, img.height)), c2 = document.createElement('canvas'); c2.width = Math.round(img.width * s2); c2.height = Math.round(img.height * s2); c2.getContext('2d').drawImage(img, 0, 0, c2.width, c2.height);
          const blob = await new Promise((r2) => c2.toBlob(r2, 'image/jpeg', 0.85));
          rec.photoFile = `${rec.id}.jpg`;
          ph.innerHTML = `<img src="${URL.createObjectURL(blob)}" alt="foto"><img src="${cv.toDataURL()}" alt="máscara de vegetación"><p class="muted">Derecha: píxeles clasificados como vegetación (verde).</p>`;
          uploadFile(rec.photoFile, blob).catch((e) => toast(e.message));
        });
      }
      if (kind === 'soil') {
        const upd = () => { sync(); const n = soilNotes(rec); root.querySelector('[data-soil]').innerHTML = `<h3>Interpretación orientativa</h3><p>pH: <b>${pHClass(rec.pH)}</b> · Saturación de Al: <b>${fmt(alSat(rec), 1)} %</b> = Al/(Ca+Mg+K+Al)·100</p>${n.length ? '<ul>' + n.map((x) => `<li>${esc(x)}</li>`).join('') + '</ul>' : '<p class="muted">Escribe los resultados del laboratorio.</p>'}<p class="muted">Rangos generales de interpretación; la recomendación de enmiendas y fertilización la da el laboratorio según el cultivo.</p>`; };
        root.addEventListener('input', upd); upd();
      }
      let mode = JSON.parse(rec.profileJSON || '[]').length >= 2 ? 'prof' : 'trap';
      function applySection() {
        sync();
        if (mode === 'prof') {
          const pts = root.querySelector('[data-pts]').value.trim().split(/\n+/).map((l) => l.trim().split(/[\s;]+/).map(num)).filter((p) => p.length >= 2).map(([s, z]) => ({ s, z })).sort((a, b) => a.s - b.s);
          rec.profileJSON = JSON.stringify(pts);
        } else {
          const b = num(root.querySelector('[data-b]').value), z = num(root.querySelector('[data-z]').value), d = num(root.querySelector('[data-d]').value);
          rec.profileJSON = JSON.stringify(b >= 0 && d > 0 ? [{ s: 0, z: d }, { s: z * d, z: 0 }, { s: z * d + b, z: 0 }, { s: 2 * z * d + b, z: d }] : []);
        }
      }
      if (kind === 'section') {
        const setMode = (m) => { mode = m; root.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === m)); root.querySelector('[data-trap]').hidden = m !== 'trap'; root.querySelector('[data-prof]').hidden = m !== 'prof'; };
        setMode(mode);
        on(root, '[data-mode]', 'click', (e, t) => { e.preventDefault(); setMode(t.dataset.mode); upd(); });
        const upd = () => {
          applySection(); const t = { ...rec }; const k = { compute: null };
          const prof = JSON.parse(t.profileJSON || '[]'); if (prof.length < 2) { root.querySelector('[data-hyd]').innerHTML = '<p class="muted">Define la geometría.</p>'; return; }
          const zs = prof.map((p) => p.z), r = Hydraulics.analyze(prof, Math.min(...zs) + t.waterDepthM);
          const R = r.wettedPerimeter > 0 ? r.area / r.wettedPerimeter : 0, Q = Hydraulics.manning(r.area, R, t.slope, t.manningN), V = r.area > 0 ? Q / r.area : 0, Fr = Hydraulics.froude(V, r.area, r.topWidth);
          void k;
          root.querySelector('[data-hyd]').innerHTML = `<h3>Resultado (Manning, SI)</h3><div class="kpis">${kpi('Caudal Q', fmt(Q * 1000, 1) + ' L/s', fmt(Q, 4) + ' m³/s')}${kpi('Velocidad', fmt(V, 2) + ' m/s')}${kpi('Área mojada', fmt(r.area, 4) + ' m²')}${kpi('Radio hidráulico', fmt(R, 4) + ' m')}${kpi('Froude', fmt(Fr, 2), Fr < 1 ? 'subcrítico' : 'supercrítico')}</div>
            <p class="muted">Q = (1/n)·A·R^(2/3)·S^(1/2). ${V > 0 && V < 0.3 ? 'Velocidad baja: riesgo de sedimentación.' : V > 1.5 ? 'Velocidad alta: riesgo de erosión en canal de tierra.' : ''}</p>${profileSVG(prof, Math.min(...zs) + t.waterDepthM)}`;
        };
        root.addEventListener('input', upd); upd();
      }
      if (kind === 'stockpile') {
        let sm = 'cono';
        on(root, '[data-sm]', 'click', (e, t) => { e.preventDefault(); sm = t.dataset.sm; root.querySelectorAll('[data-sm]').forEach((b) => b.classList.toggle('on', b === t)); root.querySelector('[data-lenw]').hidden = sm !== 'prisma'; });
        on(root, '[data-calc]', 'click', (e) => {
          e.preventDefault(); const r = num(root.querySelector('[data-r]').value), h = num(root.querySelector('[data-h]').value), L2 = num(root.querySelector('[data-len]').value);
          const V = sm === 'cono' ? Math.PI * r * r * h / 3 : r * h * L2; setVal('volumeM3', +V.toFixed(3)); setVal('radiusM', r); setVal('maxHeightM', h);
          sync(); setVal('massT', +(rec.volumeM3 * rec.bulkDensity).toFixed(3)); toast(`V = ${fmt(V, 3)} m³`);
        });
      }
      if (kind === 'gcp') on(root, '[data-9377]', 'click', () => { sync(); if (!rec.latitude) return toast('Primero toma el GPS o escribe lat/lon.'); const c = toOrigenNacional(rec.latitude, rec.longitude); setVal('x', +c.x.toFixed(3)); setVal('y', +c.y.toFixed(3)); toast('Convertido a MAGNA-SIRGAS Origen-Nacional'); });
    },
  };
}

function profileSVG(p, wl) {
  const xs = p.map((q) => q.s), zs = p.map((q) => q.z), x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs, wl);
  const W = 600, H = 180, pad = 20, X = (x) => pad + (x - x0) / (x1 - x0 || 1) * (W - 2 * pad), Y = (z) => pad + (1 - (z - z0) / (z1 - z0 || 1)) * (H - 2 * pad);
  return `<svg class="chart" viewBox="0 0 ${W} ${H}"><rect x="${pad}" y="${Y(wl)}" width="${W - 2 * pad}" height="${H - pad - Y(wl)}" fill="#0a84ff33"/><polyline fill="none" stroke="#c8a165" stroke-width="3" points="${p.map((q) => `${X(q.s)},${Y(q.z)}`).join(' ')}"/><line x1="${pad}" x2="${W - pad}" y1="${Y(wl)}" y2="${Y(wl)}" stroke="#0a84ff" stroke-dasharray="5 3"/></svg>`;
}

// ---------- lotes ----------
/** Nombres de grupo de lotes usados en el proyecto (orden alfabético). */
export const lotGroups = (pid) => [...new Set(list('lot', pid).map((l) => (l.group || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));

export async function lotsList({ pid }) {
  const lots = list('lot', pid).sort((a, b) => a.name.localeCompare(b.name));
  const groups = lotGroups(pid), SIN = 'Sin grupo';
  const byG = new Map(); lots.forEach((l) => { const g = (l.group || '').trim() || SIN; if (!byG.has(g)) byG.set(g, []); byG.get(g).push(l); });
  const order = [...groups, ...(byG.has(SIN) ? [SIN] : [])];
  const item = (l) => `<a class="item" href="#/p/${pid}/lote/${l.id}"><b><i class="sw" style="background:#${esc(l.colorHex)}"></i>${esc(l.name || 'Lote')}</b><small>${esc(l.crop)} ${esc(l.variety)} · ${fmt(l.areaHa, 3)} ha · perímetro ${fmt0(l.perimeterM)} m</small></a>`;
  const sum = (ls) => { const ha = ls.reduce((a, l) => a + (+l.areaHa || 0), 0), crops = [...new Set(ls.map((l) => l.crop).filter(Boolean))]; return `${ls.length} lote${ls.length === 1 ? '' : 's'} · ${fmt(ha, 2)} ha${crops.length ? ' · ' + esc(crops.join(', ')) : ''}`; };
  const body = !lots.length ? empty('Dibuja tu primer lote sobre la imagen satelital o camina su borde con el GPS.')
    : groups.length ? order.map((g) => `<section class="lotgrp" data-grp="${esc(g)}"><h3>📁 ${esc(g)} <small class="muted">${sum(byG.get(g))}</small></h3><div class="list">${byG.get(g).map(item).join('')}</div></section>`).join('')
    : `<div class="list">${lots.map(item).join('')}</div><p class="muted">Consejo: en cada lote, escribe un «Grupo de lotes» (finca, temporada o cliente) para verlos y sumarlos juntos.</p>`;
  return {
    title: 'Lotes', back: `#/p/${pid}`,
    html: `<div class="map" data-map style="height:300px"></div><div class="toolbar"><button class="btn primary" data-new>＋ Dibujar lote</button><button class="btn" data-imp>Importar KML/GeoJSON</button></div>
${groups.length ? `<div class="chips" data-gf><button class="chip on" data-g="">Todos · ${fmt(lots.reduce((a, l) => a + (+l.areaHa || 0), 0), 2)} ha</button>${order.map((g) => `<button class="chip" data-g="${esc(g)}">${esc(g)}</button>`).join('')}</div>` : ''}
<div data-lots>${body}</div>`,
    mount(root) {
      const map = makeMap(root.querySelector('[data-map]')); locateControl(map);
      const g = L.featureGroup().addTo(map), polys = [];
      lots.forEach((l) => { const pts = JSON.parse(l.boundaryJSON || '[]'); if (pts.length >= 3) { const p = L.polygon(pts, { color: '#' + l.colorHex, weight: 2, fillOpacity: 0.25 }).bindTooltip(l.name, { permanent: true, direction: 'center', className: 'lbl' }).on('click', () => (location.hash = `#/p/${pid}/lote/${l.id}`)).addTo(g); polys.push({ p, grp: (l.group || '').trim() || SIN }); } });
      if (g.getLayers().length) map.fitBounds(g.getBounds().pad(0.2)); else map.locate({ setView: true, maxZoom: 16 });
      on(root, '[data-g]', 'click', (e, b) => {
        const sel = b.dataset.g; root.querySelectorAll('[data-g]').forEach((x) => x.classList.toggle('on', x === b));
        root.querySelectorAll('[data-grp]').forEach((s) => (s.hidden = !!sel && s.dataset.grp !== sel));
        g.clearLayers(); polys.filter((x) => !sel || x.grp === sel).forEach((x) => x.p.addTo(g));
        if (g.getLayers().length) map.fitBounds(g.getBounds().pad(0.2));
      });
      on(root, '[data-new]', 'click', () => (location.hash = `#/p/${pid}/lote/nuevo`));
      on(root, '[data-imp]', 'click', async () => {
        const [f] = await pickFiles('.kml,.geojson,.json'); if (!f) return;
        try {
          const polys = readPolygons(await f.text()); if (!polys.length) return toast('No encontré polígonos en el archivo.');
          const recs = polys.map((p, i) => { const l = defaults('lot', pid); l.name = p.name || `Lote ${i + 1}`; l.boundaryJSON = JSON.stringify(p.pts.map((q) => [q.lat, q.lon])); return l; });
          await saveMany(recs); toast(`Importados ${recs.length} lotes`);
        } catch (e) { toast('Archivo no válido: ' + e.message); }
      });
    },
  };
}

export async function lotDetail({ pid, rid }) {
  const isNew = !rid || rid === 'nuevo';
  const l = isNew ? defaults('lot', pid) : structuredClone(get(rid));
  if (!l) return { title: 'Lote', html: empty('Lote no encontrado.') };
  let pts = JSON.parse(l.boundaryJSON || '[]');
  const acts = isNew ? [] : list('activity', pid).filter((a) => a.lotID === l.id);
  const cost = acts.reduce((a, x) => a + x.costCOP, 0), harvest = acts.filter((a) => a.type === 'Cosecha').reduce((a, x) => a + x.yieldT, 0);
  return {
    title: isNew ? 'Nuevo lote' : l.name || 'Lote', back: `#/p/${pid}/lotes`,
    html: `<div class="map tall" data-map></div>
<div class="toolbar"><button class="btn" data-draw>✏️ Dibujar tocando</button><button class="btn" data-walk>🚶 Agregar mi posición</button><button class="btn" data-undo>↶ Deshacer</button><button class="btn" data-clear>Borrar borde</button></div>
<div class="toolbar"><button class="btn" data-auto>🪄 Detectar borde con satélite</button><select data-autotol title="Sensibilidad"><option value="0.05">Estricta</option><option value="0.08" selected>Normal</option><option value="0.12">Amplia</option></select></div>
<p class="muted" data-area></p>
${isNew ? '' : `<section class="block b1"><h2>Herramientas del lote</h2>${tiles(lotTools(pid, l.id))}</section>`}
<div class="tabs"><button class="on" data-t="datos">Datos</button><button data-t="clima">Clima y riego</button><button data-t="ndvi">NDVI satelital</button><button data-t="eco">Economía</button></div>
<section data-p="datos"><form class="frm" data-f>${form(SCHEMA.lot.map((f) => (f.k === 'group' ? { ...f, list: lotGroups(pid) } : f)), l)}</form><div class="btns sticky"><button class="btn primary" data-save>Guardar lote</button>${isNew ? '' : '<button class="btn" data-sharelot>🔗 Compartir lote</button><button class="btn danger ghost" data-del>Eliminar</button>'}</div></section>
<section data-p="clima" hidden>${isNew ? '' : `<div class="toolbar"><a class="btn primary" href="#/p/${pid}/clima/${l.id}">🌦️ Lluvia próximas 4 h, acumulados desde la siembra y grados-día</a></div>`}<div data-w>${isNew ? empty('Guarda el lote para ver el clima.') : '<p class="muted">Cargando clima…</p>'}</div></section>
<section data-p="ndvi" hidden><p class="muted">NDVI de Sentinel-2 L2A (10 m) con nubes y sombras filtradas (capa SCL). Solo fechas con ≥ 60 % de píxeles despejados. Gratis y sin cuenta (Microsoft Planetary Computer); si conectas Copernicus en Perfil → Conexiones se usa esa. Al abrir esta pestaña se cargan solos el mapa y la serie.</p><div class="btns"><button class="btn" data-ndvi>Serie de NDVI (12 meses)</button><button class="btn" data-ndvimg>Mapa NDVI reciente</button><label class="row check"><input type="checkbox" data-ndcon> <span>NDVI contrastado (realza diferencias dentro del lote)</span></label>${isNew ? '' : `<a class="btn primary" href="#/p/${pid}/sat/${l.id}">🛰️ Más índices, zonas y dosis variable</a>`}${isNew ? '' : `<a class="btn" href="#/p/${pid}/suelo/${l.id}">🌍 Suelo del lote (SoilGrids)</a>`}</div><div data-ndm></div><div data-nd></div></section>
<section data-p="eco" hidden><div class="kpis">${kpi('Costos registrados', '$' + fmt0(cost))}${kpi('Costo por ha', l.areaHa ? '$' + fmt0(cost / l.areaHa) : '—')}${kpi('Producción', fmt(harvest, 2) + ' t', l.areaHa && harvest ? fmt(harvest / l.areaHa, 2) + ' t/ha' : '')}${kpi('Labores', fmt0(acts.length))}</div>
<div class="list">${acts.sort((a, b) => b.date.localeCompare(a.date)).map((a) => `<a class="item" href="#/p/${pid}/e/activity/${a.id}"><b>${esc(a.type)}</b><small>${dateStr(a.date)} · ${esc(a.product)} · $${fmt0(a.costCOP)}</small></a>`).join('') || empty('Registra labores en «Labores y costos» y asígnalas a este lote.')}</div></section>`,
    mount(root) {
      const map = makeMap(root.querySelector('[data-map]')); locateControl(map); measureControl(map, (h) => (root.querySelector('[data-area]').innerHTML = h || areaTxt()));
      let drawing = isNew, poly, marks = L.layerGroup().addTo(map), ndviLayer;
      const areaTxt = () => { if (pts.length < 3) return drawing ? 'Toca el mapa en cada esquina del lote (mínimo 3 puntos).' : ''; const m = GeoMath.measure(pts.map(([lat, lon]) => ({ lat, lon }))); return `Área: <b>${fmt(m.areaM2 / 1e4, 4)} ha</b> (${fmt0(m.areaM2)} m²) · Perímetro: <b>${fmt(m.perimeterM, 1)} m</b> · ${pts.length} vértices`; };
      const draw = () => {
        poly?.remove(); marks.clearLayers();
        if (pts.length >= 2) poly = L.polygon(pts, { color: '#' + (l.colorHex || '2E9E4F'), weight: 2, fillOpacity: 0.25 }).addTo(map);
        pts.forEach((p, i) => L.circleMarker(p, { radius: 5, color: '#fff', weight: 2, fillColor: '#ffd60a', fillOpacity: 1 }).bindTooltip(String(i + 1)).addTo(marks));
        root.querySelector('[data-area]').innerHTML = areaTxt();
        root.querySelector('[data-draw]').classList.toggle('on', drawing);
      };
      draw();
      if (pts.length >= 3) map.fitBounds(L.latLngBounds(pts).pad(0.3)); else map.locate({ setView: true, maxZoom: 17 });
      let autoMode = false, autoBusy = false;
      map.on('click', (e) => {
        if (autoMode) { autoMode = false; root.querySelector('[data-auto]').classList.remove('on'); autoBoundary(e.latlng.lat, e.latlng.lng); return; }
        if (!drawing) return; pts.push([+e.latlng.lat.toFixed(7), +e.latlng.lng.toFixed(7)]); draw();
      });
      on(root, '[data-auto]', 'click', (e, b) => { if (autoBusy) return; autoMode = !autoMode; b.classList.toggle('on', autoMode); if (autoMode) { drawing = false; draw(); root.querySelector('[data-area]').innerHTML = '🪄 Toca un punto <b>dentro</b> del lote, en una parte representativa del cultivo.'; } else root.querySelector('[data-area]').innerHTML = areaTxt(); });
      // Detección automática del borde (tipo OneSoil): NDVI de Sentinel-2 de los últimos 60 días alrededor del punto tocado
      async function autoBoundary(lat, lon) {
        const st = root.querySelector('[data-area]'); autoBusy = true;
        st.innerHTML = '⏳ Descargando 3 imágenes Sentinel-2 de los últimos 120 días alrededor del punto (10–60 s)…';
        try {
          const B = await import('./boundary.js');
          const G = await B.fetchStack(satData, lat, lon);
          const r = B.detectBoundary(G, lat, lon, { tol: +root.querySelector('[data-autotol]').value });
          if (pts.length >= 3 && !(await confirmBox('¿Reemplazar el borde dibujado por el detectado?', 'Reemplazar'))) { st.innerHTML = areaTxt(); return; }
          pts = r.pts; drawing = false; draw(); map.fitBounds(L.latLngBounds(pts).pad(0.3));
          st.innerHTML = `${areaTxt()}<br>🪄 Borde detectado con el NDVI de Sentinel-2 en ${r.dates} fecha${r.dates === 1 ? '' : 's'}${G.dates?.length ? ' (' + G.dates.map((d) => dateStr(d)).join(', ') + ')' : ''}. Píxel de 10 m: el borde puede correrse ±10 m. ${r.touchesEdge ? '<b>La zona llega al límite de la imagen (1,2 km): el lote puede ser más grande; revísalo.</b> ' : ''}Ajusta con «Dibujar tocando» o «Deshacer» y luego <b>Guardar lote</b>. Si tomó lotes vecinos, usa sensibilidad «Estricta»; si quedó corto, «Amplia».`;
        } catch (e) { st.innerHTML = `<span class="red">⚠️ No se pudo detectar el borde: ${esc(e.message)}</span>`; }
        finally { autoBusy = false; }
      }
      on(root, '[data-draw]', 'click', () => { drawing = !drawing; draw(); });
      on(root, '[data-undo]', 'click', () => { pts.pop(); draw(); });
      on(root, '[data-clear]', 'click', async () => { if (await confirmBox('¿Borrar el borde del lote?', 'Borrar')) { pts = []; drawing = true; draw(); } });
      on(root, '[data-walk]', 'click', async () => { toast('Buscando GPS…'); try { const g = await getGPS(); pts.push([+g.lat.toFixed(7), +g.lon.toFixed(7)]); draw(); map.panTo([g.lat, g.lon]); toast(`Vértice ${pts.length} · ±${g.acc.toFixed(0)} m`); } catch (e) { toast(e.message); } });
      on(root, '[data-t]', 'click', (e, t) => { root.querySelectorAll('[data-t]').forEach((b) => b.classList.toggle('on', b === t)); root.querySelectorAll('[data-p]').forEach((s) => (s.hidden = s.dataset.p !== t.dataset.t)); if (t.dataset.t === 'clima' && !isNew) loadWeather(); if (t.dataset.t === 'ndvi' && !isNew && pts.length >= 3 && !ndviLoaded) { ndviLoaded = true; loadNdviMap().then(() => loadNdviSeries()); } });
      const F = root.querySelector('[data-f]');
      F.querySelector('[name=crop]').addEventListener('change', (e) => { const c = crop(e.target.value); F.querySelector('[name=kc]').value = c.kc; F.querySelector('[name=baseTempC]').value = c.tb; });
      on(root, '[data-save]', 'click', async () => {
        read(F, SCHEMA.lot, l); if (!l.name) return toast('Escribe el nombre del lote.');
        if (pts.length && pts.length < 3) return toast('El borde necesita al menos 3 vértices.');
        l.boundaryJSON = JSON.stringify(pts); await save(l); toast(`Lote guardado · ${fmt(l.areaHa, 3)} ha`); location.hash = `#/p/${pid}/lote/${l.id}`;
      });
      on(root, '[data-sharelot]', 'click', async () => (await import('./views-agro.js')).shareLot(l.id));
      on(root, '[data-del]', 'click', async () => { if (await confirmBox('¿Eliminar este lote?')) { await remove(get(l.id)); location.hash = `#/p/${pid}/lotes`; } });
      const poly2 = () => pts.map(([lat, lon]) => ({ lat, lon }));
      let ndviLoaded = false;
      on(root, '[data-ndvi]', 'click', () => loadNdviSeries());
      on(root, '[data-ndvimg]', 'click', () => loadNdviMap());
      on(root, '[data-ndcon]', 'change', () => loadNdviMap());
      async function loadNdviSeries() {
        const out = root.querySelector('[data-nd]'); if (pts.length < 3) return toast('Dibuja el lote primero.'); out.innerHTML = '<p class="muted">⏳ Consultando Sentinel-2: buscando fechas despejadas de los últimos 12 meses (10–40 s)…</p>';
        try {
          const s = await ndviSeries(poly2()); if (!s.length) { out.innerHTML = empty(s.diag ? statsDiagText(s.diag) : 'No hubo fechas despejadas en el periodo.'); return; }
          const last = s.at(-1);
          out.innerHTML = `${seriesNote(s) ? `<p class="muted">${esc(seriesNote(s))}</p>` : ''}<div class="kpis">${kpi('NDVI más reciente', fmt(last.mean, 2), dateStr(last.date))}${kpi('Estado', ndviClass(last.mean))}${kpi('Fechas útiles', fmt0(s.length))}</div>${lineChart([{ name: 'media', color: '#30d158', dots: true, pts: s.map((x) => [Date.parse(x.date), x.mean]) }, { name: 'mín', color: '#ff9f0a66', pts: s.map((x) => [Date.parse(x.date), x.min]) }, { name: 'máx', color: '#0a84ff66', pts: s.map((x) => [Date.parse(x.date), x.max]) }], { yLabel: 'NDVI', xFmt: (x) => new Date(x).toLocaleDateString('es-CO', { month: 'short', year: '2-digit' }), yMin: 0, yMax: 1 })}
            <table class="tbl"><tr><th>Fecha</th><th>Media</th><th>Mín</th><th>Máx</th><th>Desv.</th><th>% despejado</th></tr>${s.slice().reverse().map((x) => `<tr><td>${dateStr(x.date)}</td><td>${fmt(x.mean, 3)}</td><td>${fmt(x.min, 2)}</td><td>${fmt(x.max, 2)}</td><td>${fmt(x.std, 3)}</td><td>${fmt0(x.validPct)}</td></tr>`).join('')}</table>`;
        } catch (e) { out.innerHTML = `<p class="red">⚠️ No se pudo cargar la serie NDVI: ${esc(e.message)}</p><button class="btn" data-ndvi>Reintentar</button>`; }
      }
      async function loadNdviMap() {
        const out = root.querySelector('[data-ndm]'); if (pts.length < 3) return toast('Dibuja el lote primero.'); out.innerHTML = '<p class="muted">⏳ Descargando la imagen Sentinel-2 más despejada de los últimos 45 días…</p>';
        const contrast = root.querySelector('[data-ndcon]')?.checked;
        try { const r = await ndviImage(poly2(), 45, { contrast }); ndviLayer?.remove(); ndviLayer = L.imageOverlay(URL.createObjectURL(r.blob), r.bounds, { opacity: 0.85 }).addTo(map); map.fitBounds(r.bounds); out.innerHTML = `<div class="kpis">${kpi('NDVI medio del mapa', fmt(r.mean ?? NaN, 2), r.date ? dateStr(r.date) : '')}${r.min != null ? kpi('Mín – máx', `${fmt(r.min, 2)} – ${fmt(r.max, 2)}`) : ''}${r.n ? kpi('Píxeles de 10 m', fmt0(r.n)) : ''}</div><p class="muted">${r.contrast ? `NDVI contrastado: la escala va de ${fmt(r.lo, 2)} (café) a ${fmt(r.hi, 2)} (verde oscuro) para resaltar diferencias dentro del lote.` : 'NDVI absoluto: café suelo desnudo · amarillo escaso · verde oscuro denso · gris nube.'} Imagen sobre el mapa de arriba.</p>`; window.scrollTo({ top: 0, behavior: 'smooth' }); }
        catch (e) { out.innerHTML = `<p class="red">⚠️ No se pudo cargar el mapa NDVI: ${esc(e.message)}</p><button class="btn" data-ndvimg>Reintentar</button>`; }
      }
      let wLoaded = false;
      async function loadWeather() {
        if (wLoaded) return; wLoaded = true;
        const out = root.querySelector('[data-w]'); const lat = l.centerLat || pts[0]?.[0], lon = l.centerLon || pts[0]?.[1];
        if (!lat) { out.innerHTML = empty('Dibuja el lote para ubicar el clima.'); return; }
        try {
          const w = await weather(lat, lon);
          const bal = (n) => { const d = w.past.slice(-n); const rain = d.reduce((a, x) => a + x.rain, 0), et0 = d.reduce((a, x) => a + x.et0, 0); return { rain, et0, etc: et0 * l.kc, b: rain - et0 * l.kc }; };
          const b7 = bal(7), b30 = bal(30);
          let gdd = null; if (l.plantingDate) { const st = l.plantingDate.slice(0, 10); const ds = w.past.filter((x) => x.date >= st); gdd = { v: ds.reduce((a, x) => a + Math.max(0, (x.tmax + x.tmin) / 2 - l.baseTempC), 0), n: ds.length, trunc: !w.past.length || st < w.past[0].date }; }
          const next = w.hours.find((h) => h.sprayOK && h.time > Date.now());
          const hh = (t) => new Date(t).toLocaleString('es-CO', { weekday: 'short', hour: 'numeric' });
          out.innerHTML = `<div class="kpis">${kpi('Próxima ventana de aspersión', next ? hh(next.time) : 'ninguna en 48 h', 'viento 3–15 km/h, T < 30 °C, HR ≥ 50 %, sin lluvia')}${kpi('Balance 7 días', fmt(b7.b, 1) + ' mm', `lluvia ${fmt(b7.rain, 1)} − ETc ${fmt(b7.etc, 1)}`)}${kpi('Balance 30 días', fmt(b30.b, 1) + ' mm', `lluvia ${fmt(b30.rain, 0)} − ETc ${fmt(b30.etc, 0)}`)}${gdd ? kpi('Grados-día desde siembra', fmt0(gdd.v) + ' °C·d', `${gdd.n} días, Tb ${l.baseTempC} °C${gdd.trunc ? ' · solo últimos 92 días' : ''}`) : ''}</div>
            <p class="muted">ETc = Kc·ET₀ (FAO-56, ET₀ de Open-Meteo, Kc = ${l.kc}). Balance negativo = déficit hídrico: lámina a reponer ≈ |balance| / eficiencia del riego${l.irrigation !== 'Ninguno' ? ` (${l.irrigation}: ${l.irrigation === 'Goteo' ? '90' : l.irrigation.includes('spersión') ? '75' : '60'} %)` : ''}.${b7.b < 0 && l.irrigation !== 'Ninguno' ? ` Esta semana: <b>${fmt(-b7.b / (l.irrigation === 'Goteo' ? 0.9 : l.irrigation.includes('spersión') ? 0.75 : 0.6), 1)} mm</b> ≈ <b>${fmt0(-b7.b / (l.irrigation === 'Goteo' ? 0.9 : l.irrigation.includes('spersión') ? 0.75 : 0.6) * 10 * l.areaHa)} m³</b> en el lote.` : ''}</p>
            <h3>Pronóstico 7 días</h3><table class="tbl"><tr><th>Día</th><th>Máx</th><th>Mín</th><th>Lluvia</th><th>ET₀</th></tr>${w.forecast.map((d) => `<tr><td>${new Date(d.date + 'T12:00').toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric' })}</td><td>${fmt(d.tmax, 0)} °C</td><td>${fmt(d.tmin, 0)} °C</td><td>${fmt(d.rain, 1)} mm</td><td>${fmt(d.et0, 1)} mm</td></tr>`).join('')}</table>
            <h3>Próximas 48 horas</h3><div class="hours">${w.hours.map((h) => `<div class="${h.sprayOK ? 'ok' : ''}"><b>${new Date(h.time).toLocaleTimeString('es-CO', { hour: 'numeric' })}</b><span>${fmt(h.temp, 0)}°</span><span>💧${fmt0(h.rainProb)}%</span><span>${fmt(h.wind, 0)} km/h</span></div>`).join('')}</div>
            <h3>Lluvia y ET₀ (últimos 92 días)</h3>${lineChart([{ name: 'lluvia', color: '#0a84ff', pts: w.past.map((d) => [Date.parse(d.date), d.rain]) }, { name: 'ET₀', color: '#ff9f0a', pts: w.past.map((d) => [Date.parse(d.date), d.et0]) }], { yLabel: 'mm/día', xFmt: (x) => new Date(x).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' }) })}<p class="muted">Azul: lluvia · naranja: ET₀. Fuente: Open-Meteo.</p>`;
        } catch (e) { out.innerHTML = `<p class="red">${esc(e.message)}</p>`; wLoaded = false; }
      }
    },
  };
}

// ---------- protocolo de campo (tesis) ----------
export async function fieldProtocol({ pid }) {
  const trees = list('tree', pid).filter((t) => t.source === 'campo' && t.treeNumber > 0).sort((a, b) => a.treeNumber - b.treeNumber);
  const gcps = list('gcp', pid), N = trees.length;
  const sample = trees.filter((t) => t.inSample), measured = sample.filter((t) => t.dbhCm > 0), reps = measured.filter((t) => t.rep2DbhCm > 0 || t.rep2HeightM > 0 || t.rep2CrownM > 0);
  const target = kv.get('muestra_n_' + pid, 0);
  return {
    title: 'Protocolo de campo', back: `#/p/${pid}`,
    html: `<div class="kpis">${kpi('Inventario', fmt0(N), 'árboles numerados')}${kpi('Muestra', `${sample.length}${target ? ' / ' + target : ''}`)}${kpi('Medidos', fmt0(measured.length))}${kpi('Repetidos', `${reps.length} / ${Math.ceil(measured.length * 0.2)}`)}${kpi('GCP / validación', `${gcps.filter((g) => g.type === 'control').length} / ${gcps.filter((g) => g.type === 'validación').length}`)}</div>
<div class="panel"><h3>1 · Inventario georreferenciado</h3><p class="muted">Párate junto a cada árbol y toca «Agregar árbol aquí»: se numera solo, guarda el GPS y la variedad.</p>
<div class="grid3"><label class="fld"><span>Variedad</span><input data-var value="${esc(kv.get('ult_var_' + pid, ''))}" placeholder="ej. Tommy Atkins"></label><label class="fld"><span>Lote</span><select data-lot><option value="">— Sin lote —</option>${list('lot', pid).map((l) => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select></label></div>
<div class="btns"><button class="btn primary" data-add>📍 Agregar árbol aquí</button><button class="btn" data-addnogps>Agregar sin GPS</button></div><p class="muted" data-msg></p></div>
<div class="panel"><h3>2 · Tamaño de muestra y selección estratificada</h3>
<div class="grid3"><label class="fld"><span>N (población)</span><input type="number" data-N value="${N}"></label><label class="fld"><span>Z</span><select data-z><option value="1.645">1,645 (90 %)</option><option value="1.96">1,96 (95 %)</option><option value="2.576">2,576 (99 %)</option></select></label><label class="fld"><span>Error e</span><input type="number" step="0.01" data-e value="0.10"></label><label class="fld"><span>p</span><input type="number" step="0.05" data-p value="0.5"></label><label class="fld"><span>Repetición 2.º operador (%)</span><input type="number" data-rp value="20"></label></div>
<p data-n class="result"></p><button class="btn" data-sel ${N ? '' : 'disabled'}>Seleccionar muestra por cuadrantes</button><p class="muted">n = N·Z²·p·q / [e²·(N − 1) + Z²·p·q], redondeado a la decena. Cuadrantes NE, NO, SE, SO respecto al centroide del inventario, con asignación proporcional. Rehacer la selección reemplaza la anterior.</p><p data-selmsg></p></div>
<div class="panel"><h3>3 · Mediciones de la muestra</h3><p class="muted">Altura con clinómetro, DAP (fustes → √Σd²) y copa (dos ejes → media geométrica). ⭐ = elegido para el 2.º operador · ⚠️ = diferencia > ±5 %.</p>
<div class="list">${sample.length ? sample.map((t) => `<a class="item" href="#/p/${pid}/e/tree/${t.id}"><b>${esc(t.code)} ${t.repeatSelected ? '⭐' : ''} ${repeatFails(t) ? '⚠️' : ''}</b><small>${t.dbhCm > 0 ? `DAP ${fmt(t.dbhCm, 1)} cm · H ${fmt(treeHeight(t), 2)} m · copa ${fmt(fieldCrown(t), 2)} m` : 'Pendiente de medir'} · ${esc(t.quadrant || 'sin cuadrante')}</small></a>`).join('') : empty('Selecciona la muestra en el paso 2.')}</div></div>
<div class="panel"><h3>4 · Puntos de control y validación</h3><p class="muted">Mínimo 5 GCP (esquinas y centro) y 5 de validación, con coordenadas del GNSS (EPSG 9377).</p>
<div class="list">${gcps.map((g) => `<a class="item" href="#/p/${pid}/e/gcp/${g.id}"><b>${esc(g.code)}</b><small>${esc(g.type)} · ${g.x ? `X ${fmt(g.x, 2)} · Y ${fmt(g.y, 2)}` : 'sin GNSS'} · Z ${fmt(g.z, 2)}</small></a>`).join('')}</div><a class="btn" href="#/p/${pid}/e/gcp/nuevo">＋ Punto</a></div>
<div class="panel"><h3>5 · Exportar paquete para el análisis en R</h3><p class="muted">Genera inventario.csv, campo.csv y puntos_control.csv. Cópialos a analisis/datos/ junto con la nube de DJI Terra y ejecuta analizar.bat (PC) o la acción «Analizar nube LiDAR» en GitHub.</p><button class="btn primary" data-exp>Exportar paquete</button></div>
<div class="panel"><h3>Inventario completo (${N})</h3><div class="list">${trees.map((t) => `<a class="item" href="#/p/${pid}/e/tree/${t.id}"><b>${esc(t.code)} ${t.inSample ? '✅' : ''}</b><small>${esc(t.variety)} · ${t.latitude ? `${t.latitude.toFixed(6)}, ${t.longitude.toFixed(6)}` : 'sin GPS'} · ${esc(t.quadrant)}</small></a>`).join('') || empty('Sin árboles en el inventario.')}</div></div>`,
    mount(root) {
      const q = (s) => root.querySelector(s);
      const calcN = () => { const r = sampleSize(num(q('[data-N]').value), num(q('[data-z]').value), num(q('[data-e]').value), num(q('[data-p]').value)); q('[data-n]').innerHTML = `n = ${fmt(r.raw, 1)} → <b>${r.n} árboles</b>`; return r.n; };
      root.addEventListener('input', calcN); root.addEventListener('change', calcN); calcN();
      const addTree = async (gps) => {
        const all = list('tree', pid); const next = Math.max(0, ...all.map((t) => t.treeNumber || 0)) + 1;
        const t = defaults('tree', pid); t.treeNumber = next; t.code = 'M' + String(next).padStart(3, '0'); t.variety = q('[data-var]').value.trim(); t.lotID = q('[data-lot]').value;
        kv.set('ult_var_' + pid, t.variety);
        if (gps) { q('[data-msg]').textContent = 'Buscando GPS…'; try { const g = await getGPS(); t.latitude = g.lat; t.longitude = g.lon; q('[data-msg]').textContent = `Árbol ${t.code} guardado · GPS ±${g.acc.toFixed(0)} m`; } catch (e) { q('[data-msg]').textContent = e.message + ' Se guardó sin GPS.'; } }
        await save(t); toast(`${t.code} agregado`);
      };
      on(root, '[data-add]', 'click', () => addTree(true));
      on(root, '[data-addnogps]', 'click', () => addTree(false));
      on(root, '[data-sel]', 'click', async () => {
        if (sample.length && !(await confirmBox('Ya hay una muestra. ¿Reemplazarla por una nueva selección aleatoria?', 'Reemplazar'))) return;
        const n = calcN(), rp = num(q('[data-rp]').value) || 20;
        const located = trees.filter((t) => t.latitude);
        if (!located.length) return toast('Los árboles no tienen coordenadas.');
        const cLat = located.reduce((a, t) => a + t.latitude, 0) / located.length, cLon = located.reduce((a, t) => a + t.longitude, 0) / located.length;
        trees.forEach((t) => { t.quadrant = t.latitude ? (t.latitude >= cLat ? 'N' : 'S') + (t.longitude >= cLon ? 'E' : 'O') : ''; t.inSample = false; t.repeatSelected = false; });
        const total = Math.min(n, trees.length), groups = {}; trees.forEach((t) => (groups[t.quadrant] ||= []).push(t));
        const alloc = {}; Object.entries(groups).forEach(([k, g]) => (alloc[k] = Math.floor(g.length / trees.length * total)));
        let rem = total - Object.values(alloc).reduce((a, b) => a + b, 0);
        for (const k of Object.keys(groups).sort((a, b) => groups[b].length - groups[a].length)) { if (rem <= 0) break; if (alloc[k] < groups[k].length) { alloc[k]++; rem--; } }
        const chosen = Object.entries(groups).flatMap(([k, g]) => shuffle(g).slice(0, alloc[k]));
        chosen.forEach((t) => (t.inSample = true));
        shuffle(chosen).slice(0, Math.ceil(chosen.length * rp / 100)).forEach((t) => (t.repeatSelected = true));
        kv.set('muestra_n_' + pid, total);
        await saveMany(trees);
        toast(`Seleccionados ${chosen.length} árboles · ` + Object.keys(alloc).sort().map((k) => `${k || 'sin GPS'}: ${alloc[k]}`).join(', '), 6000);
      });
      on(root, '[data-exp]', 'click', async () => {
        const all = list('tree', pid).filter((t) => t.source === 'campo'), g = list('gcp', pid);
        const n = (v, d = 2) => (v > 0 ? v.toFixed(d) : '');
        const inv = toCSV([['id', 'lat', 'lon', 'variedad'], ...all.filter((t) => t.latitude).map((t) => [t.code, t.latitude.toFixed(8), t.longitude.toFixed(8), t.variety])]);
        const campo = toCSV([['id', 'dap_cm', 'altura_m', 'copa_m', 'copa_eje_mayor_m', 'copa_eje_menor_m', 'altura_rep_m', 'dap_rep_cm', 'copa_rep_m'], ...all.filter((t) => t.inSample && t.dbhCm > 0).map((t) => [t.code, n(t.dbhCm, 1), n(treeHeight(t)), n(fieldCrown(t)), n(t.crownAxisMajorM), n(t.crownAxisMinorM), n(t.rep2HeightM), n(t.rep2DbhCm, 1), n(t.rep2CrownM)])]);
        const ctrl = toCSV([['id', 'tipo', 'x', 'y', 'z', 'lat', 'lon', 'epsg'], ...g.map((p) => [p.code, p.type === 'validación' ? 'validacion' : p.type, p.x ? p.x.toFixed(3) : '', p.y ? p.y.toFixed(3) : '', p.z.toFixed(3), p.latitude.toFixed(8), p.longitude.toFixed(8), p.epsg])]);
        await shareOrDownload([['inventario.csv', inv, 'text/csv'], ['campo.csv', campo, 'text/csv'], ['puntos_control.csv', ctrl, 'text/csv']]);
      });
    },
  };
}

// ---------- consejos ----------
const TARGET = { protocolo: 'protocolo', importar: 'importar', vuelo: 'vuelo', lotes: 'lotes', sanidad: 'l/crop' };
export async function advisorView({ pid }) {
  const a = evaluate(pid), cnt = [0, 1, 2].map((p) => a.filter((x) => x.priority === p).length);
  return {
    title: 'Consejos', back: `#/p/${pid}`,
    html: `<div class="kpis">${kpi('Críticos', `<span class="red">${cnt[0]}</span>`)}${kpi('Importantes', `<span class="orange">${cnt[1]}</span>`)}${kpi('Sugerencias', `<span class="blue">${cnt[2]}</span>`)}</div>
<div class="list">${a.length ? a.map((x) => `<${x.target ? `a href="#/p/${pid}/${TARGET[x.target]}"` : 'div'} class="item adv p${x.priority}"><b>${['⛔', '⚠️', '💡'][x.priority]} ${esc(x.topic)} <em>${LABELS[x.priority]}${x.fromR ? ' · análisis R' : ''}</em></b><small>${esc(x.message)}</small></${x.target ? 'a' : 'div'}>`).join('') : empty('✅ Sin avisos. Todo en orden.')}</div>
${imported(pid).length ? '<button class="btn ghost" data-clr>Borrar consejos importados del análisis</button>' : ''}`,
    mount(root) { on(root, '[data-clr]', 'click', async () => { if (await confirmBox('¿Borrar los consejos importados de la corrida anterior?', 'Borrar')) { kv.del('consejos_' + pid); location.reload(); } }); },
  };
}

// ---------- importar resultados del análisis en R ----------
export async function importView({ pid }) {
  const trees = list('tree', pid), lidar = trees.filter((t) => t.source === 'UAV-LiDAR');
  const pairs = lidar.map((l) => [trees.find((f) => f.code === l.code && f.source === 'campo' && f.dbhCm > 0), l]).filter((p) => p[0]);
  const dh = pairs.map(([f, l]) => l.heightM - treeHeight(f)).filter(Number.isFinite);
  return {
    title: 'Importar resultados', back: `#/p/${pid}`,
    html: `<div class="panel"><p>Elige <b>arboles_app.csv</b> y <b>consejos.csv</b> de la carpeta «resultados» del análisis (PC o artefacto de GitHub). Los árboles quedan con fuente «UAV-LiDAR» y no reemplazan tus mediciones de campo.</p><button class="btn primary" data-imp>Elegir archivos CSV</button><p data-res class="result"></p></div>
${lidar.length ? `<div class="panel"><h3>Resultado UAV-LiDAR</h3><div class="kpis">${kpi('Árboles', fmt0(lidar.length))}${kpi('Biomasa aérea', fmt(lidar.reduce((a, t) => a + t.agbKg, 0) / 1000, 2) + ' t')}${kpi('CO₂ eq.', fmt(lidar.reduce((a, t) => a + t.co2Kg, 0) / 1000, 2) + ' t')}${kpi('Altura media', fmt(stats(lidar.map((t) => t.heightM)).mean, 2) + ' m')}</div></div>` : ''}
${pairs.length >= 3 ? `<div class="panel"><h3>Comparación rápida campo–LiDAR</h3><div class="kpis">${kpi('Pares', fmt0(pairs.length))}${kpi('Sesgo de altura', (dh.reduce((a, b) => a + b, 0) / dh.length >= 0 ? '+' : '') + fmt(dh.reduce((a, b) => a + b, 0) / dh.length, 2) + ' m')}${kpi('RMSE de altura', fmt(Math.sqrt(dh.reduce((a, b) => a + b * b, 0) / dh.length), 2) + ' m')}</div><p class="muted">La validación completa (MAE, RMSE, rRMSE, R²) está en informe.html del análisis.</p></div>` : ''}`,
    mount(root) {
      on(root, '[data-imp]', 'click', async () => {
        const files = await pickFiles('.csv,text/csv', true); if (!files.length) return;
        const s = { created: 0, updated: 0, advice: 0 }; const existing = list('tree', pid); const out = [];
        for (const f of files) {
          const rows = parseCSV(await f.text()); if (!rows.length) continue;
          const hd = rows[0].map((h) => h.trim().toLowerCase()), col = (n) => hd.indexOf(n), body = rows.slice(1);
          if (col('prioridad') >= 0 && col('tema') >= 0 && col('mensaje') >= 0) {
            const adv = body.filter((r) => r.length > Math.max(col('prioridad'), col('tema'), col('mensaje'))).map((r) => [r[col('prioridad')], r[col('tema')], r[col('mensaje')]]);
            kv.set('consejos_' + pid, adv); s.advice += adv.length;
          } else if (col('codigo') >= 0 || col('id') >= 0) {
            const ic = col('codigo') >= 0 ? col('codigo') : col('id');
            const nm = (r, n) => (col(n) >= 0 && col(n) < r.length ? num(r[col(n)]) : 0), st = (r, n) => (col(n) >= 0 && col(n) < r.length ? r[col(n)] : '');
            for (const r of body) {
              if (r.length <= ic) continue; const code = r[ic];
              let t = existing.find((e) => e.code === code && e.source === 'UAV-LiDAR');
              if (t) { t = structuredClone(t); s.updated++; } else { t = defaults('tree', pid); s.created++; }
              t.code = code; t.source = 'UAV-LiDAR'; const sp = st(r, 'especie'); if (sp) t.species = sp;
              t.latitude = nm(r, 'lat'); t.longitude = nm(r, 'lon'); t.dbhCm = nm(r, 'dap_cm'); t.heightM = nm(r, 'altura_m'); t.crownDiameterM = nm(r, 'copa_m');
              const fld = existing.find((e) => e.code === code && e.source === 'campo'); if (fld) t.variety = fld.variety;
              const agb = nm(r, 'agb_kg'), co2 = nm(r, 'co2_kg'); if (agb > 0 && co2 > 0) { t.agbKg = agb; t.co2Kg = co2; } else t.agbKg = 0;
              t.notes = 'Importado del análisis UAV-LiDAR'; out.push(t);
            }
          }
        }
        await saveMany(out);
        root.querySelector('[data-res]').textContent = `Árboles nuevos: ${s.created} · actualizados: ${s.updated} · consejos: ${s.advice}`;
      });
    },
  };
}

// ---------- exportar a SIG ----------
export async function gisView({ pid }) {
  const p = P(pid), base = (p.name || 'proyecto').replace(/[^\wáéíóúñÁÉÍÓÚÑ-]+/g, '_');
  const trees = list('tree', pid).filter((t) => t.latitude), lots = list('lot', pid).filter((l) => JSON.parse(l.boundaryJSON || '[]').length >= 3);
  const gcps = list('gcp', pid).filter((g) => g.latitude), soils = list('soil', pid).filter((s) => s.latitude), crops = list('crop', pid).filter((c) => c.latitude);
  const lotPts = (l) => JSON.parse(l.boundaryJSON).map(([lat, lon]) => ({ lat, lon }));
  const treeProps = (t) => ({ codigo: t.code, numero: t.treeNumber, especie: t.species, variedad: t.variety, fuente: t.source, dap_cm: +t.dbhCm.toFixed(1), altura_m: +treeHeight(t).toFixed(2), copa_m: +fieldCrown(t).toFixed(2), agb_kg: +t.agbKg.toFixed(2), co2_kg: +t.co2Kg.toFixed(2), muestra: t.inSample ? 1 : 0, lote: lotName(t.lotID) });
  const lotProps = (l) => ({ nombre: l.name, codigo: l.code, cultivo: l.crop, variedad: l.variety, area_ha: +l.areaHa.toFixed(4), perim_m: +l.perimeterM.toFixed(1), riego: l.irrigation });
  return {
    title: 'Exportar a SIG', back: `#/p/${pid}`,
    html: `<a class="card" href="#/p/${pid}/sig/mapa"><span class="ic">🌐</span><span class="tx"><b>Abrir el SIG</b><small>Capas, importar SHP/KML/GPKG/GeoTIFF, geoprocesos, interpolación, mapas en PDF</small></span><span class="chev">›</span></a><div class="kpis">${kpi('Árboles', fmt0(trees.length))}${kpi('Lotes', fmt0(lots.length))}${kpi('GCP', fmt0(gcps.length))}${kpi('Suelos', fmt0(soils.length))}${kpi('Monitoreos', fmt0(crops.length))}</div>
<div class="cards"><button class="card" data-x="shp"><span class="ic">🗂️</span><span class="tx"><b>Shapefile (ZIP)</b><small>Árboles, lotes, GCP, suelos y monitoreos · WGS84 · abre en ArcGIS y QGIS</small></span></button>
<button class="card" data-x="kml"><span class="ic">🌍</span><span class="tx"><b>KML</b><small>Google Earth y DJI Pilot 2 (lotes y árboles)</small></span></button>
<button class="card" data-x="geojson"><span class="ic">🧩</span><span class="tx"><b>GeoJSON</b><small>QGIS, web y Python</small></span></button>
<button class="card" data-x="csv"><span class="ic">📄</span><span class="tx"><b>CSV con EPSG 9377</b><small>Árboles con X/Y en MAGNA-SIRGAS Origen-Nacional</small></span></button></div>`,
    mount(root) {
      on(root, '[data-x]', 'click', async (e, t) => {
        const x = t.dataset.x;
        if (x === 'shp') {
          const files = [];
          if (trees.length) files.push(...shpPoints('arboles', trees.map((t2) => ({ lat: t2.latitude, lon: t2.longitude, props: treeProps(t2) })), [{ name: 'codigo', type: 'C', len: 20 }, { name: 'numero', type: 'N', len: 6 }, { name: 'especie', type: 'C', len: 40 }, { name: 'variedad', type: 'C', len: 30 }, { name: 'fuente', type: 'C', len: 15 }, { name: 'dap_cm', type: 'N', len: 10, dec: 1 }, { name: 'altura_m', type: 'N', len: 10, dec: 2 }, { name: 'copa_m', type: 'N', len: 10, dec: 2 }, { name: 'agb_kg', type: 'N', len: 12, dec: 2 }, { name: 'co2_kg', type: 'N', len: 12, dec: 2 }, { name: 'muestra', type: 'N', len: 1 }, { name: 'lote', type: 'C', len: 40 }]));
          if (lots.length) files.push(...shpPolygons('lotes', lots.map((l) => ({ pts: lotPts(l), props: lotProps(l) })), [{ name: 'nombre', type: 'C', len: 40 }, { name: 'codigo', type: 'C', len: 20 }, { name: 'cultivo', type: 'C', len: 20 }, { name: 'variedad', type: 'C', len: 30 }, { name: 'area_ha', type: 'N', len: 12, dec: 4 }, { name: 'perim_m', type: 'N', len: 12, dec: 1 }, { name: 'riego', type: 'C', len: 20 }]));
          if (gcps.length) files.push(...shpPoints('puntos_control', gcps.map((g) => ({ lat: g.latitude, lon: g.longitude, props: { codigo: g.code, tipo: g.type, x: g.x, y: g.y, z: g.z, epsg: g.epsg } })), [{ name: 'codigo', type: 'C', len: 20 }, { name: 'tipo', type: 'C', len: 15 }, { name: 'x', type: 'N', len: 15, dec: 3 }, { name: 'y', type: 'N', len: 15, dec: 3 }, { name: 'z', type: 'N', len: 10, dec: 3 }, { name: 'epsg', type: 'N', len: 6 }]));
          if (soils.length) files.push(...shpPoints('suelos', soils.map((s) => ({ lat: s.latitude, lon: s.longitude, props: { codigo: s.sampleCode, ph: s.pH, mo_pct: s.organicMatterPct, p_ppm: s.pPpm, k: s.kCmol, ca: s.caCmol, mg: s.mgCmol, al: s.alCmol, sat_al: alSat(s), textura: s.texture } })), [{ name: 'codigo', type: 'C', len: 20 }, { name: 'ph', type: 'N', len: 6, dec: 2 }, { name: 'mo_pct', type: 'N', len: 8, dec: 2 }, { name: 'p_ppm', type: 'N', len: 8, dec: 1 }, { name: 'k', type: 'N', len: 8, dec: 2 }, { name: 'ca', type: 'N', len: 8, dec: 2 }, { name: 'mg', type: 'N', len: 8, dec: 2 }, { name: 'al', type: 'N', len: 8, dec: 2 }, { name: 'sat_al', type: 'N', len: 8, dec: 1 }, { name: 'textura', type: 'C', len: 20 }]));
          if (crops.length) files.push(...shpPoints('monitoreos', crops.map((c) => ({ lat: c.latitude, lon: c.longitude, props: { cultivo: c.crop, etapa: c.stage, problema: c.problemName || c.problemType, incid_pct: c.incidencePct, severidad: c.severity, fecha: c.createdAt.slice(0, 10) } })), [{ name: 'cultivo', type: 'C', len: 20 }, { name: 'etapa', type: 'C', len: 25 }, { name: 'problema', type: 'C', len: 40 }, { name: 'incid_pct', type: 'N', len: 8, dec: 1 }, { name: 'severidad', type: 'N', len: 2 }, { name: 'fecha', type: 'C', len: 10 }]));
          if (!files.length) return toast('No hay datos con coordenadas.');
          download(`${base}_SIG.zip`, zip(files));
        } else if (x === 'kml') {
          download(`${base}.kml`, kml(p.name, trees.map((t2) => ({ name: t2.code || 'Árbol', lat: t2.latitude, lon: t2.longitude, props: treeProps(t2) })).concat(gcps.map((g) => ({ name: g.code, lat: g.latitude, lon: g.longitude, props: { tipo: g.type } }))), lots.map((l) => ({ name: l.name, pts: lotPts(l), props: lotProps(l) }))), 'application/vnd.google-earth.kml+xml');
        } else if (x === 'geojson') {
          download(`${base}.geojson`, geojson([...lots.map((l) => polyFeature(lotPts(l), { capa: 'lote', ...lotProps(l) })), ...trees.map((t2) => ptFeature(t2.latitude, t2.longitude, { capa: 'arbol', ...treeProps(t2) })), ...gcps.map((g) => ptFeature(g.latitude, g.longitude, { capa: 'gcp', codigo: g.code, tipo: g.type, x: g.x, y: g.y, z: g.z })), ...soils.map((s) => ptFeature(s.latitude, s.longitude, { capa: 'suelo', codigo: s.sampleCode, ph: s.pH, mo: s.organicMatterPct })), ...crops.map((c) => ptFeature(c.latitude, c.longitude, { capa: 'monitoreo', cultivo: c.crop, problema: c.problemName, severidad: c.severity }))]), 'application/geo+json');
        } else {
          download(`${base}_arboles_9377.csv`, '﻿' + toCSV([['codigo', 'lat', 'lon', 'x_9377', 'y_9377', 'especie', 'variedad', 'dap_cm', 'altura_m', 'copa_m', 'agb_kg', 'co2_kg', 'fuente'], ...trees.map((t2) => { const c = toOrigenNacional(t2.latitude, t2.longitude); return [t2.code, t2.latitude.toFixed(8), t2.longitude.toFixed(8), c.x.toFixed(3), c.y.toFixed(3), t2.species, t2.variety, t2.dbhCm.toFixed(1), treeHeight(t2).toFixed(2), fieldCrown(t2).toFixed(2), t2.agbKg.toFixed(2), t2.co2Kg.toFixed(2), t2.source]; })]), 'text/csv');
        }
      });
    },
  };
}

// ---------- mapa del proyecto ----------
export async function projectMap({ pid }) {
  return {
    title: 'Mapa del proyecto', back: `#/p/${pid}`, full: true,
    html: `<div class="map full" data-map></div><div class="mapinfo" data-info>Capas: lotes, árboles (color por CO₂), GCP, suelos y monitoreos. 📏 para medir.</div>`,
    mount(root) {
      const map = makeMap(root.querySelector('[data-map]')); locateControl(map); measureControl(map, (h) => (root.querySelector('[data-info]').innerHTML = h || 'Toca 📏 para medir.'));
      const lg = L.featureGroup(), tg = L.featureGroup(), gg = L.featureGroup(), sg = L.featureGroup(), cg = L.featureGroup();
      list('lot', pid).forEach((l) => { const pts = JSON.parse(l.boundaryJSON || '[]'); if (pts.length >= 3) L.polygon(pts, { color: '#' + l.colorHex, weight: 2, fillOpacity: 0.2 }).bindPopup(`<b>${esc(l.name)}</b><br>${esc(l.crop)} · ${fmt(l.areaHa, 3)} ha`).addTo(lg); });
      const trees = list('tree', pid).filter((t) => t.latitude), maxC = Math.max(1, ...trees.map((t) => t.co2Kg));
      trees.forEach((t) => L.circleMarker([t.latitude, t.longitude], { radius: 4 + 6 * Math.sqrt(t.co2Kg / maxC), color: t.source === 'UAV-LiDAR' ? '#0a84ff' : '#fff', weight: 1, fillColor: t.inSample ? '#ffd60a' : '#30d158', fillOpacity: 0.9 })
        .bindPopup(`<b>${esc(t.code || 'Árbol')}</b> (${esc(t.source)})<br>DAP ${fmt(t.dbhCm, 1)} cm · H ${fmt(treeHeight(t), 2)} m<br>CO₂ ${fmt(t.co2Kg, 1)} kg<br><a href="#/p/${pid}/e/tree/${t.id}">Abrir</a>`).addTo(tg));
      list('gcp', pid).filter((g) => g.latitude).forEach((g) => L.marker([g.latitude, g.longitude], { icon: L.divIcon({ className: 'gcp', html: g.type === 'control' ? '✚' : '◆', iconSize: [18, 18] }) }).bindPopup(`<b>${esc(g.code)}</b> · ${esc(g.type)}`).addTo(gg));
      list('soil', pid).filter((s) => s.latitude).forEach((s) => L.circleMarker([s.latitude, s.longitude], { radius: 6, color: '#8e5a2b', fillColor: '#c8a165', fillOpacity: 1 }).bindPopup(`<b>${esc(s.sampleCode)}</b><br>pH ${fmt(s.pH, 1)} · MO ${fmt(s.organicMatterPct, 1)} %`).addTo(sg));
      list('crop', pid).filter((c) => c.latitude).forEach((c) => L.circleMarker([c.latitude, c.longitude], { radius: 6, color: '#fff', weight: 1, fillColor: ['#30d158', '#a3e635', '#ffd60a', '#ff9f0a', '#ff453a', '#b91c1c'][c.severity] || '#30d158', fillOpacity: 1 }).bindPopup(`<b>${esc(c.crop)}</b> · ${esc(c.problemName || c.problemType)}<br>Severidad ${c.severity}/5 · ${dateStr(c.createdAt)}`).addTo(cg));
      [lg, tg, gg, sg, cg].forEach((g) => g.addTo(map));
      L.control.layers(null, { Lotes: lg, Árboles: tg, 'GCP / validación': gg, Suelos: sg, Monitoreos: cg }, { position: 'topright', collapsed: true }).addTo(map);
      const all = L.featureGroup([lg, tg, gg, sg, cg]); if (all.getBounds().isValid()) map.fitBounds(all.getBounds().pad(0.15)); else map.locate({ setView: true, maxZoom: 16 });
    },
  };
}

// ---------- estadística y modelos ----------
export async function modelsView({ pid }) {
  const trees = list('tree', pid), field = trees.filter((t) => t.source !== 'UAV-LiDAR' && t.dbhCm > 0);
  const pc = field.filter((t) => fieldCrown(t) > 0);
  const fit = powerFit(pc.map(fieldCrown), pc.map((t) => t.dbhCm));
  const hd = field.filter((t) => treeHeight(t) > 0);
  const lin = linreg(hd.map((t) => t.dbhCm), hd.map(treeHeight));
  const byLot = {}; trees.filter((t) => t.source !== 'UAV-LiDAR').forEach((t) => { const k = lotName(t.lotID) || 'Sin lote'; (byLot[k] ||= []).push(t); });
  const lots = list('lot', pid);
  const dS = stats(field.map((t) => t.dbhCm)), hS = stats(hd.map(treeHeight)), cS = stats(pc.map(fieldCrown)), co2S = stats(field.map((t) => t.co2Kg));
  const lidar = trees.filter((t) => t.source === 'UAV-LiDAR');
  const pairs = lidar.map((l) => [trees.find((f) => f.code === l.code && f.source === 'campo' && f.dbhCm > 0), l]).filter((p) => p[0] && p[1].heightM > 0 && treeHeight(p[0]) > 0);
  let val = '';
  if (pairs.length >= 3) {
    const obs = pairs.map(([f]) => treeHeight(f)), est = pairs.map(([, l]) => l.heightM), e = est.map((v, i) => v - obs[i]);
    const mae = e.reduce((a, b) => a + Math.abs(b), 0) / e.length, rmse = Math.sqrt(e.reduce((a, b) => a + b * b, 0) / e.length), mo = obs.reduce((a, b) => a + b, 0) / obs.length;
    const r = linreg(obs, est);
    val = `<div class="panel"><h3>Validación de altura LiDAR vs. campo (n = ${pairs.length})</h3><div class="kpis">${kpi('Sesgo', fmt(e.reduce((a, b) => a + b, 0) / e.length, 2) + ' m')}${kpi('MAE', fmt(mae, 2) + ' m')}${kpi('RMSE', fmt(rmse, 2) + ' m')}${kpi('rRMSE', fmt(rmse / mo * 100, 1) + ' %')}${kpi('R²', fmt(r?.r2 ?? 0, 3))}</div>${scatter(pairs.map(([f, l]) => [treeHeight(f), l.heightM]), (x) => x, { xl: 'H campo (m)', yl: 'H LiDAR (m)' })}<p class="muted">Línea naranja: 1:1.</p></div>`;
  }
  // carbono por hectárea
  const totalArea = lots.reduce((a, l) => a + l.areaHa, 0), totalCO2 = trees.filter((t) => t.source !== 'UAV-LiDAR').reduce((a, t) => a + t.co2Kg, 0) / 1000;
  const sampled = field.filter((t) => t.inSample), inv = trees.filter((t) => t.source === 'campo' && t.treeNumber > 0).length;
  let extrap = '';
  if (sampled.length >= 5 && inv > sampled.length) {
    const c = stats(sampled.map((t) => t.co2Kg)), tcrit = sampled.length > 30 ? 1.96 : [12.71, 4.30, 3.18, 2.78, 2.57, 2.45, 2.36, 2.31, 2.26, 2.23, 2.20, 2.18, 2.16, 2.14, 2.13, 2.12, 2.11, 2.10, 2.09, 2.09, 2.08, 2.07, 2.07, 2.06, 2.06, 2.06, 2.05, 2.05, 2.05][sampled.length - 2] || 2.0;
    const fpc = Math.sqrt((inv - sampled.length) / (inv - 1)), se = c.sd / Math.sqrt(sampled.length) * fpc;
    extrap = `<div class="panel"><h3>Extrapolación al inventario (muestreo aleatorio estratificado simplificado)</h3><p>CO₂ medio por árbol: <b>${fmt(c.mean, 1)} ± ${fmt(tcrit * se, 1)} kg</b> (IC 95 %, t = ${tcrit}, corrección de población finita). Total para ${inv} árboles: <b>${fmt(c.mean * inv / 1000, 2)} ± ${fmt(tcrit * se * inv / 1000, 2)} t CO₂</b>${totalArea ? ` · <b>${fmt(c.mean * inv / 1000 / totalArea, 2)} t CO₂/ha</b> en ${fmt(totalArea, 2)} ha` : ''}.</p><p class="muted">El IC por Monte Carlo con error alométrico está en el análisis en R.</p></div>`;
  }
  return {
    title: 'Estadística y modelos', back: `#/p/${pid}`,
    html: `<div class="panel"><h3>Estadística descriptiva (árboles de campo medidos, n = ${field.length})</h3><table class="tbl"><tr><th>Variable</th><th>n</th><th>Media</th><th>DE</th><th>CV %</th><th>Mín</th><th>Máx</th></tr>
${[['DAP (cm)', dS], ['Altura (m)', hS], ['Copa (m)', cS], ['CO₂ (kg)', co2S]].map(([n, s]) => `<tr><td>${n}</td><td>${s.n}</td><td>${fmt(s.mean, 2)}</td><td>${fmt(s.sd, 2)}</td><td>${fmt(s.cv, 1)}</td><td>${fmt(s.min, 2)}</td><td>${fmt(s.max, 2)}</td></tr>`).join('')}</table></div>
<div class="panel"><h3>Modelo DAP–copa (potencial)</h3>${fit ? `<p>DAP = <b>${fmt(fit.a, 4)}·Copa^${fmt(fit.b, 4)}</b> · R² = ${fmt(fit.r2, 3)} · RMSE = ${fmt(fit.rmse, 2)} cm · n = ${fit.n}</p>${scatter(pc.map((t) => [fieldCrown(t), t.dbhCm]), (x) => fit.a * Math.pow(x, fit.b), { xl: 'Copa (m)', yl: 'DAP (cm)' })}<p class="muted">Ajuste log-log con corrección de Baskerville. Es el modelo que permite estimar DAP desde la copa del LiDAR; la validación cruzada LOOCV está en el análisis en R.</p>` : empty('Necesitas árboles con DAP y copa medidos.')}</div>
<div class="panel"><h3>Relación altura–DAP (lineal)</h3>${lin ? `<p>H = ${fmt(lin.a, 3)} + ${fmt(lin.b, 4)}·DAP · R² = ${fmt(lin.r2, 3)} · RMSE = ${fmt(lin.rmse, 2)} m</p>${scatter(hd.map((t) => [t.dbhCm, treeHeight(t)]), (x) => lin.a + lin.b * x, { xl: 'DAP (cm)', yl: 'H (m)' })}` : empty('Necesitas árboles con DAP y altura.')}</div>
${val}${extrap}
<div class="panel"><h3>Carbono por lote</h3><table class="tbl"><tr><th>Lote</th><th>Árboles</th><th>CO₂ (t)</th><th>Área (ha)</th><th>t CO₂/ha</th></tr>${Object.entries(byLot).map(([k, ts]) => { const l = lots.find((x) => x.name === k); const c = ts.reduce((a, t) => a + t.co2Kg, 0) / 1000; return `<tr><td>${esc(k)}</td><td>${ts.length}</td><td>${fmt(c, 3)}</td><td>${l ? fmt(l.areaHa, 3) : '—'}</td><td>${l?.areaHa ? fmt(c / l.areaHa, 2) : '—'}</td></tr>`; }).join('')}<tr><th>Total</th><th>${trees.filter((t) => t.source !== 'UAV-LiDAR').length}</th><th>${fmt(totalCO2, 3)}</th><th>${fmt(totalArea, 3)}</th><th>${totalArea ? fmt(totalCO2 / totalArea, 2) : '—'}</th></tr></table><p class="muted">Suma de árboles registrados; si solo mediste la muestra, usa la extrapolación de arriba.</p></div>`,
  };
}
