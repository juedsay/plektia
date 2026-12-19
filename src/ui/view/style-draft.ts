// El formulario del editor de estilos (/admin/estilos/{id}): cómo se llaman sus
// campos, qué estilo forman y la URL de la vista previa con los cambios sin
// guardar. Lo usan el servidor y el navegador; validar es del dominio.
import { readHex, type StyleColorName, type StyleMode } from "@/domain/style-colors";

/** Campo de la URL de la vista previa con un estilo sin guardar, como JSON. */
export const STYLE_DRAFT_PARAM = "customStyle";

const STYLE_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/**
 * En Página, "Estilo" es un solo grupo de opciones (funciona sin JavaScript): el
 * valor es una variante o el id de un estilo propio. Devuelve ese id, o `null`.
 */
export function customStyleIdOf(chosen: string | null | undefined): string | null {
  return chosen && STYLE_ID.test(chosen) ? chosen : null;
}

/** El mismo nombre que usa la validación para su error. */
export function colorField(mode: StyleMode, color: StyleColorName): string {
  return `colors.${mode}.${color}`;
}

/** Los ajustes que manda el formulario, con la forma del estilo y sin validar. */
export function settingsFromFields(fields: Readonly<Record<string, string>>) {
  const colorOf = (mode: StyleMode, color: StyleColorName) => {
    const written = fields[colorField(mode, color)];
    return written === undefined ? undefined : (readHex(written) ?? written);
  };
  const colorsOf = (mode: StyleMode) => ({
    bg: colorOf(mode, "bg"),
    surface: colorOf(mode, "surface"),
    fg: colorOf(mode, "fg"),
    accent: colorOf(mode, "accent"),
    live: colorOf(mode, "live"),
  });
  const radius = fields["radius"]?.trim();
  return {
    colors: { dark: colorsOf("dark"), light: colorsOf("light") },
    nameFont: fields["nameFont"],
    linkShape: fields["linkShape"],
    radius: radius ? Number(radius) : undefined,
  };
}

/** La vista previa con un estilo sin guardar, en el modo que se está editando. */
export function stylePreviewUrl(base: string, settings: object, mode: StyleMode): string {
  const search = new URLSearchParams({
    colorMode: mode,
    [STYLE_DRAFT_PARAM]: JSON.stringify({ base, ...settings }),
  });
  return `/admin/vista-previa?${search.toString()}`;
}
