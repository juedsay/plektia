import { describe, expect, it } from "vitest";

import {
  inspectStyleImage,
  inspectStyleImagePair,
  parseStyleImagePath,
  STYLE_IMAGE_MAX_BYTES,
  STYLE_IMAGE_SIZES,
  styleImagePath,
} from "@/domain/style-image";

import { EXIF_SEGMENT, jpeg, PNG_SIGNATURE, SVG_WITH_SCRIPT, webp } from "../../support/webp";

const OWNER = "22222222-2222-4222-8222-222222222222";
const ID = "1a9e0000-0000-4000-8000-000000000001";
const pair = (small: Uint8Array, large: Uint8Array) =>
  inspectStyleImagePair({ 800: small, 1600: large });

describe("inspectStyleImage", () => {
  it.each(STYLE_IMAGE_SIZES)(
    "acepta hasta %i px de lado mayor, en cualquier proporción",
    (size) => {
      expect(inspectStyleImage(webp({ width: size, height: 300 }), size).ok).toBe(true);
      expect(inspectStyleImage(jpeg({ width: 300, height: size }), size).ok).toBe(true);
      expect(inspectStyleImage(webp({ width: size + 1, height: 300 }), size)).toEqual({
        ok: false,
        error: "wrong_dimensions",
      });
    },
  );

  it.each(STYLE_IMAGE_SIZES)("cada tamaño tiene su peso máximo (%i px)", (size) => {
    const heaviest = STYLE_IMAGE_MAX_BYTES[size];
    const image = { width: size, height: size };
    expect(inspectStyleImage(webp({ ...image, totalBytes: heaviest }), size).ok).toBe(true);
    expect(inspectStyleImage(webp({ ...image, totalBytes: heaviest + 2 }), size)).toEqual({
      ok: false,
      error: "too_large",
    });
  });

  it.each([
    ["un SVG con un script", SVG_WITH_SCRIPT, "not_an_image"],
    ["un PNG renombrado", PNG_SIGNATURE, "not_an_image"],
    ["un JPEG con EXIF", jpeg({ before: EXIF_SEGMENT }), "has_metadata"],
    ["un JPEG con algo escondido al final", jpeg({ after: [1, 2, 3] }), "not_an_image"],
    ["un WebP animado", webp({ chunk: "VP8X", flags: 0x02 }), "animated"],
    ["un JPEG sin alto", jpeg({ height: 0 }), "wrong_dimensions"],
  ])("rechaza %s", (_case, bytes, error) => {
    expect(inspectStyleImage(bytes, 800)).toEqual({ ok: false, error });
  });
});

describe("inspectStyleImagePair", () => {
  it("los dos tamaños de una foto, con el redondeo de achicarla", () => {
    expect(pair(webp({ width: 800, height: 533 }), webp({ width: 1600, height: 1067 }))).toEqual({
      ok: true,
      value: "webp",
    });
  });

  it("una imagen chica no se agranda: los dos son iguales", () => {
    const small = jpeg({ width: 200, height: 120 });
    expect(pair(small, small)).toEqual({ ok: true, value: "jpeg" });
  });

  it.each([
    ["de distinto formato", webp({ width: 800, height: 800 }), jpeg({ width: 1600, height: 1600 })],
    ["de otra proporción", webp({ width: 800, height: 800 }), webp({ width: 1600, height: 900 })],
    [
      "con el grande más chico",
      webp({ width: 800, height: 800 }),
      webp({ width: 400, height: 400 }),
    ],
  ])("rechaza dos imágenes %s", (_case, small, large) => {
    expect(pair(small, large)).toEqual({ ok: false, error: "wrong_dimensions" });
  });
});

describe("rutas", () => {
  it("se arma con el dueño, el id y el tamaño, y se vuelve a leer", () => {
    const path = styleImagePath(OWNER, { id: ID, format: "jpeg" }, 1600);
    expect(path).toBe(`${OWNER}/${ID}-1600.jpg`);
    expect(parseStyleImagePath(path)).toEqual({ id: ID, size: 1600, contentType: "image/jpeg" });
  });

  it.each([
    `${OWNER}/${ID}-3200.webp`,
    `${OWNER}/${ID}.webp`,
    `${OWNER}/${ID}-800.svg`,
    `${OWNER}/../${ID}-800.webp`,
    `${OWNER}/${ID}-800.webp?download`,
    `${OWNER}/-------------------------------------800.webp`,
  ])("%s no es una", (path) => {
    expect(parseStyleImagePath(path)).toBeNull();
  });
});
