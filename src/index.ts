export {
  analyzeSvg,
  processAnalysis,
  SvgLimitError,
  DEFAULT_PART_OPTIONS,
} from "./svgProcessor.js";
export type {
  AnalyzeOptions,
  ColorMesh,
  PartOptions,
  ProcessOptions,
  SkippedContent,
  SvgAnalysis,
  SvgDom,
  SvgDocumentInfo,
  SvgLayer,
  SvgLimits,
} from "./svgProcessor.js";

export { exportObjectsToThreeMf, exportToThreeMf } from "./threeMfExporter.js";
export type {
  ExportObject,
  ExportOptions,
  ExportPart,
  GroupingMode,
} from "./threeMfExporter.js";

export {
  layoutPuzzle,
  buildPuzzle,
  DEFAULT_PUZZLE_COLORS,
} from "./puzzle/index.js";
export type {
  PieceShape,
  Puzzle,
  PuzzleColorMode,
  PuzzleLayout,
  PuzzleLayoutOptions,
  PuzzleOptions,
  PuzzleStyle,
  PuzzleWarning,
} from "./puzzle/index.js";

export {
  layoutStainedGlass,
  buildStainedGlass,
  starterStainedGlass,
  STARTER_STYLES,
  stainedGlassPrompt,
  stainedGlassTargets,
  parseStainedGlassBrief,
  extractStainedGlassSvg,
  DEFAULT_STAINED_GLASS_PALETTE,
} from "./stainedGlass/index.js";
export type {
  Box,
  BriefBox,
  DesignRegion,
  FontLike,
  GlyphPathCommand,
  PanelShape,
  StainedGlass,
  StainedGlassBrief,
  StainedGlassLayout,
  StainedGlassLayoutOptions,
  StainedGlassLetter,
  StainedGlassMount,
  StainedGlassOptions,
  StainedGlassPiece,
  StainedGlassTargets,
  StainedGlassWarning,
  StarterStyle,
} from "./stainedGlass/index.js";
