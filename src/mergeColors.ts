import { colorDifference, hexToLab, type Lab } from "./shared/labColor.js";
import { visibleAreas, type SvgAnalysis } from "./svgProcessor.js";

export type MergeColorsOptions = {
  /** The most colors to keep, like the number of filaments you can load. No limit unless set. */
  maxColors?: number;
  /**
   * Colors that look closer than this become one, whatever `maxColors` is.
   * It's a CIEDE2000 difference: 1 can barely be seen, 5 is plainly two
   * colors. Default 2.5, and 0 leaves similar colors alone.
   */
  similar?: number;
};

export type ColorMerge = {
  /** The color that's gone. */
  from: string;
  /** The color it prints in now, always one that was kept. */
  to: string;
  /** Whether it looked like `to`, or there were more colors than `maxColors`. */
  reason: "similar" | "limit";
};

type Swatch = {
  hex: string;
  lab: Lab;
  area: number;
  /** Where it came in the file, to settle a tie. */
  index: number;
};

const biggestFirst = (a: Swatch, b: Swatch): number =>
  b.area - a.area || a.index - b.index;

/** The one that looks most like `to`. A tie goes to the bigger one. */
function nearest(to: Swatch, among: Swatch[]): Swatch {
  let best = among[0];
  let least = Infinity;
  for (const swatch of among) {
    const difference = colorDifference(to.lab, swatch.lab);
    if (
      difference < least ||
      (difference === least && biggestFirst(swatch, best) < 0)
    ) {
      best = swatch;
      least = difference;
    }
  }
  return best;
}

/**
 * Bring a drawing down to fewer colors, so it needs fewer filaments.
 *
 * Colors that look alike are merged first, which tidies up traced art. Then,
 * while there are more than `maxColors`, the color that covers the least is
 * given to the one that looks most like it.
 *
 * Returns a new analysis for `processAnalysis`, and what was merged. The one
 * passed in isn't changed.
 */
export function mergeColors(
  analysis: SvgAnalysis,
  { maxColors = Infinity, similar = 2.5 }: MergeColorsOptions = {},
): { analysis: SvgAnalysis; merges: ColorMerge[] } {
  if (!(maxColors >= 1)) {
    throw new RangeError("maxColors must be 1 or more");
  }
  if (!(similar >= 0)) {
    throw new RangeError("similar must be 0 or more");
  }
  const areas = visibleAreas(analysis);
  const swatches = analysis.colors.map((hex, index): Swatch => ({
    hex,
    lab: hexToLab(hex),
    area: areas.get(hex) ?? 0,
    index,
  }));

  // Alike, however long the chain: a run of colors each a hair from the next
  // is one color.
  const group = swatches.map((_, i) => i);
  const find = (i: number): number => {
    while (group[i] !== i) i = group[i] = group[group[i]];
    return i;
  };
  for (let i = 0; i < swatches.length; i++) {
    for (let j = i + 1; j < swatches.length; j++) {
      if (colorDifference(swatches[i].lab, swatches[j].lab) < similar) {
        group[find(i)] = find(j);
      }
    }
  }
  const groups = new Map<number, Swatch[]>();
  swatches.forEach((swatch, i) => {
    const members = groups.get(find(i)) ?? [];
    members.push(swatch);
    groups.set(find(i), members);
  });

  const gone = new Map<string, { to: string; reason: ColorMerge["reason"] }>();
  const kept: Swatch[] = [];
  for (const members of groups.values()) {
    const [keeper, ...rest] = members.sort(biggestFirst);
    for (const { hex, area } of rest) {
      gone.set(hex, { to: keeper.hex, reason: "similar" });
      keeper.area += area;
    }
    kept.push(keeper);
  }

  while (kept.length > Math.floor(maxColors)) {
    kept.sort(biggestFirst);
    const least = kept.pop()!;
    const to = nearest(least, kept);
    gone.set(least.hex, { to: to.hex, reason: "limit" });
    to.area += least.area;
  }

  // One that was kept for a while passes on what it had taken in.
  const final = (hex: string): string => {
    let at = hex;
    for (let next = gone.get(at); next; next = gone.get(at)) at = next.to;
    return at;
  };
  const layers = analysis.layers.map(({ color, shapes }) => ({
    color: final(color),
    shapes,
  }));
  const shapesByColor: SvgAnalysis["shapesByColor"] = new Map();
  for (const { color, shapes } of layers) {
    const list = shapesByColor.get(color) ?? [];
    list.push(...shapes);
    shapesByColor.set(color, list);
  }
  return {
    analysis: {
      ...analysis,
      colors: [...shapesByColor.keys()],
      shapesByColor,
      layers,
    },
    merges: analysis.colors.flatMap((from) => {
      const merge = gone.get(from);
      return merge ? [{ from, to: final(from), reason: merge.reason }] : [];
    }),
  };
}
