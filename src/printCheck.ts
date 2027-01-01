// Questions to ask about a model before it goes to the slicer. Sizes are mm.

import { areaOf, grow, polyArea, polygonsOf, subtract } from "./shared/clip.js";
import type { ColorMesh } from "./solids.js";
import { artWidth, visibleRegions, type SvgAnalysis } from "./svgProcessor.js";

export type ModelSize = {
  /** Left to right on the plate, mm. */
  width: number;
  /** Front to back on the plate, mm. */
  depth: number;
  /** Up from the plate, mm. */
  height: number;
};

const positive = (value: number, name: string): number => {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive number of millimetres`);
  }
  return value;
};

/** How big some meshes are together, as they're placed. All 0 with no meshes. */
export function measureModel(meshes: readonly ColorMesh[]): ModelSize {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const { vertices } of meshes) {
    for (let i = 0; i < vertices.length; i++) {
      const axis = i % 3;
      if (vertices[i] < min[axis]) min[axis] = vertices[i];
      if (vertices[i] > max[axis]) max[axis] = vertices[i];
    }
  }
  const [width, height, depth] = max.map((far, axis) =>
    Math.max(0, far - min[axis]),
  );
  return { width, depth, height };
}

/**
 * The `scale` for `processAnalysis` that makes the art `width` mm wide. It
 * goes by the filled shapes, so blank space around them doesn't count.
 */
export function scaleForWidth(analysis: SvgAnalysis, width: number): number {
  positive(width, "width");
  const units = artWidth(analysis);
  if (!(units > 0)) {
    throw new RangeError("There are no filled shapes in that SVG to measure");
  }
  return width / units;
}

/**
 * Whether a model fits on a print bed, turned a quarter if that helps, with
 * `margin` mm to spare on every side (2 by default). Leave more for a print
 * with several colors, since the slicer adds a purge tower.
 */
export function fitsPlate(
  model: ModelSize | readonly ColorMesh[],
  plate: ModelSize,
  { margin = 2 }: { margin?: number } = {},
): boolean {
  const size = "width" in model ? model : measureModel(model);
  const slack = 1e-6; // so 256 mm fits a 256 mm bed after rounding
  const width = plate.width - 2 * margin + slack;
  const depth = plate.depth - 2 * margin + slack;
  return (
    size.height <= plate.height + slack &&
    ((size.width <= width && size.depth <= depth) ||
      (size.depth <= width && size.width <= depth))
  );
}

export type ThinPart = {
  color: string;
  /** How much of this color can be seen from above, mm². */
  area: number;
  /** How much of that is too thin to print, mm². */
  thinArea: number;
};

/** Curves come back this far off when a region is shrunk and grown again, mm. */
const ROUNDING = 0.01;

/** What rounding a corner takes off isn't a thin part, in nozzle widths². */
const CORNER = 0.25;

/**
 * The colors with parts narrower than the nozzle, which a slicer leaves out.
 * Empty when it all prints. Pass the same `scale` as to `processAnalysis`.
 */
export function findThinParts(
  analysis: SvgAnalysis,
  scale: number,
  { nozzle = 0.4 }: { nozzle?: number } = {},
): ThinPart[] {
  positive(scale, "scale");
  positive(nozzle, "nozzle");
  const thin: ThinPart[] = [];
  for (const [color, region] of visibleRegions(analysis, scale)) {
    // Everywhere a dot as wide as the nozzle can reach
    const reached = grow(
      grow(region, ROUNDING / 2 - nozzle / 2),
      nozzle / 2 + ROUNDING,
    );
    const thinArea = polygonsOf(subtract(region, reached))
      .map(polyArea)
      .filter((area) => area > CORNER * nozzle * nozzle)
      .reduce((sum, area) => sum + area, 0);
    if (thinArea > 0) thin.push({ color, area: areaOf(region), thinArea });
  }
  return thin;
}

/** So 3 layers of 0.2 come to 0.6. */
const LAYER_SLACK = 1e-4;

/**
 * How many times the printer changes filament, if the slicer puts the colors
 * in the best order on every layer. Loading the first one doesn't count.
 *
 * Each color is taken to be on every layer from the bottom of its mesh to the
 * top. Two colors side by side need a change on every layer, and one on top
 * of the other needs a single change.
 */
export function countFilamentChanges(
  meshes: readonly ColorMesh[],
  { layerHeight = 0.2 }: { layerHeight?: number } = {},
): number {
  positive(layerHeight, "layerHeight");
  // A layer prints whatever is at its middle
  const layerAt = (y: number) =>
    Math.max(0, Math.floor((y - LAYER_SLACK) / layerHeight + 0.5));
  const spans = meshes.flatMap(({ color, vertices }) => {
    let low = Infinity;
    let high = -Infinity;
    for (let i = 1; i < vertices.length; i += 3) {
      if (vertices[i] < low) low = vertices[i];
      if (vertices[i] > high) high = vertices[i];
    }
    const from = layerAt(low + 2 * LAYER_SLACK);
    const to = layerAt(high);
    return to > from ? [{ color, from, to }] : [];
  });

  // Between two of these, every layer has the same colors
  const edges = [...new Set(spans.flatMap(({ from, to }) => [from, to]))].sort(
    (a, b) => a - b,
  );
  // The fewest changes so far, by the color left in the nozzle
  let ending = new Map<string, number>();
  for (let i = 0; i + 1 < edges.length; i++) {
    const colors = new Set(
      spans
        .filter(({ from, to }) => from <= edges[i] && to > edges[i])
        .map(({ color }) => color),
    );
    if (colors.size === 0) continue;
    const layers = edges[i + 1] - edges[i];
    const fewest = Math.min(...ending.values());
    const next = new Map<string, number>();
    for (const last of colors) {
      const totals = [...colors].map((first) => {
        const start =
          ending.size === 0
            ? 0
            : Math.min(ending.get(first) ?? Infinity, fewest + 1);
        return start + extraChanges(colors.size, layers, first === last);
      });
      next.set(last, Math.min(...totals) + layers * (colors.size - 1));
    }
    ending = next;
  }
  return ending.size === 0 ? 0 : Math.min(...ending.values());
}

/**
 * What it costs to start a run of layers on one color and end on another,
 * past the changes every layer needs. Two colors have to take turns, so where
 * they end depends on whether the number of layers is odd. Three or more can
 * end on any of them, except the one a single layer started on.
 */
function extraChanges(colors: number, layers: number, same: boolean): number {
  if (colors === 1) return 0;
  if (colors === 2) return (layers % 2 === 1) === same ? 1 : 0;
  return layers === 1 && same ? 1 : 0;
}
