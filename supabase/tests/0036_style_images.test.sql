-- Las imágenes de fondo (SPEC-style-backgrounds, tarea 40d): RLS y grants, tope
-- por cuenta, archivos solo de imágenes registradas, imágenes solo del dueño en un
-- estilo, y ninguna en uso se borra.
begin;
create extension if not exists pgtap with schema extensions;

select plan(43);

create function pg_temp.login(uid uuid, client_id text default null)
returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', jsonb_strip_nulls(
           jsonb_build_object('sub', uid, 'role', 'authenticated', 'client_id', client_id))::text, true);
$$;
create function pg_temp.image_name(owner_part text, image_number integer, file_ending text)
returns text language sql as $$
  select owner_part || '/1a9e0000-0000-4000-8000-' || lpad(image_number::text, 12, '0') || file_ending;
$$;
create function pg_temp.tokens_with(p_id uuid, p_dark_id uuid default null) returns jsonb language sql as $$
  select '{"colors":{"dark":{"bg":"#161616","surface":"#222222","fg":"#f5f5f5","accent":"#f5f5f5","live":"#ffa79d"},"light":{"bg":"#ffffff","surface":"#f2f2f2","fg":"#1a1a1a","accent":"#1a1a1a","live":"#8a120b"}},"nameFont":"bricolage","linkShape":"rows","radius":12}'::jsonb
    || jsonb_build_object('backgrounds', jsonb_build_object('scope', 'zones',
      'header', jsonb_build_object('color', null, 'image',
        jsonb_build_object('id', p_id, 'darkId', p_dark_id, 'fit', 'cover', 'veil', 90)),
      'body', '{"color":null,"image":null}'::jsonb,
      'footer', '{"color":null,"image":null}'::jsonb));
$$;

-- Dueño 1111…, miembro 2222… (seed).
select is(
  (select row(public, file_size_limit, allowed_mime_types)::text from storage.buckets where id = 'style-backgrounds'),
  row(true, 307200::bigint, array['image/webp', 'image/jpeg'])::text,
  'bucket: público, 300 KB y solo WebP o JPEG');
select ok(private.is_reserved_handle('style-backgrounds'), 'la ruta está reservada');

-- ── Alta ─────────────────────────────────────────────────────────────────────
select pg_temp.login('11111111-1111-4111-8111-111111111111');
select lives_ok(
  $$ insert into public.style_images (id, format) values ('1a9e0000-0000-4000-8000-000000000001', 'webp') $$,
  'el dueño registra una imagen');
select is((select owner_id from public.style_images where id = '1a9e0000-0000-4000-8000-000000000001'),
  '11111111-1111-4111-8111-111111111111'::uuid, 'y queda a su nombre');
select lives_ok(
  $$ insert into public.style_images (id, format) values ('1a9e0000-0000-4000-8000-000000000002', 'jpeg') $$,
  'también en JPEG');
select throws_ok(
  $$ insert into public.style_images (id, format) values ('1a9e0000-0000-4000-8000-000000000001', 'webp') $$,
  '23505', null, 'el mismo id otra vez choca (alta idempotente)');
select throws_ok(
  $$ insert into public.style_images (format) values ('svg') $$,
  '23514', null, 'solo WebP o JPEG');
select throws_ok(
  $$ insert into public.style_images (owner_id, format)
     values ('22222222-2222-4222-8222-222222222222', 'webp') $$,
  '42501', null, 'el cliente no elige el dueño');
select throws_ok(
  $$ update public.style_images set format = 'jpeg' $$,
  '42501', null, 'una imagen no se edita');
select throws_ok(
  $$ update public.style_images set discarded = false $$,
  '42501', null, 'y descartarla no tiene vuelta atrás');
select throws_ok(
  $$ insert into public.custom_style_images (style_id, image_id, owner_id)
     values (gen_random_uuid(), '1a9e0000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111') $$,
  '42501', null, 'qué estilo usa cada imagen no se escribe por la API');

-- ── Archivos ─────────────────────────────────────────────────────────────────
select lives_ok(
  $$ insert into storage.objects (bucket_id, name) values
     ('style-backgrounds', pg_temp.image_name('11111111-1111-4111-8111-111111111111', 1, '-800.webp')),
     ('style-backgrounds', pg_temp.image_name('11111111-1111-4111-8111-111111111111', 1, '-1600.webp')) $$,
  'se suben los dos tamaños de una imagen registrada');
select throws_ok(
  $$ insert into storage.objects (bucket_id, name) values
     ('style-backgrounds', pg_temp.image_name('11111111-1111-4111-8111-111111111111', 9, '-800.webp')) $$,
  '42501', null, 'no los de una sin registrar');
select throws_ok(
  $$ insert into storage.objects (bucket_id, name) values
     ('style-backgrounds', pg_temp.image_name('11111111-1111-4111-8111-111111111111', 2, '-800.webp')) $$,
  '42501', null, 'ni en otro formato');
select throws_ok(
  $$ insert into storage.objects (bucket_id, name) values
     ('style-backgrounds', pg_temp.image_name('11111111-1111-4111-8111-111111111111', 1, '-3200.webp')) $$,
  '42501', null, 'ni en otro tamaño');
select throws_ok(
  $$ insert into storage.objects (bucket_id, name) values
     ('style-backgrounds', pg_temp.image_name('11111111-1111-4111-8111-111111111111/sub', 2, '-800.jpg')) $$,
  '42501', null, 'sin subcarpetas');

-- ── Un estilo usa imágenes de su dueño ───────────────────────────────────────
select lives_ok(
  $$ insert into public.custom_styles (id, name, base, tokens) values
     ('c5000000-0000-4000-8000-0000000000f1', 'Con imagen', 'liso', pg_temp.tokens_with(
       '1a9e0000-0000-4000-8000-000000000001', '1a9e0000-0000-4000-8000-000000000002')) $$,
  'el dueño usa sus imágenes en un estilo');
select is(
  (select array_agg(image_id order by image_id) from public.custom_style_images
   where style_id = 'c5000000-0000-4000-8000-0000000000f1'),
  array['1a9e0000-0000-4000-8000-000000000001', '1a9e0000-0000-4000-8000-000000000002']::uuid[],
  'y la base anota las dos, también la de oscuro');
select throws_ok(
  $$ insert into public.custom_styles (name, base, tokens) values
     ('x', 'liso', pg_temp.tokens_with('1a9e0000-0000-4000-8000-000000000009')) $$,
  'PL404', null, 'una imagen que no existe se rechaza');
select throws_ok(
  $$ delete from public.style_images where id = '1a9e0000-0000-4000-8000-000000000002' $$,
  '23503', null, 'una imagen en uso no se borra');
update public.style_images set discarded = true;
select is((select count(*)::int from public.style_images where discarded), 0,
  'ni se descarta');
select lives_ok(
  $$ update public.custom_styles set tokens = pg_temp.tokens_with('1a9e0000-0000-4000-8000-000000000001')
     where id = 'c5000000-0000-4000-8000-0000000000f1' $$,
  'el estilo deja de usar la de oscuro');
select is((select count(*)::int from public.custom_style_images
           where image_id = '1a9e0000-0000-4000-8000-000000000002'), 0, 'y queda libre');
delete from public.style_images where id = '1a9e0000-0000-4000-8000-000000000002';
select is((select count(*)::int from public.style_images
           where id = '1a9e0000-0000-4000-8000-000000000002'), 0, 'sin uso y sin archivos, se borra');
update public.custom_styles set tokens = tokens - 'backgrounds'
  where id = 'c5000000-0000-4000-8000-0000000000f1';
delete from public.style_images where id = '1a9e0000-0000-4000-8000-000000000001';
select is((select count(*)::int from public.style_images
           where id = '1a9e0000-0000-4000-8000-000000000001'), 1, 'con archivos todavía subidos, no');

-- Descartada: no se usa ni se le suben archivos. Antes de eso, los suyos no se borran.
insert into public.style_images (id, format) values ('1a9e0000-0000-4000-8000-000000000003', 'webp');
insert into storage.objects (bucket_id, name) values
  ('style-backgrounds', pg_temp.image_name('11111111-1111-4111-8111-111111111111', 3, '-800.webp'));
select set_config('storage.allow_delete_query', 'true', true);
delete from storage.objects where bucket_id = 'style-backgrounds'
  and name = pg_temp.image_name('11111111-1111-4111-8111-111111111111', 3, '-800.webp');
select is((select count(*)::int from storage.objects where bucket_id = 'style-backgrounds'
           and name like '%000000000003-800.webp'), 1, 'sin descartarla, sus archivos no se borran');
update public.style_images set discarded = true where id = '1a9e0000-0000-4000-8000-000000000003';
select is((select discarded from public.style_images
           where id = '1a9e0000-0000-4000-8000-000000000003'), true, 'una sin uso se descarta');
select throws_ok(
  $$ insert into public.custom_styles (name, base, tokens) values
     ('x', 'liso', pg_temp.tokens_with('1a9e0000-0000-4000-8000-000000000003')) $$,
  'PL404', null, 'una descartada no se puede usar');
select throws_ok(
  $$ insert into storage.objects (bucket_id, name) values
     ('style-backgrounds', pg_temp.image_name('11111111-1111-4111-8111-111111111111', 3, '-1600.webp')) $$,
  '42501', null, 'ni recibe archivos');
delete from storage.objects where bucket_id = 'style-backgrounds'
  and name = pg_temp.image_name('11111111-1111-4111-8111-111111111111', 3, '-800.webp');
delete from public.style_images where id = '1a9e0000-0000-4000-8000-000000000003';
select is((select count(*)::int from public.style_images
           where id = '1a9e0000-0000-4000-8000-000000000003'), 0, 'y se va con sus archivos');

-- ── Otra cuenta, una app conectada y anon ────────────────────────────────────
select pg_temp.login('22222222-2222-4222-8222-222222222222');
select is((select count(*)::int from public.style_images), 0, 'nadie ve las imágenes de otra cuenta');
select throws_ok(
  $$ insert into public.custom_styles (name, base, tokens) values
     ('x', 'liso', pg_temp.tokens_with('1a9e0000-0000-4000-8000-000000000001')) $$,
  'PL404', null, 'ni las usa en un estilo');
select throws_ok(
  $$ insert into storage.objects (bucket_id, name) values
     ('style-backgrounds', pg_temp.image_name('11111111-1111-4111-8111-111111111111', 1, '-800.webp')) $$,
  '42501', null, 'ni sube a su carpeta');
select throws_ok(
  $$ insert into storage.objects (bucket_id, name) values
     ('style-backgrounds', pg_temp.image_name('22222222-2222-4222-8222-222222222222', 1, '-800.webp')) $$,
  '42501', null, 'ni registra como propia la imagen de otra');
delete from public.style_images where id = '1a9e0000-0000-4000-8000-000000000001';
reset role;
select is((select count(*)::int from public.style_images
           where id = '1a9e0000-0000-4000-8000-000000000001'), 1, 'ni la borra');

select pg_temp.login('11111111-1111-4111-8111-111111111111', 'cliente-mcp');
select throws_ok(
  $$ insert into public.style_images (format) values ('webp') $$,
  '42501', null, 'una app de IA conectada no registra imágenes');
reset role;
select set_config('role', 'anon', true), set_config('request.jwt.claims', '', true);
select throws_ok($$ select 1 from public.style_images $$, '42501', null, 'anon no lee la tabla');
reset role;

-- ── Tope ─────────────────────────────────────────────────────────────────────
select pg_temp.login('22222222-2222-4222-8222-222222222222');
select lives_ok(
  $$ insert into public.style_images (format) select 'webp' from generate_series(1, 5) $$,
  'hasta 5 por cuenta');
select throws_ok(
  $$ insert into public.style_images (format) values ('webp') $$,
  'PL429', null, 'la 6 se rechaza');
reset role;
-- La cuenta admin tiene todas las funcionalidades: llega al máximo de 30.
select pg_temp.login('11111111-1111-4111-8111-111111111111');
select lives_ok(
  $$ insert into public.style_images (format)
     select 'webp' from generate_series(1, 30 - (select count(*)::int from public.style_images)) $$,
  'la admin, hasta 30');
select throws_ok(
  $$ insert into public.style_images (format) values ('webp') $$,
  'PL429', null, 'y la 31 también se rechaza');
reset role;

-- ── Baja de la cuenta ────────────────────────────────────────────────────────
update public.profiles set disabled = true where id = '22222222-2222-4222-8222-222222222222';
select pg_temp.login('22222222-2222-4222-8222-222222222222');
delete from public.style_images;
reset role;
select is((select count(*)::int from public.style_images
           where owner_id = '22222222-2222-4222-8222-222222222222'), 5,
  'una cuenta dada de baja no escribe');

-- Borrar la cuenta se lleva sus estilos y sus imágenes, aunque estén en uso.
update public.custom_styles set tokens = pg_temp.tokens_with('1a9e0000-0000-4000-8000-000000000001')
  where id = 'c5000000-0000-4000-8000-0000000000f1';
select lives_ok(
  $$ delete from public.profiles where id = '11111111-1111-4111-8111-111111111111' $$,
  'borrar una cuenta con imágenes en uso no falla');

select * from finish();
rollback;
