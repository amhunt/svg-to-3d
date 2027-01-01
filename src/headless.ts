// The converter for places without a DOM: Cloudflare Workers, plain Node, a
// Web Worker. Same API as the main entry, with an XML parser built in.
//
// three's SVGLoader leans on more of a browser than `DOMParser`: it reads
// inline styles through `style`, and follows `<use>` through
// `viewportElement`. xmldom has neither, so just what the loader and the
// pre-pass touch is added to its elements here.

import {
  DOMParser as XmlParser,
  Element as XmlElement,
  XMLSerializer,
} from "@xmldom/xmldom";

import {
  analyzeSvg as analyzeWith,
  type AnalyzeOptions,
  type SvgAnalysis,
  type SvgDom,
} from "./svgProcessor.js";
import { parseDeclarations } from "./shared/css.js";

export * from "./index.js";

/** Declarations by name. Anything not set reads as "", as in a browser. */
type Style = Record<string, string>;

/** Longest text the entities in a file can grow it by, in characters. */
const MAX_ENTITY_GROWTH = 1_000_000;

/**
 * Fill in the entities a file declares for itself. Older Illustrator exports
 * keep their namespaces in them, and xmldom doesn't read them.
 */
function expandEntities(text: string): string {
  const doctype = /<!DOCTYPE[^[>]*(?:\[([\s\S]*?)\]\s*)?>/i.exec(text);
  if (!doctype) return text;
  const entities = new Map<string, string>();
  for (const m of (doctype[1] ?? "").matchAll(
    /<!ENTITY\s+([\w:.-]+)\s+(?:"([^"]*)"|'([^']*)')\s*>/g,
  )) {
    if (!entities.has(m[1])) entities.set(m[1], m[2] ?? m[3]);
  }
  const body = text.slice(doctype.index + doctype[0].length);
  if (entities.size === 0) return text.slice(0, doctype.index) + body;

  let budget = MAX_ENTITY_GROWTH;
  const fill = (from: string, open: string[]): string =>
    from.replace(/&([\w:.-]+);/g, (whole, name: string) => {
      const value = entities.get(name);
      if (value === undefined) return whole;
      budget -= value.length + 1;
      if (budget < 0 || open.includes(name)) {
        throw new Error("The entities in that SVG expand to too much text");
      }
      return fill(value, [...open, name]);
    });
  return text.slice(0, doctype.index) + fill(body, []);
}

/** xmldom's element, with the parts of a browser's that the loader needs. */
const idsOf = new WeakMap<object, Map<string, XmlElement>>();

const define = (name: string, get: (this: XmlElement) => unknown): void => {
  if (name in XmlElement.prototype) return;
  Object.defineProperty(XmlElement.prototype, name, {
    configurable: true,
    get,
  });
};

let ready = false;

/** Runs on first use, so importing this file changes nothing. */
function extendElements(): void {
  if (ready) return;
  ready = true;
  define("style", function () {
    const style: Style = Object.create(null) as Style;
    const declared = parseDeclarations(this.getAttribute("style") ?? "");
    for (const [name, { value }] of declared) style[name] = value;
    return new Proxy(style, {
      get: (all, name) => (typeof name === "string" ? (all[name] ?? "") : ""),
    });
  });
  define("viewportElement", function () {
    const doc = this.ownerDocument!;
    return {
      getElementById: (id: string) => {
        let ids = idsOf.get(doc);
        if (!ids) {
          ids = new Map();
          for (const el of Array.from(doc.getElementsByTagName("*"))) {
            const own = el.getAttribute("id");
            if (own && !ids.has(own)) ids.set(own, el);
          }
          idsOf.set(doc, ids);
        }
        return ids.get(id) ?? null;
      },
    };
  });
  define("querySelectorAll", function () {
    return (selector: string) => queryTags(this, selector);
  });
  define("remove", function () {
    return () => {
      this.parentNode?.removeChild(this);
    };
  });
}

/** `querySelectorAll` for a list of tag names, all the loader asks for. */
function queryTags(
  from: Pick<XmlElement, "getElementsByTagName">,
  selector: string,
): XmlElement[] {
  const tags = new Set(selector.split(",").map((tag) => tag.trim()));
  return Array.from(from.getElementsByTagName("*")).filter((el) =>
    tags.has(el.localName ?? el.nodeName),
  );
}

class HeadlessParser {
  parseFromString(text: string): Document {
    extendElements();
    const parser = new XmlParser({
      onError: (level, message) => {
        if (level !== "warning") throw new Error(message);
      },
    });
    const doc = parser.parseFromString(
      expandEntities(text.replace(/^\uFEFF/, "")),
      "image/svg+xml",
    );
    return Object.assign(doc, {
      querySelectorAll: (selector: string) => queryTags(doc, selector),
    }) as unknown as Document;
  }
}

const dom = {
  DOMParser: HeadlessParser,
  XMLSerializer,
} as unknown as SvgDom;

/** `analyzeSvg` from the main entry, without needing a `DOMParser`. */
export const analyzeSvg = (
  svgText: string,
  options: Omit<AnalyzeOptions, "dom"> = {},
): SvgAnalysis => analyzeWith(svgText, { ...options, dom });
