import type {
  CustomStyle,
  CustomStyleReader,
  CustomStyleWriter,
} from "@/application/ports/custom-style-repository";
import type { WriteError } from "@/application/ports/link-repository";
import {
  contrastReport,
  CUSTOM_STYLE_LIMIT,
  type CustomStyleTokens,
  type StyleSettings,
} from "@/domain/custom-style";
import { err, ok, type Result } from "@/domain/result";

/** Estilos en memoria: imita el límite y el id único. Las garantías reales las prueba la base. */
export class InMemoryCustomStyleRepository implements CustomStyleReader, CustomStyleWriter {
  styles: CustomStyle[] = [];
  /** Un estilo creado "a la vez" por otro pedido (simula el doble clic simultáneo). */
  createdByConcurrentRequest: CustomStyle | null = null;
  private nextId = 1;

  listOwn(): Promise<readonly CustomStyle[]> {
    return Promise.resolve([...this.styles].reverse());
  }

  createStyle(style: CustomStyleTokens, id?: string): Promise<Result<CustomStyle, WriteError>> {
    if (this.createdByConcurrentRequest) {
      this.styles.push(this.createdByConcurrentRequest);
      this.createdByConcurrentRequest = null;
    }
    if (this.styles.length >= CUSTOM_STYLE_LIMIT) return Promise.resolve(err("limit_reached"));
    if (this.styles.some((existing) => existing.id === id)) return Promise.resolve(err("conflict"));
    const created: CustomStyle = {
      ...style,
      id: id ?? `00000000-0000-4000-8000-${String(this.nextId++).padStart(12, "0")}`,
      meetsAaa: contrastReport(style.colors).meetsAaa,
      version: 1,
      pages: [],
    };
    this.styles.push(created);
    return Promise.resolve(ok(created));
  }

  renameStyle(id: string, version: number, name: string): Promise<Result<CustomStyle, WriteError>> {
    return Promise.resolve(this.update(id, version, { name }));
  }

  updateSettings(
    id: string,
    version: number,
    settings: StyleSettings,
  ): Promise<Result<CustomStyle, WriteError>> {
    const { meetsAaa } = contrastReport(settings.colors);
    return Promise.resolve(this.update(id, version, { ...settings, meetsAaa }));
  }

  private update(
    id: string,
    version: number,
    changes: Partial<CustomStyle>,
  ): Result<CustomStyle, WriteError> {
    const index = this.styles.findIndex((style) => style.id === id);
    const current = this.styles[index];
    if (!current) return err("not_found");
    if (current.version !== version) return err("conflict");
    const updated: CustomStyle = { ...current, ...changes, version: version + 1 };
    this.styles[index] = updated;
    return ok(updated);
  }

  deleteStyle(id: string, version: number): Promise<Result<void, WriteError>> {
    const current = this.styles.find((style) => style.id === id);
    if (!current) return Promise.resolve(err("not_found"));
    if (current.version !== version) return Promise.resolve(err("conflict"));
    this.styles = this.styles.filter((style) => style.id !== id);
    return Promise.resolve(ok(undefined));
  }
}
