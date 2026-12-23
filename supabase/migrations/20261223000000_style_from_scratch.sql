-- Un estilo propio desde cero (SPEC-style-backgrounds, tarea 40a).
--
-- `liso` es una base sin adornos que existe solo para los estilos propios. Va en
-- un tipo aparte, y no como un valor más de `profile_theme`, para que la base
-- nunca acepte `liso` en `pages.theme`: no es una variante que se pueda elegir.
-- Si se suma una variante nueva, va en los dos tipos.
create type public.style_base as enum (
  'tecnico', 'punto', 'cassette', 'corcho', 'subte',
  'pedalera', 'bitmap', 'lomo', 'manual', 'sumario',
  'liso'
);

-- Los estilos guardados conservan su base (los valores de antes están todos).
alter table public.custom_styles
  alter column base type public.style_base using base::text::public.style_base;
