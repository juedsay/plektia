-- Las imágenes de fondo de los estilos propios (SPEC-style-backgrounds, tarea 40d).
--
-- `style_images` dice qué imágenes tiene cada cuenta (hasta 30); los archivos van
-- en `style-backgrounds/{owner_id}/{id}-{800|1600}.{webp|jpg}` y la página los
-- sirve desde el propio sitio. `custom_style_images` anota qué estilo usa cada
-- una: con su clave foránea, una imagen en uso no se puede borrar, tampoco si el
-- estilo se guarda en el mismo momento.

-- ── 0. `style-backgrounds` pasa a ser una ruta propia ───────────────────────
-- La misma lista que `src/domain/handle.ts` (sin el handle oficial).
create or replace function private.is_reserved_handle(value text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select lower(value) = any (array[
    '_astro', '.well-known', 'about', 'admin', 'api', 'app', 'assets', 'auth',
    'avatars', 'contact', 'contacto', 'favicon.ico', 'help', 'legal', 'link-previews', 'login',
    'logout', 'mcp', 'new', 'oauth', 'privacidad', 'privacy', 'robots.txt',
    'settings', 'signup', 'sitemap.xml', 'static', 'style-backgrounds', 'support', 'terms', 'thumbs'
  ]);
$$;

select private.assert_no_reserved_handles_in_use();

-- ── 1. Las imágenes de cada cuenta ──────────────────────────────────────────
create table public.style_images (
  id          uuid primary key default gen_random_uuid(),
  -- Siempre quien la sube: el cliente no lo escribe.
  owner_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  -- Los dos tamaños van en el mismo formato: define la extensión del archivo.
  format      text not null check (format in ('webp', 'jpeg')),
  created_at  timestamptz not null default now(),
  -- Se está borrando: ningún estilo la puede empezar a usar. No tiene vuelta atrás.
  discarded   boolean not null default false
);

create index style_images_owner_id_idx on public.style_images (owner_id);

alter table public.style_images enable row level security;

-- Lo único que se edita es `discarded`: una imagen nueva es otro id (la ruta se
-- cachea un año).
revoke all on public.style_images from anon, authenticated;
grant select, delete on public.style_images to authenticated;
grant insert (id, format) on public.style_images to authenticated;
grant update (discarded) on public.style_images to authenticated;

create policy "el dueño ve sus imágenes de fondo" on public.style_images
  for select to authenticated
  using (owner_id = (select auth.uid()) and (select public.owner_read_allowed()));

create policy "el dueño suma imágenes de fondo" on public.style_images
  for insert to authenticated
  with check (
    owner_id = (select auth.uid())
    and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and not p.disabled)
    and ((select auth.jwt()) ->> 'client_id') is null
  );

create policy "el dueño descarta sus imágenes de fondo" on public.style_images
  for update to authenticated
  using (
    owner_id = (select auth.uid())
    and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and not p.disabled)
    and ((select auth.jwt()) ->> 'client_id') is null
  )
  with check (owner_id = (select auth.uid()) and discarded);

-- Primero se borran los archivos: si quedara alguno, la fila no se va. Así no
-- hay archivos sueltos, que escaparían al tope.
create policy "el dueño borra sus imágenes de fondo" on public.style_images
  for delete to authenticated
  using (
    owner_id = (select auth.uid())
    and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and not p.disabled)
    and ((select auth.jwt()) ->> 'client_id') is null
    and not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'style-backgrounds'
        -- Con la tabla adelante: `storage.objects` también tiene `id` y `owner_id`.
        and o.name like (style_images.owner_id::text || '/' || style_images.id::text || '-%')
    )
  );

-- Hasta 30 por cuenta. El lock por dueño serializa las altas simultáneas.
create function public.check_style_image_limit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('style-images:' || new.owner_id::text, 0));
  if (select count(*) from public.style_images i where i.owner_id = new.owner_id) >= 30 then
    raise exception 'límite de 30 imágenes de fondo' using errcode = 'PL429';
  end if;
  return new;
end;
$$;

create trigger style_images_check_limit before insert on public.style_images
  for each row execute function public.check_style_image_limit();

-- ── 2. Qué estilo usa cada imagen ───────────────────────────────────────────
-- La mantiene el trigger de abajo: nadie la escribe por la API.
create table public.custom_style_images (
  style_id  uuid not null references public.custom_styles (id) on delete cascade,
  image_id  uuid not null references public.style_images (id),
  owner_id  uuid not null references public.profiles (id) on delete cascade,
  primary key (style_id, image_id)
);

create index custom_style_images_image_id_idx on public.custom_style_images (image_id);
create index custom_style_images_owner_id_idx on public.custom_style_images (owner_id);

alter table public.custom_style_images enable row level security;

revoke all on public.custom_style_images from anon, authenticated;
grant select on public.custom_style_images to authenticated;

create policy "el dueño ve dónde usa sus imágenes" on public.custom_style_images
  for select to authenticated
  using (owner_id = (select auth.uid()) and (select public.owner_read_allowed()));

-- Una imagen en uso no se descarta: no se actualiza ninguna fila. Postgres ya
-- tiene bloqueada la fila cuando corre este trigger, y quien la suma a un estilo
-- la bloquea también (abajo): de los dos, el segundo ve lo que hizo el primero.
create function public.keep_style_image_in_use()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (select 1 from public.custom_style_images used where used.image_id = new.id) then
    return null;
  end if;
  return new;
end;
$$;

create trigger style_images_keep_in_use before update on public.style_images
  for each row execute function public.keep_style_image_in_use();

-- Los ids de imagen de unos tokens ya validados.
create function private.custom_style_image_ids(p_tokens jsonb)
returns uuid[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(distinct image_id::uuid), '{}'::uuid[])
  from jsonb_each((p_tokens -> 'backgrounds') - 'scope') as entry(zone_name, zone)
  cross join lateral unnest(array[zone #>> '{image,id}', zone #>> '{image,darkId}']) as image_id
  where image_id is not null;
$$;

-- Security definer: la tabla no se escribe por la API, y los permisos de quien
-- guarda ya los miró la RLS de `custom_styles`. Corre después del check, así que
-- los tokens son válidos.
create function private.link_custom_style_images()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  image_ids uuid[] := private.custom_style_image_ids(new.tokens);
  found_images integer;
begin
  -- Bloquea las imágenes hasta el final: ninguna se descarta mientras tanto. En
  -- orden, para que dos estilos que comparten imágenes no se traben entre sí.
  perform 1 from public.style_images i
  where i.id = any (image_ids) and i.owner_id = new.owner_id and not i.discarded
  order by i.id
  for share;
  get diagnostics found_images = row_count;
  if found_images <> cardinality(image_ids) then
    raise exception 'la imagen no existe, se está borrando o es de otro usuario' using errcode = 'PL404';
  end if;
  delete from public.custom_style_images link
  where link.style_id = new.id and link.image_id <> all (image_ids);
  insert into public.custom_style_images (style_id, image_id, owner_id)
  select new.id, wanted, new.owner_id from unnest(image_ids) as wanted
  on conflict do nothing;
  return null;
end;
$$;

-- ── 3. Los estilos guardados antes ──────────────────────────────────────────
-- El formato ya aceptaba ids (tarea 40b), pero todavía no existía ninguna imagen:
-- los que haya no apuntan a nada. Se sacan antes de exigir que existan.
update public.custom_styles s
set tokens = jsonb_set(s.tokens, '{backgrounds}', (
  select jsonb_object_agg(
    zone_name,
    case when jsonb_typeof(zone) = 'object' then zone || '{"image": null}' else zone end
  )
  from jsonb_each(s.tokens -> 'backgrounds') as entry(zone_name, zone)
))
where private.custom_style_image_ids(s.tokens) <> '{}'::uuid[];

create trigger custom_styles_link_images after insert or update of tokens on public.custom_styles
  for each row execute function private.link_custom_style_images();

-- ── 4. Bucket: público para leer, WebP o JPEG de hasta 300 KB ───────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('style-backgrounds', 'style-backgrounds', true, 307200, array['image/webp', 'image/jpeg'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- ── 5. Políticas: cada cuenta solo en su carpeta, y desde el panel ──────────
create policy "fondos: cada cuenta lee su carpeta" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'style-backgrounds' and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- Solo los dos archivos de una imagen registrada: el tope de imágenes también
-- limita cuánto se puede subir.
create policy "fondos: cada cuenta sube los de sus imágenes" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'style-backgrounds'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and array_length(storage.foldername(name), 1) = 1
    and exists (
      select 1 from public.style_images i
      cross join unnest(array['800', '1600']) as size
      where i.owner_id = (select auth.uid())
        and not i.discarded
        and storage.filename(name)
          = i.id::text || '-' || size || case i.format when 'webp' then '.webp' else '.jpg' end
    )
    and ((select auth.jwt()) ->> 'client_id') is null
    and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and not p.disabled)
  );

-- Solo los de una imagen descartada (o que ya no está registrada).
create policy "fondos: cada cuenta borra los descartados" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'style-backgrounds'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and ((select auth.jwt()) ->> 'client_id') is null
    and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and not p.disabled)
    and not exists (
      select 1 from public.style_images i
      where i.owner_id = (select auth.uid())
        and not i.discarded
        and i.id::text = left(storage.filename(name), 36)
    )
  );
