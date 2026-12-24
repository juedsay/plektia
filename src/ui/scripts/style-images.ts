// Las imágenes de los fondos en el editor de un estilo: elegir, cambiar o sacar la
// de cada zona, y la opcional para el modo oscuro. El formulario guarda solo ids;
// la imagen se sube al elegirla y el estilo la usa al guardar.
import type { BackgroundArea } from "@/domain/style-backgrounds";
import { BACKGROUND_AREAS, IMAGE_SLOTS, imageField, type ImageSlot } from "@/ui/view/style-draft";

export type SavedImage =
  | { readonly ok: true; readonly id: string; readonly url: string }
  | { readonly ok: false; readonly message: string };

export interface StyleImagesOptions {
  /** Valida, re-codifica y sube el archivo elegido. `keep`: las otras que usa el formulario. */
  readonly saveImage: (file: File, keep: readonly string[]) => Promise<SavedImage>;
  /** El velo con el que arranca la imagen de una zona. */
  readonly initialVeil: (area: BackgroundArea) => number;
  /** Se eligió una imagen para el modo oscuro. */
  readonly onDarkImage: () => void;
}

interface Slot {
  readonly slot: ImageSlot;
  /** El id que viaja en el formulario; vacío, sin imagen. */
  readonly value: HTMLInputElement;
  readonly thumb: HTMLImageElement;
  readonly pickText: HTMLElement;
  readonly file: HTMLInputElement;
  readonly remove: HTMLButtonElement;
  readonly error: HTMLElement;
}

function slotOf(form: HTMLFormElement, area: BackgroundArea, slot: ImageSlot): Slot {
  const name = imageField(area, slot);
  const root = form.querySelector<HTMLElement>(`[data-image-slot="${name}"]`);
  const value = root?.querySelector<HTMLInputElement>(`[name="${name}"]`);
  const thumb = root?.querySelector<HTMLImageElement>("[data-image-thumb]");
  const pickText = root?.querySelector<HTMLElement>("[data-image-pick]");
  const file = root?.querySelector<HTMLInputElement>("[data-image-file]");
  const remove = root?.querySelector<HTMLButtonElement>("[data-image-remove]");
  const error = root?.querySelector<HTMLElement>("[data-image-error]");
  if (!value || !thumb || !pickText || !file || !remove || !error) {
    throw new Error(`editor de estilos: falta ${name}`);
  }
  return { slot, value, thumb, pickText, file, remove, error };
}

/** Conecta las imágenes de todas las zonas. Devuelve cómo volver a mostrarlas (al descartar). */
export function connectStyleImages(
  form: HTMLFormElement,
  { saveImage, initialVeil, onDarkImage }: StyleImagesOptions,
): () => void {
  const status = form.querySelector<HTMLElement>("[data-image-status]");
  /** La dirección de cada imagen conocida, por su id. */
  const urls = new Map<string, string>();
  let uploading = false;

  const areas = BACKGROUND_AREAS.map((area) => {
    const [main, dark] = IMAGE_SLOTS.map((slot) => slotOf(form, area, slot));
    const options = form.querySelector<HTMLElement>(`[data-image-options="${area}"]`);
    const veil = form.querySelector<HTMLInputElement>(`[name="${imageField(area, "veil")}"]`);
    if (!main || !dark || !options || !veil) {
      throw new Error(`editor de estilos: faltan las opciones de ${area}`);
    }
    for (const { value, thumb } of [main, dark]) {
      const url = thumb.getAttribute("src");
      if (value.value && url) urls.set(value.value, url);
    }
    return { area, main, dark, options, veil };
  });

  const render = () => {
    for (const { main, dark, options } of areas) {
      options.hidden = main.value.value === "";
      for (const { value, thumb, pickText, remove } of [main, dark]) {
        const url = urls.get(value.value);
        thumb.hidden = url === undefined;
        if (url !== undefined && thumb.getAttribute("src") !== url) thumb.src = url;
        remove.hidden = value.value === "";
        pickText.textContent = value.value ? "Cambiar" : "Elegir imagen";
      }
    }
  };
  /** El formulario cambió: lo siguen el aviso, "sin guardar" y la vista previa. */
  const changed = (input: HTMLInputElement) => {
    render();
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const say = (text: string) => {
    if (status) status.textContent = text;
  };
  const showError = ({ error, file }: Slot, message: string) => {
    error.textContent = message;
    error.hidden = message === "";
    if (message) file.setAttribute("aria-invalid", "true");
    else file.removeAttribute("aria-invalid");
  };

  /** Las que usa el formulario, sin contar la que se está cambiando. */
  const idsBesides = (target: Slot) =>
    areas
      .flatMap(({ main, dark }) => [main, dark])
      .filter((slot) => slot !== target && slot.value.value !== "")
      .map((slot) => slot.value.value);

  for (const { area, main, dark, veil } of areas) {
    for (const target of [main, dark]) {
      const choose = async () => {
        const file = target.file.files?.[0];
        // Una a la vez: también frena elegir dos veces seguidas.
        if (!file || uploading) return;
        uploading = true;
        form.setAttribute("data-uploading", "");
        showError(target, "");
        say("Subiendo la imagen…");
        let result: SavedImage;
        try {
          result = await saveImage(file, idsBesides(target));
        } catch {
          result = {
            ok: false,
            message: "No pudimos subir la imagen. Revisá tu conexión y probá de nuevo.",
          };
        } finally {
          uploading = false;
          form.removeAttribute("data-uploading");
          // Vacío, elegir otra vez el mismo archivo también cuenta como un cambio.
          target.file.value = "";
        }
        if (!result.ok) {
          say("");
          showError(target, result.message);
          return;
        }
        urls.set(result.id, result.url);
        if (target === main && main.value.value === "") veil.value = String(initialVeil(area));
        target.value.value = result.id;
        say("Imagen lista. Se usa al guardar los cambios.");
        if (target === dark) onDarkImage();
        changed(target.value);
      };
      target.file.addEventListener("change", () => void choose());
      target.remove.addEventListener("click", () => {
        target.value.value = "";
        // Sin la principal, la de oscuro no tiene de qué ser la alternativa.
        if (target === main) dark.value.value = "";
        showError(target, "");
        say("Imagen sacada.");
        changed(target.value);
        target.file.focus();
      });
      target.file.disabled = false;
    }
  }
  // Guardar a mitad de una subida perdería la imagen: se espera a que termine.
  form.addEventListener(
    "submit",
    (event) => {
      if (!uploading) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      say("Esperá a que termine de subir la imagen y guardá de nuevo.");
    },
    { capture: true },
  );
  form.setAttribute("data-images-ready", "");
  render();
  return render;
}
