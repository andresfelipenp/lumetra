// Lumetra · Edge Function «avisos»: notificación push al administrador cuando se registra una cuenta nueva.
// La llama un Database Webhook de Supabase (Database → Webhooks) al insertar en public.profiles,
// con la cabecera  x-lumetra-aviso: <AVISOS_SECRET>.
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
  if (ev?.type !== 'INSERT' || ev?.table !== 'profiles' || !rec) return json(200, { ok: true, skip: 'evento ignorado' });
  if (rec.role === 'admin' || rec.plan !== 'pendiente') return json(200, { ok: true, skip: 'no requiere aprobación' });

  const url = (env.get('SUPABASE_URL') || '').replace(/\/+$/, ''), key = env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  const h = { apikey: key, Authorization: 'Bearer ' + key };
  // suscripciones de los administradores
  const admins: { id: string }[] = await (await f(`${url}/rest/v1/profiles?select=id&role=eq.admin&status=eq.active`, { headers: h })).json();
  if (!Array.isArray(admins) || !admins.length) return json(200, { ok: true, enviados: 0 });
  const ids = admins.map((a) => a.id).join(',');
  const subs: Sub[] = await (await f(`${url}/rest/v1/push_subs?select=endpoint,p256dh,auth&user_id=in.(${ids})`, { headers: h })).json();
  const payload = JSON.stringify({
    title: 'Lumetra · cuenta nueva por aprobar',
    body: `${rec.name || 'Alguien'} (${rec.email || 'sin correo'}) creó una cuenta. Asígnale un plan.`,
    url: './#/admin', tag: 'lumetra-cuentas',
  });
  let ok = 0;
  for (const s of Array.isArray(subs) ? subs : []) {
    try { await send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload); ok++; }
    catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      // suscripción vencida (el usuario quitó el permiso o reinstaló): se borra
      if (code === 404 || code === 410) await f(`${url}/rest/v1/push_subs?endpoint=eq.${encodeURIComponent(s.endpoint)}`, { method: 'DELETE', headers: h });
    }
  }
  return json(200, { ok: true, enviados: ok });
}

declare const Deno: { serve(h: (r: Request) => Promise<Response>): void; env: Env } | undefined;
if (typeof Deno !== 'undefined') {
  const env = Deno!.env;
  // @ts-ignore: especificador npm de Deno
  const webpush = (await import('npm:web-push@3.6.7')).default;
  webpush.setVapidDetails('https://andresfelipenp.github.io/lumetra/', env.get('VAPID_PUBLIC_KEY') || '', env.get('VAPID_PRIVATE_KEY') || '');
  Deno.serve((r) => handle(r, env, (sub, p) => webpush.sendNotification(sub, p, { TTL: 86400, urgency: 'high' })));
}
