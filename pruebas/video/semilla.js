// Cuerpo de una función async (c = core.js, a = { pid }). Datos de ejemplo del video: Finca La Esperanza, Neiva (Huila).
const pid = a.pid, mla = (m) => m / 110574, mlo = (m, la) => m / (111320 * Math.cos(la * Math.PI / 180));
let s = 11; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
const lote = async (o) => { const l = c.defaults('lot', pid); Object.assign(l, o); await c.save(l); return l; };
const L1 = await lote({ name: 'Lote 1 · Café con sombrío', code: 'L1', group: 'El Llano', crop: 'Café', variety: 'Castillo', plantingDate: '2022-04-15', plantSpacing: '1,5 x 1,5 m', irrigation: 'Goteo',
  boundaryJSON: JSON.stringify([[2.9905, -75.3040], [2.9905, -75.3020], [2.9885, -75.3020], [2.9885, -75.3040]]) });
const L2 = await lote({ name: 'Lote 2 · Maíz', code: 'L2', group: 'El Llano', crop: 'Maíz', variety: 'ICA V-305', plantingDate: '2026-09-15', plantSpacing: '0,8 x 0,25 m', irrigation: 'Ninguno', colorHex: 'E0A526',
  boundaryJSON: JSON.stringify([[2.9878, -75.3018], [2.9878, -75.3002], [2.9862, -75.3002], [2.9862, -75.3018]]) });
const L3 = await lote({ name: 'La Loma · Cacao', code: 'L3', group: 'La Loma', crop: 'Cacao', variety: 'CCN-51', plantingDate: '2021-03-01', plantSpacing: '3 x 3 m', colorHex: '8E5B3A',
  boundaryJSON: JSON.stringify([[2.9585, -75.2160], [2.9585, -75.2135], [2.9560, -75.2135], [2.9560, -75.2160]]) });
// árboles de sombrío del café (inventario para carbono)
const esp = [['Inga edulis', 'Guamo santafereño', 0.58], ['Cordia alliodora', 'Nogal cafetero', 0.48], ['Erythrina poeppigiana', 'Cachingo', 0.32]];
for (let i = 0; i < 18; i++) {
  const t = c.defaults('tree', pid), e = esp[i % 3], la = 2.9887 + mla(15 + (i % 6) * 32), lo = -75.3038 + mlo(15 + Math.floor(i / 6) * 60, 2.99);
  Object.assign(t, { code: 'S' + String(i + 1).padStart(3, '0'), treeNumber: i + 1, rowNumber: Math.floor(i / 6) + 1, species: e[0], variety: e[1], lotID: L1.id, latitude: la, longitude: lo, gpsR95M: 3.2,
    dbhCm: +(16 + rnd() * 26).toFixed(1), heightM: +(8 + rnd() * 9).toFixed(1), crownDiameterM: +(4.5 + rnd() * 4.5).toFixed(1), woodDensity: e[2], date: new Date(Date.now() - (i + 2) * 864e5).toISOString() });
  await c.save(t);
}
// muestras de suelo con GPS (para mapas de suelo, encalado y zonas)
for (let i = 0; i < 9; i++) {
  const r = c.defaults('soil', pid), la = 2.9887 + mla(25 + (i % 3) * 85), lo = -75.3038 + mlo(25 + Math.floor(i / 3) * 85, 2.99);
  Object.assign(r, { lotID: L1.id, sampleCode: 'M-' + (i + 1), depthCm: 20, latitude: la, longitude: lo, pH: +(4.7 + (i % 3) * 0.45 + rnd() * 0.3).toFixed(2), organicMatterPct: +(3 + rnd() * 3).toFixed(1),
    pPpm: +(8 + rnd() * 22).toFixed(0), kCmol: +(0.15 + rnd() * 0.3).toFixed(2), caCmol: +(2 + rnd() * 4).toFixed(1), mgCmol: +(0.5 + rnd()).toFixed(2), alCmol: +(Math.max(0, 1.4 - (i % 3) * 0.6 + rnd() * 0.3)).toFixed(2), texture: 'Franco arcilloso', lab: 'Lab. de suelos USCO' });
  await c.save(r);
}
// pesajes de maíz con GPS (mapa de rendimiento)
for (let i = 0; i < 12; i++) {
  const h = c.defaults('harvest', pid), la = 2.9863 + mla(20 + (i % 4) * 45), lo = -75.3016 + mlo(20 + Math.floor(i / 4) * 55, 2.99);
  Object.assign(h, { lotID: L2.id, product: 'Maíz en mazorca', amount: Math.round(55 + rnd() * 60 + (i % 4) * 8), unit: 'kg', unitKg: 1, areaM2: 100, latitude: la, longitude: lo, accuracyM: 3, picker: ['Luis', 'Marta', 'Jhon'][i % 3] });
  await c.save(h);
}
// notas de campo abiertas
for (const [cat, tit, sev, dx, dy] of [['enfermedad', 'Foco de roya en hoja', 2, 60, 80], ['plaga', 'Broca: 4 % de frutos perforados', 1, 140, 150], ['agua', 'Encharcamiento después de la lluvia', 2, 190, 40]]) {
  const n = c.defaults('note', pid); Object.assign(n, { category: cat, title: tit, severity: sev, status: 'abierta', lotID: L1.id, latitude: 2.9886 + mla(dy), longitude: -75.3039 + mlo(dx, 2.99), text: 'Revisar en la próxima visita.' }); await c.save(n);
}
// labores con costo
for (const [ty, prod, dose, un, cost] of [['Fertilización', 'Urea 46 %', 150, 'kg/ha', 820000], ['Control de malezas', 'Guadaña', 0, 'kg/ha', 360000]]) {
  const r = c.defaults('activity', pid); Object.assign(r, { type: ty, lotID: L2.id, crop: 'Maíz', product: prod, dose, unit: un, areaHa: 2.4, laborHours: 16, costCOP: cost }); await c.save(r);
}
// tareas
for (const [ti, ty, d] of [['Muestrear suelo del lote 2', 'Muestreo de suelo', 3], ['Contar broca en el lote 1', 'Monitoreo de plagas', 6]]) {
  const t = c.defaults('task', pid); Object.assign(t, { title: ti, type: ty, lotID: ty.startsWith('Mon') ? L1.id : L2.id, assignee: 'Marta', dueDate: new Date(Date.now() + d * 864e5).toISOString().slice(0, 10), priority: 2 }); await c.save(t);
}
// puntos de control GNSS
for (const [code, la, lo] of [['GCP01', 2.98855, -75.30385], ['GCP02', 2.99045, -75.30215]]) { const g = c.defaults('gcp', pid); Object.assign(g, { code, type: 'control', latitude: la, longitude: lo }); await c.save(g); }
c.kv.set('lastProject', pid);
return { L1: L1.id, L2: L2.id, L3: L3.id };
