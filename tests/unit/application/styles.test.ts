import { beforeEach, describe, expect, it } from "vitest";

import { createStyle } from "@/application/styles/create-style";
import { listStyles } from "@/application/styles/list-styles";
import { CUSTOM_STYLE_LIMIT, startingStyle } from "@/domain/custom-style";

import { InMemoryCustomStyleRepository } from "./fakes/in-memory-custom-style-repository";

const REQUEST_ID = "7d3e2f1a-0b9c-4d8e-a7f6-5e4d3c2b1a09";

let repo: InMemoryCustomStyleRepository;

beforeEach(() => {
  repo = new InMemoryCustomStyleRepository();
});

async function fillUpTo(total: number) {
  while (repo.styles.length < total) {
    await repo.createStyle(startingStyle("tecnico", `Estilo ${String(repo.styles.length + 1)}`));
  }
}

describe("createStyle", () => {
  it("crea un estilo con los valores de su base", async () => {
    const result = await createStyle({ styles: repo })({ name: "  Mi lana ", base: "punto" });
    expect(result).toMatchObject({
      ok: true,
      value: { ...startingStyle("punto", "Mi lana"), meetsAaa: true, pages: [] },
    });
    expect(await listStyles({ styles: repo })()).toHaveLength(1);
  });

  it("ignora colores que vengan en el pedido: salen de la base", async () => {
    const result = await createStyle({ styles: repo })({
      name: "Colado",
      base: "punto",
      colors: { dark: { bg: "red}" } },
    });
    expect(result).toMatchObject({
      ok: true,
      value: { colors: startingStyle("punto", "Colado").colors },
    });
  });

  it.each([
    [{ name: " ", base: "punto" }, "name"],
    [{ name: "x".repeat(41), base: "punto" }, "name"],
    [{ name: "Con\u202edirección", base: "punto" }, "name"],
    [{ name: "Sin base" }, "base"],
    [{ name: "Base rara", base: "no-existe" }, "base"],
    [{ name: "Id malo", base: "punto", id: "1" }, "id"],
  ])("rechaza %o sin guardar nada", async (input, field) => {
    const result = await createStyle({ styles: repo })(input);
    expect(result.ok).toBe(false);
    if (!result.ok && typeof result.error === "object") {
      expect(Object.keys(result.error.fields)).toEqual([field]);
    }
    expect(repo.styles).toHaveLength(0);
  });

  it(`el estilo ${String(CUSTOM_STYLE_LIMIT + 1)} devuelve limit_reached`, async () => {
    await fillUpTo(CUSTOM_STYLE_LIMIT);
    expect(await createStyle({ styles: repo })({ name: "Uno más", base: "punto" })).toEqual({
      ok: false,
      error: "limit_reached",
    });
    expect(repo.styles).toHaveLength(CUSTOM_STYLE_LIMIT);
  });

  describe("con el id del pedido (doble clic)", () => {
    const input = { id: REQUEST_ID, name: "Repetido", base: "corcho" };

    it("el segundo envío devuelve el mismo estilo, aunque haya completado el límite", async () => {
      await fillUpTo(CUSTOM_STYLE_LIMIT - 1);
      const first = await createStyle({ styles: repo })(input);
      const second = await createStyle({ styles: repo })(input);
      expect(first).toMatchObject({ ok: true, value: { id: REQUEST_ID } });
      expect(second).toEqual(first);
      expect(repo.styles).toHaveLength(CUSTOM_STYLE_LIMIT);
    });

    it("si el otro envío lo creó a la vez, también devuelve ese", async () => {
      repo.createdByConcurrentRequest = {
        ...startingStyle("corcho", "Repetido"),
        id: REQUEST_ID,
        meetsAaa: true,
        version: 1,
        pages: [],
      };
      const result = await createStyle({ styles: repo })(input);
      expect(result).toMatchObject({ ok: true, value: { id: REQUEST_ID } });
      expect(repo.styles).toHaveLength(1);
    });

    it("un id que ya usa el estilo de otra cuenta es un conflicto, no un éxito", async () => {
      repo.createStyle = () => Promise.resolve({ ok: false, error: "conflict" });
      expect(await createStyle({ styles: repo })(input)).toEqual({ ok: false, error: "conflict" });
    });
  });
});
