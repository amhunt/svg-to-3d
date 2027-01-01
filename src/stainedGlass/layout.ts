import type { Vec2 } from "../solids.js";
import { grow, pointsOf, polygonsOf, regionOf, tidy } from "../shared/clip.js";
import { PANEL_SHAPES, panelOutline } from "../shared/panelShape.js";
import {
  boundsOfRings,
  distanceToRing,
  insideRings,
  ringArea,
} from "../shared/rings.js";
import {
  placeRow,
  rowUnits,
  setLines,
  type FontLike,
  type TextRow,
} from "../shared/text.js";
import {
  stainedGlassTargets,
  type BriefBox,
  type PanelShape,
  type StainedGlassBrief,
  type StainedGlassTargets,
} from "./prompt.js";

export type { FontLike, GlyphPathCommand } from "../shared/text.js";

/**
 * The colors of the sign this was modelled on: lead first, then glass.
 * A panel with `colors: 4` uses the first four.
 */
export const DEFAULT_STAINED_GLASS_PALETTE: readonly string[] = [
  "#080910", // lead
  "#cd000e", // red
  "#fdbc00", // yellow
  "#3c8dea", // blue
  "#f7931e", // orange
  "#2c4184", // navy
  "#2e9e6b", // green
  "#a7d3f5", // pale blue
];

/**
 * What `layoutStainedGlass` and `buildStainedGlass` use for anything you
 * don't set, in mm where it's a size. The rest depend on other options:
 * `letterSpacing` is `leadWidth`, and `letterHeight` and `leadHeight` are
 * `thickness`.
 */
export const DEFAULT_STAINED_GLASS_OPTIONS = {
  shape: "rect",
  frameWidth: 3.7,
  leadWidth: 2.2,
  shards: 6,
  colors: 4,
  margin: 0.57,
  minFeature: 0.8,
  thickness: 1.6,
  mount: "none",
  joins: true,
  bridge: true,
} as const;

export type StainedGlassLayoutOptions = {
  /**
   * One line, or two as a list; blank lines are dropped, so `["A", ""]` is
   * `"A"`. Empty gives a plain panel with no word on it, for a picture.
   */
  text: string | readonly string[];
  /** Required unless `text` is empty. */
  font?: FontLike;
  /** Default `"rect"`. */
  shape?: PanelShape;
  /**
   * Overall width in mm, frame included. On a rectangle the height follows
   * from the text: a longer word makes a flatter panel.
   */
  width: number;
  /**
   * Overall height in mm. A rectangle reads it only when `text` is empty
   * (default a third of the width); a round panel never does. Default for
   * an oval 0.7 × `width`, for an arch 0.8 × `width`, or 1.25 × with no text.
   */
  height?: number;
  /** Width of the outer frame, mm. Default 3.7. */
  frameWidth?: number;
  /** Width of the lead between pieces of glass, mm. Default 2.2. */
  leadWidth?: number;
  /** How finely the glass is broken up, 1 (a few panes) to 10. Default 6. */
  shards?: number;
  /** Total colors, lead included. Default 4. */
  colors?: number;
  /**
   * `#rrggbb` colors, lead first, each one different. Shorter than
   * `colors`, it's topped up from `DEFAULT_STAINED_GLASS_PALETTE`.
   */
  palette?: readonly string[];
  /** Glass between the word and the frame, as a multiple of the letter height. Default 0.57. */
  margin?: number;
  /** Gap between letters, mm. Default (and never less than) `leadWidth`. */
  letterSpacing?: number;
  /** The narrowest glass worth printing, mm. Default 0.8. */
  minFeature?: number;
};

/** `x`, `y` of the top-left corner; millimetres, y down. */
export type Box = { x: number; y: number; width: number; height: number };

export type StainedGlassWarning = {
  /** Stable, for code: `"missing-glyph"`, `"dropped-pieces"`, … */
  code: string;
  /** A sentence for a person. */
  message: string;
};

export type StainedGlassLetter = {
  char: string;
  /** The letter's ink, which is exactly where its glass ends up. */
  box: Box;
  /** Its outline as closed rings, nonzero fill. */
  rings: Vec2[][];
};

/**
 * A panel measured out: how big it is and where the word sits. Everything
 * downstream — the prompt, the starter design, the build — reads its
 * numbers from here, so they can't disagree about a size.
 */
export type StainedGlassLayout = {
  /** The lines of text set, joined by `"\n"`. */
  text: string;
  size: { width: number; height: number };
  shape: PanelShape;
  /** The panel's edge, one ring in mm, clockwise from the top-left. */
  outline: Vec2[];
  /** Where the glass ends and the frame begins; the frame lies between the two rings. */
  glassOutline: Vec2[];
  frameWidth: number;
  leadWidth: number;
  minFeature: number;
  /** The box round the glass area: the panel less its frame. */
  inner: Box;
  /** The box around the word, or null when there's no text. */
  band: Box | null;
  /** Each line of text, the band's full width; none with no text. */
  lines: Box[];
  letters: StainedGlassLetter[];
  /** Lead, then glass; `colors` long. */
  palette: string[];
  shards: number;
  targets: StainedGlassTargets;
  /** Characters the font had no glyph for; they were left out. */
  missing: string[];
  warnings: StainedGlassWarning[];
  /** The same panel as plain JSON, for `stainedGlassPrompt`. */
  brief: StainedGlassBrief;
};

const positive = (
  value: number | undefined,
  fallback: number,
  name: string,
): number => {
  const v = value ?? fallback;
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) {
    throw new RangeError(`${name} must be a positive number of millimetres`);
  }
  return v;
};

const normalizeHex = (color: string): string => {
  const c = color.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(c)) return c;
  if (/^#[0-9a-f]{3}$/.test(c))
    return `#${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}`;
  throw new RangeError(`"${color}" isn't a #rrggbb color`);
};

function paletteFor(
  colors: number,
  given: readonly string[] | undefined,
): string[] {
  if (!Number.isInteger(colors) || colors < 2 || colors > 12) {
    throw new RangeError(
      "colors must be a whole number from 2 to 12, lead included",
    );
  }
  const palette = (given ?? []).map(normalizeHex);
  for (const fallback of DEFAULT_STAINED_GLASS_PALETTE) {
    if (palette.length >= colors) break;
    if (!palette.includes(fallback)) palette.push(fallback);
  }
  if (palette.length < colors) {
    throw new RangeError(
      `colors is ${colors} but only ${palette.length} are available; pass a longer palette`,
    );
  }
  const used = palette.slice(0, colors);
  // A part is told from the next by its color, so two slots the same
  // color would come out as one part and every slot after them would
  // move up; the lead's color on a piece of glass would lose the glass.
  const twice = used.find((color, i) => used.indexOf(color) !== i);
  if (twice) {
    throw new RangeError(
      `palette colors must all be different, and ${twice} is there twice`,
    );
  }
  return used;
}

const briefBox = (b: Box): BriefBox => [
  b.x,
  b.y,
  b.x + b.width,
  b.y + b.height,
];
const round2 = (n: number) => Math.round(n * 100) / 100;

/** A ring inset by `by` mm: where a frame that wide leaves off. */
function insetRing(ring: Vec2[], by: number): Vec2[] {
  const limit = 1e5;
  const polys = polygonsOf(grow(regionOf([ring], limit), -by));
  let best: Vec2[] = [];
  let bestArea = 0;
  for (const poly of polys) {
    const tidied = tidy(poly);
    if (!tidied) continue;
    const points = pointsOf(tidied.outline);
    const area = Math.abs(ringArea(points));
    if (area > bestArea) {
      best = points;
      bestArea = area;
    }
  }
  // Clockwise on screen, like the panel's own outline
  return ringArea(best) < 0 ? best.reverse() : best;
}

const snap = (n: number) => Math.round(n * 1000) / 1000;

/** `[x0, y0, x1, y1]` of one ring. */
const ringBounds = (ring: Vec2[]): [number, number, number, number] => {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const p of ring) {
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
  }
  return [x0, y0, x1, y1];
};

/**
 * Measure a panel out. Nothing is drawn yet: this settles how big the
 * panel is, where the frame ends and where each letter sits, in
 * millimetres with the origin at the top-left.
 *
 * The letters are set a lead's width apart, ink to ink, and the word is
 * given the same margin of glass on all four sides. On a rectangle, fixing
 * `width` then fixes everything: the letters scale until the word and its
 * margins fill the width, and the height is whatever that makes it. On a
 * round, oval or arched panel the size is given, and the word is as big as
 * fits inside the glass with that margin all round: centred, or on an arch
 * resting low, leaving the arch above it.
 *
 * Two lines share one letter size, are centred, and sit a lead apart.
 *
 * Throws a `RangeError` for a size that can't work — a width too small for
 * the word, a negative lead, three lines. Characters the font can't draw
 * are left out and listed in `missing`.
 */
export function layoutStainedGlass(
  options: StainedGlassLayoutOptions,
): StainedGlassLayout {
  const usual = DEFAULT_STAINED_GLASS_OPTIONS;
  const width = positive(options.width, NaN, "width");
  const frameWidth = positive(
    options.frameWidth,
    usual.frameWidth,
    "frameWidth",
  );
  const leadWidth = positive(options.leadWidth, usual.leadWidth, "leadWidth");
  const minFeature = positive(
    options.minFeature,
    usual.minFeature,
    "minFeature",
  );
  const margin = positive(options.margin, usual.margin, "margin");
  const spacing = Math.max(leadWidth, options.letterSpacing ?? leadWidth);
  if (options.shards != null && !Number.isFinite(options.shards)) {
    throw new RangeError("shards must be a number from 1 to 10");
  }
  const shards = Math.min(
    10,
    Math.max(1, Math.round(options.shards ?? usual.shards)),
  );
  const palette = paletteFor(options.colors ?? usual.colors, options.palette);
  if (frameWidth < leadWidth / 2) {
    throw new RangeError("frameWidth can't be less than half of leadWidth");
  }
  const shape: PanelShape = options.shape ?? usual.shape;
  if (!PANEL_SHAPES.includes(shape)) {
    throw new RangeError(`shape must be one of ${PANEL_SHAPES.join(", ")}`);
  }

  const given: readonly unknown[] =
    typeof options.text === "string" || options.text == null
      ? [options.text ?? ""]
      : Array.isArray(options.text)
        ? options.text
        : [options.text];
  if (given.length > 2) {
    throw new RangeError("text can have at most two lines");
  }
  if (given.some((line) => typeof line !== "string")) {
    throw new RangeError("text must be a string or a list of strings");
  }
  // Blank lines are dropped, so ["A", ""] is the same panel as "A"
  const textLines = (given as string[])
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const warnings: StainedGlassWarning[] = [];
  const set = setLines(textLines, options.font);
  const missing = set.missing;
  const rows = set.rows.filter((row) => row.glyphs.length > 0);
  if (missing.length > 0) {
    warnings.push({
      code: "missing-glyph",
      message: `The font has no glyph for ${missing.map((c) => `"${c}"`).join(", ")}, so ${missing.length === 1 ? "it was" : "they were"} left out.`,
    });
  }
  // Each kept row's text, to name the line that doesn't fit
  const rowText = textLines.filter((_, i) => set.rows[i].glyphs.length > 0);
  const tooNarrow = (row: number) =>
    new RangeError(
      `${width} mm is too narrow for "${rowText[row]}" with ${leadWidth} mm lead: widen the panel, thin the lead or shorten the text`,
    );
  const tooSmall = (row: number, height: number) =>
    new RangeError(
      `${round2(width)} x ${round2(height)} mm is too small for "${rowText[row]}" with ${leadWidth} mm lead: enlarge the panel, thin the lead or shorten the text`,
    );

  const inner0 = { x: frameWidth, y: frameWidth };
  let height: number;
  let band: Box | null = null;
  let lines: Box[] = [];
  const letters: StainedGlassLetter[] = [];
  let thinnest = Infinity;
  let outline: Vec2[] = [];
  let glassOutline: Vec2[] = [];

  if (shape !== "rect") {
    height =
      shape === "round"
        ? width
        : positive(
            options.height,
            (shape === "oval" ? 0.7 : rows.length ? 0.8 : 1.25) * width,
            "height",
          );
    outline = panelOutline(shape, width, height);
    glassOutline = insetRing(outline, frameWidth);
    if (glassOutline.length < 3) {
      throw new RangeError(
        "the frame leaves no room for glass: widen the panel or thin the frame",
      );
    }
    if (rows.length > 0) {
      const set = fitInside(rows, glassOutline, {
        width,
        height,
        margin,
        spacing,
        leadWidth,
        resting: shape === "arched",
      });
      if ("limit" in set) throw tooSmall(set.limit, height);
      ({ band, lines, thinnest } = set);
      letters.push(...set.letters);
    }
  } else if (rows.length === 0) {
    height = positive(options.height, width / 3, "height");
  } else if (rows.length === 1) {
    // One line on a rectangle: the arithmetic 0.4.0 shipped, in its order,
    // so every panel made before comes out the same to the last bit
    const { slots, top, bottom } = rows[0];
    const bandUnits = bottom - top;
    const gapUnits = 0.35 * bandUnits;
    let inkUnits = 0;
    for (const slot of slots) {
      if ("gap" in slot) inkUnits += gapUnits;
      else inkUnits += slot.box[2] - slot.box[0];
    }
    const gaps = slots.length - 1;
    // width = 2·frame + 2·margin·band + ink + gaps·spacing, all but the
    // spacing and the frame scaling with the letters
    const scale =
      (width - 2 * frameWidth - gaps * spacing) /
      (inkUnits + 2 * margin * bandUnits);
    const bandHeight = bandUnits * scale;
    if (!(scale > 0) || bandHeight < 4 * leadWidth) throw tooNarrow(0);
    const pad = margin * bandHeight;
    height = 2 * frameWidth + 2 * pad + bandHeight;
    const bandX = inner0.x + pad;
    const bandY = inner0.y + pad;
    const placed = placeRow(rows[0], {
      scale,
      x: bandX,
      y: bandY,
      gapUnits,
      spacing,
    });
    letters.push(...placed.letters);
    thinnest = placed.thinnest;
    const last = letters[letters.length - 1];
    band = {
      x: bandX,
      y: bandY,
      width: last.box.x + last.box.width - bandX,
      height: bandHeight,
    };
    lines = [{ ...band }];
  } else {
    // Two lines on a rectangle: one letter size, the largest at which the
    // longer line and its margins fill the width
    const tallUnits = Math.max(...rows.map((r) => r.bottom - r.top));
    const gapUnits = 0.35 * tallUnits;
    const inks = rows.map((r) => rowUnits(r, gapUnits));
    const gaps = rows.map((r) => r.slots.length - 1);
    const scales = rows.map(
      (_, i) =>
        (width - 2 * frameWidth - gaps[i] * spacing) /
        (inks[i] + 2 * margin * tallUnits),
    );
    const scale = Math.min(...scales);
    const heights = rows.map((r) => (r.bottom - r.top) * scale);
    // The line that sets the size is the one to name
    if (!(scale > 0) || Math.min(...heights) < 4 * leadWidth)
      throw tooNarrow(scales.indexOf(scale));
    const pad = margin * tallUnits * scale;
    height =
      2 * frameWidth +
      2 * pad +
      heights.reduce((a, b) => a + b, 0) +
      leadWidth * (rows.length - 1);
    const set = setRows(rows, {
      scale,
      centre: width / 2,
      y: inner0.y + pad,
      gapUnits,
      spacing,
      leadWidth,
      widths: inks.map((ink, i) => ink * scale + gaps[i] * spacing),
    });
    ({ band, lines, thinnest } = set);
    letters.push(...set.letters);
  }
  if (shape === "rect") {
    outline = panelOutline("rect", width, height);
    glassOutline = [
      { x: frameWidth, y: frameWidth },
      { x: width - frameWidth, y: frameWidth },
      { x: width - frameWidth, y: height - frameWidth },
      { x: frameWidth, y: height - frameWidth },
    ];
  }
  if (letters.length > 0 && thinnest < leadWidth + minFeature) {
    warnings.push({
      code: "thin-letters",
      message: `The letters' strokes are about ${round2(thinnest)} mm wide, which leaves little glass beside ${leadWidth} mm lead. A heavier font, a wider panel or thinner lead will read better.`,
    });
  }

  const size = { width, height };
  let inner: Box;
  if (shape === "rect") {
    inner = {
      x: frameWidth,
      y: frameWidth,
      width: width - 2 * frameWidth,
      height: height - 2 * frameWidth,
    };
  } else {
    const [x0, y0, x1, y1] = ringBounds(glassOutline);
    inner = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  }
  if (inner.width < 4 * leadWidth || inner.height < 4 * leadWidth) {
    throw new RangeError(
      "the frame leaves no room for glass: widen the panel or thin the frame",
    );
  }

  // Don't ask for more pieces than there is room to print.
  const targets = stainedGlassTargets(shards);
  const bandArea = band ? band.width * band.height : 0;
  const backgroundArea =
    shape === "rect"
      ? inner.width * inner.height - bandArea
      : Math.abs(ringArea(glassOutline)) - bandArea;
  targets.background = Math.max(
    2,
    Math.min(
      targets.background,
      Math.floor(backgroundArea / (5 * leadWidth) ** 2),
    ),
  );
  targets.cuts = Math.min(targets.cuts, Math.round(targets.background / 4) + 1);
  if (letters.length > 0) {
    const ink =
      letters.reduce(
        (sum, l) =>
          sum + Math.abs(l.rings.reduce((s, r) => s + ringArea(r), 0)),
        0,
      ) / letters.length;
    targets.perLetter = Math.max(
      1,
      Math.min(targets.perLetter, Math.floor(ink / (3.5 * leadWidth) ** 2)),
    );
  }

  // A coarse picture of where the ink is, so the model can aim its cuts.
  let map: StainedGlassBrief["map"] = null;
  if (band) {
    const cell = Math.max(band.height / (8 * lines.length), band.width / 96);
    const columns = Math.max(1, Math.round(band.width / cell));
    const rowCount = Math.max(1, Math.round(band.height / cell));
    const rows: string[] = [];
    for (let r = 0; r < rowCount; r++) {
      const y = band.y + ((r + 0.5) * band.height) / rowCount;
      let row = "";
      for (let c = 0; c < columns; c++) {
        const x = band.x + ((c + 0.5) * band.width) / columns;
        const hit = letters.some(
          (l) =>
            x >= l.box.x &&
            x <= l.box.x + l.box.width &&
            insideRings(x, y, l.rings),
        );
        row += hit ? "#" : ".";
      }
      rows.push(row);
    }
    map = { cell: round2(cell), rows };
  }

  const roundBox = (b: Box): BriefBox => briefBox(b).map(round2) as BriefBox;
  const brief: StainedGlassBrief = {
    width: round2(width),
    height: round2(height),
    frameWidth,
    leadWidth,
    minFeature,
    inner: roundBox(inner),
    band: band ? roundBox(band) : null,
    letters: letters.map((l) => ({ char: l.char, box: roundBox(l.box) })),
    glass: palette.slice(1),
    targets,
    map,
  };
  // Only what a rectangle with one line doesn't have, so its brief (and the
  // prompt made from it) is what it always was
  if (shape !== "rect") brief.shape = shape;
  if (lines.length > 1) brief.lines = lines.map(roundBox);

  return {
    text: textLines.join("\n"),
    size,
    shape,
    outline: outline,
    glassOutline: glassOutline,
    frameWidth,
    leadWidth,
    minFeature,
    inner,
    band,
    lines,
    letters,
    palette,
    shards,
    targets,
    missing,
    warnings,
    brief,
  };
}

/**
 * Set rows centred on x = `centre`, the first with its ink's top at `y`,
 * each `leadWidth` below the last.
 */
function setRows(
  rows: TextRow[],
  o: {
    scale: number;
    centre: number;
    y: number;
    gapUnits: number;
    spacing: number;
    leadWidth: number;
    widths: number[];
  },
): {
  band: Box;
  lines: Box[];
  letters: StainedGlassLetter[];
  thinnest: number;
} {
  const letters: StainedGlassLetter[] = [];
  const lines: Box[] = [];
  let thinnest = Infinity;
  let y = o.y;
  rows.forEach((row, i) => {
    const placed = placeRow(row, {
      scale: o.scale,
      // Centring halves a width, which can land a line half way between
      // two steps of the clipping grid: rounded one way for a letter and
      // the other for the band beside it, that leaves a sliver no mesh can
      // close. A whole micron can't be half way.
      x: snap(o.centre - o.widths[i] / 2),
      y: i === 0 ? snap(y) : y,
      gapUnits: o.gapUnits,
      spacing: o.spacing,
    });
    letters.push(...placed.letters);
    thinnest = Math.min(thinnest, placed.thinnest);
    // The line's box is the ink's own, so their edges agree to the bit
    const [x0, y0, x1, y1] = boundsOfRings(
      placed.letters.flatMap((l) => l.rings),
    );
    lines.push({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
    y = y1 + o.leadWidth;
  });
  const x0 = Math.min(...lines.map((l) => l.x));
  const x1 = Math.max(...lines.map((l) => l.x + l.width));
  const top = lines[0].y;
  const last = lines[lines.length - 1];
  const band = {
    x: x0,
    y: top,
    width: x1 - x0,
    height: last.y + last.height - top,
  };
  for (const line of lines) {
    line.x = band.x;
    line.width = band.width;
  }
  return { band, lines, letters, thinnest };
}

/**
 * The largest letters whose band, with `margin` × the tallest line of
 * glass round it, fits inside `glass`: found by halving the step 40 times.
 * The glass is convex, so the band fits when its four corners do. When no
 * size does, `limit` is the index of the widest row.
 */
function fitInside(
  rows: TextRow[],
  glass: Vec2[],
  o: {
    width: number;
    height: number;
    margin: number;
    spacing: number;
    leadWidth: number;
    /** Rest the band near the bottom, leaving the top free (an arch). */
    resting: boolean;
  },
): ReturnType<typeof setRows> | { limit: number } {
  const tallUnits = Math.max(...rows.map((r) => r.bottom - r.top));
  const gapUnits = 0.35 * tallUnits;
  const inks = rows.map((r) => rowUnits(r, gapUnits));
  const gaps = rows.map((r) => r.slots.length - 1);
  const [gx0, gy0, gx1, gy1] = ringBounds(glass);
  const between = o.leadWidth * (rows.length - 1);
  const place = (scale: number) => {
    const widths = inks.map((ink, i) => ink * scale + gaps[i] * o.spacing);
    const w = Math.max(...widths);
    const h =
      rows.reduce((sum, r) => sum + (r.bottom - r.top) * scale, 0) + between;
    const pad = o.margin * tallUnits * scale;
    const y = o.resting ? gy1 - pad - h : (gy0 + gy1) / 2 - h / 2;
    return { widths, x: (gx0 + gx1) / 2 - w / 2, y, w, h, pad };
  };
  const fits = (scale: number): boolean => {
    const { x, y, w, h, pad } = place(scale);
    for (const p of [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ]) {
      if (!insideRings(p.x, p.y, [glass])) return false;
      // A micron's grace: an arched band rests exactly `pad` off the bottom
      if (distanceToRing(glass, p) < pad - 1e-3) return false;
    }
    return true;
  };
  let lo = 0;
  let hi = (gx1 - gx0) / Math.max(...inks);
  if (fits(hi)) lo = hi;
  for (let i = 0; i < 40 && lo !== hi; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  const scale = lo;
  const heights = rows.map((r) => (r.bottom - r.top) * scale);
  if (!(scale > 0) || Math.min(...heights) < 4 * o.leadWidth) {
    // Too small: the widest line is the one to name
    const widths = place(hi).widths;
    return { limit: widths.indexOf(Math.max(...widths)) };
  }
  const { widths, y } = place(scale);
  return setRows(rows, {
    scale,
    centre: (gx0 + gx1) / 2,
    y,
    gapUnits,
    spacing: o.spacing,
    leadWidth: o.leadWidth,
    widths,
  });
}
