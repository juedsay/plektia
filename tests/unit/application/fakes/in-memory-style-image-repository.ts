import type { WriteError } from "@/application/ports/link-repository";
import type { StyleImage, StyleImageRepository } from "@/application/ports/style-image-repository";
import { err, ok, type Result } from "@/domain/result";
import { STYLE_IMAGE_LIMITS, type StyleImageFormat } from "@/domain/style-image";

export const IMAGE_OWNER_ID = "22222222-2222-4222-8222-222222222222";

/** Imágenes de fondo en memoria. Las garantías reales (tope, uso, dueño) las prueba la base. */
export class InMemoryStyleImageRepository implements StyleImageRepository {
  images: StyleImage[] = [];
  /** Una imagen anotada "a la vez" por otro pedido (simula el doble clic simultáneo). */
  registeredByConcurrentRequest: StyleImage | null = null;

  add(id: string, change: Partial<StyleImage> = {}): StyleImage {
    const image: StyleImage = {
      id,
      ownerId: IMAGE_OWNER_ID,
      format: "webp",
      createdAt: new Date(),
      inUse: false,
      discarded: false,
      ...change,
    };
    this.images.push(image);
    return image;
  }

  listOwn(): Promise<readonly StyleImage[]> {
    return Promise.resolve([...this.images]);
  }

  register(id: string, format: StyleImageFormat): Promise<Result<StyleImage, WriteError>> {
    if (this.registeredByConcurrentRequest) {
      this.images.push(this.registeredByConcurrentRequest);
      this.registeredByConcurrentRequest = null;
    }
    if (this.images.some((image) => image.id === id)) return Promise.resolve(err("conflict"));
    if (this.images.length >= STYLE_IMAGE_LIMITS.member)
      return Promise.resolve(err("limit_reached"));
    return Promise.resolve(ok(this.add(id, { format })));
  }

  discard(id: string): Promise<boolean> {
    const image = this.images.find((candidate) => candidate.id === id);
    if (!image || image.inUse) return Promise.resolve(false);
    this.images = this.images.map((other) =>
      other === image ? { ...image, discarded: true } : other,
    );
    return Promise.resolve(true);
  }

  unregister(id: string): Promise<void> {
    this.images = this.images.filter((image) => image.id !== id || image.inUse);
    return Promise.resolve();
  }
}
