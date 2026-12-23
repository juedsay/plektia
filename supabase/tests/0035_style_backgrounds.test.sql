-- Los fondos de un estilo propio (SPEC-style-backgrounds, tarea 40b): el formato
-- de `backgrounds` y el contraste con fondos, igual que el dominio.
begin;
create extension if not exists pgtap with schema extensions;

select plan(26);

create function pg_temp.with_backgrounds(p_backgrounds jsonb) returns jsonb language sql as $$
  select '{"colors":{"dark":{"bg":"#161616","surface":"#222222","fg":"#f5f5f5","accent":"#f5f5f5","live":"#ffa79d"},"light":{"bg":"#ffffff","surface":"#f2f2f2","fg":"#1a1a1a","accent":"#1a1a1a","live":"#8a120b"}},"nameFont":"bricolage","linkShape":"rows","radius":12}'::jsonb
    || jsonb_build_object('backgrounds', p_backgrounds);
$$;
create function pg_temp.page_zone(p_zone jsonb) returns jsonb language sql as $$
  select pg_temp.with_backgrounds(jsonb_build_object('scope', 'page', 'page', p_zone));
$$;
create function pg_temp.page_image(p_change jsonb) returns jsonb language sql as $$
  select pg_temp.page_zone(jsonb_build_object('color', null, 'image',
    '{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":90}'::jsonb || p_change));
$$;

-- ── Quien escribe es el dueño: el check corre con sus permisos ───────────────
select set_config('role', 'authenticated', true),
  set_config('request.jwt.claims',
    '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
select lives_ok(
  $$ insert into public.custom_styles (id, name, base, tokens)
     values ('c5000000-0000-4000-8000-0000000000b1', 'Con fondos', 'liso',
       '{"colors":{"dark":{"bg":"#161616","surface":"#222222","fg":"#f5f5f5","accent":"#f5f5f5","live":"#ffa79d"},"light":{"bg":"#ffffff","surface":"#f2f2f2","fg":"#1a1a1a","accent":"#1a1a1a","live":"#8a120b"}},"nameFont":"bricolage","linkShape":"rows","radius":12,"backgrounds":{"scope":"zones","header":{"color":{"dark":"#101010","light":"#fafafa"},"image":null},"body":{"color":null,"image":null},"footer":{"color":null,"image":null}}}') $$,
  'el dueño guarda un estilo con fondos');
select is((select meets_aaa from public.custom_styles where id = 'c5000000-0000-4000-8000-0000000000b1'),
  true, 'y la base calcula su contraste');
select lives_ok(
  $$ update public.custom_styles
     set tokens = jsonb_set(tokens, '{backgrounds,header,color,dark}', '"#808080"')
     where id = 'c5000000-0000-4000-8000-0000000000b1' $$,
  'un fondo con contraste bajo se guarda igual');
select is((select meets_aaa from public.custom_styles where id = 'c5000000-0000-4000-8000-0000000000b1'),
  false, 'marcado como que no cumple AAA');
select throws_ok(
  $$ update public.custom_styles
     set tokens = jsonb_set(tokens, '{backgrounds,header,color,dark}', '"red;}"')
     where id = 'c5000000-0000-4000-8000-0000000000b1' $$,
  '23514', null, 'CSS en el color de un fondo se rechaza');
reset role;

-- ── Formato ──────────────────────────────────────────────────────────────────
select ok(private.custom_style_tokens_valid(pg_temp.with_backgrounds('null') - 'backgrounds'),
  'sin `backgrounds` sigue siendo válido');
select ok(private.custom_style_tokens_valid(pg_temp.page_zone('{"color":null,"image":null}')),
  'una zona puede no definir nada');
select ok(private.custom_style_tokens_valid(pg_temp.page_image('{}')), 'una imagen es un id');
select ok(private.custom_style_tokens_valid(
    pg_temp.page_image('{"darkId":"1a9e0000-0000-4000-8000-000000000002","fit":"tile","veil":0}')),
  'con otra para oscuro, en mosaico y sin velo');
select ok(not private.custom_style_tokens_valid(pg_temp.with_backgrounds('null')),
  'formato: sin fondos no va la clave');
select ok(not private.custom_style_tokens_valid(pg_temp.with_backgrounds('[]')),
  'formato: los fondos son un objeto');
select ok(not private.custom_style_tokens_valid(pg_temp.with_backgrounds('{"scope":"header"}')),
  'formato: solo toda la página o por zonas');
select ok(not private.custom_style_tokens_valid(pg_temp.with_backgrounds('{"page":{"color":null,"image":null}}')),
  'formato: falta el alcance');
select ok(not private.custom_style_tokens_valid(pg_temp.with_backgrounds(
    '{"scope":"zones","header":{"color":null,"image":null},"body":{"color":null,"image":null}}')),
  'formato: por zonas van las tres');
select ok(not private.custom_style_tokens_valid(pg_temp.with_backgrounds(
    '{"scope":"page","page":{"color":null,"image":null},"css":"body{}"}')),
  'formato: no acepta claves de más');
select ok(not private.custom_style_tokens_valid(pg_temp.page_zone('"#000000"')),
  'formato: una zona es un objeto');
select ok(not private.custom_style_tokens_valid(pg_temp.page_zone('{"color":null}')),
  'formato: una zona trae color e imagen, aunque sean null');
select ok(not private.custom_style_tokens_valid(
    pg_temp.page_zone('{"color":{"dark":"#000000"},"image":null}')),
  'formato: el color va en los dos modos');
select ok(not private.custom_style_tokens_valid(
    pg_temp.page_zone('{"color":{"dark":"#000000","light":1},"image":null}')),
  'formato: un color que no es texto se rechaza');
select ok(not private.custom_style_tokens_valid(pg_temp.page_image('{"id":"https://example.com/x.png"}')),
  'formato: una URL no es un id');
select ok(not private.custom_style_tokens_valid(pg_temp.page_image('{"darkId":7}')),
  'formato: la imagen para oscuro es un id o null');
select ok(not private.custom_style_tokens_valid(pg_temp.page_image('{"fit":"stretch"}')),
  'formato: cubrir o mosaico');
select ok(not private.custom_style_tokens_valid(pg_temp.page_image('{"veil":101}')),
  'formato: el velo va de 0 a 100');
select ok(not private.custom_style_tokens_valid(pg_temp.page_image('{"veil":1.5}')),
  'formato: el velo es entero');
select ok(not private.custom_style_tokens_valid(pg_temp.page_image('{"url":"x"}')),
  'formato: la imagen no acepta claves de más');

-- ── Contraste: la base da lo mismo que el dominio ────────────────────────────
-- Colores y velos cerca del borde, con el resultado de `contrastReport` de
-- src/domain/style-colors.ts.
create temporary table contrast_cases (case_number integer, tokens jsonb, domain_meets boolean);
insert into contrast_cases values
  (1, '{"colors":{"dark":{"bg":"#121315","surface":"#1b1d20","fg":"#f2f2ee","accent":"#f2f2ee","live":"#c6f432"},"light":{"bg":"#f5f4ef","surface":"#eceae3","fg":"#16171a","accent":"#16171a","live":"#2e5200"}},"backgrounds":{"scope":"zones","header":{"color":null,"image":null},"body":{"color":{"dark":"#081926","light":"#ffe2f7"},"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":99}},"footer":{"color":{"dark":"#001800","light":"#ffdbff"},"image":null}}}'::jsonb, false),
  (2, '{"colors":{"dark":{"bg":"#161616","surface":"#222222","fg":"#f5f5f5","accent":"#f5f5f5","live":"#ffa79d"},"light":{"bg":"#ffffff","surface":"#f2f2f2","fg":"#1a1a1a","accent":"#1a1a1a","live":"#8a120b"}},"backgrounds":{"scope":"page","page":{"color":{"dark":"#0b2401","light":"#e1f6e4"},"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":100}}}}'::jsonb, true),
  (3, '{"colors":{"dark":{"bg":"#1f1813","surface":"#3a2e24","fg":"#f6ecdc","accent":"#ffb294","live":"#b3cdff"},"light":{"bg":"#efe3cc","surface":"#fffaf1","fg":"#2b2118","accent":"#7a2c12","live":"#1e3a78"}},"backgrounds":{"scope":"zones","header":{"color":{"dark":"#212b26","light":"#daecbe"},"image":null},"body":{"color":null,"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":98}},"footer":{"color":null,"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":97}}}}'::jsonb, true),
  (4, '{"colors":{"dark":{"bg":"#0e0f13","surface":"#1a1c22","fg":"#f2f3f7","accent":"#8fc1ff","live":"#ff9ecf"},"light":{"bg":"#f3f3ee","surface":"#ffffff","fg":"#111216","accent":"#0f3f86","live":"#8a0f4f"}},"backgrounds":{"scope":"page","page":{"color":{"dark":"#000400","light":"#e0e1d4"},"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":100}}}}'::jsonb, false),
  (5, '{"colors":{"dark":{"bg":"#161616","surface":"#222222","fg":"#f5f5f5","accent":"#f5f5f5","live":"#ffa79d"},"light":{"bg":"#ffffff","surface":"#f2f2f2","fg":"#1a1a1a","accent":"#1a1a1a","live":"#8a120b"}},"backgrounds":{"scope":"page","page":{"color":null,"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":95}}}}'::jsonb, true),
  (6, '{"colors":{"dark":{"bg":"#16171b","surface":"#1f2026","fg":"#ecebe4","accent":"#9cc2ff","live":"#ffa49b"},"light":{"bg":"#fbfbf7","surface":"#ffffff","fg":"#1d2c6b","accent":"#0b4f99","live":"#8c1116"}},"backgrounds":{"scope":"zones","header":{"color":{"dark":"#05000d","light":"#fdeddc"},"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":100}},"body":{"color":null,"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":98}},"footer":{"color":null,"image":null}}}'::jsonb, true),
  (7, '{"colors":{"dark":{"bg":"#17140f","surface":"#211d17","fg":"#efe8da","accent":"#9fc1ec","live":"#ff9d8c"},"light":{"bg":"#f3efe4","surface":"#faf7ef","fg":"#1f1b16","accent":"#1f3d6b","live":"#8a1f14"}},"backgrounds":{"scope":"zones","header":{"color":{"dark":"#000b1c","light":"#e7d8c9"},"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":100}},"body":{"color":null,"image":null},"footer":{"color":{"dark":"#102c1f","light":"#fdf1e0"},"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":99}}}}'::jsonb, false),
  (8, '{"colors":{"dark":{"bg":"#0e0f13","surface":"#1a1c22","fg":"#f2f3f7","accent":"#8fc1ff","live":"#ff9ecf"},"light":{"bg":"#f3f3ee","surface":"#ffffff","fg":"#111216","accent":"#0f3f86","live":"#8a0f4f"}},"backgrounds":{"scope":"zones","header":{"color":{"dark":"#022400","light":"#ede5d3"},"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":100}},"body":{"color":null,"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":97}},"footer":{"color":null,"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":99}}}}'::jsonb, false),
  (9, '{"colors":{"dark":{"bg":"#17140f","surface":"#211d17","fg":"#efe8da","accent":"#9fc1ec","live":"#ff9d8c"},"light":{"bg":"#f3efe4","surface":"#faf7ef","fg":"#1f1b16","accent":"#1f3d6b","live":"#8a1f14"}},"backgrounds":{"scope":"page","page":{"color":null,"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":99}}}}'::jsonb, true),
  (10, '{"colors":{"dark":{"bg":"#16181c","surface":"#20232a","fg":"#eceae4","accent":"#8fb8ff","live":"#ff9a8f"},"light":{"bg":"#f6f3ea","surface":"#ffffff","fg":"#1a1c20","accent":"#123f86","live":"#850f08"}},"backgrounds":{"scope":"zones","header":{"color":{"dark":"#082d0c","light":"#ffffe8"},"image":null},"body":{"color":null,"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":98}},"footer":{"color":null,"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":97}}}}'::jsonb, false),
  (11, '{"colors":{"dark":{"bg":"#121315","surface":"#1b1d20","fg":"#f2f2ee","accent":"#f2f2ee","live":"#c6f432"},"light":{"bg":"#f5f4ef","surface":"#eceae3","fg":"#16171a","accent":"#16171a","live":"#2e5200"}},"backgrounds":{"scope":"page","page":{"color":null,"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":99}}}}'::jsonb, true),
  (12, '{"colors":{"dark":{"bg":"#121315","surface":"#1b1d20","fg":"#f2f2ee","accent":"#f2f2ee","live":"#c6f432"},"light":{"bg":"#f5f4ef","surface":"#eceae3","fg":"#16171a","accent":"#16171a","live":"#2e5200"}},"backgrounds":{"scope":"page","page":{"color":{"dark":"#2c150e","light":"#e1f7ff"},"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":100}}}}'::jsonb, true),
  (13, '{"colors":{"dark":{"bg":"#0e0f13","surface":"#1a1c22","fg":"#f2f3f7","accent":"#8fc1ff","live":"#ff9ecf"},"light":{"bg":"#f3f3ee","surface":"#ffffff","fg":"#111216","accent":"#0f3f86","live":"#8a0f4f"}},"backgrounds":{"scope":"page","page":{"color":null,"image":null}}}'::jsonb, true),
  (14, '{"colors":{"dark":{"bg":"#0d1b3d","surface":"#14254f","fg":"#f2efe6","accent":"#ffa39a","live":"#ffd34d"},"light":{"bg":"#f4f2ec","surface":"#ffffff","fg":"#0d1b3d","accent":"#911f17","live":"#6b3600"}},"backgrounds":{"scope":"page","page":{"color":{"dark":"#140054","light":"#e8e9ff"},"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":100}}}}'::jsonb, true),
  (15, '{"colors":{"dark":{"bg":"#16181c","surface":"#20232a","fg":"#eceae4","accent":"#8fb8ff","live":"#ff9a8f"},"light":{"bg":"#f6f3ea","surface":"#ffffff","fg":"#1a1c20","accent":"#123f86","live":"#850f08"}},"backgrounds":{"scope":"zones","header":{"color":{"dark":"#072131","light":"#ebdad9"},"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":100}},"body":{"color":null,"image":null},"footer":{"color":{"dark":"#210813","light":"#e1d5ff"},"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":100}}}}'::jsonb, false),
  (16, '{"colors":{"dark":{"bg":"#17140f","surface":"#211d17","fg":"#efe8da","accent":"#9fc1ec","live":"#ff9d8c"},"light":{"bg":"#f3efe4","surface":"#faf7ef","fg":"#1f1b16","accent":"#1f3d6b","live":"#8a1f14"}},"backgrounds":{"scope":"zones","header":{"color":{"dark":"#02191c","light":"#ffd3da"},"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":100}},"body":{"color":null,"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":100}},"footer":{"color":null,"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":100}}}}'::jsonb, false),
  (17, '{"colors":{"dark":{"bg":"#1f1813","surface":"#3a2e24","fg":"#f6ecdc","accent":"#ffb294","live":"#b3cdff"},"light":{"bg":"#efe3cc","surface":"#fffaf1","fg":"#2b2118","accent":"#7a2c12","live":"#1e3a78"}},"backgrounds":{"scope":"page","page":{"color":null,"image":null}}}'::jsonb, true),
  (18, '{"colors":{"dark":{"bg":"#16171b","surface":"#1f2026","fg":"#ecebe4","accent":"#9cc2ff","live":"#ffa49b"},"light":{"bg":"#fbfbf7","surface":"#ffffff","fg":"#1d2c6b","accent":"#0b4f99","live":"#8c1116"}},"backgrounds":{"scope":"zones","header":{"color":null,"image":null},"body":{"color":{"dark":"#26270c","light":"#ffeeff"},"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":100}},"footer":{"color":null,"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":96}}}}'::jsonb, true),
  (19, '{"colors":{"dark":{"bg":"#121315","surface":"#1b1d20","fg":"#f2f2ee","accent":"#f2f2ee","live":"#c6f432"},"light":{"bg":"#f5f4ef","surface":"#eceae3","fg":"#16171a","accent":"#16171a","live":"#2e5200"}},"backgrounds":{"scope":"zones","header":{"color":null,"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":99}},"body":{"color":{"dark":"#000023","light":"#e9dcff"},"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":100}},"footer":{"color":null,"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":99}}}}'::jsonb, false),
  (20, '{"colors":{"dark":{"bg":"#161616","surface":"#222222","fg":"#f5f5f5","accent":"#f5f5f5","live":"#ffa79d"},"light":{"bg":"#ffffff","surface":"#f2f2f2","fg":"#1a1a1a","accent":"#1a1a1a","live":"#8a120b"}},"backgrounds":{"scope":"page","page":{"color":null,"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":95}}}}'::jsonb, true),
  (21, '{"colors":{"dark":{"bg":"#0e0f13","surface":"#1a1c22","fg":"#f2f3f7","accent":"#8fc1ff","live":"#ff9ecf"},"light":{"bg":"#f3f3ee","surface":"#ffffff","fg":"#111216","accent":"#0f3f86","live":"#8a0f4f"}},"backgrounds":{"scope":"zones","header":{"color":{"dark":"#130018","light":"#ffdfeb"},"image":null},"body":{"color":{"dark":"#030f00","light":"#e8ffff"},"image":null},"footer":{"color":{"dark":"#242209","light":"#f0e2da"},"image":null}}}'::jsonb, false),
  (22, '{"colors":{"dark":{"bg":"#17140f","surface":"#211d17","fg":"#efe8da","accent":"#9fc1ec","live":"#ff9d8c"},"light":{"bg":"#f3efe4","surface":"#faf7ef","fg":"#1f1b16","accent":"#1f3d6b","live":"#8a1f14"}},"backgrounds":{"scope":"zones","header":{"color":{"dark":"#01001e","light":"#d6f3cd"},"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":99}},"body":{"color":null,"image":null},"footer":{"color":{"dark":"#041323","light":"#e4e6cb"},"image":null}}}'::jsonb, false),
  (23, '{"colors":{"dark":{"bg":"#121316","surface":"#24262b","fg":"#eef0f3","accent":"#7fd6c4","live":"#ff9a8c"},"light":{"bg":"#e8e6e1","surface":"#fbfaf7","fg":"#17181b","accent":"#0b4a40","live":"#7a1007"}},"backgrounds":{"scope":"zones","header":{"color":{"dark":"#0b1d1b","light":"#efd9cb"},"image":null},"body":{"color":{"dark":"#1b230c","light":"#e7ebeb"},"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":100}},"footer":{"color":{"dark":"#0e2215","light":"#ffd2ed"},"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":100}}}}'::jsonb, false),
  (24, '{"colors":{"dark":{"bg":"#241a12","surface":"#33291f","fg":"#f4ead6","accent":"#a9c8ff","live":"#ffd84d"},"light":{"bg":"#e6cba3","surface":"#fffaee","fg":"#24180e","accent":"#0d2a5c","live":"#3e2a00"}},"backgrounds":{"scope":"page","page":{"color":null,"image":{"id":"1a9e0000-0000-4000-8000-000000000001","darkId":null,"fit":"cover","veil":94}}}}'::jsonb, false)
;
select results_eq(
  $$ select case_number, private.custom_style_meets_aaa(tokens)
     from contrast_cases order by case_number $$,
  $$ select case_number, domain_meets from contrast_cases order by case_number $$,
  'meets_aaa con fondos coincide con contrastReport del dominio en 24 casos');

select * from finish();
rollback;
