import { beforeEach, describe, expect, it } from "vitest";

import { createStyle } from "@/application/styles/create-style";
import { deleteStyle } from "@/application/styles/delete-style";
import { duplicateStyle } from "@/application/styles/duplicate-style";
import { renameStyle } from "@/application/styles/rename-style";
import { updateStyle } from "@/application/styles/update-style";
import { listStyles } from "@/application/styles/list-styles";
import { CUSTOM_STYLE_LIMIT, startingStyle } from "@/domain/custom-style";

import { InMemoryCustomStyleRepository } from "./fakes/in-memory-custom-style-repository";
import { InMemoryAvatarStorage } from "./fakes/in-memory-avatar-storage";
import { InMemoryStyleImageRepository } from "./fakes/in-memory-style-image-repository";
import { RecordingPageCache } from "./fakes/recording-page-cache";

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

const SOURCE_ID = "aaaaaaaa-0000-4000-8000-000000000001";

function addSource(name = "Original", handles: readonly string[] = []) {
  repo.styles.push({
    ...startingStyle("corcho", name),
    radius: 3,
    id: SOURCE_ID,
    meetsAaa: true,
    version: 2,
    pages: handles.map((handle) => ({ handle, displayName: handle })),
  });
}

describe("duplicateStyle", () => {
  it("copia los tokens, no las páginas que lo usan, y un doble clic deja una copia", async () => {
    addSource("Original", ["mi-pagina"]);
    const input = { id: REQUEST_ID, sourceId: SOURCE_ID };
    const first = await duplicateStyle({ styles: repo })(input);
    expect(first).toMatchObject({
      ok: true,
      value: { id: REQUEST_ID, name: "Copia de Original", base: "corcho", radius: 3, pages: [] },
    });
    expect(await duplicateStyle({ styles: repo })(input)).toEqual(first);
    expect(repo.styles).toHaveLength(2);
  });

  it("un nombre largo se corta para que entre", async () => {
    addSource("x".repeat(40));
    await duplicateStyle({ styles: repo })({ id: REQUEST_ID, sourceId: SOURCE_ID });
    const name = repo.styles[1]?.name ?? "";
    expect(name).toHaveLength(40);
    expect(name).toMatch(/^Copia de x+…$/);
  });

  it("respeta el tope, y un estilo que no es propio no existe", async () => {
    expect(await duplicateStyle({ styles: repo })({ sourceId: SOURCE_ID })).toEqual({
      ok: false,
      error: "not_found",
    });
    addSource();
    await fillUpTo(CUSTOM_STYLE_LIMIT);
    expect(await duplicateStyle({ styles: repo })({ sourceId: SOURCE_ID })).toEqual({
      ok: false,
      error: "limit_reached",
    });
  });
});

describe("renameStyle", () => {
  const input = { id: SOURCE_ID, version: 2, name: " Nuevo " };

  it("cambia el nombre, y un doble clic no da conflicto", async () => {
    addSource();
    const first = await renameStyle({ styles: repo })(input);
    expect(first).toMatchObject({ ok: true, value: { name: "Nuevo", version: 3 } });
    expect(await renameStyle({ styles: repo })(input)).toEqual(first);
  });

  it("si otro lo renombró distinto, es un conflicto", async () => {
    addSource();
    await renameStyle({ styles: repo })({ ...input, name: "Otro" });
    expect(await renameStyle({ styles: repo })(input)).toEqual({ ok: false, error: "conflict" });
  });

  it.each([{ name: "" }, { version: Number("x") }])("rechaza %o", async (change) => {
    addSource();
    expect(await renameStyle({ styles: repo })({ ...input, ...change })).toMatchObject({
      ok: false,
      error: { kind: "invalid_input" },
    });
  });
});

// Las imágenes de fondo las prueba style-images.test.ts.
const images = new InMemoryStyleImageRepository();
const files = new InMemoryAvatarStorage();

describe("deleteStyle", () => {
  const input = { id: SOURCE_ID, version: 2 };

  it("borra, purga las páginas que lo usaban, y borrar de nuevo no da error", async () => {
    const cache = new RecordingPageCache();
    addSource("Original", ["una", "otra"]);
    expect(await deleteStyle({ styles: repo, images, files, cache })(input)).toMatchObject({
      ok: true,
    });
    expect(repo.styles).toHaveLength(0);
    expect(cache.purged).toEqual(["profile:una", "profile:otra"]);
    expect(await deleteStyle({ styles: repo, images, files, cache })(input)).toMatchObject({
      ok: true,
    });
  });

  it("si cambió desde que se leyó, no borra ni purga", async () => {
    const cache = new RecordingPageCache();
    addSource("Original", ["una"]);
    expect(
      await deleteStyle({ styles: repo, images, files, cache })({ ...input, version: 1 }),
    ).toEqual({
      ok: false,
      error: "conflict",
    });
    expect(repo.styles).toHaveLength(1);
    expect(cache.purged).toEqual([]);
  });
});

describe("updateStyle", () => {
  async function styleInUse() {
    const created = await repo.createStyle(startingStyle("punto", "Mi lana"));
    if (!created.ok) throw new Error("no se creó");
    const inUse = { ...created.value, pages: [{ handle: "julian", displayName: "Julián" }] };
    repo.styles = [inUse];
    const { id, version, colors, nameFont, linkShape } = inUse;
    const cache = new RecordingPageCache();
    return {
      cache,
      update: updateStyle({ styles: repo, images, files, cache }),
      input: { id, version, colors, nameFont, linkShape, radius: 20 },
    };
  }

  it("guarda los ajustes y purga las páginas que lo usan", async () => {
    const { update, input, cache } = await styleInUse();
    expect(await update(input)).toMatchObject({
      ok: true,
      value: { name: "Mi lana", base: "punto", radius: 20, version: 2 },
    });
    expect(cache.purged).toEqual(["profile:julian"]);
  });

  it("un contraste bajo se guarda igual, marcado", async () => {
    const { update, input } = await styleInUse();
    const dark = { ...input.colors.dark, fg: "#777777" };
    expect(await update({ ...input, colors: { ...input.colors, dark } })).toMatchObject({
      ok: true,
      value: { meetsAaa: false },
    });
  });

  it("un doble clic (versión vieja, mismos ajustes) no es un conflicto", async () => {
    const { update, input } = await styleInUse();
    await update(input);
    expect(await update(input)).toMatchObject({ ok: true, value: { version: 2 } });
  });

  it("si cambió en el medio, es un conflicto y no purga", async () => {
    const { update, input, cache } = await styleInUse();
    await update({ ...input, radius: 4 });
    cache.purged.length = 0;
    expect(await update(input)).toEqual({ ok: false, error: "conflict" });
    expect(repo.styles[0]?.radius).toBe(4);
    expect(cache.purged).toEqual([]);
  });

  it.each([
    [{ radius: 25 }, "radius"],
    [{ radius: Number.NaN }, "radius"],
    [{ linkShape: "rows" }, "linkShape"],
    [{ nameFont: "comic" }, "nameFont"],
    [{ colors: undefined }, "colors"],
  ])("rechaza %o sin guardar nada", async (change, field) => {
    const { update, input } = await styleInUse();
    const result = await update({ ...input, ...change });
    expect(result.ok).toBe(false);
    if (!result.ok && typeof result.error === "object") {
      expect(Object.keys(result.error.fields)).toEqual([field]);
    }
    expect(repo.styles[0]?.version).toBe(1);
  });

  it("un color que no es un color marca ese campo, y no cambia el nombre ni la base", async () => {
    const { update, input } = await styleInUse();
    const light = { ...input.colors.light, bg: "red;}" };
    const result = await update({ ...input, colors: { ...input.colors, light } });
    expect(result).toMatchObject({
      ok: false,
      error: { fields: { "colors.light.bg": expect.stringContaining("#1f1813") as string } },
    });
    expect(await update({ ...input, name: "Otro", base: "tecnico" })).toMatchObject({
      ok: true,
      value: { name: "Mi lana", base: "punto" },
    });
  });

  it("los fondos se guardan, quedan si el pedido no los trae y `null` los saca", async () => {
    const { update, input } = await styleInUse();
    const backgrounds = {
      scope: "page",
      page: { color: { dark: "#101010", light: "#fafafa" }, image: null },
    };
    const saved = await update({ ...input, backgrounds });
    expect(saved).toMatchObject({ ok: true, value: { backgrounds, version: 2 } });
    // El mismo pedido otra vez (doble clic): ya está hecho.
    expect(await update({ ...input, backgrounds })).toMatchObject({
      ok: true,
      value: { version: 2 },
    });
    expect(await update({ ...input, version: 2, radius: 4 })).toMatchObject({
      ok: true,
      value: { backgrounds, radius: 4 },
    });
    const removed = await update({ ...input, version: 3, backgrounds: null });
    expect(removed.ok && "backgrounds" in removed.value).toBe(false);
  });

  it("un estilo que no existe", async () => {
    const { update, input } = await styleInUse();
    expect(await update({ ...input, id: REQUEST_ID })).toEqual({ ok: false, error: "not_found" });
  });
});
