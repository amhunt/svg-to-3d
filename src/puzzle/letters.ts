// One character, made into one piece: what's cut, what's painted, and the
// small fixes that keep it a single solid. Both puzzle styles start here.

import type { Vec2 } from "../solids.js";
import {
  areaOf,
  grow,
  pointsOf,
  polygonsOf,
  polyRegion,
  regionOf,
  strokeRegion,
  subtract,
  unite,
  type Region,
} from "../shared/clip.js";
import { closestPair, resampleRing } from "../shared/rings.js";

/** Rings in a letter's outline can sit this far from the origin, mm. */
const LIMIT = 1e4;

export type PuzzleWarning = {
  /** Stable, for code: `"missing-glyph"`, `"cut-imperfect"`, … */
  code: string;
  /** A sentence for a person. */
  message: string;
};

/**
 * A piece's shape, ready to print: the footprint, already inset by half
 * the clearance, and the part of it shown in the wood color. The rest of
 * the footprint is the letter's color.
 */
export type PieceShape = {
  id: number;
  /** "H", "i", "Piece 12" */
  name: string;
  kind: "letter" | "piece";
  footprint: Region;
  plain: Region;
};

export type LetterPiece = {
  char: string;
  /** The letter with every gap closed and every part joined; no holes. */
  solid: Region;
  /** Holes big enough to cut out, each its own region. */
  counters: Region[];
  /** What's added to the font's ink: closed gaps, bridges, filled holes. */
  plain: Region;
  /** The font's own ink. */
  ink: Region;
  /** How many strips join separate parts (a dot, an accent) to the rest. */
  bridges: number;
  /** How many holes were too small to cut and were filled. */
  filled: number;
};

/** Width of the strip that joins a dot to its letter, mm. */
const BRIDGE = 4;
/** A closed gap smaller than this is a speck and stays open, mm². */
const MIN_FILL = 3;

/**
 * A character as one piece.
 *
 * 1. **Close** (`close` mm): gaps narrower than that between strokes are
 *    filled, so a cut never runs into a slot it can't follow.
 * 2. **Bridge**: separate parts — the dot of an "i", an accent — are joined
 *    to the biggest by a 4 mm strip between their closest points.
 * 3. **Counters**: a hole whose inscribed width is under `minCounter` is
 *    filled; a wider one stays a hole.
 *
 * Whatever 1–3 add is `plain`, printed in the wood color, so the letter
 * still reads as the font drew it.
 */
export function letterPiece(
  char: string,
  rings: Vec2[][],
  o: { minCounter: number; close: number },
): LetterPiece {
  const ink = regionOf(rings, LIMIT);
  let solid = ink;
  if (o.close > 0) {
    const closed = grow(grow(solid, o.close / 2), -o.close / 2);
    for (const p of polygonsOf(subtract(closed, solid))) {
      if (areaOf(polyRegion(p)) > MIN_FILL) solid = unite(solid, polyRegion(p));
    }
    solid = grow(solid, 0.002);
  }

  let bridges = 0;
  for (let g = 0; g < 8; g++) {
    const parts = polygonsOf(solid).sort(
      (a, b) => areaOf(polyRegion(b)) - areaOf(polyRegion(a)),
    );
    if (parts.length < 2) break;
    const main = resampleRing(pointsOf(parts[0].outline), 0.5);
    let best = Infinity;
    let pair: [Vec2, Vec2] = [main[0], main[0]];
    for (const q of parts.slice(1)) {
      const [u, v] = closestPair(main, resampleRing(pointsOf(q.outline), 0.5));
      const d = (u.x - v.x) ** 2 + (u.y - v.y) ** 2;
      if (d < best) {
        best = d;
        pair = [u, v];
      }
    }
    const [u, v] = pair;
    const d = Math.sqrt(best) || 1;
    // Run the strip half its width into both parts, so it can't meet
    // either at a point
    const ex = ((v.x - u.x) / d) * (BRIDGE / 2);
    const ey = ((v.y - u.y) / d) * (BRIDGE / 2);
    solid = unite(
      solid,
      strokeRegion(
        [
          [
            { x: u.x - ex, y: u.y - ey },
            { x: v.x + ex, y: v.y + ey },
          ],
        ],
        BRIDGE / 2,
        LIMIT,
      ),
    );
    bridges++;
  }

  const counters: Region[] = [];
  const outlines: Vec2[][] = [];
  let filled = 0;
  for (const p of polygonsOf(solid)) {
    outlines.push(pointsOf(p.outline));
    for (const h of p.holes) {
      const hole = regionOf([pointsOf(h)], LIMIT);
      if (grow(hole, -o.minCounter / 2).length) counters.push(hole);
      else filled++;
    }
  }
  solid = regionOf(outlines, LIMIT);
  const plain = subtract(counters.reduce(subtract, solid), ink);
  return { char, solid, counters, plain, ink, bridges, filled };
}

/** The letter as it's cut: its solid less its counters. */
export const letterRegion = (l: LetterPiece): Region =>
  l.counters.reduce(subtract, l.solid);
