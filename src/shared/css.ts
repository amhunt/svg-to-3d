// Works out a drawing's stylesheets the way a browser would and writes the
// result into each element's `style`. three's SVGLoader only knows rules for
// a single class or id, so with it `rect { fill: red }` prints black.
//
// The matching is done here and not with `el.matches`, which the headless
// parser doesn't have, so both entries read a file the same way.

type Declaration = { value: string; important: boolean };

/** `fill: red; opacity: .5` by property name, the last of each winning. */
export function parseDeclarations(css: string): Map<string, Declaration> {
  const found = new Map<string, Declaration>();
  const clean = css.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, "");
  // A `;` inside quotes or brackets, as in a data URL, doesn't end one.
  for (const part of clean.match(/(?:"[^"]*"|'[^']*'|\([^)]*\)|[^;])+/g) ??
    []) {
    const colon = part.indexOf(":");
    if (colon < 0) continue;
    const raw = part.slice(0, colon).trim();
    // Custom properties are the only names where case counts.
    const name = raw.startsWith("--") ? raw : raw.toLowerCase();
    const written = part.slice(colon + 1).trim();
    const value = written.replace(/!\s*important$/i, "").trim();
    if (!name || !value) continue;
    const important = value !== written;
    if (important || !found.get(name)?.important) {
      found.set(name, { value, important });
    }
  }
  return found;
}

type Block = { selectors: string; body: string };

/** The plain rules in a stylesheet. At-rules, like `@media`, are left out. */
function parseBlocks(source: string): Block[] {
  const css = source.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, "");
  const blocks: Block[] = [];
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
    const selectors = css.slice(at, open).trim();
    if (!selectors.startsWith("@")) {
      const body = css.slice(open + 1, depth === 0 ? end - 1 : end);
      blocks.push({ selectors, body });
    }
    at = end;
  }
  return blocks;
}

// ===========================================================================
// Selectors
// ===========================================================================

type Test = (el: Element) => boolean;

/** Everything between two combinators: `rect.a[id]`. */
type Compound = {
  tests: Test[];
  tag?: string;
  id?: string;
  className?: string;
};

type Combinator = " " | ">" | "+" | "~";

type Selector = {
  /** Right to left, so the element itself comes first. */
  compounds: Compound[];
  /** `combinators[i]` sits between `compounds[i]` and the one to its left. */
  combinators: Combinator[];
  specificity: number;
};

const ID = 1e6;
const CLASS = 1e3;

const IDENT = String.raw`(?:\\[0-9a-f]{1,6}\s?|\\[^\n]|[\w-]|[^\x00-\x7f])+`;
const TOKEN = new RegExp(
  String.raw`\s*([>+~])\s*|(\s+)|\*|#(${IDENT})|\.(${IDENT})|` +
    String.raw`\[\s*(${IDENT})\s*(?:([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|(${IDENT}))\s*)?\]|` +
    String.raw`:([a-z-]+)(?:\(((?:[^()"']|"[^"]*"|'[^']*')*)\))?|(${IDENT})`,
  "iy",
);

const unescape = (ident: string): string =>
  ident.replace(
    /\\(?:([0-9a-f]{1,6})\s?|([^\n]))/gi,
    (_, hex: string | undefined, char: string) => {
      if (hex === undefined) return char;
      const code = parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "\ufffd";
    },
  );

const tagOf = (el: Element): string =>
  el.localName ?? el.nodeName.replace(/^.*:/, "");

const classesOf = (el: Element): string[] =>
  (el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);

/** The nearest element before or after this one, which xmldom has no name for. */
function sibling(
  el: Element,
  way: "previousSibling" | "nextSibling",
): Element | null {
  let node: Node | null = el[way];
  while (node && node.nodeType !== 1) node = node[way];
  return node as Element | null;
}

const ATTRIBUTE_TESTS: Record<string, (have: string, want: string) => boolean> =
  {
    "=": (have, want) => have === want,
    "~=": (have, want) => want !== "" && have.split(/\s+/).includes(want),
    "|=": (have, want) => have === want || have.startsWith(`${want}-`),
    "^=": (have, want) => want !== "" && have.startsWith(want),
    "$=": (have, want) => want !== "" && have.endsWith(want),
    "*=": (have, want) => want !== "" && have.includes(want),
  };

const PSEUDO_TESTS: Record<string, Test> = {
  root: (el) => el.ownerDocument.documentElement === el,
  "first-child": (el) => sibling(el, "previousSibling") === null,
  "last-child": (el) => sibling(el, "nextSibling") === null,
};

/** Split at the commas that aren't inside brackets or quotes. */
const splitList = (list: string): string[] =>
  (list.match(/(?:"[^"]*"|'[^']*'|\([^)]*\)|\[[^\]]*\]|\\.|[^,])+/g) ?? []).map(
    (part) => part.trim(),
  );

/** Null for one that isn't understood, which then matches nothing. */
function parseSelector(text: string, allowCombinators = true): Selector | null {
  let current: Compound = { tests: [] };
  let empty = true;
  const compounds = [current];
  const combinators: Combinator[] = [];
  let specificity = 0;

  let at = 0;
  while (at < text.length) {
    TOKEN.lastIndex = at; // `:not()` parses another selector in between
    const m = TOKEN.exec(text);
    if (!m) return null;
    at = TOKEN.lastIndex;
    const combinator = m[1] ?? (m[2] && " ");
    if (combinator) {
      if (empty || !allowCombinators) return null;
      current = { tests: [] };
      empty = true;
      compounds.unshift(current);
      combinators.unshift(combinator as Combinator);
      continue;
    }
    // A tag name can only come first: `.a rect` is fine, `.arect` isn't one.
    if (m[12] !== undefined && !empty) return null;
    empty = false;
    if (m[3] !== undefined) {
      const id = unescape(m[3]);
      current.id = id;
      current.tests.push((el) => el.getAttribute("id") === id);
      specificity += ID;
    } else if (m[4] !== undefined) {
      const name = unescape(m[4]);
      current.className = name;
      current.tests.push((el) => classesOf(el).includes(name));
      specificity += CLASS;
    } else if (m[5] !== undefined) {
      const name = unescape(m[5]);
      const want = m[7] ?? m[8] ?? unescape(m[9] ?? "");
      const test = m[6] ? ATTRIBUTE_TESTS[m[6]] : () => true;
      current.tests.push((el) => {
        const have = el.getAttribute(name);
        return have !== null && el.hasAttribute(name) && test(have, want);
      });
      specificity += CLASS;
    } else if (m[10] !== undefined) {
      const name = m[10].toLowerCase();
      if (name === "not" && m[11]) {
        const inner = splitList(m[11]).map((part) =>
          parseSelector(part, false),
        );
        if (inner.some((selector) => selector === null)) return null;
        const list = inner as Selector[];
        current.tests.push(
          (el) => !list.some((s) => s.compounds[0].tests.every((t) => t(el))),
        );
        specificity += Math.max(...list.map((s) => s.specificity));
      } else {
        const test = Object.hasOwn(PSEUDO_TESTS, name)
          ? PSEUDO_TESTS[name]
          : undefined;
        if (!test || m[11] !== undefined) return null;
        current.tests.push(test);
        specificity += CLASS;
      }
    } else if (m[12] !== undefined) {
      const tag = unescape(m[12]);
      current.tag = tag;
      current.tests.push((el) => tagOf(el) === tag);
      specificity += 1;
    }
  }
  // Nothing real is this long, and matching goes one call deeper for each.
  if (compounds.length > 100) return null;
  return empty ? null : { compounds, combinators, specificity };
}

/** Counts the work, so a stylesheet can't take minutes to match. */
type Spend = () => void;

/**
 * Whether a selector picks an element. What each part made of each element is
 * kept in `seen`: without that, `* * * * *` tries every way of picking its
 * ancestors.
 */
function matches(
  { compounds, combinators }: Selector,
  seen: Map<Element, boolean>[],
  el: Element,
  spend: Spend,
  i = 0,
): boolean {
  const known = seen[i]?.get(el);
  if (known !== undefined) return known;
  spend();
  const next = (candidate: Element | null): boolean =>
    candidate !== null &&
    matches(
      { compounds, combinators, specificity: 0 },
      seen,
      candidate,
      spend,
      i + 1,
    );
  let result = compounds[i].tests.every((test) => test(el));
  if (result && i < combinators.length) {
    const combinator = combinators[i];
    if (combinator === ">") result = next(el.parentElement);
    else if (combinator === "+") result = next(sibling(el, "previousSibling"));
    else {
      const step = (from: Element) =>
        combinator === " "
          ? from.parentElement
          : sibling(from, "previousSibling");
      result = false;
      for (let at = step(el); at && !result; at = step(at)) {
        spend();
        result = next(at);
      }
    }
  }
  if (combinators.length > 0) (seen[i] ??= new Map()).set(el, result);
  return result;
}

// ===========================================================================
// The cascade
// ===========================================================================

type Rule = {
  selector: Selector;
  seen: Map<Element, boolean>[];
  declarations: Map<string, Declaration>;
  order: number;
};

/** Rules by what the element itself has to have, to skip most of them. */
class RuleIndex {
  private readonly buckets = new Map<string, Rule[]>();

  add(rule: Rule): void {
    const { id, className, tag } = rule.selector.compounds[0];
    const key =
      id !== undefined
        ? `#${id}`
        : className !== undefined
          ? `.${className}`
          : (tag ?? "*");
    const bucket = this.buckets.get(key);
    if (bucket) bucket.push(rule);
    else this.buckets.set(key, [rule]);
  }

  for(el: Element): Rule[] {
    const keys = [
      "*",
      tagOf(el),
      `#${el.getAttribute("id") ?? ""}`,
      ...new Set(classesOf(el).map((name) => `.${name}`)),
    ];
    return keys.flatMap((key) => this.buckets.get(key) ?? []);
  }
}

/** The ones a shape takes from the group it's in when it has none itself. */
const INHERITED = new Set([
  "color",
  "fill",
  "fill-opacity",
  "fill-rule",
  "stroke",
  "stroke-opacity",
  "stroke-width",
  "visibility",
]);

const MAX_VALUE = 10_000;

/** Fill in `var(--name, fallback)`. Null if one has nothing to stand for. */
function substitute(
  value: string,
  customs: Map<string, string>,
  open: string[] = [],
): string | null {
  let out = value;
  for (;;) {
    // One whose fallback nests too deep to match here waits for the ones in it.
    const m =
      /var\(\s*(--[^\s,()]+)\s*(?:,([^()]*(?:\((?:[^()])*\)[^()]*)*))?\)/i.exec(
        out,
      );
    if (!m) return out;
    const own = open.includes(m[1]) ? undefined : customs.get(m[1]);
    const filled =
      (own === undefined ? null : substitute(own, customs, [...open, m[1]])) ??
      (m[2] === undefined ? null : substitute(m[2].trim(), customs, open));
    if (filled === null) return null;
    out = out.slice(0, m.index) + filled + out.slice(m.index + m[0].length);
    if (out.length > MAX_VALUE) return null;
  }
}

/**
 * Apply every `<style>` in the document, then take them out, so all that's
 * left to read is each element's own attributes and `style`.
 *
 * `spend` is called for each check a selector makes, and can throw.
 */
export function applyStylesheets(all: Element[], spend: Spend): void {
  const index = new RuleIndex();
  let order = 0;
  for (const el of all) {
    if (tagOf(el) !== "style") continue;
    for (const { selectors, body } of parseBlocks(el.textContent ?? "")) {
      const declarations = parseDeclarations(body);
      if (declarations.size === 0) continue;
      const parsed = splitList(selectors).map((one) => parseSelector(one));
      for (const selector of parsed) {
        if (!selector) continue;
        index.add({ selector, seen: [], declarations, order: order++ });
      }
    }
  }

  // Matched before anything is changed: a selector can read `style` too.
  const styles = all.map((el) => {
    const rules = index
      .for(el)
      .filter(({ selector, seen }) => matches(selector, seen, el, spend))
      .sort(
        (a, b) =>
          a.selector.specificity - b.selector.specificity || a.order - b.order,
      );
    const inline = parseDeclarations(el.getAttribute("style") ?? "");
    const winners = new Map<string, Declaration>();
    for (const list of [...rules.map((rule) => rule.declarations), inline]) {
      for (const [name, declaration] of list) {
        if (declaration.important || !winners.get(name)?.important) {
          winners.set(name, declaration);
        }
      }
    }
    return winners;
  });

  const customsOf = new Map<Element, Map<string, string>>();
  const none = new Map<string, string>();
  all.forEach((el, i) => {
    const styled = styles[i];
    const parent = el.parentElement;
    let customs = (parent && customsOf.get(parent)) ?? none;
    const own = [...styled].filter(([name]) => name.startsWith("--"));
    if (own.length > 0) {
      customs = new Map(customs);
      for (const [name, { value }] of own) customs.set(name, value);
    }
    customsOf.set(el, customs);

    if (styled.size === 0) return;
    const written: string[] = [];
    for (const [name, { value }] of styled) {
      if (name.startsWith("--")) continue;
      const filled = substitute(value, customs);
      if (
        INHERITED.has(name) &&
        (filled === null || /^(?:inherit|unset)$/i.test(filled))
      ) {
        // Saying nothing is how to inherit, and the attribute says something.
        el.removeAttribute(name);
      } else if (filled !== null) {
        written.push(`${name}:${filled}`);
      }
    }
    if (written.length > 0) el.setAttribute("style", written.join(";"));
    else el.removeAttribute("style");
  });

  for (const el of all) if (tagOf(el) === "style") el.remove();
}
