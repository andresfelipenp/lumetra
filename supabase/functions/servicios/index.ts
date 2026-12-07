// Lumetra · Edge Function «servicios»: proxy a servicios externos con la cuenta GENERAL del negocio.
// Las credenciales viven SOLO aquí, como secretos de Supabase (nunca en la app ni en GitHub Pages):
//   CDSE_CLIENT_ID, CDSE_CLIENT_SECRET  → OAuth client de Copernicus Data Space (cuenta general del negocio)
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
// Límites para que nadie use la cuenta del negocio fuera de lo que hace la app:
const MAX_PX = 1100;          // la app pide hasta 1024 px por lado
const MAX_DEG = 0.25;         // caja del lote: máx. 0,25° (~27 km) por lado
const MAX_DAYS = 5 * 366 + 5; // zonas de productividad de hasta 5 años
const COLLECTION = 'sentinel-2-l2a';

/** Valida que la petición sea de las que hace Lumetra (Sentinel-2 L2A, área de un lote, imagen pequeña). */
/** Unidades de cupo que gasta una petición: 1 por cada año de imágenes que recorre (mín. 1). */
export function unitsOf(kind: string, b: any): number {
  const tr = kind === 'statistics' ? b?.aggregation?.timeRange : b?.input?.data?.[0]?.dataFilter?.timeRange;
  if (!tr) return 1;
  const d = (new Date(tr.to).getTime() - new Date(tr.from).getTime()) / 864e5;
  return Number.isFinite(d) ? Math.min(6, Math.max(1, Math.ceil(d / 366))) : 1;
}
export function checkRequest(kind: string, b: any): string | null {
  if (!b || typeof b !== 'object') return 'Petición inválida';
  const boxOf = (coords: number[][]) => {
    const xs = coords.map((c) => c[0]), ys = coords.map((c) => c[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };
  const okBox = (bb: unknown) => Array.isArray(bb) && bb.length === 4 && bb.every((x) => Number.isFinite(x))
    && (bb[2] as number) - (bb[0] as number) <= MAX_DEG && (bb[3] as number) - (bb[1] as number) <= MAX_DEG
    && (bb[2] as number) > (bb[0] as number) && (bb[3] as number) > (bb[1] as number);
  if (kind === 'catalog') {
    if (JSON.stringify(b.collections) !== JSON.stringify([COLLECTION])) return 'Colección no permitida';
    if (!okBox(b.bbox)) return 'Área demasiado grande';
    if (!(b.limit > 0 && b.limit <= 20)) return 'Límite inválido';
    return null;
  }
  const inp = b.input;
  if (!inp?.bounds || !Array.isArray(inp.data) || inp.data.length !== 1 || inp.data[0]?.type !== COLLECTION) return 'Colección no permitida';
  const ring = inp.bounds.geometry?.coordinates?.[0];
  if (inp.bounds.bbox || !Array.isArray(ring) || ring.length < 4 || ring.length > 2000 || !okBox(boxOf(ring))) return 'Área demasiado grande';
  if (kind === 'process') {
    const o = b.output;
    if (!(o?.width > 0 && o.width <= MAX_PX && o?.height > 0 && o.height <= MAX_PX)) return 'Imagen demasiado grande';
    const tr = inp.data[0].dataFilter?.timeRange;
    if (tr && (new Date(tr.to).getTime() - new Date(tr.from).getTime()) / 864e5 > MAX_DAYS) return 'Período demasiado largo';
  }
  if (kind === 'statistics') {
    const a = b.aggregation, tr = a?.timeRange;
    if (!tr || (new Date(tr.to).getTime() - new Date(tr.from).getTime()) / 864e5 > MAX_DAYS) return 'Período demasiado largo';
    if (a.width > MAX_PX || a.height > MAX_PX || (a.resx !== undefined && !(a.resx >= 0.00005)) || (a.resy !== undefined && !(a.resy >= 0.00005))) return 'Resolución no permitida';
  }
  return null;
}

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
async function charge(env: Env, f: typeof fetch, auth: string, svc: string, units = 1): Promise<Response | null> {
  const url = env.get('SUPABASE_URL'), anon = env.get('SUPABASE_ANON_KEY');
  if (!url || !anon) return json(500, { error: 'Función mal configurada (SUPABASE_URL).' });
  const r = await f(url.replace(/\/+$/, '') + '/rest/v1/rpc/service_use', {
    method: 'POST', headers: { apikey: anon, Authorization: auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ svc, units }),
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
  let parsed: unknown;
  try { parsed = JSON.parse(body); } catch { return json(400, { error: 'Petición inválida' }); }
  const bad = checkRequest(m[1], parsed);
  if (bad) return json(400, { error: bad });

  const denied = await charge(env, f, auth, 'sat', unitsOf(m[1], parsed));
  if (denied) return denied;
  try {
    const tok = await cdseToken(env, f);
    // el catálogo STAC de CDSE responde 406 a «application/json»: solo acepta GeoJSON
    const accept = m[1] === 'catalog' ? 'application/geo+json' : req.headers.get('accept') || 'application/json';
    let r = await f(SH + SAT_PATHS[m[1]], { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: accept, Authorization: 'Bearer ' + tok }, body });
    if (r.status === 401) { cdse = null; r = await f(SH + SAT_PATHS[m[1]], { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: accept, Authorization: 'Bearer ' + await cdseToken(env, f) }, body }); }
    const h = new Headers(CORS);
    h.set('Content-Type', r.headers.get('content-type') || 'application/octet-stream');
    // Copernicus 429 = cupo de la cuenta del negocio; se informa sin exponer detalles
    if (r.status === 429) return json(429, { error: 'El servicio satelital está saturado. Intenta en unos minutos.' });
    // los errores del proveedor no se reenvían tal cual (pueden traer datos de la cuenta del negocio)
    if (!r.ok) return json(r.status >= 500 ? 502 : 400, { error: r.status === 400 ? 'No hay imagen para ese lote y esas fechas.' : 'Error del servicio satelital (' + r.status + ').' });
    return new Response(r.body, { status: r.status, headers: h });
  } catch (e) {
    const err = e as Error & { status?: number };
    return json(err.status || 502, { error: err.message || 'Error del servicio satelital' });
  }
}

// En Supabase (Deno) se publica así; en las pruebas con Node se importa handle().
declare const Deno: { serve(h: (r: Request) => Promise<Response>): void; env: Env } | undefined;
if (typeof Deno !== 'undefined') Deno.serve((r) => handle(r, Deno!.env));
