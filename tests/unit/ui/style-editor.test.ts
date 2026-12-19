// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PublicPage } from "@/application/ports/public-page-reader";
import { startingStyle } from "@/domain/custom-style";
import { contrastReport, readHex, STYLE_COLOR_NAMES, STYLE_MODES } from "@/domain/style-colors";
import { DRAFT_DELAY_MS } from "@/ui/scripts/draft-preview";
import { connectStyleEditor } from "@/ui/scripts/style-editor";
import { connectUnsavedChanges } from "@/ui/scripts/unsaved-changes";
import { contrastSummary, issueText, ratioText } from "@/ui/view/contrast-text";
import { sentStyleSettings, withStyleDraft } from "@/ui/view/page-draft";
import { colorField, settingsFromFields, stylePreviewUrl } from "@/ui/view/style-draft";

const { colors, nameFont, linkShape, radius } = startingStyle("punto", "Mi lana");
const SETTINGS = { colors, nameFont, linkShape, radius };

const PAGE: PublicPage = {
  handle: "juedsay",
  displayName: "Julián",
  showHandle: true,
  bio: "Hola",
  avatarPath: null,
  theme: "tecnico",
  colorMode: "auto",
  accent: "hueso",
  linkShape: "rows",
  nameFont: "bricolage",
  customStyle: null,
  sections: [],
  unsectionedLinks: [],
};

const searchOf = (url: string) => new URL(url, "https://plektia.test").searchParams;

describe("readHex", () => {
  it.each([
    ["#1F1813", "#1f1813"],
    [" 1f1813 ", "#1f1813"],
    ["#1f181", null],
    ["#1f1813;", null],
    ["red", null],
    ["", null],
  ])("%s → %s", (written, expected) => {
    expect(readHex(written)).toBe(expected);
  });
});

describe("textos de contraste", () => {
  it("corta el decimal en vez de redondear", () => {
    expect(ratioText(6.97)).toBe("6,9:1");
  });

  it("ofrece el tono que cumple, o dice que hay que cambiar el fondo", () => {
    const issue = { mode: "dark", color: "fg", failing: [], ratio: 4.21 } as const;
    expect(issueText({ ...issue, suggestion: "#f0f0f0" })).toContain("#f0f0f0");
    expect(issueText({ ...issue, suggestion: null })).toContain("probá cambiar el fondo");
  });

  it("resume cuántos colores avisan", () => {
    expect(contrastSummary(contrastReport(colors))).toContain("se leen bien");
    const low = contrastReport({ ...colors, dark: { ...colors.dark, accent: "#555555" } });
    expect(contrastSummary(low)).toBe("1 color con contraste bajo. Podés guardar igual.");
  });
});

describe("withStyleDraft", () => {
  it("sin estilo en la URL, la página queda igual", () => {
    expect(withStyleDraft(PAGE, new URLSearchParams())).toBe(PAGE);
  });

  it("aplica el estilo sin guardar, en el modo que se edita", () => {
    const shown = withStyleDraft(PAGE, searchOf(stylePreviewUrl("punto", SETTINGS, "light")));
    expect(shown).toMatchObject({
      displayName: "Julián",
      colorMode: "light",
      customStyle: { base: "punto", ...SETTINGS },
    });
  });

  it.each([
    "{",
    "null",
    "[]",
    JSON.stringify({ base: "no-existe", ...SETTINGS }),
    JSON.stringify({ base: "punto", ...SETTINGS, radius: 99 }),
    JSON.stringify({
      base: "punto",
      ...SETTINGS,
      colors: { ...colors, dark: { ...colors.dark, bg: "red}</style><script>" } },
    }),
  ])("ignora un estilo inválido: %s", (customStyle) => {
    expect(withStyleDraft(PAGE, new URLSearchParams({ customStyle }))).toBe(PAGE);
  });
});

describe("settingsFromFields", () => {
  it("un redondeo vacío no vale 0", () => {
    expect(settingsFromFields({ radius: "" }).radius).toBeUndefined();
    expect(settingsFromFields({ radius: "0" }).radius).toBe(0);
  });
});

describe("sentStyleSettings", () => {
  const sent = (changes: Record<string, string>) => ({
    ...Object.fromEntries(
      STYLE_MODES.flatMap((mode) =>
        STYLE_COLOR_NAMES.map((color) => [colorField(mode, color), colors[mode][color]]),
      ),
    ),
    nameFont: "fraunces",
    linkShape: "pills",
    radius: "20",
    ...changes,
  });
  const CHANGED = { nameFont: "fraunces", linkShape: "pills", radius: 20 };

  it("un color mal escrito no pierde los demás cambios", () => {
    const fields = sent({ "colors.dark.bg": "marrón", "colors.light.fg": "#101010" });
    expect(sentStyleSettings("punto", SETTINGS, fields)).toEqual({
      ...CHANGED,
      colors: { ...colors, light: { ...colors.light, fg: "#101010" } },
    });
  });

  it("un redondeo fuera de rango vuelve al guardado, y lo demás queda", () => {
    expect(sentStyleSettings("punto", SETTINGS, sent({ radius: "999" }))).toEqual({
      ...CHANGED,
      colors,
      radius,
    });
  });

  it("sin nada de lo esperado, lo guardado", () => {
    expect(sentStyleSettings("punto", SETTINGS, {})).toEqual(SETTINGS);
  });
});

function setup() {
  const colorFields = STYLE_MODES.map(
    (mode) =>
      `<div>${STYLE_COLOR_NAMES.map(
        (color) => `
        <div data-style-color="${mode}.${color}">
          <input type="color" value="${colors[mode][color]}" data-color-picker hidden />
          <input name="${colorField(mode, color)}" value="${colors[mode][color]}" />
          <div data-contrast hidden>
            <p data-contrast-text></p><button type="button" data-contrast-fix hidden></button>
          </div>
        </div>`,
      ).join("")}</div>`,
  ).join("");
  document.body.innerHTML = `
    <form data-base="punto">
      <p data-contrast-summary></p>
      <button type="button" data-mode-tab="dark" aria-selected="true"><i data-mode-issues></i></button>
      <button type="button" data-mode-tab="light" aria-selected="false"><i data-mode-issues></i></button>
      ${colorFields}
      <input name="nameFont" value="${nameFont}" /><input name="linkShape" value="${linkShape}" />
      <input type="range" name="radius" min="0" max="24" value="12" /><output data-radius-value></output>
      <p data-unsaved-status></p><button type="button" data-discard hidden></button>
    </form><iframe></iframe>`;
  const form = document.querySelector("form");
  const frame = document.querySelector("iframe");
  if (!form || !frame) throw new Error("falta el formulario o el marco");
  const load = vi.fn<(frame: HTMLIFrameElement, url: string) => void>();
  connectUnsavedChanges(form);
  connectStyleEditor(form, frame, { load });
  const find = (selector: string): HTMLElement => {
    const found = form.querySelector<HTMLElement>(selector);
    if (!found) throw new Error(`falta ${selector}`);
    return found;
  };
  const input = (selector: string): HTMLInputElement => {
    const found = find(selector);
    if (!(found instanceof HTMLInputElement)) throw new Error(`${selector} no es un campo`);
    return found;
  };
  const text = input('[name="colors.dark.fg"]');
  const root = '[data-style-color="dark.fg"]';
  const write = (value: string) => {
    text.value = value;
    text.dispatchEvent(new Event("input", { bubbles: true }));
  };
  return {
    form,
    load,
    find,
    text,
    write,
    picker: input(`${root} [data-color-picker]`),
    warning: find(`${root} [data-contrast]`),
    fix: find(`${root} [data-contrast-fix]`),
    lastStyle: () => withStyleDraft(PAGE, searchOf(String(load.mock.lastCall?.[1]))).customStyle,
  };
}

describe("connectStyleEditor", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("la paleta y el texto van juntos, en los dos sentidos", () => {
    const { picker, text, write, form } = setup();
    expect(picker.hidden).toBe(false);
    write("ABCDEF");
    expect(picker.value).toBe("#abcdef");
    picker.value = "#ffffff";
    picker.dispatchEvent(new Event("input", { bubbles: true }));
    expect(text.value).toBe("#ffffff");
    expect(form.hasAttribute("data-dirty")).toBe(true);
  });

  it("avisa el contraste bajo y lo arregla con un clic", () => {
    const { write, warning, fix, find, text } = setup();
    expect(warning.hidden).toBe(true);
    write("#777777");
    expect(warning.hidden).toBe(false);
    expect(warning.textContent).toContain("pide 7:1");
    expect(find('[data-mode-tab="dark"] [data-mode-issues]').hidden).toBe(false);
    expect(find('[data-mode-tab="light"] [data-mode-issues]').hidden).toBe(true);

    fix.click();
    expect(warning.hidden).toBe(true);
    expect(text.value).not.toBe("#777777");
    expect(document.activeElement).toBe(text);
    expect(find("[data-contrast-summary]").textContent).toContain("se leen bien");
  });

  it("cada cambio se ve en la vista previa; un color a medio escribir, no", () => {
    const { write, load, lastStyle } = setup();
    write("#ffff");
    vi.advanceTimersByTime(DRAFT_DELAY_MS);
    expect(load).not.toHaveBeenCalled();
    write("#ffffff");
    vi.advanceTimersByTime(DRAFT_DELAY_MS);
    expect(load).toHaveBeenCalledOnce();
    expect(lastStyle()?.colors.dark.fg).toBe("#ffffff");
  });

  it("al pasar a Claro, la vista previa pasa a claro", async () => {
    const { find, load } = setup();
    find('[data-mode-tab="light"]').setAttribute("aria-selected", "true");
    find('[data-mode-tab="dark"]').setAttribute("aria-selected", "false");
    await Promise.resolve();
    vi.advanceTimersByTime(DRAFT_DELAY_MS);
    expect(searchOf(String(load.mock.lastCall?.[1])).get("colorMode")).toBe("light");
  });

  it("Descartar vuelve los colores, la paleta y los avisos a lo guardado", () => {
    const { write, warning, picker, text, find } = setup();
    write("#777777");
    find("[data-discard]").click();
    vi.runAllTimers();
    expect(text.value).toBe(colors.dark.fg);
    expect(picker.value).toBe(colors.dark.fg);
    expect(warning.hidden).toBe(true);
  });
});
