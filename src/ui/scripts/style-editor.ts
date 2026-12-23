// Editor de un estilo propio (/admin/estilos/{id}). Sin JavaScript es un
// formulario con los colores en texto y los avisos de contraste de lo guardado.
// Con JavaScript:
// - cada color suma la paleta del navegador, unida a su campo de texto;
// - el aviso de contraste se actualiza mientras se elige, y "Usar…" pone el tono
//   más cercano que cumple;
// - la vista previa muestra el modo (oscuro o claro) que se está editando;
// - cada fondo propio tiene su paleta y su aviso, y al cambiarlo la vista previa
//   pasa a su modo;
// - las imágenes de fondo se suben al elegirlas (style-images.ts).
import {
  contrastReport,
  minimumVeil,
  readHex,
  STYLE_COLOR_NAMES,
  STYLE_MODES,
  type StyleColorName,
  type StyleMode,
} from "@/domain/style-colors";
import { areaOf, type BackgroundArea } from "@/domain/style-backgrounds";
import { connectDraftPreview } from "@/ui/scripts/draft-preview";
import { connectStyleImages, type SavedImage } from "@/ui/scripts/style-images";
import {
  backgroundWarning,
  contrastSummary,
  imageWarning,
  issueText,
} from "@/ui/view/contrast-text";
import {
  BACKGROUND_AREAS,
  backgroundField,
  backgroundsFromFields,
  colorField,
  imageField,
  isAreaInUse,
  settingsFromFields,
  stylePreviewUrl,
} from "@/ui/view/style-draft";

interface ColorControl {
  readonly text: HTMLInputElement;
  readonly picker: HTMLInputElement;
  readonly warning: HTMLElement;
  readonly warningText: HTMLElement;
  readonly fix: HTMLButtonElement;
  /** El último color bien escrito: mientras se escribe otro, el contraste usa este. */
  valid: string;
}

function controlOf(form: HTMLFormElement, mode: StyleMode, color: StyleColorName): ColorControl {
  const root = form.querySelector(`[data-style-color="${mode}.${color}"]`);
  const text = root?.querySelector<HTMLInputElement>(`[name="${colorField(mode, color)}"]`);
  const picker = root?.querySelector<HTMLInputElement>("[data-color-picker]");
  const warning = root?.querySelector<HTMLElement>("[data-contrast]");
  const warningText = warning?.querySelector<HTMLElement>("[data-contrast-text]");
  const fix = warning?.querySelector<HTMLButtonElement>("[data-contrast-fix]");
  if (!text || !picker || !warning || !warningText || !fix) {
    throw new Error(`editor de estilos: falta el color ${mode}.${color}`);
  }
  return { text, picker, warning, warningText, fix, valid: picker.defaultValue };
}

interface BackgroundControl {
  readonly name: string;
  readonly area: BackgroundArea;
  readonly mode: StyleMode;
  readonly text: HTMLInputElement;
  readonly picker: HTMLInputElement;
  readonly warning: HTMLElement;
  valid: string;
  /** Si su zona está elegida; las otras no se muestran ni cuentan. */
  readonly inUse: (fields: Readonly<Record<string, string>>) => boolean;
}

function backgroundControls(form: HTMLFormElement): readonly BackgroundControl[] {
  return BACKGROUND_AREAS.flatMap((area) =>
    STYLE_MODES.map((mode) => {
      const name = backgroundField(area, mode);
      const root = form.querySelector(`[data-background-color="${name}"]`);
      const text = root?.querySelector<HTMLInputElement>(`[name="${name}"]`);
      const picker = root?.querySelector<HTMLInputElement>("[data-color-picker]");
      const warning = root?.querySelector<HTMLElement>("[data-background-warning]");
      if (!text || !picker || !warning) throw new Error(`editor de estilos: falta ${name}`);
      const inUse = (fields: Readonly<Record<string, string>>) => isAreaInUse(area, fields);
      return { name, area, mode, text, picker, warning, valid: picker.defaultValue, inUse };
    }),
  );
}

function fieldsOf(form: HTMLFormElement): Record<string, string> {
  return Object.fromEntries(
    [...new FormData(form)].filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

interface VeilControl {
  readonly area: BackgroundArea;
  readonly range: HTMLInputElement;
  readonly value: HTMLElement;
  readonly warning: HTMLElement;
}

function veilControls(form: HTMLFormElement): readonly VeilControl[] {
  return BACKGROUND_AREAS.map((area) => {
    const range = form.querySelector<HTMLInputElement>(`[name="${imageField(area, "veil")}"]`);
    const root = range?.closest("[data-image-options]");
    const value = root?.querySelector<HTMLElement>("[data-veil-value]");
    const warning = root?.querySelector<HTMLElement>("[data-veil-warning]");
    if (!range || !value || !warning)
      throw new Error(`editor de estilos: falta el velo de ${area}`);
    return { area, range, value, warning };
  });
}

interface Options {
  /** Guarda una imagen de fondo elegida (la parte que habla con el servidor). */
  readonly saveImage: (file: File, keep: readonly string[]) => Promise<SavedImage>;
  /** Carga la URL en el marco (en los tests, se registra). */
  readonly load?: (frame: HTMLIFrameElement, url: string) => void;
}

export function connectStyleEditor(
  form: HTMLFormElement,
  frame: HTMLIFrameElement | null,
  options: Options,
): void {
  const controlsOf = (mode: StyleMode) => ({
    bg: controlOf(form, mode, "bg"),
    surface: controlOf(form, mode, "surface"),
    fg: controlOf(form, mode, "fg"),
    accent: controlOf(form, mode, "accent"),
    live: controlOf(form, mode, "live"),
  });
  const controls = { dark: controlsOf("dark"), light: controlsOf("light") };
  const all = STYLE_MODES.flatMap((mode) => STYLE_COLOR_NAMES.map((name) => controls[mode][name]));
  const backgrounds = backgroundControls(form);
  const veils = veilControls(form);

  const summary = form.querySelector<HTMLElement>("[data-contrast-summary]");
  const radius = form.querySelector<HTMLInputElement>('[name="radius"]');
  const radiusValue = form.querySelector<HTMLElement>("[data-radius-value]");
  const tabs = new Map(
    STYLE_MODES.map((mode) => [
      mode,
      form.querySelector<HTMLButtonElement>(`[data-mode-tab="${mode}"]`),
    ]),
  );
  const editedMode = (): StyleMode =>
    tabs.get("light")?.getAttribute("aria-selected") === "true" ? "light" : "dark";

  /** Los últimos colores bien escritos. */
  const currentColors = () => {
    const colorsOf = (mode: StyleMode) => ({
      bg: controls[mode].bg.valid,
      surface: controls[mode].surface.valid,
      fg: controls[mode].fg.valid,
      accent: controls[mode].accent.valid,
      live: controls[mode].live.valid,
    });
    return { dark: colorsOf("dark"), light: colorsOf("light") };
  };
  /** Los fondos del formulario, con los últimos colores bien escritos. */
  const currentBackgrounds = () => {
    const validColors = Object.fromEntries(backgrounds.map(({ name, valid }) => [name, valid]));
    return backgroundsFromFields({ ...fieldsOf(form), ...validColors }) ?? undefined;
  };

  const update = () => {
    for (const control of [...all, ...backgrounds]) {
      const color = readHex(control.text.value);
      if (color === null) continue;
      control.valid = color;
      control.picker.value = color;
    }
    const colors = currentColors();
    const shownBackgrounds = currentBackgrounds();
    for (const { mode, valid, warning } of backgrounds) {
      const text = backgroundWarning(colors[mode], valid);
      warning.hidden = text === "";
      warning.textContent = text;
    }
    for (const { area, range, value, warning } of veils) {
      value.textContent = `${range.value} %`;
      const text = imageWarning(colors, areaOf(shownBackgrounds, area));
      warning.hidden = text === "";
      if (warning.textContent !== text) warning.textContent = text;
    }
    const report = contrastReport(colors, shownBackgrounds);
    for (const mode of STYLE_MODES) {
      const issues = report.issues.filter((issue) => issue.mode === mode);
      for (const name of STYLE_COLOR_NAMES) {
        const { warning, warningText, fix } = controls[mode][name];
        const issue = issues.find((candidate) => candidate.color === name);
        warning.hidden = !issue;
        warningText.textContent = issue ? issueText(issue) : "";
        fix.hidden = !issue?.suggestion;
        fix.value = issue?.suggestion ?? "";
      }
      const mark = tabs.get(mode)?.querySelector<HTMLElement>("[data-mode-issues]");
      if (mark) mark.hidden = issues.length === 0;
    }
    const text = contrastSummary(report);
    // Solo si cambió: es una región viva y se anuncia.
    if (summary && summary.textContent !== text) summary.textContent = text;
    if (radius && radiusValue) radiusValue.textContent = `${radius.value} px`;
  };

  const changeColor = ({ text }: Pick<ColorControl, "text">, color: string) => {
    text.value = color;
    text.dispatchEvent(new Event("input", { bubbles: true }));
  };
  for (const control of all) {
    control.picker.hidden = false;
    control.picker.addEventListener("input", () => {
      changeColor(control, control.picker.value);
    });
    control.fix.addEventListener("click", () => {
      changeColor(control, control.fix.value);
      // El botón se oculta al quedar bien: el foco pasa al color que cambió.
      control.text.focus();
    });
  }
  for (const control of backgrounds) {
    control.picker.hidden = false;
    control.picker.addEventListener("input", () => {
      changeColor(control, control.picker.value);
    });
    control.text.addEventListener("input", () => {
      if (editedMode() !== control.mode) tabs.get(control.mode)?.click();
    });
  }
  const showImages = connectStyleImages(form, {
    saveImage: options.saveImage,
    initialVeil: (area) =>
      minimumVeil(currentColors(), areaOf(currentBackgrounds(), area)?.color ?? null),
    onDarkImage: () => {
      if (editedMode() !== "dark") tabs.get("dark")?.click();
    },
  });
  form.addEventListener("input", update);
  // `reset` corre antes de que el formulario vuelva a sus valores.
  form.addEventListener("reset", () => {
    setTimeout(() => {
      showImages();
      update();
    }, 0);
  });
  update();

  // Si el guardado falló por un color del modo claro, se abre esa pestaña.
  const firstError = form.querySelector('[data-color-picker] ~ [aria-invalid="true"]');
  if (firstError?.getAttribute("name")?.includes(".light")) tabs.get("light")?.click();

  if (!frame) return;
  const base = form.dataset["base"] ?? "";
  const refresh = connectDraftPreview(form, frame, {
    ...(options.load ? { load: options.load } : {}),
    urlOf: () => {
      const fields = fieldsOf(form);
      const shown = [...all, ...backgrounds.filter((control) => control.inUse(fields))];
      if (shown.some((control) => readHex(control.text.value) === null)) return null;
      return stylePreviewUrl(base, settingsFromFields(fields), editedMode());
    },
  });
  // Las pestañas las maneja live-preview.ts: acá solo se sigue al modo elegido.
  const modeChange = new MutationObserver(refresh);
  const darkTab = tabs.get("dark");
  if (darkTab) {
    modeChange.observe(darkTab, { attributes: true, attributeFilter: ["aria-selected"] });
  }
}
