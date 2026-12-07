-- (lo incluye prueba_cuentas.sql) simula auth.identities y corre cambiar_correo_admin.sql con los correos de prueba
create table if not exists auth.identities (user_id uuid, provider text, identity_data jsonb, updated_at timestamptz);
alter table auth.users add column if not exists email_confirmed_at timestamptz, add column if not exists updated_at timestamptz;
insert into auth.identities values ('00000000-0000-0000-0000-0000000000a1', 'email', '{"email":"a@x.co"}', now());
\set viejo_sql `sed "s/CORREO_ACTUAL_DEL_ADMIN/a@x.co/; s/CORREO_NUEVO/admin@lumetra.co/" /home/user/lumetra/supabase/cambiar_correo_admin.sql > /tmp/lumetra_cc.sql; echo ok`
\i /tmp/lumetra_cc.sql
select pg_temp.check((select email from auth.users where id = '00000000-0000-0000-0000-0000000000a1') = 'admin@lumetra.co', 'auth con correo nuevo');
select pg_temp.check((select identity_data->>'email' from auth.identities where user_id = '00000000-0000-0000-0000-0000000000a1') = 'admin@lumetra.co', 'identidad con correo nuevo');
select pg_temp.check((select role from public.profiles where id = '00000000-0000-0000-0000-0000000000a1') = 'admin' and (select email from public.profiles where id = '00000000-0000-0000-0000-0000000000a1') = 'admin@lumetra.co', 'sigue admin con el correo nuevo');
select pg_temp.check((select string_agg(email, ',') from public.app_admins) = 'admin@lumetra.co', 'registro del dueño actualizado');
-- alguien que se registre con el correo viejo NO queda admin
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f1', 'a@x.co');
select pg_temp.check((select role from public.profiles where id = '00000000-0000-0000-0000-0000000000f1') = 'user', 'correo viejo ya no da admin');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1', 'admin@lumetra.co'); set role authenticated;
select pg_temp.check(public.is_admin() and (select count(*) from public.admin_list_accounts()) >= 4, 'admin opera igual tras el cambio');
reset role;
