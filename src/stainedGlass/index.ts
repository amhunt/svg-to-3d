export {
  layoutStainedGlass,
  DEFAULT_STAINED_GLASS_OPTIONS,
  DEFAULT_STAINED_GLASS_PALETTE,
} from "./layout.js";
export type {
  Box,
  FontLike,
  GlyphPathCommand,
  StainedGlassLayout,
  StainedGlassLayoutOptions,
  StainedGlassLetter,
  StainedGlassWarning,
} from "./layout.js";

export { buildStainedGlass } from "./build.js";
export type {
  StainedGlass,
  StainedGlassMount,
  StainedGlassOptions,
  StainedGlassPiece,
} from "./build.js";

export { starterStainedGlass, STARTER_STYLES } from "./starter.js";
export type { StarterStyle } from "./starter.js";

export {
  stainedGlassPrompt,
  stainedGlassTargets,
  parseStainedGlassBrief,
  extractStainedGlassSvg,
} from "./prompt.js";
export type {
  BriefBox,
  PanelShape,
  StainedGlassBrief,
  StainedGlassTargets,
} from "./prompt.js";

export { parseDesign } from "./design.js";
export type { DesignRegion } from "./design.js";

// So a sign can be made and saved from this entry alone
export { exportToThreeMf } from "../threeMfExporter.js";
export type { ExportOptions, GroupingMode } from "../threeMfExporter.js";
export type { ColorMesh } from "../solids.js";
