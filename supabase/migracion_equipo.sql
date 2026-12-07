-- =====================================================================
-- Lumetra · migración 2026-12: EQUIPO por proyecto (roles, invitaciones, aprobación)
-- Solo AGREGA tablas, funciones y políticas. No borra ni modifica datos existentes.
-- Se puede ejecutar varias veces. Pégala en Supabase → SQL Editor → Run.
-- Roles: dueno (quien creó el proyecto, implícito) · admin · editor · campo · lector
--   admin  : invita, quita, aprueba y edita todo
--   editor : crea y edita registros del proyecto
--   campo  : crea y edita registros (tareas, mediciones); la aprobación la hace dueno/admin
--   lector : solo ve
-- =====================================================================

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
