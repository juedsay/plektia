import type { LinkShape, NameFont } from "@/domain/page";
import type { StyleBase, Theme, ThemeFamily } from "@/domain/theme";

// Cómo se llaman en el panel las variantes y sus familias (Página y Estilos).
interface NameAndHint {
  readonly name: string;
  readonly hint: string;
}

export const FAMILY_NAMES: Readonly<Record<ThemeFamily, NameAndHint>> = {
  tecnico: { name: "Técnico", hint: "La patchera de Plektia." },
  cercano: { name: "Cercano", hint: "Para creadores personales, artistas y comunidades." },
  energico: { name: "Enérgico", hint: "Para streamers y gamers." },
  editorial: { name: "Editorial", hint: "Para quienes escriben." },
};

export const THEME_NAMES: Readonly<Record<Theme, NameAndHint>> = {
  tecnico: { name: "Patchera", hint: "Jacks unidos por un hilo." },
  punto: { name: "Punto", hint: "Hileras de lana y retazos cosidos." },
  cassette: { name: "Lado A / B", hint: "Carátula de cassette escrita a mano." },
  corcho: { name: "Corcho", hint: "Notas clavadas y un hilo rojo." },
  subte: { name: "Subte", hint: "Secciones como líneas, links como estaciones." },
  pedalera: { name: "Pedalera", hint: "Pedales con LED y cable de patch." },
  bitmap: { name: "Bitmap", hint: "Títulos pixelados a escala póster." },
  lomo: { name: "Lomo cosido", hint: "Un libro con cuadernillos cosidos." },
  manual: { name: "Manual", hint: "Separadores y pestañas de color." },
  sumario: { name: "Sumario", hint: "El índice de una revista." },
};

/** De dónde sale un estilo propio, como se lee en sus fichas. */
export function baseLabel(base: StyleBase): string {
  return base === "liso" ? "Desde cero" : `Base: ${THEME_NAMES[base].name}`;
}

export const FONT_NAMES: Readonly<Record<NameFont, NameAndHint>> = {
  bricolage: { name: "Bricolage", hint: "La de Plektia: moderna y con carácter." },
  fraunces: { name: "Fraunces", hint: "Con serif, editorial." },
  nunito: { name: "Nunito", hint: "Redondeada y amable." },
  space_mono: { name: "Space Mono", hint: "Monoespaciada, técnica." },
};

export const SHAPE_NAMES: Readonly<Record<LinkShape, NameAndHint>> = {
  rows: { name: "Filas", hint: "Separados por una línea, como hasta ahora." },
  cards: { name: "Tarjetas", hint: "Cada link en su recuadro." },
  pills: { name: "Pastillas", hint: "Cada link en una cápsula redondeada." },
};
