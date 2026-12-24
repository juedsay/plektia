# Spec: `style-backgrounds` — V1

> Extiende [`custom-styles`](SPEC-custom-styles.md): un estilo propio **desde cero** y **fondos** con
> color o imagen. Va antes de `ai-styles`, porque cambia el formato que la IA tiene que producir.
> Hereda las convenciones de [`platform`](SPEC-platform.md).
> Estado: **implementado (2026-12-24, tareas 40a a 40f)**. Aprobado el 2026-12-23, con el texto de
> privacidad.

## Objetivo

1. **Desde cero:** crear un estilo sin partir de una de las diez plantillas de Plektia.
2. **Fondos:** ponerle a un estilo un color o una imagen de fondo, en toda la página o por separado
   en el encabezado, el cuerpo y el pie.

### Decisiones tomadas (2026-12-23)

- **Lectura:** entre la imagen y el texto va un **velo regulable** del color de fondo. Arranca en
  80 % y se puede mover. Si deja de cumplir AAA, el editor avisa y **deja guardar**: la página es
  responsabilidad de su dueño.
- **Claro y oscuro:** la misma imagen en los dos modos, con **otra opcional para oscuro**.

## Desde cero

- "Crear estilo" pide solo el nombre. "Desde cero" viene elegido, y debajo queda la opción de partir
  de una plantilla, con la grilla de hoy.
- Por dentro es una base nueva, `liso`: sin pieza firma ni adornos, con las tres formas y las cuatro
  tipografías disponibles. Arranca con colores neutros que cumplen AAA en los dos modos.
- `liso` existe solo como base de un estilo propio: no es la variante once. No aparece en Página →
  Estilo ni se puede guardar en `pages.theme`.
- Una página que usa un estilo desde cero conserva en `theme` la variante que tenía. Si el estilo se
  borra, vuelve a esa.

## Fondos

- **Dónde:** "Toda la página" o "Por zonas". Las zonas son:
  - **encabezado:** la barra superior, el avatar, el nombre y la bio;
  - **cuerpo:** los atajos, los destacados y los links;
  - **pie:** el pie de página.
- **Qué, en cada una:** un color para claro y otro para oscuro, una imagen, o las dos cosas. El color
  se ve mientras carga la imagen y es el del velo. Lo que no se define usa el fondo del estilo.
- **Imagen:**
  - otra opcional para oscuro;
  - **cubrir** la zona o **repetirse** como mosaico;
  - **velo** de 0 a 100 %.
- En escritorio las zonas ocupan todo el ancho de la ventana y el contenido sigue en su columna.
- Vale para cualquier estilo propio, también los que salen de una plantilla.
- El color del texto es uno solo por modo, y el contraste se mide contra el fondo de cada zona.

### Contraste con imagen

No se analiza la foto: se calcula el **peor caso**, un píxel blanco o negro detrás del velo. Si el
texto llega a 7:1 así, cumple con cualquier imagen. El menor que lo logra es el recomendado. Por
debajo, el editor avisa "según la imagen, puede costar leerlo" y el estilo queda "Contraste bajo".

El velo arranca en **80 %** (decidido el 2026-12-24). El recomendado da entre 95 y 99 % con los
colores de las plantillas, y con eso la imagen casi no se ve.

`meets_aaa` lo sigue calculando la base, con la misma cuenta que el dominio.

## Formato y base de datos

`tokens` suma una clave **opcional**, `backgrounds`; los estilos ya guardados siguen siendo válidos.

```ts
type Zone = {
  color: { dark: Hex; light: Hex } | null;
  image: { id: Uuid; darkId: Uuid | null; fit: "cover" | "tile"; veil: number } | null;
};
type Backgrounds =
  | { scope: "page"; page: Zone }
  | { scope: "zones"; header: Zone; body: Zone; footer: Zone };
```

- Nunca una URL ni CSS: solo ids. La ruta la arma Plektia.
- **Tabla `style_images`:** id, dueño y fecha, con RLS por dueño. Las apps de IA conectadas no
  escriben. Tope de **5 imágenes por cuenta** (30 en las `owner`, que tienen todas las
  funcionalidades), garantizado por un trigger con lock. Sale de `private.style_image_limit`: si más
  adelante hay un plan pago, más imágenes puede ser una de sus opciones.
- Con la cuenta llena, una subida nueva reemplaza a la más vieja que ningún estilo usa. Las que el
  editor tiene elegidas sin guardar no se tocan.
- Un trigger exige que cada imagen de un estilo sea de su mismo dueño.
- Duplicar un estilo comparte sus imágenes. Una imagen se borra cuando ningún estilo la usa.
  Una que se subió y nunca se guardó en un estilo se borra a las 24 horas, cuando la cuenta sube otra.
- **Tabla `custom_style_images`:** qué estilo usa cada imagen. La mantiene un trigger, y su clave
  foránea impide borrar una en uso. Para borrar una imagen primero se la descarta: desde ahí ningún
  estilo la puede empezar a usar.

## Subida y servido

Mismo camino que el avatar:

- **En el navegador:** acepta JPEG, PNG y WebP; no SVG ni imágenes animadas. La re-codifica, lo que
  borra los datos de cámara y ubicación, en dos tamaños: 800 px (≤ 100 KB) y 1600 px (≤ 300 KB) de
  lado mayor. Apunta a 40 KB y 120 KB: detrás del velo casi no se nota.
- **En el servidor:** corta por tamaño antes de leer, valida los bytes con `inspectStillImage`
  (formato real, dimensiones, sin metadatos ni datos escondidos) y elige el nombre del archivo.
- **En Storage:** bucket propio con el mismo límite y los mismos tipos, y cada cuenta solo en su
  carpeta y con archivos de imágenes registradas: el tope también limita lo que se sube.
- **Al servir:** desde `/style-backgrounds/…` en el propio sitio, con el tipo fijo, `nosniff` y una
  nueva validación. La ruta se reserva para que nadie la use de handle. La CSP no cambia.
- **Idempotencia:** la subida lleva un id generado en el cliente (un doble clic no crea dos), y
  borrar dos veces no da error.

## Límites

- **Siempre:** validar en el dominio y en la base, purgar las páginas afectadas, PRs chicos con la CI
  en verde.
- **Preguntar antes:** sumar dependencias o cambiar el texto de privacidad.
- **Nunca:** aceptar URLs externas, SVG ni CSS, o mostrar en la página pública de quién es el estilo.

### Texto de privacidad (aprobado, va con la tarea 40e)

> Si subís una imagen de fondo para un estilo, guardamos la imagen re-codificada (sin datos de la
> cámara ni de ubicación). Cuando ningún estilo tuyo la usa, se borra.

Además, "avatares y vistas previas" pasa a "avatares, vistas previas y fondos".

## Criterios de éxito

1. Se crea un estilo sin elegir plantilla, y la página pública lo muestra sin adornos.
2. Se ven fondos distintos en el encabezado, el cuerpo y el pie, en claro y en oscuro, en el celular
   y en escritorio.
3. Todo cambio se ve en la vista previa antes de guardar.
4. Con el velo recomendado, axe no encuentra violaciones AAA; con el velo bajo, avisa y guarda.
5. Un SVG, un archivo renombrado, uno con metadatos o uno pesado se rechazan. Otra cuenta no puede
   usar, subir ni borrar imágenes ajenas.
6. Lighthouse dentro del presupuesto con imágenes de fondo en el seed. Su LCP es ≤ 2500 ms, el umbral
   "bueno" de Core Web Vitals; las demás páginas siguen en 1800. El texto aparece igual de rápido: lo
   que llega después es la imagen.
7. Los estilos creados antes se ven igual que hoy.

## Fuera de alcance

- Video, GIF y degradados.
- Color de texto distinto por zona.
- Elegir qué parte de la imagen se ve: en esta entrega va centrada.
- Subir fondos desde el MCP o el CLI.
