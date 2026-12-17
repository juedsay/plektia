import { useRef, useState } from "react";

import { type PreviewCandidate, reencodePreviewImage } from "@/ui/view/preview-image";

import { type EditorApi, type PreviewSuggestion, UNREACHABLE } from "./editor-api";

// "Traer vista previa" (SPEC-link-form, 7c): solo cuando el dueño lo pide.
// Propone el título y la descripción del artículo y, si tiene imagen, la trae,
// la re-codifica acá y la ofrece. No guarda nada por sí solo. Si la URL cambia
// mientras se espera, la respuesta es de otro artículo y se descarta.
interface Props {
  readonly api: EditorApi;
  readonly url: string;
  readonly onSuggestion: (suggestion: PreviewSuggestion) => void;
  /** La imagen ya re-codificada, lista para mostrar y guardar. */
  readonly onImage?: (candidate: PreviewCandidate) => void;
  /** Para el nombre accesible cuando hay varios en pantalla ("de Mi nota"). */
  readonly label?: string;
}

const URL_CHANGED = "La dirección cambió: volvé a traer la vista previa.";

export function PreviewButton({ api, url, onSuggestion, onImage, label }: Props) {
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<{ text: string; failed: boolean } | null>(null);
  // La URL de ahora, para comparar cuando vuelve la respuesta.
  const currentUrl = useRef(url);
  currentUrl.current = url;

  const bring = async () => {
    if (loading) return;
    setLoading(true);
    setStatus(null);
    const requested = url.trim();
    const stillCurrent = () => currentUrl.current.trim() === requested;
    const result = await api.fetchPreview(requested).catch(() => UNREACHABLE);
    if (!stillCurrent()) {
      setLoading(false);
      setStatus({ text: URL_CHANGED, failed: true });
      return;
    }
    if (!result.ok) {
      setLoading(false);
      setStatus({ text: result.message, failed: true });
      return;
    }
    // Primero se trae todo y recién al final se aplica: en la edición de un link,
    // aplicar la sugerencia ya la guarda, así que no puede salir antes de saber
    // si la URL sigue siendo la misma.
    const image = onImage && result.value.imageUrl ? await bringImage(result.value.imageUrl) : null;
    setLoading(false);
    if (!stillCurrent()) {
      setStatus({ text: URL_CHANGED, failed: true });
      return;
    }
    onSuggestion(result.value);
    if (image) onImage?.(image);
    setStatus({
      text:
        image === false
          ? "Listo: revisá el título y la descripción. La imagen no se pudo usar."
          : image
            ? "Listo: revisá el título, la descripción y la imagen."
            : "Listo: revisá el título y la descripción.",
      failed: false,
    });
  };

  /** La imagen ya re-codificada, o `false` si no se pudo usar. No la ofrece: eso lo hace `bring`. */
  const bringImage = async (imageUrl: string): Promise<PreviewCandidate | false> => {
    const image = await api.fetchPreviewImage(imageUrl).catch(() => UNREACHABLE);
    if (!image.ok) return false;
    return (await reencodePreviewImage(image.value.dataUrl)) ?? false;
  };

  return (
    <div className="preview-fetch">
      <button
        type="button"
        className="button is-quiet"
        disabled={loading || url.trim() === ""}
        aria-label={label ? `Traer vista previa de ${label}` : undefined}
        onClick={() => void bring()}
      >
        {loading ? "Trayendo…" : "Traer vista previa"}
      </button>
      <p className={status?.failed ? "field-error" : "field-hint"} role="status">
        {status?.text ?? ""}
      </p>
    </div>
  );
}
