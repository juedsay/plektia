import type { Theme, ThemeFamily } from "@/domain/theme";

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
