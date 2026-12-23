// Vista previa con cambios sin guardar (pantalla Página). El formulario manda
// lo que tiene en la URL de `/admin/vista-previa`; la vista previa lo aplica
// sobre la página recién leída, con las mismas reglas que al guardar. Nada se
// escribe: lo que no pasa la validación se muestra como está guardado.
import type { PublicPage } from "@/application/ports/public-page-reader";
import {
  type CustomStyleLook,
  parseStyleSettings,
  settingsOf,
  type StyleSettings,
} from "@/domain/custom-style";
import { COLOR_MODES, parsePageSettings, type PageSettings } from "@/domain/page";
import { STYLE_COLOR_NAMES, STYLE_MODES } from "@/domain/style-colors";
import { isAvailableTheme, isStyleBase, type StyleBase } from "@/domain/theme";
import {
  backgroundFields,
  colorField,
  customStyleIdOf,
  SCOPE_FIELD,
  settingsFromFields,
  STYLE_DRAFT_PARAM,
} from "@/ui/view/style-draft";

/** Marca de la URL: con ella, la vista previa usa los campos de abajo. */
export const DRAFT_PARAM = "borrador";

/** Los campos del formulario que cambian cómo se ve la página. */
export const DRAFT_FIELDS = [
  "displayName",
  "bio",
  "theme",
  "colorMode",
  "accent",
  "linkShape",
  "nameFont",
  "showHandle",
] as const satisfies readonly (keyof PageSettings)[];

type DraftField = (typeof DRAFT_FIELDS)[number];

/** La URL de la vista previa con lo que tiene el formulario. */
export function draftPreviewUrl(base: string, form: FormData): string {
  const search = new URLSearchParams({ [DRAFT_PARAM]: "" });
  for (const field of DRAFT_FIELDS) {
    const value = form.get(field);
    if (typeof value === "string") search.set(field, value);
  }
  return `${base}?${search.toString()}`;
}

/** Lo guardado de la página, con la misma forma que manda el formulario. */
function savedFields(page: PublicPage): Record<DraftField, string> {
  return {
    displayName: page.displayName,
    bio: page.bio ?? "",
    theme: page.theme,
    colorMode: page.colorMode,
    accent: page.accent,
    linkShape: page.linkShape,
    nameFont: page.nameFont,
    showHandle: page.showHandle ? "on" : "",
  };
}

/** El estilo propio elegido en el borrador, o `null` si eligió una variante. */
export function draftStyleId(search: URLSearchParams): string | null {
  return search.has(DRAFT_PARAM) ? customStyleIdOf(search.get("theme")) : null;
}

/**
 * La página con los cambios del borrador. Un campo que no pasa la validación
 * (un nombre vacío mientras se escribe) queda como está guardado. `chosenStyle`
 * es el estilo propio de `draftStyleId`, ya leído de la cuenta.
 */
export function withDraft(
  page: PublicPage,
  search: URLSearchParams,
  chosenStyle: CustomStyleLook | null = null,
): PublicPage {
  if (!search.has(DRAFT_PARAM)) return page;
  const saved = savedFields(page);
  const draft: Record<DraftField, string> = { ...saved };
  for (const field of DRAFT_FIELDS) {
    // Un checkbox sin marcar no viaja: sin `showHandle` en el borrador, es "no".
    draft[field] = search.get(field) ?? (field === "showHandle" ? "" : saved[field]);
  }
  let { customStyle } = page;
  if (chosenStyle) {
    customStyle = chosenStyle;
    // Un estilo desde cero no trae variante: queda la guardada, como al guardar.
    draft.theme = isAvailableTheme(chosenStyle.base) ? chosenStyle.base : saved.theme;
  } else if (isAvailableTheme(draft.theme) && search.has("theme")) {
    customStyle = null;
  }

  const parse = (values: Record<DraftField, string>) =>
    parsePageSettings({ ...values, showHandle: values.showHandle === "on" });
  let parsed = parse(draft);
  if (!parsed.ok) {
    for (const field of DRAFT_FIELDS) {
      if (field in parsed.error.fields) draft[field] = saved[field];
    }
    parsed = parse(draft);
  }
  return parsed.ok ? { ...page, ...parsed.value, customStyle } : page;
}

/**
 * La página con un estilo propio sin guardar (el editor de estilos), aunque la
 * página use otro. Con las mismas reglas que al guardar: si el estilo no es
 * válido, la página queda como está.
 */
export function withStyleDraft(page: PublicPage, search: URLSearchParams): PublicPage {
  const draft = search.get(STYLE_DRAFT_PARAM);
  if (draft === null) return page;
  let raw: unknown;
  try {
    raw = JSON.parse(draft);
  } catch {
    return page;
  }
  if (typeof raw !== "object" || raw === null || !("base" in raw)) return page;
  const { base } = raw;
  if (typeof base !== "string" || !isStyleBase(base)) return page;
  const settings = parseStyleSettings(base, raw);
  if (!settings.ok) return page;
  const colorMode = COLOR_MODES.find((mode) => mode === search.get("colorMode"));
  return {
    ...page,
    colorMode: colorMode ?? page.colorMode,
    customStyle: { base, ...settings.value },
  };
}

/**
 * Los ajustes que mandó el editor de estilos cuando no se pudieron guardar: lo
 * válido queda como se envió y solo lo que tiene un error vuelve a lo guardado.
 */
export function sentStyleSettings(
  base: StyleBase,
  saved: StyleSettings,
  sent: Readonly<Record<string, string>>,
): StyleSettings {
  const parsed = parseStyleSettings(base, settingsFromFields(sent));
  // Un formulario sin fondos no los borra: siguen siendo los guardados.
  const withSavedBackgrounds = (settings: StyleSettings) =>
    sent[SCOPE_FIELD] === undefined ? settingsOf({ ...saved, ...settings }) : settings;
  if (parsed.ok) return withSavedBackgrounds(parsed.value);
  const savedFields: Record<string, string> = {
    ...backgroundFields(saved),
    nameFont: saved.nameFont,
    linkShape: saved.linkShape,
    radius: String(saved.radius),
  };
  for (const mode of STYLE_MODES) {
    for (const color of STYLE_COLOR_NAMES) {
      savedFields[colorField(mode, color)] = saved.colors[mode][color];
    }
  }
  const repaired = { ...sent };
  for (const field of Object.keys(parsed.error.fields)) {
    const value = savedFields[field];
    if (value !== undefined) repaired[field] = value;
  }
  const again = parseStyleSettings(base, settingsFromFields(repaired));
  return again.ok ? withSavedBackgrounds(again.value) : saved;
}
