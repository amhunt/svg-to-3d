// Setting text from a font's outlines: glyphs to rings, and a line of them
// placed letter by letter in millimetres.

import type { Vec2 } from "../solids.js";
import { cubicPoints, quadPoints } from "./flatten.js";
import { boundsOfRings, ringArea, ringLength } from "./rings.js";

/** One drawing command of a glyph outline, as opentype.js spells them. */
export type GlyphPathCommand = {
  type: string;
  x?: number;
  y?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
};

/**
 * The little of a font this needs. A font parsed by opentype.js fits as it
 * is — `layoutStainedGlass({ text, font: opentype.parse(bytes), width })` —
 * and so does anything else that can hand back a glyph's outline.
 */
export interface FontLike {
  unitsPerEm: number;
  stringToGlyphs(text: string): {
    /** 0 is the font's "missing glyph" box. */
    index?: number;
    /** The outline with its baseline at `y`, y pointing down. */
    getPath(
      x: number,
      y: number,
      fontSize: number,
    ): { commands: GlyphPathCommand[] };
  }[];
}

/** A glyph's outline as closed rings, in whatever units the path is in. */
export function ringsOf(
  commands: GlyphPathCommand[],
  tolerance: number,
): Vec2[][] {
  const rings: Vec2[][] = [];
  let ring: Vec2[] = [];
  let at: Vec2 = { x: 0, y: 0 };
  const close = () => {
    if (ring.length >= 3) rings.push(ring);
    ring = [];
  };
  for (const c of commands) {
    const to = { x: c.x ?? at.x, y: c.y ?? at.y };
    switch (c.type) {
      case "M":
        close();
        ring = [to];
        at = to;
        break;
      case "L":
        ring.push(to);
        at = to;
        break;
      case "Q":
        ring.push(
          ...quadPoints(
            at,
            { x: c.x1 ?? at.x, y: c.y1 ?? at.y },
            to,
            tolerance,
          ),
        );
        at = to;
        break;
      case "C":
        ring.push(
          ...cubicPoints(
            at,
            { x: c.x1 ?? at.x, y: c.y1 ?? at.y },
            { x: c.x2 ?? to.x, y: c.y2 ?? to.y },
            to,
            tolerance,
          ),
        );
        at = to;
        break;
      case "Z":
        close();
        break;
    }
  }
  close();
  return rings;
}

/** A character's outline in font units, baseline at y = 0, or a word space. */
export type TextSlot =
  | {
      char: string;
      commands: GlyphPathCommand[];
      box: [number, number, number, number];
    }
  | { gap: true };

/** One line of text, ready to place. */
export type TextRow = {
  slots: TextSlot[];
  /** The slots that are glyphs. */
  glyphs: Exclude<TextSlot, { gap: true }>[];
  /** Top and bottom of the ink, font units, y down. */
  top: number;
  bottom: number;
};

/**
 * Each line's characters as outlines in font units. Runs of whitespace are
 * one word space, and none is kept at either end. What the font has no
 * glyph for, and what isn't a letter at all (a soft hyphen, a zero-width
 * joiner), is left out; the first kind is listed in `missing`.
 */
export function setLines(
  lines: readonly string[],
  font: FontLike | undefined,
): { rows: TextRow[]; missing: string[] } {
  const missing: string[] = [];
  const rows: TextRow[] = [];
  for (const line of lines) {
    const chars = Array.from(line.trim());
    const slots: TextSlot[] = [];
    if (chars.length > 0) {
      if (!font) throw new RangeError("a font is required to set text");
      const em = font.unitsPerEm || 1000;
      for (const char of chars) {
        if (/\s/.test(char)) {
          if (slots.length > 0 && !("gap" in slots[slots.length - 1]))
            slots.push({ gap: true });
          continue;
        }
        // A soft hyphen, a zero-width joiner: there, but not a letter. A
        // font may well draw one, and a sign shouldn't.
        if (/\p{C}/u.test(char)) continue;
        const glyph = font.stringToGlyphs(char)[0];
        const commands =
          glyph && glyph.index !== 0 ? glyph.getPath(0, 0, em).commands : [];
        const rough = ringsOf(commands, em / 400);
        if (rough.length === 0) {
          if (!missing.includes(char)) missing.push(char);
          continue;
        }
        slots.push({ char, commands, box: boundsOfRings(rough) });
      }
      while (slots.length > 0 && "gap" in slots[slots.length - 1]) slots.pop();
    }
    const glyphs = slots.filter(
      (s): s is Exclude<TextSlot, { gap: true }> => !("gap" in s),
    );
    rows.push({
      slots,
      glyphs,
      top: glyphs.length ? Math.min(...glyphs.map((g) => g.box[1])) : 0,
      bottom: glyphs.length ? Math.max(...glyphs.map((g) => g.box[3])) : 0,
    });
  }
  return { rows, missing };
}

/** How wide a row's ink and word spaces are, font units, gaps between letters not counted. */
export const rowUnits = (row: TextRow, gapUnits: number): number => {
  let ink = 0;
  for (const slot of row.slots) {
    if ("gap" in slot) ink += gapUnits;
    else ink += slot.box[2] - slot.box[0];
  }
  return ink;
};

export type PlacedLetter = {
  char: string;
  box: { x: number; y: number; width: number; height: number };
  rings: Vec2[][];
};

/**
 * Place a row in millimetres: its left edge at `x`, the top of its ink
 * (`row.top`) at `y`, letters `spacing` apart ink to ink and word spaces
 * `gapUnits` wide. `thinnest` is the narrowest stroke, mm.
 */
export function placeRow(
  row: TextRow,
  o: {
    scale: number;
    x: number;
    y: number;
    gapUnits: number;
    spacing: number;
  },
): { letters: PlacedLetter[]; right: number; thinnest: number } {
  const { scale, spacing } = o;
  const tolerance = 0.02 / scale;
  const letters: PlacedLetter[] = [];
  let cursor = o.x;
  let thinnest = Infinity;
  let right = o.x;
  for (const slot of row.slots) {
    if ("gap" in slot) {
      cursor += o.gapUnits * scale + spacing;
      continue;
    }
    const dx = cursor - slot.box[0] * scale;
    const dy = o.y - row.top * scale;
    const rings = ringsOf(slot.commands, tolerance).map((ring) =>
      ring.map((p) => ({ x: p.x * scale + dx, y: p.y * scale + dy })),
    );
    const [x0, y0, x1, y1] = boundsOfRings(rings);
    letters.push({
      char: slot.char,
      box: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 },
      rings,
    });
    // Twice the area over the perimeter is the stroke width of anything
    // long and thin, which is what a letter is.
    const area = Math.abs(rings.reduce((sum, r) => sum + ringArea(r), 0));
    const perimeter = rings.reduce((sum, r) => sum + ringLength(r), 0);
    if (perimeter > 0) thinnest = Math.min(thinnest, (2 * area) / perimeter);
    cursor = x1 + spacing;
    right = x1;
  }
  return { letters, right, thinnest };
}
