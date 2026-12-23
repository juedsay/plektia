import { z } from "zod";

import { BackgroundsSchema, MAX_RADIUS } from "@/domain/custom-style";
import { LINK_SHAPES, NAME_FONTS } from "@/domain/page";

// Los tokens de un estilo propio como están en la base (jsonb, sin tipo en
// TypeScript). La base valida el formato con un check; acá se vuelve a validar
// antes de que llegue al CSS, tanto en la página pública como en el panel.
const HexColor = z.string().regex(/^#[0-9a-f]{6}$/);
const ModeColors = z.strictObject({
  bg: HexColor,
  surface: HexColor,
  fg: HexColor,
  accent: HexColor,
  live: HexColor,
});

export const StyleTokensSchema = z.strictObject({
  colors: z.strictObject({ dark: ModeColors, light: ModeColors }),
  nameFont: z.enum(NAME_FONTS),
  linkShape: z.enum(LINK_SHAPES),
  radius: z.number().int().min(0).max(MAX_RADIUS),
  backgrounds: BackgroundsSchema.exactOptional(),
});
