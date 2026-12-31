import assert from "node:assert/strict";
import { test } from "node:test";

import { analyzeSvg, mergeColors, processAnalysis } from "../dist/index.js";
import { colorDifference, hexToLab } from "../dist/shared/labColor.js";
import { svg } from "./helpers.js";

/** Bars side by side, `[color, width]`, all 10 tall. */
const bars = (...list) => {
  let x = 0;
  const body = list.map(([fill, width]) => {
    const bar = `<rect x="${x}" width="${width}" height="10" fill="${fill}"/>`;
    x += width;
    return bar;
  });
  return analyzeSvg(svg(body.join(""), `0 0 ${x} 10`));
};
const mergesOf = (analysis, options) =>
  mergeColors(analysis, options).merges.map((m) => [m.from, m.to, m.reason]);

test("colorDifference: the pairs published with CIEDE2000", () => {
  const pairs = [
    [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
    [[50, -1.3802, -84.2814], [50, 0, -82.7485], 1],
    [[50, 0, 0], [50, -1, 2], 2.3669],
    [[50, 2.49, -0.001], [50, -2.49, 0.0009], 7.1792],
    [[50, 2.49, -0.001], [50, -2.49, 0.0011], 7.2195],
    [[50, -0.001, 2.49], [50, 0.0011, -2.49], 4.7461],
    [[50, 2.5, 0], [73, 25, -18], 27.1492],
    [[50, 2.5, 0], [56, -27, -3], 31.903],
    [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
    [[22.7233, 20.0904, -46.694], [23.0331, 14.973, -42.5619], 2.0373],
  ];
  for (const [a, b, want] of pairs) {
    assert.ok(Math.abs(colorDifference(a, b) - want) < 1e-4);
    assert.ok(Math.abs(colorDifference(b, a) - want) < 1e-4);
  }
  const ends = colorDifference(hexToLab("#000000"), hexToLab("#ffffff"));
  assert.ok(Math.abs(ends - 100) < 1e-3);
});

test("mergeColors: look-alikes join the biggest, and nothing else moves", () => {
  const analysis = bars(["#00a800", 10], ["#00aa00", 20], ["#ff0000", 5]);
  const before = structuredClone(analysis.colors);
  const merged = mergeColors(analysis);
  assert.deepEqual(merged.merges, [
    { from: "#00a800", to: "#00aa00", reason: "similar" },
  ]);
  assert.deepEqual(merged.analysis.colors, ["#00aa00", "#ff0000"]);
  assert.deepEqual(analysis.colors, before);
  assert.equal(analysis.layers[0].color, "#00a800");
  assert.deepEqual(mergesOf(analysis, { similar: 0 }), []);
});

test("mergeColors: a chain of look-alikes is one color", () => {
  assert.deepEqual(
    mergesOf(bars(["#808080", 10], ["#848484", 5], ["#888888", 1])),
    [
      ["#848484", "#808080", "similar"],
      ["#888888", "#808080", "similar"],
    ],
  );
});

test("mergeColors: maxColors gives the smallest to its nearest", () => {
  const analysis = bars(["#ff0000", 100], ["#0000ff", 100], ["#ff4500", 1]);
  assert.deepEqual(mergesOf(analysis, { maxColors: 2 }), [
    ["#ff4500", "#ff0000", "limit"],
  ]);
  assert.deepEqual(mergesOf(analysis, { maxColors: 3 }), []);
  assert.equal(mergesOf(analysis, { maxColors: 1 }).length, 2);
});

test("mergeColors: what a color has taken in counts, and `to` was kept", () => {
  // Green takes in its lighter shade, so blue is the smallest after that
  const analysis = bars(
    ["#ff0000", 50],
    ["#0000ff", 40],
    ["#2e8b57", 35],
    ["#3cb371", 10],
  );
  assert.deepEqual(mergesOf(analysis, { maxColors: 2 }), [
    ["#0000ff", "#ff0000", "limit"],
    ["#3cb371", "#2e8b57", "limit"],
  ]);
  const { analysis: one, merges } = mergeColors(analysis, { maxColors: 1 });
  assert.deepEqual(new Set(merges.map((m) => m.to)), new Set(one.colors));
});

test("mergeColors: only what can be seen counts as area", () => {
  // Orange is the biggest rect, nearly all of it under the blue one
  const analysis = analyzeSvg(
    svg(
      `<rect width="100" height="100" fill="#ff8800"/>
       <rect width="100" height="98" fill="#0000ff"/>
       <rect width="30" height="30" fill="#ff0000"/>`,
    ),
  );
  assert.deepEqual(mergesOf(analysis, { maxColors: 2 }), [
    ["#ff8800", "#ff0000", "limit"],
  ]);
});

test("mergeColors: the merged drawing builds closed parts, one per color", () => {
  const hues = Array.from({ length: 20 }, (_, i) => [
    `hsl(${i * 18}, 70%, 50%)`,
    5 + i,
  ]);
  const { analysis } = mergeColors(bars(...hues), { maxColors: 4 });
  const meshes = processAnalysis(analysis, 0.5, new Map());
  assert.equal(meshes.length, 4);
  assert.deepEqual(
    meshes.map((m) => m.nonManifoldEdges),
    [0, 0, 0, 0],
  );
});

test("mergeColors: nothing to merge, and limits that aren't one", () => {
  const empty = analyzeSvg(svg(""));
  assert.deepEqual(mergeColors(empty, { maxColors: 4 }).merges, []);
  for (const options of [
    { maxColors: 0 },
    { maxColors: NaN },
    { similar: -1 },
    { similar: NaN },
  ]) {
    assert.throws(() => mergeColors(empty, options), RangeError);
  }
});
