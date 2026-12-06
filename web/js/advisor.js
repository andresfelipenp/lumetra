// Consejos: reglas de la app + consejos importados del análisis en R (consejos.csv).
// Port fiel de AdvisorView.swift para que la web y el iPhone den los mismos avisos.
import { list, kv, pending, treeHeight, fieldCrown } from './core.js';
import { session } from './cloud.js';
import { sampleSize, relDiff } from './calc.js';

export const LABELS = ['Crítico', 'Importante', 'Sugerencia'];
export const prioFrom = (s) => { const t = String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim(); return t.startsWith('crit') ? 0 : t.startsWith('imp') ? 1 : 2; };

export const TOL = 0.05;
export function repeatFails(t) {
  return [relDiff(treeHeight(t), t.rep2HeightM), relDiff(t.dbhCm, t.rep2DbhCm), relDiff(fieldCrown(t), t.rep2CrownM)].some((d) => d !== null && d > TOL);
}
const codes = (ts, max = 8) => { const c = ts.map((t) => t.code || '#' + t.treeNumber); return c.slice(0, max).join(', ') + (c.length > max ? ` y ${c.length - max} más` : ''); };
function extentM(pts) {
  const la = pts.map((p) => p[0]), lo = pts.map((p) => p[1]);
  const k = 111320; return [(Math.max(...lo) - Math.min(...lo)) * k * Math.cos((Math.min(...la) + Math.max(...la)) / 2 * Math.PI / 180), (Math.max(...la) - Math.min(...la)) * k];
}

export function imported(pid) { return (kv.get('consejos_' + pid) || []).filter((r) => r.length >= 3 && r[2]).map(([p, t, m]) => ({ priority: prioFrom(p), topic: t || 'Análisis', message: m, target: null, fromR: true })); }

export function evaluate(pid) {
  const trees = list('tree', pid), gcps = list('gcp', pid), crops = list('crop', pid), lots = list('lot', pid);
  const sampleTarget = kv.get('muestra_n_' + pid, 0);
  const a = [];
  const add = (priority, topic, message, target) => a.push({ priority, topic, message, target });
  const field = trees.filter((t) => t.source === 'campo' && t.treeNumber > 0);
  const lidar = trees.filter((t) => t.source === 'UAV-LiDAR');
  const protocolActive = field.length > 0 || gcps.length > 0;

  // 1 · Inventario
  if (field.length) {
    const cnt = {}; field.filter((t) => t.code).forEach((t) => (cnt[t.code] = (cnt[t.code] || 0) + 1));
    const dup = Object.keys(cnt).filter((k) => cnt[k] > 1).sort();
    if (dup.length) add(0, 'Inventario', `Códigos repetidos: ${dup.join(', ')}. El análisis empareja por código; corrígelos antes de exportar.`, 'protocolo');
    const noGPS = field.filter((t) => !t.latitude);
    if (noGPS.length) add(1, 'Inventario', `${noGPS.length} árboles sin coordenadas (${codes(noGPS)}): no se exportan ni se pueden emparejar con la nube LiDAR.`, 'protocolo');
  }
  // 2 · Muestreo
  const sample = field.filter((t) => t.inSample);
  if (field.length >= 10) {
    const target = sampleTarget > 0 ? Math.min(sampleTarget, field.length) : sampleSize(field.length).n;
    if (!sample.length) add(1, 'Muestreo', `Hay ${field.length} árboles inventariados y ninguno en la muestra. Con Z = 1,645 (90 %) y e = 10 % corresponden ${target}. Usa «Protocolo de campo → Muestreo».`, 'protocolo');
    else if (sample.length < target) add(1, 'Muestreo', `La muestra tiene ${sample.length} de ${target} árboles requeridos.`, 'protocolo');
    if (sample.length) {
      const invQ = new Set(field.map((t) => t.quadrant).filter(Boolean)), sQ = new Set(sample.map((t) => t.quadrant));
      const miss = [...invQ].filter((q) => !sQ.has(q)).sort();
      if (miss.length) add(2, 'Muestreo', `Cuadrantes sin árboles en la muestra: ${miss.join(', ')}. Estratifica para no sesgar el modelo DAP–copa.`, 'protocolo');
    }
  }
  // 3 · Mediciones
  const measured = sample.filter((t) => t.dbhCm > 0), pendingM = sample.filter((t) => !(t.dbhCm > 0));
  if (pendingM.length) add(2, 'Mediciones', `Faltan ${pendingM.length} árboles de la muestra por medir: ${codes(pendingM)}.`, 'protocolo');
  const incomplete = measured.filter((t) => !(treeHeight(t) > 0) || !(fieldCrown(t) > 0));
  if (incomplete.length) add(1, 'Mediciones', `Árboles con DAP pero sin altura o sin copa: ${codes(incomplete)}. Sin copa no entran al modelo DAP–copa y sin altura no validan la altura LiDAR.`, 'protocolo');
  const odd = measured.filter((t) => { const h = treeHeight(t); return t.dbhCm < 2 || t.dbhCm > 150 || (h > 0 && (h < 1 || h > 30)) || fieldCrown(t) > 25; });
  if (odd.length) add(1, 'Mediciones', `Valores fuera de rango en ${codes(odd)} (DAP fuera de 2–150 cm, altura fuera de 1–30 m o copa > 25 m). Revisa unidades: DAP en cm, altura y copa en m.`, 'protocolo');
  // 4 · Repetición (20 %, ±5 %)
  if (measured.length >= 5) {
    const required = Math.ceil(0.2 * measured.length);
    const reps = measured.filter((t) => t.rep2DbhCm > 0 || t.rep2HeightM > 0 || t.rep2CrownM > 0);
    const notDone = measured.filter((t) => t.repeatSelected && !reps.includes(t));
    if (notDone.length) add(1, 'Repetición', `Árboles elegidos para repetición sin medir por el segundo operador: ${codes(notDone)}.`, 'protocolo');
    if (reps.length < required) add(1, 'Repetición', `Repetidos ${reps.length} de ${required} (20 % de ${measured.length} medidos).`, 'protocolo');
    const failed = reps.filter(repeatFails);
    if (failed.length) add(0, 'Repetición', `Diferencia mayor a ±5 % entre operadores en ${codes(failed)}. Mide de nuevo esos árboles antes de ajustar modelos.`, 'protocolo');
    const partial = reps.filter((t) => (t.rep2DbhCm > 0) + (t.rep2HeightM > 0) + (t.rep2CrownM > 0) < 3);
    if (partial.length) add(2, 'Repetición', `Repetición incompleta (falta DAP, altura o copa del segundo operador) en ${codes(partial)}.`, 'protocolo');
  }
  // 5 · GCP y validación
  if (protocolActive) {
    const ctl = gcps.filter((g) => g.type === 'control'), val = gcps.filter((g) => g.type === 'validación');
    if (ctl.length < 5) add(1, 'Georreferenciación', `Llevas ${ctl.length} GCP; usa al menos 5 bien repartidos (esquinas y centro).`, 'protocolo');
    if (val.length < 5) add(1, 'Georreferenciación', `Llevas ${val.length} puntos de validación; con menos de 5 el RMSE XYZ no es representativo.`, 'protocolo');
    const cnt = {}; gcps.forEach((g) => (cnt[g.code] = (cnt[g.code] || 0) + 1));
    const dupG = Object.keys(cnt).filter((k) => cnt[k] > 1).sort();
    if (dupG.length) add(1, 'Georreferenciación', `Códigos de punto repetidos: ${dupG.join(', ')}.`, 'protocolo');
    const noGNSS = gcps.filter((g) => g.type !== 'base' && (!g.x || !g.y));
    if (noGNSS.length) add(2, 'Georreferenciación', `${noGNSS.length} puntos solo tienen el GPS del teléfono (±3–5 m). Para el RMSE de la tesis escribe las coordenadas del GNSS.`, 'protocolo');
    const inv = field.filter((t) => t.latitude).map((t) => [t.latitude, t.longitude]), cp = ctl.filter((g) => g.latitude).map((g) => [g.latitude, g.longitude]);
    if (cp.length >= 3 && inv.length >= 10) {
      const I = extentM(inv), G = extentM(cp);
      if (I[0] > 20 && I[1] > 20 && (G[0] < 0.5 * I[0] || G[1] < 0.5 * I[1])) add(2, 'Georreferenciación', `Los GCP cubren ${G[0].toFixed(0)} × ${G[1].toFixed(0)} m de un área de ${I[0].toFixed(0)} × ${I[1].toFixed(0)} m. Ubícalos en las esquinas y el centro para que el ajuste no se deforme en los bordes.`, 'protocolo');
    }
  }
  // 6 · Sanidad
  const recent = crops.filter((c) => Date.now() - new Date(c.createdAt) < 14 * 864e5);
  const severe = recent.filter((c) => c.severity >= 3);
  if (severe.length) add(0, 'Sanidad', `${severe.length} monitoreos con severidad ≥ 3/5 en los últimos 14 días. Verifica en campo y define el control.`, 'sanidad');
  const unconf = crops.filter((c) => c.aiLabel && !c.diagnosisConfirmed);
  if (unconf.length) add(2, 'IA', `${unconf.length} diagnósticos de IA sin confirmar. Confirmarlos (o corregirlos) mejora el próximo entrenamiento.`, 'sanidad');
  // 7 · Lotes
  if (!lots.length && (trees.length || crops.length)) add(2, 'Lotes', 'Dibuja el lote para tener área, NDVI satelital, clima y plan de vuelo.', 'lotes');
  // 8 · Respaldo (conteo de toda la app)
  if (session.local) {
    if (trees.length || crops.length) add(2, 'Respaldo', 'Estás usando la app sin cuenta: los datos solo están en este dispositivo. Crea una cuenta (Perfil) para respaldarlos en la nube.');
  } else {
    const n = pending().length;
    if (n > 0) {
      const last = kv.get('lastSync'); const old = !last || Date.now() - new Date(last) > 7 * 864e5;
      add(n > 50 || old ? 1 : 2, 'Respaldo', `${n} registros de la app sin respaldar${old ? ' y más de 7 días sin sincronizar' : ''}. Toca «Sincronizar» con conexión.`);
    }
  }
  // 9 · Análisis
  const ready = sample.length > 0 && !pendingM.length && !incomplete.length && gcps.filter((g) => g.type === 'control').length >= 5 && gcps.filter((g) => g.type === 'validación').length >= 5;
  if (ready && !lidar.length) add(2, 'Análisis', 'La campaña de campo está completa. Exporta el paquete y corre el análisis con la nube de DJI Terra.', 'protocolo');
  const imp = imported(pid);
  if (lidar.length && !imp.length) add(2, 'Análisis', 'Importa también consejos.csv del análisis para ver aquí las recomendaciones del procesamiento.', 'importar');

  return [...a, ...imp].map((x, i) => [x, i]).sort((p, q) => p[0].priority - q[0].priority || p[1] - q[1]).map((p) => p[0]);
}
