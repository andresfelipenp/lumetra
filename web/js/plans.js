// Planes y funciones por cuenta (supabase/migracion_cuentas.sql).
// El servidor decide (RLS, service_use y la Edge Function); aquí solo se ocultan o bloquean pantallas
// con lo último que se supo de la cuenta, guardado en el teléfono para que funcione sin señal.
import { kv } from './core.js';

/** Catálogo: clave → nombre, ícono y rutas que abre. Debe coincidir con app_config.funciones. */
export const FEATURES = {
  satelite:   { name: 'Satélite (NDVI, zonas, comparar fechas)', ic: '🛰️', re: /\/sat(\/|$)|\/comparar\/|\/capas$|\/cosecha$|\/indices3(\/|$)|\/resolucion(\/|$)|\/cambios(\/|$)/ },
  maquinaria: { name: 'Maquinaria (recorridos, monitor, rendimiento)', ic: '🚜', re: /\/recorrido|^#\/monitor|\/rendimiento$|\/maquinaria$|\/maquina\// },
  ia:         { name: 'Diagnóstico con IA', ic: '🤖', re: /\/ia$|\/nativa\/ia$/ },
  lidar:      { name: 'Mediciones LiDAR (árbol, acopio, sección, escáner)', ic: '📡', re: /\/nativa\/(arbol|acopio|seccion|escaner)$/ },
  dron:       { name: 'Dron (vuelos, fotos, piedras)', ic: '🛸', re: /\/vuelo$|\/piedras$|\/dron(\/|$)|\/conteo(\/|$)|\/imagen$/ },
  sig:        { name: 'SIG tipo ArcGIS', ic: '🗺️', re: /\/sig(\/|$)/ },
  gps:        { name: 'Ubicación precisa y dispositivos (RTK, NTRIP)', ic: '📍', re: /\/ubicacion$|\/marco$|\/poligonal$|\/amarre$|\/control$|^#\/dispositivos$|\/gps$/ },
  agricola:   { name: 'Ingeniería agrícola (riego, fertilización, erosión, costos, gemelo 3D)', ic: '💧', re: /\/eto(\/|$)|\/balance(\/|$)|\/riego$|^#\/t\/disenoriego$|\/fertil(\/|$)|\/erosion(\/|$)|\/costos(\/|$)|\/gemelo(\/|$)|\/entorno(\/|$)/ },
  civil:      { name: 'Obra civil', ic: '🏗️', re: /\/civil\/|^#\/b\/6$/ },
  carbono:    { name: 'Carbono MRV', ic: '🌳', re: /\/carbono(\/|$)|\/parcela\/|\/monitoreo\// },
  informes:   { name: 'Informes PDF y Excel', ic: '📄', re: /\/reporte(\/|$)|\/excel|\/informe$/ },
  equipo:     { name: 'Equipo, tareas y calendario', ic: '👥', re: /\/equipo$|\/tareas$|\/tarea\/|\/calendario$/ },
  inventario: { name: 'Inventario y formularios', ic: '📦', re: /\/inventario$|\/insumo\/|\/formularios?(\/|$)|\/respuesta\// },
};
export const FEATURE_KEYS = Object.keys(FEATURES);
const ALL = FEATURE_KEYS;
/** Funciones del modo sin cuenta si no se ha podido leer el plan «gratis». */
const LOCAL_DEFAULT = ['agricola', 'informes'];

/** Lo que se sabe de la cuenta: null = aún no hay sistema de planes (todo permitido, como antes). */
export const access = {
  get info() { return kv.get('access') || null; },
  get local() { return kv.get('user')?.local === true; },
  /** Funciones permitidas ahora mismo en este dispositivo. */
  features() {
    if (this.local) {
      const plans = kv.get('plans');
      if (!plans) return ALL; // la nube aún no tiene planes: no se restringe nada
      return plans.find((p) => p.id === 'gratis')?.features || LOCAL_DEFAULT;
    }
    const a = this.info;
    if (!a) return ALL;
    if (a.role === 'admin') return ALL;
    return a.features || [];
  },
  has(f) { return this.features().includes(f); },
  /** Motivo por el que la cuenta no puede trabajar (vencida o restringida), o ''. */
  blocked() {
    const a = this.info;
    if (!a || this.local || a.role === 'admin') return '';
    if (a.status === 'suspended') return 'suspendida';
    if (a.expires_at && new Date(a.expires_at) < new Date()) return 'vencida';
    return '';
  },
  /** Días que faltan para que venza el acceso (null si no vence). */
  daysLeft() {
    const a = this.info; if (!a?.expires_at || a.role === 'admin') return null;
    return Math.ceil((new Date(a.expires_at) - Date.now()) / 864e5);
  },
};

/** Función que exige una ruta (o null si es libre). */
export function featureFor(hash) {
  for (const k of FEATURE_KEYS) if (FEATURES[k].re.test(hash)) return k;
  return null;
}
export const allowed = (hash) => { const f = featureFor(hash); return !f || access.has(f); };
