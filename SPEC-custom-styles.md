# Spec: `custom-styles` — V1

> Módulo del [mapa de capacidades](CAPABILITY-MAP.md), primero de la línea "estilos propios"
> (`custom-styles` → `ai-styles` → `style-sharing` → `style-showcase` → `style-marketplace`).
> Extiende [`styles`](SPEC-styles.md) y [`appearance`](SPEC-appearance.md), sobre el contrato de
> tokens de [DESIGN.md](DESIGN.md). Hereda las convenciones de [`platform`](SPEC-platform.md).
> Estado: **aprobado (2026-12-05)** e **implementado (2026-12-19)**, tareas 39a a 39h. Decisiones
> tomadas en la sesión de preguntas del 2026-12-05.

## Objetivo

Que el dueño arme **su propio estilo** a partir de uno de los diez, con sus colores, su
tipografía y su forma, lo guarde en **"Mis estilos"** y lo use en cualquiera de sus páginas.

Esta entrega no tiene IA ni galería: fija el **formato de un estilo propio** (los tokens y sus
reglas) y el editor manual. Las entregas siguientes producen y comparten exactamente ese formato:
la IA genera los mismos tokens (`ai-styles`), y compartir copia los mismos tokens (`style-sharing`).
Si el formato está bien acá, lo demás se monta encima sin cambiarlo.

### Historias

1. **Crear:** en Panel → Estilos, "Crear estilo" pide un nombre y el estilo de base (uno de los
   diez). Arranca con los valores de esa base y se ve en una vista previa en vivo.
2. **Editar:** cambio los colores de claro y de oscuro, la tipografía de los nombres, la forma de
   los links y el redondeo. Cada cambio se ve en la vista previa antes de guardar.
3. **Contraste:** si un par de colores no llega a AAA, el editor lo marca junto al color, dice qué
   contraste tiene y ofrece el tono más cercano que cumple. **Puedo guardar igual** (decisión del
   2026-12-05: avisa, no bloquea).
4. **Usar:** en Panel → Página, "Estilo" muestra primero "Mis estilos" y después las diez
   variantes. Elegir uno propio lo aplica a esa página con el flujo de hoy (vista previa,
   guardar, descartar).
5. **Mantener:** puedo duplicar, renombrar y borrar mis estilos. Borrar uno que usa alguna página
   pide confirmación y esas páginas vuelven al estilo de base del que salió.
6. **Tope:** hasta **20 estilos propios** por cuenta.

## Qué es un estilo propio (el formato)

Un estilo propio es **una base más tokens**. No hay CSS escrito por el usuario (ni por la IA, más
adelante): el CSS lo arma siempre el código de Plektia a partir de valores validados.

| Parte | Qué es | Validación |
|---|---|---|
| `base` | Una de las diez variantes (`tecnico`, `punto`, …). Aporta la estructura y la **pieza firma** (hilo, retazos, chinches, carretes…): es la biblioteca curada de piezas de esta V1 | Una de `AVAILABLE_THEMES` |
| `name` | Nombre del estilo | Línea segura de 1 a 40 caracteres (`safeLine`) |
| `colors.dark` y `colors.light` | Cinco colores por modo: `bg`, `surface`, `fg`, `accent`, `live` | Solo `#rrggbb` |
| `nameFont` | Tipografía de los nombres | Una de `NAME_FONTS` |
| `linkShape` | Forma de los links | Una de `LINK_SHAPES` |
| `radius` | Redondeo de tarjetas y pastillas de la página | Entero de 0 a 24 (px) |

**Cinco colores por modo, no los doce del contrato.** El resto de los tokens de DESIGN.md se
**derivan** en el dominio con reglas fijas:
- `fg-muted` es `fg` mezclado hacia `bg`;
- `line` y `line-soft` son `fg` sobre `bg` a dos intensidades;
- `focus` y `selection-bg` son `fg`, y `selection-fg` es `bg`;
- `live-ink` es `bg` o `fg`, el que contraste más con `live`;
- `thread` es `accent`.

Así el editor tiene 10 controles en vez de 24, y la IA (entrega 2) produce solo 10 valores.

**El CSS de un estilo propio** lo arma `customStyleCss(id, tokens)` con valores ya validados, en
tres bloques, cada uno con un selector propio de su modo:

- `[data-theme][data-custom-style="<id>"]`: oscuro, más el redondeo;
- `…[data-mode="light"]`: claro;
- `@media (prefers-color-scheme: light) { …[data-mode="auto"] }`: automático en claro.

Cada selector tiene más especificidad que el de la base para ese mismo modo (`[data-theme="x"]` y
`[data-theme="x"][data-mode="light"]`), así que el estilo propio pisa a la base en los tres casos,
sin depender del orden. Va en línea en la página, después de la hoja de su base, con el hash en la
CSP como ya se hace con las variantes (`insertStyleHash`). Ningún
texto del usuario llega al CSS: el nombre no se usa ahí, y los colores pasan por la expresión
`^#[0-9a-f]{6}$` antes de serializarse.

**Contraste AAA.** `contrastReport(tokens)` mide, en cada modo, los mismos pares que hoy mide
`tests/unit/ui/theme-tokens.test.ts`: texto, texto apagado y acento sobre `bg` y sobre `surface`, y
`live-ink` sobre `live`. Devuelve qué pares no llegan, su contraste y el tono más cercano que
cumple. El resultado se guarda (`meets_aaa`), porque `style-sharing` lo necesita para la etiqueta
"Contraste bajo".

## Datos

Tabla `public.custom_styles`:

| Columna | Tipo | Notas |
|---|---|---|
| `id` | uuid | |
| `owner_id` | uuid → `profiles` | `on delete cascade` |
| `name` | text | check de línea segura, 1–40 |
| `base` | `profile_theme` | |
| `tokens` | jsonb | colores, tipografía, forma y redondeo; check de forma con una función `immutable` |
| `meets_aaa` | boolean | lo calcula el servidor, nunca el cliente |
| `version` | integer | concurrencia optimista, como links y secciones |
| `created_at` y `updated_at` | timestamptz | |

- **`pages.custom_style_id`:** uuid → `custom_styles`, nullable, `on delete set null`. Si es nulo, la
  página usa `pages.theme` como hoy. Si no, la página usa `base` de ese estilo más sus tokens.
- **Un estilo solo en páginas de su dueño:** trigger que lo valida al asignarlo.
- **Tope de 20:** trigger con `pg_advisory_xact_lock` por cuenta, como `limit_top_links`. Error
  `PL429`.
- **RLS:** el dueño lee y escribe los suyos.
  - Lectura con `owner_read_allowed()`.
  - Escritura con `disabled` y `client_id is null`, para que el barrido `0031_write_guards` lo cubra
    solo.
  - Escritura por grants de columna: `owner_id`, `meets_aaa` y `version` no se escriben desde el
    cliente.
- **Lectura pública:** la vista `public_page_v` suma la base y los tokens del estilo de la página.
  Nunca el nombre ni el id del autor.
- **Caché:** editar o borrar un estilo purga cada página que lo usa (`purgeProfile` por handle).

## Panel

- **Panel → Estilos** (`/admin/estilos`), entrada nueva en la navegación:
  - la lista de "Mis estilos", con una miniatura (la misma de la grilla de Página, con los tokens
    propios);
  - el nombre, la base, la marca "Contraste bajo" si `meets_aaa` es falso, y las páginas que lo usan;
  - acciones: editar, duplicar, renombrar y borrar.
- **Editor** (`/admin/estilos/nuevo` y `/admin/estilos/{id}`):
  - el mismo esqueleto que Página: vista previa en vivo al lado o en hoja, barra flotante de
    guardado, descartar y atajos;
  - **colores:** un selector de color con campo hex por token, en dos solapas (Oscuro y Claro), con
    el aviso de contraste junto a cada color y el botón "Usar el más cercano que cumple";
  - **tipografía, forma y redondeo:** las fichas compactas de Página.
- **Vista previa:** `/admin/vista-previa?customStyle=<tokens en JSON>&colorMode=<modo>`, validados
  con el mismo esquema que al guardar. Lo inválido se ignora.
- **Página → Estilo:** primero aparece la fila "Mis estilos" (con "Crear estilo" al final) y después
  las familias de hoy. Elegir uno propio guarda `custom_style_id` y deja `theme` en su base.
  El acento, la forma y la tipografía los define ese estilo: se ocultan y un aviso lleva a editarlo.
  Elegir una variante lo quita y los vuelve a mostrar.
- **Idempotencia:**
  - crear lleva un id generado en el cliente, así un doble clic no crea dos;
  - borrar es idempotente;
  - editar exige la versión leída.

## Página pública

- El `body` lleva `data-theme="<base>"` y, si hay un estilo propio, `data-custom-style`. El CSS del
  estilo propio va en línea, después del de la base, y pisa solo los tokens.
- `effectiveAppearance` se aplica igual: la tipografía y la forma del estilo propio tienen que estar
  entre las que admite su base, y si no, se usan las de la base. El editor solo ofrece las que
  admite la base.
- **Presupuesto:** el bloque en línea pesa unos 600 bytes. La CI (Lighthouse) tiene que seguir en
  verde en `/miembro-demo` con un estilo propio asignado en el seed.

## MCP y CLI

`get_page` informa el nombre del estilo propio en `page.customStyle` (`null` si la página usa uno de
Plektia). Es el único cambio: crear o editar estilos desde una app de IA queda para `ai-styles`.

## Tech stack

Es el de hoy: Astro 7.3 (el editor es un formulario con un script chico, sin isla de React), Zod 4, Supabase (Postgres, RLS y
pgTAP), Cloudflare Workers, Vitest y Playwright. **Sin dependencias nuevas**: el selector de color es
`<input type="color">` nativo, más un campo hex, y el contraste se calcula con la fórmula de WCAG
que ya usa `theme-tokens.test.ts`.

## Comandos

```
Desarrollo:   pnpm dev
Tipos:        pnpm check
Lint:         pnpm lint
Unitarios:    pnpm test            (cobertura: pnpm test:coverage, mínimo 80 % de ramas)
Integración:  pnpm test:integration
Base:         pnpm db:reset && pnpm test:db && pnpm db:advisors
E2E:          pnpm test:e2e
Rendimiento:  pnpm build && pnpm exec astro preview --port 4323 && pnpm perf http://127.0.0.1:4323
Tipos de BD:  pnpm db:types
```

## Estructura

```
src/domain/custom-style.ts               → esquema, derivación de tokens, contraste AAA, CSS
src/application/styles/                  → crear, editar, duplicar, borrar, listar, asignar a una página
src/application/ports/custom-style-repository.ts
src/infrastructure/supabase/supabase-custom-style-repository.ts
src/pages/admin/estilos/                 → lista y editor
src/ui/scripts/style-editor.ts            → contraste en vivo y vista previa del editor
supabase/migrations/20261219000000_custom_styles.sql
supabase/tests/0034_custom_styles.test.sql
tests/unit/domain/custom-style.test.ts
tests/e2e/custom-styles.spec.ts
```

## Estilo de código

Como el resto del repo: dominio puro sin dependencias de infraestructura, nombres descriptivos en
castellano en los comentarios, `Result` en vez de excepciones para errores esperables, y Zod en la
frontera.

```ts
/** Un color de un estilo propio: solo `#rrggbb`, en minúsculas. */
const HexColor = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, { error: "Tiene que ser un color como #1f1813." })
  .transform((value) => value.toLowerCase());
```

## Pruebas

- **Dominio (Vitest):**
  - el esquema acepta y rechaza;
  - la derivación da siempre los doce tokens;
  - `contrastReport` coincide con los pares y valores de `theme-tokens.test.ts` cuando se le pasan
    los colores de una variante actual;
  - "el más cercano que cumple" cumple de verdad;
  - `customStyleCss` nunca emite nada fuera de `#rrggbb`, ni con entradas armadas para inyectar
    (`}`, `;`, `url(`, `</style>`).
- **Base (pgTAP):**
  - RLS: otra cuenta no lee ni escribe, una app de IA no escribe, y una cuenta dada de baja tampoco;
  - el tope de 20 resiste dos pedidos a la vez;
  - no se puede asignar a una página el estilo de otro;
  - borrar un estilo deja la página en su base;
  - `public_page_v` no expone el nombre ni el autor;
  - el barrido `0031_write_guards` sigue en verde.
- **Integración:** el repositorio contra Supabase local (concurrencia optimista e idempotencia al
  crear).
- **E2E (Playwright):**
  - crear un estilo desde una base, cambiar colores y ver la vista previa;
  - guardar con contraste bajo (se avisa y se guarda);
  - asignarlo a una página y verlo en la pública, en claro y en oscuro;
  - borrarlo y ver que la página vuelve a la base;
  - el tope de 20;
  - axe sin violaciones en el panel; en la pública, axe sin violaciones cuando el estilo cumple
    AAA.
- **Rendimiento:** Lighthouse en verde con un estilo propio en el seed.

## Límites

- **Siempre:**
  - validar los tokens en el servidor con el mismo esquema del cliente;
  - armar el CSS solo desde valores validados;
  - purgar las páginas afectadas;
  - cubrir con pgTAP toda política nueva;
  - entregar en PRs chicos con la CI en verde.
- **Preguntar antes:** cambiar el contrato de tokens de DESIGN.md, sumar dependencias, cambiar las
  reglas de las diez variantes o sumar piezas nuevas a la biblioteca.
- **Nunca:**
  - aceptar CSS, URLs, `url()` ni fuentes externas en un estilo;
  - exponer el autor de un estilo en la página pública;
  - dejar que `meets_aaa` lo decida el cliente.

## Criterios de éxito

1. **Crear un estilo:** un dueño crea un estilo propio en menos de un minuto a partir de una base,
   lo ve en la vista previa y lo aplica a su página.
2. **La página pública lo usa:** muestra los colores, la tipografía, la forma y el redondeo del
   estilo, en claro y en oscuro, con la pieza firma de su base.
3. **Contraste bajo:** un estilo así se guarda con aviso, queda marcado "Contraste bajo" en "Mis
   estilos", y `meets_aaa` coincide con `contrastReport` calculado en el servidor.
4. **Ningún CSS ajeno:** ningún valor guardado puede producir CSS fuera de los tokens. Lo prueban
   los tests de inyección del dominio y la CSP con hash.
5. **Tope de 20:** con dos pedidos simultáneos no se pasa de 20.
6. **Rendimiento:** Lighthouse dentro del presupuesto (LCP ≤ 1800 ms) con un estilo propio.
7. **Resto de la suite:** CI en verde, incluido el barrido de rutas de escritura y la cobertura de
   ramas ≥ 80 %.

## Fuera de alcance (a las entregas siguientes)

| Qué | Dónde | Por qué no ahora |
|---|---|---|
| Generar un estilo con IA (texto e imagen de referencia, clave propia de Claude o ChatGPT) | `ai-styles` | Primero hay que fijar el formato que la IA tiene que producir |
| Compartir con aprobación de la Admin, galería solo para miembros, copiar el estilo de otro | `style-sharing` | Necesita el formato y "Mis estilos" funcionando |
| Vidriera pública con ejemplos elegidos por la Admin | `style-showcase` | Depende de la galería |
| Venta de estilos (pagos, comisión, impuestos, reembolsos) | `style-marketplace` | Spec propia, antes de abrir la app a más usuarios |
| Combinar piezas firma de distintas bases (por ejemplo, el hilo de Patchera con los retazos de Punto) | Más adelante | Las piezas hoy viven en el CSS de cada variante. Separarlas en piezas combinables es otro trabajo |
| Crear y editar estilos desde el MCP o el CLI | `ai-styles` | Va junto con la generación |

## Decisiones de la aprobación (2026-12-05)

1. **Biblioteca de piezas en la V1:** la base es la pieza. Un estilo propio tiene la pieza firma de
   la variante de la que sale. Combinar piezas de distintas bases queda en "Fuera de alcance".
2. **Regla AAA:** se exige a todo lo que es de Plektia (los estilos del sitio, el panel y las
   páginas propias). En un estilo propio se mide y se avisa, pero cumplirla es responsabilidad de su
   dueño, que conoce a su público. Quedó escrito en DESIGN.md.
