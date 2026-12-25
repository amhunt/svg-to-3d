# svg-to-3d

Turns an SVG into a multi-color 3D print. You get a 3MF file where every color is its own solid part, already assigned to a filament slot. It can also make a stained glass sign or a name puzzle from a word and a font.

![A flat sailboat drawing, the same drawing as a 3D model, and the model pulled apart into one part per color](https://raw.githubusercontent.com/amhunt/svg-to-3d/main/docs/images/svg-to-solids.png)

It runs in the browser and in Node, so you can use it to:

- Print a logo, badge or icon in color, as a magnet, coaster, keychain or sign
- Let people design something on your site and download a file that's ready to slice
- Convert a folder of SVGs from a script (for instance, a badge for every team)
- Make [stained glass signs](#stained-glass-signs) and [name puzzles](#name-puzzles) from a word, with no drawing needed
- Get plain vertices and triangles from an SVG, to preview or export however you like

You can try it without installing anything at [hunt.codes/svg-to-3d](https://www.hunt.codes/svg-to-3d) and [hunt.codes/stained-glass](https://www.hunt.codes/stained-glass). The pictures here are renders of the models it makes.

## Why I made this

I wanted to go from an SVG to a multi-color print in code, and when I started, the packages I found each covered part of that:

| If you start with                                                                                                   | You still have to                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| three.js (`SVGLoader` + `ExtrudeGeometry`)                                                                          | Cut out overlapping colors, join each color into one mesh and write the 3MF (three.js can read a 3MF, but not write) |
| [`manifold-3d`](https://github.com/elalish/manifold) or [`@jscad/modeling`](https://github.com/jscad/OpenJSCAD.org) | Read the SVG, group it by color, work out which shape is on top and write the 3MF                                    |
| A 3MF writer, like [`three-3mf-exporter`](https://www.npmjs.com/package/three-3mf-exporter)                         | Build the meshes                                                                                                     |

This package does all of those steps:

- **Overlaps are cut the way they're drawn.** In the picture above, the sails leave a sail-shaped hole in the sky, so no two parts take up the same space.
- **Every color gets a filament slot.** The first color is on slot 1, the second is on slot 2, and so on. Bambu Studio and OrcaSlicer both read these, and you don't need a template project.
- **You can check the meshes in code.** Each one has a `nonManifoldEdges` count, which is `0` when the solid is closed.
- **You can see what was left out.** Strokes, text and images can't be extruded as they are, so they're counted in `analysis.skipped` and you can warn people about them.

## Install

```sh
npm install svg-to-3d three
```

`three` is a peer dependency (0.185 or later). For stained glass and puzzles you'll also need a font file, and something to read it with, like `npm install opentype.js` (in TypeScript, add `@types/opentype.js` too).

## Convert an SVG

```ts
import { analyzeSvg, processAnalysis, exportToThreeMf } from "svg-to-3d";

const analysis = analyzeSvg(svgText);

// mm per SVG unit. This is null if the file has no physical size, so pick one
// (at 0.2, a drawing that's 400 units wide prints 80 mm wide)
const scale = analysis.document.mmPerUnit ?? 0.2;

const meshes = processAnalysis(analysis, scale, new Map());
const blob = await exportToThreeMf(meshes, "parts", { name: "sailboat" });
```

In a browser, `svgText` can come from a file input or a `fetch`, and you can download `blob` like any other file. Node and Cloudflare Workers don't have a `DOMParser`, so import from `svg-to-3d/headless` there. It has everything the main entry does, with a parser built in. Save the script as `.mjs`, so `import` and `await` work:

```ts
import { readFile, writeFile } from "node:fs/promises";
import {
  analyzeSvg,
  processAnalysis,
  exportToThreeMf,
} from "svg-to-3d/headless";

const svgText = await readFile("sailboat.svg", "utf8");
// ...the code above
await writeFile("sailboat.3mf", Buffer.from(await blob.arrayBuffer()));
```

If the files come from strangers, set some limits. A small SVG can take minutes to convert, so its size doesn't tell you much. `analyzeSvg` throws an `SvgLimitError` when a file is over one:

```ts
const analysis = analyzeSvg(svgText, {
  maxElements: 5_000, // counting every copy a <use> makes
  maxPoints: 50_000, // in the outlines, with curves flattened
  maxOverlaps: 1_250_000, // edges and shapes on top of each other
});
```

Every color is 2 mm thick by default. You can set the thickness and chamfers for each one:

```ts
import { DEFAULT_PART_OPTIONS } from "svg-to-3d";

const options = new Map([
  ["#1d3557", { ...DEFAULT_PART_OPTIONS, extrudeDepth: 3, bevelTop: true }],
]);
// in place of the processAnalysis line above
const meshes = processAnalysis(analysis, scale, options);
```

A few things that are helpful to know:

- `analysis.colors` lists the colors as `#rrggbb`, in the order they first appear. Use these as the keys for your options.
- `"parts"` keeps the colors together as one object. `"objects"` lays them out in a row instead, so you can print them separately and glue them together.
- Each mesh is `{ color, vertices, triangles, nonManifoldEdges, bevelFallbacks }`. The vertices are in mm with Y up, so they'll work in three.js as they are.
- Chamfers skip any edge that touches a color of the same thickness, so those stay flush. If a chamfer doesn't fit, that shape gets a square edge and is counted in `bevelFallbacks`.

## Stained glass signs

![A stained glass sign that says FITZGERALD, with light coming through it](https://raw.githubusercontent.com/amhunt/svg-to-3d/main/docs/images/stained-glass.png)

```ts
import { parse } from "opentype.js";
import {
  layoutStainedGlass,
  starterStainedGlass,
  buildStainedGlass,
  exportToThreeMf,
} from "svg-to-3d/stained-glass";

const response = await fetch("/fonts/Righteous-Regular.ttf");
const font = parse(await response.arrayBuffer());

const layout = layoutStainedGlass({
  text: "FITZGERALD",
  font,
  width: 250, // mm
  colors: 5,
  palette: ["#14161c", "#c8102e", "#f5b301", "#1f7a8c", "#f3e9d2"], // lead first
});
const design = starterStainedGlass(layout, { style: "halo" });
const glass = buildStainedGlass(layout, design);

const blob = await exportToThreeMf(glass.meshes, "parts", {
  name: "fitzgerald",
});
```

The lead (the dark lines and the frame) is one connected part, and the letters are split up the way a glazier would cut them. Change the `style` (`"border"`, `"shards"` or `"halo"`) to get a different background. `"border"` and `"shards"` also take a `seed`, and each one gives you a different pattern.

Panels can also be round, oval or arched, with 2 lines of text or none at all. You can add loops to hang one by, or a stand:

![Arched, round and oval stained glass panels, some with text and some without](https://raw.githubusercontent.com/amhunt/svg-to-3d/main/docs/images/stained-glass-shapes.png)

This part doesn't use the DOM or load three.js, so it also works in a Web Worker (the puzzles do too). In Node you [load the font a little differently](https://github.com/amhunt/svg-to-3d/blob/main/docs/stained-glass.md#fonts). The [stained glass guide](https://github.com/amhunt/svg-to-3d/blob/main/docs/stained-glass.md) covers all of the options, drawing your own design, and having an AI model draw one for you.

## Name puzzles

![Two BARNABY puzzles: a jigsaw with a few pieces out, and thick letters that sit in a tray](https://raw.githubusercontent.com/amhunt/svg-to-3d/main/docs/images/name-puzzle.png)

```ts
import { parse } from "opentype.js";
import {
  layoutPuzzle,
  buildPuzzle,
  exportObjectsToThreeMf,
} from "svg-to-3d/puzzle";

const response = await fetch("/fonts/LilitaOne-Regular.ttf");
const font = parse(await response.arrayBuffer());

const layout = layoutPuzzle({
  style: "jigsaw", // or "tray"
  text: "BARNABY",
  font,
  width: 230, // mm
  seed: 2,
});
const puzzle = buildPuzzle(layout);

const blob = await exportObjectsToThreeMf(puzzle.objects, { name: "barnaby" });
```

- `"jigsaw"` makes interlocking pieces, and every letter is a piece of its own. It comes with a tray to build it in.
- `"tray"` makes thick letters that lift out of a board.

Change the `seed` to cut the jigsaw differently. By default only the top 0.6 mm is in the letter color, so there are just a few filament changes. The [puzzle guide](https://github.com/amhunt/svg-to-3d/blob/main/docs/puzzles.md) covers the fit, colors and other options.

The pieces can be small, so keep them away from children under 3.

## What it doesn't do yet

- **Strokes and `<text>`:** convert these to filled paths in your drawing app first.
- **Gradients, patterns and opacity:** a gradient becomes its first color, patterns are skipped, and see-through colors print solid.
- **Clip paths and masks:** these are ignored.
- **STL files:** 3MF is the only format it writes for now.
- **Other slicers:** I've tested the files in Bambu Studio and OrcaSlicer, but not in PrusaSlicer or Cura.

## Bugs, ideas and PRs

Found a bug, or want a feature? Feel free to [open an issue](https://github.com/amhunt/svg-to-3d/issues). If something printed wrong or didn't convert, it's really helpful to include the SVG.

You're also welcome to open a PR yourself :) `npm install` and `npm test` are all you need to get started.

## License

[MIT](https://github.com/amhunt/svg-to-3d/blob/main/LICENSE)
