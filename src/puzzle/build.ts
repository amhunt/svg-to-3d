// A puzzle layout made into meshes: every piece as a wood body with its
// lettering on top (or in solid colors), the tray beside it, and the
// objects a 3MF wants.

import {
  buildColorMeshes,
  countNonManifoldEdges,
  type ColorMesh,
  type Vec2,
} from "../solids.js";
import {
  grow,
  polygonsOf,
  rectRegion,
  regionOf,
  subtract,
  tidy,
  unite,
  type Region,
  type RegionPoly,
} from "../shared/clip.js";
import { pathData, regionPart } from "../shared/parts.js";
import type { ExportObject } from "../threeMfExporter.js";
import type { PuzzleWarning } from "./letters.js";
import { DEFAULT_PUZZLE_OPTIONS, type PuzzleLayout } from "./layout.js";

export type PuzzleColorMode = "face" | "solid";

export type PuzzleOptions = {
  /**
   * How tall the pieces are, mm. A jigsaw: default 4, 3 to 6. Tray style
   * letters: default 10, 8 to 14.
   */
  thickness?: number;
  /**
   * The tray: for a jigsaw, a frame the puzzle drops into; for the tray
   * style, the board of wells. Default true.
   */
  tray?: boolean;
  /**
   * `"face"` (default): wood pieces with the letters' color in the top
   * 0.6 mm, three layers of filament swaps. `"solid"`: the color runs the
   * full height, so the swaps go on every layer.
   */
  colorMode?: PuzzleColorMode;
  /** `#rrggbb`. The tray defaults to the board's color. */
  colors?: { board?: string; letters?: string; tray?: string };
};

export type Puzzle = {
  /** "Puzzle" and, with a tray, "Tray", laid out side by side, for `exportObjectsToThreeMf`. */
  objects: ExportObject[];
  /**
   * The same meshes one per color, placed as they print, for a preview. They
   * come in the order of their filament slots, so the first is on slot 1.
   */
  meshes: ColorMesh[];
  /** The pieces and the tray from above, mm. */
  svg: string;
  size: { width: number; height: number; thickness: number };
  traySize: { width: number; height: number; thickness: number } | null;
  pieceCount: number;
  warnings: PuzzleWarning[];
};

export const DEFAULT_PUZZLE_COLORS = {
  board: "#d9b382",
  letters: "#cd000e",
} as const;

/** How deep the letters' color goes in `"face"` mode, mm. */
const FACE = 0.6;
/** The tray's floor, mm. */
const FLOOR = 1.6;
/** The tray style's wells, mm. */
const WELL_DEPTH = 4;
/** A jigsaw tray's frame round the well, mm. */
const TRAY_RIM = 6;
/** How much room the jigsaw has in its tray, per side beyond half the clearance, mm. */
const TRAY_GROWTH = 0.4;
/** The finger notch's radius, and how far it reaches into the frame, mm. */
const NOTCH = { radius: 9, reach: 4 };
/** Between the puzzle and its tray on the plate, mm. */
const PLATE_GAP = 10;

const normalizeHex = (color: string): string => {
  const c = color.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(c)) return c;
  if (/^#[0-9a-f]{3}$/.test(c))
    return `#${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}`;
  throw new RangeError(`"${color}" isn't a #rrggbb color`);
};

/** How far a region is opened before it's meshed, mm. */
const SLIVER = 0.002;

/**
 * A region ready to mesh. Booleans leave zero-width slivers (where a
 * letter's ink meets its bridge, or a well's offset meets the board) and
 * runs of near-duplicate points; either makes edges the mesh can't close.
 * Opening by 2 µm cuts the slivers, and tidying thins the points.
 */
const meshable = (r: Region): RegionPoly[] =>
  polygonsOf(grow(grow(r, -SLIVER), SLIVER))
    .map(tidy)
    .filter((p): p is RegionPoly => p !== null);

/** Meshes of one color joined into one; they don't share vertices. */
function mergeMeshes(meshes: ColorMesh[], name?: string): ColorMesh {
  const vertices = new Float32Array(
    meshes.reduce((n, m) => n + m.vertices.length, 0),
  );
  const triangles = new Uint32Array(
    meshes.reduce((n, m) => n + m.triangles.length, 0),
  );
  let v = 0;
  let t = 0;
  for (const m of meshes) {
    vertices.set(m.vertices, v);
    for (let i = 0; i < m.triangles.length; i++)
      triangles[t + i] = m.triangles[i] + v / 3;
    v += m.vertices.length;
    t += m.triangles.length;
  }
  return {
    color: meshes[0].color,
    ...(name ? { name } : {}),
    vertices,
    triangles,
    nonManifoldEdges: countNonManifoldEdges(triangles),
    bevelFallbacks: meshes.reduce((n, m) => n + m.bevelFallbacks, 0),
  };
}

/** A mesh moved up by `dy`, in place. */
function lift(mesh: ColorMesh, dy: number): ColorMesh {
  for (let i = 1; i < mesh.vertices.length; i += 3) mesh.vertices[i] += dy;
  return mesh;
}

/** Extrude regions of one color, each from `base` to `base + depth`. */
function slab(
  r: Region,
  color: string,
  depth: number,
  base: number,
): ColorMesh[] {
  const polys = meshable(r);
  if (polys.length === 0) return [];
  return buildColorMeshes([regionPart(polys, color, depth)]).map((m) =>
    lift(m, base),
  );
}

/** Plate-space bounds (3MF x, y) of some meshes. */
function plateBounds(meshes: ColorMesh[]) {
  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity;
  for (const m of meshes) {
    const v = m.vertices;
    for (let i = 0; i < v.length; i += 3) {
      x0 = Math.min(x0, v[i]);
      x1 = Math.max(x1, v[i]);
      y0 = Math.min(y0, -v[i + 2]);
      y1 = Math.max(y1, -v[i + 2]);
    }
  }
  return { x0, x1, y0, y1 };
}

const ringsPath = (r: Region) => pathData(polygonsOf(r));

/**
 * Make a puzzle printable: meshes for every piece and the tray, the two
 * objects to export, and a flat drawing.
 *
 * Each piece is one footprint split into lettering and wood. In `"face"`
 * mode the piece is wood to 0.6 mm below its top and the split shows only
 * in that last 0.6 mm; in `"solid"` mode both colors run the full height.
 * The tray is one color: a 1.6 mm floor and a frame (jigsaw) or a board of
 * wells (tray style), as two parts of one object.
 */
export function buildPuzzle(
  layout: PuzzleLayout,
  o: PuzzleOptions = {},
): Puzzle {
  const jigsaw = layout.style === "jigsaw";
  const range = jigsaw ? [3, 6] : [8, 14];
  const thickness =
    o.thickness ?? DEFAULT_PUZZLE_OPTIONS.thickness[layout.style];
  if (
    !Number.isFinite(thickness) ||
    thickness < range[0] ||
    thickness > range[1]
  ) {
    throw new RangeError(
      `thickness must be from ${range[0]} to ${range[1]} mm for the ${layout.style} style`,
    );
  }
  const colorMode = o.colorMode ?? DEFAULT_PUZZLE_OPTIONS.colorMode;
  if (colorMode !== "face" && colorMode !== "solid") {
    throw new RangeError('colorMode must be "face" or "solid"');
  }
  const board = normalizeHex(o.colors?.board ?? DEFAULT_PUZZLE_COLORS.board);
  const ink = normalizeHex(o.colors?.letters ?? DEFAULT_PUZZLE_COLORS.letters);
  const trayColor = normalizeHex(o.colors?.tray ?? board);
  const withTray = o.tray ?? DEFAULT_PUZZLE_OPTIONS.tray;
  const { width: W, height: H } = layout.size;

  // Pieces: all footprints at once (each polygon is meshed on its own)
  const plain = layout.pieces.reduce<Region>((a, p) => unite(a, p.plain), []);
  const footprints = layout.pieces.reduce<Region>(
    (a, p) => unite(a, p.footprint),
    [],
  );
  const inked = subtract(footprints, plain);
  const wood: ColorMesh[] = [];
  const letters: ColorMesh[] = [];
  if (colorMode === "face") {
    const body = thickness - FACE;
    wood.push(
      ...slab(footprints, board, body, 0),
      ...slab(plain, board, FACE, body),
    );
    letters.push(...slab(inked, ink, FACE, body));
  } else {
    wood.push(...slab(plain, board, thickness, 0));
    letters.push(...slab(inked, ink, thickness, 0));
  }
  // The same color for both makes one part
  const pieceParts: ColorMesh[] = [];
  if (board === ink) {
    pieceParts.push(mergeMeshes([...wood, ...letters], "Pieces"));
  } else {
    if (wood.length) pieceParts.push(mergeMeshes(wood, "Wood"));
    if (letters.length) pieceParts.push(mergeMeshes(letters, "Letters"));
  }

  // The tray: a floor, and above it a frame or a board of wells
  let floor: Region = [];
  let rim: Region = [];
  let rimHeight = 0;
  if (withTray && jigsaw) {
    const well = grow(rectRegion(0, 0, W, H), TRAY_GROWTH);
    const outside = grow(well, TRAY_RIM);
    const edge = H + TRAY_GROWTH;
    const notch = regionOf(
      [
        Array.from({ length: 64 }, (_, i): Vec2 => ({
          x: W / 2 + NOTCH.radius * Math.cos((i * Math.PI) / 32),
          y:
            edge +
            NOTCH.reach -
            NOTCH.radius +
            NOTCH.radius * Math.sin((i * Math.PI) / 32),
        })),
      ],
      1e4,
    );
    floor = outside;
    rim = subtract(outside, unite(well, notch));
    rimHeight = thickness - 1;
  } else if (withTray && layout.board && layout.wells) {
    floor = layout.board;
    rim = subtract(layout.board, layout.wells);
    rimHeight = WELL_DEPTH;
  }
  const trayParts: ColorMesh[] = [];
  if (floor.length) {
    trayParts.push(
      mergeMeshes(slab(floor, trayColor, FLOOR, 0), "Floor"),
      mergeMeshes(
        slab(rim, trayColor, rimHeight, FLOOR),
        jigsaw ? "Frame" : "Wells",
      ),
    );
  }

  // Filament slots: one per color, the wood's first if anything is made of it
  const slots = new Map<string, number>();
  const slot = (c: string) => {
    if (!slots.has(c)) slots.set(c, slots.size + 1);
    return slots.get(c)!;
  };
  if ([...pieceParts, ...trayParts].some((m) => m.color === board)) slot(board);
  const objects: ExportObject[] = [
    {
      name: "Puzzle",
      parts: pieceParts.map((m) => ({
        mesh: m,
        slot: slot(m.color),
        name: m.name,
      })),
    },
  ];
  if (trayParts.length) {
    objects.push({
      name: "Tray",
      parts: trayParts.map((m) => ({
        mesh: m,
        slot: slot(m.color),
        name: m.name,
      })),
    });
  }

  // Side by side along whichever way keeps the plate squarer, centred
  const bounds = objects.map((ob) => plateBounds(ob.parts.map((p) => p.mesh)));
  const spanX =
    bounds.reduce((a, b) => a + b.x1 - b.x0, 0) +
    PLATE_GAP * (bounds.length - 1);
  const spanY =
    bounds.reduce((a, b) => a + b.y1 - b.y0, 0) +
    PLATE_GAP * (bounds.length - 1);
  const maxX = Math.max(...bounds.map((b) => b.x1 - b.x0));
  const maxY = Math.max(...bounds.map((b) => b.y1 - b.y0));
  const alongX = Math.max(spanX, maxY) <= Math.max(spanY, maxX);
  let cursor = -(alongX ? spanX : spanY) / 2;
  objects.forEach((ob, i) => {
    const b = bounds[i];
    if (alongX) {
      ob.at = [cursor - b.x0, -(b.y0 + b.y1) / 2];
      cursor += b.x1 - b.x0 + PLATE_GAP;
    } else {
      // The puzzle at the back, the tray in front
      ob.at = [-(b.x0 + b.x1) / 2, -cursor - b.y1];
      cursor += b.y1 - b.y0 + PLATE_GAP;
    }
  });

  // The preview: everything where it prints, one mesh per color
  const byColor = new Map<string, ColorMesh[]>();
  for (const ob of objects) {
    const [dx, dy] = ob.at!;
    for (const p of ob.parts) {
      const m: ColorMesh = { ...p.mesh, vertices: p.mesh.vertices.slice() };
      for (let i = 0; i < m.vertices.length; i += 3) {
        m.vertices[i] += dx;
        m.vertices[i + 2] -= dy;
      }
      const list = byColor.get(m.color) ?? [];
      list.push(m);
      byColor.set(m.color, list);
    }
  }
  const meshes = [...slots.keys()].map((c) => mergeMeshes(byColor.get(c)!));

  // The drawing: tray, then pieces as cut, lettering on top
  const pad = floor.length ? (jigsaw ? TRAY_GROWTH + TRAY_RIM : 0) : 0;
  const view = [-pad, -pad, W + 2 * pad, H + 2 * pad].map(
    (n) => Math.round(n * 1000) / 1000,
  );
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view.join(" ")}" width="${view[2]}mm" height="${view[3]}mm">` +
    (rim.length
      ? `<path d="${ringsPath(rim)}" fill="${trayColor}" fill-rule="evenodd" stroke="#000" stroke-opacity="0.25" stroke-width="0.2"/>`
      : "") +
    `<g stroke="#000" stroke-opacity="0.5" stroke-width="0.2">` +
    layout.pieces
      .map(
        (p) =>
          `<path d="${ringsPath(p.footprint)}" fill="${board}" fill-rule="evenodd"/>`,
      )
      .join("") +
    `</g>` +
    `<path d="${ringsPath(inked)}" fill="${ink}" fill-rule="evenodd"/>` +
    `</svg>`;

  const trayBounds = floor.length ? plateBounds(trayParts) : null;
  return {
    objects,
    meshes,
    svg,
    size: { width: W, height: H, thickness },
    traySize: trayBounds
      ? {
          width: trayBounds.x1 - trayBounds.x0,
          height: trayBounds.y1 - trayBounds.y0,
          thickness: FLOOR + rimHeight,
        }
      : null,
    pieceCount: layout.pieces.length,
    warnings: [...layout.warnings],
  };
}
