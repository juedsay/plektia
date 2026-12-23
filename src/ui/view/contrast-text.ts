// Cómo se cuenta el contraste de un estilo propio en el editor: lo escribe el
// servidor al cargar y el navegador en cada cambio.
import {
  AAA_RATIO,
  type ContrastIssue,
  type ContrastReport,
  contrastOver,
  type StyleColors,
} from "@/domain/style-colors";

/** "6,9:1". Se corta en vez de redondear: un 6,97 no puede decir "7,0". */
export function ratioText(ratio: number): string {
  return `${(Math.floor(ratio * 10) / 10).toFixed(1).replace(".", ",")}:1`;
}

export function issueText(issue: ContrastIssue): string {
  const measured = `Contraste ${ratioText(issue.ratio)}: para leerse bien pide ${String(AAA_RATIO)}:1.`;
  return issue.suggestion
    ? `${measured} El más cercano que cumple es ${issue.suggestion}.`
    : `${measured} Ningún tono alcanza con este fondo: probá cambiar el fondo o la superficie.`;
}

/** Si los colores de un modo se leen mal sobre un fondo, el aviso; si no, nada. */
export function backgroundWarning(colors: StyleColors, background: string): string {
  const ratio = contrastOver(colors, background);
  return ratio >= AAA_RATIO
    ? ""
    : `Contraste ${ratioText(ratio)} con tus colores: para leerse bien pide ${String(AAA_RATIO)}:1.`;
}

/** Resumen de los dos modos. Un contraste bajo avisa, no impide guardar. */
export function contrastSummary({ issues }: ContrastReport): string {
  if (issues.length === 0) return "Todos los colores se leen bien en los dos modos.";
  const colors = issues.length === 1 ? "1 color" : `${String(issues.length)} colores`;
  return `${colors} con contraste bajo. Podés guardar igual.`;
}
