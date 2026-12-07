// Lumetra · Edge Function «servicios»: proxy a servicios externos con la cuenta GENERAL del negocio.
// Las credenciales viven SOLO aquí, como secretos de Supabase (nunca en la app ni en GitHub Pages):
//   CDSE_CLIENT_ID, CDSE_CLIENT_SECRET  → OAuth client de Copernicus Data Space (cuenta lumetraing@gmail.com)
// SUPABASE_URL y SUPABASE_ANON_KEY los pone Supabase solo.
//
// Cada petición:
//   1. trae el token de sesión del usuario (Authorization: Bearer …);
//   2. se cobra con public.service_use('sat') usando ESE token → la base verifica cuenta vigente,
//      función incluida en el plan y cupo del mes (y el tope global del negocio);
//   3. se reenvía a Copernicus con el token de la cuenta del negocio.
// Rutas: POST /servicios/sat/process · /servicios/sat/statistics · /servicios/sat/catalog
//        GET  /servicios/estado (sin consumir cupo: dice si el servicio está configurado)

type Env = { get(k: string): string | undefined };

const SH = 'https://sh.dataspace.copernicus.eu/api/v1/';
const TOKEN_URL = 'https://identity.dataspace.copernicus.eu/auth/realms/CDSE/protocol/openid-connect/token';
const SAT_PATHS: Record<string, string> = { process: 'process', statistics: 'statistics', catalog: 'catalog/1.0.0/search' };
const MAX_BODY = 200_000; // las peticiones de Lumetra pesan < 10 kB

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, accept, x-client-info',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Max-Age': '86400',
};
const json = (status: number, d: unknown) =>
  new Response(JSON.stringify(d), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

let cdse: { t: string; exp: number } | null = null;
async function cdseToken(env: Env, f: typeof fetch): Promise<string> {
  if (cdse && cdse.exp > Date.now()) return cdse.t;
  const id = env.get('CDSE_CLIENT_ID'), secret = env.get('CDSE_CLIENT_SECRET');
  if (!id || !secret) throw Object.assign(new Error('El servicio satelital aún no está configurado por el administrador.'), { status: 503 });
  const r = await f(TOKEN_URL, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id, client_secret: secret }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) throw Object.assign(new Error('Copernicus rechazó la cuenta del negocio (revisa los secretos).'), { status: 502 });
  cdse = { t: d.access_token, exp: Date.now() + ((d.expires_in || 600) - 60) * 1000 };
  return cdse.t;
}
export function _resetCache() { cdse = null; }

/** Cobra el uso en la base con el token del usuario. Devuelve null si se permite, o la respuesta de error. */
async function charge(env: Env, f: typeof fetch, auth: string, svc: string): Promise<Response | null> {
  const url = env.get('SUPABASE_URL'), anon = env.get('SUPABASE_ANON_KEY');
  if (!url || !anon) return json(500, { error: 'Función mal configurada (SUPABASE_URL).' });
  const r = await f(url.replace(/\/+$/, '') + '/rest/v1/rpc/service_use', {
    method: 'POST', headers: { apikey: anon, Authorization: auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ svc, units: 1 }),
  });
  if (r.ok) return null;
  const d = await r.json().catch(() => ({}));
  const msg: string = d.message || d.msg || 'No autorizado';
  if (r.status === 401 || /jwt/i.test(msg)) return json(401, { error: 'Sesión vencida. Vuelve a ingresar.' });
  // la base aún no tiene migracion_cuentas.sql → el servicio del negocio no está listo (la app usa la fuente gratuita)
  if (r.status === 404 || d.code === 'PGRST202') return json(503, { error: 'El servicio satelital del negocio aún no está listo.' });
  const code = msg.startsWith('CUPO:') ? 429 : msg.startsWith('PLAN:') || msg.startsWith('ACCESO:') ? 403 : r.status >= 500 ? 502 : 403;
  return json(code, { error: msg.replace(/^(CUPO|PLAN|ACCESO):\s*/, '') });
}

export async function handle(req: Request, env: Env, f: typeof fetch = fetch): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const path = new URL(req.url).pathname.replace(/^.*\/servicios\/?/, '');
  if (req.method === 'GET' && path === 'estado')
    return json(200, { sat: !!(env.get('CDSE_CLIENT_ID') && env.get('CDSE_CLIENT_SECRET')) });

  const m = path.match(/^sat\/(\w+)$/);
  if (req.method !== 'POST' || !m || !SAT_PATHS[m[1]]) return json(404, { error: 'Ruta no válida' });
  const auth = req.headers.get('authorization') || '';
  if (!/^Bearer\s+\S+\.\S+\.\S+$/.test(auth)) return json(401, { error: 'Ingresa con tu cuenta para usar las imágenes satelitales.' });
  const body = await req.text();
  if (body.length > MAX_BODY) return json(413, { error: 'Petición demasiado grande' });
  try { JSON.parse(body); } catch { return json(400, { error: 'Petición inválida' }); }

  const denied = await charge(env, f, auth, 'sat');
  if (denied) return denied;
  try {
    const tok = await cdseToken(env, f);
    const accept = req.headers.get('accept') || 'application/json';
    let r = await f(SH + SAT_PATHS[m[1]], { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: accept, Authorization: 'Bearer ' + tok }, body });
    if (r.status === 401) { cdse = null; r = await f(SH + SAT_PATHS[m[1]], { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: accept, Authorization: 'Bearer ' + await cdseToken(env, f) }, body }); }
    const h = new Headers(CORS);
    h.set('Content-Type', r.headers.get('content-type') || 'application/octet-stream');
    // Copernicus 429 = cupo de la cuenta del negocio; se informa sin exponer detalles
    if (r.status === 429) return json(429, { error: 'El servicio satelital está saturado. Intenta en unos minutos.' });
    return new Response(r.body, { status: r.status, headers: h });
  } catch (e) {
    const err = e as Error & { status?: number };
    return json(err.status || 502, { error: err.message || 'Error del servicio satelital' });
  }
}

// En Supabase (Deno) se publica así; en las pruebas con Node se importa handle().
declare const Deno: { serve(h: (r: Request) => Promise<Response>): void; env: Env } | undefined;
if (typeof Deno !== 'undefined') Deno.serve((r) => handle(r, Deno!.env));
