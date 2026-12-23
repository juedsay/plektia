import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { deleteStyle } from "@/application/styles/delete-style";
import { duplicateStyle } from "@/application/styles/duplicate-style";
import { renameStyle } from "@/application/styles/rename-style";
import { updatePageSettings } from "@/application/pages/update-page-settings";
import { updateStyle } from "@/application/styles/update-style";
import { createStyle } from "@/application/styles/create-style";
import { CUSTOM_STYLE_LIMIT, startingStyle } from "@/domain/custom-style";
import { STYLE_BASES } from "@/domain/theme";
import type { Database } from "@/infrastructure/supabase/database.types";
import { SupabaseCustomStyleRepository } from "@/infrastructure/supabase/supabase-custom-style-repository";
import { SupabasePageRepository } from "@/infrastructure/supabase/supabase-page-repository";

import { InMemoryAvatarStorage } from "../unit/application/fakes/in-memory-avatar-storage";
import { InMemoryStyleImageRepository } from "../unit/application/fakes/in-memory-style-image-repository";
import { RecordingPageCache } from "../unit/application/fakes/recording-page-cache";
import { clientFor } from "./session-client";

const OWNER_ID = "11111111-1111-4111-8111-111111111111";
const OWNER_SECOND_PAGE_ID = "9a9e0000-0000-4000-8000-000000000002";
const MEMBER_ID = "22222222-2222-4222-8222-222222222222";
// El estilo del seed, que usa /miembro-demo.
const MEMBER_STYLE_ID = "c5000000-0000-4000-8000-0000000000d1";

let ownerClient: SupabaseClient<Database>;
let repo: SupabaseCustomStyleRepository;
// Sin imágenes: las prueba supabase-style-image-repository.test.ts.
const images = new InMemoryStyleImageRepository();
const files = new InMemoryAvatarStorage();

/** El owner no tiene estilos en el seed. */
async function removeOwnerStyles(): Promise<void> {
  const { error } = await ownerClient.from("custom_styles").delete().eq("owner_id", OWNER_ID);
  if (error) throw error;
}

describe("SupabaseCustomStyleRepository contra Supabase local", () => {
  beforeAll(async () => {
    ownerClient = await clientFor("owner@plektia.test");
    repo = new SupabaseCustomStyleRepository(ownerClient, OWNER_ID);
  });
  beforeEach(removeOwnerStyles);
  afterAll(removeOwnerStyles);

  it.each(STYLE_BASES)("crea desde %s con los valores de esa base, y cumple AAA", async (base) => {
    const created = await createStyle({ styles: repo })({ name: `Desde ${base}`, base });
    expect(created).toMatchObject({
      ok: true,
      value: { ...startingStyle(base, `Desde ${base}`), meetsAaa: true, version: 1, pages: [] },
    });
  });

  it("un estilo desde cero no cambia la variante guardada, y la base no acepta `liso` en una página", async () => {
    const pages = new SupabasePageRepository(ownerClient, OWNER_ID);
    const page = (await pages.listOwn()).find(({ id }) => id === OWNER_SECOND_PAGE_ID);
    if (!page) throw new Error("falta la segunda página del owner");
    const style = await repo.createStyle(startingStyle("liso", "Desde cero"));
    if (!style.ok) throw new Error("no se creó el estilo");
    const update = updatePageSettings({ pages, styles: repo, cache: new RecordingPageCache() });
    const settings = { ...page, bio: page.bio ?? "", pageId: page.id };
    try {
      expect(await update({ ...settings, customStyleId: style.value.id })).toMatchObject({
        ok: true,
        value: { customStyleId: style.value.id, theme: page.theme },
      });
      const forced = await ownerClient
        .from("pages")
        .update({ theme: "liso" as "tecnico" })
        .eq("id", page.id);
      expect(forced.error).not.toBeNull();
    } finally {
      await update({ ...settings, customStyleId: null });
    }
  });

  it("lista solo los propios, del más nuevo al más viejo", async () => {
    await repo.createStyle(startingStyle("punto", "Primero"));
    await repo.createStyle(startingStyle("corcho", "Segundo"));
    expect((await repo.listOwn()).map((style) => style.name)).toEqual(["Segundo", "Primero"]);
  });

  it("una página propia lo usa y vuelve a una variante; uno ajeno se rechaza", async () => {
    const pages = new SupabasePageRepository(ownerClient, OWNER_ID);
    const page = (await pages.listOwn()).find(({ id }) => id === OWNER_SECOND_PAGE_ID);
    if (!page) throw new Error("falta la segunda página del owner");
    const style = await repo.createStyle(startingStyle("punto", "Mi lana"));
    if (!style.ok) throw new Error("no se creó el estilo");
    const update = updatePageSettings({ pages, styles: repo, cache: new RecordingPageCache() });
    const settings = { ...page, bio: page.bio ?? "", pageId: page.id };
    try {
      expect(await update({ ...settings, customStyleId: style.value.id })).toMatchObject({
        ok: true,
        value: { customStyleId: style.value.id, theme: "punto" },
      });
      expect((await repo.listOwn())[0]?.pages).toMatchObject([{ handle: page.handle }]);
      expect(await update({ ...settings, customStyleId: null })).toMatchObject({
        ok: true,
        value: { customStyleId: null, theme: page.theme },
      });
      // Aunque el caso de uso no lo revisara, la base no deja usar uno ajeno.
      expect(
        await pages.updatePageSettings(page.id, { ...page, customStyleId: MEMBER_STYLE_ID }),
      ).toEqual({ ok: false, error: "not_found" });
    } finally {
      await pages.updatePageSettings(page.id, page);
    }
  });

  it("cada estilo trae las páginas que lo usan", async () => {
    const member = new SupabaseCustomStyleRepository(
      await clientFor("member@plektia.test"),
      MEMBER_ID,
    );
    const seeded = (await member.listOwn()).find((style) => style.id === MEMBER_STYLE_ID);
    expect(seeded).toMatchObject({
      name: "Mar de noche",
      base: "punto",
      pages: [{ handle: "miembro-demo" }],
    });
  });

  it("doble clic simultáneo (mismo id): un solo estilo y los dos ven el mismo", async () => {
    const input = { id: "c0ffee00-0000-4000-8000-0000000000c5", name: "Una vez", base: "punto" };
    const results = await Promise.all([
      createStyle({ styles: repo })(input),
      createStyle({ styles: repo })(input),
    ]);
    for (const result of results) {
      expect(result).toMatchObject({ ok: true, value: { id: input.id } });
    }
    expect(await repo.listOwn()).toHaveLength(1);
  });

  it("el id del estilo de otra cuenta es un conflicto", async () => {
    expect(
      await createStyle({ styles: repo })({ id: MEMBER_STYLE_ID, name: "Ajeno", base: "punto" }),
    ).toEqual({ ok: false, error: "conflict" });
  });

  it("duplica, renombra y borra; repetir cada pedido no cambia nada", async () => {
    const created = await repo.createStyle(startingStyle("punto", "Original"));
    if (!created.ok) throw new Error("no se creó");
    const copyId = "c0ffee00-0000-4000-8000-0000000000c6";
    const copy = { id: copyId, sourceId: created.value.id };
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await duplicateStyle({ styles: repo })(copy)).toMatchObject({
        ok: true,
        value: { id: copyId, name: "Copia de Original", base: "punto" },
      });
    }
    expect(await repo.listOwn()).toHaveLength(2);

    const rename = { id: copyId, version: 1, name: "Renombrado" };
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await renameStyle({ styles: repo })(rename)).toMatchObject({
        ok: true,
        value: { name: "Renombrado", version: 2, meetsAaa: true },
      });
    }

    const remove = deleteStyle({ styles: repo, images, files, cache: new RecordingPageCache() });
    expect(await remove({ id: copyId, version: 1 })).toEqual({ ok: false, error: "conflict" });
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await remove({ id: copyId, version: 2 })).toMatchObject({ ok: true });
    }
    expect((await repo.listOwn()).map((style) => style.name)).toEqual(["Original"]);
  });

  it("guarda los ajustes: la base marca el contraste, y repetir el pedido no cambia nada", async () => {
    const created = await repo.createStyle(startingStyle("punto", "Para editar"));
    if (!created.ok) throw new Error("no se creó");
    const { id, version, colors, nameFont, linkShape } = created.value;
    const dark = { ...colors.dark, fg: "#777777" };
    const input = { id, version, colors: { ...colors, dark }, nameFont, linkShape, radius: 4 };
    const update = updateStyle({ styles: repo, images, files, cache: new RecordingPageCache() });
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await update(input)).toMatchObject({
        ok: true,
        value: { name: "Para editar", radius: 4, meetsAaa: false, version: 2, colors: { dark } },
      });
    }
    expect(await update({ ...input, radius: 8 })).toEqual({ ok: false, error: "conflict" });
  });

  it("guarda los fondos, los duplica, los conserva si no vienen y los saca con `null`", async () => {
    const created = await repo.createStyle(startingStyle("liso", "Con fondos"));
    if (!created.ok) throw new Error("no se creó");
    const { id, colors, nameFont, linkShape, radius } = created.value;
    const input = { id, colors, nameFont, linkShape, radius };
    const empty = { color: null, image: null };
    const backgrounds = {
      scope: "zones",
      header: { color: { dark: "#101010", light: "#fafafa" }, image: null },
      body: empty,
      footer: empty,
    };
    const update = updateStyle({ styles: repo, images, files, cache: new RecordingPageCache() });
    // Dos veces: repetir el pedido no cambia nada.
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await update({ ...input, version: 1, backgrounds })).toMatchObject({
        ok: true,
        value: { backgrounds, meetsAaa: true, version: 2 },
      });
    }
    expect(
      await duplicateStyle({ styles: repo })({
        id: "c0ffee00-0000-4000-8000-0000000000c7",
        sourceId: id,
      }),
    ).toMatchObject({ ok: true, value: { backgrounds, meetsAaa: true } });
    expect(await update({ ...input, version: 2, radius: 4 })).toMatchObject({
      ok: true,
      value: { backgrounds, radius: 4 },
    });
    const removed = await update({ ...input, version: 3, backgrounds: null });
    expect(removed.ok && "backgrounds" in removed.value).toBe(false);
  });

  it("no edita el estilo de otra cuenta", async () => {
    const { colors, nameFont, linkShape, radius } = startingStyle("punto", "Ajeno");
    expect(
      await repo.updateSettings(MEMBER_STYLE_ID, 1, { colors, nameFont, linkShape, radius }),
    ).toEqual({ ok: false, error: "not_found" });
  });

  it("no renombra ni borra el estilo de otra cuenta", async () => {
    expect(await repo.renameStyle(MEMBER_STYLE_ID, 1, "Ajeno")).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(await repo.deleteStyle(MEMBER_STYLE_ID, 1)).toEqual({ ok: false, error: "not_found" });
  });

  it(`altas simultáneas: nunca pasan de ${String(CUSTOM_STYLE_LIMIT)}`, async () => {
    const results = await Promise.all(
      Array.from({ length: CUSTOM_STYLE_LIMIT + 2 }, (_, index) =>
        repo.createStyle(startingStyle("tecnico", `Estilo ${String(index + 1)}`)),
      ),
    );
    expect(results.filter((result) => result.ok)).toHaveLength(CUSTOM_STYLE_LIMIT);
    expect(results.filter((result) => !result.ok)).toEqual([
      { ok: false, error: "limit_reached" },
      { ok: false, error: "limit_reached" },
    ]);
    expect(await repo.listOwn()).toHaveLength(CUSTOM_STYLE_LIMIT);
  });
});
