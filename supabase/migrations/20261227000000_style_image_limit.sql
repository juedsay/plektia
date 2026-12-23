-- Hasta 5 imágenes de fondo por cuenta (SPEC-style-backgrounds). El tope sale de
-- una función: si más adelante hay un plan pago, cambia solo acá. Las cuentas
-- `owner` tienen todas las funcionalidades, así que llegan al máximo de 30.
-- Una cuenta que ya tenga más no pierde ninguna: no suma otras hasta bajar de 5.
create function private.style_image_limit(p_owner_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case p.role when 'owner' then 30 else 5 end
  from public.profiles p
  where p.id = p_owner_id;
$$;

revoke execute on function private.style_image_limit(uuid) from public, anon, authenticated;

-- Security definer para llegar a `private`. El lock por dueño serializa las altas
-- simultáneas.
create or replace function public.check_style_image_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  image_limit integer := coalesce(private.style_image_limit(new.owner_id), 0);
begin
  perform pg_advisory_xact_lock(hashtextextended('style-images:' || new.owner_id::text, 0));
  if (select count(*) from public.style_images i where i.owner_id = new.owner_id) >= image_limit then
    raise exception 'límite de % imágenes de fondo', image_limit using errcode = 'PL429';
  end if;
  return new;
end;
$$;

revoke execute on function public.check_style_image_limit() from public, anon, authenticated;
