import type {
  CustomStyle,
  CustomStyleReader,
  CustomStyleWriter,
} from "@/application/ports/custom-style-repository";
import type { WriteError } from "@/application/ports/link-repository";
import { contrastReport, CUSTOM_STYLE_LIMIT, type CustomStyleTokens } from "@/domain/custom-style";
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
}
