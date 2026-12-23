-- La página pública muestra las imágenes de fondo (SPEC-style-backgrounds, tarea
-- 40e). Los tokens guardan solo ids: para armar la ruta de cada una hacen falta su
-- carpeta y su formato. `images` trae los de las que usa el estilo, y ninguna más.
create or replace function public.page_custom_style(p_page_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'base', s.base,
    'tokens', s.tokens,
    'images', coalesce(
      (
        select jsonb_object_agg(
          i.id, jsonb_build_object('ownerId', i.owner_id, 'format', i.format)
        )
        from public.custom_style_images used
        join public.style_images i on i.id = used.image_id
        where used.style_id = s.id
      ),
      '{}'::jsonb
    )
  )
  from public.pages pg
  join public.custom_styles s on s.id = pg.custom_style_id and s.owner_id = pg.owner_id
  join public.profiles p on p.id = pg.owner_id and not p.disabled
  where pg.id = p_page_id;
$$;
