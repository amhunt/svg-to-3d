// Stylesheets, read by both entries: a browser's parser and the headless one.
import assert from "node:assert/strict";
import { test } from "node:test";

import { analyzeSvg as inHeadless, SvgLimitError } from "../dist/headless.js";
import { analyzeSvg as inBrowser } from "../dist/index.js";
import { svg } from "./helpers.js";

const box = (attrs = "", x = 0) =>
  `<rect x="${x}" y="0" width="10" height="10" ${attrs}/>`;

/** The colors both entries find, after checking that they agree. */
const colorsOf = (css, body, attrs) => {
  const text = svg(`<style>${css}</style>${body}`, undefined, attrs);
  const browser = inBrowser(text);
  const headless = inHeadless(text);
  assert.deepEqual(headless.colors, browser.colors, css);
  assert.deepEqual(headless.skipped, browser.skipped, css);
  return browser.colors;
};
const RED = "#ff0000";
const BLUE = "#0000ff";

test("css: every kind of selector finds its shape", () => {
  const body = `<g id="logo" class="mark big"><title>x</title>${box(
    'id="a" class="cls-1 st0" data-name="Ear left"',
  )}</g>`;
  for (const selector of [
    "rect",
    "*",
    ".cls-1",
    ".cls-1.st0",
    "#a",
    "rect#a.st0",
    "g rect",
    "g > rect",
    "svg g .st0",
    ".mark.big > .cls-1",
    "title + rect",
    "title ~ rect",
    "[data-name]",
    '[data-name="Ear left"]',
    "[data-name^=Ear]",
    "[data-name$='left']",
    "[data-name*='r l']",
    "[data-name~=left]",
    "[id|=a]",
    "rect:last-child",
    "rect:not(.other)",
    ":root rect",
    "circle, rect",
    "/* a, b { */ rect",
  ]) {
    assert.deepEqual(
      colorsOf(`${selector}{fill:${RED}}`, body),
      [RED],
      selector,
    );
  }
});

test("css: a selector that doesn't match changes nothing", () => {
  const body = `<g class="a">${box('class="b"')}</g><g class="c"/>`;
  for (const selector of [
    "circle",
    "RECT",
    ".a.b",
    "svg > rect",
    ".c .b",
    "g + rect",
    "rect:first-child:not(.b)",
    "rect:hover",
    "rect::before",
    "rect:nth-child(1)",
    "g >",
    "> rect",
    "rect..b",
    "",
  ]) {
    assert.deepEqual(colorsOf(`${selector}{fill:${RED}}`, body), ["#000000"]);
  }
});

test("css: the stronger rule wins, then the later one", () => {
  const cases = [
    // attribute < tag < class < id < style
    [`rect{fill:${RED}}`, box(`fill="${BLUE}"`)],
    [`.a{fill:${RED}} rect{fill:${BLUE}}`, box('class="a"')],
    [`#i{fill:${RED}} .a{fill:${BLUE}}`, box('id="i" class="a"')],
    [`#i{fill:${BLUE}}`, box(`id="i" style="fill:${RED}"`)],
    [`rect{fill:${BLUE}} rect{fill:${RED}}`, box()],
    // two classes beat one, wherever they come
    [`.a.b{fill:${RED}} .b{fill:${BLUE}}`, box('class="a b"')],
    // not the order in the class attribute, which the loader goes by
    [`.a{fill:${BLUE}} .b{fill:${RED}}`, box('class="b a"')],
    // !important
    [`rect{fill:${RED}!important} #i{fill:${BLUE}}`, box('id="i"')],
    [`rect{fill:${RED} !important}`, box(`style="fill:${BLUE}"`)],
    [`rect{fill:${BLUE}!important}`, box(`style="fill:${RED}!important"`)],
    // a rule on the shape beats an inherited one, however strong
    [`#g{fill:${BLUE}!important} rect{fill:${RED}}`, `<g id="g">${box()}</g>`],
  ];
  for (const [css, body] of cases) {
    assert.deepEqual(colorsOf(css, body), [RED], css);
  }
});

test("css: values are inherited, and `inherit` drops the shape's own", () => {
  assert.deepEqual(colorsOf(`g{fill:${RED}}`, `<g>${box()}</g>`), [RED]);
  assert.deepEqual(
    colorsOf(
      `g{fill:${RED}} .a{fill:inherit}`,
      `<g>${box(`class="a" fill="${BLUE}"`)}</g>`,
    ),
    [RED],
  );
  assert.deepEqual(
    colorsOf(`svg{color:${RED}} rect{fill:currentColor}`, box()),
    [RED],
  );
});

test("css: variables, with fallbacks, overrides and loops", () => {
  const cases = [
    [`:root{--c:${RED}} rect{fill:var(--c)}`, box()],
    [`rect{fill:var(--none, ${RED})}`, box()],
    [`rect{fill:var(--none, var(--none, rgb(255, 0, 0)))}`, box()],
    [`svg{--c:${BLUE}} g{--c:${RED}} rect{fill:var(--c)}`, `<g>${box()}</g>`],
    [`svg{--a:var(--b);--b:${RED}} rect{fill:var(--a)}`, box()],
    // one that means nothing leaves what's inherited
    [`g{fill:${RED}} rect{fill:var(--none)}`, `<g>${box()}</g>`],
    [
      `g{fill:${RED}} rect{--a:var(--b);--b:var(--a);fill:var(--a)}`,
      `<g>${box()}</g>`,
    ],
  ];
  for (const [css, body] of cases) {
    assert.deepEqual(colorsOf(css, body), [RED], css);
  }
});

test("css: a variable that keeps doubling is given up on", () => {
  let css = "svg{--v0:red red;";
  for (let i = 1; i < 60; i++)
    css += `--v${i}:var(--v${i - 1}) var(--v${i - 1});`;
  const started = performance.now();
  assert.deepEqual(colorsOf(`${css}} rect{fill:var(--v59)}`, box()), [
    "#000000",
  ]);
  assert.ok(performance.now() - started < 2000);
});

test("css: display, opacity, holes, gradients and rect sizes", () => {
  const read = (css, body) => {
    colorsOf(css, body);
    return inBrowser(svg(`<style>${css}</style>${body}`));
  };
  const shown = box(`fill="${RED}"`);
  const hidden = read("g{display:none}", `<g>${box()}</g>${shown}`);
  assert.deepEqual(hidden.colors, [RED]);
  assert.equal(hidden.skipped.hidden, 1);

  const faint = read("rect{fill-opacity:.5}", shown);
  assert.deepEqual(faint.skipped.translucent, [RED]);

  const ring = read(
    "path{fill-rule:evenodd}",
    `<path d="M0 0H40V40H0ZM10 10H30V30H10Z"/>`,
  );
  assert.equal(ring.layers[0].shapes[0].holes.length, 1);

  const gradient = read(
    `stop{stop-color:${RED}} rect{fill:url(#g)}`,
    `<linearGradient id="g"><stop/></linearGradient>${box()}`,
  );
  assert.deepEqual(gradient.colors, [RED]);

  const sized = read("rect{width:30px}", box());
  const xs = sized.layers[0].shapes[0].getPoints().map((p) => p.x);
  assert.equal(Math.max(...xs), 30);
});

test("css: rules for print or a hover state don't apply", () => {
  assert.deepEqual(
    colorsOf(
      `@import "x.css"; @media print{rect{fill:${BLUE}}} rect{fill:${RED}} rect:hover{fill:${BLUE}}`,
      box(),
    ),
    [RED],
  );
});

test("css: with maxElements, a stylesheet can't take minutes to match", () => {
  const slow = [
    // Every rule against every element
    [
      Array.from({ length: 4000 }, () => "rect{fill:red}").join(""),
      box().repeat(4000),
    ],
    // Every way to pick 12 ancestors out of 200
    [
      `${"g ".repeat(12)}circle g rect{fill:red}`,
      `${"<g>".repeat(200)}${box().repeat(500)}${"</g>".repeat(200)}`,
    ],
  ];
  const started = performance.now();
  for (const analyze of [inBrowser, inHeadless]) {
    assert.throws(
      () =>
        analyze(svg(`<style>${slow[0][0]}</style>${slow[0][1]}`), {
          maxElements: 5000,
        }),
      (error) =>
        error instanceof SvgLimitError && error.limit === "maxElements",
    );
    assert.deepEqual(
      analyze(svg(`<style>${slow[1][0]}</style>${slow[1][1]}`), {
        maxElements: 5000,
      }).colors,
      ["#000000"],
    );
  }
  assert.ok(performance.now() - started < 10_000);
});

test("css: a file with a class for every shape is well inside the limit", () => {
  const css = Array.from(
    { length: 2000 },
    (_, i) => `.st${i}{fill:${i % 2 ? RED : BLUE}}`,
  ).join("");
  const body = Array.from({ length: 2000 }, (_, i) =>
    box(`class="st${i}"`, i),
  ).join("");
  const text = svg(`<style>${css}</style>${body}`);
  assert.deepEqual(inBrowser(text, { maxElements: 2100 }).colors, [BLUE, RED]);
});
