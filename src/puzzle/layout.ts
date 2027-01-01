// A name puzzle measured out and cut: where each letter sits, and every
// piece's shape. Nothing is meshed here; `buildPuzzle` does that.

import {
  areaOf,
  grow,
  overlap,
  polygonsOf,
  polyRegion,
  rectRegion,
  subtract,
  tidy,
  unite,
  type Region,
} from "../shared/clip.js";
import { placeRow, rowUnits, setLines, type FontLike } from "../shared/text.js";
import { cutJigsaw } from "./jigsaw.js";
import {
  letterPiece,
  letterRegion,
  type LetterPiece,
  type PieceShape,
  type PuzzleWarning,
} from "./letters.js";

export type PuzzleStyle = "jigsaw" | "tray";

export type PuzzleLayoutOptions = {
  /** `"jigsaw"`: letters in a cut panel. `"tray"`: letters in a board of wells. */
  style: PuzzleStyle;
  /** One line. Every character is one piece. */
  text: string;
  font: FontLike;
  /** Overall width of the puzzle, mm. A jigsaw's tray adds 12.8. */
  width: number;
  /** Total gap between two pieces, mm, 0.1 to 0.5. Default 0.2. */
  clearance?: number;
  /** Which cut, for a jigsaw. The same seed gives the same cut. Default 1. */
  seed?: number;
  /** Rough size of a jigsaw's background pieces, mm, 18 to 40. Default 26. */
  pieceSize?: number;
};

/**
 * What `layoutPuzzle` and `buildPuzzle` use for anything you don't set, in mm
 * where it's a size. The colors are in `DEFAULT_PUZZLE_COLORS`.
 */
export const DEFAULT_PUZZLE_OPTIONS = {
  clearance: 0.2,
  seed: 1,
  pieceSize: 26,
  /** One for each style. `buildPuzzle` takes a number. */
  thickness: { jigsaw: 4, tray: 10 },
  tray: true,
  colorMode: "face",
} as const;

export type PuzzleLayout = {
  style: PuzzleStyle;
  text: string;
  /** The panel (jigsaw) or the board (tray), mm. */
  size: { width: number; height: number };
  clearance: number;
  seed: number;
  /** The piece size the cut used: raised for a large puzzle. */
  pieceSize: number;
  /** Where each letter's ink sits, mm, y down. */
  letters: {
    char: string;
    box: { x: number; y: number; width: number; height: number };
  }[];
  /** Letters first, then the background pieces in reading order. */
  pieces: (PieceShape & {
    /** How many knobs it has. */
    knobs: number;
    /** The ids of the pieces it's knobbed to. */
    mates: number[];
  })[];
  /** The tray style's board, mm; null for a jigsaw. */
  board: Region | null;
  /** The tray style's wells, one per letter; null for a jigsaw. */
  wells: Region | null;
  /** Cuts tried before one passed every check (jigsaw), else 1. */
  attempts: number;
  warnings: PuzzleWarning[];
};

/** Space between letters, ink to ink, mm. */
const LETTER_GAP = 6;
/** A jigsaw's letters are never closer to the edge than this, mm. */
const MIN_MARGIN = 11;
/** The tray style's board, from the edge to a well, mm. */
export const BOARD_RIM = 8;
/** How much bigger a well is than its letter's outline, mm. */
export const WELL_GROWTH = 0.2;
/** Letters are never taller than this share of the width. */
const MAX_LETTER = 0.45;
/** Shortest letters either style will cut, mm. */
const MIN_LETTER = 12;
/** Strokes thinner than this get a warning, mm. */
const THIN = { jigsaw: 3, tray: 4 } as const;
/** Inscribed width under which a hole is filled, mm. */
const MIN_COUNTER = { jigsaw: 8, tray: 3.6 } as const;
/** Gaps between strokes narrower than this are closed, mm. */
const CLOSE = { jigsaw: 4, tray: 0 } as const;
/** Corner radius of the tray style's board, mm. */
const BOARD_RADIUS = 4;

const round1 = (n: number) => Math.round(n * 10) / 10;
const list = (chars: string[]) => chars.map((c) => `"${c}"`).join(", ");

function inRange(
  value: number | undefined,
  fallback: number,
  lo: number,
  hi: number,
  message: string,
): number {
  const v = value ?? fallback;
  if (typeof v !== "number" || !Number.isFinite(v) || v < lo || v > hi) {
    throw new RangeError(message);
  }
  return v;
}

/** The biggest part of a region, tidied; empty if nothing's left. */
function largest(r: Region): Region {
  const best = polygonsOf(r).sort(
    (a, b) => areaOf(polyRegion(b)) - areaOf(polyRegion(a)),
  )[0];
  const t = best ? tidy(best) : null;
  return t ? polyRegion(t) : [];
}

/** Parts of `plain` too small to print as their own color go to the letter's. */
const printablePlain = (plain: Region): Region =>
  polygonsOf(plain)
    .filter((p) => areaOf(polyRegion(p)) > 0.05)
    .reduce<Region>((a, p) => unite(a, polyRegion(p)), []);

/**
 * The text set for a puzzle: its size, and each character as a letter
 * piece. Throws as `layoutPuzzle` does.
 */
export function setPuzzleText(o: PuzzleLayoutOptions) {
  const style = o.style;
  if (style !== "jigsaw" && style !== "tray") {
    throw new RangeError('style must be "jigsaw" or "tray"');
  }
  const width = o.width;
  if (typeof width !== "number" || !Number.isFinite(width) || width <= 0) {
    throw new RangeError("width must be a positive number of millimetres");
  }
  const clearance = inRange(
    o.clearance,
    DEFAULT_PUZZLE_OPTIONS.clearance,
    0.1,
    0.5,
    "clearance must be from 0.1 to 0.5 mm",
  );
  const seed = Math.floor(
    inRange(
      o.seed,
      DEFAULT_PUZZLE_OPTIONS.seed,
      -Infinity,
      Infinity,
      "seed must be a number",
    ),
  );
  const pieceSize = inRange(
    o.pieceSize,
    DEFAULT_PUZZLE_OPTIONS.pieceSize,
    18,
    40,
    "pieceSize must be from 18 to 40 mm",
  );
  if (typeof o.text !== "string" || !o.text.trim()) {
    throw new RangeError("Text needs at least one letter");
  }
  const text = o.text.trim().replace(/\s+/g, " ");

  const warnings: PuzzleWarning[] = [];
  const set = setLines([text], o.font);
  if (set.missing.length) {
    warnings.push({
      code: "missing-glyph",
      message: `The font has no glyph for ${list(set.missing)}, so ${set.missing.length === 1 ? "it was" : "they were"} left out.`,
    });
  }
  const row = set.rows[0];
  if (!row || row.glyphs.length === 0) {
    throw new RangeError("The font can't draw any of the text");
  }

  // width = 2·margin + ink + gaps·6, the ink and (for a jigsaw, at first)
  // the margin scaling with the letters
  const bandUnits = row.bottom - row.top;
  const gapUnits = 0.35 * bandUnits;
  const inkUnits = rowUnits(row, gapUnits);
  const spaced = (row.slots.length - 1) * LETTER_GAP;
  let scale: number;
  let margin: number;
  if (style === "jigsaw") {
    scale = (width - 2 - spaced) / (inkUnits + 0.7 * bandUnits);
    margin = 0.35 * bandUnits * scale + 1;
    if (margin < MIN_MARGIN) {
      margin = MIN_MARGIN;
      scale = (width - 2 * MIN_MARGIN - spaced) / inkUnits;
    }
  } else {
    margin = BOARD_RIM + WELL_GROWTH;
    scale = (width - 2 * margin - spaced) / inkUnits;
  }
  if (scale * bandUnits > MAX_LETTER * width) {
    scale = (MAX_LETTER * width) / bandUnits;
    if (style === "jigsaw") {
      margin = Math.max(MIN_MARGIN, 0.35 * bandUnits * scale + 1);
    }
  }
  const tooSmall = (h: number) =>
    new RangeError(
      style === "jigsaw"
        ? `At ${round1(width)} mm wide the letters would be ${round1(h)} mm tall, and a jigsaw needs at least ${MIN_LETTER}. Make the puzzle wider, shorten the text or use the tray style.`
        : `At ${round1(width)} mm wide the letters would be ${round1(h)} mm tall, and a tray needs at least ${MIN_LETTER}. Make the puzzle wider or shorten the text.`,
    );
  if (!(scale > 0)) {
    throw new RangeError(
      `At ${round1(width)} mm wide there's no room for ${row.slots.length} letters. Make the puzzle wider or shorten the text.`,
    );
  }
  const bandHeight = bandUnits * scale;
  const height = 2 * margin + bandHeight;
  const rowWidth = inkUnits * scale + spaced;
  const placed = placeRow(row, {
    scale,
    x: (width - rowWidth) / 2,
    y: margin,
    gapUnits,
    spacing: LETTER_GAP,
  });
  const tallest = Math.max(...placed.letters.map((l) => l.box.height));
  if (tallest < MIN_LETTER) throw tooSmall(tallest);
  if (placed.thinnest < THIN[style]) {
    warnings.push({
      code: "thin-letters",
      message: `The letters' strokes are about ${round1(placed.thinnest)} mm wide, which is thin for a puzzle piece. A heavier font or a wider puzzle will be sturdier.`,
    });
  }

  const letters: LetterPiece[] = placed.letters.map((l) =>
    letterPiece(l.char, l.rings, {
      minCounter: MIN_COUNTER[style],
      close: CLOSE[style],
    }),
  );
  const filled = letters.filter((l) => l.filled > 0).map((l) => l.char);
  if (filled.length) {
    warnings.push({
      code: "filled-counter",
      message: `The ${filled.length === 1 ? "hole" : "holes"} in ${list(filled)} ${filled.length === 1 ? "is" : "are"} too small to cut, so ${filled.length === 1 ? "it's" : "they're"} filled and shown in the wood color.`,
    });
  }
  const joined = letters.filter((l) => l.bridges > 0).map((l) => l.char);
  if (joined.length) {
    warnings.push({
      code: "joined-part",
      message: `The separate parts of ${list(joined)} are joined by a strip in the wood color, so each letter is one piece.`,
    });
  }
  if (clearance < 0.15) {
    warnings.push({
      code: "tight-gap",
      message:
        "A clearance under 0.15 mm can fuse pieces on the first layer. Print a short word first to check the fit.",
    });
  }
  return {
    style,
    text,
    size: { width, height },
    clearance,
    seed,
    pieceSize,
    placed: placed.letters,
    letters,
    warnings,
  };
}

/**
 * Measure a name puzzle out and cut it.
 *
 * The letters are set 6 mm apart and scaled to fill `width`. A jigsaw
 * keeps a margin of 0.35 × the letter height plus 1 mm round them, and
 * never less than 11 mm; a tray keeps 8 mm of board round the wells.
 * Letters are capped at 0.45 × `width` tall, so a single "I" stays a
 * sensible shape.
 *
 * Throws a `RangeError` when the letters come out under 12 mm tall: the
 * strokes would be too thin to hold.
 */
export function layoutPuzzle(o: PuzzleLayoutOptions): PuzzleLayout {
  const set = setPuzzleText(o);
  const { style, text, size, clearance, seed, letters, warnings } = set;
  const { width, height } = size;
  let pieceSize = set.pieceSize;

  const inkMask = letters.reduce<Region>((a, l) => unite(a, l.ink), []);
  const plainOf = (footprint: Region) =>
    printablePlain(subtract(footprint, inkMask));
  const nameOf = (footprint: Region) =>
    letters
      .filter((l) => areaOf(overlap(footprint, l.solid)) > 1)
      .map((l) => l.char)
      .join("");

  let pieces: PuzzleLayout["pieces"];
  let attempts = 1;
  let board: Region | null = null;
  let wells: Region | null = null;

  if (style === "jigsaw") {
    // A big panel at a small piece size makes a hundred pieces and takes
    // seconds to cut
    pieceSize = Math.max(pieceSize, Math.sqrt((width * height) / 80));
    const ink = letters.reduce<Region>((a, l) => unite(a, letterRegion(l)), []);
    const cut = cutJigsaw(size, ink, { seed, pieceSize, gap: clearance });
    attempts = cut.attempts;
    const ordered = [
      ...cut.pieces
        .filter((p) => p.kind === "letter")
        .sort((a, b) => a.box[0] - b.box[0]),
      ...cut.pieces
        .filter((p) => p.kind === "bg")
        .sort(
          (a, b) =>
            Math.floor((a.box[1] + a.box[3]) / 2 / pieceSize) -
              Math.floor((b.box[1] + b.box[3]) / 2 / pieceSize) ||
            a.box[0] + a.box[2] - b.box[0] - b.box[2],
        ),
    ];
    const ids = new Map(ordered.map((p, i) => [p, i]));
    let n = 0;
    pieces = ordered.map((p, id) => ({
      id,
      name: p.kind === "letter" ? nameOf(p.fin) || "Letter" : `Piece ${++n}`,
      kind: p.kind === "letter" ? "letter" : "piece",
      footprint: p.fin,
      plain: plainOf(p.fin),
      knobs: p.knobs,
      mates: [
        ...new Set(p.mates.filter((m) => ids.has(m)).map((m) => ids.get(m)!)),
      ].sort((a, b) => a - b),
    }));
    // A mark too small to be a piece (a full stop) is printed on the
    // background piece round it
    const lettered = pieces
      .filter((p) => p.kind === "letter")
      .reduce<Region>((a, p) => unite(a, p.footprint), []);
    const merged = [
      ...new Set(
        letters
          .filter((l) => areaOf(overlap(lettered, l.ink)) < 0.5 * areaOf(l.ink))
          .map((l) => l.char),
      ),
    ];
    if (merged.length) {
      warnings.push({
        code: "merged-mark",
        message: `${list(merged)} ${merged.length === 1 ? "is" : "are"} too small to cut as ${merged.length === 1 ? "a piece" : "pieces"}, so ${merged.length === 1 ? "it's" : "they're"} printed in the letters' color on the piece round ${merged.length === 1 ? "it" : "them"}.`,
      });
    }
    const bad =
      cut.failures.unlocked +
      cut.failures.neck +
      cut.failures.hole +
      cut.failures.thin;
    if (bad > 0) {
      warnings.push({
        code: "cut-imperfect",
        message: `${bad === 1 ? "One piece" : `${bad} pieces`} didn't pass every check in 10 tries, so ${bad === 1 ? "it" : "they"} may be thin or loose. Another seed or piece size will cut it differently.`,
      });
    }
    if (pieces.length < 12) {
      warnings.push({
        code: "few-pieces",
        message: `This cut has only ${pieces.length} pieces. A smaller piece size or a wider puzzle makes more.`,
      });
    }
  } else {
    pieces = letters.map((l, id) => {
      const footprint = largest(grow(letterRegion(l), -clearance / 2));
      return {
        id,
        name: l.char,
        kind: "letter" as const,
        footprint,
        plain: plainOf(footprint),
        knobs: 0,
        mates: [],
      };
    });
    wells = letters.reduce<Region>(
      (a, l) => unite(a, grow(letterRegion(l), WELL_GROWTH)),
      [],
    );
    board = grow(
      grow(rectRegion(0, 0, width, height), -BOARD_RADIUS, true),
      BOARD_RADIUS,
    );
  }
  warnings.push({
    code: "small-part",
    message: "Some pieces are small. Keep them away from children under 3.",
  });

  return {
    style,
    text,
    size,
    clearance,
    seed,
    pieceSize,
    letters: set.placed.map((l) => ({ char: l.char, box: l.box })),
    pieces,
    board,
    wells,
    attempts,
    warnings,
  };
}
