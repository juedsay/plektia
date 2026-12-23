import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { deleteStyle } from "@/application/styles/delete-style";
import { updateStyle } from "@/application/styles/update-style";
import { uploadStyleImage } from "@/application/styles/upload-style-image";
import { startingStyle } from "@/domain/custom-style";
import type { Backgrounds } from "@/domain/style-backgrounds";
import { STYLE_IMAGE_LIMITS, STYLE_IMAGE_MAX_BYTES } from "@/domain/style-image";

import { jpeg, SVG_WITH_SCRIPT, webp } from "../../support/webp";
import { InMemoryAvatarStorage } from "./fakes/in-memory-avatar-storage";
import { InMemoryCustomStyleRepository } from "./fakes/in-memory-custom-style-repository";
import {
  IMAGE_OWNER_ID,
  InMemoryStyleImageRepository,
} from "./fakes/in-memory-style-image-repository";
import { RecordingPageCache } from "./fakes/recording-page-cache";

const ID = "1a9e0000-0000-4000-8000-000000000001";
const OTHER_ID = "1a9e0000-0000-4000-8000-000000000002";
const NOW = new Date("2026-12-23T12:00:00Z");
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 60 * 60 * 1000);

const file = (bytes: Uint8Array) => ({
  size: bytes.length,
  bytes: vi.fn(() => Promise.resolve(bytes)),
});
const photo = () => ({
  800: file(webp({ width: 800, height: 600 })),
  1600: file(webp({ width: 1600, height: 1200 })),
});
const pathsOf = (id: string) =>
  [800, 1600].map((size) => `${IMAGE_OWNER_ID}/${id}-${String(size)}.webp`);

let images: InMemoryStyleImageRepository;
let files: InMemoryAvatarStorage;
let cache: RecordingPageCache;

beforeEach(() => {
  images = new InMemoryStyleImageRepository();
  files = new InMemoryAvatarStorage();
  cache = new RecordingPageCache();
});

describe("uploadStyleImage", () => {
  const upload = (raw: unknown, uploaded: Parameters<ReturnType<typeof uploadStyleImage>>[1]) =>
    uploadStyleImage({ images, files, cache, now: () => NOW })(raw, uploaded);

  it("anota la imagen y guarda los dos tamaños; repetir el pedido no crea otra", async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await upload({ id: ID }, photo())).toMatchObject({
        ok: true,
        value: { id: ID, format: "webp" },
      });
    }
    expect(images.images).toHaveLength(1);
    expect([...files.files.keys()]).toEqual(pathsOf(ID));
  });

  it("dos pedidos simultáneos con el mismo id terminan en una sola imagen", async () => {
    images.registeredByConcurrentRequest = new InMemoryStyleImageRepository().add(ID);
    expect(await upload({ id: ID }, photo())).toMatchObject({ ok: true, value: { id: ID } });
    expect(images.images).toHaveLength(1);
  });

  it("si el primer envío se cortó antes de subir los archivos, el reintento los sube", async () => {
    images.add(ID);
    expect((await upload({ id: ID }, photo())).ok).toBe(true);
    expect([...files.files.keys()]).toEqual(pathsOf(ID));
  });

  it("el mismo id con otra imagen no pisa la que está", async () => {
    images.add(ID);
    const other = jpeg({ width: 800, height: 800 });
    expect(await upload({ id: ID }, { 800: file(other), 1600: file(other) })).toMatchObject({
      ok: true,
      value: { format: "webp" },
    });
    expect(files.files.size).toBe(0);
  });

  it("un archivo gigante se rechaza sin leerlo", async () => {
    const huge = { ...file(webp()), size: STYLE_IMAGE_MAX_BYTES[1600] + 1 };
    const uploaded = { ...photo(), 1600: huge };
    expect(await upload({ id: ID }, uploaded)).toMatchObject({
      ok: false,
      error: { fields: { image: "La imagen pesa demasiado. Probá con otra." } },
    });
    expect(huge.bytes).not.toHaveBeenCalled();
    expect(uploaded[800].bytes).not.toHaveBeenCalled();
  });

  it.each([
    ["sin id", {}, photo()],
    ["con un id que no es un UUID", { id: "../x" }, photo()],
    ["sin imagen", { id: ID }, null],
    ["un SVG", { id: ID }, { 800: file(SVG_WITH_SCRIPT), 1600: file(SVG_WITH_SCRIPT) }],
  ])("rechaza %s, y no guarda nada", async (_case, raw, uploaded) => {
    expect(await upload(raw, uploaded)).toMatchObject({
      ok: false,
      error: { kind: "invalid_input" },
    });
    expect(images.images).toHaveLength(0);
    expect(files.files.size).toBe(0);
  });

  it("si Storage rechaza un archivo, no queda nada a medias", async () => {
    files.rejectNextUpload = true;
    expect(await upload({ id: ID }, photo())).toMatchObject({
      ok: false,
      error: { kind: "invalid_input" },
    });
    expect(images.images).toHaveLength(0);
    expect(files.files.size).toBe(0);
  });

  describe("con la cuenta llena", () => {
    const full = (change: (index: number) => { inUse?: boolean; createdAt?: Date }) =>
      Array.from(
        { length: STYLE_IMAGE_LIMITS.member },
        (_, index) =>
          images.add(`1a9e0000-0000-4000-8000-10000000000${String(index)}`, {
            createdAt: hoursAgo(10 - index),
            ...change(index),
          }).id,
      );
    const ids = () => images.images.map((image) => image.id);

    it("si todas están en uso, se rechaza y dice qué hacer", async () => {
      const own = full(() => ({ inUse: true }));
      expect(await upload({ id: ID }, photo())).toMatchObject({
        ok: false,
        error: { fields: { image: expect.stringContaining("Sacá una de un estilo") as string } },
      });
      expect(ids()).toEqual(own);
      expect(files.files.size).toBe(0);
    });

    it("la nueva reemplaza a la más vieja sin usar, y a ninguna otra", async () => {
      const own = full((index) => ({ inUse: index === 0 }));
      expect((await upload({ id: ID }, photo())).ok).toBe(true);
      expect(ids()).toEqual([own[0], own[2], own[3], own[4], ID]);
    });

    it("no toca las elegidas en el editor sin guardar", async () => {
      const own = full((index) => ({ inUse: index === 0 }));
      const keep = own.slice(1, 4).join(",");
      expect((await upload({ id: ID, keep }, photo())).ok).toBe(true);
      expect(ids()).toEqual([...own.slice(0, 4), ID]);

      const all = { id: OTHER_ID, keep: ids().join(",") };
      expect((await upload(all, photo())).ok).toBe(false);
      expect(images.images).toHaveLength(STYLE_IMAGE_LIMITS.member);
    });

    it("primero se van las abandonadas hace más de un día", async () => {
      const own = full((index) => (index === 3 ? { createdAt: hoursAgo(25) } : {}));
      expect((await upload({ id: ID }, photo())).ok).toBe(true);
      expect(ids()).toEqual([...own.filter((_, index) => index !== 3), ID]);
    });
  });

  it("una que quedó a medio borrar se termina de borrar, y su id se puede volver a subir", async () => {
    images.add(ID, { createdAt: NOW, discarded: true });
    expect((await upload({ id: ID }, photo())).ok).toBe(true);
    expect(images.images).toMatchObject([{ id: ID, discarded: false }]);
    expect(files.removed).toEqual(pathsOf(ID));
    expect([...files.files.keys()]).toEqual(pathsOf(ID));
  });

  it("una en uso nunca se considera abandonada", async () => {
    images.add(OTHER_ID, { createdAt: hoursAgo(1000), inUse: true });
    await upload({ id: ID }, photo());
    expect(images.images.map((image) => image.id)).toEqual([OTHER_ID, ID]);
  });
});

describe("las imágenes que un estilo deja de usar", () => {
  const backgrounds: Backgrounds = {
    scope: "page",
    page: { color: null, image: { id: ID, darkId: OTHER_ID, fit: "cover", veil: 90 } },
  };
  let styles: InMemoryCustomStyleRepository;

  async function savedStyle() {
    styles = new InMemoryCustomStyleRepository();
    const created = await styles.createStyle({ ...startingStyle("liso", "Mío"), backgrounds });
    if (!created.ok) throw new Error("no se creó");
    return created.value;
  }
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("al cambiar los fondos se borra solo la que ya no usa ningún estilo", async () => {
    const style = await savedStyle();
    images.add(ID);
    images.add(OTHER_ID, { inUse: true }); // La usa otro estilo.
    const updated = await updateStyle({ styles, images, files, cache })({
      ...style,
      backgrounds: null,
    });
    expect(updated.ok).toBe(true);
    expect(images.images.map((image) => image.id)).toEqual([OTHER_ID]);
    expect(files.removed).toEqual(pathsOf(ID));
    expect(cache.purged).toEqual([`style-image:${ID}`]);
  });

  it("si otro estilo la empieza a usar justo antes de borrarla, no se tocan sus archivos", async () => {
    const style = await savedStyle();
    images.add(ID);
    images.discard = () => Promise.resolve(false); // La base vio el uso nuevo.
    await updateStyle({ styles, images, files, cache })({ ...style, backgrounds: null });
    expect(images.images).toHaveLength(1);
    expect(files.removed).toEqual([]);
  });

  it("guardar otra cosa no toca las que sigue usando", async () => {
    const style = await savedStyle();
    images.add(ID);
    images.add(OTHER_ID);
    await updateStyle({ styles, images, files, cache })({ ...style, radius: 3 });
    expect(images.images).toHaveLength(2);
  });

  it("borrar el estilo borra las suyas, y ninguna otra", async () => {
    const { id, version } = await savedStyle();
    const unrelated = "1a9e0000-0000-4000-8000-000000000003";
    for (const imageId of [ID, OTHER_ID, unrelated]) images.add(imageId);
    expect((await deleteStyle({ styles, images, files, cache })({ id, version })).ok).toBe(true);
    expect(images.images.map((image) => image.id)).toEqual([unrelated]);
  });

  it("si la limpieza falla, el estilo igual queda guardado", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const style = await savedStyle();
    images.listOwn = () => Promise.reject(new Error("sin red"));
    const updated = await updateStyle({ styles, images, files, cache })({
      ...style,
      backgrounds: null,
    });
    expect(updated.ok).toBe(true);
  });
});
