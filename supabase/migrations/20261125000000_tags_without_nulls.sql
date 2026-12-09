-- Etiquetas sin NULL (revisión de Codex en #68). El check de `links.tags` usa
-- `array_to_string`, que saltea los NULL: `tags: [null]` (por las funciones
-- `mcp_*`, que convierten un jsonb a text[]) pasaba y se guardaba un elemento
-- NULL. El control va en la tabla, así vale para cualquier camino.

-- Por si alguno quedó guardado: se sacan los NULL (no cambia nada más del link).
update public.links
set tags = array_remove(tags, null)
where array_position(tags, null) is not null;

alter table public.links
  add constraint links_tags_without_nulls check (array_position(tags, null) is null);
