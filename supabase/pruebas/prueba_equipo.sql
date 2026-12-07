\set ON_ERROR_STOP 1
-- usuarios: A dueño, B campo, C lector, D externo
insert into auth.users (id, email) values
 ('00000000-0000-0000-0000-00000000000a', 'a@x.co'), ('00000000-0000-0000-0000-00000000000b', 'b@x.co'),
 ('00000000-0000-0000-0000-00000000000c', 'c@x.co'), ('00000000-0000-0000-0000-00000000000d', 'd@x.co');
-- dato previo a la migración (no debe perderse)
\set P '11111111-1111-1111-1111-111111111111'

create or replace function pg_temp.as_user(u text, e text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); perform set_config('request.jwt.claim.email', e, false); end $$;

-- A crea su proyecto y un árbol
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a', 'a@x.co');
set role authenticated;
select public.upsert_records('[{"id":"11111111-1111-1111-1111-111111111111","kind":"project","projectID":"11111111-1111-1111-1111-111111111111","updatedAt":"2026-01-01T00:00:00Z","name":"Finca"},
 {"id":"22222222-2222-2222-2222-222222222222","kind":"tree","projectID":"11111111-1111-1111-1111-111111111111","updatedAt":"2026-01-01T00:00:00Z","dbhCm":20}]'::jsonb) as subidos_a;
-- A invita a B (campo) y a C (lector); C aún sin cuenta enlazada por id → se enlaza por correo
select public.team_invite(:'P', 'b@x.co', 'campo', 'Bea');
select public.team_invite(:'P', 'C@X.co', 'lector');
select count(*) as miembros_a from public.team_members(:'P');
reset role;

-- B ve el proyecto y puede editar el árbol y crear registros
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b', 'b@x.co'); set role authenticated;
select * from public.team_my_projects();
select count(*) as b_ve from public.records;
select public.upsert_records('[{"id":"22222222-2222-2222-2222-222222222222","kind":"tree","projectID":"11111111-1111-1111-1111-111111111111","updatedAt":"2026-02-01T00:00:00Z","dbhCm":25},
 {"id":"33333333-3333-3333-3333-333333333333","kind":"task","projectID":"11111111-1111-1111-1111-111111111111","updatedAt":"2026-02-01T00:00:00Z","title":"t"}]'::jsonb) as subidos_b;
do $$ begin perform public.team_invite('11111111-1111-1111-1111-111111111111', 'd@x.co', 'admin'); raise exception 'B no debía poder invitar'; exception when others then if sqlerrm like 'B no%' then raise; end if; end $$;
reset role;

-- C (lector) ve pero no edita
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c', 'c@x.co'); set role authenticated;
select count(*) as c_ve from public.records;
select public.upsert_records('[{"id":"22222222-2222-2222-2222-222222222222","kind":"tree","projectID":"11111111-1111-1111-1111-111111111111","updatedAt":"2026-03-01T00:00:00Z","dbhCm":99}]'::jsonb) as subidos_c_debe_ser_0;
reset role;

-- D (externo) no ve nada y no puede escribir en el proyecto
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d', 'd@x.co'); set role authenticated;
select count(*) as d_ve_debe_ser_0 from public.records;
select public.upsert_records('[{"id":"44444444-4444-4444-4444-444444444444","kind":"task","projectID":"11111111-1111-1111-1111-111111111111","updatedAt":"2026-02-01T00:00:00Z"}]'::jsonb) as d_en_ajeno_debe_ser_0;
-- D puede seguir creando sus propios proyectos
select public.upsert_records('[{"id":"55555555-5555-5555-5555-555555555555","kind":"project","projectID":"55555555-5555-5555-5555-555555555555","updatedAt":"2026-02-01T00:00:00Z"}]'::jsonb) as d_proyecto_propio;
reset role;

-- fotos de compañeros
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b', 'b@x.co');
insert into storage.objects (bucket_id, name) values ('archivos', '00000000-0000-0000-0000-00000000000a/notas/x.jpg'), ('archivos', '00000000-0000-0000-0000-00000000000d/y.jpg'), ('archivos', 'raro/z.jpg');
set role authenticated; select name as b_ve_fotos from storage.objects order by name; reset role;

select (data->>'dbhCm') as dap_final, user_id = '00000000-0000-0000-0000-00000000000a' as autor_conservado from public.records where id = '22222222-2222-2222-2222-222222222222';
