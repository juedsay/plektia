-- La lectura pública de las imágenes de fondo (tarea 40e): solo las que usa el
-- estilo de la página, y nada más de ellas que su ruta.
begin;
create extension if not exists pgtap with schema extensions;

select plan(5);

-- El estilo del seed, que usa /miembro-demo.
insert into public.style_images (id, owner_id, format) values
  ('1a9e0000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'webp'),
  ('1a9e0000-0000-4000-8000-000000000002', '22222222-2222-4222-8222-222222222222', 'jpeg');

select set_config('role', 'anon', true), set_config('request.jwt.claims', '', true);
select is(
  (select custom_style -> 'images' from public.public_page_v where handle = 'miembro-demo'),
  '{}'::jsonb, 'sin imágenes en el estilo, ninguna (tampoco las que solo están subidas)');
reset role;

update public.custom_styles set tokens = tokens || jsonb_build_object('backgrounds', '{
  "scope": "page",
  "page": {"color": null, "image": {
    "id": "1a9e0000-0000-4000-8000-000000000001", "darkId": null, "fit": "cover", "veil": 90}}
}'::jsonb) where id = 'c5000000-0000-4000-8000-0000000000d1';

select set_config('role', 'anon', true), set_config('request.jwt.claims', '', true);
select is(
  (select custom_style -> 'images' from public.public_page_v where handle = 'miembro-demo'),
  '{"1a9e0000-0000-4000-8000-000000000001":
     {"ownerId": "22222222-2222-4222-8222-222222222222", "format": "webp"}}'::jsonb,
  'con una imagen, su carpeta y su formato, y no las otras de la cuenta');
select is(
  (select array_agg(key order by key) from public.public_page_v, jsonb_object_keys(custom_style) as key
   where handle = 'miembro-demo'),
  array['base', 'images', 'tokens'], 'y del estilo, ni el nombre ni el autor');
select throws_ok($$ select 1 from public.custom_style_images $$, '42501', null,
  'anon no lee qué estilo usa cada imagen');
reset role;

update public.profiles set disabled = true where id = '22222222-2222-4222-8222-222222222222';
select is(public.page_custom_style(
    (select id from public.pages where handle = 'miembro-demo')), null,
  'de una cuenta dada de baja, nada');

select * from finish();
rollback;
