import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createStyle } from "@/application/styles/create-style";
import { CUSTOM_STYLE_LIMIT, startingStyle } from "@/domain/custom-style";
import { THEMES } from "@/domain/theme";
import type { Database } from "@/infrastructure/supabase/database.types";
import { SupabaseCustomStyleRepository } from "@/infrastructure/supabase/supabase-custom-style-repository";

import { clientFor } from "./session-client";

const OWNER_ID = "11111111-1111-4111-8111-111111111111";
const MEMBER_ID = "22222222-2222-4222-8222-222222222222";
// El estilo del seed, que usa /miembro-demo.
const MEMBER_STYLE_ID = "c5000000-0000-4000-8000-0000000000d1";

let ownerClient: SupabaseClient<Database>;
let repo: SupabaseCustomStyleRepository;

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

  it.each(THEMES)("crea desde %s con los valores de esa base, y cumple AAA", async (base) => {
    const created = await createStyle({ styles: repo })({ name: `Desde ${base}`, base });
    expect(created).toMatchObject({
      ok: true,
      value: { ...startingStyle(base, `Desde ${base}`), meetsAaa: true, version: 1, pages: [] },
    });
  });

  it("lista solo los propios, del más nuevo al más viejo", async () => {
    await repo.createStyle(startingStyle("punto", "Primero"));
    await repo.createStyle(startingStyle("corcho", "Segundo"));
    expect((await repo.listOwn()).map((style) => style.name)).toEqual(["Segundo", "Primero"]);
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
