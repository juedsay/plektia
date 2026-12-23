import { describe, expect, it } from "vitest";

import { STYLE_IMAGE_MAX_BYTES } from "@/domain/style-image";
import {
  AVATAR_UPLOAD_LIMIT,
  checkBodySize,
  DEFAULT_BODY_LIMIT,
  PREVIEW_IMAGE_UPLOAD_LIMIT,
  STYLE_IMAGE_UPLOAD_LIMIT,
} from "@/infrastructure/http/request-limits";

const post = (pathname: string, contentLength: string | null, search = "") =>
  checkBodySize({ method: "POST", pathname, contentLength, search });

describe("checkBodySize", () => {
  it("lo que no manda cuerpo (GET, HEAD, DELETE) pasa", () => {
    for (const method of ["GET", "HEAD", "DELETE"]) {
      expect(
        checkBodySize({
          method,
          pathname: "/_actions/links.list",
          contentLength: null,
          search: "",
        }),
      ).toEqual({ ok: true });
    }
  });

  it("un envío sin largo declarado (o con uno inválido) se rechaza con 411", () => {
    expect(post("/_actions/links.create", null)).toEqual({ ok: false, status: 411 });
    expect(post("/_actions/links.create", "-1")).toEqual({ ok: false, status: 411 });
    expect(post("/_actions/links.create", "mucho")).toEqual({ ok: false, status: 411 });
  });

  it("un envío común hasta 64 KB pasa; más, 413", () => {
    expect(post("/_actions/links.create", String(DEFAULT_BODY_LIMIT))).toEqual({ ok: true });
    expect(post("/contact", String(DEFAULT_BODY_LIMIT + 1))).toEqual({ ok: false, status: 413 });
  });

  it("la subida del avatar tiene su propio límite (256 KB), también como acción de formulario", () => {
    expect(post("/_actions/pages.setAvatar", String(AVATAR_UPLOAD_LIMIT))).toEqual({ ok: true });
    expect(post("/_actions/pages.setAvatar", String(AVATAR_UPLOAD_LIMIT + 1))).toEqual({
      ok: false,
      status: 413,
    });
    expect(post("/admin/page", String(200 * 1024), "?_action=pages.setAvatar")).toEqual({
      ok: true,
    });
    expect(post("/admin/page", String(200 * 1024))).toEqual({ ok: false, status: 413 });
  });

  it("la imagen de la vista previa tiene su propio límite (128 KB)", () => {
    const path = "/_actions/links.setPreviewImage";
    expect(post(path, String(PREVIEW_IMAGE_UPLOAD_LIMIT))).toEqual({ ok: true });
    expect(post(path, String(PREVIEW_IMAGE_UPLOAD_LIMIT + 1))).toEqual({ ok: false, status: 413 });
    // Las demás Actions de links siguen con el límite común.
    expect(post("/_actions/links.update", String(DEFAULT_BODY_LIMIT + 1))).toEqual({
      ok: false,
      status: 413,
    });
  });

  it("una imagen de fondo tiene su propio límite, en el que entran sus dos tamaños", () => {
    const path = "/_actions/styles.uploadImage";
    expect(STYLE_IMAGE_UPLOAD_LIMIT).toBeGreaterThan(
      STYLE_IMAGE_MAX_BYTES[800] + STYLE_IMAGE_MAX_BYTES[1600],
    );
    expect(post(path, String(STYLE_IMAGE_UPLOAD_LIMIT))).toEqual({ ok: true });
    expect(post(path, String(STYLE_IMAGE_UPLOAD_LIMIT + 1))).toEqual({ ok: false, status: 413 });
    // Guardar el estilo sigue con el límite común.
    expect(post("/_actions/styles.update", String(DEFAULT_BODY_LIMIT + 1))).toEqual({
      ok: false,
      status: 413,
    });
  });

  it("un archivo de 10 MB se corta sin leerlo", () => {
    expect(post("/_actions/pages.setAvatar", String(10 * 1024 * 1024))).toEqual({
      ok: false,
      status: 413,
    });
  });
});
