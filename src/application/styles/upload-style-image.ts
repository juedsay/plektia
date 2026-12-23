import type { StyleImage } from "@/application/ports/style-image-repository";
import { requestIdOf } from "@/application/shared/request-id";
import type { UseCaseResult } from "@/application/shared/use-case";
import { removeImage, type StyleImageDeps } from "@/application/styles/remove-unused-images";
import { invalidInput } from "@/domain/errors";
import { err, ok } from "@/domain/result";
import {
  inspectStyleImagePair,
  STYLE_IMAGE_MAX_BYTES,
  STYLE_IMAGE_SIZES,
  styleImageErrorMessage,
  styleImagePath,
  type StyleImageSize,
} from "@/domain/style-image";

/** Un archivo subido: el peso se mira antes de leerlo. */
interface UploadedFile {
  readonly size: number;
  bytes(): Promise<Uint8Array>;
}

/**
 * Cuánto se guarda una imagen que ningún estilo usa: el tiempo para terminar de
 * editar uno sin guardarlo.
 */
const ABANDONED_AFTER_MS = 24 * 60 * 60 * 1000;

const FULL =
  "Ya usás todas las imágenes de tu cuenta. Sacá una de un estilo, guardá los cambios y probá de nuevo.";

/** Los ids de `keep`. Solo se comparan con los de la cuenta: no hace falta validarlos. */
function keptIdsOf(raw: unknown): ReadonlySet<string> {
  const keep = typeof raw === "object" && raw !== null && "keep" in raw ? raw.keep : "";
  return new Set(typeof keep === "string" ? keep.toLowerCase().split(",") : []);
}

const rejected = (message: string) => err(invalidInput({ image: message }));

/**
 * `{ id, keep? }` y los dos tamaños: guarda una imagen de fondo en la cuenta. Los vuelve
 * a validar con sus bytes, y el nombre de los archivos lo elige Plektia. El `id`
 * lo genera el panel: un doble clic o un reintento llega con el mismo y no crea
 * otra. De paso borra las que se subieron hace más de un día y no usa nadie, y las
 * que quedaron a medio borrar.
 *
 * Con la cuenta llena, le deja su lugar la más vieja que no usa ningún estilo: así
 * probar varias antes de guardar no gasta el tope. `keep` son los ids (separados
 * por comas) que el editor tiene elegidos y todavía no guardó: esos no se tocan.
 */
export function uploadStyleImage(deps: StyleImageDeps & { readonly now?: () => Date }) {
  const { images, files, now = () => new Date() } = deps;

  return async (
    raw: unknown,
    uploaded: Readonly<Record<StyleImageSize, UploadedFile>> | null,
  ): UseCaseResult<StyleImage> => {
    const requestId = requestIdOf(raw);
    if (!requestId.ok) return requestId;
    const id = requestId.value?.toLowerCase();
    if (id === undefined) return err(invalidInput({ id: "Falta el identificador del pedido." }));
    if (!uploaded) return rejected("Elegí una imagen.");

    // Un archivo gigante se rechaza sin leerlo.
    if (STYLE_IMAGE_SIZES.some((size) => uploaded[size].size > STYLE_IMAGE_MAX_BYTES[size])) {
      return rejected(styleImageErrorMessage("too_large"));
    }
    const [small, large] = await Promise.all([uploaded[800].bytes(), uploaded[1600].bytes()]);
    const contents: Readonly<Record<StyleImageSize, Uint8Array>> = { 800: small, 1600: large };
    const format = inspectStyleImagePair(contents);
    if (!format.ok) return rejected(styleImageErrorMessage(format.error));

    const own = await images.listOwn();
    let image = own.find((candidate) => candidate.id === id && !candidate.discarded);
    const isNew = image === undefined;
    if (!image) {
      const isAbandoned = ({ inUse, discarded, createdAt }: StyleImage) =>
        discarded || (!inUse && now().getTime() - createdAt.getTime() > ABANDONED_AFTER_MS);
      const abandoned = own.filter(isAbandoned);
      await Promise.all(abandoned.map((candidate) => removeImage(deps, candidate)));

      let registered = await images.register(id, format.value);
      if (!registered.ok && registered.error === "limit_reached") {
        const kept = keptIdsOf(raw);
        const [oldest] = own
          .filter((other) => !other.inUse && !isAbandoned(other) && !kept.has(other.id))
          .sort((one, other) => one.createdAt.getTime() - other.createdAt.getTime());
        if (!oldest) return rejected(FULL);
        await removeImage(deps, oldest);
        registered = await images.register(id, format.value);
        if (!registered.ok && registered.error === "limit_reached") return rejected(FULL);
      }
      if (registered.ok) image = registered.value;
      else {
        // Dos envíos simultáneos: el otro la anotó primero con este mismo id.
        image = (await images.listOwn()).find((candidate) => candidate.id === id);
        if (!image) return registered;
      }
    }
    // El mismo id con otra imagen: queda la que estaba.
    if (image.format !== format.value) return ok(image);

    // También si ya estaba anotada: el primer envío pudo cortarse a la mitad.
    const target = image;
    const uploads = await Promise.all(
      STYLE_IMAGE_SIZES.map((size) =>
        files.upload(styleImagePath(target.ownerId, target, size), contents[size]),
      ),
    );
    if (uploads.some((upload) => !upload.ok && upload.error !== "already_exists")) {
      if (isNew) await removeImage(deps, target);
      return rejected("No pudimos guardar la imagen. Probá de nuevo.");
    }
    return ok(target);
  };
}
