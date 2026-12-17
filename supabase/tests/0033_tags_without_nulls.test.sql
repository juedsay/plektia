-- Una etiqueta NULL (o un array de varias dimensiones) no se guarda por ningún camino: ni directo desde el panel
-- ni por las funciones `mcp_*` de una app de IA.
begin;
create extension if not exists pgtap with schema extensions;

select plan(5);

create function pg_temp.login(uid uuid, client_id text default null)
returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims',
           jsonb_strip_nulls(jsonb_build_object('sub', uid, 'role', 'authenticated', 'client_id', client_id))::text,
           true);
$$;

-- Dueño 1111… con una app de edición y un link.
insert into public.mcp_grants (client_id, user_id, client_name, redirect_host, can_write) values
  ('e0000000-0000-4000-8000-0000000000e1', '11111111-1111-4111-8111-111111111111', 'Claude', 'claude.ai', true);
insert into public.links (id, owner_id, page_id, title, url) values
  ('c3300000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
   '11111111-1111-4111-8111-111111111111', 'Blog', 'https://ejemplo.com');

-- ── Desde el panel ──────────────────────────────────────────────────────────
select pg_temp.login('11111111-1111-4111-8111-111111111111');
select throws_ok(
  $$ update public.links set tags = array[null, 'musica']::text[]
     where id = 'c3300000-0000-4000-8000-000000000001' $$,
  '23514', null, 'el panel no guarda una etiqueta NULL');
select throws_ok(
  $$ update public.links set tags = array[['musica']]
     where id = 'c3300000-0000-4000-8000-000000000001' $$,
  '23514', null, 'tampoco un array de varias dimensiones');
select lives_ok(
  $$ update public.links set tags = array['musica']
     where id = 'c3300000-0000-4000-8000-000000000001' $$,
  'las etiquetas válidas se siguen guardando');

-- ── Por una app de IA ───────────────────────────────────────────────────────
select pg_temp.login('11111111-1111-4111-8111-111111111111', 'e0000000-0000-4000-8000-0000000000e1');
select throws_ok(
  $$ select public.mcp_update_link('11111111-1111-4111-8111-111111111111',
       'c3300000-0000-4000-8000-000000000001',
       (select version from public.links where id = 'c3300000-0000-4000-8000-000000000001'),
       '{"tags": [null]}') $$,
  '23514', null, 'mcp_update_link no guarda una etiqueta NULL');
select throws_ok(
  $$ select public.mcp_create_link('11111111-1111-4111-8111-111111111111', null, null, 'Nuevo',
       'https://ejemplo.com/nuevo', null, 'generic', null, array[null]::text[], true) $$,
  '23514', null, 'mcp_create_link tampoco');
reset role;

select * from finish();
rollback;
