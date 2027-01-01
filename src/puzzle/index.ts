export { layoutPuzzle, DEFAULT_PUZZLE_OPTIONS } from "./layout.js";
export type {
  PuzzleLayout,
  PuzzleLayoutOptions,
  PuzzleStyle,
} from "./layout.js";

export { buildPuzzle, DEFAULT_PUZZLE_COLORS } from "./build.js";
export type { Puzzle, PuzzleColorMode, PuzzleOptions } from "./build.js";

export type { PieceShape, PuzzleWarning } from "./letters.js";
export type { FontLike, GlyphPathCommand } from "../shared/text.js";

// So a puzzle can be made and saved from this entry alone
export { exportObjectsToThreeMf, exportToThreeMf } from "../threeMfExporter.js";
export type {
  ExportObject,
  ExportOptions,
  ExportPart,
  GroupingMode,
} from "../threeMfExporter.js";
export type { ColorMesh } from "../solids.js";
