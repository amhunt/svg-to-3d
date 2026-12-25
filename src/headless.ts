// The converter for places without a DOM: Cloudflare Workers, plain Node, a
// Web Worker. Same API as the main entry, with an XML parser built in.
//
// three's SVGLoader leans on more of a browser than `DOMParser`: it reads
// `<style>` rules through `sheet`, inline styles through `style`, and follows
// `<use>` through `viewportElement`. xmldom has none of those, so just what
// the loader and the pre-pass touch is added to its elements here.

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

export * from "./index.js";

/** Declarations by name. Anything not set reads as "", as in a browser. */
type Style = Record<string, string>;

const camelCase = (name: string): string =>
  name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

function parseDeclarations(css: string, name = (n: string) => n): Style {
  const style: Style = Object.create(null) as Style;
  // A `;` inside quotes or brackets, as in a data URL, doesn't end one.
  for (const part of css.match(/(?:"[^"]*"|'[^']*'|\([^)]*\)|[^;])+/g) ?? []) {
    const colon = part.indexOf(":");
    if (colon < 0) continue;
    const value = part
      .slice(colon + 1)
      .replace(/!\s*important\s*$/i, "")
      .trim();
    if (value) style[name(part.slice(0, colon).trim().toLowerCase())] = value;
  }
  return style;
}

type Rule = { type: number; selectorText: string; style: Style };

/** The plain rules in a stylesheet. The loader ignores every at-rule. */
function parseRules(source: string): Rule[] {
  const css = source.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, "");
  const rules: Rule[] = [];
  let at = 0;
  while (at < css.length) {
    const open = css.indexOf("{", at);
    // `@import …;` and `@charset …;` have no block.
    const semicolon = css.indexOf(";", at);
    if (semicolon >= 0 && (open < 0 || semicolon < open)) {
      at = semicolon + 1;
      continue;
    }
    if (open < 0) break;
    let depth = 1;
    let end = open + 1;
    for (; end < css.length && depth > 0; end++) {
      if (css[end] === "{") depth++;
      else if (css[end] === "}") depth--;
    }
    const selectorText = css.slice(at, open).trim();
    if (!selectorText.startsWith("@")) {
      const body = css.slice(open + 1, depth === 0 ? end - 1 : end);
      rules.push({
        type: 1,
        selectorText,
        style: parseDeclarations(body, camelCase),
      });
    }
    at = end;
  }
  return rules;
}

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
    const style = parseDeclarations(this.getAttribute("style") ?? "");
    return new Proxy(style, {
      get: (all, name) => (typeof name === "string" ? (all[name] ?? "") : ""),
    });
  });
  define("sheet", function () {
    return { cssRules: parseRules(this.textContent ?? "") };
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
