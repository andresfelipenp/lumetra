-- =====================================================================
-- Lumetra · cambiar el correo de la cuenta ADMINISTRADORA (misma cuenta, mismo id, mismos datos)
-- Pegar en Supabase → SQL Editor → Run. Cambia SOLO el correo; la contraseña sigue siendo la misma.
-- El rol de administrador va por id (profiles.role), no por correo: no se pierde nada.
-- Antes: revisa que el correo nuevo NO tenga ya una cuenta en Lumetra (el bloque lo verifica y se detiene).
-- =====================================================================
do $$
declare
  viejo text := 'CORREO_ACTUAL_DEL_ADMIN';
  nuevo text := 'CORREO_NUEVO';
  uid uuid;
begin
  select id into uid from auth.users where lower(email) = lower(viejo);
  if uid is null then raise exception 'No existe una cuenta con el correo %', viejo; end if;
  if not exists (select 1 from public.profiles where id = uid and role = 'admin') then raise exception 'La cuenta % no es la administradora', viejo; end if;
  if exists (select 1 from auth.users where lower(email) = lower(nuevo)) then
    raise exception 'Ya existe una cuenta con %: bórrala primero desde Administración (si está vacía) o usa otro correo', nuevo;
  end if;
  -- copia de respaldo de lo que se toca
  create table if not exists public.respaldo_cambio_correo (at timestamptz default now(), user_id uuid, correo_anterior text, correo_nuevo text);
  insert into public.respaldo_cambio_correo (user_id, correo_anterior, correo_nuevo) values (uid, viejo, nuevo);
  -- Auth: correo confirmado de una vez (no hace falta abrir la bandeja nueva)
  update auth.users set email = lower(nuevo), email_confirmed_at = coalesce(email_confirmed_at, now()), updated_at = now() where id = uid;
  -- identidad de inicio de sesión con correo
  update auth.identities set identity_data = identity_data || jsonb_build_object('email', lower(nuevo), 'email_verified', true), updated_at = now()
   where user_id = uid and provider = 'email';
  -- perfil, registro del dueño e invitaciones a proyectos hechas a su correo viejo
  update public.profiles set email = lower(nuevo) where id = uid;
  update public.app_admins set email = lower(nuevo) where lower(email) = lower(viejo);
  if to_regclass('public.project_members') is not null then
    update public.project_members set email = lower(nuevo), user_id = uid where lower(email) = lower(viejo);
  end if;
  raise notice 'Listo: la cuenta administradora ahora ingresa con %', nuevo;
end $$;
alter table if exists public.respaldo_cambio_correo enable row level security;

-- verificación: debe mostrar el correo nuevo con rol admin y sus registros intactos
select p.email, p.role, (select count(*) from public.records r where r.user_id = p.id) as registros,
       (select string_agg(email, ', ') from public.app_admins) as dueno
from public.profiles p where p.role = 'admin';
