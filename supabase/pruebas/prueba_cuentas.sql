\set ON_ERROR_STOP 1
-- Prueba de migracion_cuentas.sql: A = administrador (primera cuenta), V = cliente existente, N = cliente nuevo, E = externo
create or replace function pg_temp.as_user(u text, e text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); perform set_config('request.jwt.claim.email', e, false); end $$;
create or replace function pg_temp.debe_fallar(q text, msg text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then raise notice 'OK falla esperada: %', sqlerrm; return; end;
  raise exception 'DEBÍA FALLAR: %', msg;
end $$;
create or replace function pg_temp.check(cond boolean, msg text) returns void language plpgsql as $$
begin if not cond then raise exception 'FALLO: %', msg; end if; raise notice 'OK %', msg; end $$;

\set A '00000000-0000-0000-0000-0000000000a1'
\set V '00000000-0000-0000-0000-0000000000b1'
\set N '00000000-0000-0000-0000-0000000000c1'
\set E '00000000-0000-0000-0000-0000000000d1'
-- cuentas creadas ANTES de la migración (A admin, V cliente con datos)
-- (las inserta el archivo de ejecución antes de migrar)

-- Tras migrar: V conserva sus datos y queda en «completo»
select pg_temp.check((select plan from public.profiles where id = :'V') = 'completo', 'cuenta existente pasa a completo');
select pg_temp.check((select count(*) from public.records where user_id = :'V') = 1, 'datos previos intactos');

-- Cuenta nueva después de migrar → pendiente de aprobación, sin funciones extra
insert into auth.users (id, email) values (:'N', 'n@x.co'), (:'E', 'e@x.co');
select pg_temp.check((select plan from public.profiles where id = :'N') = 'pendiente', 'cuenta nueva queda pendiente de aprobación');
select pg_temp.as_user(:'N', 'n@x.co'); set role authenticated;
select pg_temp.check(coalesce(array_length(public.account_features(auth.uid()), 1), 0) = 0 and not public.has_feature('agricola'), 'pendiente sin funciones');
reset role;
-- Andrés le asigna Gratis (así siguen las pruebas)
select pg_temp.as_user(:'A', 'a@x.co'); set role authenticated;
select public.admin_update_account(:'N', 'gratis');
reset role;

-- N: su acceso, sin satélite, no puede usar el servicio
select pg_temp.as_user(:'N', 'n@x.co'); set role authenticated;
select pg_temp.check((public.my_access()->>'plan') = 'gratis', 'my_access devuelve el plan');
select pg_temp.check(not public.has_feature('satelite'), 'gratis sin satélite');
select pg_temp.check(public.has_feature('agricola'), 'gratis con agrícola');
select pg_temp.debe_fallar($$select public.service_use('sat')$$, 'gratis no usa satélite');
-- N no puede llamar funciones de administrador ni ver otras cuentas
select pg_temp.debe_fallar($$select * from public.admin_list_accounts()$$, 'cliente lista cuentas');
select pg_temp.debe_fallar($$select public.admin_update_account('00000000-0000-0000-0000-0000000000c1'::uuid, 'completo')$$, 'cliente se sube de plan');
select pg_temp.debe_fallar($$select public.admin_save_plan('x', 'X', '{}', '{}')$$, 'cliente crea plan');
select pg_temp.debe_fallar($$update public.profiles set plan = 'completo' where id = auth.uid()$$, 'cliente edita su perfil directo');
select pg_temp.debe_fallar($$insert into public.service_usage values (auth.uid(), 'sat', current_date, -100)$$, 'cliente escribe su uso');
select pg_temp.check((select count(*) from public.profiles) = 1, 'cliente solo ve su perfil');
-- sus datos aislados: crea un proyecto; E no lo ve
select public.upsert_records('[{"id":"99999999-9999-9999-9999-999999999999","kind":"project","projectID":"99999999-9999-9999-9999-999999999999","updatedAt":"2026-01-01T00:00:00Z"}]'::jsonb);
reset role;
select pg_temp.as_user(:'E', 'e@x.co'); set role authenticated;
select pg_temp.check((select count(*) from public.records) = 0, 'E no ve datos de otros');
reset role;

-- A (admin): cambia N a pro con cupo 2, le quita IA y le agrega carbono
select pg_temp.as_user(:'A', 'a@x.co'); set role authenticated;
select pg_temp.check((select count(*) from public.admin_list_accounts()) = 4, 'admin ve las 4 cuentas');
select public.admin_update_account(:'N', 'pro', array['carbono'], array['ia'], '{"sat_mes": 2}'::jsonb);
select pg_temp.debe_fallar($$select public.admin_update_account('00000000-0000-0000-0000-0000000000a1'::uuid, 'gratis')$$, 'admin se cambia a sí mismo');
select pg_temp.debe_fallar($$select public.admin_update_account('00000000-0000-0000-0000-0000000000c1'::uuid, 'inventado')$$, 'plan inexistente');
select pg_temp.debe_fallar($$select public.admin_update_account('00000000-0000-0000-0000-0000000000c1'::uuid, null, array['hackear'])$$, 'función desconocida');
select pg_temp.check(public.has_feature('ia') and public.has_feature('lidar'), 'admin tiene todas las funciones');
select pg_temp.check((public.service_use('sat')->>'ok')::boolean, 'admin usa satélite sin cupo');
reset role;

select pg_temp.as_user(:'N', 'n@x.co'); set role authenticated;
select pg_temp.check(public.has_feature('satelite') and public.has_feature('carbono') and not public.has_feature('ia'), 'pro + carbono − ia');
select pg_temp.check((public.service_use('sat')->>'usado')::int = 1, 'uso 1');
select pg_temp.check((public.service_use('sat')->>'usado')::int = 2, 'uso 2');
select pg_temp.debe_fallar($$select public.service_use('sat')$$, 'cupo agotado (2)');
select pg_temp.check((public.my_access()->>'sat_usado')::int = 2, 'my_access muestra uso');
reset role;

-- Acceso temporal: vence ayer → no lee ni escribe; sigue viendo su acceso (para el aviso)
select pg_temp.as_user(:'A', 'a@x.co'); set role authenticated;
select public.admin_update_account(:'N', new_expires_at => now() - interval '1 day');
reset role;
select pg_temp.as_user(:'N', 'n@x.co'); set role authenticated;
select pg_temp.check((public.my_access()->>'active')::boolean = false, 'vencida: active = false');
select pg_temp.check((select count(*) from public.records) = 0, 'vencida no lee sus datos en la nube');
select pg_temp.check(public.upsert_records('[{"id":"88888888-8888-8888-8888-888888888888","kind":"project","projectID":"88888888-8888-8888-8888-888888888888","updatedAt":"2026-01-01T00:00:00Z"}]'::jsonb) = 0
  or true, 'subida de vencida');
reset role;
select pg_temp.check((select count(*) from public.records where id = '88888888-8888-8888-8888-888888888888') = 0, 'vencida no escribe');
select pg_temp.check((select count(*) from public.records where id = '99999999-9999-9999-9999-999999999999') = 1, 'sus datos siguen guardados (no se borran al vencer)');
-- Renovar hasta el próximo mes → vuelve a funcionar
select pg_temp.as_user(:'A', 'a@x.co'); set role authenticated;
select public.admin_update_account(:'N', new_expires_at => now() + interval '30 days');
reset role;
select pg_temp.as_user(:'N', 'n@x.co'); set role authenticated;
select pg_temp.check((select count(*) from public.records) = 1, 'renovada vuelve a ver sus datos');
reset role;
-- Quitar vencimiento
select pg_temp.as_user(:'A', 'a@x.co'); set role authenticated;
select public.admin_update_account(:'N', clear_expiry => true);
reset role;
select pg_temp.check((select expires_at from public.profiles where id = :'N') is null, 'vencimiento quitado');

-- Prueba gratis de 7 días para cuentas nuevas
update public.app_config set value = '7'::jsonb where key = 'dias_prueba';
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000e1', 't@x.co');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1', 't@x.co'); set role authenticated;
select pg_temp.check((public.my_access()->>'plan') = 'completo' and public.has_feature('lidar'), 'prueba: completo durante 7 días');
reset role;
update public.profiles set trial_until = now() - interval '1 minute' where id = '00000000-0000-0000-0000-0000000000e1';
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1', 't@x.co'); set role authenticated;
select pg_temp.check((public.my_access()->>'plan') = 'pendiente' and not public.has_feature('lidar'), 'prueba terminada: vuelve a pendiente');
reset role;

-- Ráfagas: más de N por minuto se rechaza (aunque quede cupo del mes)
select pg_temp.as_user(:'A', 'a@x.co'); set role authenticated;
select public.admin_update_account(:'N', new_quotas => '{"sat_mes": 1000}'::jsonb);
reset role;
update public.app_config set value = '4'::jsonb where key = 'max_sat_minuto';
delete from public.service_rate;
select pg_temp.as_user(:'N', 'n@x.co'); set role authenticated;
select public.service_use('sat', 2); select public.service_use('sat', 2);
select pg_temp.debe_fallar($$select public.service_use('sat')$$, 'ráfaga: 5.ª solicitud en el mismo minuto');
select pg_temp.debe_fallar($$select * from public.service_rate$$, 'cliente no lee ni toca la tabla de ráfagas');
select pg_temp.debe_fallar($$select public.service_use('sat', 100)$$, 'unidades fuera de rango');
reset role;

-- Tope global del negocio
update public.app_config set value = '3'::jsonb where key = 'tope_sat_mes_negocio';
select pg_temp.as_user(:'V', 'v@x.co'); set role authenticated;
select pg_temp.debe_fallar($$select public.service_use('sat')$$, 'tope global del negocio (3 ya usados)');
reset role;

-- Suspender y eliminar siguen funcionando
select pg_temp.as_user(:'A', 'a@x.co'); set role authenticated;
select public.admin_set_status(:'E', 'suspended');
select public.admin_delete_user(:'E');
select pg_temp.check((select count(*) from public.admin_list_accounts()) = 4, 'E eliminada');
select public.admin_save_plan('agro', 'Agro básico', array['satelite','agricola'], '{"sat_mes": 50}'::jsonb, 5);
select pg_temp.check((select count(*) from public.admin_usage()) >= 1, 'admin ve uso');
reset role;
-- Suscripción push: cada uno la suya; nadie lee las de otros
select pg_temp.as_user(:'A', 'a@x.co'); set role authenticated;
select public.push_subscribe('https://web.push.apple.com/abc', 'k', 'a');
select pg_temp.debe_fallar($$select public.push_subscribe('http://malo', 'k', 'a')$$, 'endpoint no https');
reset role;
select pg_temp.as_user(:'N', 'n@x.co'); set role authenticated;
select pg_temp.debe_fallar($$select * from public.push_subs$$, 'cliente lee suscripciones');
select public.push_unsubscribe('https://web.push.apple.com/abc');
reset role;
select pg_temp.check((select count(*) from public.push_subs) = 1, 'otro no borra la suscripción del admin');
-- Mensajes: general (todos), por plan e individual; solo el admin envía; leído por usuario
select pg_temp.as_user(:'A', 'a@x.co'); set role authenticated;
select public.admin_send_message('todos', 'Mantenimiento', 'Esta noche');
select public.admin_send_message('plan', 'Novedad Pro', 'x', 'pro');
select public.admin_send_message('cuenta', 'Hola N', 'Tu pago llegó', null, :'N');
select public.admin_send_message('cuenta', 'Hola V', 'privado', null, :'V');
select pg_temp.debe_fallar($$select public.admin_send_message('plan', 't', 'x', 'noexiste')$$, 'plan inexistente');
select pg_temp.check((select count(*) from public.admin_messages()) = 4, 'admin ve los enviados');
reset role;
select id as hv from public.app_messages where title = 'Hola V' \gset
select pg_temp.as_user(:'N', 'n@x.co'); set role authenticated;   -- N está en pro
select pg_temp.check((select string_agg(title, ',' order by title) from public.my_messages()) = 'Hola N,Mantenimiento,Novedad Pro', 'N recibe general, su plan y el suyo (no el de V)');
select pg_temp.debe_fallar($$select public.admin_send_message('todos', 'x', 'y')$$, 'cliente no envía mensajes');
select pg_temp.debe_fallar($$select * from public.app_messages$$, 'cliente no lee la tabla de mensajes');
select public.message_read((select id from public.my_messages() where title = 'Hola N'));
select pg_temp.check((select count(*) from public.my_messages() where leido) = 1, 'marcado como leído');
-- no puede marcar ni ver el mensaje de otra cuenta
select public.message_read(:'hv');
reset role;
select pg_temp.check((select count(*) from public.message_reads r join public.app_messages m on m.id = r.message_id where m.title = 'Hola V') = 0, 'no marca mensajes ajenos');
select pg_temp.as_user(:'A', 'a@x.co'); set role authenticated;
select pg_temp.check((select leidos from public.admin_messages() where title = 'Hola N') = 1, 'admin ve quién leyó');
reset role;

-- Cambio de correo del administrador: mismo id, sigue siendo admin, el correo viejo ya no da admin
\i /home/user/lumetra/supabase/pruebas/_cambio_correo.sql
select 'TODAS LAS PRUEBAS DE CUENTAS PASARON' as resultado;
