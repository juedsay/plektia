-- Estilos propios (SPEC-custom-styles, tarea 39b): RLS, grants por columna,
-- formato de los tokens, contraste calculado por la base, tope de 20, estilo
-- solo en páginas del dueño y lectura pública sin nombre ni autor.
begin;
create extension if not exists pgtap with schema extensions;

select plan(44);

create function pg_temp.login(uid uuid)
returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', jsonb_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;

create function pg_temp.login_mcp(uid uuid)
returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims',
           jsonb_build_object('sub', uid, 'role', 'authenticated', 'client_id', 'cliente-mcp')::text, true);
$$;

create function pg_temp.as_anon()
returns void language sql as $$
  select set_config('role', 'anon', true), set_config('request.jwt.claims', '', true);
$$;

-- Los tokens de la base `tecnico` (cumplen AAA) y los mismos con el texto
-- oscuro bajado a #777777 (no cumplen), sacados de src/domain/custom-style.ts.
create function pg_temp.good_tokens() returns jsonb language sql as $$
  select '{"colors":{"dark":{"bg":"#121315","surface":"#1b1d20","fg":"#f2f2ee","accent":"#f2f2ee","live":"#c6f432"},"light":{"bg":"#f5f4ef","surface":"#eceae3","fg":"#16171a","accent":"#16171a","live":"#2e5200"}},"nameFont":"bricolage","linkShape":"rows","radius":12}'::jsonb;
$$;
create function pg_temp.low_tokens() returns jsonb language sql as $$
  select '{"colors":{"dark":{"bg":"#121315","surface":"#1b1d20","fg":"#777777","accent":"#f2f2ee","live":"#c6f432"},"light":{"bg":"#f5f4ef","surface":"#eceae3","fg":"#16171a","accent":"#16171a","live":"#2e5200"}},"nameFont":"bricolage","linkShape":"rows","radius":12}'::jsonb;
$$;
grant execute on function pg_temp.good_tokens(), pg_temp.low_tokens() to anon, authenticated;

-- Dueño 1111… (página `juedsay`); otro usuario 2222… (página `miembro-demo`).

-- ── Alta ─────────────────────────────────────────────────────────────────────
select pg_temp.login('11111111-1111-4111-8111-111111111111');
select lives_ok(
  $$ insert into public.custom_styles (id, name, base, tokens)
     values ('c5000000-0000-4000-8000-000000000001', 'Mi estilo', 'tecnico', pg_temp.good_tokens()) $$,
  'el dueño crea un estilo');
select is((select owner_id from public.custom_styles where id = 'c5000000-0000-4000-8000-000000000001'),
  '11111111-1111-4111-8111-111111111111'::uuid, 'el estilo es de quien lo crea');
select is((select meets_aaa from public.custom_styles where id = 'c5000000-0000-4000-8000-000000000001'),
  true, 'la base calcula que cumple AAA');
select throws_ok(
  $$ insert into public.custom_styles (id, name, base, tokens)
     values ('c5000000-0000-4000-8000-000000000001', 'Mi estilo', 'tecnico', pg_temp.good_tokens()) $$,
  '23505', null, 'el mismo id otra vez choca (alta idempotente)');
select lives_ok(
  $$ insert into public.custom_styles (id, name, base, tokens)
     values ('c5000000-0000-4000-8000-000000000002', 'Bajo', 'tecnico', pg_temp.low_tokens()) $$,
  'se guarda un estilo con contraste bajo');
select is((select meets_aaa from public.custom_styles where id = 'c5000000-0000-4000-8000-000000000002'),
  false, 'y la base lo marca como que no cumple AAA');

-- ── Lo que el cliente no escribe ─────────────────────────────────────────────
select throws_ok(
  $$ insert into public.custom_styles (name, base, tokens, meets_aaa)
     values ('Trampa', 'tecnico', pg_temp.low_tokens(), true) $$,
  '42501', null, 'el cliente no manda meets_aaa');
select throws_ok(
  $$ insert into public.custom_styles (owner_id, name, base, tokens)
     values ('22222222-2222-4222-8222-222222222222', 'Ajeno', 'tecnico', pg_temp.good_tokens()) $$,
  '42501', null, 'el cliente no elige el dueño');
select throws_ok(
  $$ update public.custom_styles set meets_aaa = true where id = 'c5000000-0000-4000-8000-000000000002' $$,
  '42501', null, 'el cliente no cambia meets_aaa');
select throws_ok(
  $$ update public.custom_styles set version = 99 where id = 'c5000000-0000-4000-8000-000000000002' $$,
  '42501', null, 'el cliente no cambia la versión');

-- ── Formato ──────────────────────────────────────────────────────────────────
select throws_ok(
  $$ insert into public.custom_styles (name, base, tokens)
     values ('x', 'tecnico', pg_temp.good_tokens() || '{"css": "body{}"}') $$,
  '23514', null, 'formato: no acepta claves de más');
select throws_ok(
  $$ insert into public.custom_styles (name, base, tokens)
     values ('x', 'tecnico', pg_temp.good_tokens() - 'radius') $$,
  '23514', null, 'formato: no acepta claves de menos');
select throws_ok(
  $$ insert into public.custom_styles (name, base, tokens)
     values ('x', 'tecnico', jsonb_set(pg_temp.good_tokens(), '{colors,dark,bg}', '"#000000;}body{color:red"')) $$,
  '23514', null, 'formato: un color armado para inyectar CSS se rechaza');
select throws_ok(
  $$ insert into public.custom_styles (name, base, tokens)
     values ('x', 'tecnico', jsonb_set(pg_temp.good_tokens(), '{colors,light,fg}', '"#ABCDEF"')) $$,
  '23514', null, 'formato: los colores van en minúsculas, como los deja el dominio');
select throws_ok(
  $$ insert into public.custom_styles (name, base, tokens)
     values ('x', 'tecnico', jsonb_set(pg_temp.good_tokens(), '{colors,dark,live}', '1')) $$,
  '23514', null, 'formato: un color que no es texto se rechaza');
select throws_ok(
  $$ insert into public.custom_styles (name, base, tokens)
     values ('x', 'tecnico', jsonb_set(pg_temp.good_tokens(), '{nameFont}', '"comic_sans"')) $$,
  '23514', null, 'formato: solo tipografías de la lista');
select throws_ok(
  $$ insert into public.custom_styles (name, base, tokens)
     values ('x', 'tecnico', jsonb_set(pg_temp.good_tokens(), '{radius}', '25')) $$,
  '23514', null, 'formato: el redondeo va de 0 a 24');
select throws_ok(
  $$ insert into public.custom_styles (name, base, tokens)
     values ('x', 'tecnico', jsonb_set(pg_temp.good_tokens(), '{radius}', '1.5')) $$,
  '23514', null, 'formato: el redondeo es entero');
select throws_ok(
  $$ insert into public.custom_styles (name, base, tokens) values ('x', 'tecnico', '"texto"') $$,
  '23514', null, 'formato: los tokens son un objeto');
select throws_ok(
  $$ insert into public.custom_styles (name, base, tokens)
     values (E'dos\nlíneas', 'tecnico', pg_temp.good_tokens()) $$,
  '23514', null, 'el nombre es una sola línea');
select throws_ok(
  $$ insert into public.custom_styles (name, base, tokens) values ('   ', 'tecnico', pg_temp.good_tokens()) $$,
  '23514', null, 'el nombre no puede estar vacío');

-- ── Edición ──────────────────────────────────────────────────────────────────
update public.custom_styles set tokens = pg_temp.good_tokens()
where id = 'c5000000-0000-4000-8000-000000000002';
select is((select meets_aaa from public.custom_styles where id = 'c5000000-0000-4000-8000-000000000002'),
  true, 'editar los tokens recalcula meets_aaa');
select is((select version from public.custom_styles where id = 'c5000000-0000-4000-8000-000000000002'),
  2, 'cada cambio incrementa la versión (concurrencia optimista)');

-- ── Otra cuenta ──────────────────────────────────────────────────────────────
select pg_temp.login('22222222-2222-4222-8222-222222222222');
select is((select count(*)::int from public.custom_styles where owner_id <> auth.uid()), 0,
  'otra cuenta no ve los estilos ajenos');
update public.custom_styles set name = 'Robado' where id = 'c5000000-0000-4000-8000-000000000001';
delete from public.custom_styles where id = 'c5000000-0000-4000-8000-000000000001';
select throws_ok(
  $$ update public.pages set custom_style_id = 'c5000000-0000-4000-8000-000000000001'
     where id = '22222222-2222-4222-8222-222222222222' $$,
  'PL404', null, 'otra cuenta no usa un estilo ajeno en su página');
select lives_ok(
  $$ insert into public.custom_styles (id, name, base, tokens)
     values ('c5000000-0000-4000-8000-000000000003', 'Del miembro', 'tecnico', pg_temp.good_tokens()) $$,
  'otra cuenta crea su propio estilo');
reset role;
select is((select name from public.custom_styles where id = 'c5000000-0000-4000-8000-000000000001'),
  'Mi estilo', 'otra cuenta no edita ni borra un estilo ajeno');

-- ── App de IA (token con client_id) ─────────────────────────────────────────
select pg_temp.login_mcp('11111111-1111-4111-8111-111111111111');
select throws_ok(
  $$ insert into public.custom_styles (name, base, tokens) values ('IA', 'tecnico', pg_temp.good_tokens()) $$,
  '42501', null, 'una app de IA no crea estilos');
update public.custom_styles set name = 'Desde la IA' where id = 'c5000000-0000-4000-8000-000000000001';
delete from public.custom_styles where id = 'c5000000-0000-4000-8000-000000000001';
reset role;
select is((select name from public.custom_styles where id = 'c5000000-0000-4000-8000-000000000001'),
  'Mi estilo', 'una app de IA no edita ni borra estilos');

-- ── Página con estilo propio ─────────────────────────────────────────────────
select pg_temp.login('11111111-1111-4111-8111-111111111111');
select lives_ok(
  $$ update public.pages set custom_style_id = 'c5000000-0000-4000-8000-000000000001'
     where id = '11111111-1111-4111-8111-111111111111' $$,
  'el dueño usa su estilo en su página');
select throws_ok(
  $$ update public.pages set custom_style_id = 'c5000000-0000-4000-8000-000000000003'
     where id = '11111111-1111-4111-8111-111111111111' $$,
  'PL404', null, 'el dueño no usa el estilo de otro');

select pg_temp.as_anon();
select is(
  (select custom_style -> 'base' from public.public_page_v where handle = 'juedsay'),
  '"tecnico"'::jsonb, 'la página pública trae la base del estilo');
select is(
  (select custom_style -> 'tokens' from public.public_page_v where handle = 'juedsay'),
  pg_temp.good_tokens(), 'y sus tokens');
select is(
  (select array_agg(k order by k) from public.public_page_v, jsonb_object_keys(custom_style) k
   where handle = 'juedsay'),
  array['base', 'images', 'tokens'], 'y nada más: ni el nombre ni el autor');
select is((select custom_style from public.public_page_v where handle = 'demo-segunda'),
  null, 'una página sin estilo propio no trae nada');
select throws_ok($$ select * from public.custom_styles $$, '42501', null, 'anon no lee la tabla de estilos');
reset role;

-- ── Borrar el estilo deja la página en su base ───────────────────────────────
select pg_temp.login('11111111-1111-4111-8111-111111111111');
delete from public.custom_styles where id = 'c5000000-0000-4000-8000-000000000001';
reset role;
select is((select custom_style_id from public.pages where id = '11111111-1111-4111-8111-111111111111'),
  null, 'borrar el estilo deja la página sin estilo propio');
select is((select theme::text from public.pages where id = '11111111-1111-4111-8111-111111111111'),
  'tecnico', 'y en su base');

-- ── Cuenta dada de baja ──────────────────────────────────────────────────────
update public.profiles set disabled = true where id = '22222222-2222-4222-8222-222222222222';
select pg_temp.login('22222222-2222-4222-8222-222222222222');
select throws_ok(
  $$ insert into public.custom_styles (name, base, tokens) values ('Baja', 'tecnico', pg_temp.good_tokens()) $$,
  '42501', null, 'una cuenta dada de baja no crea estilos');
update public.custom_styles set name = 'Después de la baja' where id = 'c5000000-0000-4000-8000-000000000003';
delete from public.custom_styles where id = 'c5000000-0000-4000-8000-000000000003';
reset role;
select is((select name from public.custom_styles where id = 'c5000000-0000-4000-8000-000000000003'),
  'Del miembro', 'una cuenta dada de baja no edita ni borra sus estilos');
update public.profiles set disabled = false where id = '22222222-2222-4222-8222-222222222222';

-- ── Tope de 20 ───────────────────────────────────────────────────────────────
select pg_temp.login('11111111-1111-4111-8111-111111111111');
do $$
begin
  for position_in_list in 1..19 loop
    insert into public.custom_styles (name, base, tokens)
    values ('Estilo ' || position_in_list, 'tecnico', pg_temp.good_tokens());
  end loop;
end;
$$;
select is((select count(*)::int from public.custom_styles), 20, 'el dueño llega a 20 estilos');
select throws_ok(
  $$ insert into public.custom_styles (name, base, tokens) values ('El 21', 'tecnico', pg_temp.good_tokens()) $$,
  'PL429', null, 'tope: el estilo 21 se rechaza');
-- Dos pedidos a la vez: el alta toma un lock por dueño hasta el final de la
-- transacción, así que la segunda espera y cuenta con la primera ya hecha.
select ok(
  exists (
    select 1 from pg_locks l
    where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.granted
      and l.objsubid = 1
      and ((l.classid::bigint << 32) | l.objid::bigint)
        = hashtextextended('custom-styles:11111111-1111-4111-8111-111111111111', 0)
  ),
  'el alta toma el lock del tope por dueño (resiste dos pedidos a la vez)');
reset role;

-- ── Contraste: la base da lo mismo que el dominio ────────────────────────────
-- Las diez bases y casos cerca del borde (texto, acento, en vivo o superficie
-- corridos), con el resultado de `contrastReport` de src/domain/custom-style.ts.
create temporary table contrast_cases (case_number integer, colors jsonb, domain_meets boolean);
insert into contrast_cases values
  (1, '{"dark":{"bg":"#121315","surface":"#1b1d20","fg":"#f2f2ee","accent":"#f2f2ee","live":"#c6f432"},"light":{"bg":"#f5f4ef","surface":"#eceae3","fg":"#16171a","accent":"#16171a","live":"#2e5200"}}'::jsonb, true),
  (2, '{"dark":{"bg":"#1f1813","surface":"#3a2e24","fg":"#f6ecdc","accent":"#ffb294","live":"#b3cdff"},"light":{"bg":"#efe3cc","surface":"#fffaf1","fg":"#2b2118","accent":"#7a2c12","live":"#1e3a78"}}'::jsonb, true),
  (3, '{"dark":{"bg":"#16171b","surface":"#1f2026","fg":"#ecebe4","accent":"#9cc2ff","live":"#ffa49b"},"light":{"bg":"#fbfbf7","surface":"#ffffff","fg":"#1d2c6b","accent":"#0b4f99","live":"#8c1116"}}'::jsonb, true),
  (4, '{"dark":{"bg":"#241a12","surface":"#33291f","fg":"#f4ead6","accent":"#a9c8ff","live":"#ffd84d"},"light":{"bg":"#e6cba3","surface":"#fffaee","fg":"#24180e","accent":"#0d2a5c","live":"#3e2a00"}}'::jsonb, true),
  (5, '{"dark":{"bg":"#0d1b3d","surface":"#14254f","fg":"#f2efe6","accent":"#ffa39a","live":"#ffd34d"},"light":{"bg":"#f4f2ec","surface":"#ffffff","fg":"#0d1b3d","accent":"#911f17","live":"#6b3600"}}'::jsonb, true),
  (6, '{"dark":{"bg":"#121316","surface":"#24262b","fg":"#eef0f3","accent":"#7fd6c4","live":"#ff9a8c"},"light":{"bg":"#e8e6e1","surface":"#fbfaf7","fg":"#17181b","accent":"#0b4a40","live":"#7a1007"}}'::jsonb, true),
  (7, '{"dark":{"bg":"#0e0f13","surface":"#1a1c22","fg":"#f2f3f7","accent":"#8fc1ff","live":"#ff9ecf"},"light":{"bg":"#f3f3ee","surface":"#ffffff","fg":"#111216","accent":"#0f3f86","live":"#8a0f4f"}}'::jsonb, true),
  (8, '{"dark":{"bg":"#17140f","surface":"#211d17","fg":"#efe8da","accent":"#9fc1ec","live":"#ff9d8c"},"light":{"bg":"#f3efe4","surface":"#faf7ef","fg":"#1f1b16","accent":"#1f3d6b","live":"#8a1f14"}}'::jsonb, true),
  (9, '{"dark":{"bg":"#16181c","surface":"#20232a","fg":"#eceae4","accent":"#8fb8ff","live":"#ff9a8f"},"light":{"bg":"#f6f3ea","surface":"#ffffff","fg":"#1a1c20","accent":"#123f86","live":"#850f08"}}'::jsonb, true),
  (10, '{"dark":{"bg":"#141311","surface":"#1f1d1a","fg":"#f1ede4","accent":"#8fb8ff","live":"#ff8d80"},"light":{"bg":"#fbfaf6","surface":"#ffffff","fg":"#141311","accent":"#123f86","live":"#8a0d07"}}'::jsonb, true),
  (11, '{"dark":{"bg":"#121315","surface":"#1b1d20","fg":"#e9e9e5","accent":"#f2f2ee","live":"#c6f432"},"light":{"bg":"#f5f4ef","surface":"#eceae3","fg":"#16171a","accent":"#16171a","live":"#2e5200"}}'::jsonb, true),
  (12, '{"dark":{"bg":"#121315","surface":"#1b1d20","fg":"#f2f2ee","accent":"#f2f2ee","live":"#c6f432"},"light":{"bg":"#f5f4ef","surface":"#eceae3","fg":"#434345","accent":"#16171a","live":"#2e5200"}}'::jsonb, true),
  (13, '{"dark":{"bg":"#121315","surface":"#1b1d20","fg":"#f2f2ee","accent":"#c5c5c3","live":"#c6f432"},"light":{"bg":"#f5f4ef","surface":"#eceae3","fg":"#16171a","accent":"#16171a","live":"#2e5200"}}'::jsonb, true),
  (14, '{"dark":{"bg":"#121315","surface":"#242628","fg":"#f2f2ee","accent":"#f2f2ee","live":"#c6f432"},"light":{"bg":"#f5f4ef","surface":"#eceae3","fg":"#16171a","accent":"#16171a","live":"#2e5200"}}'::jsonb, true),
  (15, '{"dark":{"bg":"#1f1813","surface":"#3a2e24","fg":"#e1d7c8","accent":"#ffb294","live":"#b3cdff"},"light":{"bg":"#efe3cc","surface":"#fffaf1","fg":"#2b2118","accent":"#7a2c12","live":"#1e3a78"}}'::jsonb, true),
  (16, '{"dark":{"bg":"#1f1813","surface":"#3a2e24","fg":"#f6ecdc","accent":"#ffb294","live":"#b3cdff"},"light":{"bg":"#efe3cc","surface":"#fffaf1","fg":"#2b2118","accent":"#7a2c12","live":"#26417b"}}'::jsonb, true),
  (17, '{"dark":{"bg":"#16171b","surface":"#1f2026","fg":"#d7d6d0","accent":"#9cc2ff","live":"#ffa49b"},"light":{"bg":"#fbfbf7","surface":"#ffffff","fg":"#1d2c6b","accent":"#0b4f99","live":"#8c1116"}}'::jsonb, true),
  (18, '{"dark":{"bg":"#16171b","surface":"#1f2026","fg":"#ecebe4","accent":"#8fb1e8","live":"#ffa49b"},"light":{"bg":"#fbfbf7","surface":"#ffffff","fg":"#1d2c6b","accent":"#0b4f99","live":"#8c1116"}}'::jsonb, true),
  (19, '{"dark":{"bg":"#16171b","surface":"#1f2026","fg":"#ecebe4","accent":"#9cc2ff","live":"#ffa49b"},"light":{"bg":"#fbfbf7","surface":"#f6f7f9","fg":"#1d2c6b","accent":"#0b4f99","live":"#8c1116"}}'::jsonb, true),
  (20, '{"dark":{"bg":"#241a12","surface":"#33291f","fg":"#cac0af","accent":"#a9c8ff","live":"#ffd84d"},"light":{"bg":"#e6cba3","surface":"#fffaee","fg":"#24180e","accent":"#0d2a5c","live":"#3e2a00"}}'::jsonb, true),
  (21, '{"dark":{"bg":"#241a12","surface":"#33291f","fg":"#f4ead6","accent":"#a9c8ff","live":"#ffd84d"},"light":{"bg":"#e6cba3","surface":"#fffaee","fg":"#24180e","accent":"#0d2a5c","live":"#453007"}}'::jsonb, true),
  (22, '{"dark":{"bg":"#241a12","surface":"#33291f","fg":"#f4ead6","accent":"#a9c8ff","live":"#ffd84d"},"light":{"bg":"#e6cba3","surface":"#d3cdc1","fg":"#24180e","accent":"#0d2a5c","live":"#3e2a00"}}'::jsonb, true),
  (23, '{"dark":{"bg":"#0d1b3d","surface":"#14254f","fg":"#c4c5c4","accent":"#ffa39a","live":"#ffd34d"},"light":{"bg":"#f4f2ec","surface":"#ffffff","fg":"#0d1b3d","accent":"#911f17","live":"#6b3600"}}'::jsonb, true),
  (24, '{"dark":{"bg":"#0d1b3d","surface":"#14254f","fg":"#f2efe6","accent":"#ffa39a","live":"#ffd34d"},"light":{"bg":"#f4f2ec","surface":"#ffffff","fg":"#0d1b3d","accent":"#911f17","live":"#703e09"}}'::jsonb, true),
  (25, '{"dark":{"bg":"#121316","surface":"#24262b","fg":"#e5e7ea","accent":"#7fd6c4","live":"#ff9a8c"},"light":{"bg":"#e8e6e1","surface":"#fbfaf7","fg":"#17181b","accent":"#0b4a40","live":"#7a1007"}}'::jsonb, true),
  (26, '{"dark":{"bg":"#121316","surface":"#24262b","fg":"#eef0f3","accent":"#7fd6c4","live":"#ff9a8c"},"light":{"bg":"#e8e6e1","surface":"#fbfaf7","fg":"#414143","accent":"#0b4a40","live":"#7a1007"}}'::jsonb, true),
  (27, '{"dark":{"bg":"#121316","surface":"#24262b","fg":"#eef0f3","accent":"#7fd6c4","live":"#ff9a8c"},"light":{"bg":"#e8e6e1","surface":"#f2f1ee","fg":"#17181b","accent":"#0b4a40","live":"#7a1007"}}'::jsonb, true),
  (28, '{"dark":{"bg":"#0e0f13","surface":"#1a1c22","fg":"#f2f3f7","accent":"#8fc1ff","live":"#ff9ecf"},"light":{"bg":"#f3f3ee","surface":"#ffffff","fg":"#28292c","accent":"#0f3f86","live":"#8a0f4f"}}'::jsonb, true),
  (29, '{"dark":{"bg":"#0e0f13","surface":"#1a1c22","fg":"#f2f3f7","accent":"#82afe7","live":"#ff9ecf"},"light":{"bg":"#f3f3ee","surface":"#ffffff","fg":"#111216","accent":"#0f3f86","live":"#8a0f4f"}}'::jsonb, true),
  (30, '{"dark":{"bg":"#0e0f13","surface":"#23252b","fg":"#f2f3f7","accent":"#8fc1ff","live":"#ff9ecf"},"light":{"bg":"#f3f3ee","surface":"#ffffff","fg":"#111216","accent":"#0f3f86","live":"#8a0f4f"}}'::jsonb, true),
  (31, '{"dark":{"bg":"#17140f","surface":"#211d17","fg":"#d9d3c6","accent":"#9fc1ec","live":"#ff9d8c"},"light":{"bg":"#f3efe4","surface":"#faf7ef","fg":"#1f1b16","accent":"#1f3d6b","live":"#8a1f14"}}'::jsonb, true),
  (32, '{"dark":{"bg":"#17140f","surface":"#211d17","fg":"#efe8da","accent":"#9fc1ec","live":"#ff9d8c"},"light":{"bg":"#f3efe4","surface":"#faf7ef","fg":"#1f1b16","accent":"#274470","live":"#8a1f14"}}'::jsonb, true),
  (33, '{"dark":{"bg":"#17140f","surface":"#211d17","fg":"#efe8da","accent":"#9fc1ec","live":"#ff9d8c"},"light":{"bg":"#f3efe4","surface":"#f1eee6","fg":"#1f1b16","accent":"#1f3d6b","live":"#8a1f14"}}'::jsonb, true),
  (34, '{"dark":{"bg":"#16181c","surface":"#20232a","fg":"#eceae4","accent":"#8fb8ff","live":"#ff9a8f"},"light":{"bg":"#f6f3ea","surface":"#ffffff","fg":"#303234","accent":"#123f86","live":"#850f08"}}'::jsonb, true),
  (35, '{"dark":{"bg":"#16181c","surface":"#20232a","fg":"#eceae4","accent":"#8fb8ff","live":"#ff9a8f"},"light":{"bg":"#f6f3ea","surface":"#ffffff","fg":"#1a1c20","accent":"#295190","live":"#850f08"}}'::jsonb, true),
  (36, '{"dark":{"bg":"#121315","surface":"#1b1d20","fg":"#a4a4a2","accent":"#f2f2ee","live":"#c6f432"},"light":{"bg":"#f5f4ef","surface":"#eceae3","fg":"#16171a","accent":"#16171a","live":"#2e5200"}}'::jsonb, false),
  (37, '{"dark":{"bg":"#121315","surface":"#1b1d20","fg":"#f2f2ee","accent":"#f2f2ee","live":"#c6f432"},"light":{"bg":"#f5f4ef","surface":"#eceae3","fg":"#16171a","accent":"#16171a","live":"#567230"}}'::jsonb, false),
  (38, '{"dark":{"bg":"#121315","surface":"#666868","fg":"#f2f2ee","accent":"#f2f2ee","live":"#c6f432"},"light":{"bg":"#f5f4ef","surface":"#eceae3","fg":"#16171a","accent":"#16171a","live":"#2e5200"}}'::jsonb, false),
  (39, '{"dark":{"bg":"#1f1813","surface":"#3a2e24","fg":"#f6ecdc","accent":"#e9a387","live":"#b3cdff"},"light":{"bg":"#efe3cc","surface":"#fffaf1","fg":"#2b2118","accent":"#7a2c12","live":"#1e3a78"}}'::jsonb, false),
  (40, '{"dark":{"bg":"#1f1813","surface":"#3a2e24","fg":"#f6ecdc","accent":"#ffb294","live":"#a4bbe7"},"light":{"bg":"#efe3cc","surface":"#fffaf1","fg":"#2b2118","accent":"#7a2c12","live":"#1e3a78"}}'::jsonb, false),
  (41, '{"dark":{"bg":"#1f1813","surface":"#42362b","fg":"#f6ecdc","accent":"#ffb294","live":"#b3cdff"},"light":{"bg":"#efe3cc","surface":"#fffaf1","fg":"#2b2118","accent":"#7a2c12","live":"#1e3a78"}}'::jsonb, false),
  (42, '{"dark":{"bg":"#16171b","surface":"#1f2026","fg":"#ecebe4","accent":"#9cc2ff","live":"#ffa49b"},"light":{"bg":"#fbfbf7","surface":"#ffffff","fg":"#495587","accent":"#0b4f99","live":"#8c1116"}}'::jsonb, false),
  (43, '{"dark":{"bg":"#16171b","surface":"#1f2026","fg":"#ecebe4","accent":"#6d86af","live":"#ffa49b"},"light":{"bg":"#fbfbf7","surface":"#ffffff","fg":"#1d2c6b","accent":"#0b4f99","live":"#8c1116"}}'::jsonb, false),
  (44, '{"dark":{"bg":"#16171b","surface":"#1f2026","fg":"#ecebe4","accent":"#9cc2ff","live":"#ffa49b"},"light":{"bg":"#fbfbf7","surface":"#ffffff","fg":"#1d2c6b","accent":"#0b4f99","live":"#b36365"}}'::jsonb, false),
  (45, '{"dark":{"bg":"#16171b","surface":"#1f2026","fg":"#ecebe4","accent":"#9cc2ff","live":"#ffa49b"},"light":{"bg":"#fbfbf7","surface":"#b0b5cb","fg":"#1d2c6b","accent":"#0b4f99","live":"#8c1116"}}'::jsonb, false),
  (46, '{"dark":{"bg":"#241a12","surface":"#33291f","fg":"#f4ead6","accent":"#a9c8ff","live":"#ffd84d"},"light":{"bg":"#e6cba3","surface":"#fffaee","fg":"#24180e","accent":"#384a6a","live":"#3e2a00"}}'::jsonb, false),
  (47, '{"dark":{"bg":"#241a12","surface":"#33291f","fg":"#f4ead6","accent":"#a9c8ff","live":"#b29638"},"light":{"bg":"#e6cba3","surface":"#fffaee","fg":"#24180e","accent":"#0d2a5c","live":"#3e2a00"}}'::jsonb, false),
  (48, '{"dark":{"bg":"#0d1b3d","surface":"#14254f","fg":"#a2a5ab","accent":"#ffa39a","live":"#ffd34d"},"light":{"bg":"#f4f2ec","surface":"#ffffff","fg":"#0d1b3d","accent":"#911f17","live":"#6b3600"}}'::jsonb, false),
  (49, '{"dark":{"bg":"#0d1b3d","surface":"#14254f","fg":"#f2efe6","accent":"#aa7379","live":"#ffd34d"},"light":{"bg":"#f4f2ec","surface":"#ffffff","fg":"#0d1b3d","accent":"#911f17","live":"#6b3600"}}'::jsonb, false),
  (50, '{"dark":{"bg":"#0d1b3d","surface":"#14254f","fg":"#f2efe6","accent":"#ffa39a","live":"#ffd34d"},"light":{"bg":"#f4f2ec","surface":"#ffffff","fg":"#0d1b3d","accent":"#911f17","live":"#9b7853"}}'::jsonb, false),
  (51, '{"dark":{"bg":"#121316","surface":"#24262b","fg":"#a1a3a6","accent":"#7fd6c4","live":"#ff9a8c"},"light":{"bg":"#e8e6e1","surface":"#fbfaf7","fg":"#17181b","accent":"#0b4a40","live":"#7a1007"}}'::jsonb, false),
  (52, '{"dark":{"bg":"#121316","surface":"#24262b","fg":"#eef0f3","accent":"#7fd6c4","live":"#ff9a8c"},"light":{"bg":"#e8e6e1","surface":"#fbfaf7","fg":"#17181b","accent":"#588178","live":"#7a1007"}}'::jsonb, false),
  (53, '{"dark":{"bg":"#121316","surface":"#24262b","fg":"#eef0f3","accent":"#7fd6c4","live":"#ac6b63"},"light":{"bg":"#e8e6e1","surface":"#fbfaf7","fg":"#17181b","accent":"#0b4a40","live":"#7a1007"}}'::jsonb, false),
  (54, '{"dark":{"bg":"#121316","surface":"#6b6d71","fg":"#eef0f3","accent":"#7fd6c4","live":"#ff9a8c"},"light":{"bg":"#e8e6e1","surface":"#fbfaf7","fg":"#17181b","accent":"#0b4a40","live":"#7a1007"}}'::jsonb, false),
  (55, '{"dark":{"bg":"#0e0f13","surface":"#1a1c22","fg":"#f2f3f7","accent":"#6283ac","live":"#ff9ecf"},"light":{"bg":"#f3f3ee","surface":"#ffffff","fg":"#111216","accent":"#0f3f86","live":"#8a0f4f"}}'::jsonb, false),
  (56, '{"dark":{"bg":"#0e0f13","surface":"#1a1c22","fg":"#f2f3f7","accent":"#8fc1ff","live":"#ff9ecf"},"light":{"bg":"#f3f3ee","surface":"#ffffff","fg":"#111216","accent":"#0f3f86","live":"#af5f87"}}'::jsonb, false),
  (57, '{"dark":{"bg":"#17140f","surface":"#211d17","fg":"#a39e93","accent":"#9fc1ec","live":"#ff9d8c"},"light":{"bg":"#f3efe4","surface":"#faf7ef","fg":"#1f1b16","accent":"#1f3d6b","live":"#8a1f14"}}'::jsonb, false),
  (58, '{"dark":{"bg":"#17140f","surface":"#211d17","fg":"#efe8da","accent":"#9fc1ec","live":"#ff9d8c"},"light":{"bg":"#f3efe4","surface":"#faf7ef","fg":"#1f1b16","accent":"#1f3d6b","live":"#8e271c"}}'::jsonb, false),
  (59, '{"dark":{"bg":"#17140f","surface":"#211d17","fg":"#efe8da","accent":"#9fc1ec","live":"#ff9d8c"},"light":{"bg":"#f3efe4","surface":"#faf7ef","fg":"#1f1b16","accent":"#1f3d6b","live":"#af685d"}}'::jsonb, false),
  (60, '{"dark":{"bg":"#16181c","surface":"#20232a","fg":"#a1a19e","accent":"#8fb8ff","live":"#ff9a8f"},"light":{"bg":"#f6f3ea","surface":"#ffffff","fg":"#1a1c20","accent":"#123f86","live":"#850f08"}}'::jsonb, false)
;
select results_eq(
  $$ select case_number, private.custom_style_meets_aaa(jsonb_build_object('colors', colors))
     from contrast_cases order by case_number $$,
  $$ select case_number, domain_meets from contrast_cases order by case_number $$,
  'meets_aaa de la base coincide con contrastReport del dominio en 60 casos');

select * from finish();
rollback;
