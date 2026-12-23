// Exportar un <canvas> a un archivo que el servidor acepte. Lo usan el avatar, la
// vista previa de un artículo y los fondos: dibujar la imagen en un canvas ya
// descartó metadatos, animaciones y cualquier contenido escondido en el archivo.

export interface EncodedCanvas {
  readonly blob: Blob;
  readonly type: "image/webp" | "image/jpeg";
  readonly quality: number;
}

/** Un <canvas> a un archivo del tipo pedido (o `null` si el navegador no puede). */
function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob(resolve, type, quality);
  });
}

/**
 * WebP si el navegador sabe generarlo; si no (Safari devuelve PNG), JPEG. Prueba
 * las calidades, de mejor a peor, hasta que el archivo entre en `maxBytes`.
 */
export async function encodeCanvas(
  canvas: HTMLCanvasElement,
  maxBytes: number,
  qualities: readonly number[],
): Promise<EncodedCanvas | null> {
  let type: EncodedCanvas["type"] = "image/webp";
  for (const quality of qualities) {
    let blob = await toBlob(canvas, type, quality);
    if (type === "image/webp" && blob?.type !== "image/webp") {
      type = "image/jpeg";
      blob = await toBlob(canvas, type, quality);
    }
    if (blob?.type === type && blob.size <= maxBytes) return { blob, type, quality };
  }
  return null;
}
