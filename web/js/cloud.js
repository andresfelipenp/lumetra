// Supabase (REST, sin dependencias): cuentas, sincronización, archivos y administración.
// Usa las mismas tablas y funciones que la app iOS (supabase/esquema.sql).
import { kv, ingest, pending, payload, markSynced, emitChange, putFile, getFile } from './core.js';
import { CONFIG } from './config.js';
import * as FREE from './sat-free.js';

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
  // con señal débil una petición puede quedar colgada minutos: se corta y queda para la próxima sincronización
  const ctl = new AbortController(), tmo = setTimeout(() => ctl.abort(), body instanceof Blob || raw ? 180000 : 30000);
  let r;
  try { r = await fetch(cfg.url + path, { method, headers: h, body, signal: ctl.signal }); }
  catch (e) { clearTimeout(tmo); throw new Error(e.name === 'AbortError' ? 'La conexión es muy lenta. Los datos quedan guardados y se suben solos cuando mejore la señal.' : translate(e.message)); }
  if (raw) { clearTimeout(tmo); if (!r.ok) throw new Error('Archivo no disponible en la nube.'); return r; }
  let txt;
  try { txt = await r.text(); } catch { throw new Error('La conexión es muy lenta. Los datos quedan guardados y se suben solos cuando mejore la señal.'); } finally { clearTimeout(tmo); }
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
  kv.set('user', u);
  // dentro de la app nativa: devolverle la sesión renovada (Supabase invalida el refresh token anterior)
  try { window.webkit?.messageHandlers?.lumetra?.postMessage({ type: 'session', access: r.access_token, refresh: r.refresh_token, expiresIn: r.expires_in || 3600, uid: r.user.id, email: u.email, name: u.name }); } catch {}
  return u;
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
  await refreshAccess();
  return p;
}
/** Plan, funciones, cupo y vencimiento de la cuenta (migracion_cuentas.sql). Si la base aún no la tiene, no restringe nada. */
export async function refreshAccess() {
  try { const a = await authed('/rest/v1/rpc/my_access', { method: 'POST', json: {} }); if (a) kv.set('access', a); }
  catch (e) { if (/could not find|not found|404|does not exist/i.test(e.message)) kv.del('access'); }
  await refreshPlans();
  await checkSatServer();
  return kv.get('access');
}
export async function refreshPlans() {
  if (!cfg.ok || !navigator.onLine) return;
  try { const pl = await req('/rest/v1/app_plans?select=id,name,features,quotas,sort&order=sort'); if (Array.isArray(pl)) kv.set('plans', pl); }
  catch (e) { if (/could not find|not found|404|does not exist/i.test(e.message)) kv.del('plans'); }
}
export function useLocally() { kv.set('user', { id: 'local', email: '', name: 'Sin cuenta', local: true }); kv.del('sb'); try { window.webkit?.messageHandlers?.lumetra?.postMessage({ type: 'local' }); } catch {} }
export function logout() { ['sb', 'user', 'profile', 'access', 'inbox', 'msgSeen', 'msgSeenInit', 'pendingAccounts', 'pendingSeen'].forEach(kv.del); try { window.webkit?.messageHandlers?.lumetra?.postMessage({ type: 'logout' }); } catch {} }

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
    // proyectos compartidos conmigo: si aparece uno nuevo se descarga todo su historial
    try {
      const mine = (await team.myProjects()) || [], known = kv.get('teamProjects', []), ids = mine.map((m) => String(m.project_id).toUpperCase());
      kv.set('teamRoles', Object.fromEntries(mine.map((m) => [String(m.project_id).toUpperCase(), m.role])));
      if (ids.some((id) => !known.includes(id))) { kv.del('lastPull'); addLog('Proyecto compartido nuevo: descargando su historial'); }
      kv.set('teamProjects', ids);
    } catch { /* migración de equipo aún no aplicada en Supabase */ }
    let since = kv.get('lastPull') || '1970-01-01T00:00:00Z', nIn = 0;
    for (;;) {
      const rows = await authed(`/rest/v1/records?select=data,updated_at&updated_at=gt.${encodeURIComponent(since)}&order=updated_at.asc&limit=500`);
      for (const row of rows || []) { if (await ingest(row.data)) nIn++; since = row.updated_at; }
      kv.set('lastPull', since);
      if (!rows || rows.length < 500) break;
    }
    if (nIn) addLog(`Descargados ${nIn} registros`);
    await flushFiles();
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
async function sendFile(name, blob) {
  await authed('/storage/v1/object/archivos/' + path(name), { method: 'POST', body: blob, headers: { 'Content-Type': blob.type || 'application/octet-stream', 'x-upsert': 'true' } });
}
const fileQueue = { get: () => kv.get('pendingFiles') || [], add(n) { const q = this.get(); if (!q.includes(n)) { q.push(n); kv.set('pendingFiles', q); } }, del(n) { kv.set('pendingFiles', this.get().filter((x) => x !== n)); } };
export async function uploadFile(name, blob) {
  await putFile(name, blob);
  if (!session.loggedIn || session.local || !cfg.ok) return false;
  if (blob.size > 48 * 1024 * 1024) throw new Error('El archivo supera 48 MB: queda solo en este dispositivo.');
  // sin señal (o si falla) queda en cola y sube en la próxima sincronización
  if (!navigator.onLine) { fileQueue.add(name); return false; }
  try { await sendFile(name, blob); return true; } catch { fileQueue.add(name); return false; }
}
async function flushFiles() {
  let n = 0;
  for (const name of fileQueue.get()) {
    const b = await getFile(name).catch(() => null);
    if (!b) { fileQueue.del(name); continue; }
    try { await sendFile(name, b); fileQueue.del(name); n++; } catch { break; }
  }
  if (n) addLog(`Subidos ${n} archivos (fotos o nubes)`);
}
export async function loadFile(name) {
  const local = await getFile(name); if (local) return local;
  const r = await authed('/storage/v1/object/authenticated/archivos/' + path(name), { raw: true });
  const b = await r.blob(); await putFile(name, b); return b;
}

// ---------- administración (solo el dueño) ----------
// ---------- equipo por proyecto (supabase/migracion_equipo.sql) ----------
const U = (v) => String(v || '').toLowerCase();
export const team = {
  myProjects: () => authed('/rest/v1/rpc/team_my_projects', { method: 'POST', json: {} }),
  members: (pid) => authed('/rest/v1/rpc/team_members', { method: 'POST', json: { pid: U(pid) } }),
  invite: (pid, mail, rol, nombre = '') => authed('/rest/v1/rpc/team_invite', { method: 'POST', json: { pid: U(pid), mail, rol, nombre } }),
  remove: (pid, mail) => authed('/rest/v1/rpc/team_remove', { method: 'POST', json: { pid: U(pid), mail } }),
  /** Rol en el proyecto: 'dueno' si es mío o trabajo sin cuenta; si no, el de la invitación. */
  role(pid) { const r = kv.get('teamRoles', {})[String(pid).toUpperCase()]; return r || 'dueno'; },
  canManage(pid) { return ['dueno', 'admin'].includes(team.role(pid)); },
  canEdit(pid) { return team.role(pid) !== 'lector'; },
};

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
  // planes, funciones por cuenta, cupos y vencimiento (migracion_cuentas.sql)
  accounts: () => authed('/rest/v1/rpc/admin_list_accounts', { method: 'POST', json: {} }),
  /** cambios: { new_plan, add_features, del_features, new_quotas, new_expires_at, clear_expiry, new_notes } */
  updateAccount: (target, cambios) => authed('/rest/v1/rpc/admin_update_account', { method: 'POST', json: { target, ...cambios } }),
  plans: () => authed('/rest/v1/app_plans?select=id,name,features,quotas,sort&order=sort'),
  savePlan: (p) => authed('/rest/v1/rpc/admin_save_plan', { method: 'POST', json: { pid: p.id, pname: p.name, pfeatures: p.features, pquotas: p.quotas || {}, psort: p.sort || 0 } }),
  usage: (meses = 3) => authed('/rest/v1/rpc/admin_usage', { method: 'POST', json: { meses } }),
  serviceStatus: () => authed('/functions/v1/servicios/estado'),
  /** Mensaje a usuarios: aud 'todos' | 'plan' (pplan) | 'cuenta' (ptarget = id de la cuenta). Llega como aviso push y queda en el buzón. */
  sendMessage: (aud, ttl, txt, pplan = null, ptarget = null) => authed('/rest/v1/rpc/admin_send_message', { method: 'POST', json: { aud, ttl, txt, pplan, ptarget } }),
  sentMessages: (lim = 50) => authed('/rest/v1/rpc/admin_messages', { method: 'POST', json: { lim } }),
};

// ---------- buzón de mensajes del administrador ----------
export const inbox = {
  /** [{ id, title, body, created_at, audience, leido }] · sin migración devuelve [] */
  async list(lim = 100) { try { const r = await authed('/rest/v1/rpc/my_messages', { method: 'POST', json: { lim } }); kv.set('inbox', r || []); return r || []; } catch (e) { if (/404|PGRST202|does not exist/i.test(e.message)) return []; throw e; } },
  cached: () => kv.get('inbox', []),
  unread: () => kv.get('inbox', []).filter((m) => !m.leido).length,
  async read(mid) { await authed('/rest/v1/rpc/message_read', { method: 'POST', json: { mid } }); kv.set('inbox', kv.get('inbox', []).map((m) => (m.id === mid ? { ...m, leido: true } : m))); },
};

// ---------- avisos push al administrador (cuenta nueva por aprobar) ----------
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
export const push = {
  /** ¿Este dispositivo puede recibir avisos con la app cerrada? (PWA instalada o navegador de PC; no dentro de la app nativa) */
  supported: () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && !window.webkit?.messageHandlers?.lumetra,
  async active() { try { const r = await navigator.serviceWorker.getRegistration(); return !!(await r?.pushManager.getSubscription()); } catch { return false; } },
  async enable() {
    const c = await admin.config(), key = c.vapid_public;
    if (!key) throw new Error(session.isAdmin ? 'Primero genera las claves de avisos (abajo) y guárdalas en Supabase.' : 'Los avisos todavía no están configurados en Lumetra. Los mensajes igual quedan en tu buzón.');
    if ((await Notification.requestPermission()) !== 'granted') throw new Error('Permiso de notificaciones negado. Actívalo en los ajustes del navegador.');
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64u(key) });
    const j = sub.toJSON();
    await authed('/rest/v1/rpc/push_subscribe', { method: 'POST', json: { ep: j.endpoint, k: j.keys.p256dh, a: j.keys.auth } });
  },
  async disable() {
    const reg = await navigator.serviceWorker.getRegistration(), sub = await reg?.pushManager.getSubscription();
    if (!sub) return; await authed('/rest/v1/rpc/push_unsubscribe', { method: 'POST', json: { ep: sub.endpoint } }).catch(() => {}); await sub.unsubscribe();
  },
  /** Par de claves VAPID generado EN ESTE DISPOSITIVO (P-256). La pública se publica en app_config; la privada solo se muestra para guardarla en Supabase. */
  async generateKeys() {
    const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const pub = b64u(await crypto.subtle.exportKey('raw', k.publicKey)), jwk = await crypto.subtle.exportKey('jwk', k.privateKey);
    return { publicKey: pub, privateKey: jwk.d };
  },
};

// ---------- Copernicus (NDVI Sentinel-2) ----------
// Por defecto las imágenes salen con la cuenta GENERAL del negocio a través de la Edge Function «servicios»
// (las claves viven en el servidor). Si el usuario pone sus propias claves en Conexiones, se usan esas directo.
const SH_PATH = { process: 'process', statistics: 'statistics', catalog: 'catalog/1.0.0/search' };
export const satViaServer = () => !(cfg.cdseId && cfg.cdseSecret) && cfg.ok && !session.local && session.loggedIn;
/** Cuenta del negocio disponible: hay sesión, la función «servicios» tiene las claves y no se agotó el cupo hoy. */
export const useServer = () => satViaServer() && kv.get('satSrv')?.ok === true && !(kv.get('satSrvPause') > Date.now());
export const satAvailable = () => true; // siempre hay al menos la fuente gratuita (Planetary Computer)
/** ¿La función «servicios» del negocio está publicada y con claves? (se consulta al refrescar la cuenta) */
export async function checkSatServer() {
  if (!satViaServer() || !navigator.onLine) return;
  try { const d = await authed('/functions/v1/servicios/estado'); kv.set('satSrv', { ok: d?.sat === true, at: Date.now() }); }
  catch { kv.set('satSrv', { ok: false, at: Date.now() }); }
}
/** POST a Sentinel Hub (process | statistics | catalog). Devuelve la Response. */
export async function shFetch(kind, body, accept = kind === 'catalog' ? 'application/geo+json' : 'application/json') {
  const payload = typeof body === 'string' ? body : JSON.stringify(body);
  if (cfg.cdseId && cfg.cdseSecret) {
    return fetch('https://sh.dataspace.copernicus.eu/api/v1/' + SH_PATH[kind], { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: accept, Authorization: 'Bearer ' + await cdseToken() }, body: payload });
  }
  if (!satViaServer()) throw new Error('Las imágenes satelitales necesitan una cuenta de Lumetra: crea una o ingresa (Perfil).');
  const r = await fetch(cfg.url + '/functions/v1/servicios/sat/' + kind, { method: 'POST', headers: { apikey: cfg.key, 'Content-Type': 'application/json', Accept: accept, Authorization: 'Bearer ' + await token() }, body: payload });
  if (r.status === 403 || r.status === 429 || r.status === 503 || r.status === 401) {
    const d = await r.clone().json().catch(() => ({}));
    if (r.status === 429 || r.status === 403) refreshAccess().catch(() => {});
    // sin cupo o sin claves: el resto del día se usa la fuente gratuita
    if (r.status === 429 || r.status === 503) { kv.set('satSrvPause', Date.now() + 6 * 3600e3); throw new Error((d.error || 'Usaste tu cupo de imágenes de este mes.') + ' Mientras tanto se usa la fuente gratuita (Planetary Computer): vuelve a intentarlo.'); }
    throw new Error(d.error || 'No autorizado.');
  }
  if (r.status === 404 && !(r.headers.get('content-type') || '').includes('json')) throw new Error('El servicio satelital del negocio aún no está publicado.');
  return r;
}
let cdseTok = null;
export async function cdseToken() {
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
/** Polígono GeoJSON limpio: sin puntos repetidos seguidos, cerrado una sola vez y en sentido antihorario (RFC 7946). */
const geom = (pts) => {
  const ring = [];
  for (const p of pts) { const q = [+(+p.lon).toFixed(7), +(+p.lat).toFixed(7)]; const l = ring[ring.length - 1]; if (!l || l[0] !== q[0] || l[1] !== q[1]) ring.push(q); }
  if (ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]) ring.pop();
  let a = 0; for (let i = 0; i < ring.length; i++) { const [x1, y1] = ring[i], [x2, y2] = ring[(i + 1) % ring.length]; a += x1 * y2 - x2 * y1; }
  if (a < 0) ring.reverse();
  ring.push(ring[0]);
  return { type: 'Polygon', coordinates: [ring] };
};
/** Rectángulo que encierra el lote (respaldo si Copernicus no rasteriza el polígono). */
const boxGeom = (pts) => {
  const xs = pts.map((p) => +p.lon), ys = pts.map((p) => +p.lat), w = Math.min(...xs), e = Math.max(...xs), so = Math.min(...ys), n = Math.max(...ys);
  return { type: 'Polygon', coordinates: [[[w, so], [e, so], [e, n], [w, n], [w, so]]] };
};
/** Sin credenciales de Copernicus se usa Planetary Computer (gratis, sin cuenta). */
export const useFree = () => !(cfg.cdseId && cfg.cdseSecret) && !useServer();
export const satSourceName = () => (useFree() ? (FREE.freeProvider() === 'es' ? 'Sentinel-2 L2A · Earth Search (AWS)' : 'Sentinel-2 L2A · Microsoft Planetary Computer') : useServer() ? 'Sentinel-2 L2A · Copernicus Data Space (cuenta de Lumetra)' : 'Sentinel-2 L2A · Copernicus Data Space (tu cuenta)');
export async function ndviSeries(pts, days = 365) {
  if (useFree()) return (await satSeries(pts, 'NDVI', days)).filter((x) => x.validPct >= 60);
  let all = await shStatsSeries(pts, SAT_INDEX.NDVI.expr, days, 80, ['B04', 'B08']);
  if (allNoData(all)) all = await freeFallback(pts, 'NDVI', days, all.diag);
  const out = all.filter((x) => x.validPct >= 60); out.diag = all.diag; return out;
}
/** Copernicus respondió pero sin un solo píxel con dato en ninguna fecha. */
const allNoData = (a) => !a.length && a.diag && a.diag.fechas > 0 && a.diag.sinDato === a.diag.fechas;
/** Si Copernicus no da dato del lote, la serie sale de Planetary Computer (misma Sentinel-2 L2A, gratis). */
async function freeFallback(pts, index, days, diag) {
  try {
    const G = satGrid(pts), r = await FREE.freeSeries(pts, G, FREE.polyMask(G, pts), SAT_INDEX[index].expr, days);
    Object.defineProperty(r, 'diag', { value: { ...diag, via: 'gratis' }, enumerable: false, configurable: true }); return r;
  } catch { const r = []; Object.defineProperty(r, 'diag', { value: diag, enumerable: false, configurable: true }); return r; }
}
/**
 * Serie de un índice con la API estadística de Sentinel Hub.
 * La máscara de nubes (SCL) NO va en dataMask: va en una salida «clear» (1 despejado / 0 nube), y dataMask es solo
 * «hay dato del satélite en el lote». Así la media del lote despejado = media(v)/media(clear), y si Copernicus no trae
 * dato o todo sale nublado se sabe cuál de las dos cosas pasó (out.diag), en vez de «no hubo fechas».
 */
export async function shStatsSeries(pts, expr, days = 365, maxCloud = 90, bands = ['B02', 'B03', 'B04', 'B05', 'B08', 'B11']) {
  const script = (mk) => `//VERSION=3
function setup(){return{input:[{bands:${JSON.stringify([...bands, ...MASKS[mk].bands, 'dataMask'])}}],output:[{id:"v",bands:1,sampleType:"FLOAT32"},{id:"clear",bands:1,sampleType:"FLOAT32"},{id:"lo",bands:1,sampleType:"FLOAT32"},{id:"hi",bands:1,sampleType:"FLOAT32"},{id:"dataMask",bands:1}]};}
function evaluatePixel(s){var x=${expr};var ok=isFinite(x);var c=(ok&&!(${MASKS[mk].bad}))?1:0;return{v:[c?x:0],clear:[c],lo:[c?x:9],hi:[c?x:-9],dataMask:[s.dataMask]};}`;
  const to = new Date(), from = new Date(Date.now() - days * 864e5);
  const ask = async (g, mk) => {
    const body = { input: { bounds: { geometry: g, properties: { crs: CRS } }, data: [{ type: 'sentinel-2-l2a', dataFilter: { maxCloudCoverage: maxCloud } }] },
      aggregation: { timeRange: { from: from.toISOString(), to: to.toISOString() }, aggregationInterval: { of: 'P1D' }, evalscript: script(mk), resx: 0.0001, resy: 0.0001 } };
    let r;
    try { r = await shFetch('statistics', body, 'application/json'); }
    catch (e) { throw e instanceof TypeError ? new Error('Sin conexión con Copernicus.') : e; }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d?.error?.message || 'Error del servicio satelital');
    const o = parseStats(d); o.diag.mask = mk; return o;
  };
  const tag = (a, extra) => { Object.defineProperty(a, 'diag', { value: { ...a.diag, ...extra }, enumerable: false, configurable: true }); return a; };
  let first = null;
  for (const mk of maskOrder()) { // máscara de nubes que sí trae dato (ver MASKS)
    const out = await ask(geom(pts), mk); first ??= out;
    if (!out.diag.fechas) return out; // no hay imágenes en el periodo: cambiar de máscara no ayuda
    if (!allNoData(out)) { rememberMask(mk); return out; }
  }
  // ningún píxel con dato dentro del polígono: se prueba con el rectángulo del lote (dice si el problema es el polígono)
  const box = await ask(boxGeom(pts), 'none');
  return allNoData(box) ? first : tag(box, { via: 'caja' });
}
/** Convierte la respuesta de la API estadística (salidas v, clear, dataMask) en la serie del lote despejado. */
export function parseStats(d) {
  const out = [], diag = { fechas: 0, sinDato: 0, nubladas: 0, errores: 0 };
  for (const it of d?.data || []) {
    diag.fechas++;
    if (it.error) { diag.errores++; continue; }
    const v = it.outputs?.v?.bands?.B0?.stats, c = it.outputs?.clear?.bands?.B0?.stats;
    if (!v || !c) { diag.errores++; continue; }
    const n = c.sampleCount || 0, nd = c.noDataCount || 0, cover = n ? (n - nd) / n : 0;
    if (!cover || !Number.isFinite(c.mean)) { diag.sinDato++; continue; }
    const cm = c.mean; if (!(cm > 0)) { diag.nubladas++; continue; }
    const mu = v.mean / cm, varV = (v.stDev || 0) ** 2, s2 = Math.max(0, (varV + v.mean * v.mean) / cm - mu * mu), sd = Math.sqrt(s2);
    if (!Number.isFinite(mu)) { diag.errores++; continue; }
    // lo/hi valen 9/−9 en píxeles nublados: su mínimo/máximo es el del lote despejado
    const lo = it.outputs?.lo?.bands?.B0?.stats?.min, hi = it.outputs?.hi?.bands?.B0?.stats?.max;
    out.push({ date: it.interval.from, mean: mu, min: Number.isFinite(lo) && lo < 9 ? lo : mu, max: Number.isFinite(hi) && hi > -9 ? hi : mu, std: sd, validPct: cover * cm * 100 });
  }
  out.sort((a, b) => a.date.localeCompare(b.date));
  Object.defineProperty(out, 'diag', { value: diag, enumerable: false, configurable: true });
  return out;
}
/** Nota cuando la serie no salió del polígono en Copernicus. */
export function seriesNote(a) {
  const v = a?.diag?.via;
  return v === 'gratis' ? '⚠️ Copernicus no trajo dato de este lote: la serie sale de Planetary Computer (la misma Sentinel-2 L2A).'
    : v === 'caja' ? 'ℹ️ Serie calculada con el rectángulo que encierra el lote (Copernicus no leyó el polígono).' : '';
}
/** Texto para cuando no quedan fechas útiles: dice si fue falta de dato o nubes. */
export function statsDiagText(diag) {
  if (!diag || !diag.fechas) return 'Copernicus no encontró imágenes del lote en el periodo.';
  if (diag.via === 'gratis') return `Copernicus no dio dato del lote (${diag.fechas} fechas vacías) y la fuente gratuita tampoco encontró fechas con el 60 % despejado.`;
  return `Copernicus trajo ${diag.fechas} fechas: ${diag.nubladas} nubladas sobre el lote, ${diag.sinDato} sin dato del satélite${diag.errores ? `, ${diag.errores} con error` : ''}. Ninguna tuvo el 60 % del lote despejado.`;
}
let lastNdvi = null;
export async function ndviImage(pts, days = 45, { contrast = false } = {}) {
  if (useFree()) {
    const G = satGrid(pts), to = new Date(), from = new Date(Date.now() - days * 864e5), key = JSON.stringify(pts) + days;
    let best = lastNdvi?.key === key ? lastNdvi.best : null;
    if (!best) {
    const sc = (await FREE.scenes(pts, from, to, 60, 30)).sort((a, b) => a.cloud - b.cloud).slice(0, 4);
    if (!sc.length) throw new Error('No hay imagen despejada reciente para este lote.');
    for (const x of sc) { let r; try { r = await satData(pts, { index: 'NDVI', from: x.date.slice(0, 10) + 'T00:00:00Z', to: x.date.slice(0, 10) + 'T23:59:59Z' }); } catch { continue; } const n = r.vals.reduce((a, v) => a + (Number.isFinite(v) ? 1 : 0), 0); if (!best || n > best.n) best = { r, n }; if (n > r.vals.length * 0.5) break; }
    if (!best) throw new Error('No se pudo descargar ninguna imagen reciente del lote. Revisa la señal e inténtalo de nuevo.');
    lastNdvi = { key, best };
    }
    const fin = [...best.r.vals].filter(Number.isFinite).sort((a, b) => a - b);
    if (!fin.length) throw new Error('La imagen más despejada no tiene píxeles sin nube sobre el lote.');
    const q = (f) => fin[Math.min(fin.length - 1, Math.floor(f * (fin.length - 1)))];
    const lo = contrast ? q(0.02) : -0.2, hi = contrast ? Math.max(q(0.98), lo + 0.01) : 0.8, map = (v) => -0.2 + (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo) * 1.0;
    const ramp = [[-0.2, [160, 82, 45]], [0.1, [210, 180, 140]], [0.25, [244, 224, 77]], [0.4, [166, 217, 106]], [0.6, [76, 175, 80]], [0.8, [27, 94, 32]]];
    const col = (v) => { if (v <= ramp[0][0]) return ramp[0][1]; for (let i = 1; i < ramp.length; i++) if (v <= ramp[i][0]) { const [a, ca] = ramp[i - 1], [b, cb] = ramp[i], t = (v - a) / (b - a); return ca.map((c, k) => c + (cb[k] - c) * t); } return ramp.at(-1)[1]; };
    const cv = document.createElement('canvas'); cv.width = G.w; cv.height = G.h; const g = cv.getContext('2d'), im = g.createImageData(G.w, G.h);
    best.r.vals.forEach((v, k) => { const c = Number.isFinite(v) ? col(map(v)) : [217, 217, 217]; im.data.set([c[0], c[1], c[2], Number.isFinite(v) ? 255 : 90], k * 4); });
    g.putImageData(im, 0, 0);
    const mean = fin.reduce((a, b) => a + b, 0) / fin.length;
    return { blob: await new Promise((res) => cv.toBlob(res, 'image/png')), bounds: G.bounds, date: best.r.date, lo, hi, mean, min: fin[0], max: fin.at(-1), n: fin.length, contrast };
  }
  const script = `//VERSION=3
function setup(){return{input:${JSON.stringify(['B04', 'B08', ...MASKS[cdseMask()].bands, 'dataMask'])},output:{bands:4}};}
var ramp=[[-0.2,0xA0522D],[0.1,0xD2B48C],[0.25,0xF4E04D],[0.4,0xA6D96A],[0.6,0x4CAF50],[0.8,0x1B5E20]];var viz=new ColorRampVisualizer(ramp);
function evaluatePixel(s){var bad=${MASKS[cdseMask()].bad};if(s.dataMask===0)return[0,0,0,0];if(bad)return[0.85,0.85,0.85,1];var c=viz.process((s.B08-s.B04)/(s.B08+s.B04));return[c[0],c[1],c[2],1];}`;
  const lats = pts.map((p) => p.lat), lons = pts.map((p) => p.lon);
  const hM = (Math.max(...lats) - Math.min(...lats)) * 111320, wM = (Math.max(...lons) - Math.min(...lons)) * 111320 * Math.cos(lats[0] * Math.PI / 180);
  const pxW = Math.max(1, wM / 10), pxH = Math.max(1, hM / 10), f = Math.min(6, 512 / Math.max(pxW, pxH));
  const w = Math.round(Math.max(32, pxW * f)), h = Math.round(Math.max(32, pxH * f));
  const to = new Date(), from = new Date(Date.now() - days * 864e5);
  const body = { input: { bounds: { geometry: geom(pts), properties: { crs: CRS } }, data: [{ type: 'sentinel-2-l2a', dataFilter: { timeRange: { from: from.toISOString(), to: to.toISOString() }, maxCloudCoverage: 60, mosaickingOrder: 'leastCC' } }] },
    output: { width: w, height: h, responses: [{ identifier: 'default', format: { type: 'image/png' } }] }, evalscript: script };
  const r = await shFetch('process', body, 'image/png');
  if (!r.ok) throw new Error('No hay imagen despejada reciente para este lote.');
  return { blob: await r.blob(), bounds: [[Math.min(...lats), Math.min(...lons)], [Math.max(...lats), Math.max(...lons)]] };
}

// ---------- índices satelitales como datos (para zonas, comparación y prescripciones) ----------
/** Índices: expresión con bandas L2A en reflectancia, rango para codificar en 8 bits. */
export const SAT_INDEX = {
  NDVI: { name: 'NDVI', expr: '(s.B08-s.B04)/(s.B08+s.B04)', lo: -0.2, hi: 1, help: 'Vigor y cobertura verde.' },
  NDRE: { name: 'NDRE', expr: '(s.B08-s.B05)/(s.B08+s.B05)', lo: -0.2, hi: 0.8, help: 'Clorofila y nitrógeno; útil con dosel cerrado (café, frutales).' },
  NDMI: { name: 'NDMI (humedad)', expr: '(s.B08-s.B11)/(s.B08+s.B11)', lo: -0.6, hi: 0.7, help: 'Agua en el dosel: valores bajos indican estrés hídrico.' },
  RECI: { name: 'RECI', expr: 's.B08/s.B05-1', lo: 0, hi: 8, help: 'Clorofila en cultivos densos.' },
  EVI: { name: 'EVI', expr: '2.5*(s.B08-s.B04)/(s.B08+6*s.B04-7.5*s.B02+1)', lo: -0.2, hi: 1, help: 'Como el NDVI pero se satura menos en doseles densos.' },
  MSAVI: { name: 'MSAVI', expr: '(2*s.B08+1-Math.sqrt(Math.max(0,(2*s.B08+1)*(2*s.B08+1)-8*(s.B08-s.B04))))/2', lo: -0.2, hi: 1, help: 'NDVI corregido por suelo (Qi et al. 1994): mejor en cultivo joven o poco cubierto, cuando el suelo desnudo pesa.' },
  NDWI: { name: 'NDWI (agua)', expr: '(s.B03-s.B08)/(s.B03+s.B08)', lo: -0.8, hi: 0.8, inv: true, help: 'Agua en superficie (McFeeters 1996): > 0 = agua o encharcamiento; vegetación y suelo dan valores negativos.' },
  BSI: { name: 'Brillo de suelo (BSI)', expr: '((s.B11+s.B04)-(s.B08+s.B02))/((s.B11+s.B04)+(s.B08+s.B02))', lo: -0.6, hi: 0.6, inv: true, help: 'Índice de suelo desnudo: alto = suelo expuesto (preparación, erosión, calvas); bajo = cubierto por vegetación.' },
};
// SCL 11 («nieve») no se descarta: en lotes de Colombia es siempre un suelo muy claro (minas, arena, cal) mal clasificado
const BAD_SCL = '[0,1,3,8,9,10]';
/**
 * Máscara de nubes para Copernicus. Con la cuenta del negocio, en Colombia, toda evalscript que pedía SCL devolvió
 * dataMask 0 en todas las fechas; la misma ventana sin SCL sí trae dato (diagnóstico v3 en el PC de Andrés, 2026-12-07).
 * Se prueba SCL → CLM (nubes s2cloudless) → sin máscara, y se recuerda 7 días la primera que trae dato.
 */
export const MASKS = {
  SCL: { bands: ['SCL'], bad: `${BAD_SCL}.indexOf(s.SCL)>=0` },
  CLM: { bands: ['CLM'], bad: 's.CLM===1' },
  none: { bands: [], bad: 'false' },
};
const MASK_ORDER = ['SCL', 'CLM', 'none'];
function maskOrder() {
  const m = kv.get('cdseMask');
  return m && MASKS[m.mode] && m.t > Date.now() - 7 * 864e5 ? [m.mode, ...MASK_ORDER.filter((x) => x !== m.mode)] : MASK_ORDER;
}
const rememberMask = (mode) => kv.set('cdseMask', { mode, t: Date.now() });
/** Máscara de nubes que se está usando con Copernicus ('SCL', 'CLM' o 'none'). */
export const cdseMask = () => maskOrder()[0];
/** Tamaño en píxeles de 10 m (máx. 512 por lado) y caja del lote. */
export function satGrid(pts) {
  const lats = pts.map((p) => p.lat), lons = pts.map((p) => p.lon);
  const s = Math.min(...lats), n = Math.max(...lats), w = Math.min(...lons), e = Math.max(...lons);
  const hM = (n - s) * 110574, wM = (e - w) * 111320 * Math.cos((s + n) / 2 * Math.PI / 180);
  const f = Math.min(1, 512 / Math.max(wM / 10, hM / 10));
  return { w: Math.max(2, Math.round(wM / 10 * f)), h: Math.max(2, Math.round(hM / 10 * f)), bounds: [[s, w], [n, e]], resM: 10 / f };
}
/**
 * Descarga el índice del lote como imagen de datos (PNG de 8 bits: 0 = sin dato) y la decodifica a valores.
 * mode 'fecha': mosaico con menos nubes en [from, to]. mode 'pct': percentil p por píxel de todas las pasadas despejadas en [from, to].
 */
export async function satData(pts, { index = 'NDVI', from, to, mode = 'fecha', p = 0.5 }) {
  const I = SAT_INDEX[index], G = satGrid(pts);
  if (useFree()) {
    const r = await FREE.freeData(pts, G, I.expr, { from, to, mode, p });
    const m = FREE.polyMask(G, pts); r.vals.forEach((_, k) => { if (!m[k]) r.vals[k] = NaN; });
    return { ...G, vals: r.vals, index, date: r.date, source: 'Planetary Computer' };
  }
  const enc = `var LO=${I.lo},HI=${I.hi};function enc(x){if(!isFinite(x))return 0;x=Math.max(LO,Math.min(HI,x));return 1+Math.round((x-LO)/(HI-LO)*254);}`;
  let vals = null;
  // si ya se sabe qué máscara sirve, una sola petición (una imagen vacía puede ser una fecha nublada, no la máscara)
  const known = kv.get('cdseMask')?.t > Date.now() - 7 * 864e5;
  for (const mk of known ? maskOrder().slice(0, 1) : maskOrder()) {
    vals = await satDataOnce(pts, G, I, enc, from, to, mode, p, mk);
    if (vals.some(Number.isFinite)) { rememberMask(mk); break; }
  }
  // fuera del polígono del lote = sin dato
  const [[s, w], [n, e]] = G.bounds;
  for (let j = 0; j < G.h; j++) for (let i = 0; i < G.w; i++) {
    const lat = n - (j + 0.5) / G.h * (n - s), lon = w + (i + 0.5) / G.w * (e - w);
    if (!inside(pts, lat, lon)) vals[j * G.w + i] = NaN;
  }
  return { ...G, vals, index };
}
async function satDataOnce(pts, G, I, enc, from, to, mode, p, mk) {
  const M = MASKS[mk], inB = JSON.stringify(['B02', 'B03', 'B04', 'B05', 'B08', 'B11', ...M.bands, 'dataMask']);
  const script = mode === 'pct'
    ? `//VERSION=3
function setup(){return{input:[{bands:${inB}}],output:{bands:1,sampleType:"UINT8"},mosaicking:"ORBIT"};}
${enc}function evaluatePixel(ss){var v=[];for(var i=0;i<ss.length;i++){var s=ss[i];if(s.dataMask===0||${M.bad})continue;var x=${I.expr};if(isFinite(x))v.push(x);}if(v.length<3)return[0];v.sort(function(a,b){return a-b;});return[enc(v[Math.min(v.length-1,Math.floor(${p}*(v.length-1)+0.5))])];}`
    : `//VERSION=3
function setup(){return{input:${inB},output:{bands:1,sampleType:"UINT8"}};}
${enc}function evaluatePixel(s){if(s.dataMask===0||${M.bad})return[0];return[enc(${I.expr})];}`;
  const body = { input: { bounds: { geometry: geom(pts), properties: { crs: CRS } }, data: [{ type: 'sentinel-2-l2a', dataFilter: { timeRange: { from, to }, maxCloudCoverage: mode === 'pct' ? 90 : 80, mosaickingOrder: 'leastCC' } }] },
    output: { width: G.w, height: G.h, responses: [{ identifier: 'default', format: { type: 'image/png' } }] }, evalscript: script };
  let r;
  try { r = await shFetch('process', body, 'image/png'); }
  catch (e) { throw e instanceof TypeError ? new Error('Sin conexión con Copernicus. Las imágenes necesitan internet; lo demás funciona sin señal.') : e; }
  if (!r.ok) { const t = await r.text().catch(() => ''); throw new Error('Copernicus: ' + (t.match(/"message"\s*:\s*"([^"]+)/)?.[1] || 'error ' + r.status)); }
  const bmp = await createImageBitmap(await r.blob());
  const cv = document.createElement('canvas'); cv.width = G.w; cv.height = G.h;
  const g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0, G.w, G.h);
  const px = g.getImageData(0, 0, G.w, G.h).data, vals = new Float32Array(G.w * G.h);
  for (let i = 0; i < vals.length; i++) { const v = px[i * 4]; vals[i] = v === 0 ? NaN : I.lo + (v - 1) / 254 * (I.hi - I.lo); }
  return vals;
}
function inside(poly, lat, lon) { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a.lat > lat) !== (b.lat > lat) && lon < (b.lon - a.lon) * (lat - a.lat) / (b.lat - a.lat) + a.lon) c = !c; } return c; }
/** Fechas despejadas y media del índice (API estadística). */
export async function satSeries(pts, index = 'NDVI', days = 365) {
  const I = SAT_INDEX[index];
  if (useFree()) { const G = satGrid(pts); return FREE.freeSeries(pts, G, FREE.polyMask(G, pts), I.expr, days); }
  const out = await shStatsSeries(pts, I.expr, days, 90);
  return allNoData(out) ? freeFallback(pts, index, days, out.diag) : out;
}
/** Color real (B04, B03, B02) de una fecha. */
export async function satTrueColor(pts, from, to) {
  const G = satGrid(pts);
  if (useFree()) return { blob: await FREE.freeTrueColor(pts, { ...G, w: G.w * 2, h: G.h * 2 }, from, to), bounds: G.bounds };
  const script = `//VERSION=3
function setup(){return{input:["B02","B03","B04","dataMask"],output:{bands:4}};}
function evaluatePixel(s){var g=2.8;return[g*s.B04,g*s.B03,g*s.B02,s.dataMask];}`;
  const body = { input: { bounds: { geometry: geom(pts), properties: { crs: CRS } }, data: [{ type: 'sentinel-2-l2a', dataFilter: { timeRange: { from, to }, maxCloudCoverage: 80, mosaickingOrder: 'leastCC' } }] },
    output: { width: G.w * 2, height: G.h * 2, responses: [{ identifier: 'default', format: { type: 'image/png' } }] }, evalscript: script };
  const r = await shFetch('process', body, 'image/png');
  if (!r.ok) throw new Error('No hay imagen para esa fecha.');
  return { blob: await r.blob(), bounds: G.bounds };
}

// ---------- suelo global (ISRIC SoilGrids 2.0, 250 m, gratis y sin clave) ----------
export const SG_DEPTHS = ['0-5cm', '5-15cm', '15-30cm', '30-60cm', '60-100cm'];
const SG_PROPS = ['clay', 'sand', 'silt', 'phh2o', 'soc', 'cec', 'nitrogen', 'bdod', 'cfvo'];
/** Propiedades por profundidad en unidades convencionales (se divide entre d_factor). null = sin dato (zonas urbanas, agua, roca). */
export async function soilGrids(lat, lon) {
  const q = new URLSearchParams({ lon: lon.toFixed(5), lat: lat.toFixed(5), value: 'mean' });
  SG_PROPS.forEach((p) => q.append('property', p)); SG_DEPTHS.forEach((d) => q.append('depth', d));
  let r;
  try { r = await fetch('https://rest.isric.org/soilgrids/v2.0/properties/query?' + q); }
  catch { throw new Error('Sin conexión con SoilGrids (necesita internet una vez; luego queda guardado).'); }
  if (r.status === 429) throw new Error('SoilGrids limita a 5 consultas por minuto: espera un minuto.');
  if (!r.ok) throw new Error('SoilGrids no respondió (' + r.status + '). El servicio a veces está en mantenimiento.');
  const d = await r.json(), out = {};
  for (const L of d.properties?.layers || []) {
    const f = L.unit_measure?.d_factor || 1;
    for (const dp of L.depths || []) { const v = dp.values?.mean; (out[dp.label] ||= {})[L.name] = v === null || v === undefined ? null : v / f; }
  }
  return out;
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
