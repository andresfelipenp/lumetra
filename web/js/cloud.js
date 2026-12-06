// Supabase (REST, sin dependencias): cuentas, sincronización, archivos y administración.
// Usa las mismas tablas y funciones que la app iOS (supabase/esquema.sql).
import { kv, ingest, pending, payload, markSynced, emitChange, putFile, getFile } from './core.js';
import { CONFIG } from './config.js';

const clean = (v) => (v && !String(v).startsWith('__') ? String(v).trim() : '');
export const cfg = {
  get url() { return (kv.get('cfg_supabaseURL') || clean(CONFIG.supabaseURL)).replace(/\/+$/, ''); },
  get key() { return kv.get('cfg_supabaseAnonKey') || clean(CONFIG.supabaseAnonKey); },
  get cdseId() { return kv.get('cfg_cdseClientID') || ''; },
  get cdseSecret() { return kv.get('cfg_cdseClientSecret') || ''; },
  get ok() { return !!(this.url && this.key); },
};

function translate(m) {
  const l = String(m).toLowerCase();
  if (l.includes('invalid login')) return 'Correo o contraseña incorrectos.';
  if (l.includes('banned')) return 'Tu acceso fue restringido por el administrador.';
  if (l.includes('registros están cerrados') || l.includes('database error saving new user')) return 'Los registros de nuevas cuentas están cerrados por el administrador.';
  if (l.includes('solo el administrador')) return 'Solo el administrador puede hacer esto.';
  if (l.includes('already registered')) return 'Ese correo ya tiene cuenta. Usa «Ingresar».';
  if (l.includes('email not confirmed')) return 'Confirma tu correo (revisa la bandeja de entrada) y vuelve a ingresar.';
  if (l.includes('password') && l.includes('6')) return 'La contraseña debe tener al menos 6 caracteres.';
  if (l.includes('jwt')) return 'Sesión vencida. Vuelve a ingresar.';
  if (l.includes('payload too large') || l.includes('maximum allowed size')) return 'Archivo demasiado grande para la nube (máx. 50 MB).';
  if (l.includes('failed to fetch') || l.includes('networkerror') || l.includes('load failed')) return 'Sin conexión a internet. Los datos quedan guardados en este dispositivo.';
  return m;
}

async function req(path, { method = 'GET', json, token, headers = {}, body, raw = false } = {}) {
  if (!cfg.ok) throw new Error('Falta conectar la nube (Perfil → Conexiones).');
  const h = { apikey: cfg.key, Authorization: 'Bearer ' + (token || cfg.key), ...headers };
  if (json !== undefined) { h['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  let r;
  try { r = await fetch(cfg.url + path, { method, headers: h, body }); }
  catch (e) { throw new Error(translate(e.message)); }
  if (raw) { if (!r.ok) throw new Error('Archivo no disponible en la nube.'); return r; }
  const txt = await r.text();
  let d = null; try { d = txt ? JSON.parse(txt) : null; } catch { d = txt; }
  if (!r.ok) throw new Error(translate((d && (d.msg || d.message || d.error_description || d.error)) || 'Error ' + r.status));
  return d;
}

// ---------- sesión ----------
export const session = {
  get user() { return kv.get('user'); },
  get local() { return kv.get('user')?.local === true; },
  get loggedIn() { return !!kv.get('user'); },
  get profile() { return kv.get('profile'); },
  get isAdmin() { return kv.get('profile')?.role === 'admin'; },
};

function store(r) {
  if (!r?.access_token || !r?.user?.id) throw new Error('Respuesta de sesión incompleta.');
  kv.set('sb', { access: r.access_token, refresh: r.refresh_token, exp: Date.now() + ((r.expires_in || 3600) - 60) * 1000, uid: r.user.id });
  const u = { id: r.user.id, email: r.user.email || '', name: r.user.user_metadata?.name || '' };
  kv.set('user', u); return u;
}

export async function token() {
  const s = kv.get('sb');
  if (!s) throw new Error('Sin sesión. Ingresa con tu cuenta.');
  if (Date.now() < s.exp) return s.access;
  const r = await req('/auth/v1/token?grant_type=refresh_token', { method: 'POST', json: { refresh_token: s.refresh } });
  store(r); return kv.get('sb').access;
}
const authed = async (path, o = {}) => req(path, { ...o, token: await token() });

export async function login(email, password) {
  const r = await req('/auth/v1/token?grant_type=password', { method: 'POST', json: { email: email.trim().toLowerCase(), password } });
  store(r); await refreshProfile();
}
export function passwordProblem(p) {
  if (p.length < 8) return 'La contraseña debe tener al menos 8 caracteres.';
  if (!/[a-zA-Z]/.test(p) || !/[0-9]/.test(p)) return 'La contraseña debe combinar letras y números.';
  return null;
}
export async function register(name, email, password) {
  const pb = passwordProblem(password); if (pb) throw new Error(pb);
  const r = await req('/auth/v1/signup', { method: 'POST', json: { email: email.trim().toLowerCase(), password, data: { name } } });
  if (r?.access_token) { store(r); await refreshProfile(); return null; }
  return 'Cuenta creada. Revisa tu correo para confirmarla y luego ingresa.';
}
export const resetPassword = (email) => req('/auth/v1/recover', { method: 'POST', json: { email: email.trim().toLowerCase() } });
export async function changePassword(p) { const pb = passwordProblem(p); if (pb) throw new Error(pb); await authed('/auth/v1/user', { method: 'PUT', json: { password: p } }); }
export async function refreshProfile() {
  const p = await authed('/rest/v1/rpc/my_profile', { method: 'POST', json: {} });
  if (p) {
    kv.set('profile', p);
    if (p.status === 'suspended') { logout(); throw new Error('Tu acceso fue restringido por el administrador.'); }
  }
  return p;
}
export function useLocally() { kv.set('user', { id: 'local', email: '', name: 'Sin cuenta', local: true }); kv.del('sb'); }
export function logout() { ['sb', 'user', 'profile'].forEach(kv.del); }

// ---------- sincronización ----------
export const syncState = { running: false, log: [] };
const addLog = (s) => { syncState.log.unshift(new Date().toLocaleTimeString('es-CO') + ' · ' + s); syncState.log.length = Math.min(syncState.log.length, 40); };

export async function sync() {
  if (syncState.running || !session.loggedIn || session.local || !cfg.ok || !navigator.onLine) return;
  syncState.running = true; emitChange();
  try {
    const up = pending().map((r) => [r, JSON.stringify(payload(r))]);
    // lotes de hasta 200 registros o ~1,5 MB (los recorridos traen muchos puntos)
    for (let i = 0; i < up.length;) {
      const chunk = []; let bytes = 0;
      while (i < up.length && chunk.length < 200 && (chunk.length === 0 || bytes + up[i][1].length < 1.5e6)) { chunk.push(up[i]); bytes += up[i][1].length; i++; }
      await authed('/rest/v1/rpc/upsert_records', { method: 'POST', body: `{"recs":[${chunk.map((c) => c[1]).join(',')}]}`, headers: { 'Content-Type': 'application/json' } });
      await markSynced(chunk.map(([r]) => [r.id, r._rev || 0]));
    }
    if (up.length) addLog(`Subidos ${up.length} registros`);
    let since = kv.get('lastPull') || '1970-01-01T00:00:00Z', nIn = 0;
    for (;;) {
      const rows = await authed(`/rest/v1/records?select=data,updated_at&updated_at=gt.${encodeURIComponent(since)}&order=updated_at.asc&limit=500`);
      for (const row of rows || []) { if (await ingest(row.data)) nIn++; since = row.updated_at; }
      kv.set('lastPull', since);
      if (!rows || rows.length < 500) break;
    }
    if (nIn) addLog(`Descargados ${nIn} registros`);
    kv.set('lastSync', new Date().toISOString());
    addLog('Sincronización completa ✅');
    refreshProfile().catch(() => {});
  } catch (e) { addLog('⚠️ ' + e.message); throw e; }
  finally { syncState.running = false; emitChange(); }
}
export async function testConnection() {
  try { await req('/rest/v1/rpc/ping', { method: 'POST', json: {} }); return '✅ Conectado a Supabase'; }
  catch (e) { return '❌ ' + e.message; }
}

// ---------- archivos (bucket privado «archivos/<uid>/…») ----------
const path = (name) => `${kv.get('sb')?.uid}/${encodeURIComponent(name)}`;
export async function uploadFile(name, blob) {
  await putFile(name, blob);
  if (!session.loggedIn || session.local || !cfg.ok) return false;
  if (blob.size > 48 * 1024 * 1024) throw new Error('El archivo supera 48 MB: queda solo en este dispositivo.');
  await authed('/storage/v1/object/archivos/' + path(name), { method: 'POST', body: blob, headers: { 'Content-Type': blob.type || 'application/octet-stream', 'x-upsert': 'true' } });
  return true;
}
export async function loadFile(name) {
  const local = await getFile(name); if (local) return local;
  const r = await authed('/storage/v1/object/authenticated/archivos/' + path(name), { raw: true });
  const b = await r.blob(); await putFile(name, b); return b;
}

// ---------- administración (solo el dueño) ----------
export const admin = {
  users: () => authed('/rest/v1/rpc/admin_list_users', { method: 'POST', json: {} }),
  setStatus: (id, suspended) => authed('/rest/v1/rpc/admin_set_status', { method: 'POST', json: { target: id, nuevo: suspended ? 'suspended' : 'active' } }),
  async remove(id) {
    const files = await authed('/storage/v1/object/list/archivos', { method: 'POST', json: { prefix: id, limit: 1000 } }).catch(() => []);
    const names = (files || []).map((f) => `${id}/${f.name}`);
    if (names.length) await authed('/storage/v1/object/archivos', { method: 'DELETE', json: { prefixes: names } });
    await authed('/rest/v1/rpc/admin_delete_user', { method: 'POST', json: { target: id } });
  },
  async config() { const rows = await req('/rest/v1/app_config?select=key,value'); return Object.fromEntries((rows || []).map((r) => [r.key, r.value])); },
  setConfig: (key, value) => authed('/rest/v1/app_config?key=eq.' + encodeURIComponent(key), { method: 'PATCH', json: { value, updated_at: new Date().toISOString() } }),
};

// ---------- Copernicus (NDVI Sentinel-2) ----------
let cdseTok = null;
async function cdseToken() {
  if (cdseTok && cdseTok.exp > Date.now()) return cdseTok.t;
  if (!cfg.cdseId || !cfg.cdseSecret) throw new Error('Configura tu cuenta gratuita de Copernicus en Perfil → Conexiones.');
  let r;
  try {
    r = await fetch('https://identity.dataspace.copernicus.eu/auth/realms/CDSE/protocol/openid-connect/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: cfg.cdseId, client_secret: cfg.cdseSecret }) });
  } catch { throw new Error('El navegador no pudo contactar a Copernicus (red o bloqueo del servicio). En la app iOS el NDVI funciona igual.'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) throw new Error('Copernicus rechazó las credenciales (revisa Client ID y secret).');
  cdseTok = { t: d.access_token, exp: Date.now() + ((d.expires_in || 600) - 60) * 1000 };
  return cdseTok.t;
}
const CRS = 'http://www.opengis.net/def/crs/OGC/1.3/CRS84';
const geom = (pts) => { const ring = pts.map((p) => [p.lon, p.lat]); ring.push(ring[0]); return { type: 'Polygon', coordinates: [ring] }; };
const STATS = `//VERSION=3
function setup(){return{input:[{bands:["B04","B08","SCL","dataMask"]}],output:[{id:"ndvi",bands:1,sampleType:"FLOAT32"},{id:"dataMask",bands:1}]};}
function evaluatePixel(s){var bad=[0,1,3,8,9,10,11].indexOf(s.SCL)>=0;var den=s.B08+s.B04;var ndvi=den===0?0:(s.B08-s.B04)/den;return{ndvi:[ndvi],dataMask:[(s.dataMask===1&&!bad)?1:0]};}`;
export async function ndviSeries(pts, days = 365) {
  const to = new Date(), from = new Date(Date.now() - days * 864e5);
  const body = { input: { bounds: { geometry: geom(pts), properties: { crs: CRS } }, data: [{ type: 'sentinel-2-l2a', dataFilter: { maxCloudCoverage: 80, mosaickingOrder: 'leastCC' } }] },
    aggregation: { timeRange: { from: from.toISOString(), to: to.toISOString() }, aggregationInterval: { of: 'P1D' }, evalscript: STATS, resx: 0.0001, resy: 0.0001 } };
  const r = await fetch('https://sh.dataspace.copernicus.eu/api/v1/statistics', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: 'Bearer ' + await cdseToken() }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d?.error?.message || 'Error del servicio satelital');
  const out = [];
  for (const it of d.data || []) {
    const st = it.outputs?.ndvi?.bands?.B0?.stats; if (!st) continue;
    const n = st.sampleCount || 0, nd = st.noDataCount || 0;
    if (!n || !Number.isFinite(st.mean)) continue;
    const valid = (n - nd) / n; if (valid < 0.6) continue;
    out.push({ date: it.interval.from, mean: st.mean, min: st.min, max: st.max, std: st.stDev || 0, validPct: valid * 100 });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
export async function ndviImage(pts, days = 45) {
  const script = `//VERSION=3
function setup(){return{input:["B04","B08","SCL","dataMask"],output:{bands:4}};}
var ramp=[[-0.2,0xA0522D],[0.1,0xD2B48C],[0.25,0xF4E04D],[0.4,0xA6D96A],[0.6,0x4CAF50],[0.8,0x1B5E20]];var viz=new ColorRampVisualizer(ramp);
function evaluatePixel(s){var bad=[0,1,3,8,9,10,11].indexOf(s.SCL)>=0;if(s.dataMask===0)return[0,0,0,0];if(bad)return[0.85,0.85,0.85,1];var c=viz.process((s.B08-s.B04)/(s.B08+s.B04));return[c[0],c[1],c[2],1];}`;
  const lats = pts.map((p) => p.lat), lons = pts.map((p) => p.lon);
  const hM = (Math.max(...lats) - Math.min(...lats)) * 111320, wM = (Math.max(...lons) - Math.min(...lons)) * 111320 * Math.cos(lats[0] * Math.PI / 180);
  const pxW = Math.max(1, wM / 10), pxH = Math.max(1, hM / 10), f = Math.min(6, 512 / Math.max(pxW, pxH));
  const w = Math.round(Math.max(32, pxW * f)), h = Math.round(Math.max(32, pxH * f));
  const to = new Date(), from = new Date(Date.now() - days * 864e5);
  const body = { input: { bounds: { geometry: geom(pts), properties: { crs: CRS } }, data: [{ type: 'sentinel-2-l2a', dataFilter: { timeRange: { from: from.toISOString(), to: to.toISOString() }, maxCloudCoverage: 60, mosaickingOrder: 'leastCC' } }] },
    output: { width: w, height: h, responses: [{ identifier: 'default', format: { type: 'image/png' } }] }, evalscript: script };
  const r = await fetch('https://sh.dataspace.copernicus.eu/api/v1/process', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'image/png', Authorization: 'Bearer ' + await cdseToken() }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error('No hay imagen despejada reciente para este lote.');
  return { blob: await r.blob(), bounds: [[Math.min(...lats), Math.min(...lons)], [Math.max(...lats), Math.max(...lons)]] };
}

// ---------- clima (Open-Meteo, sin clave) ----------
export async function weather(lat, lon) {
  const q = new URLSearchParams({ latitude: lat.toFixed(5), longitude: lon.toFixed(5),
    hourly: 'temperature_2m,relative_humidity_2m,precipitation_probability,precipitation,wind_speed_10m',
    daily: 'temperature_2m_max,temperature_2m_min,precipitation_sum,et0_fao_evapotranspiration',
    past_days: '92', forecast_days: '7', timezone: 'auto', wind_speed_unit: 'kmh' });
  const r = await fetch('https://api.open-meteo.com/v1/forecast?' + q);
  if (!r.ok) throw new Error('No se pudo obtener el clima (¿hay internet?).');
  const d = await r.json();
  const H = d.hourly || {}, now = Date.now() - 36e5, lim = Date.now() + 48 * 36e5;
  // las horas vienen en hora local del sitio; se interpretan con su desfase UTC
  const off = (d.utc_offset_seconds || 0) * 1000;
  const T = (s) => Date.parse(s + 'Z') - off;
  let hours = (H.time || []).map((t, i) => ({ time: T(t), temp: H.temperature_2m[i], rh: H.relative_humidity_2m[i], rainProb: H.precipitation_probability?.[i] ?? 0, rain: H.precipitation?.[i] ?? 0, wind: H.wind_speed_10m[i] }))
    .filter((x) => x.time >= now && x.time <= lim);
  // Ventana de aplicación (guía general): viento 3–15 km/h, T < 30 °C, HR ≥ 50 %, sin lluvia esa hora ni prob. ≥ 30 % en las 3 siguientes.
  hours = hours.map((x, i) => ({ ...x, sprayOK: x.wind >= 3 && x.wind <= 15 && x.temp < 30 && x.rh >= 50 && hours.slice(i, i + 4).every((y) => y.rainProb < 30 && y.rain < 0.1) }));
  const D = d.daily || {}, today = new Date().toISOString().slice(0, 10);
  const days = (D.time || []).map((t, i) => ({ date: t, tmax: D.temperature_2m_max[i], tmin: D.temperature_2m_min[i], rain: D.precipitation_sum[i] || 0, et0: D.et0_fao_evapotranspiration[i] || 0 }));
  return { hours, past: days.filter((x) => x.date < today), forecast: days.filter((x) => x.date >= today) };
}

// ---------- en vivo (Supabase Realtime, canal «broadcast») ----------
/**
 * Canal en vivo entre el celular del tractor y el monitor (otro celular o el PC).
 * Usa el protocolo Phoenix de Supabase Realtime por WebSocket, sin librerías.
 * Si se cae la señal, reintenta solo; los datos del recorrido quedan guardados en el teléfono igualmente.
 */
export class LiveChannel {
  constructor(code, onMsg, onState = () => {}) {
    this.topic = 'realtime:lumetra-' + String(code).toUpperCase(); this.onMsg = onMsg; this.onState = onState;
    this.ref = 0; this.closed = false; this.joined = false; this.retry = 1000; this.connect();
  }
  connect() {
    if (this.closed || !cfg.ok) { this.onState(cfg.ok ? 'cerrado' : 'sin nube'); return; }
    const url = cfg.url.replace(/^http/, 'ws') + '/realtime/v1/websocket?apikey=' + encodeURIComponent(cfg.key) + '&vsn=1.0.0';
    let ws; try { ws = new WebSocket(url); } catch { return this.later(); }
    this.ws = ws; this.onState('conectando');
    ws.onopen = async () => {
      let access_token; try { if (session.loggedIn && !session.local) access_token = await token(); } catch {}
      this.send({ topic: this.topic, event: 'phx_join', payload: { config: { broadcast: { self: false, ack: false }, presence: { key: '' }, private: false }, ...(access_token ? { access_token } : {}) } });
      this.hb = setInterval(() => this.send({ topic: 'phoenix', event: 'heartbeat', payload: {} }), 25000);
    };
    ws.onmessage = (e) => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.event === 'phx_reply' && m.topic === this.topic && m.payload?.status === 'ok' && !this.joined) { this.joined = true; this.retry = 1000; this.onState('en vivo'); this.onJoin?.(); }
      else if (m.event === 'phx_reply' && m.payload?.status === 'error') this.onState('error: ' + (m.payload?.response?.reason || 'canal'));
      else if (m.event === 'broadcast' && m.topic === this.topic) this.onMsg(m.payload?.event, m.payload?.payload);
    };
    ws.onclose = () => { clearInterval(this.hb); this.joined = false; if (!this.closed) { this.onState('sin señal, reintentando'); this.later(); } };
    ws.onerror = () => { try { ws.close(); } catch {} };
  }
  later() { clearTimeout(this.rt); this.rt = setTimeout(() => this.connect(), this.retry); this.retry = Math.min(this.retry * 2, 30000); }
  send(o) { if (this.ws?.readyState === 1) { this.ws.send(JSON.stringify({ ...o, ref: String(++this.ref) })); return true; } return false; }
  /** Emite un evento; devuelve false si no hay conexión (no se encola: lo en vivo es lo último). */
  emit(event, payload) { return this.joined && this.send({ topic: this.topic, event: 'broadcast', payload: { type: 'broadcast', event, payload } }); }
  close() { this.closed = true; clearTimeout(this.rt); clearInterval(this.hb); try { this.send({ topic: this.topic, event: 'phx_leave', payload: {} }); this.ws?.close(); } catch {} }
}
export const liveCode = () => { const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let s = ''; const r = crypto.getRandomValues(new Uint8Array(6)); r.forEach((v) => (s += a[v % a.length])); return s; };
