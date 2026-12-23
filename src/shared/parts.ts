// Clipper regions out to the formats downstream code reads: SVG path data
// and extrudable parts.

import {
  DEFAULT_PART_OPTIONS,
  fromRings,
  type CleanPoly,
  type SolidPart,
} from "../solids.js";
import { pointsOf, polyRegion, type RegionPoly } from "./clip.js";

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

/** Clipper polygons as ones the mesh builder can take. */
export const cleanPolys = (
  polys: RegionPoly[],
  eps = 1e-3,
  erode?: number,
): CleanPoly[] =>
  polys
    .map((poly) => fromRings(polyRegion(poly).map(pointsOf), eps, erode))
    .filter((poly) => poly !== null);

/** Polygons as one part of `color`, extruded `depth` mm with square edges. */
export const regionPart = (
  polys: RegionPoly[],
  color: string,
  depth: number,
): SolidPart => ({
  color,
  polys: cleanPolys(polys),
  options: { ...DEFAULT_PART_OPTIONS, extrudeDepth: depth },
});
