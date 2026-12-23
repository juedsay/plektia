import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import type { Handle } from "@/domain/handle";
import type { Database } from "@/infrastructure/supabase/database.types";
import { SupabasePublicPageReader } from "@/infrastructure/supabase/supabase-public-page-reader";

function readerAnswering(response: {
  data: unknown;
  error: { code: string; message: string } | null;
}) {
  const builder: Record<string, unknown> = {};
  for (const method of ["select", "eq"]) builder[method] = () => builder;
  builder["maybeSingle"] = () => Promise.resolve(response);
  builder["order"] = () => Promise.resolve(response);
  const client = { from: () => builder } as unknown as SupabaseClient<Database>;
  return new SupabasePublicPageReader(client);
}

const handle = "juedsay" as Handle;
const link = {
  id: "3f0c7c4e-2a8f-4f63-9a3c-1f7f3d1e2b10",
  title: "Twitch",
  url: "https://twitch.tv/juedsay",
  description: null,
  provider: "twitch",
  providerHandle: "juedsay",
  placement: "both",
  highlight: "top",
  kind: "article",
  previewImagePath: null,
};
const row = {
  handle: "juedsay",
  display_name: "Julián",
  show_handle: false,
  bio: "Streams y código",
  avatar_path: null,
  theme: "tecnico",
  color_mode: "light",
  accent: "cielo",
  link_shape: "pills",
  name_font: "nunito",
  sections: [
    {
      id: "3f0c7c4e-2a8f-4f63-9a3c-1f7f3d1e2b11",
      title: "Redes",
      showTitle: true,
      label: "Lado 1",
      links: [link],
    },
  ],
  unsectioned_links: [],
};

const styleTokens = {
  colors: {
    dark: { bg: "#0f1f26", surface: "#162b34", fg: "#eef6f4", accent: "#f7c873", live: "#ff9c8f" },
    light: { bg: "#f3f7f4", surface: "#ffffff", fg: "#10232b", accent: "#6b3a00", live: "#8a1029" },
  },
  nameFont: "nunito",
  linkShape: "pills",
  radius: 18,
};

describe("SupabasePublicPageReader", () => {
  it("convierte la fila de la vista en el modelo de la página", async () => {
    expect(await readerAnswering({ data: row, error: null }).getByHandle(handle)).toEqual({
      handle: "juedsay",
      displayName: "Julián",
      showHandle: false,
      bio: "Streams y código",
      avatarPath: null,
      theme: "tecnico",
      colorMode: "light",
      accent: "cielo",
      linkShape: "pills",
      nameFont: "nunito",
      customStyle: null,
      customStyleImages: {},
      sections: [{ ...row.sections[0], links: [{ ...link, featured: null, live: null }] }],
      unsectionedLinks: [],
    });
  });

  it("trae el estilo propio de la página con la base y sus tokens", async () => {
    const page = await readerAnswering({
      data: { ...row, custom_style: { base: "punto", tokens: styleTokens } },
      error: null,
    }).getByHandle(handle);
    expect(page?.customStyle).toEqual({ base: "punto", ...styleTokens });
    expect(page?.customStyleImages).toEqual({});
  });

  it("trae los archivos de sus imágenes de fondo; uno con otro formato no pasa", async () => {
    const id = "1a9e0000-0000-4000-8000-000000000001";
    const ownerId = "22222222-2222-4222-8222-222222222222";
    const reading = (format: string) =>
      readerAnswering({
        data: {
          ...row,
          custom_style: {
            base: "punto",
            tokens: styleTokens,
            images: { [id]: { ownerId, format } },
          },
        },
        error: null,
      }).getByHandle(handle);
    expect((await reading("webp"))?.customStyleImages).toEqual({
      [id]: { ownerId, format: "webp" },
    });
    await expect(reading("svg")).rejects.toThrow();
  });

  it("un estilo propio fuera de formato no llega al CSS: falla la lectura", async () => {
    const forged = {
      ...styleTokens,
      colors: { ...styleTokens.colors, dark: { ...styleTokens.colors.dark, bg: "#000;}*{x:y" } },
    };
    await expect(
      readerAnswering({
        data: { ...row, custom_style: { base: "punto", tokens: forged } },
        error: null,
      }).getByHandle(handle),
    ).rejects.toThrow();
  });

  it("una sección sin rótulo (fila de antes de la columna) usa el automático", async () => {
    const withoutLabel = {
      id: "3f0c7c4e-2a8f-4f63-9a3c-1f7f3d1e2b11",
      title: "Redes",
      showTitle: true,
      links: [],
    };
    const page = await readerAnswering({
      data: { ...row, sections: [withoutLabel] },
      error: null,
    }).getByHandle(handle);
    expect(page?.sections[0]?.label).toBeNull();
  });

  it("lee el directo en curso de un canal vigilado", async () => {
    const onAir = {
      ...link,
      live: {
        title: "Programando",
        startedAt: "2026-10-28T20:00:00+00:00",
        url: "https://www.twitch.tv/juedsay",
      },
    };
    const page = await readerAnswering({
      data: { ...row, sections: [], unsectioned_links: [onAir] },
      error: null,
    }).getByHandle(handle);
    expect(page?.unsectionedLinks[0]?.live).toEqual({
      title: "Programando",
      startedAt: "2026-10-28T20:00:00+00:00",
    });
  });

  it("lee lo destacado de un link de YouTube y si está fijado", async () => {
    const youtube = {
      ...link,
      provider: "youtube",
      providerHandle: "@juedsay",
      featured: {
        videoId: "aBcDeFgHiJk",
        kind: "short",
        title: "Un Short",
        publishedAt: "2026-10-27T10:00:00+00:00",
        durationSeconds: 45,
        mode: "pinned",
      },
    };
    const page = await readerAnswering({
      data: { ...row, sections: [], unsectioned_links: [youtube] },
      error: null,
    }).getByHandle(handle);
    expect(page?.unsectionedLinks[0]?.featured).toEqual({
      videoId: "aBcDeFgHiJk",
      kind: "short",
      title: "Un Short",
      publishedAt: "2026-10-27T10:00:00+00:00",
      durationSeconds: 45,
      pinned: true,
    });

    const broken = { ...youtube, featured: { ...youtube.featured, videoId: "../../x" } };
    await expect(
      readerAnswering({
        data: { ...row, sections: [], unsectioned_links: [broken] },
        error: null,
      }).getByHandle(handle),
    ).rejects.toThrow();
  });

  it("sin fila (no existe o está dado de baja) devuelve null", async () => {
    expect(await readerAnswering({ data: null, error: null }).getByHandle(handle)).toBeNull();
  });

  it("un error de la base se lanza", async () => {
    await expect(
      readerAnswering({ data: null, error: { code: "XX000", message: "caída" } }).getByHandle(
        handle,
      ),
    ).rejects.toThrow(/XX000/);
  });

  it("si la vista cambia de forma, falla en vez de mostrar datos a medias", async () => {
    const broken = { ...row, sections: [{ id: "x", title: "Redes" }] };
    await expect(
      readerAnswering({ data: broken, error: null }).getByHandle(handle),
    ).rejects.toThrow();
  });

  it("lista los handles de los perfiles activos", async () => {
    const reader = readerAnswering({ data: [{ handle: "a" }, { handle: "b" }], error: null });
    expect(await reader.listHandles()).toEqual(["a", "b"]);
  });

  it("un error al listar handles se lanza", async () => {
    const reader = readerAnswering({ data: null, error: { code: "XX000", message: "caída" } });
    await expect(reader.listHandles()).rejects.toThrow(/XX000/);
  });
});
