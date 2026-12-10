-- Etiquetas sin NULL y de una sola dimensión (revisión de Codex en #68 y #141).
-- El check de `links.tags` usa `array_to_string`, que saltea los NULL y acepta
-- arrays de varias dimensiones: `tags: [null]` (por las funciones `mcp_*`, que
-- convierten un jsonb a text[]) o `ARRAY[['musica']]` (escrito directo con el
-- token) se guardaban. El control va en la tabla, así vale para cualquier camino.
--
-- `array_position` solo admite arrays de una dimensión: el CASE garantiza que
-- se mire la dimensión antes (un AND no asegura el orden de evaluación).

-- Por si alguno quedó guardado: se aplanan y se sacan los NULL, en el mismo
-- orden (no cambia nada más del link).
update public.links
set tags = coalesce(
  (select array_agg(tag order by position)
   from unnest(tags) with ordinality as flattened(tag, position)
   where tag is not null),
  '{}')
where case
  when coalesce(array_ndims(tags), 1) <> 1 then true
  else array_position(tags, null) is not null
end;

alter table public.links
  add constraint links_tags_flat_without_nulls check (
    case
      when coalesce(array_ndims(tags), 1) <> 1 then false
      else array_position(tags, null) is null
    end
  );
