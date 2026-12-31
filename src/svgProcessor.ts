import { Color, Path, Shape, Vector2 } from "three";
import { SVGLoader } from "three/examples/jsm/loaders/SVGLoader.js";
import type { ShapePath } from "three";

import {
  DEFAULT_PART_OPTIONS,
  ERODE,
  MIN_AREA,
  bboxOf,
  bboxesOverlap,
  buildColorMeshes,
  centerOnPlate,
  ensureWinding,
  type BBox,
  type CleanPoly,
  type ColorMesh,
  type PartOptions,
  type SolidPart,
  type Vec2,
} from "./solids.js";
import {
  FillRule,
  areaOf,
  grow,
  isSliver,
  mismatch,
  pointsOf,
  polyArea,
  polygonsOf,
  regionOf,
  sharpen,
  straighten,
  subtract,
  uniteAll,
  type Region,
} from "./shared/clip.js";
import { applyStylesheets } from "./shared/css.js";
import { cleanPolys } from "./shared/parts.js";

export { DEFAULT_PART_OPTIONS };
export type { ColorMesh, PartOptions };

const CURVE_SEGMENTS = 24;

/** One painted element, in document order. */
export type SvgLayer = {
  color: string;
  shapes: Shape[];
};

/** What the SVG contained that no filament can print, so a UI can say so. */
export type SkippedContent = {
  /** Stroked paths — the outline itself is dropped (fills underneath stay). */
  strokes: number;
  /** `<text>` elements. Convert to outlines first. */
  text: number;
  /** Embedded `<image>` bitmaps. */
  images: number;
  /** Gradient fills, flattened to their first stop color. */
  gradients: number;
  /** Pattern fills, skipped. */
  patterns: number;
  /** Shapes hidden by display, visibility, zero opacity or a transparent fill. */
  hidden: number;
  /** `clip-path` attributes ignored (a clip to the whole canvas doesn't count). */
  clipPaths: number;
  /** `mask` attributes ignored. */
  masks: number;
  /** Colors painted with partial opacity; they print solid. */
  translucent: string[];
};

export type SvgDocumentInfo = {
  viewBox: { x: number; y: number; width: number; height: number } | null;
  /** The root's declared size, when it's in a physical unit (`width="50mm"`). */
  physicalSize: { width: number; height: number } | null;
  /** mm per user unit implied by `physicalSize`, or null when the SVG has no physical size. */
  mmPerUnit: number | null;
};

export type SvgAnalysis = {
  /** Canonical `#rrggbb` colors, in order of first appearance. */
  colors: string[];
  shapesByColor: Map<string, Shape[]>;
  /** Every painted element in document order — what `flatten` walks. */
  layers: SvgLayer[];
  skipped: SkippedContent;
  document: SvgDocumentInfo;
};

export type ProcessOptions = {
  /**
   * Resolve overlaps in painter's order so every point of the plane belongs
   * to exactly one color — the color that's visible there. Off, every color
   * is extruded over its full footprint and the parts intersect wherever the
   * art overlapped; slicers then let the later part cut into the earlier
   * ones, so a color painted on top of another disappears. On by default.
   */
  flatten?: boolean;
};

// ===========================================================================
// Colors
// ===========================================================================

type ParsedFill =
  | { kind: "color"; hex: string; alpha: number }
  | { kind: "none" }
  | { kind: "url"; id: string };

const FALLBACK_COLOR = "#808080";

function hexByte(n: number): string {
  return Math.round(Math.max(0, Math.min(255, n)))
    .toString(16)
    .padStart(2, "0");
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${hexByte(r)}${hexByte(g)}${hexByte(b)}`;
}

/** CSS number or percentage → 0..1 alpha. */
function parseAlpha(s: string | undefined): number {
  if (s === undefined) return 1;
  const t = s.trim();
  if (t.endsWith("%")) return Math.max(0, Math.min(1, parseFloat(t) / 100));
  const n = parseFloat(t);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 1;
}

/** CSS channel: number (0..255) or percentage. */
function parseChannel(s: string): number {
  const t = s.trim();
  if (t.endsWith("%")) return (parseFloat(t) / 100) * 255;
  return parseFloat(t);
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hue = (((h % 360) + 360) % 360) / 360;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number): number => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * 6 * (2 / 3 - t);
    return p;
  };
  return [
    channel(hue + 1 / 3) * 255,
    channel(hue) * 255,
    channel(hue - 1 / 3) * 255,
  ];
}

/**
 * Parse a CSS fill into a canonical `#rrggbb` plus alpha. Understands what
 * design tools actually emit: named colors, 3/4/6/8-digit hex, rgb()/rgba()
 * with numbers or percentages, hsl()/hsla(), `transparent`, `currentColor`
 * (resolved through `currentColor`) and `url(#id)` references.
 */
function parseFill(raw: string | undefined, currentColor: string): ParsedFill {
  if (raw === undefined || raw === null) {
    return { kind: "color", hex: "#000000", alpha: 1 };
  }
  const s = raw.trim().toLowerCase();
  if (s === "" || s === "none") return { kind: "none" };
  if (s === "transparent") return { kind: "color", hex: "#000000", alpha: 0 };
  if (s === "currentcolor") return parseFill(currentColor, "#000000");

  // Ids are case-sensitive, so this one reads the fill as it was written.
  const url = /^url\(\s*['"]?#([^'")]+)['"]?\s*\)/i.exec(raw.trim());
  if (url) return { kind: "url", id: url[1] };

  const hex = /^#([0-9a-f]{3,8})$/.exec(s);
  if (hex) {
    const h = hex[1];
    if (h.length === 3 || h.length === 4) {
      const [r, g, b, a] = h.split("").map((c) => parseInt(c + c, 16));
      return {
        kind: "color",
        hex: rgbToHex(r, g, b),
        alpha: h.length === 4 ? a / 255 : 1,
      };
    }
    if (h.length === 6 || h.length === 8) {
      return {
        kind: "color",
        hex: `#${h.slice(0, 6)}`,
        alpha: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
      };
    }
    return { kind: "color", hex: FALLBACK_COLOR, alpha: 1 };
  }

  const fn = /^(rgba?|hsla?)\(([^)]*)\)$/.exec(s);
  if (fn) {
    const parts = fn[2]
      .replace(/\//g, " ")
      .split(/[\s,]+/)
      .filter(Boolean);
    if (parts.length < 3)
      return { kind: "color", hex: FALLBACK_COLOR, alpha: 1 };
    const alpha = parseAlpha(parts[3]);
    if (fn[1].startsWith("rgb")) {
      const [r, g, b] = parts.slice(0, 3).map(parseChannel);
      return { kind: "color", hex: rgbToHex(r, g, b), alpha };
    }
    const h = parseFloat(parts[0]);
    const sat = parseFloat(parts[1]) / 100;
    const light = parseFloat(parts[2]) / 100;
    const [r, g, b] = hslToRgb(h, sat, light);
    return { kind: "color", hex: rgbToHex(r, g, b), alpha };
  }

  const named = (Color.NAMES as Record<string, number>)[s];
  if (named !== undefined) {
    return {
      kind: "color",
      hex: `#${named.toString(16).padStart(6, "0")}`,
      alpha: 1,
    };
  }

  return { kind: "color", hex: FALLBACK_COLOR, alpha: 1 };
}

// ===========================================================================
// SVG pre-pass
//
// three's SVGLoader walks every element and only skips the children of
// <defs>. Anything else that isn't meant to render on its own — a <mask> or
// <clipPath> Figma leaves at the top level, a <symbol> waiting for a <use> —
// gets parsed as if it were artwork. It also never reads `display`, only
// looks for `xlink:href` on <use>, and hands url() fills back as white. The
// document is tidied here before the loader sees it.
// ===========================================================================

const DEFINITION_TAGS = new Set([
  "mask",
  "clippath",
  "pattern",
  "marker",
  "symbol",
  "lineargradient",
  "radialgradient",
  "filter",
]);

const XLINK = "http://www.w3.org/1999/xlink";

type GradientStop = { color: string; opacity: number };

type Prepared = {
  text: string;
  skipped: SkippedContent;
  document: SvgDocumentInfo;
  /** Gradient id → its first stop; patterns and unknown ids are absent. */
  gradientStops: Map<string, GradientStop>;
};

/** Tag name without a namespace prefix, lower-cased (XML keeps `clipPath`'s case; some parsers don't). */
function localName(el: Element): string {
  return (el.localName ?? el.nodeName.replace(/^.*:/, "")).toLowerCase();
}

function styleProp(el: Element, prop: string): string | null {
  const attr = el.getAttribute(prop);
  const inline = el.getAttribute("style");
  if (inline) {
    const m = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, "i").exec(
      inline,
    );
    if (m) return m[1].trim();
  }
  return attr;
}

function parseLength(
  raw: string | null,
): { value: number; unit: string } | null {
  if (!raw) return null;
  const m =
    /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*([a-z%]*)\s*$/i.exec(raw);
  if (!m) return null;
  return { value: parseFloat(m[1]), unit: m[2].toLowerCase() };
}

const MM_PER_UNIT: Record<string, number> = {
  mm: 1,
  cm: 10,
  q: 0.25,
  in: 25.4,
  pt: 25.4 / 72,
  pc: 25.4 / 6,
};

/** A length in the loader's pixels, which are 90 to an inch. */
const loaderPx = ({ value, unit }: { value: number; unit: string }): number =>
  unit in MM_PER_UNIT ? (value * MM_PER_UNIT[unit] * 90) / 25.4 : value;

/** What a percentage is a percentage of, in user units. */
type Viewport = { width: number; height: number };

/** The size of the nearest `<svg>` or `<symbol>` around an element that has one. */
function viewportOf(el: Element): Viewport | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const name = localName(p);
    if (name !== "svg" && name !== "symbol") continue;
    const viewBox = viewBoxOf(p);
    if (viewBox) return viewBox;
    const w = parseLength(p.getAttribute("width"));
    const h = parseLength(p.getAttribute("height"));
    if (!w || !h || w.unit === "%" || h.unit === "%") continue;
    // A page in mm is measured in CSS pixels, like `mmPerUnit`.
    const cssPx = ({ value, unit }: { value: number; unit: string }) =>
      unit in MM_PER_UNIT ? (value * MM_PER_UNIT[unit] * 96) / 25.4 : value;
    return { width: cssPx(w), height: cssPx(h) };
  }
  return null;
}

function viewBoxOf(el: Element): SvgDocumentInfo["viewBox"] {
  const n = (el.getAttribute("viewBox") ?? "")
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  return n.length === 4 && n.every(Number.isFinite) && n[2] > 0 && n[3] > 0
    ? { x: n[0], y: n[1], width: n[2], height: n[3] }
    : null;
}

function documentInfo(root: Element): SvgDocumentInfo {
  const viewBox = viewBoxOf(root);
  const w = parseLength(root.getAttribute("width"));
  const h = parseLength(root.getAttribute("height"));
  let physicalSize: SvgDocumentInfo["physicalSize"] = null;
  // `width="0mm"` or a negative one parses, but isn't a size.
  const inMm = w && h && MM_PER_UNIT[w.unit] && MM_PER_UNIT[h.unit];
  if (inMm && w.value > 0 && h.value > 0) {
    physicalSize = {
      width: w.value * MM_PER_UNIT[w.unit],
      height: h.value * MM_PER_UNIT[h.unit],
    };
  }

  let mmPerUnit: number | null = null;
  if (physicalSize) {
    // With a viewBox the user unit is a fraction of the declared width;
    // without one it's the CSS pixel.
    mmPerUnit = viewBox ? physicalSize.width / viewBox.width : 25.4 / 96;
  }

  return { viewBox, physicalSize, mmPerUnit };
}

/**
 * Write a rect out in numbers the loader reads correctly. It takes the number
 * in a percentage as it is, ignores sizes set in `style`, and doesn't limit a
 * corner's radius to half the side, so `rx="999"` would draw a shape far
 * bigger than the rect.
 */
function resolveRect(rect: Element): void {
  const viewport = viewportOf(rect);
  const across = viewport?.width ?? 100;
  const down = viewport?.height ?? 100;
  const resolve = (name: string, total: number): number | null => {
    const style = styleProp(rect, name)?.replace(/\s*!important$/i, "");
    // A size in `style` that can't be read, like `calc()`, leaves the attribute.
    const length =
      parseLength(style ?? null) ??
      (style === "auto" ? null : parseLength(rect.getAttribute(name)));
    if (!length) return null;
    return length.unit === "%"
      ? (length.value / 100) * total
      : loaderPx(length);
  };

  const width = resolve("width", across) ?? 0;
  const height = resolve("height", down) ?? 0;
  if (width <= 0 || height <= 0) {
    rect.remove(); // nothing to draw
    return;
  }

  // A radius that's missing, "auto" or negative copies the other one.
  const valid = (r: number | null) => (r !== null && r >= 0 ? r : null);
  const ownRx = valid(resolve("rx", across));
  const ownRy = valid(resolve("ry", down));
  const numbers = {
    x: resolve("x", across) ?? 0,
    y: resolve("y", down) ?? 0,
    width,
    height,
    rx: Math.min(ownRx ?? ownRy ?? 0, width / 2),
    ry: Math.min(ownRy ?? ownRx ?? 0, height / 2),
  };
  for (const [name, value] of Object.entries(numbers)) {
    rect.setAttribute(name, String(value));
  }
}

/** A clip-path that just trims to the canvas (Figma frames) changes nothing. */
function clipCoversCanvas(clip: Element, info: SvgDocumentInfo): boolean {
  const kids = Array.from(clip.children).filter((c) => c.nodeType === 1);
  if (kids.length !== 1 || localName(kids[0]) !== "rect") return false;
  const rect = kids[0];
  if (rect.hasAttribute("transform") || clip.hasAttribute("transform")) {
    return false;
  }
  const vb = info.viewBox ?? { x: 0, y: 0, width: Infinity, height: Infinity };
  const x = parseFloat(rect.getAttribute("x") ?? "0");
  const y = parseFloat(rect.getAttribute("y") ?? "0");
  const w = parseFloat(rect.getAttribute("width") ?? "0");
  const h = parseFloat(rect.getAttribute("height") ?? "0");
  if (!Number.isFinite(vb.width)) return false;
  const eps = 1e-6;
  return (
    x <= vb.x + eps &&
    y <= vb.y + eps &&
    x + w >= vb.x + vb.width - eps &&
    y + h >= vb.y + vb.height - eps
  );
}

function firstStop(
  gradient: Element,
  byId: Map<string, Element>,
  seen = new Set<Element>(),
): GradientStop | null {
  if (seen.has(gradient)) return null;
  seen.add(gradient);
  const stops = Array.from(gradient.children).filter(
    (c) => localName(c) === "stop",
  );
  if (stops.length > 0) {
    const first = stops
      .map((s) => ({
        el: s,
        offset: parseFloat(s.getAttribute("offset") ?? "0") || 0,
      }))
      .sort((a, b) => a.offset - b.offset)[0].el;
    return {
      color: styleProp(first, "stop-color") ?? "#000",
      opacity: parseAlpha(styleProp(first, "stop-opacity") ?? undefined),
    };
  }
  const href =
    gradient.getAttributeNS(XLINK, "href") ?? gradient.getAttribute("href");
  if (href?.startsWith("#")) {
    const parent = byId.get(href.slice(1));
    if (parent) return firstStop(parent, byId, seen);
  }
  return null;
}

/** The parts of a browser that `analyzeSvg` needs. */
export type SvgDom = {
  DOMParser: typeof DOMParser;
  XMLSerializer: typeof XMLSerializer;
};

/** Limits for SVGs from strangers. None apply unless set. */
export type SvgLimits = {
  /**
   * Throw if the SVG would draw more elements than this, counting each copy
   * a `<use>` makes. A few hundred bytes of nested ones can ask for millions.
   * Also throws if its stylesheets take more than 100 checks per element of
   * this to apply.
   */
  maxElements?: number;
  /** Throw if the outlines have more points than this, curves flattened. */
  maxPoints?: number;
  /**
   * Throw if the art overlaps itself more than this. It adds up the edges
   * near each other within a path, and the points of everything painted over
   * each color. This is what makes a small file slow, not its size.
   */
  maxOverlaps?: number;
};

export type AnalyzeOptions = SvgLimits & {
  /** What to parse with, when there's no global `DOMParser`. */
  dom?: SvgDom;
};

/** The SVG is fine, but bigger than one of the limits it was given. */
export class SvgLimitError extends RangeError {
  readonly limit: keyof SvgLimits;
  readonly max: number;

  constructor(limit: keyof SvgLimits, max: number) {
    const what = {
      maxElements: `draws more than ${max} elements, or has too many style rules for that many`,
      maxPoints: `has more than ${max} points in its outlines`,
      maxOverlaps: "has too many overlapping edges or shapes",
    }[limit];
    super(`That SVG ${what}`);
    this.name = "SvgLimitError";
    this.limit = limit;
    this.max = max;
  }
}

/** Selector checks allowed for each element of `maxElements`. */
const STYLE_CHECKS = 100;

const BROKEN = "That file isn't an SVG, or the XML inside it is broken";

/** How many elements the loader will visit, with every `<use>` followed. */
function countDrawn(root: Element): number {
  const byId = new Map<string, Element>();
  for (const el of Array.from(root.getElementsByTagName("*"))) {
    const id = el.getAttribute("id");
    if (id && !byId.has(id)) byId.set(id, el);
  }
  const counts = new Map<Element, number>();
  const open = new Set<Element>();
  const count = (el: Element): number => {
    const known = counts.get(el);
    if (known !== undefined) return known;
    if (open.has(el)) {
      throw new Error("A <use> in that SVG contains itself");
    }
    open.add(el);
    let total = 1;
    const name = localName(el);
    if (name === "use") {
      const href = el.getAttributeNS(XLINK, "href") ?? "";
      const target = byId.get(href.slice(1));
      if (target) total += count(target);
    }
    if (name !== "defs") {
      for (const child of Array.from(el.children)) total += count(child);
    }
    open.delete(el);
    counts.set(el, total);
    return total;
  };
  return count(root);
}

function prepareSvg(svgText: string, options: AnalyzeOptions): Prepared {
  const dom = options.dom ?? { DOMParser, XMLSerializer };
  let doc: Document;
  try {
    doc = new dom.DOMParser().parseFromString(svgText, "image/svg+xml");
  } catch (cause) {
    // A browser reports broken XML in the document, other parsers throw.
    throw new Error(BROKEN, { cause });
  }
  const root = doc.documentElement;
  if (
    !root ||
    localName(root) !== "svg" ||
    doc.getElementsByTagName("parsererror").length > 0
  ) {
    throw new Error(BROKEN);
  }

  const skipped: SkippedContent = {
    strokes: 0,
    text: 0,
    images: 0,
    gradients: 0,
    patterns: 0,
    hidden: 0,
    clipPaths: 0,
    masks: 0,
    translucent: [],
  };
  const info = documentInfo(root);
  const { maxElements = Infinity } = options;

  let checks = 0;
  applyStylesheets(
    [root, ...Array.from(root.getElementsByTagName("*"))],
    () => {
      if (++checks > maxElements * STYLE_CHECKS) {
        throw new SvgLimitError("maxElements", maxElements);
      }
    },
  );

  const all = Array.from(root.getElementsByTagName("*"));
  const byId = new Map<string, Element>();
  for (const el of all) {
    const id = el.getAttribute("id");
    if (id && !byId.has(id)) byId.set(id, el);
  }

  // Gradient stops, read before the gradients are tucked away.
  const gradientStops = new Map<string, GradientStop>();
  for (const el of all) {
    const name = localName(el);
    if (name === "lineargradient" || name === "radialgradient") {
      const id = el.getAttribute("id");
      const stop = id ? firstStop(el, byId) : null;
      if (id && stop) gradientStops.set(id, stop);
    }
  }

  const inDefs = (el: Element): boolean => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (localName(p) === "defs") return true;
    }
    return false;
  };

  // 1. Hidden subtrees go entirely.
  for (const el of all) {
    if (!el.isConnected) continue;
    if (styleProp(el, "display")?.trim().toLowerCase() === "none") {
      skipped.hidden++;
      el.remove();
    }
  }

  // 2. Resolve rects first, since a clip-path below can point at any of them.
  for (const el of all) {
    if (localName(el) === "rect") resolveRect(el);
  }

  // 3. Count the content that has no 3D meaning.
  for (const el of all) {
    if (!el.isConnected) continue;
    const name = localName(el);
    if (name === "text") skipped.text++;
    else if (name === "image") skipped.images++;
    if (styleProp(el, "mask")) skipped.masks++;
    const clip = styleProp(el, "clip-path");
    if (clip) {
      const m = /url\(\s*['"]?#([^'")]+)['"]?\s*\)/.exec(clip);
      const target = m ? byId.get(m[1]) : undefined;
      if (!target || !clipCoversCanvas(target, info)) skipped.clipPaths++;
    }
    // SVG 2 dropped the xlink prefix; the loader still wants it.
    if (name === "use" && !el.hasAttributeNS(XLINK, "href")) {
      const href = el.getAttribute("href");
      if (href) {
        if (!root.hasAttribute("xmlns:xlink")) {
          root.setAttributeNS(
            "http://www.w3.org/2000/xmlns/",
            "xmlns:xlink",
            XLINK,
          );
        }
        el.setAttributeNS(XLINK, "xlink:href", href);
      }
    }
  }

  // 4. Quarantine definitions that sit outside <defs>, where the loader
  //    would draw them. Moving (not deleting) keeps <use> references alive.
  let defs: Element | null = null;
  for (const el of all) {
    if (!el.isConnected) continue;
    if (!DEFINITION_TAGS.has(localName(el)) || inDefs(el)) continue;
    if (!defs) {
      defs = doc.createElementNS("http://www.w3.org/2000/svg", "defs");
      root.insertBefore(defs, root.firstChild);
    }
    defs.appendChild(el);
  }

  if (countDrawn(root) > maxElements) {
    throw new SvgLimitError("maxElements", maxElements);
  }

  const text = new dom.XMLSerializer().serializeToString(doc);
  return { text, skipped, document: info, gradientStops };
}

/** Nearest `color` property up the tree, for `currentColor` fills. */
function currentColorOf(node: Element | undefined): string {
  for (let el: Element | null = node ?? null; el; el = el.parentElement) {
    const c = styleProp(el, "color");
    if (c) return c;
  }
  return "#000000";
}

/** A shape's outline and holes, wound opposite ways round. */
function ringsOf(shape: Shape): Vec2[][] {
  const { shape: outline, holes } = shape.extractPoints(CURVE_SEGMENTS);
  return [outline, ...holes].map((ring, i) => ensureWinding(ring, i === 0));
}

/** Whether a ring turns one way only, and once, so it can't cross itself. */
function isConvex(ring: Vec2[], size: number): boolean {
  const edges = ring
    .map((p, i) => {
      const q = ring[(i + 1) % ring.length];
      return { x: q.x - p.x, y: q.y - p.y };
    })
    .filter((e) => Math.hypot(e.x, e.y) > size * 1e-9);
  let left = 0;
  let right = 0;
  edges.forEach((e, i) => {
    const f = edges[(i + 1) % edges.length];
    const turn = Math.atan2(e.x * f.y - e.y * f.x, e.x * f.x + e.y * f.y);
    if (turn > 0) left += turn;
    else right -= turn;
  });
  return Math.min(left, right) < 1e-6 && Math.max(left, right) < 3 * Math.PI;
}

/** How many mm across `shapesOf` treats a path as, whatever its real size. */
const RESOLVE_SIZE = 1000;

/**
 * A path's filled areas, holes and all. `toShapes()` works out which subpaths
 * are holes, but only if none of them cross themselves or each other. When
 * they do, the areas come from Clipper, following the path's fill rule.
 */
function shapesOf(path: ShapePath, evenOdd: boolean): Shape[] {
  const shapes = path.toShapes();
  const rings: Vec2[][] = path.subPaths
    .map((subPath) => subPath.getPoints(CURVE_SEGMENTS))
    .filter((ring) => ring.length >= 3);
  const { minX, minY, maxX, maxY } = bboxOf(rings.flat());
  const size = Math.max(maxX - minX, maxY - minY);
  const k = RESOLVE_SIZE / size;
  if (!(k > 0) || !Number.isFinite(k)) return shapes;
  // Most rects, circles and glass cells need no more checking than this.
  if (rings.length === 1 && isConvex(rings[0], size)) return shapes;
  const resolve = (from: Vec2[][], rule: FillRule) =>
    regionOf(
      from.map((ring) =>
        ring.map((p) => ({ x: (p.x - minX) * k, y: (p.y - minY) * k })),
      ),
      RESOLVE_SIZE,
      rule,
    );

  const region = resolve(rings, evenOdd ? FillRule.EvenOdd : FillRule.NonZero);
  const outlines = shapes.flatMap(ringsOf);
  const drawn = resolve(outlines, FillRule.NonZero);
  // A loop that runs backwards would cancel out whatever it's merged with.
  const forwards = resolve(outlines, FillRule.Positive);
  if (
    areaOf(drawn) - areaOf(forwards) < 1 &&
    areaOf(mismatch(region, drawn)) < 1
  ) {
    return shapes;
  }

  const toPath = <T extends Path>(target: T, ring: Vec2[]): T => {
    target.setFromPoints(
      ring.map((p) => new Vector2(p.x / k + minX, p.y / k + minY)),
    );
    return target;
  };
  return polygonsOf(region).map(({ outline, holes }) => {
    const shape = toPath(new Shape(), pointsOf(outline));
    shape.holes = holes.map((hole) => toPath(new Path(), pointsOf(hole)));
    return shape;
  });
}

/** Run three's loader, which only looks for a global `DOMParser`. */
function loadSvg(text: string, dom?: SvgDom) {
  const loader = new SVGLoader();
  if (!dom) return loader.parse(text);
  // Nothing else can run before this is put back, since parsing is synchronous.
  const before = Object.getOwnPropertyDescriptor(globalThis, "DOMParser");
  Object.defineProperty(globalThis, "DOMParser", {
    configurable: true,
    writable: true,
    value: dom.DOMParser,
  });
  try {
    return loader.parse(text);
  } finally {
    if (before) Object.defineProperty(globalThis, "DOMParser", before);
    else Reflect.deleteProperty(globalThis, "DOMParser");
  }
}

/** Pairs of edges in a path whose boxes overlap, given up on past `max`. */
function edgesNearby(rings: Vec2[][], max: number): number {
  const edges = rings.flatMap((ring) =>
    ring.map((p, i) => bboxOf([p, ring[(i + 1) % ring.length]])),
  );
  edges.sort((a, b) => a.minX - b.minX);
  let pairs = 0;
  for (let i = 0; i < edges.length; i++) {
    const a = edges[i];
    for (let j = i + 1; j < edges.length && edges[j].minX < a.maxX; j++) {
      const b = edges[j];
      if (b.minY < a.maxY && b.maxY > a.minY && ++pairs > max) return pairs;
    }
  }
  return pairs;
}

/** Adds up what a drawing will cost to build, and throws once it's too much. */
class Meter {
  private points = 0;
  private overlaps = 0;
  private readonly maxPoints: number;
  private readonly maxOverlaps: number;

  constructor({ maxPoints = Infinity, maxOverlaps = Infinity }: SvgLimits) {
    this.maxPoints = maxPoints;
    this.maxOverlaps = maxOverlaps;
  }

  private addOverlaps(count: number): void {
    this.overlaps += count;
    if (this.overlaps > this.maxOverlaps) {
      throw new SvgLimitError("maxOverlaps", this.maxOverlaps);
    }
  }

  /** Before a path's holes and crossings are worked out, the slow part. */
  path(path: ShapePath): void {
    if (this.maxPoints === Infinity && this.maxOverlaps === Infinity) return;
    const rings = path.subPaths.map((sub) => sub.getPoints(CURVE_SEGMENTS));
    for (const ring of rings) this.points += ring.length;
    if (this.points > this.maxPoints) {
      throw new SvgLimitError("maxPoints", this.maxPoints);
    }
    if (this.maxOverlaps !== Infinity) {
      this.addOverlaps(edgesNearby(rings, this.maxOverlaps));
    }
  }

  /** Before `flattenLayers` cuts each run of one color by those above it. */
  layers(layers: SvgLayer[]): void {
    if (this.maxOverlaps === Infinity) return;
    const runs: { color: string; bbox: BBox; points: number }[] = [];
    for (const { color, shapes } of layers) {
      const points = shapes.flatMap((shape) => ringsOf(shape).flat());
      const bbox = bboxOf(points);
      const last = runs.at(-1);
      if (last?.color === color) {
        last.points += points.length;
        last.bbox = {
          minX: Math.min(last.bbox.minX, bbox.minX),
          minY: Math.min(last.bbox.minY, bbox.minY),
          maxX: Math.max(last.bbox.maxX, bbox.maxX),
          maxY: Math.max(last.bbox.maxY, bbox.maxY),
        };
      } else runs.push({ color, bbox, points: points.length });
    }
    runs.forEach((run, i) => {
      for (const above of runs.slice(i + 1)) {
        if (bboxesOverlap(above.bbox, run.bbox)) this.addOverlaps(above.points);
      }
    });
  }
}

type PathStyle = {
  fill?: string;
  fillRule?: string;
  fillOpacity?: number;
  opacity?: number;
  stroke?: string;
  strokeWidth?: number;
  visibility?: string;
};

/**
 * Parse an SVG and group its filled shapes by color. It builds no meshes, so
 * it can run on its own to list the colors.
 * Throws when the text isn't an SVG at all, or an `SvgLimitError` when it's
 * over one of the limits in `options`.
 */
export function analyzeSvg(
  svgText: string,
  options: AnalyzeOptions = {},
): SvgAnalysis {
  const prepared = prepareSvg(svgText, options);
  const data = loadSvg(prepared.text, options.dom);
  const { skipped } = prepared;
  const meter = new Meter(options);

  const shapesByColor = new Map<string, Shape[]>();
  const layers: SvgLayer[] = [];
  const translucent = new Set<string>();

  for (const path of data.paths) {
    const userData = path.userData as
      { style?: PathStyle; node?: Element } | undefined;
    const style = userData?.style ?? {};

    if (
      style.stroke !== undefined &&
      style.stroke !== "none" &&
      (style.strokeWidth ?? 1) > 0
    ) {
      skipped.strokes++;
    }

    const visibility = style.visibility?.trim().toLowerCase();
    if (visibility === "hidden" || visibility === "collapse") {
      skipped.hidden++;
      continue;
    }

    let fill = parseFill(style.fill, currentColorOf(userData?.node));
    if (fill.kind === "url") {
      const stop = prepared.gradientStops.get(fill.id);
      if (stop === undefined) {
        skipped.patterns++;
        continue;
      }
      skipped.gradients++;
      fill = parseFill(stop.color, "#000000");
      if (fill.kind === "color") fill.alpha *= stop.opacity;
    }
    if (fill.kind !== "color") continue;

    const alpha = fill.alpha * (style.fillOpacity ?? 1) * (style.opacity ?? 1);
    if (alpha <= 0) {
      skipped.hidden++;
      continue;
    }
    if (alpha < 1) translucent.add(fill.hex);

    meter.path(path);
    const shapes = shapesOf(path, style.fillRule === "evenodd");
    if (shapes.length === 0) continue;

    const color = fill.hex;
    const list = shapesByColor.get(color) ?? [];
    list.push(...shapes);
    shapesByColor.set(color, list);
    layers.push({ color, shapes });
  }

  meter.layers(layers);
  skipped.translucent = Array.from(translucent);

  return {
    colors: Array.from(shapesByColor.keys()),
    shapesByColor,
    layers,
    skipped,
    document: prepared.document,
  };
}

// ===========================================================================
// Shapes → polygons
// ===========================================================================

/** Anything further out than this is clamped, mm. */
const LIMIT = 1e8;

/** How far an outline may be straightened, mm. Well below what FDM can print. */
const STRAIGHTEN = 1e-3;

/** The longest edge eroding can leave across the tip of a sharp corner, mm. */
const BLUNT = 8 * ERODE;

/** Turns a shape's points into mm on the plate. */
type Placement = { scale: number; origin: Vec2 };

/**
 * Resolve shapes painted in one color into a region: touching and overlapping
 * ones merged, so no edge ends up shared by more than two triangles.
 *
 * Stained-glass-style SVGs have many cells of the same color that touch or
 * overlap, and all of them are resolved in one go.
 */
function regionOfShapes(shapes: Shape[], { scale, origin }: Placement): Region {
  // SVG +Y (down the page) becomes +Z. Y up, X × Z pointing down, so the
  // art reads correctly from above; the exporter turns this into Z up.
  const toLocal = (p: Vec2): Vec2 => ({
    x: (p.x - origin.x) * scale,
    y: (p.y - origin.y) * scale,
  });
  // Outlines go one way round and holes the other, so a hole in one shape
  // doesn't cut into the shape under it.
  return regionOf(
    shapes.flatMap(ringsOf).map((ring) => ring.map(toLocal)),
    LIMIT,
  );
}

/**
 * Shrink a region by a hair, so nothing in it touches itself. Doing that to
 * the whole region, and not ring by ring, opens the points where a hole
 * touches its outline instead of pushing one across the other. It goes in too
 * far and most of the way back out, which cuts any neck so thin that rounding
 * could close it. It stops short of where the two sides of a cut would meet.
 */
function erode(region: Region): Region {
  const eroded = grow(region, -4 * ERODE, true);
  for (const back of [3, 2, 1]) {
    const grown = grow(eroded, back * ERODE, true);
    if (grown.length === eroded.length) return grown;
  }
  return eroded;
}

/** A region as clean polygons, a hair smaller so that none of them touch. */
const toPolys = (region: Region): CleanPoly[] => {
  // Straightening can fold one of these flat, onto its own edges.
  const flat = (path: Region[number]) => isSliver(path, 2 * STRAIGHTEN);
  return cleanPolys(
    polygonsOf(erode(region))
      .filter((poly) => polyArea(poly) >= MIN_AREA && !flat(poly.outline))
      .map(({ outline, holes }) => ({
        outline,
        holes: holes.filter((hole) => !flat(hole)),
      }))
      .map((poly) => sharpen(poly, BLUNT))
      .filter((poly) => poly !== null)
      .map((poly) => straighten(poly, STRAIGHTEN))
      .filter((poly) => poly !== null),
    0, // cleaned and eroded already
    0,
  );
};

/**
 * Painter's-order flatten. Walk the layers from the top of the stack down;
 * each run of same-colored layers keeps only what nothing above it covers.
 * Every point of the art then belongs to exactly one color — the one you
 * see — so black pupils painted over white eyes over a black head come out
 * as pupils, and the parts never intersect in 3D.
 *
 * Only the raw pieces above with an overlapping bounding box take part in
 * each difference, which keeps dense art (thousands of small cells) fast.
 */
function flattenLayers(
  layers: SvgLayer[],
  placement: Placement,
): Map<string, Region> {
  const runs: SvgLayer[] = [];
  for (const layer of layers) {
    const last = runs[runs.length - 1];
    if (last && last.color === layer.color) last.shapes.push(...layer.shapes);
    else runs.push({ color: layer.color, shapes: [...layer.shapes] });
  }

  const above: { bbox: BBox; region: Region }[] = [];
  const visibleByColor = new Map<string, Region[]>();

  for (let i = runs.length - 1; i >= 0; i--) {
    const region = regionOfShapes(runs[i].shapes, placement);
    if (region.length === 0) continue;
    const bbox = bboxOf(region.flat());
    const hits = above
      .filter((o) => bboxesOverlap(o.bbox, bbox))
      .flatMap((o) => o.region);
    const visible = subtract(region, hits);
    above.push({ bbox, region });

    const list = visibleByColor.get(runs[i].color) ?? [];
    list.push(visible);
    visibleByColor.set(runs[i].color, list);
  }

  // Runs of one color can still touch each other.
  return new Map(
    Array.from(visibleByColor, ([color, regions]) => [
      color,
      regions.length > 1 ? uniteAll(regions) : regions[0],
    ]),
  );
}

/** Measured from a point on the art, so a drawing far from its origin keeps its precision. */
const placementOf = (analysis: SvgAnalysis, scale: number): Placement => ({
  scale,
  origin: firstPoint(analysis.shapesByColor) ?? { x: 0, y: 0 },
});

/** What can be seen of each color, in mm at `scale`. */
export const visibleRegions = (
  analysis: SvgAnalysis,
  scale: number,
): Map<string, Region> =>
  flattenLayers(analysis.layers, placementOf(analysis, scale));

const artPoints = (analysis: SvgAnalysis): Vec2[] =>
  analysis.layers
    .flatMap(({ shapes }) => shapes.flatMap(ringsOf).flat())
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));

/** How wide the filled shapes are together, in SVG units. */
export function artWidth(analysis: SvgAnalysis): number {
  const { minX, maxX } = bboxOf(artPoints(analysis));
  return maxX - minX;
}

/** How much of each color can be seen, only good for comparing with each other. */
export function visibleAreas(analysis: SvgAnalysis): Map<string, number> {
  const { minX, maxX, minY, maxY } = bboxOf(artPoints(analysis));
  // Tiny units would round away on Clipper's grid
  const scale = RESOLVE_SIZE / Math.max(maxX - minX, maxY - minY);
  if (!(scale > 0) || !Number.isFinite(scale)) return new Map();
  return new Map(
    Array.from(visibleRegions(analysis, scale), ([color, region]) => [
      color,
      areaOf(region),
    ]),
  );
}

// ===========================================================================
// Public API
// ===========================================================================

/** The first point with real coordinates, since art can have `r="auto"`. */
function firstPoint(shapesByColor: Map<string, Shape[]>): Vec2 | undefined {
  for (const shapes of Array.from(shapesByColor.values())) {
    for (const shape of shapes) {
      const point = shape
        .getPoints(1)
        .find((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
      if (point) return point;
    }
  }
  return undefined;
}

/** Build the per-color 3D meshes from a parsed SVG plus per-part settings. */
export function processAnalysis(
  analysis: SvgAnalysis,
  scale: number,
  optionsByColor: Map<string, PartOptions>,
  options: ProcessOptions = {},
): ColorMesh[] {
  const flatten = options.flatten ?? true;
  const placement = placementOf(analysis, scale);

  // 1. Every color's footprint as clean polygons.
  const polysByColor = new Map<string, CleanPoly[]>();
  if (flatten && analysis.layers) {
    const flat = flattenLayers(analysis.layers, placement);
    for (const color of Array.from(analysis.shapesByColor.keys())) {
      const region = flat.get(color);
      polysByColor.set(color, region ? toPolys(region) : []);
    }
  } else {
    for (const [color, shapes] of Array.from(analysis.shapesByColor)) {
      polysByColor.set(color, toPolys(regionOfShapes(shapes, placement)));
    }
  }

  const parts: SolidPart[] = Array.from(polysByColor, ([color, polys]) => ({
    color,
    polys,
    options: optionsByColor.get(color) ?? DEFAULT_PART_OPTIONS,
  }));
  return centerOnPlate(buildColorMeshes(parts));
}
