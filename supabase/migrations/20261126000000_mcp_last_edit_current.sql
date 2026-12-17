-- "Editado desde Claude" más preciso (revisión de Codex en #87 y #147):
--
-- 1. Solo si es el último cambio: si una app editó un link y después otra
--    sesión del panel lo volvió a cambiar, el conflicto es por el panel. El
--    evento cuenta solo si el link no cambió después (`updated_at` lo pone
--    `bump_version` con el `now()` de la transacción, el mismo de la auditoría).
-- 2. Mover también cuenta: `mcp_move_links` auditaba solo la sección destino, y
--    el editor pregunta por el link. Sigue siendo una fila por escritura, pero
--    ahora guarda en `affected_ids` todos los links que cambió: los movidos y
--    los que se reacomodaron en el grupo de origen (`move_links` les sube la
--    versión, y con ella `updated_at`, en la misma transacción).

alter table private.mcp_audit_log add column affected_ids uuid[];

create or replace function public.mcp_last_edit(p_target uuid)
returns table (client_name text, edited_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select g.client_name, a.created_at
  from private.mcp_audit_log a
  join public.mcp_grants g on g.client_id = a.client_id and g.user_id = a.user_id
  where a.user_id = private.panel_caller()
    and (a.target_id = p_target or p_target = any(a.affected_ids))
    and a.created_at > now() - interval '1 hour'
    -- Que nada lo haya cambiado después (el panel no queda en la auditoría).
    and a.created_at >= coalesce(
      (select l.updated_at from public.links l where l.id = p_target and l.owner_id = a.user_id),
      (select s.updated_at from public.sections s where s.id = p_target and s.owner_id = a.user_id),
      a.created_at
    )
  order by a.created_at desc
  limit 1;
$$;

create or replace function public.mcp_move_links(
  p_page uuid, p_section uuid, p_ids uuid[], p_versions integer[]
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.mcp_caller(true);
begin
  perform private.mcp_own_page(v_uid, p_page);
  perform public.move_links(p_page, p_section, p_ids, p_versions);
  -- Una fila, con la sección destino y cada link que cambió en esta transacción.
  insert into private.mcp_audit_log (user_id, client_id, tool, target_id, affected_ids)
  values (
    v_uid,
    ((select auth.jwt()) ->> 'client_id')::uuid,
    'move_links',
    p_section,
    array(
      select l.id from public.links l
      where l.page_id = p_page and l.owner_id = v_uid and l.updated_at = now()
    )
  );
end;
$$;
