import { createClient } from "@supabase/supabase-js";
import { describe, expect, inject, it } from "vitest";

import { getPublicPage } from "@/application/public/get-public-page";
import type { Database } from "@/infrastructure/supabase/database.types";
import { SupabasePublicPageReader } from "@/infrastructure/supabase/supabase-public-page-reader";

const supabase = inject("supabase");

// Como un visitante: sin sesión, con la clave pública. Lee el seed.
const anon = createClient<Database>(supabase.url, supabase.publishableKey, {
  auth: { persistSession: false },
});
const getPage = getPublicPage({ pages: new SupabasePublicPageReader(anon) });

describe("página pública contra Supabase local (seed)", () => {
  it("devuelve el perfil con secciones y links en orden, en una consulta", async () => {
    const result = await getPage("juedsay");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.displayName).toBeTruthy();
    expect(result.value.showHandle).toBe(true);
    expect(result.value.sections.length).toBeGreaterThan(0);
    for (const section of result.value.sections) {
      for (const link of section.links) expect(link.url).toMatch(/^(https:\/\/|mailto:)/);
    }
  });

  it("trae el estilo propio de la página: la base y sus tokens, sin nombre ni autor", async () => {
    const result = await getPage("miembro-demo");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.customStyle).toEqual({
      base: "punto",
      colors: {
        dark: {
          bg: "#0f1f26",
          surface: "#162b34",
          fg: "#eef6f4",
          accent: "#f7c873",
          live: "#ff9c8f",
        },
        light: {
          bg: "#f3f7f4",
          surface: "#ffffff",
          fg: "#10232b",
          accent: "#6b3a00",
          live: "#8a1029",
        },
      },
      nameFont: "nunito",
      linkShape: "pills",
      radius: 18,
    });
  });

  it("una página sin estilo propio no trae ninguno", async () => {
    const result = await getPage("juedsay");
    expect(result.ok && result.value.customStyle).toBeNull();
  });

  it("un handle que no existe da not_found", async () => {
    expect(await getPage("nadie-existe")).toEqual({ ok: false, error: "not_found" });
  });

  it("lista los handles activos para el sitemap", async () => {
    const handles = await new SupabasePublicPageReader(anon).listHandles();
    expect(handles).toContain("juedsay");
  });
});
