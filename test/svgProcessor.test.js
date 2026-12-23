import assert from "node:assert/strict";
import { test } from "node:test";

import {
  analyzeSvg,
  processAnalysis,
  DEFAULT_PART_OPTIONS,
} from "../dist/index.js";
import {
  build,
  bounds,
  center,
  near,
  signedVolume,
  svg,
  unpairedEdges,
} from "./helpers.js";

const byColor = (meshes) => Object.fromEntries(meshes.map((m) => [m.color, m]));

// ---------------------------------------------------------------------------
// Grouping
// ---------------------------------------------------------------------------

test("groups shapes by fill color", () => {
  const analysis = analyzeSvg(
    svg(
      `<rect x="0" y="0" width="40" height="40" fill="#ff0000"/>
       <rect x="50" y="0" width="40" height="40" fill="#0000ff"/>
       <rect x="0" y="50" width="40" height="40" fill="#ff0000"/>`,
    ),
  );
  assert.deepEqual(analysis.colors, ["#ff0000", "#0000ff"]);
  assert.equal(analysis.shapesByColor.get("#ff0000").length, 2);
  assert.equal(analysis.shapesByColor.get("#0000ff").length, 1);
  assert.deepEqual(
    analysis.layers.map((l) => l.color),
    ["#ff0000", "#0000ff", "#ff0000"],
  );
});

test("every spelling of a color is one color", () => {
  const analysis = analyzeSvg(
    svg(
      `<rect x="0" y="0" width="10" height="10" fill="red"/>
       <rect x="20" y="0" width="10" height="10" fill="#F00"/>
       <rect x="40" y="0" width="10" height="10" fill="#FF0000"/>
       <rect x="60" y="0" width="10" height="10" fill="rgb(255, 0, 0)"/>
       <rect x="80" y="0" width="10" height="10" fill="rgb(100%,0%,0%)"/>
       <rect x="0" y="20" width="10" height="10" fill="hsl(0, 100%, 50%)"/>
       <rect x="20" y="20" width="10" height="10" style="fill:#ff0000"/>
       <rect x="40" y="20" width="10" height="10"/>
       <g color="#ff0000"><rect x="60" y="20" width="10" height="10" fill="currentColor"/></g>`,
    ),
  );
  assert.deepEqual(analysis.colors, ["#ff0000", "#000000"]);
  assert.equal(analysis.shapesByColor.get("#ff0000").length, 8);
});

test("partial opacity prints solid and is reported", () => {
  const analysis = analyzeSvg(
    svg(
      `<rect x="0" y="0" width="10" height="10" fill="#00aa0080"/>
       <rect x="20" y="0" width="10" height="10" fill="rgba(0,170,0,0.5)"/>
       <rect x="40" y="0" width="10" height="10" fill="#00aa00" fill-opacity="0.5"/>
       <rect x="60" y="0" width="10" height="10" fill="#0000ff"/>`,
    ),
  );
  assert.deepEqual(analysis.colors, ["#00aa00", "#0000ff"]);
  assert.deepEqual(analysis.skipped.translucent, ["#00aa00"]);
});

// ---------------------------------------------------------------------------
// What gets left out, and that it says so
// ---------------------------------------------------------------------------

test("hidden art stays out", () => {
  const analysis = analyzeSvg(
    svg(
      `<g style="display:none"><rect x="0" y="0" width="50" height="50" fill="#ff00ff"/></g>
       <rect x="0" y="0" width="10" height="10" fill="#00ff00" visibility="hidden"/>
       <rect x="20" y="0" width="10" height="10" fill="#00ffff" opacity="0"/>
       <rect x="40" y="0" width="10" height="10" fill="#ffff00" fill-opacity="0"/>
       <rect x="60" y="0" width="10" height="10" fill="transparent"/>
       <rect x="80" y="0" width="10" height="10" fill="#0000ff"/>`,
    ),
  );
  assert.deepEqual(analysis.colors, ["#0000ff"]);
  assert.equal(analysis.skipped.hidden, 5);
});

test("a Figma mask outside <defs> is not artwork", () => {
  const analysis = analyzeSvg(
    svg(
      `<mask id="m"><rect x="0" y="0" width="100" height="100" fill="#d9d9d9"/></mask>
       <g mask="url(#m)"><rect x="10" y="10" width="30" height="30" fill="#ff0000"/></g>`,
    ),
  );
  assert.deepEqual(analysis.colors, ["#ff0000"]);
  assert.equal(analysis.skipped.masks, 1);
});

test("a clip to the whole canvas is silent, any other clip is reported", () => {
  const framed = analyzeSvg(
    svg(
      `<g clip-path="url(#c)"><rect x="10" y="10" width="30" height="30" fill="#ff0000"/></g>
       <defs><clipPath id="c"><rect width="100" height="100" fill="white"/></clipPath></defs>`,
    ),
  );
  assert.deepEqual(framed.colors, ["#ff0000"]);
  assert.equal(framed.skipped.clipPaths, 0);

  const clipped = analyzeSvg(
    svg(
      `<clipPath id="c"><circle cx="50" cy="50" r="30"/></clipPath>
       <rect width="100" height="100" fill="#8ac926" clip-path="url(#c)"/>`,
    ),
  );
  assert.deepEqual(clipped.colors, ["#8ac926"]);
  assert.equal(clipped.skipped.clipPaths, 1);
});

test("strokes, text and bitmaps are counted, not printed", () => {
  const analysis = analyzeSvg(
    svg(
      `<path d="M10 10 L90 90" fill="none" stroke="#000" stroke-width="2"/>
       <circle cx="50" cy="50" r="20" fill="#ffcc00" stroke="#000" stroke-width="3"/>
       <text x="10" y="90" fill="#000">hi</text>
       <image href="data:image/png;base64,iVBORw0KGgo=" width="10" height="10"/>`,
    ),
  );
  assert.deepEqual(analysis.colors, ["#ffcc00"]);
  assert.equal(analysis.skipped.strokes, 2);
  assert.equal(analysis.skipped.text, 1);
  assert.equal(analysis.skipped.images, 1);
});

test("gradients flatten to their first stop, patterns are skipped", () => {
  const analysis = analyzeSvg(
    svg(
      `<defs>
         <linearGradient id="g"><stop offset="1" stop-color="#0000ff"/><stop offset="0" stop-color="#ff0000"/></linearGradient>
         <pattern id="p" width="4" height="4" patternUnits="userSpaceOnUse"><rect width="2" height="2" fill="#000"/></pattern>
       </defs>
       <rect x="10" y="10" width="30" height="30" fill="url(#g)"/>
       <rect x="50" y="10" width="30" height="30" fill="url(#p)"/>`,
    ),
  );
  assert.deepEqual(analysis.colors, ["#ff0000"]);
  assert.equal(analysis.skipped.gradients, 1);
  assert.equal(analysis.skipped.patterns, 1);
});

test("a gradient's id can have capital letters, like Inkscape's and Illustrator's", () => {
  for (const id of ["linearGradient4152", "SVGID_1_"]) {
    for (const fill of [
      `fill="url(#${id})"`,
      `style="fill:url(#${id})"`,
      `style="fill:url('#${id}')"`,
    ]) {
      const analysis = analyzeSvg(
        svg(
          `<defs><linearGradient id="${id}"><stop stop-color="#FF0000"/></linearGradient></defs>
           <rect width="30" height="30" ${fill}/>`,
        ),
      );
      assert.deepEqual(analysis.colors, ["#ff0000"], fill);
      assert.equal(analysis.skipped.gradients, 1, fill);
      assert.equal(analysis.skipped.patterns, 0, fill);
    }
  }
});

test("ids that differ only by case are different gradients", () => {
  const analysis = analyzeSvg(
    svg(
      `<defs>
         <linearGradient id="a"><stop stop-color="#ff0000"/></linearGradient>
         <linearGradient id="A"><stop stop-color="#0000ff"/></linearGradient>
       </defs>
       <rect width="30" height="30" fill="url(#a)"/>
       <rect x="40" width="30" height="30" fill="url(#A)"/>`,
    ),
  );
  assert.deepEqual(analysis.colors, ["#ff0000", "#0000ff"]);
});

test("a gradient that starts see-through doesn't cover the art under it", () => {
  const gloss = (opacity) =>
    analyzeSvg(
      svg(
        `<linearGradient id="Gloss"><stop stop-color="#fff" stop-opacity="${opacity}"/><stop offset="1" stop-color="#fff"/></linearGradient>
         <rect width="30" height="30" fill="#0000ff"/>
         <rect width="30" height="30" fill="url(#Gloss)"/>`,
      ),
    );
  assert.deepEqual(gloss("0").colors, ["#0000ff"]);
  assert.equal(gloss("0").skipped.hidden, 1);
  // Partly see-through still prints solid, and says so.
  assert.deepEqual(gloss("0.5").colors, ["#0000ff", "#ffffff"]);
  assert.deepEqual(gloss("0.5").skipped.translucent, ["#ffffff"]);
});

test("SVG 2 <use href> works", () => {
  const analysis = analyzeSvg(
    svg(
      `<defs><rect id="r" x="0" y="0" width="20" height="20"/></defs>
       <use href="#r" fill="#ff0000"/>
       <use href="#r" x="30" fill="#ff0000"/>`,
    ),
  );
  assert.deepEqual(analysis.colors, ["#ff0000"]);
  assert.equal(analysis.shapesByColor.get("#ff0000").length, 2);
});

test("reads the document's physical size", () => {
  const physical = analyzeSvg(
    svg(
      `<rect width="10" height="10"/>`,
      "0 0 500 250",
      'width="50mm" height="25mm"',
    ),
  );
  assert.deepEqual(physical.document.physicalSize, { width: 50, height: 25 });
  assert.ok(near(physical.document.mmPerUnit, 0.1, 1e-9));
  assert.deepEqual(physical.document.viewBox, {
    x: 0,
    y: 0,
    width: 500,
    height: 250,
  });

  const inches = analyzeSvg(
    svg(
      `<rect width="10" height="10"/>`,
      "0 0 100 100",
      'width="2in" height="2in"',
    ),
  );
  assert.ok(near(inches.document.mmPerUnit, 0.508, 1e-6));

  const unitless = analyzeSvg(
    svg(
      `<rect width="10" height="10"/>`,
      "0 0 100 100",
      'width="100" height="100"',
    ),
  );
  assert.equal(unitless.document.physicalSize, null);
  assert.equal(unitless.document.mmPerUnit, null);
});

test("broken XML throws instead of extruding half a file", () => {
  assert.throws(
    () =>
      analyzeSvg(
        `<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"<circle r="3"/></svg`,
      ),
    /isn't an SVG/,
  );
  assert.throws(
    () => analyzeSvg(`<html><body>nope</body></html>`),
    /isn't an SVG/,
  );
});

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

test("a plain square extrudes to a closed, outward-facing solid", () => {
  const [mesh] = build(
    svg(`<rect x="10" y="10" width="80" height="80" fill="#ff0000"/>`),
  );
  assert.equal(mesh.nonManifoldEdges, 0);
  assert.equal(unpairedEdges(mesh), 0);
  assert.ok(
    near(signedVolume(mesh), 80 * 80 * 2),
    `volume ${signedVolume(mesh)}`,
  );
  assert.equal(mesh.vertices.length % 3, 0);
  assert.equal(mesh.triangles.length % 3, 0);
});

test("a shape with a hole stays manifold", () => {
  const [mesh] = build(
    svg(`<path d="M10 10 H90 V90 H10 Z M30 30 V70 H70 V30 Z" fill="#0000ff"/>`),
  );
  assert.equal(mesh.nonManifoldEdges, 0);
  assert.equal(unpairedEdges(mesh), 0);
  assert.ok(near(signedVolume(mesh), (80 * 80 - 40 * 40) * 2));
});

test("two touching same-color shapes fuse into one manifold solid", () => {
  // Shared edge at x=50: each rect would extrude its own wall there, leaving
  // the edge bordered by four triangles until the internal walls dissolve.
  const [mesh] = build(
    svg(`<rect x="0" y="0" width="50" height="50" fill="#00ff00"/>
         <rect x="50" y="0" width="50" height="50" fill="#00ff00"/>`),
  );
  assert.equal(mesh.nonManifoldEdges, 0);
  assert.ok(near(signedVolume(mesh), 100 * 50 * 2));
});

test("shapes touching at a single point do not pinch", () => {
  // Corner-to-corner contact is a non-manifold pinch in 3D; sub-micron erosion
  // should open it into two independently watertight solids.
  const [mesh] = build(
    svg(`<rect x="0" y="0" width="50" height="50" fill="#00ff00"/>
         <rect x="50" y="50" width="50" height="50" fill="#00ff00"/>`),
  );
  assert.equal(mesh.nonManifoldEdges, 0);
});

test("SVG down is +Z, and the art is not mirrored", () => {
  const meshes = build(
    svg(`<rect x="0" y="0" width="10" height="10" fill="#ff0000"/>
         <rect x="80" y="80" width="10" height="10" fill="#0000ff"/>`),
  );
  const { "#ff0000": topLeft, "#0000ff": bottomRight } = byColor(meshes);
  const [tx, , tz] = center(topLeft);
  const [bx, , bz] = center(bottomRight);
  assert.ok(tx < bx, "SVG right should be +X");
  assert.ok(tz < bz, "SVG down should be +Z");
});

test("every color becomes its own mesh, and the assembly rests on the plate", () => {
  const meshes = build(
    svg(`<rect x="0" y="0" width="40" height="40" fill="#ff0000"/>
         <rect x="50" y="0" width="40" height="40" fill="#0000ff"/>`),
  );
  assert.equal(meshes.length, 2);
  for (const m of meshes) assert.equal(m.nonManifoldEdges, 0);
  const minY = Math.min(...meshes.map((m) => bounds(m).min[1]));
  assert.ok(Math.abs(minY) < 1e-6, `model should sit at y=0, got ${minY}`);
});

test("extrude depth is honoured", () => {
  const [mesh] = build(
    svg(`<rect x="10" y="10" width="80" height="80" fill="#ff0000"/>`),
    { extrudeDepth: 5 },
  );
  assert.ok(near(bounds(mesh).max[1], 5, 1e-6));
});

// ---------------------------------------------------------------------------
// Painter's order
// ---------------------------------------------------------------------------

const FACE = svg(
  `<circle cx="50" cy="50" r="45" fill="#111111"/>
   <circle cx="35" cy="40" r="10" fill="#ffffff"/>
   <circle cx="35" cy="40" r="4" fill="#111111"/>`,
);
const discArea = (r) => Math.PI * r * r * Math.cos(Math.PI / 48); // 48-gon

test("overlapping colors are flattened in paint order", () => {
  const { "#111111": black, "#ffffff": white } = byColor(build(FACE));
  // The pupil is black again, and the eye has a hole where it sits.
  assert.ok(near(signedVolume(white), (discArea(10) - discArea(4)) * 2, 0.005));
  assert.ok(
    near(
      signedVolume(black),
      (discArea(45) - discArea(10) + discArea(4)) * 2,
      0.005,
    ),
  );
  for (const m of [black, white]) {
    assert.equal(m.nonManifoldEdges, 0);
    assert.equal(unpairedEdges(m), 0);
  }
});

test("flatten: false keeps every color's full footprint", () => {
  const { "#111111": black, "#ffffff": white } = byColor(
    build(FACE, {}, 1, { flatten: false }),
  );
  assert.ok(near(signedVolume(white), discArea(10) * 2, 0.005));
  assert.ok(near(signedVolume(black), discArea(45) * 2, 0.005));
});

test("a color painted over completely has no part", () => {
  const meshes = build(
    svg(`<rect x="10" y="10" width="50" height="50" fill="#ff0000"/>
         <rect x="0" y="0" width="100" height="100" fill="#0000ff"/>`),
  );
  assert.deepEqual(
    meshes.map((m) => m.color),
    ["#0000ff"],
  );
});

test("a corner radius that's too big is clamped, like browsers do", () => {
  const rect = (attrs, size = 'width="40" height="10"') =>
    build(svg(`<rect x="10" y="20" ${size} ${attrs}/>`))[0];
  const ellipse = Math.PI * 20 * 5 * 2;
  const pill = (30 * 10 + Math.PI * 25) * 2;
  const cases = {
    // rx and ry are clamped on their own, so this is a full ellipse.
    'rx="999"': ellipse,
    'rx="50%" ry="50%"': ellipse,
    'rx="5"': pill,
    'rx="5" ry="999"': pill,
    'ry="5" rx="auto"': pill,
    'rx="5" ry="-1"': pill,
    'rx="5%"': pill,
    // With no radius on one of the sides there's no rounding.
    'rx="0" ry="999"': 40 * 10 * 2,
  };
  for (const [attrs, volume] of Object.entries(cases)) {
    const mesh = rect(attrs);
    const b = bounds(mesh);
    assert.equal(unpairedEdges(mesh), 0, attrs);
    assert.ok(near(b.max[0] - b.min[0], 40, 2e-3), attrs);
    assert.ok(near(b.max[2] - b.min[2], 10, 2e-3), attrs);
    assert.ok(near(signedVolume(mesh), volume, volume * 5e-3), attrs);
  }
  // Physical units, at the 90 pixels to an inch the loader reads them as.
  const mm = rect('rx="99mm"', 'width="20mm" height="20mm"');
  const side = (20 * 90) / 25.4;
  const disc = Math.PI * (side / 2) ** 2 * 2;
  assert.ok(near(signedVolume(mm), disc, disc * 5e-3));
});

test("a rect sized in percentages fills that much of the drawing", () => {
  const size = (root, attrs) => {
    const [mesh] = build(
      `<svg xmlns="http://www.w3.org/2000/svg" ${root}><rect ${attrs}/></svg>`,
    );
    assert.equal(unpairedEdges(mesh), 0);
    const b = bounds(mesh);
    return [b.max[0] - b.min[0], b.max[2] - b.min[2]].map(Math.round);
  };
  const all = 'width="100%" height="100%"';
  assert.deepEqual(size('viewBox="0 0 200 60"', all), [200, 60]);
  assert.deepEqual(size('viewBox="0 0 200 60"', `${all} rx="999"`), [200, 60]);
  assert.deepEqual(size('width="80" height="40"', all), [80, 40]);
});

test("a percentage is measured against the nearest viewBox, or the page in mm", () => {
  const width = (text, scale = 1) => {
    const b = bounds(build(text, {}, scale)[0]);
    return b.max[0] - b.min[0];
  };
  const all = '<rect width="100%" height="100%"/>';
  const symbol = `<symbol id="s" viewBox="0 0 24 24">${all}</symbol><use href="#s" width="24" height="24"/>`;
  assert.ok(near(width(svg(symbol)), 24, 5e-3));
  const page = `<svg xmlns="http://www.w3.org/2000/svg" width="50mm" height="50mm">${all}</svg>`;
  const { mmPerUnit } = analyzeSvg(page).document;
  assert.ok(near(width(page, mmPerUnit), 50, 5e-3));
});

test("a size in style wins over the attribute, unless it can't be read", () => {
  const area = (style) => {
    const [mesh] = build(
      svg(`<rect width="40" height="20" style="${style}"/>`),
    );
    assert.ok(mesh, style);
    return Math.round(signedVolume(mesh) / 2);
  };
  assert.equal(area("width: 30px"), 600);
  assert.equal(area("width: 30px !important"), 600);
  assert.equal(area("width: calc(10px + 5px)"), 800);
  assert.equal(area("width: var(--w)"), 800);
});

test("a shape with no real coordinates doesn't take the rest with it", () => {
  for (const broken of [
    '<ellipse cx="50" cy="50" rx="10" ry="auto" fill="#00f"/>',
    '<circle cx="5" cy="5" r="NaN" fill="#f00"/>',
    '<rect x="1e999" width="10" height="5" fill="#00f"/>',
  ]) {
    const meshes = build(
      svg(`${broken}<rect width="50" height="50" fill="#f00"/>`),
    );
    assert.equal(meshes.length, 1, broken);
    assert.ok(near(signedVolume(meshes[0]), 5000, 1), broken);
  }
});

/** A closed mesh of `d`, 2 mm deep, and the area it covers. */
function areaOfPath(d, attrs = "") {
  const [mesh] = build(svg(`<path d="${d}" ${attrs}/>`));
  assert.ok(mesh, d);
  assert.equal(unpairedEdges(mesh), 0, d);
  return signedVolume(mesh) / 2;
}
const EVEN_ODD = 'fill-rule="evenodd"';

test("a shape that crosses itself comes out closed, by its fill rule", () => {
  // Drawn point to point, a five-pointed star crosses itself 5 times.
  const R = 45;
  const points = [0, 2, 4, 1, 3].map((i) => {
    const angle = (i * 2 * Math.PI) / 5;
    return `${50 + R * Math.sin(angle)} ${50 - R * Math.cos(angle)}`;
  });
  const star = `M${points.join("L")}Z`;
  const deg = Math.PI / 180;
  const inner = (R * Math.cos(72 * deg)) / Math.cos(36 * deg);
  const whole = 5 * R * inner * Math.sin(36 * deg);
  const middle = 2.5 * inner ** 2 * Math.sin(72 * deg);
  assert.ok(near(areaOfPath(star), whole, 0.5));
  assert.ok(near(areaOfPath(star, EVEN_ODD), whole - middle, 0.5));
  // Drawn over itself, it's the same shape.
  assert.ok(near(areaOfPath(star.repeat(3)), whole, 0.5));
});

test("both halves of a bow tie are solid", () => {
  const even = "M10 10L30 30V10L10 30Z";
  assert.ok(near(areaOfPath(even), 200, 0.2));
  assert.ok(near(areaOfPath(even, EVEN_ODD), 200, 0.2));
  assert.ok(near(areaOfPath("M10 10L20 20L30 30V10L20 20L10 30Z"), 200, 0.2));
});

test("a shape that crosses itself doesn't cut into what it's painted over", () => {
  // One half of a bow tie runs backwards. Both halves are on the square.
  const bowTie = `<path d="M10 10L30 30V10L10 20Z"/>`;
  const [mesh] = build(svg(`<path d="M0 0H40V40H0Z"/>${bowTie}`));
  assert.equal(unpairedEdges(mesh), 0);
  assert.ok(near(signedVolume(mesh), 1600 * 2, 0.5));
});

test("a hole can touch its outline at a point", () => {
  const diamond = "M0 0H40V40H0ZM0 20L20 10L30 20L20 30Z";
  assert.ok(near(areaOfPath(diamond, EVEN_ODD), 1600 - 300, 0.5));
  // Smallest scribble whose holes used to be pushed across the outline.
  areaOfPath("M49 46L34 49L42 14L99 68L36 43Z", EVEN_ODD);
});

test("subpaths that overlap follow the fill rule", () => {
  const squares = "M0 0H20V20H0ZM10 10H30V30H10Z";
  assert.ok(near(areaOfPath(squares), 700, 0.3));
  assert.ok(near(areaOfPath(squares, EVEN_ODD), 600, 0.3));
});

test("a neck a few microns wide is cut, not pinched shut", () => {
  // The frame's corner stops just short of the edge of the circle.
  const meshes = build(
    svg(
      `<circle fill="#00ff00" cx="19.06" cy="63.32" r="20.92"/><path fill="#ff0000" fill-rule="evenodd" d="M5 47.89h33.78v33.78h-33.78zM13.45 56.34h16.89v16.89h-16.89z"/>`,
    ),
    {},
    0.3,
  );
  assert.equal(meshes.length, 2);
  for (const mesh of meshes) assert.equal(unpairedEdges(mesh), 0, mesh.color);
});

test("a corner where two colors nearly meet isn't cut off", () => {
  const meshes = byColor(
    build(
      svg(
        `<rect fill="#00ff00" x="8.34" y="64.88" width="35.84" height="30.61" rx="1.41"/><rect fill="#0000ff" x="80" y="50" width="30" height="30"/><path fill="#00ff00" fill-rule="evenodd" d="M13.78 98.67L95.51 97.78L35.12 11.96L76.44 66.66Z"/>`,
      ),
      {},
      0.3,
    ),
  );
  assert.ok(near(signedVolume(meshes["#00ff00"]) / 2, 203.6, 0.15));
});

test("the two sides of a cut neck don't meet again", () => {
  const d =
    "M11.076848581433296 12.811984377913177L24.162792414426804 43.961978843435645L16.316666547209024 49.41862605046481L88.76660910900682 35.06292370148003L74.08541915938258 61.32825091481209L20.13847667258233 76.15637474227697Z";
  assert.ok(near(areaOfPath(d), 1753.63, 0.5));
});

test("many lines through one point still finish", () => {
  // These are hard to order around the point, and some libraries never do.
  const spokes = Array.from({ length: 13 }, (_, i) => {
    const angle = (i * 7 * Math.PI) / 13;
    const [x, y] = [40 * Math.cos(angle), 40 * Math.sin(angle)];
    return `L${50 + x} ${50 + y}L${50 - x} ${50 - y}`;
  });
  areaOfPath(`M50 50${spokes.join("")}Z`);
  areaOfPath(`M50 50${spokes.join("")}Z`, EVEN_ODD);
});

test("a sliver off to one side doesn't turn a shape inside out", () => {
  // A disc with a spike that goes out and back, and rounds to a thin triangle.
  const d =
    "M80 50L75.98 65L95.1354882 83.5555723L75.98 65L65 75.98L72.3081088 81.3352175L79.6162177 86.6896728L65 75.98L50 80L35 75.98L24.02 65L20 50L24.02 35L35 24.02L50 20L65 24.02L75.98 35Z";
  assert.ok(near(areaOfPath(d), 2700, 2));
});

// ---------------------------------------------------------------------------
// Bevels
// ---------------------------------------------------------------------------

const BADGE = svg(
  `<circle cx="50" cy="50" r="48" fill="#1f3a5f"/>
   <circle cx="50" cy="50" r="40" fill="#f4d35e"/>
   <path d="M35 25 H70 V35 H47 V45 H65 V55 H47 V75 H35 Z" fill="#e4572e"/>`,
);
const BEVEL = {
  bevelTop: true,
  bevelBottom: true,
  bevelSize: 0.6,
  bevelThickness: 0.6,
};

test("bevelled parts stay manifold and lose volume", () => {
  const [plain] = build(
    svg(`<rect x="10" y="10" width="80" height="80" fill="#ff0000"/>`),
  );
  const [mesh] = build(
    svg(`<rect x="10" y="10" width="80" height="80" fill="#ff0000"/>`),
    BEVEL,
  );
  assert.equal(mesh.nonManifoldEdges, 0);
  assert.equal(unpairedEdges(mesh), 0);
  // Two chamfers of 0.6 × 0.6 / 2 around a 320 mm perimeter.
  assert.ok(
    near(signedVolume(mesh), signedVolume(plain) - 320 * 0.18 * 2, 0.005),
  );
  assert.equal(mesh.bevelFallbacks, 0);
});

test("a hole with air in it is chamfered too, and the chamfer goes into the solid", () => {
  const [plain] = build(
    svg(`<path d="M10 10 H90 V90 H10 Z M30 30 V70 H70 V30 Z" fill="#0000ff"/>`),
  );
  const [mesh] = build(
    svg(`<path d="M10 10 H90 V90 H10 Z M30 30 V70 H70 V30 Z" fill="#0000ff"/>`),
    BEVEL,
  );
  assert.equal(unpairedEdges(mesh), 0);
  assert.ok(
    near(
      signedVolume(mesh),
      signedVolume(plain) - (320 + 160) * 0.18 * 2,
      0.005,
    ),
  );
});

test("bevels skip the seams between colors", () => {
  const plain = byColor(build(BADGE));
  const bevelled = byColor(build(BADGE, BEVEL));
  // The yellow ring touches navy outside and the F inside: nothing to chamfer.
  assert.ok(
    near(
      signedVolume(bevelled["#f4d35e"]),
      signedVolume(plain["#f4d35e"]),
      1e-6,
    ),
  );
  assert.ok(
    near(
      signedVolume(bevelled["#e4572e"]),
      signedVolume(plain["#e4572e"]),
      1e-6,
    ),
  );
  // Navy's outer edge is in the open and gets its chamfer.
  assert.ok(
    signedVolume(bevelled["#1f3a5f"]) < signedVolume(plain["#1f3a5f"]) - 50,
  );
  for (const m of Object.values(bevelled)) assert.equal(unpairedEdges(m), 0);
});

test("a sharp point sticking out from under another color keeps its chamfer", () => {
  const points = Array.from({ length: 24 }, (_, i) => {
    const angle = (Math.PI * i) / 12;
    const r = i % 2 ? 18 : 45;
    return `${50 + r * Math.sin(angle)} ${50 - r * Math.cos(angle)}`;
  });
  const star = svg(
    `<path fill="#ff0000" d="M${points.join("L")}Z"/><circle cx="50" cy="50" r="25" fill="#0000ff"/>`,
  );
  const plain = byColor(build(star))["#ff0000"];
  const bevelled = byColor(build(star, BEVEL))["#ff0000"];
  assert.equal(bevelled.bevelFallbacks, 0);
  assert.equal(unpairedEdges(bevelled), 0);
  assert.ok(signedVolume(bevelled) < signedVolume(plain) * 0.95);
});

test("a color standing proud of its neighbours gets its top chamfer back", () => {
  const analysis = analyzeSvg(BADGE);
  const depths = { "#1f3a5f": 2, "#f4d35e": 2.6, "#e4572e": 3.2 };
  const stack = (bevelTop) =>
    byColor(
      processAnalysis(
        analysis,
        1,
        new Map(
          analysis.colors.map((c) => [
            c,
            { ...DEFAULT_PART_OPTIONS, extrudeDepth: depths[c], bevelTop },
          ]),
        ),
      ),
    );
  const plain = stack(false);
  const bevelled = stack(true);
  // The F stands 0.6 mm above the yellow, so its whole top edge is in the open.
  assert.ok(
    signedVolume(bevelled["#e4572e"]) < signedVolume(plain["#e4572e"]) - 10,
  );
  // Yellow is above navy on the outside (chamfered) but under the F inside (not).
  assert.ok(
    signedVolume(bevelled["#f4d35e"]) < signedVolume(plain["#f4d35e"]) - 10,
  );
  for (const m of Object.values(bevelled)) {
    assert.equal(unpairedEdges(m), 0);
    assert.equal(m.bevelFallbacks, 0);
  }
});

test("a bevel that doesn't fit falls back to square edges and says so", () => {
  const [mesh] = build(
    svg(`<rect x="10" y="10" width="0.5" height="80" fill="#ff0000"/>`),
    { ...BEVEL, bevelSize: 0.6 },
  );
  assert.equal(mesh.nonManifoldEdges, 0);
  assert.equal(mesh.bevelFallbacks, 1);
});

test("a dot with no room for its bevel falls back too, instead of turning inside out", () => {
  const dots = {
    circle: `<circle cx="50" cy="50" r="0.5" fill="#ff0000"/>`,
    square: `<rect x="50" y="50" width="1" height="1" fill="#ff0000"/>`,
  };
  for (const [name, dot] of Object.entries(dots)) {
    const [plain] = build(svg(dot));
    for (const side of [{ bevelTop: true }, { bevelBottom: true }, BEVEL]) {
      const [mesh] = build(svg(dot), side);
      assert.equal(mesh.bevelFallbacks, 1, name);
      assert.equal(unpairedEdges(mesh), 0, name);
      assert.ok(near(signedVolume(mesh), signedVolume(plain), 1e-6), name);
    }
  }
  // Just wide enough, so it keeps its chamfer.
  const [fits] = build(
    svg(`<circle cx="50" cy="50" r="0.7" fill="#ff0000"/>`),
    BEVEL,
  );
  assert.equal(fits.bevelFallbacks, 0);
});

test("corners rounder than the bevel don't cost a shape its chamfer", () => {
  const rounded = svg(
    `<rect x="10" y="10" width="40" height="40" rx="0.3" fill="#ff0000"/>`,
  );
  const [plain] = build(rounded);
  const [mesh] = build(rounded, BEVEL);
  assert.equal(mesh.bevelFallbacks, 0);
  assert.equal(unpairedEdges(mesh), 0);
  // Two chamfers of 0.6 × 0.6 / 2 around about 160 mm.
  assert.ok(
    near(signedVolume(plain) - signedVolume(mesh), 160 * 0.18 * 2, 0.02),
  );
});
