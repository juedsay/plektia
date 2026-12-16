-- "Editado desde Claude" (SPEC-mcp-server, historia 5).
begin;
create extension if not exists pgtap with schema extensions;

select plan(10);

create function pg_temp.login(uid uuid, client_id text default null)
returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims',
           jsonb_strip_nulls(jsonb_build_object('sub', uid, 'role', 'authenticated', 'client_id', client_id))::text,
           true);
$$;

-- Una app conectada por el dueño 1111… que editó "Twitch" recién (el cambio
-- y su auditoría van en la misma transacción, con el mismo `now()`) y
-- "YouTube" hace dos horas.
insert into public.mcp_grants (client_id, user_id, client_name, redirect_host, can_write)
values ('e0000000-0000-4000-8000-00000000001e', '11111111-1111-4111-8111-111111111111',
        'Claude', 'claude.ai', true);
update public.links set description = 'Desde Claude' where title = 'Twitch';
insert into private.mcp_audit_log (user_id, client_id, tool, target_id, created_at)
select '11111111-1111-4111-8111-111111111111', 'e0000000-0000-4000-8000-00000000001e',
       'update_link', id, now()
from public.links where title = 'Twitch';
insert into private.mcp_audit_log (user_id, client_id, tool, target_id, created_at)
select '11111111-1111-4111-8111-111111111111', 'e0000000-0000-4000-8000-00000000001e',
       'update_link', id, now() - interval '2 hours'
from public.links where title = 'YouTube';

select pg_temp.login('11111111-1111-4111-8111-111111111111');
select is(
  (select client_name from public.mcp_last_edit((select id from public.links where title = 'Twitch'))),
  'Claude', 'el dueño ve qué app cambió el link');
select is_empty(
  $$ select * from public.mcp_last_edit((select id from public.links where title = 'YouTube')) $$,
  'lo de hace más de una hora no cuenta');
select is_empty(
  $$ select * from public.mcp_last_edit((select id from public.links where title = 'Instagram')) $$,
  'un link que no tocó ninguna app, nada');

-- La app lo editó hace 5 minutos, pero después lo cambió el panel: el conflicto
-- es por el panel, no por la app.
reset role;
insert into private.mcp_audit_log (user_id, client_id, tool, target_id, created_at)
select '11111111-1111-4111-8111-111111111111', 'e0000000-0000-4000-8000-00000000001e',
       'update_link', id, now() - interval '5 minutes'
from public.links where title = 'Instagram';
update public.links set description = 'Desde el panel' where title = 'Instagram';
select pg_temp.login('11111111-1111-4111-8111-111111111111');
select is_empty(
  $$ select * from public.mcp_last_edit((select id from public.links where title = 'Instagram')) $$,
  'si el panel lo cambió después, no se culpa a la app');

-- La app movió los links de la sección de "Twitch": la fila de cada uno lo sabe.
select pg_temp.login('11111111-1111-4111-8111-111111111111', 'e0000000-0000-4000-8000-00000000001e');
select public.mcp_move_links(
  (select page_id from public.links where title = 'Twitch'),
  (select section_id from public.links where title = 'Twitch'),
  (select array_agg(l.id order by l.position desc) from public.links l
   where l.page_id = (select page_id from public.links where title = 'Twitch')
     and l.section_id is not distinct from (select section_id from public.links where title = 'Twitch')),
  (select array_agg(l.version order by l.position desc) from public.links l
   where l.page_id = (select page_id from public.links where title = 'Twitch')
     and l.section_id is not distinct from (select section_id from public.links where title = 'Twitch')));
select pg_temp.login('11111111-1111-4111-8111-111111111111');
select is(
  (select client_name from public.mcp_last_edit((select id from public.links where title = 'Twitch'))),
  'Claude', 'mover también cuenta: la fila del link movido ve qué app fue');

-- Sacar un link de un grupo reacomoda los que quedan: la fila del movimiento
-- guarda también esos links. Instagram quedó primero en su sección, así que
-- Twitch y YouTube se corren un lugar. (Todo el test es una transacción con el
-- mismo `now()`, así que se mira la fila directamente.)
select pg_temp.login('11111111-1111-4111-8111-111111111111', 'e0000000-0000-4000-8000-00000000001e');
select public.mcp_move_links(
  (select page_id from public.links where title = 'Instagram'),
  null,
  array(select l.id from public.links l
        where l.page_id = (select page_id from public.links where title = 'Instagram')
          and l.section_id is null order by l.position)
    || (select id from public.links where title = 'Instagram'),
  array(select l.version from public.links l
        where l.page_id = (select page_id from public.links where title = 'Instagram')
          and l.section_id is null order by l.position)
    || (select version from public.links where title = 'Instagram'));
reset role;
select ok(
  (select affected_ids @> array(select id from public.links
                                where title in ('Twitch', 'YouTube', 'Instagram'))
   from private.mcp_audit_log
   where client_id = 'e0000000-0000-4000-8000-00000000001e' and tool = 'move_links'
   order by id desc limit 1),
  'el movimiento guarda el link movido y los que se reacomodaron en el origen');
select is(
  (select count(*)::int from private.mcp_audit_log
   where client_id = 'e0000000-0000-4000-8000-00000000001e' and tool = 'move_links'),
  2, 'cada movimiento es una sola fila de auditoría');

select pg_temp.login('22222222-2222-4222-8222-222222222222');
select is_empty(
  $$ select * from public.mcp_last_edit((select id from public.links where title = 'Twitch')) $$,
  'otra cuenta no ve la auditoría ajena');

select pg_temp.login('11111111-1111-4111-8111-111111111111', 'e0000000-0000-4000-8000-00000000001e');
select throws_ok(
  $$ select * from public.mcp_last_edit((select id from public.links where title = 'Twitch')) $$,
  '42501', null, 'un cliente MCP no lee la auditoría');

select set_config('role', 'anon', true);
select throws_ok(
  $$ select * from public.mcp_last_edit('00000000-0000-4000-8000-000000000000') $$,
  '42501', null, 'el público no la puede llamar');

select * from finish();
rollback;
