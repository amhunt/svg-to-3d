// Runs twice: with a DOM registered, where the two entries have to agree, and
// in plain Node, where only this one works.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import {
  analyzeSvg,
  processAnalysis,
  SvgLimitError,
} from "../dist/headless.js";
import { analyzeSvg as analyzeInBrowser } from "../dist/index.js";
import { countNonManifoldEdges } from "../dist/solids.js";

const hasDom = typeof globalThis.DOMParser !== "undefined";
const svg = (body, attrs = 'viewBox="0 0 100 100"') =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ${attrs}>${body}</svg>`;
const build = (analysis) => processAnalysis(analysis, 0.2, new Map());

const ART = {
  stylesheet: svg(
    `<style>/* a; b { */ @media print { .a { fill: blue } } .a, #b { fill: #ff0000; fill-rule: evenodd }</style>
     <path class="a" d="M0 0h40v40h-40zM10 10h20v20h-20z"/><rect id="b" x="50" width="9" height="9"/>`,
  ),
  "inline style": svg(
    `<rect style="fill:#00ff00 !important;fill-opacity:.5" width="9" height="9"/>
     <rect style="display:none" width="50" height="50"/>`,
  ),
  use: svg(
    `<symbol id="s"><rect width="9" height="9" fill="#123456"/></symbol>
     <use href="#s"/><use xlink:href="#s" x="20"/>`,
  ),
  gradient: svg(
    `<linearGradient id="g"><stop style="stop-color:#abcdef"/></linearGradient>
     <circle cx="50" cy="50" r="20" fill="url(#g)"/>`,
  ),
  skipped: svg(
    `<text>hi</text><path d="M0 0h9v9z" stroke="#000" fill="#ff0000"/>`,
  ),
};

test("headless: needs no global DOMParser and leaves none behind", () => {
  const before = globalThis.DOMParser;
  assert.deepEqual(analyzeSvg(ART.use).colors, ["#123456"]);
  assert.equal(globalThis.DOMParser, before);
  assert.equal("DOMParser" in globalThis, hasDom);
});

test("headless: stylesheets, inline styles, <use> and gradients", () => {
  const colors = Object.entries(ART).map(([name, text]) => [
    name,
    analyzeSvg(text).colors,
  ]);
  assert.deepEqual(Object.fromEntries(colors), {
    stylesheet: ["#ff0000"],
    "inline style": ["#00ff00"],
    use: ["#123456"],
    gradient: ["#abcdef"],
    skipped: ["#ff0000"],
  });
});

test(
  "headless: the same solids as with a DOM",
  { skip: hasDom ? false : "no DOM to compare with" },
  async () => {
    const hunt = await readFile(
      new URL("./fixtures/hunt-stained-glass.svg", import.meta.url),
      "utf8",
    );
    for (const [name, text] of Object.entries({ ...ART, hunt })) {
      const a = analyzeSvg(text);
      const b = analyzeInBrowser(text);
      assert.deepEqual(a.skipped, b.skipped, name);
      assert.deepEqual(a.document, b.document, name);
      assert.deepEqual(build(a), build(b), name);
    }
  },
);

test("headless: entities a file declares are filled in, up to a limit", () => {
  const withEntities = (entities, body) =>
    `<?xml version="1.0"?><!DOCTYPE svg [${entities}]>${svg(body)}`;
  assert.deepEqual(
    analyzeSvg(
      withEntities(
        `<!ENTITY red "#ff0000">`,
        `<rect fill="&red;" width="9" height="9"/>`,
      ),
    ).colors,
    ["#ff0000"],
  );
  let bomb = `<!ENTITY e0 "aaaaaaaaaa">`;
  for (let i = 1; i < 10; i++) {
    bomb += `<!ENTITY e${i} "${`&e${i - 1};`.repeat(10)}">`;
  }
  for (const entities of [bomb, `<!ENTITY e9 "&e9;">`]) {
    assert.throws(
      () => analyzeSvg(withEntities(entities, `<g id="&e9;"/>`)),
      /isn't an SVG|too much text/,
    );
  }
});

test("headless: broken XML throws", () => {
  for (const text of ["", "hello", "<svg><g></svg>", "<html></html>"]) {
    assert.throws(() => analyzeSvg(text), /isn't an SVG/);
  }
});

test("analyzeSvg: maxElements counts every copy a <use> makes", () => {
  let defs = `<rect id="u0" width="9" height="9"/>`;
  for (let i = 1; i <= 9; i++) {
    defs += `<g id="u${i}">${`<use xlink:href="#u${i - 1}"/>`.repeat(10)}</g>`;
  }
  const bomb = svg(`<defs>${defs}</defs><use xlink:href="#u9"/>`);
  assert.throws(() => analyzeSvg(bomb, { maxElements: 5000 }), {
    name: "SvgLimitError",
    limit: "maxElements",
  });
  assert.equal(analyzeSvg(ART.use, { maxElements: 20 }).layers.length, 2);
});

test("analyzeSvg: a <use> that contains itself throws", () => {
  assert.throws(
    () => analyzeSvg(svg(`<g id="a"><use xlink:href="#a"/></g>`)),
    /contains itself/,
  );
});

test("countNonManifoldEdges: open, closed and miswound meshes", () => {
  const closed = [0, 2, 1, 0, 1, 3, 1, 2, 3, 2, 0, 3];
  const count = (t) => countNonManifoldEdges(new Uint32Array(t));
  assert.equal(count([]), 0);
  assert.equal(count(closed), 0);
  assert.equal(count(closed.slice(3)), 3);
  assert.ok(count([0, 1, 2, ...closed.slice(3)]) > 0);
});

test("analyzeSvg: maxPoints counts flattened outlines", () => {
  const circle = svg(`<circle cx="50" cy="50" r="20" fill="#ff0000"/>`);
  assert.throws(() => analyzeSvg(circle, { maxPoints: 20 }), {
    name: "SvgLimitError",
    limit: "maxPoints",
    max: 20,
  });
  assert.equal(analyzeSvg(circle, { maxPoints: 200 }).layers.length, 1);
});

test("analyzeSvg: maxOverlaps stops tangled paths and deep stacks early", () => {
  // Enough to take many seconds each without the limit.
  const spot = (i, k) => ((i * k) % 997) / 10;
  const tangle = Array.from(
    { length: 4000 },
    (_, i) => `${spot(i, 367)} ${spot(i, 541)}`,
  ).join("L");
  const stack = Array.from(
    { length: 600 },
    (_, i) =>
      `<circle cx="50" cy="50" r="40" fill="#${i % 2 ? "f00" : "00f"}"/>`,
  ).join("");
  for (const body of [`<path d="M${tangle}z"/>`, stack]) {
    const started = performance.now();
    assert.throws(
      () => analyzeSvg(svg(body), { maxOverlaps: 1_250_000 }),
      (error) =>
        error instanceof SvgLimitError && error.limit === "maxOverlaps",
    );
    assert.ok(performance.now() - started < 5000);
  }
});

test("analyzeSvg: ordinary art is well inside the limits", async () => {
  const hunt = await readFile(
    new URL("./fixtures/hunt-stained-glass.svg", import.meta.url),
    "utf8",
  );
  const limits = {
    maxElements: 5000,
    maxPoints: 50_000,
    maxOverlaps: 1_250_000,
  };
  assert.deepEqual(analyzeSvg(hunt, limits).colors, analyzeSvg(hunt).colors);
});
