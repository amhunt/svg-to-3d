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

export { describeSkipped } from "./skipped.js";
export type { SvgWarning } from "./skipped.js";

export { mergeColors } from "./mergeColors.js";
export type { ColorMerge, MergeColorsOptions } from "./mergeColors.js";

export {
  countFilamentChanges,
  findThinParts,
  fitsPlate,
  measureModel,
  scaleForWidth,
} from "./printCheck.js";
export type { ModelSize, ThinPart } from "./printCheck.js";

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
  DEFAULT_PUZZLE_OPTIONS,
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
  DEFAULT_STAINED_GLASS_OPTIONS,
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
