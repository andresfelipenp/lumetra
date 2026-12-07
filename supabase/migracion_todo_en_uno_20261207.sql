-- =====================================================================
-- Lumetra · TODO EN UNO (2026-12-07): respaldo + equipo (PR 12) + cuentas/planes/acceso temporal
-- Pegar TODO en Supabase → SQL Editor → New query → Run. Se puede correr más de una vez.
-- Solo agrega tablas, columnas, funciones y políticas. No borra datos.
-- =====================================================================

-- Paso 1: respaldo (copias completas dentro de la misma base; nadie las lee desde la app)
create table if not exists public.records_respaldo_20261207 as table public.records;
alter table public.records_respaldo_20261207 enable row level security;
create table if not exists public.profiles_respaldo_20261207 as table public.profiles;
alter table public.profiles_respaldo_20261207 enable row level security;

-- Paso 2: equipo por proyecto (PR 12)
create table if not exists public.project_members (
  project_id uuid not null,
  email      text not null,
  user_id    uuid references auth.users(id) on delete set null,
  role       text not null default 'campo' check (role in ('admin', 'editor', 'campo', 'lector')),
  name       text,
  invited_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (project_id, email)
);
create index if not exists project_members_email on public.project_members (lower(email));
create index if not exists records_project on public.records (project_id);
alter table public.project_members enable row level security;

-- Dueño = quien tiene el registro del proyecto (kind = 'project')
create or replace function public.project_owner(pid uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select user_id from public.records where id = pid and kind = 'project' limit 1
$$;

-- Rol del usuario actual en un proyecto: 'dueno', el rol de la invitación o null
create or replace function public.project_role(pid uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when pid is null then null
    when public.project_owner(pid) = auth.uid() then 'dueno'
    else (select m.role from public.project_members m
           where m.project_id = pid and (m.user_id = auth.uid() or lower(m.email) = lower(coalesce(auth.jwt()->>'email', '')))
           limit 1)
  end
$$;

create or replace function public.can_read_project(pid uuid) returns boolean
language sql stable security definer set search_path = public as $$ select public.project_role(pid) is not null $$;
create or replace function public.can_edit_project(pid uuid) returns boolean
language sql stable security definer set search_path = public as $$ select public.project_role(pid) in ('dueno', 'admin', 'editor', 'campo') $$;
create or replace function public.can_manage_project(pid uuid) returns boolean
language sql stable security definer set search_path = public as $$ select public.project_role(pid) in ('dueno', 'admin') $$;

-- ¿Comparte algún proyecto con este usuario? (para ver sus fotos)
create or replace function public.shares_project_with(other text) returns boolean
language sql stable security definer set search_path = public as $$
  select other = auth.uid()::text or exists (
    select 1 from public.records p
    where p.kind = 'project' and public.can_read_project(p.id)
      and (p.user_id::text = other or exists (select 1 from public.project_members m where m.project_id = p.id and m.user_id::text = other)))
$$;

-- Políticas de registros: lo propio + lo de los proyectos compartidos
drop policy if exists records_select on public.records;
drop policy if exists records_insert on public.records;
drop policy if exists records_update on public.records;
create policy records_select on public.records for select to authenticated
  using (public.is_active() and (auth.uid() = user_id or public.can_read_project(project_id)));
create policy records_insert on public.records for insert to authenticated
  with check (public.is_active() and auth.uid() = user_id and (project_id is null or project_id = id or public.project_owner(project_id) is null or public.can_edit_project(project_id)));
create policy records_update on public.records for update to authenticated
  using (public.is_active() and (auth.uid() = user_id or public.can_edit_project(project_id)))
  with check (auth.uid() = user_id or public.can_edit_project(project_id));

-- Subida en lote: un miembro con permiso puede actualizar registros del proyecto compartido (conserva el autor original)
create or replace function public.upsert_records(recs jsonb)
returns integer language plpgsql security invoker set search_path = public as $$
declare n integer;
begin
  with incoming as (
    select (r->>'id')::uuid as id, r->>'kind' as kind, nullif(r->>'projectID', '')::uuid as project_id,
           coalesce((r->>'updatedAt')::timestamptz, now()) as updated_at, coalesce((r->>'removed')::boolean, false) as removed, r as data
    from jsonb_array_elements(recs) as r
  )
  insert into public.records (id, user_id, kind, project_id, updated_at, removed, data)
  select id, auth.uid(), kind, project_id, updated_at, removed, data from incoming i
  -- lo que este usuario no puede escribir se omite (no rompe la subida del resto, p. ej. un lector)
  where i.project_id is null or i.project_id = i.id or public.project_owner(i.project_id) is null or public.can_edit_project(i.project_id)
  on conflict (id) do update
     set kind = excluded.kind, project_id = excluded.project_id, updated_at = excluded.updated_at,
         removed = excluded.removed, data = excluded.data
   where public.records.updated_at <= excluded.updated_at
     and (public.records.user_id = auth.uid() or public.can_edit_project(public.records.project_id));
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.upsert_records(jsonb) from public, anon;
grant execute on function public.upsert_records(jsonb) to authenticated;

-- Miembros: los ve cualquiera del proyecto; solo dueno/admin los gestionan (por funciones)
drop policy if exists members_select on public.project_members;
create policy members_select on public.project_members for select to authenticated using (public.can_read_project(project_id));
grant select on public.project_members to authenticated;

create or replace function public.team_invite(pid uuid, mail text, rol text, nombre text default '')
returns void language plpgsql security definer set search_path = public, auth as $$
begin
  if not public.can_manage_project(pid) then raise exception 'Solo el dueño o un administrador del proyecto puede invitar'; end if;
  if rol not in ('admin', 'editor', 'campo', 'lector') then raise exception 'Rol inválido'; end if;
  insert into public.project_members (project_id, email, role, name, user_id)
  values (pid, lower(trim(mail)), rol, nombre, (select id from auth.users where lower(email) = lower(trim(mail)) limit 1))
  on conflict (project_id, email) do update set role = excluded.role, name = coalesce(nullif(excluded.name, ''), public.project_members.name);
end $$;

create or replace function public.team_remove(pid uuid, mail text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.can_manage_project(pid) then raise exception 'Solo el dueño o un administrador del proyecto'; end if;
  delete from public.project_members where project_id = pid and lower(email) = lower(trim(mail));
end $$;

-- Proyectos compartidos conmigo (la app descarga todo su historial cuando aparece uno nuevo)
create or replace function public.team_my_projects()
returns table (project_id uuid, role text)
language plpgsql security definer set search_path = public as $$
begin
  -- enlaza invitaciones hechas por correo antes de que la persona creara su cuenta
  update public.project_members set user_id = auth.uid()
   where user_id is null and lower(email) = lower(coalesce(auth.jwt()->>'email', ''));
  return query select m.project_id, m.role from public.project_members m where m.user_id = auth.uid();
end $$;

create or replace function public.team_members(pid uuid)
returns table (email text, name text, role text, joined boolean, created_at timestamptz)
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_read_project(pid) then raise exception 'Sin acceso a este proyecto'; end if;
  return query
    select p.email, p.name, 'dueno'::text, true, p.created_at from public.profiles p where p.id = public.project_owner(pid)
    union all
    select m.email, m.name, m.role, m.user_id is not null, m.created_at from public.project_members m where m.project_id = pid;
end $$;

revoke all on function public.team_invite(uuid, text, text, text), public.team_remove(uuid, text), public.team_my_projects(), public.team_members(uuid) from public, anon;
grant execute on function public.team_invite(uuid, text, text, text), public.team_remove(uuid, text), public.team_my_projects(), public.team_members(uuid) to authenticated;

-- Fotos: también se ven las de los compañeros de proyecto
drop policy if exists archivos_team_select on storage.objects;
create policy archivos_team_select on storage.objects for select to authenticated
  using (bucket_id = 'archivos' and public.is_active() and public.shares_project_with((storage.foldername(name))[1]));

-- Paso 3: cuentas, planes, funciones por cuenta, cupos y acceso temporal
-- 1. Planes
create table if not exists public.app_plans (
  id         text primary key,
  name       text not null,
  features   text[] not null default '{}',
  quotas     jsonb not null default '{}'::jsonb,   -- p. ej. {"sat_mes": 300}
  sort       int not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.app_plans enable row level security;
insert into public.app_plans (id, name, features, quotas, sort) values
  ('pendiente', 'Pendiente de aprobación', '{}', '{"sat_mes": 0}', 0),
  ('gratis',   'Gratis',   array['agricola','informes'], '{"sat_mes": 0}', 1),
  ('pro',      'Pro',      array['agricola','informes','satelite','maquinaria','ia','sig','gps','inventario','equipo','dron'], '{"sat_mes": 300}', 2),
  ('completo', 'Completo', array['agricola','informes','satelite','maquinaria','ia','sig','gps','inventario','equipo','dron','lidar','carbono','civil'], '{"sat_mes": 1000}', 3)
on conflict (id) do nothing;

-- Catálogo de funciones (lo usa el panel; la app tiene la misma lista en js/plans.js)
insert into public.app_config (key, value) values
  ('funciones', '["satelite","maquinaria","ia","lidar","dron","sig","gps","agricola","civil","carbono","informes","equipo","inventario"]'::jsonb),
  ('plan_nuevas_cuentas', '"pendiente"'::jsonb),  -- Andrés asigna el plan a cada cuenta nueva
  ('dias_prueba', '0'::jsonb),                 -- días con el plan «completo» al registrarse (0 = sin prueba)
  ('modo_sin_cuenta', 'true'::jsonb),          -- false = obliga a crear cuenta
  ('tope_sat_mes_negocio', '9000'::jsonb)      -- tope global (la cuenta gratis de Copernicus da 10 000 solicitudes/mes)
on conflict (key) do nothing;

-- 2. Columnas nuevas del perfil (todas con valor por defecto: no cambian cuentas existentes)
alter table public.profiles add column if not exists plan        text not null default 'pendiente';
alter table public.profiles add column if not exists features_add text[] not null default '{}';
alter table public.profiles add column if not exists features_del text[] not null default '{}';
alter table public.profiles add column if not exists quotas      jsonb not null default '{}'::jsonb;
alter table public.profiles add column if not exists expires_at  timestamptz;
alter table public.profiles add column if not exists trial_plan  text;          -- plan mientras dura la prueba
alter table public.profiles add column if not exists trial_until timestamptz;   -- fin de la prueba (no restringe el acceso)
alter table public.profiles add column if not exists notes       text not null default '';
-- Las cuentas que ya existían quedan en «completo» (no pierden nada de lo que ya usaban)
do $$ begin
  if not exists (select 1 from public.app_config where key = 'migracion_cuentas_hecha') then
    update public.profiles set plan = 'completo' where role <> 'admin';
    insert into public.app_config (key, value) values ('migracion_cuentas_hecha', to_jsonb(now()));
  end if;
  -- el administrador nunca queda «pendiente» (de todos modos tiene todas las funciones)
  update public.profiles set plan = 'completo' where role = 'admin' and plan = 'pendiente';
end $$;

-- 3. Uso de servicios externos por cuenta y mes
create table if not exists public.service_usage (
  user_id  uuid not null references auth.users(id) on delete cascade,
  service  text not null,
  month    date not null,
  n        int not null default 0,
  primary key (user_id, service, month)
);
alter table public.service_usage enable row level security;
drop policy if exists usage_select on public.service_usage;
create policy usage_select on public.service_usage for select to authenticated using (user_id = auth.uid() or public.is_admin());
grant select on public.service_usage to authenticated;

-- Ráfagas: máximo de solicitudes por minuto y por cuenta (evita que un script gaste el cupo del negocio)
create table if not exists public.service_rate (
  user_id uuid not null references auth.users(id) on delete cascade,
  service text not null,
  minute  timestamptz not null,
  n       int not null default 0,
  primary key (user_id, service, minute)
);
alter table public.service_rate enable row level security;   -- sin políticas: solo la usa service_use()
insert into public.app_config (key, value) values ('max_sat_minuto', '20'::jsonb) on conflict (key) do nothing;

-- 4. Acceso vigente: activa y sin vencer (el administrador nunca vence)
create or replace function public.is_active() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles
                  where id = auth.uid() and status = 'active'
                    and (role = 'admin' or expires_at is null or expires_at > now()))
$$;

-- Plan efectivo: mientras dura la prueba, el de prueba; al terminar, vuelve solo al plan normal
create or replace function public.effective_plan(p public.profiles) returns text
language sql stable set search_path = public as $$
  select case when p.trial_plan is not null and p.trial_until > now() then p.trial_plan else p.plan end
$$;

-- Funciones de una cuenta = las de su plan + agregadas − quitadas. El administrador tiene todas.
create or replace function public.account_features(uid uuid) returns text[]
language sql stable security definer set search_path = public as $$
  select case when p.role = 'admin'
    then (select array_agg(x) from jsonb_array_elements_text((select value from public.app_config where key = 'funciones')) x)
    else array(select distinct f from unnest(coalesce(pl.features, '{}') || p.features_add) f where f <> all (p.features_del) order by f)
  end
  from public.profiles p left join public.app_plans pl on pl.id = public.effective_plan(p)
  where p.id = uid
$$;

create or replace function public.has_feature(f text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_active() and f = any (coalesce(public.account_features(auth.uid()), '{}'))
$$;

-- Cupo mensual de un servicio (la cuenta puede tener uno propio que reemplaza al del plan)
create or replace function public.account_quota(uid uuid, q text) returns int
language sql stable security definer set search_path = public as $$
  select case when p.role = 'admin' then 1000000000
    else coalesce((p.quotas->>q)::int, (pl.quotas->>q)::int, 0) end
  from public.profiles p left join public.app_plans pl on pl.id = public.effective_plan(p)
  where p.id = uid
$$;

-- 5. Al registrarse: plan por defecto y prueba opcional (se agrega al disparador existente)
create or replace function public.apply_signup_plan() returns trigger
language plpgsql security definer set search_path = public as $$
declare d int; pl text;
begin
  if new.role = 'admin' then return new; end if;
  pl := coalesce((select value #>> '{}' from public.app_config where key = 'plan_nuevas_cuentas'), 'pendiente');
  d  := coalesce((select (value #>> '{}')::int from public.app_config where key = 'dias_prueba'), 0);
  new.plan := pl;
  if d > 0 then new.trial_plan := 'completo'; new.trial_until := now() + make_interval(days => d); end if;
  return new;
end $$;
drop trigger if exists profiles_signup_plan on public.profiles;
create trigger profiles_signup_plan before insert on public.profiles
  for each row execute function public.apply_signup_plan();

-- 6. Lo que la app necesita saber de mi cuenta (se guarda en el teléfono para usarlo sin señal)
create or replace function public.my_access() returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.profiles; m date := date_trunc('month', now())::date;
begin
  update public.profiles set last_seen = now() where id = auth.uid() returning * into p;
  if p.id is null then return null; end if;
  return jsonb_build_object(
    'role', p.role, 'status', p.status, 'plan', public.effective_plan(p),
    'plan_name', (select name from public.app_plans where id = public.effective_plan(p)),
    'features', to_jsonb(public.account_features(p.id)),
    'expires_at', case when p.role = 'admin' then null else p.expires_at end,
    'trial_until', case when p.trial_until > now() then p.trial_until end,
    'active', public.is_active(),
    'sat_mes', public.account_quota(p.id, 'sat_mes'),
    'sat_usado', coalesce((select n from public.service_usage where user_id = p.id and service = 'sat' and month = m), 0),
    'checked_at', now());
end $$;
revoke all on function public.my_access() from public, anon;
grant execute on function public.my_access() to authenticated;

-- Planes visibles para todos (la pantalla de registro y el modo sin cuenta los muestran)
drop policy if exists plans_select on public.app_plans;
create policy plans_select on public.app_plans for select to anon, authenticated using (true);
grant select on public.app_plans to anon, authenticated;

-- 7. Uso de un servicio externo: lo llama la Edge Function con el token del usuario.
--    Verifica cuenta vigente, función incluida y cupo; suma el uso. Atómico.
create or replace function public.service_use(svc text, units int default 1) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); m date := date_trunc('month', now())::date;
        feat text; q int; used int; total int; tope int;
begin
  if uid is null then raise exception 'Sin sesión'; end if;
  if units < 1 or units > 50 then raise exception 'Unidades inválidas'; end if;
  if not public.is_active() then raise exception 'ACCESO: Tu acceso está restringido o vencido'; end if;
  feat := case svc when 'sat' then 'satelite' else svc end;
  if not public.has_feature(feat) then raise exception 'PLAN: Esta función no está incluida en tu plan'; end if;
  q := public.account_quota(uid, svc || '_mes');
  -- tope global del negocio (protege la cuenta general del proveedor)
  tope := coalesce((select (value #>> '{}')::int from public.app_config where key = 'tope_' || svc || '_mes_negocio'), 1000000000);
  perform pg_advisory_xact_lock(hashtext('service_use_' || svc));
  select coalesce(sum(n), 0) into total from public.service_usage where service = svc and month = m;
  if total + units > tope then raise exception 'CUPO: Se alcanzó el cupo mensual del servicio. Vuelve a intentarlo el próximo mes'; end if;
  -- ráfagas por minuto (el administrador no tiene límite)
  if not public.is_admin() then
    delete from public.service_rate where user_id = uid and minute < now() - interval '1 hour';
    insert into public.service_rate (user_id, service, minute, n) values (uid, svc, date_trunc('minute', now()), units)
    on conflict (user_id, service, minute) do update set n = public.service_rate.n + excluded.n
    returning n into used;
    if used > coalesce((select (value #>> '{}')::int from public.app_config where key = 'max_' || svc || '_minuto'), 20) then
      raise exception 'CUPO: Demasiadas solicitudes seguidas. Espera un minuto';
    end if;
  end if;
  insert into public.service_usage (user_id, service, month, n) values (uid, svc, m, 0)
  on conflict (user_id, service, month) do nothing;
  select n into used from public.service_usage where user_id = uid and service = svc and month = m for update;
  if used + units > q then raise exception 'CUPO: Usaste tu cupo de este mes (% de %)', used, q; end if;
  update public.service_usage set n = n + units where user_id = uid and service = svc and month = m;
  return jsonb_build_object('ok', true, 'usado', used + units, 'cupo', q);
end $$;
revoke all on function public.service_use(text, int) from public, anon;
grant execute on function public.service_use(text, int) to authenticated;

-- 8. Panel del administrador
create or replace function public.admin_list_accounts()
returns table (id uuid, email text, name text, role text, status text, plan text, plan_efectivo text,
               features text[], features_add text[], features_del text[], quotas jsonb,
               expires_at timestamptz, notes text, created_at timestamptz, last_seen timestamptz,
               registros bigint, sat_usado int)
language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', now())::date;
begin
  if not public.is_admin() then raise exception 'Solo el administrador'; end if;
  return query
    select p.id, p.email, p.name, p.role, p.status, p.plan, public.effective_plan(p),
           public.account_features(p.id), p.features_add, p.features_del, p.quotas,
           p.expires_at, p.notes, p.created_at, p.last_seen,
           (select count(*) from public.records r where r.user_id = p.id),
           coalesce((select u.n from public.service_usage u where u.user_id = p.id and u.service = 'sat' and u.month = m), 0)
    from public.profiles p order by p.role = 'admin' desc, p.created_at desc;
end $$;

-- Cambia plan, funciones extra/quitadas, cupos, vencimiento y notas de una cuenta.
-- Los parámetros nulos no cambian nada. clear_expiry = true quita el vencimiento (acceso indefinido).
create or replace function public.admin_update_account(target uuid, new_plan text default null,
  add_features text[] default null, del_features text[] default null, new_quotas jsonb default null,
  new_expires_at timestamptz default null, clear_expiry boolean default false, new_notes text default null)
returns void language plpgsql security definer set search_path = public as $$
declare cat text[];
begin
  if not public.is_admin() then raise exception 'Solo el administrador'; end if;
  if target = auth.uid() then raise exception 'Tu cuenta de administrador siempre tiene todo'; end if;
  if (select role from public.profiles where id = target) = 'admin' then raise exception 'No se puede cambiar otra cuenta de administrador'; end if;
  if new_plan is not null and not exists (select 1 from public.app_plans where id = new_plan) then raise exception 'Plan inexistente'; end if;
  cat := array(select jsonb_array_elements_text((select value from public.app_config where key = 'funciones')));
  if add_features is not null and not (add_features <@ cat) then raise exception 'Función desconocida'; end if;
  if del_features is not null and not (del_features <@ cat) then raise exception 'Función desconocida'; end if;
  update public.profiles set
    plan         = coalesce(new_plan, plan),
    trial_plan   = case when new_plan is not null then null else trial_plan end,
    trial_until  = case when new_plan is not null then null else trial_until end,
    features_add = coalesce(add_features, features_add),
    features_del = coalesce(del_features, features_del),
    quotas       = coalesce(new_quotas, quotas),
    expires_at   = case when clear_expiry then null else coalesce(new_expires_at, expires_at) end,
    notes        = coalesce(new_notes, notes)
  where id = target;
  if not found then raise exception 'Cuenta no encontrada'; end if;
end $$;

-- Crea o cambia un plan (nombre, funciones y cupos)
create or replace function public.admin_save_plan(pid text, pname text, pfeatures text[], pquotas jsonb, psort int default 0)
returns void language plpgsql security definer set search_path = public as $$
declare cat text[];
begin
  if not public.is_admin() then raise exception 'Solo el administrador'; end if;
  if pid !~ '^[a-z0-9_-]{2,30}$' then raise exception 'Identificador de plan inválido'; end if;
  cat := array(select jsonb_array_elements_text((select value from public.app_config where key = 'funciones')));
  if not (pfeatures <@ cat) then raise exception 'Función desconocida'; end if;
  insert into public.app_plans (id, name, features, quotas, sort, updated_at) values (pid, pname, pfeatures, coalesce(pquotas, '{}'), psort, now())
  on conflict (id) do update set name = excluded.name, features = excluded.features, quotas = excluded.quotas, sort = excluded.sort, updated_at = now();
end $$;

-- Uso de servicios del mes, por servicio (para vigilar la cuenta del negocio)
create or replace function public.admin_usage(meses int default 3)
returns table (service text, month date, total bigint, cuentas bigint)
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Solo el administrador'; end if;
  return query select u.service, u.month, sum(u.n)::bigint, count(*)::bigint from public.service_usage u
    where u.month >= (date_trunc('month', now()) - make_interval(months => greatest(meses, 1) - 1))::date
    group by 1, 2 order by 2 desc, 1;
end $$;

revoke all on function public.admin_list_accounts(), public.admin_update_account(uuid, text, text[], text[], jsonb, timestamptz, boolean, text),
                       public.admin_save_plan(text, text, text[], jsonb, int), public.admin_usage(int) from public, anon;
grant execute on function public.admin_list_accounts(), public.admin_update_account(uuid, text, text[], text[], jsonb, timestamptz, boolean, text),
                          public.admin_save_plan(text, text, text[], jsonb, int), public.admin_usage(int) to authenticated;

-- 9. Cuentas vencidas o restringidas tampoco suben/ven archivos (is_active ya incluye el vencimiento;
--    las políticas de records y storage existentes lo usan, así que no hace falta recrearlas).

-- 10. Avisos push al administrador (cuenta nueva por aprobar)
--     La app del administrador guarda aquí su suscripción Web Push; la Edge Function «avisos»
--     (llamada por un Database Webhook al insertar en profiles) le manda la notificación.
create table if not exists public.push_subs (
  endpoint   text primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now()
);
alter table public.push_subs enable row level security;   -- sin políticas: solo por funciones

create or replace function public.push_subscribe(ep text, k text, a text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sin sesión'; end if;
  if ep !~ '^https://' or length(ep) > 1000 then raise exception 'Suscripción inválida'; end if;
  insert into public.push_subs (endpoint, user_id, p256dh, auth) values (ep, auth.uid(), k, a)
  on conflict (endpoint) do update set user_id = auth.uid(), p256dh = excluded.p256dh, auth = excluded.auth;
end $$;
create or replace function public.push_unsubscribe(ep text) returns void
language sql security definer set search_path = public as $$
  delete from public.push_subs where endpoint = ep and user_id = auth.uid()
$$;
revoke all on function public.push_subscribe(text, text, text), public.push_unsubscribe(text) from public, anon;
grant execute on function public.push_subscribe(text, text, text), public.push_unsubscribe(text) to authenticated;
insert into public.app_config (key, value) values ('vapid_public', '""'::jsonb) on conflict (key) do nothing;

-- 11. Si una cuenta cambia de correo en Auth, su perfil lo sigue (el rol NUNCA depende del correo: va por id)
create or replace function public.sync_profile_email() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.email is distinct from old.email then
    update public.profiles set email = new.email where id = new.id;
    -- el registro del dueño (solo se usa al crear la primera cuenta) también sigue al administrador
    update public.app_admins set email = lower(new.email) where lower(email) = lower(old.email);
  end if;
  return new;
end $$;
drop trigger if exists on_auth_user_email on auth.users;
create trigger on_auth_user_email after update of email on auth.users
  for each row execute function public.sync_profile_email();

-- 12. Mensajes del administrador: generales (todos o un plan) e individuales (una cuenta), con buzón y leído
create table if not exists public.app_messages (
  id         uuid primary key default gen_random_uuid(),
  audience   text not null check (audience in ('todos', 'plan', 'cuenta')),
  plan       text,
  target     uuid references auth.users(id) on delete cascade,
  title      text not null,
  body       text not null default '',
  created_at timestamptz not null default now(),
  check ((audience = 'plan') = (plan is not null) and (audience = 'cuenta') = (target is not null))
);
create index if not exists app_messages_target on public.app_messages (target);
create table if not exists public.message_reads (
  message_id uuid not null references public.app_messages(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  read_at    timestamptz not null default now(),
  primary key (message_id, user_id)
);
alter table public.app_messages enable row level security;   -- sin políticas: solo por funciones
alter table public.message_reads enable row level security;

create or replace function public.admin_send_message(aud text, ttl text, txt text, pplan text default null, ptarget uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare mid uuid;
begin
  if not public.is_admin() then raise exception 'Solo el administrador'; end if;
  if coalesce(trim(ttl), '') = '' then raise exception 'Escribe un título'; end if;
  if length(ttl) > 120 or length(coalesce(txt, '')) > 4000 then raise exception 'Mensaje demasiado largo'; end if;
  if aud = 'plan' and not exists (select 1 from public.app_plans where id = pplan) then raise exception 'Plan inexistente'; end if;
  if aud = 'cuenta' and not exists (select 1 from public.profiles where id = ptarget) then raise exception 'Cuenta no encontrada'; end if;
  insert into public.app_messages (audience, plan, target, title, body)
  values (aud, case when aud = 'plan' then pplan end, case when aud = 'cuenta' then ptarget end, trim(ttl), coalesce(txt, ''))
  returning id into mid;
  return mid;
end $$;

-- Mi buzón: mensajes para todos, para mi plan (efectivo) o para mí, desde que creé la cuenta
create or replace function public.my_messages(lim int default 100)
returns table (id uuid, title text, body text, created_at timestamptz, audience text, leido boolean)
language plpgsql security definer set search_path = public as $$
declare p public.profiles;
begin
  select * into p from public.profiles where profiles.id = auth.uid();
  if p.id is null then return; end if;
  return query
    select m.id, m.title, m.body, m.created_at, m.audience,
           exists (select 1 from public.message_reads r where r.message_id = m.id and r.user_id = p.id)
    from public.app_messages m
    where (m.audience = 'todos' and m.created_at >= p.created_at - interval '30 days')
       or (m.audience = 'plan' and m.plan = public.effective_plan(p))
       or (m.audience = 'cuenta' and m.target = p.id)
    order by m.created_at desc limit greatest(1, least(lim, 300));
end $$;

create or replace function public.message_read(mid uuid) returns void
language sql security definer set search_path = public as $$
  insert into public.message_reads (message_id, user_id) select mid, auth.uid()
  where auth.uid() is not null and exists (select 1 from public.my_messages(300) x where x.id = mid)
  on conflict do nothing
$$;

-- Para el administrador: mensajes enviados con cuántos los leyeron
create or replace function public.admin_messages(lim int default 50)
returns table (id uuid, audience text, plan text, target_email text, title text, body text, created_at timestamptz, leidos bigint)
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Solo el administrador'; end if;
  return query select m.id, m.audience, m.plan, (select email from public.profiles where profiles.id = m.target), m.title, m.body, m.created_at,
                      (select count(*) from public.message_reads r where r.message_id = m.id)
               from public.app_messages m order by m.created_at desc limit greatest(1, least(lim, 300));
end $$;

revoke all on function public.admin_send_message(text, text, text, text, uuid), public.my_messages(int), public.message_read(uuid), public.admin_messages(int) from public, anon;
grant execute on function public.admin_send_message(text, text, text, text, uuid), public.my_messages(int), public.message_read(uuid), public.admin_messages(int) to authenticated;

-- Paso 4: verificación (debe mostrar las mismas filas en records y respaldo, y tu cuenta como admin)
select (select count(*) from public.records) as filas_records,
       (select count(*) from public.records_respaldo_20261207) as filas_respaldo,
       (select count(*) from public.profiles) as cuentas,
       (select string_agg(email || ' → ' || role || ' / ' || plan, ', ') from public.profiles) as detalle;
-- Las cuentas que ya existían quedan en «completo»; las que se creen desde ahora quedan «pendiente» hasta que les asignes plan.
