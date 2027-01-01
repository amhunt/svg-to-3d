import assert from "node:assert/strict";
import { test } from "node:test";

import {
  analyzeSvg,
  countFilamentChanges,
  DEFAULT_PART_OPTIONS,
  describeSkipped,
  findThinParts,
  fitsPlate,
  measureModel,
  processAnalysis,
  scaleForWidth,
} from "../dist/index.js";
import { near, svg } from "./helpers.js";

test("scaleForWidth: the finished model is that wide, blank space or not", () => {
  for (const [body, viewBox] of [
    [`<rect x="40" y="10" width="20" height="5"/>`, "0 0 100 100"],
    [`<circle cx="5000" cy="5" r="0.01"/>`, "0 0 9999 10"],
    [
      `<path d="M0 0L30 0L15 40Z"/><rect x="60" width="9" height="9" fill="red"/>`,
    ],
  ]) {
    const analysis = analyzeSvg(svg(body, viewBox));
    const meshes = processAnalysis(
      analysis,
      scaleForWidth(analysis, 80),
      new Map(),
    );
    assert.ok(Math.abs(measureModel(meshes).width - 80) < 0.01);
  }
});

test("scaleForWidth: refuses a width or a drawing it can't use", () => {
  const analysis = analyzeSvg(svg(`<rect width="9" height="9"/>`));
  for (const width of [0, -1, NaN, Infinity]) {
    assert.throws(() => scaleForWidth(analysis, width), RangeError);
  }
  assert.throws(() => scaleForWidth(analyzeSvg(svg("")), 80), /no filled/);
});

test("a size of 0 or less in the file isn't a physical size", () => {
  for (const size of ["0mm", "-60mm"]) {
    const { document } = analyzeSvg(
      svg("", "0 0 100 100", `width="${size}" height="60mm"`),
    );
    assert.equal(document.physicalSize, null);
    assert.equal(document.mmPerUnit, null);
  }
});

const sized = (width, depth, height) => ({ width, depth, height });

test("measureModel: across every mesh, and 0 with none", () => {
  const analysis = analyzeSvg(
    svg(`<rect width="40" height="20" fill="red"/>
         <rect x="50" width="10" height="30" fill="blue"/>`),
  );
  const options = new Map([
    ["#0000ff", { ...DEFAULT_PART_OPTIONS, extrudeDepth: 5 }],
  ]);
  const size = measureModel(processAnalysis(analysis, 1, options));
  assert.ok(near(size.width, 60, 0.001));
  assert.ok(near(size.depth, 30, 0.001));
  assert.equal(size.height, 5);
  assert.deepEqual(measureModel([]), sized(0, 0, 0));
});

test("fitsPlate: as drawn, turned, with room to spare, and too tall", () => {
  const plate = sized(250, 210, 220);
  assert.ok(fitsPlate(sized(200, 100, 10), plate));
  assert.ok(fitsPlate(sized(100, 240, 10), plate), "only once turned");
  assert.ok(!fitsPlate(sized(250, 100, 10), plate));
  assert.ok(fitsPlate(sized(250, 100, 10), plate, { margin: 0 }));
  assert.ok(!fitsPlate(sized(200, 100, 10), plate, { margin: 40 }));
  assert.ok(!fitsPlate(sized(10, 10, 221), plate));
  assert.ok(!fitsPlate(sized(NaN, 10, 10), plate));
  const analysis = analyzeSvg(svg(`<rect width="100" height="100"/>`));
  assert.ok(fitsPlate(processAnalysis(analysis, 1, new Map()), plate));
  assert.ok(!fitsPlate(processAnalysis(analysis, 3, new Map()), plate));
});

const thin = (body, options) =>
  findThinParts(analyzeSvg(svg(body, "0 0 100 100")), 1, options);

test("findThinParts: bars by their true width, whichever way they run", () => {
  for (const turn of [
    "",
    'transform="rotate(45 50 50)"',
    'transform="rotate(90 50 50)"',
  ]) {
    const [part] = thin(
      `<rect x="20" y="50" width="20" height="0.15" ${turn}/>`,
    );
    assert.ok(near(part.thinArea, 3, 0.02));
    assert.ok(near(part.area, 3, 0.02));
    for (const wide of [0.4, 0.6, 5]) {
      assert.deepEqual(
        thin(`<rect x="20" y="50" width="20" height="${wide}" ${turn}/>`),
        [],
      );
    }
  }
});

test("findThinParts: round shapes, rings and sharp corners are fine", () => {
  for (const body of [
    `<circle cx="50" cy="50" r="40"/>`,
    `<circle cx="50" cy="50" r="0.5"/>`,
    `<path fill-rule="evenodd" d="M10 50a40 40 0 1 0 80 0a40 40 0 1 0-80 0M11 50a39 39 0 1 0 78 0a39 39 0 1 0-78 0"/>`,
    `<path d="M0 0H90V90H0ZM10 10V20H20V10Z"/>`,
    `<path d="M10 10L60 10L35 60Z"/>`,
  ]) {
    assert.deepEqual(thin(body), [], body);
  }
  // Smaller than the nozzle from every side
  assert.equal(thin(`<circle cx="50" cy="50" r="0.18"/>`).length, 1);
});

test("findThinParts: only the thin part of a color counts", () => {
  const [part, ...rest] = thin(
    `<circle cx="30" cy="50" r="10" fill="red"/>
     <rect x="39" y="49.9" width="6" height="0.2" fill="red"/>
     <circle cx="80" cy="50" r="10" fill="blue"/>`,
  );
  assert.deepEqual(rest, []);
  assert.equal(part.color, "#ff0000");
  assert.ok(part.thinArea > 0.8 && part.thinArea < 1.1);
  assert.ok(part.area > 300);
});

test("findThinParts: a sliver left showing between two shapes is thin", () => {
  const body = `<rect width="50" height="50" fill="red"/>
    <rect x="0.2" width="50" height="50" fill="blue"/>`;
  assert.deepEqual(
    thin(body).map((p) => p.color),
    ["#ff0000"],
  );
});

test("findThinParts: a wider nozzle catches more, a bigger print less", () => {
  const body = `<rect width="20" height="0.5"/>`;
  assert.deepEqual(thin(body), []);
  assert.equal(thin(body, { nozzle: 0.6 }).length, 1);
  const analysis = analyzeSvg(svg(body));
  assert.equal(findThinParts(analysis, 0.5).length, 1);
  for (const bad of [0, -1, NaN]) {
    assert.throws(() => findThinParts(analysis, bad), RangeError);
    assert.throws(() => thin(body, { nozzle: bad }), RangeError);
  }
});

/** All that counting changes reads off a mesh: its color, bottom and top. */
const layer = (color, from, to) => ({
  color,
  vertices: new Float32Array([0, from, 0, 0, to, 0]),
});

test("countFilamentChanges: side by side, stacked, and in between", () => {
  const cases = [
    [0, []],
    [0, [layer("red", 0, 2)]],
    // Side by side: one on every layer
    [10, [layer("red", 0, 2), layer("blue", 0, 2)]],
    [20, [layer("red", 0, 2), layer("blue", 0, 2), layer("green", 0, 2)]],
    // Stacked: one where they meet
    [1, [layer("red", 0, 1.2), layer("blue", 1.2, 1.8)]],
    // A top on part of a taller base costs its own layers
    [3, [layer("white", 0, 2.4), layer("red", 0, 0.6)]],
    // A stripe inside a base: an even run hands back for free, an odd doesn't
    [2, [layer("white", 0, 2), layer("red", 0.6, 1)]],
    [4, [layer("white", 0, 2), layer("red", 0.6, 1.2)]],
    // Nothing for a gap, or for two parts of one color
    [1, [layer("red", 0, 1), layer("blue", 2, 3)]],
    [0, [layer("red", 0, 2), layer("red", 0, 3)]],
    // Too low to be a layer
    [0, [layer("red", 0, 2), layer("blue", 0, 0.05)]],
  ];
  for (const [want, meshes] of cases) {
    assert.equal(countFilamentChanges(meshes), want, JSON.stringify(meshes));
  }
  const pair = [layer("red", 0, 2), layer("blue", 0, 2)];
  assert.equal(countFilamentChanges(pair, { layerHeight: 0.1 }), 20);
  assert.throws(
    () => countFilamentChanges(pair, { layerHeight: 0 }),
    RangeError,
  );
});

test("countFilamentChanges: as few as trying every order", () => {
  // Every order of every layer, the slow way
  const slowly = (layers) => {
    let ending = null;
    for (const colors of layers) {
      if (colors.length === 0) continue;
      const next = new Map();
      const orders = (left, done) =>
        left.length === 0
          ? [done]
          : left.flatMap((c) =>
              orders(
                left.filter((x) => x !== c),
                [...done, c],
              ),
            );
      for (const order of orders(colors, [])) {
        const starts = ending
          ? [...ending].map(([c, n]) => n + (c === order[0] ? 0 : 1))
          : [0];
        const total = Math.min(...starts) + order.length - 1;
        const last = order.at(-1);
        next.set(last, Math.min(next.get(last) ?? Infinity, total));
      }
      ending = next;
    }
    return ending ? Math.min(...ending.values()) : 0;
  };
  let seed = 7;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let run = 0; run < 400; run++) {
    const spans = Array.from({ length: 1 + random(5) }, () => {
      const from = random(7);
      return {
        color: ["red", "blue", "green", "white"][random(4)],
        from,
        to: from + 1 + random(6),
      };
    });
    const layers = Array.from({ length: 13 }, (_, z) => [
      ...new Set(
        spans.filter((s) => s.from <= z && s.to > z).map((s) => s.color),
      ),
    ]);
    assert.equal(
      countFilamentChanges(
        spans.map((s) => layer(s.color, s.from * 0.2, s.to * 0.2)),
      ),
      slowly(layers),
      JSON.stringify(spans),
    );
  }
});

test("describeSkipped: a warning for each kind, none for a clean file", () => {
  const { skipped } = analyzeSvg(
    svg(
      `<linearGradient id="g"><stop stop-color="red"/></linearGradient>
       <mask id="m"><rect width="9" height="9"/></mask>
       <rect width="9" height="9" fill="url(#g)" mask="url(#m)"/>
       <path d="M0 0L9 9" stroke="red" fill="none"/>
       <path d="M9 0L0 9" stroke="red" fill="none"/>
       <text>hi</text><rect width="9" height="9" fill="red" opacity="0.5"/>`,
    ),
  );
  const warnings = describeSkipped(skipped);
  assert.deepEqual(
    warnings.map((w) => w.code),
    ["strokes", "text", "gradients", "masks", "translucent"],
  );
  assert.equal(
    warnings[0].message,
    "2 strokes were left out. Convert strokes to paths to print them.",
  );
  assert.equal(warnings[4].message, "See-through colors print solid: #ff0000.");
  const clean = analyzeSvg(svg(`<rect width="9" height="9"/>`));
  assert.deepEqual(describeSkipped(clean.skipped), []);
});
