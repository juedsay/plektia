import type { APIRoute } from "astro";

import { styleImage } from "@/composition/runtime";

// Imagen de fondo de un estilo propio, servida desde el propio sitio
// (SPEC-style-backgrounds). Una imagen nueva es otra ruta: se cachea un año, y
// al borrarla se purga.
export const GET: APIRoute = async ({ params }) => {
  const image = await styleImage(`${params["owner"] ?? ""}/${params["file"] ?? ""}`);
  if (!image) return new Response(null, { status: 404 });
  return new Response(image.bytes, {
    headers: {
      "Content-Type": image.contentType,
      // Si alguien abre la imagen sola, no puede correr nada ni cargar nada.
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Disposition": "inline",
    },
  });
};
