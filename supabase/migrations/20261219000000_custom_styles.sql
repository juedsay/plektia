-- Estilos propios (SPEC-custom-styles, tarea 39b): la base de datos.
--
-- Un estilo propio es una base (una de las variantes) más tokens: cinco colores
-- por modo, tipografía, forma y redondeo. Vive en "Mis estilos" de la cuenta
-- (hasta 20) y una página lo usa con `pages.custom_style_id`. El CSS lo arma
-- siempre Plektia con valores ya validados: acá solo se guardan esos valores, y
-- la base los vuelve a validar con un check.
--
-- `meets_aaa` lo calcula la base, con las mismas reglas que `contrastReport` de
-- src/domain/custom-style.ts: el repositorio escribe con la sesión del usuario
-- (nunca la `service_role`), así que si lo mandara la app, cualquiera podría
-- mentirlo llamando directo a la API.

-- ── 1. El formato de los tokens ─────────────────────────────────────────────
-- Exactamente estas claves y estos tipos: nada de más (ni texto libre), y los
-- colores solo como `#rrggbb` en minúsculas, como los deja el dominio. Las
-- tipografías y formas son las de los enums de las páginas (`enum_range` solo
-- crece al sumar un valor, así que un estilo válido no deja de serlo).
create function private.custom_style_tokens_valid(p_tokens jsonb)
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
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(p_tokens) k)
    is distinct from array['colors', 'linkShape', 'nameFont', 'radius'] then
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

-- El check de la tabla la llama con los permisos de quien escribe (como
-- `is_reserved_handle`). Es inmutable y solo mira el JSON que recibe.
revoke all on function private.custom_style_tokens_valid(jsonb) from public;
grant execute on function private.custom_style_tokens_valid(jsonb) to authenticated;

-- ── 2. Contraste AAA, igual que el dominio ──────────────────────────────────
-- Mismas cuentas que `luminance`, `contrast`, `mix` y `deriveTokens` en
-- src/domain/custom-style.ts, en doble precisión como JavaScript. `mix`
-- redondea con `floor(x + 0.5)`, que es lo que hace `Math.round` (el `round` de
-- Postgres para `float8` redondea al par).
create function private.hex_luminance(p_hex text)
returns double precision
language sql
immutable
set search_path = ''
as $$
  select 0.2126 * channel[1] + 0.7152 * channel[2] + 0.0722 * channel[3]
  from (
    select array_agg(
      case
        when unit <= 0.03928 then unit / 12.92
        else power((unit + 0.055) / 1.055, 2.4)
      end
      order by offset_in_hex
    ) as channel
    from (
      select offset_in_hex,
        ('x' || substr(p_hex, offset_in_hex, 2))::bit(8)::integer / 255::double precision as unit
      from unnest(array[2, 4, 6]) as offset_in_hex
    ) units
  ) channels;
$$;

create function private.contrast_ratio(p_first text, p_second text)
returns double precision
language sql
immutable
set search_path = ''
as $$
  select (greatest(first_luminance, second_luminance) + 0.05)
    / (least(first_luminance, second_luminance) + 0.05)
  from (
    select private.hex_luminance(p_first) as first_luminance,
      private.hex_luminance(p_second) as second_luminance
  ) luminances;
$$;

-- `p_amount` de `p_top` sobre `p_bottom` (0: `p_bottom`, 1: `p_top`).
create function private.mix_hex(p_top text, p_bottom text, p_amount double precision)
returns text
language sql
immutable
set search_path = ''
as $$
  select '#' || string_agg(
    lpad(
      to_hex(floor(
        ('x' || substr(p_top, offset_in_hex, 2))::bit(8)::integer * p_amount
        + ('x' || substr(p_bottom, offset_in_hex, 2))::bit(8)::integer * (1 - p_amount)
        + 0.5
      )::integer),
      2,
      '0'
    ),
    ''
    order by offset_in_hex
  )
  from unnest(array[2, 4, 6]) as offset_in_hex;
$$;

-- Los pares de `checksOf` en un modo: el texto y el texto apagado sobre el
-- fondo, la superficie y un destacado; el acento sobre el fondo y la
-- superficie; el en vivo sobre los tres, y su tinta sobre él.
create function private.custom_style_mode_meets_aaa(p_colors jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  bg text := p_colors ->> 'bg';
  surface text := p_colors ->> 'surface';
  fg text := p_colors ->> 'fg';
  accent text := p_colors ->> 'accent';
  live text := p_colors ->> 'live';
  aaa constant double precision := 7;
  -- `HIGHLIGHT_TINT` del dominio: el fondo de un link destacado.
  highlighted text := private.mix_hex(accent, bg, 0.06);
  muted text;
  candidate text;
  live_ink text;
begin
  -- `mutedOf`: el más suave que cumple contra el fondo, la superficie y un
  -- destacado; si ninguno cumple, el 80 %.
  for step in 60..100 loop
    candidate := private.mix_hex(fg, bg, step::double precision / 100);
    if private.contrast_ratio(candidate, bg) >= aaa
      and private.contrast_ratio(candidate, surface) >= aaa
      and private.contrast_ratio(candidate, highlighted) >= aaa then
      muted := candidate;
      exit;
    end if;
  end loop;
  muted := coalesce(muted, private.mix_hex(fg, bg, 0.8));

  live_ink := case
    when private.contrast_ratio(bg, live) >= private.contrast_ratio(fg, live) then bg
    else fg
  end;

  return private.contrast_ratio(fg, bg) >= aaa
    and private.contrast_ratio(fg, surface) >= aaa
    and private.contrast_ratio(fg, highlighted) >= aaa
    and private.contrast_ratio(muted, bg) >= aaa
    and private.contrast_ratio(muted, surface) >= aaa
    and private.contrast_ratio(muted, highlighted) >= aaa
    and private.contrast_ratio(accent, bg) >= aaa
    and private.contrast_ratio(accent, surface) >= aaa
    and private.contrast_ratio(live, bg) >= aaa
    and private.contrast_ratio(live, surface) >= aaa
    and private.contrast_ratio(live, highlighted) >= aaa
    and private.contrast_ratio(live_ink, live) >= aaa;
end;
$$;

create function private.custom_style_meets_aaa(p_tokens jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select private.custom_style_mode_meets_aaa(p_tokens #> '{colors,dark}')
    and private.custom_style_mode_meets_aaa(p_tokens #> '{colors,light}');
$$;

-- ── 3. La tabla ─────────────────────────────────────────────────────────────
create table public.custom_styles (
  id          uuid primary key default gen_random_uuid(),
  -- Siempre quien la crea: el cliente no la escribe.
  owner_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  name        text not null check (
    char_length(btrim(name)) between 1 and 40 and name !~ '[[:cntrl:]]'
  ),
  base        public.profile_theme not null,
  tokens      jsonb not null check (private.custom_style_tokens_valid(tokens)),
  meets_aaa   boolean not null default false,
  version     integer not null default 1,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index custom_styles_owner_id_idx on public.custom_styles (owner_id);

alter table public.custom_styles enable row level security;

-- Por columna: nadie cambia `owner_id`, `meets_aaa`, `version` ni las fechas.
-- `id` se escribe al crear, para que el alta sea idempotente (client_ids).
revoke all on public.custom_styles from anon, authenticated;
grant select on public.custom_styles to authenticated;
grant insert (id, name, base, tokens) on public.custom_styles to authenticated;
grant update (name, base, tokens) on public.custom_styles to authenticated;
grant delete on public.custom_styles to authenticated;

-- Solo el dueño los ve: la página pública los lee por `page_custom_style`, sin
-- el nombre ni el autor.
create policy "el dueño ve sus estilos" on public.custom_styles
  for select to authenticated
  using (owner_id = (select auth.uid()) and (select public.owner_read_allowed()));

create policy "el dueño crea sus estilos" on public.custom_styles
  for insert to authenticated
  with check (
    owner_id = (select auth.uid())
    and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and not p.disabled)
    and ((select auth.jwt()) ->> 'client_id') is null
  );

create policy "el dueño edita sus estilos" on public.custom_styles
  for update to authenticated
  using (
    owner_id = (select auth.uid())
    and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and not p.disabled)
    and ((select auth.jwt()) ->> 'client_id') is null
  )
  with check (owner_id = (select auth.uid()));

create policy "el dueño borra sus estilos" on public.custom_styles
  for delete to authenticated
  using (
    owner_id = (select auth.uid())
    and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and not p.disabled)
    and ((select auth.jwt()) ->> 'client_id') is null
  );

-- ── 4. Triggers ─────────────────────────────────────────────────────────────
-- El contraste se recalcula en cada escritura. Security definer en `private`
-- (que los roles de la API no alcanzan) porque llama a las funciones de arriba;
-- un trigger no se puede llamar suelto.
create function private.set_custom_style_contrast()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Corre antes que el check: con tokens inválidos no calcula (el check los
  -- rechaza después).
  if private.custom_style_tokens_valid(new.tokens) then
    new.meets_aaa := private.custom_style_meets_aaa(new.tokens);
  else
    new.meets_aaa := false;
  end if;
  return new;
end;
$$;

create trigger custom_styles_set_contrast before insert or update on public.custom_styles
  for each row execute function private.set_custom_style_contrast();

create trigger custom_styles_bump_version before update on public.custom_styles
  for each row execute function public.bump_version();

-- Hasta 20 por cuenta. El lock por dueño serializa las altas simultáneas: sin
-- él, dos podrían pasar el límite.
create function public.check_custom_style_limit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('custom-styles:' || new.owner_id::text, 0));
  if (select count(*) from public.custom_styles s where s.owner_id = new.owner_id) >= 20 then
    raise exception 'límite de 20 estilos propios' using errcode = 'PL429';
  end if;
  return new;
end;
$$;

create trigger custom_styles_check_limit before insert on public.custom_styles
  for each row execute function public.check_custom_style_limit();

-- ── 5. La página usa un estilo propio ───────────────────────────────────────
-- Nulo: la página usa `theme` como siempre. Borrar el estilo la deja en su base.
alter table public.pages
  add column custom_style_id uuid references public.custom_styles (id) on delete set null;

create index pages_custom_style_id_idx on public.pages (custom_style_id);

grant update (custom_style_id) on public.pages to authenticated;

-- Un estilo solo va en páginas de su dueño. Con los permisos de quien escribe:
-- la RLS ya le oculta los estilos ajenos.
create function public.check_page_custom_style_owner()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.custom_style_id is not null and not exists (
    select 1 from public.custom_styles s
    where s.id = new.custom_style_id and s.owner_id = new.owner_id
  ) then
    raise exception 'el estilo no existe o es de otro usuario' using errcode = 'PL404';
  end if;
  return new;
end;
$$;

create trigger pages_check_custom_style_owner
  before insert or update of custom_style_id on public.pages
  for each row execute function public.check_page_custom_style_owner();

-- ── 6. Lectura pública ──────────────────────────────────────────────────────
-- La base y los tokens del estilo de una página de una cuenta activa. Security
-- definer porque la RLS de `custom_styles` solo deja ver los propios; devuelve
-- lo mismo que necesita el CSS, nunca el nombre ni el autor.
create function public.page_custom_style(p_page_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('base', s.base, 'tokens', s.tokens)
  from public.pages pg
  join public.custom_styles s on s.id = pg.custom_style_id and s.owner_id = pg.owner_id
  join public.profiles p on p.id = pg.owner_id and not p.disabled
  where pg.id = p_page_id;
$$;

revoke all on function public.page_custom_style(uuid) from public;
grant execute on function public.page_custom_style(uuid) to anon, authenticated;

-- Mismas columnas que antes, más `custom_style` al final.
create or replace view public.public_page_v
with (security_invoker = true)
as
select
  pg.handle,
  pg.display_name,
  pg.bio,
  pg.avatar_path,
  pg.theme,
  coalesce(
    (
      select jsonb_agg(
        jsonb_build_object(
          'id', s.id,
          'title', s.title,
          'showTitle', s.show_title,
          'label', s.label,
          'links', coalesce(
            (
              select jsonb_agg(
                jsonb_build_object(
                  'id', l.id,
                  'title', l.title,
                  'url', l.url,
                  'description', l.description,
                  'provider', l.provider,
                  'providerHandle', l.provider_handle,
                  'featured', public.link_featured(l.id),
                  'live', public.link_live(l.id),
                  'placement', l.placement,
                  'highlight', l.highlight,
                  'kind', l.kind,
                  'previewImagePath', l.preview_image_path
                )
                order by l.position
              )
              from public.links l
              where l.section_id = s.id and l.visible
            ),
            '[]'::jsonb
          )
        )
        order by s.position
      )
      from public.sections s
      where s.page_id = pg.id and s.visible
    ),
    '[]'::jsonb
  ) as sections,
  coalesce(
    (
      select jsonb_agg(
        jsonb_build_object(
          'id', l.id,
          'title', l.title,
          'url', l.url,
          'description', l.description,
          'provider', l.provider,
          'providerHandle', l.provider_handle,
          'featured', public.link_featured(l.id),
                  'live', public.link_live(l.id),
                  'placement', l.placement,
                  'highlight', l.highlight,
                  'kind', l.kind,
                  'previewImagePath', l.preview_image_path
        )
        order by l.position
      )
      from public.links l
      where l.page_id = pg.id and l.section_id is null and l.visible
    ),
    '[]'::jsonb
  ) as unsectioned_links,
  pg.show_handle,
  pg.color_mode,
  pg.accent,
  pg.link_shape,
  pg.name_font,
  public.page_custom_style(pg.id) as custom_style
from public.pages pg
join public.profiles pr on pr.id = pg.owner_id
where not pr.disabled;
