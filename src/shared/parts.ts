// Clipper regions out to the formats downstream code reads: SVG path data
// and extrudable parts.

import type { MultiPolygon, Pair } from "polygon-clipping";

import {
  DEFAULT_PART_OPTIONS,
  polysFromMultiPolygon,
  type SolidPart,
} from "../solids.js";
import { pointsOf, type RegionPoly } from "./clip.js";

const n3 = (n: number) => String(Math.round(n * 10000) / 10000);

/** Polygons as one SVG path, to be filled even-odd. */
export const pathData = (polys: RegionPoly[]): string =>
  polys
    .flatMap((poly) => [poly.outline, ...poly.holes])
    .map(
      (path) =>
        `M${pointsOf(path)
          .map((p) => `${n3(p.x)} ${n3(p.y)}`)
          .join("L")}Z`,
    )
    .join("");

export const toMultiPolygon = (polys: RegionPoly[]): MultiPolygon =>
  polys.map((poly) =>
    [poly.outline, ...poly.holes].map((path) =>
      pointsOf(path).map((p) => [p.x, p.y] as Pair),
    ),
  );

/** Polygons as one part of `color`, extruded `depth` mm with square edges. */
export const regionPart = (
  polys: RegionPoly[],
  color: string,
  depth: number,
): SolidPart => ({
  color,
  polys: polysFromMultiPolygon(toMultiPolygon(polys), 1e-3),
  options: { ...DEFAULT_PART_OPTIONS, extrudeDepth: depth },
});
