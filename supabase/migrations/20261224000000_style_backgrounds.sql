-- Los fondos de un estilo propio (SPEC-style-backgrounds, tarea 40b): el formato.
--
-- `tokens` suma una clave opcional, `backgrounds`, así que los estilos guardados
-- siguen siendo válidos. Una imagen es solo un id: nunca una URL ni CSS. La tabla
-- de imágenes y el control de que sean del dueño llegan con la tarea 40d.

-- ── 1. El formato ───────────────────────────────────────────────────────────
-- Una zona: `color` (uno por modo) e `image`, y cualquiera de los dos puede ser
-- `null`. Cada paso mira el tipo antes de abrir el JSON, como la de los tokens.
create function private.custom_style_zone_valid(p_zone jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  uuid_format constant text :=
    '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  color jsonb := p_zone -> 'color';
  image jsonb := p_zone -> 'image';
  veil numeric;
begin
  if p_zone is null or jsonb_typeof(p_zone) <> 'object' then
    return false;
  end if;
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(p_zone) k)
    is distinct from array['color', 'image'] then
    return false;
  end if;

  if jsonb_typeof(color) <> 'null' then
    if jsonb_typeof(color) <> 'object'
      or (select array_agg(k order by k collate "C") from jsonb_object_keys(color) k)
        is distinct from array['dark', 'light'] then
      return false;
    end if;
    if exists (
      select 1 from jsonb_each(color) as entry(mode_name, hex)
      where jsonb_typeof(hex) <> 'string' or (hex #>> '{}') !~ '^#[0-9a-f]{6}$'
    ) then
      return false;
    end if;
  end if;

  if jsonb_typeof(image) = 'null' then
    return true;
  end if;
  if jsonb_typeof(image) <> 'object'
    or (select array_agg(k order by k collate "C") from jsonb_object_keys(image) k)
      is distinct from array['darkId', 'fit', 'id', 'veil'] then
    return false;
  end if;
  if jsonb_typeof(image -> 'id') <> 'string' or (image ->> 'id') !~ uuid_format then
    return false;
  end if;
  if jsonb_typeof(image -> 'darkId') <> 'null'
    and (jsonb_typeof(image -> 'darkId') <> 'string' or (image ->> 'darkId') !~ uuid_format) then
    return false;
  end if;
  if jsonb_typeof(image -> 'fit') <> 'string' or (image ->> 'fit') not in ('cover', 'tile') then
    return false;
  end if;
  if jsonb_typeof(image -> 'veil') <> 'number' then
    return false;
  end if;
  veil := (image ->> 'veil')::numeric;
  return veil = trunc(veil) and veil between 0 and 100;
end;
$$;

-- "Toda la página" (`page`) o "Por zonas" (`header`, `body` y `footer`, las tres).
create function private.custom_style_backgrounds_valid(p_backgrounds jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  zone_names text[];
begin
  if p_backgrounds is null or jsonb_typeof(p_backgrounds) <> 'object'
    or jsonb_typeof(p_backgrounds -> 'scope') is distinct from 'string' then
    return false;
  end if;
  zone_names := case p_backgrounds ->> 'scope'
    when 'page' then array['page']
    when 'zones' then array['body', 'footer', 'header']
  end;
  if zone_names is null
    or (select array_agg(k order by k collate "C")
        from jsonb_object_keys(p_backgrounds - 'scope') k) is distinct from zone_names then
    return false;
  end if;
  return not exists (
    select 1 from unnest(zone_names) as zone_name
    where not private.custom_style_zone_valid(p_backgrounds -> zone_name)
  );
end;
$$;

-- La de antes, con `backgrounds` como única clave que puede faltar.
create or replace function private.custom_style_tokens_valid(p_tokens jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  mode_name text;
  mode_colors jsonb;
  radius numeric;
begin
  -- Cada paso mira el tipo antes de abrir el JSON: un valor mal armado da
  -- `false` (y el check lo rechaza), nunca un error a mitad de camino.
  if p_tokens is null or jsonb_typeof(p_tokens) <> 'object' then
    return false;
  end if;
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(p_tokens - 'backgrounds') k)
    is distinct from array['colors', 'linkShape', 'nameFont', 'radius'] then
    return false;
  end if;
  if p_tokens ? 'backgrounds'
    and not private.custom_style_backgrounds_valid(p_tokens -> 'backgrounds') then
    return false;
  end if;

  if jsonb_typeof(p_tokens -> 'colors') <> 'object'
    or (select array_agg(k order by k collate "C") from jsonb_object_keys(p_tokens -> 'colors') k)
      is distinct from array['dark', 'light'] then
    return false;
  end if;
  foreach mode_name in array array['dark', 'light'] loop
    mode_colors := p_tokens -> 'colors' -> mode_name;
    if jsonb_typeof(mode_colors) <> 'object'
      or (select array_agg(k order by k collate "C") from jsonb_object_keys(mode_colors) k)
        is distinct from array['accent', 'bg', 'fg', 'live', 'surface'] then
      return false;
    end if;
    if exists (
      select 1 from jsonb_each(mode_colors) as entry(name, color)
      where jsonb_typeof(color) <> 'string' or (color #>> '{}') !~ '^#[0-9a-f]{6}$'
    ) then
      return false;
    end if;
  end loop;

  if jsonb_typeof(p_tokens -> 'nameFont') <> 'string'
    or not ((p_tokens ->> 'nameFont') = any (enum_range(null::public.name_font)::text[])) then
    return false;
  end if;
  if jsonb_typeof(p_tokens -> 'linkShape') <> 'string'
    or not ((p_tokens ->> 'linkShape') = any (enum_range(null::public.link_shape)::text[])) then
    return false;
  end if;

  if jsonb_typeof(p_tokens -> 'radius') <> 'number' then
    return false;
  end if;
  radius := (p_tokens ->> 'radius')::numeric;
  return radius = trunc(radius) and radius between 0 and 24;
end;
$$;

-- El check corre con los permisos de quien escribe.
revoke all on function private.custom_style_zone_valid(jsonb) from public;
revoke all on function private.custom_style_backgrounds_valid(jsonb) from public;
grant execute on function private.custom_style_zone_valid(jsonb) to authenticated;
grant execute on function private.custom_style_backgrounds_valid(jsonb) to authenticated;

-- ── 2. Contraste con fondos, igual que el dominio ───────────────────────────
-- `backdropsOf` de src/domain/style-colors.ts: los colores que puede haber
-- detrás del texto en cada zona. Con imagen, un píxel blanco y uno negro detrás
-- del velo (el peor caso de cualquier foto); si no, el color de la zona.
create function private.custom_style_backdrops(p_tokens jsonb, p_mode text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(distinct backdrop), '{}'::text[])
  from (
    select
      zone #>> array['color', p_mode] as own_color,
      coalesce(zone #>> array['color', p_mode], p_tokens #>> array['colors', p_mode, 'bg']) as color,
      (zone #>> '{image,veil}')::double precision / 100 as veil
    from jsonb_each((p_tokens -> 'backgrounds') - 'scope') as entry(zone_name, zone)
  ) zones
  cross join lateral unnest(
    case
      when veil is not null then array[
        private.mix_hex(color, '#ffffff', veil),
        private.mix_hex(color, '#000000', veil)
      ]
      when own_color is not null then array[own_color]
      else '{}'::text[]
    end
  ) as backdrop;
$$;

-- Si un color llega a `p_ratio` sobre todos los fondos entre dos luminancias.
-- Alcanza con mirar los extremos: uno que quedara en el medio tendría que
-- separarse 7:1 de los dos, y entre el blanco y el negro no hay 49:1.
create function private.reads_between(
  p_luminance double precision, p_darkest double precision, p_lightest double precision,
  p_ratio double precision
)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select (greatest(p_luminance, p_darkest) + 0.05) / (least(p_luminance, p_darkest) + 0.05) >= p_ratio
    and (greatest(p_luminance, p_lightest) + 0.05) / (least(p_luminance, p_lightest) + 0.05) >= p_ratio;
$$;

-- La de antes, que además mira los fondos de las zonas (sin ellos, da lo mismo).
-- No busca el tono del texto apagado, como la de antes: con siete fondos tardaba
-- medio segundo, y nunca cambia el resultado (ver abajo).
drop function private.custom_style_mode_meets_aaa(jsonb);

create function private.custom_style_mode_meets_aaa(p_colors jsonb, p_backdrops text[])
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  bg text := p_colors ->> 'bg';
  fg text := p_colors ->> 'fg';
  accent text := p_colors ->> 'accent';
  live text := p_colors ->> 'live';
  aaa constant double precision := 7;
  -- Donde va el acento: el fondo, la superficie y las zonas.
  darkest double precision;
  lightest double precision;
  -- El texto y el en vivo van, además, sobre un destacado de cada fondo
  -- (`HIGHLIGHT_TINT` del dominio).
  text_darkest double precision;
  text_lightest double precision;
begin
  select min(private.hex_luminance(under)), max(private.hex_luminance(under))
  into darkest, lightest
  from unnest(array[bg, p_colors ->> 'surface'] || p_backdrops) as under;

  select least(darkest, min(tinted)), greatest(lightest, max(tinted))
  into text_darkest, text_lightest
  from (
    select private.hex_luminance(private.mix_hex(accent, under, 0.06)) as tinted
    from unnest(array[bg] || p_backdrops) as under
  ) highlights;

  if not private.reads_between(private.hex_luminance(fg), text_darkest, text_lightest, aaa)
    or not private.reads_between(private.hex_luminance(accent), darkest, lightest, aaa)
    or not private.reads_between(private.hex_luminance(live), text_darkest, text_lightest, aaa)
  then
    return false;
  end if;
  -- El texto apagado (`mutedOf`) no hace falta buscarlo: es el tono más suave que
  -- cumple contra todos, y el último que prueba es el texto pleno, que ya cumple.

  -- La tinta del en vivo: la que más se separe de él, el fondo o el texto.
  return greatest(private.contrast_ratio(bg, live), private.contrast_ratio(fg, live)) >= aaa;
end;
$$;

create or replace function private.custom_style_meets_aaa(p_tokens jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select private.custom_style_mode_meets_aaa(
      p_tokens #> '{colors,dark}', private.custom_style_backdrops(p_tokens, 'dark'))
    and private.custom_style_mode_meets_aaa(
      p_tokens #> '{colors,light}', private.custom_style_backdrops(p_tokens, 'light'));
$$;
