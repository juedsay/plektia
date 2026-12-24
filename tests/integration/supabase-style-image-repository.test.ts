import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";

import { deleteStyle } from "@/application/styles/delete-style";
import { updateStyle } from "@/application/styles/update-style";
import { uploadStyleImage } from "@/application/styles/upload-style-image";
import { startingStyle } from "@/domain/custom-style";
import type { Backgrounds } from "@/domain/style-backgrounds";
import { parseStyleImagePath, styleImagePath } from "@/domain/style-image";
import { styleImages } from "@/infrastructure/supabase/avatar-images";
import type { Database } from "@/infrastructure/supabase/database.types";
import { SupabaseCustomStyleRepository } from "@/infrastructure/supabase/supabase-custom-style-repository";
import { SupabaseImageStorage } from "@/infrastructure/supabase/supabase-image-storage";
import { SupabaseStyleImageRepository } from "@/infrastructure/supabase/supabase-style-image-repository";

import { EXIF_SEGMENT, jpeg, PNG_SIGNATURE, SVG_WITH_SCRIPT, webp } from "../support/webp";
import { RecordingPageCache } from "../unit/application/fakes/recording-page-cache";
import { clientFor } from "./session-client";

// Imágenes de fondo contra Supabase local (SPEC-style-backgrounds, criterio 5):
// archivos maliciosos, dos cuentas y el borrado de las que nadie usa.
const OWNER_ID = "11111111-1111-4111-8111-111111111111";
const MEMBER_ID = "22222222-2222-4222-8222-222222222222";
const BUCKET = "style-backgrounds";
const imageId = (suffix: number) => `1a9e0000-0000-4000-8000-${String(suffix).padStart(12, "0")}`;
const supabase = inject("supabase");

const file = (bytes: Uint8Array) => ({ size: bytes.length, bytes: () => Promise.resolve(bytes) });
const pairOf = (small: Uint8Array, large = small) => ({ 800: file(small), 1600: file(large) });
const SMALL = webp({ width: 800, height: 600 });
const LARGE = webp({ width: 1600, height: 1200 });

function depsFor(client: SupabaseClient<Database>, ownerId: string) {
  return {
    images: new SupabaseStyleImageRepository(client, ownerId),
    files: new SupabaseImageStorage(
      client,
      BUCKET,
      (path) => parseStyleImagePath(path)?.contentType ?? null,
    ),
    cache: new RecordingPageCache(),
  };
}

let ownerClient: SupabaseClient<Database>;
let memberClient: SupabaseClient<Database>;
let owner: ReturnType<typeof depsFor>;
let member: ReturnType<typeof depsFor>;
let styles: SupabaseCustomStyleRepository;
const createdStyles: string[] = [];

async function clean() {
  if (createdStyles.length > 0) {
    await ownerClient.from("custom_styles").delete().in("id", createdStyles.splice(0));
  }
  for (const [client, ownerId] of [
    [ownerClient, OWNER_ID],
    [memberClient, MEMBER_ID],
  ] as const) {
    const { data } = await client.storage.from(BUCKET).list(ownerId);
    const paths = (data ?? []).map((stored) => `${ownerId}/${stored.name}`);
    // Solo se borran los archivos de una imagen descartada.
    await client.from("style_images").update({ discarded: true }).eq("owner_id", ownerId);
    if (paths.length > 0) await client.storage.from(BUCKET).remove(paths);
    await client.from("style_images").delete().eq("owner_id", ownerId);
  }
}

const filesOf = async (client: SupabaseClient<Database>, ownerId: string) =>
  ((await client.storage.from(BUCKET).list(ownerId)).data ?? []).map(({ name }) => name).sort();

async function styleWith(id: string) {
  const backgrounds: Backgrounds = {
    scope: "page",
    page: { color: null, image: { id, darkId: null, fit: "cover", veil: 90 } },
  };
  const created = await styles.createStyle({ ...startingStyle("liso", "Con imagen"), backgrounds });
  if (created.ok) createdStyles.push(created.value.id);
  return created;
}

describe("imágenes de fondo contra Supabase local", () => {
  beforeAll(async () => {
    [ownerClient, memberClient] = await Promise.all([
      clientFor("owner@plektia.test"),
      clientFor("member@plektia.test"),
    ]);
    owner = depsFor(ownerClient, OWNER_ID);
    member = depsFor(memberClient, MEMBER_ID);
    styles = new SupabaseCustomStyleRepository(ownerClient, OWNER_ID);
  });
  beforeEach(clean);
  afterAll(clean);

  it("guarda los dos tamaños y los sirve; repetir el pedido, también a la vez, no duplica", async () => {
    const upload = () => uploadStyleImage(owner)({ id: imageId(1) }, pairOf(SMALL, LARGE));
    const results = [...(await Promise.all([upload(), upload()])), await upload()];
    for (const result of results) expect(result).toMatchObject({ ok: true });
    expect(await owner.images.listOwn()).toMatchObject([
      { id: imageId(1), ownerId: OWNER_ID, format: "webp", inUse: false },
    ]);
    expect(await filesOf(ownerClient, OWNER_ID)).toEqual([
      `${imageId(1)}-1600.webp`,
      `${imageId(1)}-800.webp`,
    ]);

    const served = await styleImages(supabase.url)(
      styleImagePath(OWNER_ID, { id: imageId(1), format: "webp" }, 1600),
    );
    expect(served?.contentType).toBe("image/webp");
    expect(served?.bytes).toEqual(LARGE);
  });

  it.each([
    ["un SVG con un script", SVG_WITH_SCRIPT],
    ["un PNG renombrado", PNG_SIGNATURE],
    ["un JPEG con EXIF", jpeg({ before: EXIF_SEGMENT })],
    ["uno que pesa de más", webp({ width: 800, height: 800, totalBytes: 101 * 1024 })],
  ])("rechaza %s, y no queda nada", async (_case, bytes) => {
    expect(await uploadStyleImage(owner)({ id: imageId(2) }, pairOf(bytes))).toMatchObject({
      ok: false,
      error: { kind: "invalid_input" },
    });
    expect(await owner.images.listOwn()).toEqual([]);
    expect(await filesOf(ownerClient, OWNER_ID)).toEqual([]);
  });

  it("otra cuenta no puede usar, pisar, subir ni borrar una imagen ajena", async () => {
    await uploadStyleImage(member)({ id: imageId(3) }, pairOf(SMALL, LARGE));
    const path = styleImagePath(MEMBER_ID, { id: imageId(3), format: "webp" }, 800);

    expect(await styleWith(imageId(3))).toEqual({ ok: false, error: "not_found" });
    expect(await uploadStyleImage(owner)({ id: imageId(3) }, pairOf(SMALL, LARGE))).toEqual({
      ok: false,
      error: "conflict",
    });
    expect((await owner.files.upload(path.replace("-800", "-1600"), LARGE)).ok).toBe(false);
    expect(await owner.images.discard(imageId(3))).toBe(false);
    await owner.files.remove(path);
    await owner.images.unregister(imageId(3));
    expect(await filesOf(memberClient, MEMBER_ID)).toHaveLength(2);
    expect(await member.images.listOwn()).toHaveLength(1);
  });

  it("no se sube un archivo de una imagen sin registrar, ni un SVG salteando la app", async () => {
    const path = styleImagePath(OWNER_ID, { id: imageId(4), format: "webp" }, 800);
    expect(await owner.files.upload(path, SMALL)).toEqual({ ok: false, error: "rejected" });
    await owner.images.register(imageId(4), "webp");
    const { error } = await ownerClient.storage
      .from(BUCKET)
      .upload(path, SVG_WITH_SCRIPT, { contentType: "image/svg+xml" });
    expect(error).not.toBeNull();
  });

  it("mientras un estilo la usa no se borra; cuando ninguno la usa, se va con sus archivos", async () => {
    await uploadStyleImage(owner)({ id: imageId(5) }, pairOf(SMALL, LARGE));
    const [first, second] = [await styleWith(imageId(5)), await styleWith(imageId(5))];
    if (!first.ok || !second.ok) throw new Error("no se crearon los estilos");

    // Salteando la app: ni se descarta, ni se van los archivos o la fila.
    expect(await owner.images.discard(imageId(5))).toBe(false);
    await owner.files.remove(styleImagePath(OWNER_ID, { id: imageId(5), format: "webp" }, 800));
    await owner.images.unregister(imageId(5));
    expect(await filesOf(ownerClient, OWNER_ID)).toHaveLength(2);
    expect(await owner.images.listOwn()).toMatchObject([{ inUse: true }]);

    const updated = await updateStyle({ styles, ...owner })({ ...first.value, backgrounds: null });
    expect(updated.ok).toBe(true);
    expect(await owner.images.listOwn()).toHaveLength(1); // La usa el segundo.

    const { id, version } = second.value;
    for (let attempt = 0; attempt < 2; attempt++) {
      expect((await deleteStyle({ styles, ...owner })({ id, version })).ok).toBe(true);
    }
    expect(await owner.images.listOwn()).toEqual([]);
    expect(await filesOf(ownerClient, OWNER_ID)).toEqual([]);
  });

  it("llena, la cuenta común reemplaza la más vieja sin usar, también con subidas a la vez", async () => {
    const upload = (suffix: number) =>
      uploadStyleImage(member)({ id: imageId(suffix) }, pairOf(SMALL, LARGE));
    for (let suffix = 1; suffix <= 6; suffix++) expect((await upload(suffix)).ok).toBe(true);
    const ids = async () => (await member.images.listOwn()).map(({ id }) => id).sort();
    expect(await ids()).toEqual([2, 3, 4, 5, 6].map(imageId));
    expect(await filesOf(memberClient, MEMBER_ID)).toHaveLength(10);

    await Promise.all([upload(7), upload(8), upload(9)]);
    expect((await ids()).length).toBeLessThanOrEqual(5);
  });

  it("descartarla y usarla a la vez: gana uno solo, y nunca queda un estilo con una descartada", async () => {
    for (let round = 0; round < 8; round++) {
      const id = imageId(100 + round);
      await owner.images.register(id, "webp");
      const [discarded, created] = await Promise.all([owner.images.discard(id), styleWith(id)]);
      expect(created.ok).toBe(!discarded);
    }
  });
});
