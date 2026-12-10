// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { FormResult } from "@/actions/form-result";
import type { Link } from "@/application/ports/link-repository";
import { AddLinkForm } from "@/ui/islands/editor/AddLinkForm";
import type { EditorApi } from "@/ui/islands/editor/editor-api";

// jsdom no dibuja en un canvas: la imagen re-codificada se simula, así el
// formulario llega a tener una imagen elegida para guardar.
vi.mock("@/ui/view/preview-image", () => ({
  reencodePreviewImage: () =>
    Promise.resolve({
      blob: new Blob(["webp"], { type: "image/webp" }),
      dataUrl: "data:image/webp;base64,AAAA",
    }),
}));

afterEach(cleanup);

const ARTICLE = "https://medium.com/@juedsay/como-testeo-rls";

const created: Link = {
  id: "nuevo",
  sectionId: null,
  title: "Cómo testeo RLS",
  url: ARTICLE,
  description: null,
  provider: "generic",
  providerHandle: null,
  tags: [],
  visible: true,
  placement: "list",
  highlight: "none",
  kind: null,
  previewImagePath: null,
  position: 0,
  version: 1,
};

describe("Agregar un artículo con imagen", () => {
  it("el formulario queda bloqueado hasta que se guarda la imagen: otro clic no duplica ni se pierde lo escrito", async () => {
    const creates: unknown[] = [];
    let releaseImage: () => void = () => undefined;
    const api = {
      fetchPreview: () =>
        Promise.resolve({
          ok: true,
          value: { title: "Cómo testeo RLS", description: null, imageUrl: "https://x/img.png" },
        }),
      fetchPreviewImage: () =>
        Promise.resolve({ ok: true, value: { dataUrl: "data:image/png;base64,AAAA" } }),
      create: (link: unknown) => {
        creates.push(link);
        return Promise.resolve({ ok: true, value: created });
      },
      // La subida de la imagen es lenta: responde cuando el test la libera.
      setPreviewImage: () =>
        new Promise<FormResult<Link>>((resolve) => {
          releaseImage = () => {
            resolve({ ok: true, value: { ...created, version: 2 } });
          };
        }),
    } as unknown as EditorApi;
    const onCreated = vi.fn();
    const user = userEvent.setup();
    render(<AddLinkForm api={api} sections={[]} onCreated={onCreated} />);

    await user.type(screen.getByLabelText("URL"), ARTICLE);
    await user.click(screen.getByRole("button", { name: "Traer vista previa" }));
    await screen.findByText("Listo: revisá el título, la descripción y la imagen.");
    await user.click(screen.getByRole("button", { name: "Agregar link" }));

    // El link ya se creó y la imagen se está subiendo: el botón sigue bloqueado.
    const button = await screen.findByRole("button", { name: "Agregando…" });
    expect(button).toHaveProperty("disabled", true);
    await user.click(button);
    expect(creates).toHaveLength(1);
    // Los campos tampoco se tocan: al terminar se limpian y lo escrito se perdería.
    expect(screen.getByLabelText("URL").matches(":disabled")).toBe(true);

    releaseImage();
    await waitFor(() => {
      expect(onCreated).toHaveBeenCalledWith({ ...created, version: 2 });
    });
    expect(screen.getByRole("button", { name: "Agregar link" })).toHaveProperty("disabled", false);
    expect(screen.getByLabelText("URL").matches(":disabled")).toBe(false);
    expect(creates).toHaveLength(1);
  });
});
