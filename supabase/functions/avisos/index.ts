// Lumetra · Edge Function «avisos»: notificaciones push.
//  · INSERT en public.profiles (cuenta nueva pendiente)  → aviso al administrador.
//  · INSERT en public.app_messages (mensaje del administrador) → aviso a todas las cuentas, a las de un plan o a una sola.
// La llaman dos Database Webhooks de Supabase (Database → Webhooks) con la cabecera  x-lumetra-aviso: <AVISOS_SECRET>.
// El texto completo queda en el buzón de la app (my_messages); el aviso lleva solo título y un resumen.
// Secretos (Edge Functions → Secrets): AVISOS_SECRET, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY.
// SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY los pone Supabase solo (nunca salen del servidor).
// Publicar con «Verify JWT» DESACTIVADO (el webhook se autentica con AVISOS_SECRET).

type Env = { get(k: string): string | undefined };
type Sub = { endpoint: string; p256dh: string; auth: string };
export type Sender = (sub: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string) => Promise<unknown>;

const json = (status: number, d: unknown) => new Response(JSON.stringify(d), { status, headers: { 'Content-Type': 'application/json' } });

function same(a: string, b: string) { // comparación en tiempo constante
  if (a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export async function handle(req: Request, env: Env, send: Sender, f: typeof fetch = fetch): Promise<Response> {
  const secret = env.get('AVISOS_SECRET') || '';
  if (req.method !== 'POST') return json(405, { error: 'Método no permitido' });
  if (!secret || !same(req.headers.get('x-lumetra-aviso') || '', secret)) return json(401, { error: 'No autorizado' });
  const ev = await req.json().catch(() => null);
  const rec = ev?.record;
  if (ev?.type !== 'INSERT' || !rec || !['profiles', 'app_messages'].includes(ev?.table)) return json(200, { ok: true, skip: 'evento ignorado' });

  const url = (env.get('SUPABASE_URL') || '').replace(/\/+$/, ''), key = env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  const h = { apikey: key, Authorization: 'Bearer ' + key };
  const getJ = async (path: string) => { const r = await f(url + path, { headers: h }); const d = r.ok ? await r.json() : []; return Array.isArray(d) ? d : []; };

  let ids: string[] = [], payload: string;
  if (ev.table === 'profiles') {
    if (rec.role === 'admin' || rec.plan !== 'pendiente') return json(200, { ok: true, skip: 'no requiere aprobación' });
    ids = (await getJ('/rest/v1/profiles?select=id&role=eq.admin&status=eq.active')).map((a: { id: string }) => a.id);
    payload = JSON.stringify({
      title: 'Lumetra · cuenta nueva por aprobar',
      body: `${rec.name || 'Alguien'} (${rec.email || 'sin correo'}) creó una cuenta. Asígnale un plan.`,
      url: './#/admin', tag: 'lumetra-cuentas',
    });
  } else {
    ids = await recipients(rec, getJ);
    const body = String(rec.body || '');
    payload = JSON.stringify({ title: 'Lumetra · ' + String(rec.title || 'Mensaje').slice(0, 120), body: body.length > 180 ? body.slice(0, 177) + '…' : body, url: './#/mensajes', tag: 'lumetra-msg-' + rec.id });
  }
  if (!ids.length) return json(200, { ok: true, enviados: 0 });
  const subs: Sub[] = [];
  for (let i = 0; i < ids.length; i += 80) subs.push(...await getJ(`/rest/v1/push_subs?select=endpoint,p256dh,auth&user_id=in.(${ids.slice(i, i + 80).join(',')})`));
  let ok = 0;
  for (const s of subs) {
    try { await send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload); ok++; }
    catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      // suscripción vencida (el usuario quitó el permiso o reinstaló): se borra
      if (code === 404 || code === 410) await f(`${url}/rest/v1/push_subs?endpoint=eq.${encodeURIComponent(s.endpoint)}`, { method: 'DELETE', headers: h });
    }
  }
  return json(200, { ok: true, enviados: ok });
}

type Prof = { id: string; role?: string; status?: string; plan?: string; trial_plan?: string | null; trial_until?: string | null; expires_at?: string | null };
/** Cuentas que deben recibir un mensaje: activas, no vencidas; «plan» compara con el plan efectivo (incluye la prueba). */
async function recipients(m: { audience?: string; plan?: string; target?: string }, getJ: (p: string) => Promise<Prof[]>): Promise<string[]> {
  const now = Date.now(), uuid = /^[0-9a-f-]{36}$/i;
  if (m.audience === 'cuenta') return m.target && uuid.test(m.target) ? [m.target] : [];
  if (m.audience !== 'todos' && m.audience !== 'plan') return [];
  const ps = await getJ('/rest/v1/profiles?select=id,role,status,plan,trial_plan,trial_until,expires_at&status=eq.active');
  return ps.filter((p) => {
    if (p.role === 'admin') return false;
    if (p.expires_at && Date.parse(p.expires_at) < now) return false;
    if (m.audience === 'todos') return true;
    const eff = p.trial_plan && p.trial_until && Date.parse(p.trial_until) > now ? p.trial_plan : p.plan;
    return eff === m.plan;
  }).map((p) => p.id).filter((id) => uuid.test(id));
}

declare const Deno: { serve(h: (r: Request) => Promise<Response>): void; env: Env } | undefined;
if (typeof Deno !== 'undefined') {
  const env = Deno!.env;
  // @ts-ignore: especificador npm de Deno
  const webpush = (await import('npm:web-push@3.6.7')).default;
  webpush.setVapidDetails('https://andresfelipenp.github.io/lumetra/', env.get('VAPID_PUBLIC_KEY') || '', env.get('VAPID_PRIVATE_KEY') || '');
  Deno.serve((r) => handle(r, env, (sub, p) => webpush.sendNotification(sub, p, { TTL: 86400, urgency: 'high' })));
}
