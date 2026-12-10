// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { FormResult } from "@/actions/form-result";
import type { LinkMediaView } from "@/application/ports/link-media-repository";
import type { Link, OwnLinks, Section } from "@/application/ports/link-repository";
import { errorMessage } from "@/domain/errors";
import { DEFAULT_LINK_MEDIA, type LinkMedia } from "@/domain/link-media";
import { Editor } from "@/ui/islands/editor/Editor";
import type {
  EditorApi,
  LinkChanges,
  MediaChoice,
  NewLink,
  SectionChanges,
} from "@/ui/islands/editor/editor-api";
import { UNDO_WINDOW_MS } from "@/ui/islands/editor/UndoToast";

// jsdom no mide ni observa tamaños: dnd-kit usa ResizeObserver para ordenar.
// Se define antes de los imports (vi.hoisted). El arrastre real (mouse, toque y
// teclado) lo prueban los E2E en un navegador.
vi.hoisted(() => {
  globalThis.ResizeObserver = class {
    observe() {
      return undefined;
    }
    unobserve() {
      return undefined;
    }
    disconnect() {
      return undefined;
    }
  };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const REDES: Section = {
  id: "s-redes",
  title: "Redes",
  showTitle: true,
  label: null,
  visible: true,
  position: 0,
  version: 1,
};

function link(id: string, extra: Partial<Link> = {}): Link {
  return {
    id,
    sectionId: "s-redes",
    title: id,
    url: `https://plektia.app/${id}`,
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
    ...extra,
  };
}

const failure = (message: string, fields: Record<string, string> = {}): FormResult<Link> => ({
  ok: false,
  message,
  fields,
  values: {},
});

/** Servidor falso: guarda lo que se le pidió y responde con versiones nuevas. */
/** La carpeta del bucket de la cuenta de prueba. */
const OWNER = "44444444-4444-4444-8444-444444444444";

class FakeApi implements EditorApi {
  content: OwnLinks;
  created: NewLink[] = [];
  updates: { id: string; version: number; changes: LinkChanges }[] = [];
  deleted: string[] = [];
  deletedOnExit: string[] = [];
  /** Si está, la próxima escritura responde esto en lugar de guardar. */
  nextFailure: FormResult<Link> | null = null;

  constructor(content: OwnLinks) {
    this.content = content;
  }

  list() {
    return Promise.resolve(this.content);
  }

  /** Altas ya hechas por id de pedido: repetir uno devuelve lo mismo (como la base). */
  private readonly createdByRequest = new Map<string, Link | Section>();

  create({ id: requestId, ...newLink }: NewLink) {
    this.created.push({ id: requestId, ...newLink });
    const failed = this.takeFailure();
    if (failed) return Promise.resolve(failed);
    const replayed = this.createdByRequest.get(requestId) as Link | undefined;
    if (replayed) return Promise.resolve({ ok: true as const, value: replayed });
    const created = link(`nuevo-${String(this.created.length)}`, {
      ...newLink,
      position: this.content.links.length,
    });
    this.createdByRequest.set(requestId, created);
    this.content = { ...this.content, links: [...this.content.links, created] };
    return Promise.resolve({ ok: true as const, value: created });
  }

  update(target: { id: string; version: number }, changes: LinkChanges) {
    this.updates.push({ ...target, changes });
    const failed = this.takeFailure();
    if (failed) return Promise.resolve(failed);
    return Promise.resolve(this.save(target, changes));
  }

  setVisibility(target: { id: string; version: number }, visible: boolean) {
    const failed = this.takeFailure();
    if (failed) return Promise.resolve(failed);
    return Promise.resolve(this.save(target, { visible }));
  }

  delete(target: { id: string; version: number }): Promise<FormResult<void>> {
    this.deleted.push(target.id);
    this.content = {
      ...this.content,
      links: this.content.links.filter((candidate) => candidate.id !== target.id),
    };
    return Promise.resolve({ ok: true, value: undefined });
  }

  deleteOnExit(target: { id: string; version: number }) {
    this.deletedOnExit.push(target.id);
  }

  /** La configuración de medios guardada, por link (sin fila: la predeterminada). */
  media = new Map<string, LinkMedia>();

  getMedia(linkId: string): Promise<FormResult<LinkMediaView>> {
    const found = this.content.links.find((candidate) => candidate.id === linkId);
    if (!found) return Promise.resolve({ ok: false, message: "No está", fields: {}, values: {} });
    return Promise.resolve({
      ok: true,
      value: {
        linkId,
        provider: found.provider,
        providerHandle: found.providerHandle,
        media: this.media.get(linkId) ?? DEFAULT_LINK_MEDIA,
      },
    });
  }

  mediaSaves: { linkId: string; choice: MediaChoice }[] = [];

  /** Lo que devuelve "Traer vista previa" (o un error, si se lo cambia). */
  preview: FormResult<{ title: string | null; description: string | null }> = {
    ok: true,
    value: { title: "Cómo testeo RLS", description: "Con pgTAP, paso a paso" },
  };
  previewed: string[] = [];

  fetchPreview(url: string) {
    this.previewed.push(url);
    return Promise.resolve(this.preview);
  }

  /** jsdom no dibuja en un canvas: la imagen del artículo no se puede re-codificar acá. */
  fetchPreviewImage(): Promise<FormResult<{ dataUrl: string }>> {
    return Promise.resolve({ ok: false, message: "sin imagen en jsdom", fields: {}, values: {} });
  }

  uploadedImages: { id: string; type: string }[] = [];

  setPreviewImage(target: { id: string; version: number }, image: Blob) {
    this.uploadedImages.push({ id: target.id, type: image.type });
    return Promise.resolve(
      this.save(target, { previewImagePath: `${OWNER}/00000000-0000-4000-8000-000000000001.webp` }),
    );
  }

  /** Lo que devuelve "¿lo cambió una app?" en un conflicto. */
  appEdit: { appName: string; editedAt: string } | null = null;

  lastAppEdit() {
    return Promise.resolve(this.appEdit);
  }

  removePreviewImage(target: { id: string; version: number }) {
    return Promise.resolve(this.save(target, { previewImagePath: null }));
  }

  setMedia(linkId: string, choice: MediaChoice): Promise<FormResult<LinkMedia>> {
    this.mediaSaves.push({ linkId, choice });
    if (choice.featuredMode === "pinned" && choice.pinnedVideo === "no-es-un-video") {
      return Promise.resolve({
        ok: false,
        message: errorMessage("invalid_input"),
        fields: { pinnedVideo: "Pegá el link de un video o Short de YouTube." },
        values: {},
      });
    }
    const saved: LinkMedia = {
      watchLive: choice.watchLive,
      featuredMode: choice.featuredMode,
      pinnedVideoId: choice.pinnedVideo === null ? null : "dQw4w9WgXcQ",
    };
    this.media.set(linkId, saved);
    return Promise.resolve({ ok: true, value: saved });
  }

  moves: { sectionId: string | null; order: string[] }[] = [];

  /** Como la base: deja el grupo en ese orden y sube la versión de lo que se movió. */
  move(sectionId: string | null, order: readonly { id: string; version: number }[]) {
    this.moves.push({ sectionId, order: order.map((item) => item.id) });
    const failed = this.takeFailure();
    if (failed) return Promise.resolve(failed as unknown as FormResult<OwnLinks>);
    const ids = order.map((item) => item.id);
    this.content = {
      ...this.content,
      links: this.content.links.map((candidate) => {
        const position = ids.indexOf(candidate.id);
        return position === -1
          ? candidate
          : { ...candidate, sectionId, position, version: candidate.version + 1 };
      }),
    };
    return Promise.resolve({ ok: true as const, value: this.content });
  }

  sectionsDeleted: string[] = [];

  sectionRequests: string[] = [];

  createSection(title: string, requestId: string): Promise<FormResult<Section>> {
    this.sectionRequests.push(requestId);
    const replayed = this.createdByRequest.get(requestId) as Section | undefined;
    if (replayed) return Promise.resolve({ ok: true, value: replayed });
    if (title.trim() === "") {
      return Promise.resolve({
        ok: false,
        message: errorMessage("invalid_input"),
        fields: { title: "El título no puede estar vacío." },
        values: {},
      });
    }
    const created: Section = {
      id: `s-${title.toLowerCase()}`,
      title: title.trim(),
      showTitle: true,
      label: null,
      visible: true,
      position: this.content.sections.length,
      version: 1,
    };
    this.createdByRequest.set(requestId, created);
    this.content = { ...this.content, sections: [...this.content.sections, created] };
    return Promise.resolve({ ok: true, value: created });
  }

  sectionUpdates = 0;

  updateSection(
    target: { id: string; version: number },
    changes: SectionChanges,
  ): Promise<FormResult<Section>> {
    this.sectionUpdates += 1;
    const current = this.content.sections.find((candidate) => candidate.id === target.id);
    if (!current) return Promise.resolve(failure(errorMessage("not_found")) as never);
    if (current.version !== target.version) {
      return Promise.resolve(failure(errorMessage("conflict")) as never);
    }
    const saved = { ...current, ...changes, version: current.version + 1 };
    this.content = {
      ...this.content,
      sections: this.content.sections.map((candidate) =>
        candidate.id === target.id ? saved : candidate,
      ),
    };
    return Promise.resolve({ ok: true, value: saved });
  }

  sectionsDeletedOnExit: string[] = [];

  deleteSectionOnExit(target: { id: string; version: number }) {
    this.sectionsDeletedOnExit.push(target.id);
  }

  deleteSection(target: { id: string; version: number }): Promise<FormResult<OwnLinks>> {
    this.sectionsDeleted.push(target.id);
    this.content = {
      sections: this.content.sections.filter((candidate) => candidate.id !== target.id),
      links: this.content.links.map((candidate) =>
        candidate.sectionId === target.id ? { ...candidate, sectionId: null } : candidate,
      ),
    };
    return Promise.resolve({ ok: true, value: this.content });
  }

  reorders = 0;

  /** Como la base: con una versión vieja da conflicto; si no, sube la versión de cada una. */
  reorderSections(order: readonly { id: string; version: number }[]) {
    this.reorders += 1;
    const stale = order.some(
      (item) =>
        this.content.sections.find((candidate) => candidate.id === item.id)?.version !==
        item.version,
    );
    if (stale) return Promise.resolve(failure(errorMessage("conflict")) as never);
    const ids = order.map((item) => item.id);
    this.content = {
      ...this.content,
      sections: this.content.sections.map((candidate) => ({
        ...candidate,
        position: ids.indexOf(candidate.id),
        version: candidate.version + 1,
      })),
    };
    return Promise.resolve({ ok: true as const, value: this.content });
  }

  /** Como la base: si la versión leída no es la actual, da conflicto. */
  private save(target: { id: string; version: number }, changes: Partial<Link>): FormResult<Link> {
    const { id } = target;
    const current = this.content.links.find((candidate) => candidate.id === id);
    if (!current) return failure(errorMessage("not_found"));
    if (current.version !== target.version) return failure(errorMessage("conflict"));
    const saved = { ...current, ...changes, version: current.version + 1 };
    this.content = {
      ...this.content,
      links: this.content.links.map((candidate) => (candidate.id === id ? saved : candidate)),
    };
    return { ok: true, value: saved };
  }

  private takeFailure() {
    const failed = this.nextFailure;
    this.nextFailure = null;
    return failed;
  }
}

function setup(
  content: OwnLinks,
  {
    fakeTimers = false,
    sectionMark = null,
  }: { fakeTimers?: boolean; sectionMark?: string | null } = {},
) {
  if (fakeTimers) vi.useFakeTimers({ shouldAdvanceTime: true });
  const api = new FakeApi(content);
  render(<Editor api={api} initialContent={content} sectionMark={sectionMark} />);
  const user = userEvent.setup(
    fakeTimers ? { advanceTimers: (milliseconds) => vi.advanceTimersByTime(milliseconds) } : {},
  );
  return { api, user };
}

const TWO_LINKS: OwnLinks = {
  sections: [REDES],
  links: [link("twitch", { title: "Twitch" }), link("youtube", { title: "YouTube", position: 1 })],
};

/** Abre la edición de un link y toca "Borrar link". */
async function deleteLink(user: ReturnType<typeof userEvent.setup>, title: string) {
  await user.click(screen.getByRole("button", { name: `Editar ${title}` }));
  await user.click(screen.getByRole("button", { name: `Borrar link ${title}` }));
}

describe("Editor · agregar", () => {
  it("en un artículo, 'Traer vista previa' propone el título y la descripción", async () => {
    const { api, user } = setup({ sections: [], links: [] });
    await user.type(screen.getByLabelText("URL"), "https://medium.com/@juedsay/como-testeo-rls");
    await user.click(screen.getByRole("button", { name: "Traer vista previa" }));

    expect(api.previewed).toEqual(["https://medium.com/@juedsay/como-testeo-rls"]);
    expect(screen.getByLabelText("Título")).toHaveProperty("value", "Cómo testeo RLS");
    expect(screen.getByLabelText("Descripción")).toHaveProperty("value", "Con pgTAP, paso a paso");
    await user.click(screen.getByRole("button", { name: "Agregar link" }));
    expect(api.created.at(-1)).toMatchObject({
      title: "Cómo testeo RLS",
      description: "Con pgTAP, paso a paso",
    });
  });

  it("si el sitio no responde, lo dice y no toca lo escrito", async () => {
    const { api, user } = setup({ sections: [], links: [] });
    api.preview = { ok: false, message: "El sitio no respondió a tiempo.", fields: {}, values: {} };
    await user.type(screen.getByLabelText("URL"), "https://medium.com/@juedsay/como-testeo-rls");
    await user.clear(screen.getByLabelText("Título"));
    await user.type(screen.getByLabelText("Título"), "Mi nota");
    await user.click(screen.getByRole("button", { name: "Traer vista previa" }));

    expect(await screen.findByText("El sitio no respondió a tiempo.")).toBeTruthy();
    expect(screen.getByLabelText("Título")).toHaveProperty("value", "Mi nota");
  });

  it("si la URL cambia mientras se trae la vista previa, la respuesta se descarta", async () => {
    const { api, user } = setup({ sections: [], links: [] });
    let release: () => void = () => undefined;
    const answer = api.preview;
    api.fetchPreview = (url: string) => {
      api.previewed.push(url);
      return new Promise((resolve) => {
        release = () => {
          resolve(answer);
        };
      });
    };
    await user.type(screen.getByLabelText("URL"), "https://medium.com/@juedsay/como-testeo-rls");
    await user.click(screen.getByRole("button", { name: "Traer vista previa" }));
    // Mientras tanto, el dueño la cambia por otro artículo.
    await user.type(screen.getByLabelText("URL"), "-con-pgtap");
    release();

    expect(
      await screen.findByText("La dirección cambió: volvé a traer la vista previa."),
    ).toBeTruthy();
    // Lo del artículo anterior no se aplicó.
    expect(screen.getByLabelText("Título")).not.toHaveProperty("value", "Cómo testeo RLS");
    expect(screen.getByLabelText("Descripción")).toHaveProperty("value", "");
  });

  it("un sitio que no es artículo no ofrece la vista previa", async () => {
    const { user } = setup({ sections: [], links: [] });
    await user.type(screen.getByLabelText("URL"), "https://plektia.app/");
    expect(screen.queryByRole("button", { name: "Traer vista previa" })).toBeNull();
  });

  it("al editar un artículo, la vista previa completa los campos y los guarda", async () => {
    const { api, user } = setup({
      sections: [REDES],
      links: [link("nota", { title: "Nota", url: "https://medium.com/@juedsay/una-nota" })],
    });
    await user.click(screen.getByRole("button", { name: "Editar Nota" }));
    await user.click(screen.getByRole("button", { name: "Traer vista previa de Nota" }));

    await waitFor(() => {
      expect(api.updates.at(-1)?.changes).toEqual({
        title: "Cómo testeo RLS",
        description: "Con pgTAP, paso a paso",
      });
    });
  });

  it("al editar, si la URL cambia mientras llega la imagen, no se guarda lo del artículo anterior", async () => {
    const { api, user } = setup({
      sections: [REDES],
      links: [link("nota", { title: "Nota", url: "https://medium.com/@juedsay/una-nota" })],
    });
    api.preview = {
      ok: true,
      value: {
        title: "Cómo testeo RLS",
        description: "Con pgTAP, paso a paso",
        imageUrl: "https://medium.com/imagen.png",
      } as { title: string; description: string },
    };
    // La imagen tarda: responde cuando el test la libera.
    let releaseImage: () => void = () => undefined;
    api.fetchPreviewImage = () =>
      new Promise((resolve) => {
        releaseImage = () => {
          resolve({ ok: false, message: "sin imagen", fields: {}, values: {} });
        };
      });

    await user.click(screen.getByRole("button", { name: "Editar Nota" }));
    await user.click(screen.getByRole("button", { name: "Traer vista previa de Nota" }));
    const urlField = document.querySelector<HTMLInputElement>(
      '[data-link-id="nota"] input[type="url"]',
    );
    if (!urlField) throw new Error("falta el campo URL");
    await user.type(urlField, "-otra");
    releaseImage();

    expect(
      await screen.findByText("La dirección cambió: volvé a traer la vista previa."),
    ).toBeTruthy();
    expect(api.updates.some((update) => update.changes.title === "Cómo testeo RLS")).toBe(false);
  });

  it("con una red, alcanza el usuario: arma la URL, la muestra y recuerda la red", async () => {
    const { api, user } = setup({ sections: [], links: [] });
    await user.click(screen.getByRole("button", { name: "Instagram" }));

    const usernameField = screen.getByLabelText("Usuario de Instagram");
    await waitFor(() => {
      expect(document.activeElement).toBe(usernameField);
    });
    expect(screen.getByLabelText("Título")).toHaveProperty("value", "Instagram");
    await user.type(usernameField, "@juedsay");
    expect(screen.getByText("Se va a abrir instagram.com/juedsay")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Agregar link" }));

    expect(api.created.at(-1)).toMatchObject({
      title: "Instagram",
      url: "https://www.instagram.com/juedsay",
    });
    // Queda en Instagram, vacío y listo para otro.
    expect(screen.getByRole("button", { name: "Instagram" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(screen.getByLabelText("Usuario de Instagram")).toHaveProperty("value", "");
  });

  it("un usuario inválido se explica junto al campo y no llama al servidor", async () => {
    const { api, user } = setup({ sections: [], links: [] });
    await user.click(screen.getByRole("button", { name: "GitHub" }));
    await user.type(screen.getByLabelText("Usuario de GitHub"), "con espacios");
    await user.click(screen.getByRole("button", { name: "Agregar link" }));

    expect(api.created).toEqual([]);
    expect(screen.getByText(/no parece un usuario de GitHub/)).toBeTruthy();
    expect(screen.getByLabelText("Usuario de GitHub").getAttribute("aria-invalid")).toBe("true");
  });

  it("en 'Otro link', un perfil pegado se ofrece cargar como su red", async () => {
    const { user } = setup({ sections: [], links: [] });
    await user.type(screen.getByLabelText("URL"), "https://www.tiktok.com/@juedsay");
    await user.click(screen.getByRole("button", { name: "Cargarlo como TikTok" }));

    expect(screen.getByLabelText("Usuario de TikTok")).toHaveProperty("value", "juedsay");
    expect(screen.getByText("Se va a abrir tiktok.com/@juedsay")).toBeTruthy();
  });

  it("'Más…' muestra el resto de las redes y pasa el foco a la primera", async () => {
    const { user } = setup({ sections: [], links: [] });
    expect(screen.queryByRole("button", { name: "LinkedIn" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Más…" }));

    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Kick" }));
    await user.click(screen.getByRole("button", { name: "LinkedIn" }));
    expect(screen.getByText("linkedin.com/in/")).toBeTruthy();
  });

  it("propone el título desde la URL y lo agrega en su sección", async () => {
    const { api, user } = setup({ sections: [REDES], links: [] });

    await user.type(screen.getByLabelText("URL"), "https://www.instagram.com/juedsay/");
    expect(screen.getByLabelText("Título")).toHaveProperty("value", "Instagram");
    await user.selectOptions(screen.getByLabelText("Sección"), "Redes");
    await user.click(screen.getByRole("button", { name: "Agregar link" }));

    expect(api.created).toEqual([
      {
        id: expect.stringMatching(/^[0-9a-f-]{36}$/) as unknown,
        title: "Instagram",
        url: "https://www.instagram.com/juedsay/",
        sectionId: "s-redes",
        kind: null,
      },
    ]);
    const redes = screen.getByRole("region", { name: "Redes" });
    expect(within(redes).getByText("Instagram")).toBeTruthy();
    // El formulario queda listo para el siguiente, con el foco en la URL.
    expect(screen.getByLabelText("URL")).toHaveProperty("value", "");
    expect(document.activeElement).toBe(screen.getByLabelText("URL"));
    await waitFor(() => {
      expect(editorStatus()).toBe("Instagram: agregado");
    });
  });

  it("dos envíos seguidos (doble Enter) crean un solo link", async () => {
    const { api, user } = setup({ sections: [], links: [] });
    await user.type(screen.getByLabelText("URL"), "https://github.com/juedsay");
    const form = screen.getByLabelText("URL").closest("form");
    if (!form) throw new Error("falta el formulario");
    fireEvent.submit(form);
    fireEvent.submit(form);

    await waitFor(() => {
      expect(editorStatus()).toBe("GitHub: agregado");
    });
    expect(api.created).toHaveLength(1);
    expect(screen.getAllByText("GitHub", { selector: LINK_TITLE })).toHaveLength(1);
  });

  it("reintentar tras un error va con el mismo id; el link siguiente, con otro", async () => {
    const { api, user } = setup({ sections: [], links: [] });
    api.nextFailure = failure("Sin conexión. Probá de nuevo.", {});
    await user.type(screen.getByLabelText("URL"), "https://github.com/juedsay");
    await user.click(screen.getByRole("button", { name: "Agregar link" }));
    await user.click(screen.getByRole("button", { name: "Agregar link" }));
    await user.type(screen.getByLabelText("URL"), "https://www.twitch.tv/juedsay");
    await user.click(screen.getByRole("button", { name: "Agregar link" }));

    const [failed, retried, next] = api.created.map((request) => request.id);
    expect(retried).toBe(failed);
    expect(next).not.toBe(retried);
  });

  it("un título escrito a mano no se pisa al cambiar la URL", async () => {
    const { user } = setup({ sections: [], links: [] });
    await user.type(screen.getByLabelText("Título"), "Mi canal");
    await user.type(screen.getByLabelText("URL"), "https://github.com/juedsay");
    expect(screen.getByLabelText("Título")).toHaveProperty("value", "Mi canal");
  });

  it("los errores de validación quedan junto al campo", async () => {
    const { api, user } = setup({ sections: [], links: [] });
    api.nextFailure = failure(errorMessage("invalid_input"), {
      url: "La URL tiene que empezar con https://",
    });
    await user.type(screen.getByLabelText("URL"), "http://inseguro.test");
    await user.click(screen.getByRole("button", { name: "Agregar link" }));

    expect(screen.getByRole("alert").textContent).toBe(errorMessage("invalid_input"));
    expect(screen.getByLabelText("URL").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("La URL tiene que empezar con https://")).toBeTruthy();
  });

  it("sin links, invita a agregar el primero", () => {
    setup({ sections: [], links: [] });
    expect(screen.getByText(/Todavía no hay links/)).toBeTruthy();
  });
});

describe("Editor · editar en el lugar", () => {
  it("abre la fila, guarda al salir del campo y anuncia 'Guardado'", async () => {
    const { api, user } = setup({
      sections: [REDES],
      links: [link("twitch", { title: "Twitch" })],
    });

    await user.click(screen.getByRole("button", { name: "Editar Twitch" }));
    const title = screen.getByLabelText("Título", { selector: "#" + CSS.escape(focusedId()) });
    expect(document.activeElement).toBe(title);
    await user.clear(title);
    await user.type(title, "Twitch en vivo");
    await user.tab();

    expect(api.updates).toEqual([
      { id: "twitch", version: 1, changes: { title: "Twitch en vivo" } },
    ]);
    await waitFor(() => {
      expect(editorStatus()).toBe("Guardado");
    });
    expect(screen.getAllByText("Twitch en vivo").length).toBeGreaterThan(0);
  });

  it("guarda de a uno: dos campos seguidos con el servidor lento no pierden lo escrito", async () => {
    const { api, user } = setup({
      sections: [REDES],
      links: [link("twitch", { title: "Twitch" })],
    });
    // El servidor responde recién cuando el test lo libera.
    const pending: (() => void)[] = [];
    const sent: { version: number; changes: LinkChanges }[] = [];
    const saveNow = api.update.bind(api);
    api.update = (target, changes) => {
      sent.push({ version: target.version, changes });
      return new Promise((resolve) => {
        pending.push(() => {
          void saveNow(target, changes).then(resolve);
        });
      });
    };

    await user.click(screen.getByRole("button", { name: "Editar Twitch" }));
    await user.type(document.activeElement as HTMLElement, " TV");
    await user.tab(); // sale del título: primer guardado, todavía sin respuesta
    await user.type(document.activeElement as HTMLElement, "/nuevo");
    await user.tab(); // sale de la URL: queda en espera, no se manda en paralelo
    expect(sent).toEqual([{ version: 1, changes: { title: "Twitch TV" } }]);

    pending.shift()?.();
    await waitFor(() => {
      expect(sent).toHaveLength(2);
    });
    // El segundo sale con la versión que devolvió el primero.
    expect(sent[1]).toEqual({
      version: 2,
      changes: { url: "https://plektia.app/twitch/nuevo" },
    });
    pending.shift()?.();
    await waitFor(() => {
      expect(api.content.links[0]).toMatchObject({
        title: "Twitch TV",
        url: "https://plektia.app/twitch/nuevo",
        version: 3,
      });
    });
    // Lo escrito sigue en el formulario.
    const panel = document.querySelector(".editor-link-panel:not([hidden])");
    expect(within(panel as HTMLElement).getByLabelText("URL")).toHaveProperty(
      "value",
      "https://plektia.app/twitch/nuevo",
    );
  });

  it("salir de un campo sin cambios no llama al servidor", async () => {
    const { api, user } = setup({
      sections: [REDES],
      links: [link("twitch", { title: "Twitch" })],
    });
    await user.click(screen.getByRole("button", { name: "Editar Twitch" }));
    await user.tab();
    await user.tab();
    expect(api.updates).toEqual([]);
  });

  it("'Listo' cierra la edición y devuelve el foco al botón", async () => {
    const { user } = setup({ sections: [REDES], links: [link("twitch", { title: "Twitch" })] });
    await user.click(screen.getByRole("button", { name: "Editar Twitch" }));
    const done = screen.getByRole("button", { name: "Listo Twitch" });
    expect(done.getAttribute("aria-expanded")).toBe("true");
    await user.click(done);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Editar Twitch" }));
  });

  it("un conflicto de versión ofrece recargar y muestra la última versión", async () => {
    const { api, user } = setup({
      sections: [REDES],
      links: [link("twitch", { title: "Twitch" })],
    });
    await user.click(screen.getByRole("button", { name: "Editar Twitch" }));
    // Mientras tanto, otro (por ejemplo el MCP) lo cambió.
    api.content = {
      sections: [REDES],
      links: [link("twitch", { title: "Twitch (MCP)", version: 2 })],
    };
    const title = screen.getByLabelText("Título", { selector: "#" + CSS.escape(focusedId()) });
    await user.type(title, "!");
    await user.tab();

    expect(screen.getByRole("alert").textContent).toContain(errorMessage("conflict"));
    await user.click(screen.getByRole("button", { name: "Recargar" }));
    await waitFor(() => {
      expect(screen.getByText("Twitch (MCP)")).toBeTruthy();
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("Editor · mostrar u ocultar", () => {
  it("oculta un link, lo marca y lo anuncia", async () => {
    const { user } = setup({ sections: [REDES], links: [link("twitch", { title: "Twitch" })] });
    await user.click(screen.getByRole("button", { name: "Ocultar Twitch" }));

    expect(screen.getByText("Oculto")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mostrar Twitch" })).toBeTruthy();
    await waitFor(() => {
      expect(editorStatus()).toBe("Twitch: oculto");
    });
  });

  it("si no hay conexión, lo dice y no cambia nada", async () => {
    const { api, user } = setup({
      sections: [REDES],
      links: [link("twitch", { title: "Twitch" })],
    });
    api.setVisibility = () => Promise.reject(new Error("sin red"));
    await user.click(screen.getByRole("button", { name: "Ocultar Twitch" }));

    expect(screen.getByRole("alert").textContent).toContain("revisá tu conexión");
    expect(screen.queryByText("Oculto")).toBeNull();
  });
});

describe("Editor · editado desde una app", () => {
  it("en un conflicto, dice qué app conectada cambió el link", async () => {
    const { api, user } = setup({
      sections: [REDES],
      links: [link("twitch", { title: "Twitch" })],
    });
    api.appEdit = {
      appName: "Claude",
      editedAt: new Date(Date.now() - 2 * 60_000).toISOString(),
    };
    api.nextFailure = failure(errorMessage("conflict"));
    await user.click(screen.getByRole("button", { name: "Ocultar Twitch" }));

    expect(await screen.findByText(/Lo cambió «Claude» hace 2 min/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Recargar" })).toBeTruthy();
  });

  it.each([
    [10_000, "hace un momento"],
    [90 * 60_000, "hace 1 h"],
  ])("hace %i ms se dice '%s'", async (ago, label) => {
    const { api, user } = setup({
      sections: [REDES],
      links: [link("twitch", { title: "Twitch" })],
    });
    api.appEdit = { appName: "Claude", editedAt: new Date(Date.now() - ago).toISOString() };
    api.nextFailure = failure(errorMessage("conflict"));
    await user.click(screen.getByRole("button", { name: "Ocultar Twitch" }));
    expect(await screen.findByText(new RegExp(`Lo cambió «Claude» ${label}`))).toBeTruthy();
  });

  it("si no fue una app, queda el aviso de siempre", async () => {
    const { api, user } = setup({
      sections: [REDES],
      links: [link("twitch", { title: "Twitch" })],
    });
    api.nextFailure = failure(errorMessage("conflict"));
    await user.click(screen.getByRole("button", { name: "Ocultar Twitch" }));

    expect(await screen.findByRole("button", { name: "Recargar" })).toBeTruthy();
    expect(screen.queryByText(/Lo cambió/)).toBeNull();
  });
});

describe("Editor · dónde se ve", () => {
  it("pasa un link a la fila de íconos, lo marca y lo anuncia", async () => {
    const { api, user } = setup({
      sections: [REDES],
      links: [link("twitch", { title: "Twitch" })],
    });
    await user.click(screen.getByRole("button", { name: "Editar Twitch" }));
    await user.click(screen.getByRole("radio", { name: /^Como ícono/ }));

    await waitFor(() => {
      expect(editorStatus()).toBe("Twitch: como ícono");
    });
    expect(api.updates.at(-1)?.changes).toEqual({ placement: "icon" });
    expect(screen.getByText("Ícono")).toBeTruthy();
    expect(screen.getByRole("radio", { name: /^Como ícono/ })).toHaveProperty("checked", true);
  });

  it("elegir dónde se ve justo después de escribir espera el guardado: no da conflicto", async () => {
    const { api, user } = setup({
      sections: [REDES],
      links: [link("twitch", { title: "Twitch" })],
    });
    // El servidor responde el primer guardado recién cuando el test lo libera.
    let releaseSave: () => void = () => undefined;
    const saveNow = api.update.bind(api);
    let held = false;
    api.update = (target, changes) => {
      if (held) return saveNow(target, changes);
      held = true;
      return new Promise((resolve) => {
        releaseSave = () => {
          void saveNow(target, changes).then(resolve);
        };
      });
    };

    await user.click(screen.getByRole("button", { name: "Editar Twitch" }));
    await user.type(document.activeElement as HTMLElement, " TV");
    // Elegir la ubicación saca el foco del título: arranca el guardado del texto.
    await user.click(screen.getByRole("radio", { name: /^Como ícono/ }));
    releaseSave();

    await waitFor(() => {
      expect(editorStatus()).toBe("Twitch TV: como ícono");
    });
    expect(api.updates.map((update) => [update.version, update.changes])).toEqual([
      [1, { title: "Twitch TV" }],
      [2, { placement: "icon" }],
    ]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("si el guardado en curso da un error de campo, el cambio en fila no lo esconde", async () => {
    const { api, user } = setup({
      sections: [REDES],
      links: [link("twitch", { title: "Twitch" })],
    });
    let releaseSave: () => void = () => undefined;
    const saveNow = api.update.bind(api);
    let held = false;
    api.update = (target, changes) => {
      if (held) return saveNow(target, changes);
      held = true;
      return new Promise((resolve) => {
        releaseSave = () => {
          void saveNow(target, changes).then(resolve);
        };
      });
    };

    await user.click(screen.getByRole("button", { name: "Editar Twitch" }));
    await user.type(document.activeElement as HTMLElement, " TV");
    await user.click(screen.getByRole("radio", { name: /^Como ícono/ }));
    api.nextFailure = {
      ok: false,
      message: "Revisá los campos marcados.",
      fields: { title: "El título es muy largo." },
      values: {},
    };
    releaseSave();

    await waitFor(() => {
      expect(editorStatus()).toBe("Twitch: como ícono");
    });
    // El título sigue marcado: lo escrito no se guardó y hay que corregirlo.
    expect(screen.getByText("El título es muy largo.")).toBeTruthy();
    expect(document.querySelector('[data-link-id="twitch"] [aria-invalid="true"]')).not.toBeNull();
  });

  it("destaca un link arriba de todo, lo marca y lo anuncia", async () => {
    const { api, user } = setup({
      sections: [REDES],
      links: [link("twitch", { title: "Twitch" })],
    });
    await user.click(screen.getByRole("button", { name: "Editar Twitch" }));
    await user.click(screen.getByRole("radio", { name: /^Arriba de todo/ }));

    await waitFor(() => {
      expect(editorStatus()).toBe("Twitch: arriba de todo");
    });
    expect(api.updates.at(-1)?.changes).toEqual({ highlight: "top" });
    expect(screen.getByText("Arriba")).toBeTruthy();
  });

  it("con 3 arriba de todo, explica el límite en lugar del mensaje general", async () => {
    const { api, user } = setup({
      sections: [REDES],
      links: [link("twitch", { title: "Twitch" })],
    });
    api.nextFailure = {
      ok: false,
      message: errorMessage("limit_reached"),
      fields: {},
      values: {},
    };
    await user.click(screen.getByRole("button", { name: "Editar Twitch" }));
    await user.click(screen.getByRole("radio", { name: /^Arriba de todo/ }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Ya tenés 3 links arriba de todo",
    );
  });

  it("un link que es solo ícono no se puede destacar", async () => {
    const { user } = setup({
      sections: [REDES],
      links: [link("twitch", { title: "Twitch", placement: "icon" })],
    });
    await user.click(screen.getByRole("button", { name: "Editar Twitch" }));

    // El fieldset deshabilitado deshabilita sus opciones.
    expect(screen.getByRole("radio", { name: /^Arriba de todo/ }).matches(":disabled")).toBe(true);
    expect(screen.getByText("Solo se destaca un link que está en la lista.")).toBeTruthy();
  });

  it("fija el tipo del link, y 'Automático' vuelve a deducirlo de la URL", async () => {
    const { api, user } = setup({
      sections: [REDES],
      links: [link("blog", { title: "Mi nota", url: "https://plektia.app/" })],
    });
    await user.click(screen.getByRole("button", { name: "Editar Mi nota" }));
    const kind = screen.getByRole("combobox", { name: "Tipo de Mi nota" });
    expect(kind).toHaveProperty("value", "");
    expect(within(kind).getByRole("option", { name: "Automático (Sitio)" })).toBeTruthy();

    await user.selectOptions(kind, "article");
    await waitFor(() => {
      expect(editorStatus()).toBe("Mi nota: artículo");
    });
    expect(api.updates.at(-1)?.changes).toEqual({ kind: "article" });

    await user.selectOptions(kind, "");
    await waitFor(() => {
      expect(api.updates.at(-1)?.changes).toEqual({ kind: null });
    });
  });

  it("un artículo con imagen la muestra al editarlo, y 'Sacar imagen' la saca", async () => {
    const { user } = setup({
      sections: [REDES],
      links: [
        link("nota", {
          title: "Nota",
          url: "https://medium.com/@juedsay/una-nota",
          previewImagePath: `${OWNER}/00000000-0000-4000-8000-000000000009.webp`,
        }),
      ],
    });
    await user.click(screen.getByRole("button", { name: "Editar Nota" }));
    expect(screen.getByRole("img", { name: "Imagen de la vista previa de Nota" })).toHaveProperty(
      "src",
      expect.stringContaining(`/link-previews/${OWNER}/`) as unknown,
    );
    await user.click(screen.getByRole("button", { name: "Sacar imagen de Nota" }));

    await waitFor(() => {
      expect(editorStatus()).toBe("Nota: imagen sacada");
    });
    expect(screen.queryByRole("img", { name: "Imagen de la vista previa de Nota" })).toBeNull();
  });

  it("elegir el lugar que ya tiene no llama al servidor", async () => {
    const { api, user } = setup({
      sections: [REDES],
      links: [link("twitch", { title: "Twitch" })],
    });
    await user.click(screen.getByRole("button", { name: "Editar Twitch" }));
    await user.click(screen.getByRole("radio", { name: /^En la lista/ }));

    expect(api.updates).toEqual([]);
  });
});

/** Los títulos de los links del editor (los botones de redes repiten sus nombres). */
const LINK_TITLE = ".editor-link-title";

/** El id del elemento con foco (el campo recién abierto). */
function focusedId(): string {
  return document.activeElement?.id ?? "";
}

describe("Editor · borrar y deshacer", () => {
  it("borrar lo saca al instante, pasa el foco al siguiente y lo envía a los 6 s", async () => {
    const { api, user } = setup(TWO_LINKS, { fakeTimers: true });
    await deleteLink(user, "Twitch");

    expect(screen.queryByText("Twitch", { selector: LINK_TITLE })).toBeNull();
    expect(screen.getByText("Twitch borrado")).toBeTruthy();
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Editar YouTube" }));
    });
    expect(api.deleted).toEqual([]);

    await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS);
    expect(api.deleted).toEqual(["twitch"]);
    await waitFor(() => {
      expect(screen.queryByText("Twitch borrado")).toBeNull();
    });
  });

  it("'Deshacer' lo devuelve a su lugar y no se borra", async () => {
    const { api, user } = setup(TWO_LINKS, { fakeTimers: true });
    await deleteLink(user, "Twitch");
    await user.click(screen.getByRole("button", { name: "Deshacer" }));

    const titles = [...document.querySelectorAll(".editor-link-title")].map(
      (title) => title.textContent,
    );
    expect(titles).toEqual(["Twitch", "YouTube"]);
    await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS * 2);
    expect(api.deleted).toEqual([]);
  });

  it("con el foco en el aviso, la cuenta se pausa (tiempo ajustable)", async () => {
    const { api, user } = setup(TWO_LINKS, { fakeTimers: true });
    await deleteLink(user, "Twitch");
    // Después de borrar, el foco pasa al link siguiente (en el próximo cuadro);
    // recién ahí se lleva el foco al aviso, como haría una persona.
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Editar YouTube" }));
    });
    screen.getByRole("button", { name: "Deshacer" }).focus();

    await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS * 2);
    expect(api.deleted).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Deshacer" }));
    expect(screen.getByText("Twitch", { selector: LINK_TITLE })).toBeTruthy();
  });

  it("si se cierra la pestaña durante los 6 s, el borrado sale igual (keepalive)", async () => {
    const { api, user } = setup(TWO_LINKS, { fakeTimers: true });
    await deleteLink(user, "Twitch");
    window.dispatchEvent(new Event("pagehide"));
    expect(api.deletedOnExit).toEqual(["twitch"]);
  });

  it("un cambio nuevo deja firme el borrado anterior", async () => {
    const { api, user } = setup(TWO_LINKS, { fakeTimers: true });
    await deleteLink(user, "Twitch");
    await user.click(screen.getByRole("button", { name: "Ocultar YouTube" }));
    await waitFor(() => {
      expect(api.deleted).toEqual(["twitch"]);
    });
    expect(document.querySelector(".undo-toast-message")?.textContent).toBe("YouTube: oculto");
  });

  it("borrar justo después de editar espera el guardado y borra con la versión nueva", async () => {
    const { api, user } = setup(TWO_LINKS, { fakeTimers: true });
    // El servidor responde el guardado recién cuando el test lo libera.
    let releaseSave: () => void = () => undefined;
    const saveNow = api.update.bind(api);
    api.update = (target, changes) =>
      new Promise((resolve) => {
        releaseSave = () => {
          void saveNow(target, changes).then(resolve);
        };
      });

    await user.click(screen.getByRole("button", { name: "Editar Twitch" }));
    await user.type(document.activeElement as HTMLElement, " TV");
    // Tocar "Borrar" saca el foco del título: arranca el guardado.
    await user.click(screen.getByRole("button", { name: "Borrar link Twitch" }));
    // Todavía no se borró: espera a que termine el guardado.
    expect(document.querySelector('[data-link-id="twitch"]')).not.toBeNull();

    releaseSave();
    await waitFor(() => {
      expect(document.querySelector(".undo-toast-message")?.textContent).toBe("Twitch TV borrado");
    });
    await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS);
    await waitFor(() => {
      expect(api.deleted).toEqual(["twitch"]);
    });
    // Sin conflicto: el link no vuelve.
    expect(screen.queryByText("Twitch TV")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("deshacer una edición vuelve a los valores anteriores con un cambio nuevo", async () => {
    const { api, user } = setup(TWO_LINKS, { fakeTimers: true });
    await user.click(screen.getByRole("button", { name: "Editar Twitch" }));
    await user.type(document.activeElement as HTMLElement, " TV");
    await user.tab();
    await waitFor(() => {
      expect(api.content.links[0]?.title).toBe("Twitch TV");
    });

    await user.click(screen.getByRole("button", { name: "Deshacer" }));
    await waitFor(() => {
      expect(api.content.links[0]).toMatchObject({ title: "Twitch", version: 3 });
    });
    expect(api.updates.at(-1)).toEqual({ id: "twitch", version: 2, changes: { title: "Twitch" } });
  });
});

/** La región en vivo del editor (dnd-kit suma la suya para el arrastre). */
function editorStatus(): string {
  return document.querySelector("[data-editor-status]")?.textContent ?? "";
}

describe("Editor · mover sin arrastrar (botones)", () => {
  const PROYECTOS: Section = { ...REDES, id: "s-proyectos", title: "Proyectos", position: 1 };
  const THREE: OwnLinks = {
    sections: [REDES, PROYECTOS],
    links: [
      link("twitch", { title: "Twitch" }),
      link("youtube", { title: "YouTube", position: 1 }),
      link("github", { title: "GitHub", sectionId: "s-proyectos" }),
    ],
  };
  const titlesIn = (group: string) =>
    [
      ...(screen
        .getByRole("heading", { name: group })
        .closest("section")
        ?.querySelectorAll(".editor-link-title") ?? []),
    ].map((title) => title.textContent);

  it("'Bajar' lo baja un lugar y manda el orden completo del grupo", async () => {
    const { api, user } = setup(THREE, { fakeTimers: true });
    await user.click(screen.getByRole("button", { name: "Editar Twitch" }));
    expect(screen.getByRole("button", { name: "Subir Twitch" })).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("button", { name: "Bajar Twitch" }));

    await waitFor(() => {
      expect(titlesIn("Redes")).toEqual(["YouTube", "Twitch"]);
    });
    expect(api.moves).toEqual([{ sectionId: "s-redes", order: ["youtube", "twitch"] }]);
    expect(document.querySelector(".undo-toast-message")?.textContent).toBe("Twitch movido");
  });

  it("la sección elegida lo lleva al final de esa sección; 'Deshacer' lo devuelve", async () => {
    const { api, user } = setup(THREE, { fakeTimers: true });
    await user.click(screen.getByRole("button", { name: "Editar Twitch" }));
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Sección de Twitch" }),
      "Proyectos",
    );

    await waitFor(() => {
      expect(titlesIn("Proyectos")).toEqual(["GitHub", "Twitch"]);
    });
    expect(api.moves.at(-1)).toEqual({ sectionId: "s-proyectos", order: ["github", "twitch"] });

    await user.click(screen.getByRole("button", { name: "Deshacer" }));
    await waitFor(() => {
      expect(titlesIn("Redes")).toEqual(["Twitch", "YouTube"]);
    });
    expect(api.moves.at(-1)).toEqual({ sectionId: "s-redes", order: ["twitch", "youtube"] });
  });

  it("si el servidor no lo acepta, vuelve a su lugar y lo anuncia", async () => {
    const { api, user } = setup(THREE, { fakeTimers: true });
    await user.click(screen.getByRole("button", { name: "Editar Twitch" }));
    api.nextFailure = failure(errorMessage("conflict"));
    await user.click(screen.getByRole("button", { name: "Bajar Twitch" }));

    await waitFor(() => {
      expect(editorStatus()).toContain("No pudimos mover Twitch");
    });
    expect(titlesIn("Redes")).toEqual(["Twitch", "YouTube"]);
  });
});

describe("Editor · secciones", () => {
  const PROYECTOS: Section = { ...REDES, id: "s-proyectos", title: "Proyectos", position: 1 };
  const CONTENT: OwnLinks = {
    sections: [REDES, PROYECTOS],
    links: [link("twitch", { title: "Twitch" })],
  };
  const sectionTitles = () =>
    [...document.querySelectorAll(".editor-group-title")].map((title) => title.textContent);

  it("crea una sección al final; un nombre vacío se rechaza junto al campo", async () => {
    const { user } = setup(CONTENT);
    await user.click(screen.getByRole("button", { name: "Crear sección" }));
    expect(screen.getByText("El título no puede estar vacío.")).toBeTruthy();

    await user.type(screen.getByLabelText("Nueva sección"), "Artículos");
    await user.click(screen.getByRole("button", { name: "Crear sección" }));
    await waitFor(() => {
      expect(sectionTitles()).toEqual(["Redes", "Proyectos", "Artículos", "Sin sección"]);
    });
    expect(screen.getByLabelText("Nueva sección")).toHaveProperty("value", "");
  });

  it("doble clic en 'Ocultar sección': un solo pedido, sin conflicto, y 'Deshacer' la vuelve a mostrar", async () => {
    const { api, user } = setup(CONTENT);
    await user.click(screen.getByRole("button", { name: "Opciones de la sección Redes" }));
    const hide = screen.getByRole("button", { name: "Ocultar sección" });
    fireEvent.click(hide);
    fireEvent.click(hide);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Mostrar sección" })).toBeTruthy();
    });
    expect(screen.queryByText(errorMessage("conflict"))).toBeNull();
    expect(api.sectionUpdates).toBe(1);

    await user.click(screen.getByRole("button", { name: "Deshacer" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Ocultar sección" })).toBeTruthy();
    });
  });

  const ARTICULOS: Section = { ...REDES, id: "s-articulos", title: "Artículos", position: 2 };

  it("doble clic en 'Bajar sección' (los dos al mismo destino) la baja un lugar, sin conflicto", async () => {
    const { api, user } = setup({ ...CONTENT, sections: [REDES, PROYECTOS, ARTICULOS] });
    await user.click(screen.getByRole("button", { name: "Opciones de la sección Redes" }));
    const down = screen.getByRole("button", { name: "Bajar sección" });
    fireEvent.click(down);
    fireEvent.click(down);

    await waitFor(() => {
      expect(sectionTitles()).toEqual(["Proyectos", "Redes", "Artículos", "Sin sección"]);
    });
    expect(api.reorders).toBe(1);
    expect(screen.queryByText(/No pudimos mover/)).toBeNull();
  });

  it("'Bajar sección' dos veces la baja dos lugares; el segundo parte de la versión nueva", async () => {
    const { api, user } = setup({ ...CONTENT, sections: [REDES, PROYECTOS, ARTICULOS] });
    await user.click(screen.getByRole("button", { name: "Opciones de la sección Redes" }));
    await user.click(screen.getByRole("button", { name: "Bajar sección" }));
    await user.click(screen.getByRole("button", { name: "Bajar sección" }));

    await waitFor(() => {
      expect(sectionTitles()).toEqual(["Proyectos", "Artículos", "Redes", "Sin sección"]);
    });
    expect(api.reorders).toBe(2);
    expect(screen.queryByText(/No pudimos mover/)).toBeNull();
  });

  it("dos envíos seguidos crean una sola sección", async () => {
    const { api, user } = setup(CONTENT);
    await user.type(screen.getByLabelText("Nueva sección"), "Artículos");
    const form = screen.getByLabelText("Nueva sección").closest("form");
    if (!form) throw new Error("falta el formulario");
    fireEvent.submit(form);
    fireEvent.submit(form);

    await waitFor(() => {
      expect(sectionTitles()).toEqual(["Redes", "Proyectos", "Artículos", "Sin sección"]);
    });
    expect(api.sectionRequests).toHaveLength(1);
  });

  it("renombra al salir del campo, oculta y deshace", async () => {
    const { api, user } = setup(CONTENT, { fakeTimers: true });
    await user.click(screen.getByRole("button", { name: "Opciones de la sección Redes" }));
    const name = screen.getByLabelText("Nombre de la sección");
    expect(document.activeElement).toBe(name);
    await user.clear(name);
    await user.type(name, "Mis redes");
    await user.tab();
    await waitFor(() => {
      expect(sectionTitles()[0]).toBe("Mis redes");
    });

    await user.click(screen.getByRole("button", { name: "Ocultar sección" }));
    await waitFor(() => {
      expect(screen.getByText("Oculta")).toBeTruthy();
    });
    await user.click(screen.getByRole("button", { name: "Deshacer" }));
    await waitFor(() => {
      expect(api.content.sections[0]?.visible).toBe(true);
    });
  });

  it("'Mostrar el nombre en la página' se guarda al tildar", async () => {
    const { api, user } = setup(CONTENT);
    await user.click(screen.getByRole("button", { name: "Opciones de la sección Redes" }));
    await user.click(screen.getByRole("checkbox", { name: /Mostrar el nombre en la página/ }));
    await waitFor(() => {
      expect(api.content.sections[0]?.showTitle).toBe(false);
    });
  });

  it("el rótulo solo aparece si el estilo numera las secciones", async () => {
    const { user } = setup(CONTENT);
    await user.click(screen.getByRole("button", { name: "Opciones de la sección Redes" }));
    expect(screen.queryByRole("textbox", { name: "Rótulo" })).toBeNull();
  });

  it("el rótulo se guarda al salir, se deshace, y vacío vuelve al del estilo", async () => {
    const { api, user } = setup(CONTENT, { sectionMark: "Lado A" });
    await user.click(screen.getByRole("button", { name: "Opciones de la sección Redes" }));
    const label = screen.getByRole("textbox", { name: "Rótulo" });
    expect(label.getAttribute("placeholder")).toBe("Lado A");

    await user.type(label, "  Cara 1 ");
    await user.tab();
    await waitFor(() => {
      expect(api.content.sections[0]?.label).toBe("Cara 1");
    });
    // Salir otra vez sin cambios no manda nada (idempotente).
    const updates = api.sectionUpdates;
    await user.click(label);
    await user.tab();
    expect(api.sectionUpdates).toBe(updates);

    await user.click(screen.getByRole("button", { name: "Deshacer" }));
    await waitFor(() => {
      expect(api.content.sections[0]?.label).toBeNull();
    });

    await user.clear(label);
    await user.type(label, "Cara 2");
    await user.tab();
    await waitFor(() => {
      expect(api.content.sections[0]?.label).toBe("Cara 2");
    });
    await user.clear(label);
    await user.tab();
    await waitFor(() => {
      expect(api.content.sections[0]?.label).toBeNull();
    });
  });

  it("'Bajar sección' la mueve y manda el orden completo", async () => {
    const { user } = setup(CONTENT);
    await user.click(screen.getByRole("button", { name: "Opciones de la sección Redes" }));
    expect(screen.getByRole("button", { name: "Subir sección" })).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("button", { name: "Bajar sección" }));
    await waitFor(() => {
      expect(sectionTitles()).toEqual(["Proyectos", "Redes", "Sin sección"]);
    });
  });

  it("borrar la saca al instante, sus links pasan a 'Sin sección' y se envía a los 6 s", async () => {
    const { api, user } = setup(CONTENT, { fakeTimers: true });
    await user.click(screen.getByRole("button", { name: "Opciones de la sección Redes" }));
    await user.click(screen.getByRole("button", { name: "Borrar sección" }));

    expect(sectionTitles()).toEqual(["Proyectos", "Sin sección"]);
    expect(
      screen
        .getByRole("heading", { name: "Sin sección" })
        .closest("section")
        ?.textContent.includes("Twitch"),
    ).toBe(true);
    expect(api.sectionsDeleted).toEqual([]);

    await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS);
    expect(api.sectionsDeleted).toEqual(["s-redes"]);
  });

  it("'Deshacer' la devuelve con sus links y no se borra", async () => {
    const { api, user } = setup(CONTENT, { fakeTimers: true });
    await user.click(screen.getByRole("button", { name: "Opciones de la sección Redes" }));
    await user.click(screen.getByRole("button", { name: "Borrar sección" }));
    await user.click(screen.getByRole("button", { name: "Deshacer" }));

    expect(sectionTitles()).toEqual(["Redes", "Proyectos", "Sin sección"]);
    await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS * 2);
    expect(api.sectionsDeleted).toEqual([]);
  });

  it("'Deshacer' no pierde un link agregado mientras tanto", async () => {
    const { user } = setup(CONTENT, { fakeTimers: true });
    await user.click(screen.getByRole("button", { name: "Opciones de la sección Redes" }));
    await user.click(screen.getByRole("button", { name: "Borrar sección" }));
    await user.type(screen.getByLabelText("URL"), "https://www.instagram.com/juedsay/");
    await user.click(screen.getByRole("button", { name: "Agregar link" }));
    await user.click(screen.getByRole("button", { name: "Deshacer" }));

    expect(sectionTitles()).toEqual(["Redes", "Proyectos", "Sin sección"]);
    expect(screen.getByText("Instagram", { selector: LINK_TITLE })).toBeTruthy();
  });

  it("si se cierra la pestaña durante los 6 s, el borrado de la sección sale igual", async () => {
    const { api, user } = setup(CONTENT, { fakeTimers: true });
    await user.click(screen.getByRole("button", { name: "Opciones de la sección Redes" }));
    await user.click(screen.getByRole("button", { name: "Borrar sección" }));
    window.dispatchEvent(new Event("pagehide"));
    expect(api.sectionsDeletedOnExit).toEqual(["s-redes"]);

    await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS);
    expect(api.sectionsDeleted).toEqual([]);
  });
});

describe("Editor · canal en vivo y contenido destacado", () => {
  const CHANNELS: OwnLinks = {
    sections: [REDES],
    links: [
      link("youtube", {
        title: "YouTube",
        url: "https://www.youtube.com/@canal",
        provider: "youtube",
        providerHandle: "@canal",
      }),
      link("twitch", {
        title: "Twitch",
        url: "https://www.twitch.tv/canal",
        provider: "twitch",
        providerHandle: "canal",
        position: 1,
      }),
      link("blog", { title: "Blog", position: 2 }),
    ],
  };

  it("cada link muestra solo lo que admite", async () => {
    const { user } = setup(CHANNELS);

    await user.click(screen.getByRole("button", { name: "Editar YouTube" }));
    expect(
      (await screen.findByLabelText<HTMLInputElement>(/Transmito en este canal/)).checked,
    ).toBe(false);
    expect(screen.getByRole<HTMLInputElement>("radio", { name: /Último video/ }).checked).toBe(
      true,
    );
    await user.click(screen.getByRole("button", { name: "Listo YouTube" }));

    await user.click(screen.getByRole("button", { name: "Editar Twitch" }));
    await screen.findByLabelText(/Transmito en este canal/);
    expect(screen.queryByRole("group", { name: "Contenido destacado" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Listo Twitch" }));

    await user.click(screen.getByRole("button", { name: "Editar Blog" }));
    expect(screen.queryByLabelText(/Transmito en este canal/)).toBeNull();
  });

  it("se guarda al tocar, con la configuración completa, y lo anuncia", async () => {
    const { api, user } = setup(CHANNELS);
    await user.click(screen.getByRole("button", { name: "Editar YouTube" }));

    await user.click(await screen.findByLabelText(/Transmito en este canal/));
    await user.click(screen.getByRole("radio", { name: /Último Short/ }));

    await waitFor(() => {
      expect(api.mediaSaves).toEqual([
        {
          linkId: "youtube",
          choice: { watchLive: true, featuredMode: "latest_video", pinnedVideo: null },
        },
        {
          linkId: "youtube",
          choice: { watchLive: true, featuredMode: "latest_short", pinnedVideo: null },
        },
      ]);
    });
    await waitFor(() => {
      expect(editorStatus()).toBe("YouTube: guardado");
    });
  });

  it("'Fijado' espera el video, lo guarda al salir del campo y marca un link inválido", async () => {
    const { api, user } = setup(CHANNELS);
    await user.click(screen.getByRole("button", { name: "Editar YouTube" }));

    await user.click(await screen.findByRole("radio", { name: /Fijado/ }));
    expect(api.mediaSaves).toEqual([]);

    const pinned = screen.getByLabelText("Video para fijar");
    await user.type(pinned, "no-es-un-video");
    await user.tab();
    await screen.findByText("Pegá el link de un video o Short de YouTube.", {
      selector: ".field-error",
    });
    expect(pinned.getAttribute("aria-invalid")).toBe("true");

    await user.clear(pinned);
    await user.type(pinned, "https://youtu.be/dQw4w9WgXcQ");
    await user.tab();
    await waitFor(() => {
      expect(api.mediaSaves.at(-1)).toEqual({
        linkId: "youtube",
        choice: {
          watchLive: false,
          featuredMode: "pinned",
          pinnedVideo: "https://youtu.be/dQw4w9WgXcQ",
        },
      });
    });
    expect(pinned.getAttribute("aria-invalid")).toBeNull();

    // Salir otra vez sin cambiar nada no vuelve a guardar.
    const saves = api.mediaSaves.length;
    await user.click(pinned);
    await user.tab();
    expect(api.mediaSaves).toHaveLength(saves);
  });

  it("muestra lo guardado al abrir", async () => {
    const content = CHANNELS;
    const api = new FakeApi(content);
    api.media.set("youtube", {
      watchLive: true,
      featuredMode: "pinned",
      pinnedVideoId: "dQw4w9WgXcQ",
    });
    render(<Editor api={api} initialContent={content} />);
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Editar YouTube" }));
    expect(
      (await screen.findByLabelText<HTMLInputElement>(/Transmito en este canal/)).checked,
    ).toBe(true);
    expect(screen.getByRole<HTMLInputElement>("radio", { name: /Fijado/ }).checked).toBe(true);
    expect(screen.getByLabelText<HTMLInputElement>("Video para fijar").value).toBe(
      "https://youtu.be/dQw4w9WgXcQ",
    );
  });

  it("si no puede leer la configuración, lo dice", async () => {
    const { api, user } = setup(CHANNELS);
    api.getMedia = () => Promise.reject(new Error("sin red"));

    await user.click(screen.getByRole("button", { name: "Editar YouTube" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/revisá tu conexión/);
  });
});
