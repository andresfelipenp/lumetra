-- =====================================================================
-- Lumetra · esquema para Supabase
-- Pégalo completo en Supabase → SQL Editor → New query → Run.
-- Se puede ejecutar varias veces sin dañar datos.
-- =====================================================================

-- 1. Tabla única de registros (proyectos, lotes, árboles, cultivos, suelo…)
create table if not exists public.records (
  id          uuid primary key,
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind        text not null,
  project_id  uuid,
  updated_at  timestamptz not null,
  removed     boolean not null default false,
  data        jsonb not null
);
create index if not exists records_user_updated on public.records (user_id, updated_at);
create index if not exists records_user_kind on public.records (user_id, kind);

-- 2. Seguridad: cada usuario solo ve y modifica sus propios registros
alter table public.records enable row level security;

drop policy if exists records_select on public.records;
drop policy if exists records_insert on public.records;
drop policy if exists records_update on public.records;
create policy records_select on public.records for select to authenticated using (auth.uid() = user_id);
create policy records_insert on public.records for insert to authenticated with check (auth.uid() = user_id);
create policy records_update on public.records for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 3. Subida en lote: inserta o actualiza solo si la versión que llega es igual o más nueva
create or replace function public.upsert_records(recs jsonb)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare n integer;
begin
  with incoming as (
    select (r->>'id')::uuid                                   as id,
           r->>'kind'                                         as kind,
           nullif(r->>'projectID', '')::uuid                  as project_id,
           coalesce((r->>'updatedAt')::timestamptz, now())    as updated_at,
           coalesce((r->>'removed')::boolean, false)          as removed,
           r                                                  as data
    from jsonb_array_elements(recs) as r
  )
  insert into public.records (id, user_id, kind, project_id, updated_at, removed, data)
  select id, auth.uid(), kind, project_id, updated_at, removed, data from incoming
  on conflict (id) do update
     set kind = excluded.kind, project_id = excluded.project_id, updated_at = excluded.updated_at,
         removed = excluded.removed, data = excluded.data
   where public.records.updated_at <= excluded.updated_at
     and public.records.user_id = auth.uid();
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.upsert_records(jsonb) from public, anon;
grant execute on function public.upsert_records(jsonb) to authenticated;

-- 4. Función mínima para mantener el proyecto activo (la llama GitHub cada 3 días)
create or replace function public.ping()
returns timestamptz language sql security definer set search_path = public
as $$ select now() $$;
grant execute on function public.ping() to anon, authenticated;

-- 5. Almacenamiento privado de archivos (fotos y nubes de puntos)
insert into storage.buckets (id, name, public, file_size_limit)
values ('archivos', 'archivos', false, 52428800)
on conflict (id) do nothing;

drop policy if exists archivos_select on storage.objects;
drop policy if exists archivos_insert on storage.objects;
drop policy if exists archivos_update on storage.objects;
drop policy if exists archivos_delete on storage.objects;
create policy archivos_select on storage.objects for select to authenticated
  using (bucket_id = 'archivos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy archivos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'archivos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy archivos_update on storage.objects for update to authenticated
  using (bucket_id = 'archivos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy archivos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'archivos' and (storage.foldername(name))[1] = auth.uid()::text);

-- =====================================================================
-- 6. Cuentas, roles y administración (dueño y único administrador)
--    ⚠️ Antes de ejecutar: cambia el correo del administrador si usarás otro.
-- =====================================================================
create table if not exists public.app_admins (email text primary key);
-- Sin correos en el código: la PRIMERA cuenta que se registre queda como administrador (ver handle_new_user).
revoke all on public.app_admins from anon, authenticated;

create table if not exists public.app_config (
  key   text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
insert into public.app_config (key, value) values
  ('registros_abiertos', 'true'::jsonb),
  ('mensaje_global', '""'::jsonb)
on conflict (key) do nothing;

create table if not exists public.profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  email      text,
  name       text,
  role       text not null default 'user'   check (role in ('admin', 'user')),
  status     text not null default 'active' check (status in ('active', 'suspended')),
  created_at timestamptz not null default now(),
  last_seen  timestamptz
);
alter table public.profiles enable row level security;
alter table public.app_config enable row level security;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin' and status = 'active')
$$;

create or replace function public.is_active() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and status = 'active')
$$;

-- Perfil automático al registrarse; bloquea registros si el administrador los cerró
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare es_admin boolean;
begin
  -- La primera cuenta del proyecto se convierte en administrador (dueño de la app)
  lock table public.app_admins in exclusive mode;
  if not exists (select 1 from public.app_admins) then
    insert into public.app_admins (email) values (lower(new.email));
  end if;
  es_admin := exists (select 1 from public.app_admins a where lower(a.email) = lower(new.email));
  if not es_admin and coalesce((select value::text from public.app_config where key = 'registros_abiertos'), 'true') = 'false' then
    raise exception 'Los registros están cerrados por el administrador';
  end if;
  insert into public.profiles (id, email, name, role)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'name', ''), case when es_admin then 'admin' else 'user' end)
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Perfiles para cuentas que ya existían antes de este bloque
insert into public.profiles (id, email, name, role)
select u.id, u.email, coalesce(u.raw_user_meta_data->>'name', ''),
       case when exists (select 1 from public.app_admins a where lower(a.email) = lower(u.email)) then 'admin' else 'user' end
from auth.users u on conflict (id) do nothing;

-- Políticas: cada uno ve su perfil, el administrador ve todos. Nadie edita perfiles directamente.
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());
drop policy if exists config_select on public.app_config;
create policy config_select on public.app_config for select to anon, authenticated using (true);
drop policy if exists config_admin on public.app_config;
create policy config_admin on public.app_config for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
grant select on public.profiles to authenticated;
grant select on public.app_config to anon, authenticated;
grant insert, update, delete on public.app_config to authenticated;

-- Las cuentas suspendidas no pueden leer ni escribir datos
drop policy if exists records_select on public.records;
drop policy if exists records_insert on public.records;
drop policy if exists records_update on public.records;
create policy records_select on public.records for select to authenticated using (auth.uid() = user_id and public.is_active());
create policy records_insert on public.records for insert to authenticated with check (auth.uid() = user_id and public.is_active());
create policy records_update on public.records for update to authenticated using (auth.uid() = user_id and public.is_active()) with check (auth.uid() = user_id);

-- Mi perfil (y registro de última conexión)
create or replace function public.my_profile() returns public.profiles
language plpgsql security definer set search_path = public as $$
declare p public.profiles;
begin
  update public.profiles set last_seen = now() where id = auth.uid() returning * into p;
  return p;
end $$;
grant execute on function public.my_profile() to authenticated;

-- ---------- Funciones solo para el administrador ----------
create or replace function public.admin_list_users()
returns table (id uuid, email text, name text, role text, status text, created_at timestamptz,
               last_seen timestamptz, registros bigint)
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Solo el administrador'; end if;
  return query
    select p.id, p.email, p.name, p.role, p.status, p.created_at, p.last_seen,
           (select count(*) from public.records r where r.user_id = p.id)
    from public.profiles p order by p.created_at desc;
end $$;

create or replace function public.admin_set_status(target uuid, nuevo text)
returns void language plpgsql security definer set search_path = public, auth as $$
begin
  if not public.is_admin() then raise exception 'Solo el administrador'; end if;
  if target = auth.uid() then raise exception 'No puedes suspender tu propia cuenta'; end if;
  if nuevo not in ('active', 'suspended') then raise exception 'Estado inválido'; end if;
  update public.profiles set status = nuevo where id = target;
  -- bloquea también el inicio de sesión y cierra las sesiones abiertas
  update auth.users set banned_until = case when nuevo = 'suspended' then '2999-01-01'::timestamptz else null end
   where id = target;
  if nuevo = 'suspended' then delete from auth.sessions where user_id = target; end if;
end $$;

create or replace function public.admin_delete_user(target uuid)
returns void language plpgsql security definer set search_path = public, auth as $$
begin
  if not public.is_admin() then raise exception 'Solo el administrador'; end if;
  if target = auth.uid() then raise exception 'No puedes eliminar tu propia cuenta'; end if;
  delete from auth.users where id = target;   -- borra en cascada su perfil y sus registros
end $$;

revoke all on function public.admin_list_users(), public.admin_set_status(uuid, text),
                       public.admin_delete_user(uuid) from public, anon;
grant execute on function public.admin_list_users(), public.admin_set_status(uuid, text),
                          public.admin_delete_user(uuid) to authenticated;

-- El administrador puede listar y borrar los archivos de cualquier usuario (para eliminar cuentas)
drop policy if exists archivos_admin_select on storage.objects;
drop policy if exists archivos_admin_delete on storage.objects;
create policy archivos_admin_select on storage.objects for select to authenticated
  using (bucket_id = 'archivos' and public.is_admin());
create policy archivos_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'archivos' and public.is_admin());

-- Los archivos de usuarios suspendidos tampoco se pueden subir ni descargar
drop policy if exists archivos_select on storage.objects;
drop policy if exists archivos_insert on storage.objects;
create policy archivos_select on storage.objects for select to authenticated
  using (bucket_id = 'archivos' and (storage.foldername(name))[1] = auth.uid()::text and public.is_active());
create policy archivos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'archivos' and (storage.foldername(name))[1] = auth.uid()::text and public.is_active());
