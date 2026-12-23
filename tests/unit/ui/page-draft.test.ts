// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import type { PublicPage } from "@/application/ports/public-page-reader";
import { startingStyle } from "@/domain/custom-style";
import { DRAFT_PARAM, draftPreviewUrl, draftStyleId, withDraft } from "@/ui/view/page-draft";

const PAGE: PublicPage = {
  handle: "juedsay",
  displayName: "Julián",
  showHandle: true,
  bio: "Hola",
  avatarPath: null,
  theme: "tecnico",
  colorMode: "auto",
  accent: "hueso",
  linkShape: "rows",
  nameFont: "bricolage",
  customStyle: null,
  customStyleImages: {},
  sections: [],
  unsectionedLinks: [],
};

const draft = (values: Record<string, string>) =>
  new URLSearchParams({ [DRAFT_PARAM]: "", ...values });

describe("withDraft", () => {
  it("sin la marca de borrador, la página como está guardada", () => {
    expect(withDraft(PAGE, new URLSearchParams({ theme: "punto" }))).toBe(PAGE);
  });

  it("aplica lo que trae el formulario", () => {
    const shown = withDraft(
      PAGE,
      draft({
        displayName: "Juli",
        bio: "Otra bio",
        theme: "punto",
        colorMode: "dark",
        accent: "coral",
        linkShape: "pills",
        nameFont: "fraunces",
        showHandle: "on",
      }),
    );
    expect(shown).toMatchObject({
      displayName: "Juli",
      bio: "Otra bio",
      theme: "punto",
      colorMode: "dark",
      accent: "coral",
      linkShape: "pills",
      nameFont: "fraunces",
      showHandle: true,
    });
    expect(shown.handle).toBe("juedsay");
  });

  it("un checkbox sin marcar no viaja: oculta el @handle", () => {
    expect(withDraft(PAGE, draft({ theme: "tecnico" })).showHandle).toBe(false);
  });

  it("un campo inválido queda como está guardado; el resto se aplica", () => {
    const shown = withDraft(PAGE, draft({ displayName: "", theme: "punto", showHandle: "on" }));
    expect(shown.displayName).toBe("Julián");
    expect(shown.theme).toBe("punto");
  });

  it("un estilo que no existe o no está disponible no se aplica", () => {
    expect(withDraft(PAGE, draft({ theme: "inventado", showHandle: "on" })).theme).toBe("tecnico");
  });

  it("una bio vacía la saca", () => {
    expect(withDraft(PAGE, draft({ bio: "", showHandle: "on" })).bio).toBeNull();
  });
});

describe("draftPreviewUrl", () => {
  it("lleva la marca y solo los campos que cambian cómo se ve", () => {
    const form = new FormData();
    form.set("pageId", "11111111-1111-4111-8111-111111111111");
    form.set("theme", "punto");
    form.set("displayName", "Juli & co");
    const url = new URL(draftPreviewUrl("/admin/vista-previa", form), "https://plektia.test");
    expect(url.pathname).toBe("/admin/vista-previa");
    expect(url.searchParams.has(DRAFT_PARAM)).toBe(true);
    expect(url.searchParams.get("theme")).toBe("punto");
    expect(url.searchParams.get("displayName")).toBe("Juli & co");
    expect(url.searchParams.has("pageId")).toBe(false);
  });
});

describe("withDraft con estilos propios", () => {
  const STYLE_ID = "7d3e2f1a-0b9c-4d8e-a7f6-5e4d3c2b1a09";
  const LANA = startingStyle("punto", "Mi lana");
  const WITH_STYLE: PublicPage = { ...PAGE, theme: "punto", customStyle: LANA };

  it("draftStyleId es el id elegido; una variante o sin borrador, null", () => {
    expect(draftStyleId(draft({ theme: STYLE_ID }))).toBe(STYLE_ID);
    expect(draftStyleId(draft({ theme: "punto" }))).toBeNull();
    expect(draftStyleId(new URLSearchParams({ theme: STYLE_ID }))).toBeNull();
  });

  it("muestra el estilo elegido, con su base y los demás cambios", () => {
    expect(withDraft(PAGE, draft({ theme: STYLE_ID, displayName: "Juli" }), LANA)).toMatchObject({
      displayName: "Juli",
      theme: "punto",
      customStyle: LANA,
    });
  });

  it("elegir una variante saca el estilo propio", () => {
    expect(withDraft(WITH_STYLE, draft({ theme: "subte" }))).toMatchObject({
      theme: "subte",
      customStyle: null,
    });
  });

  it("un estilo que no es de la cuenta se ignora: queda lo guardado", () => {
    expect(withDraft(WITH_STYLE, draft({ theme: STYLE_ID }))).toMatchObject({
      theme: "punto",
      customStyle: LANA,
    });
  });
});
