# Stained glass guide

This covers everything past the example in the [README](../README.md#stained-glass-signs). There are three steps:

1. `layoutStainedGlass` measures the word and works out the size of the panel.
2. A design says which color goes where. You can use `starterStainedGlass`, draw your own, or ask an AI model for one.
3. `buildStainedGlass` cuts the glass, adds the lead and makes the meshes.

You can change the size in step 1 and rebuild with the same design, so nothing has to be redrawn.

## What you get back

```ts
const glass = buildStainedGlass(layout, design);

glass.meshes; // one per color, lead first, for exportToThreeMf
glass.svg; // the finished panel as a flat drawing, in mm
glass.size; // { width, height, thickness }
glass.pieces; // [{ color, region, area, box }]
glass.stats; // { leadFraction, letters, band, background, dropped, bridged }
glass.warnings; // [{ code, message }], for instance pieces too small to print
```

## Fonts

A font is anything with `unitsPerEm` and `stringToGlyphs`, so a font from [opentype.js](https://www.npmjs.com/package/opentype.js) works. This package doesn't include a font parser.

In Node, opentype.js loads as CommonJS:

```ts
import { readFile } from "node:fs/promises";
import opentype from "opentype.js";

const file = await readFile("Righteous-Regular.ttf");
const font = opentype.parse(
  file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength),
);
```

Pick a font with wide strokes and gaps. Glass that's too thin to print turns into lead. Check `layout.warnings` for thin letters or characters the font doesn't have, and `glass.warnings` for pieces that were dropped.

## Shapes, 2 lines and pictures

```ts
// 2 lines share one letter size
layoutStainedGlass({ text: ["FITZ", "GERALD"], font, width: 250 });

// "rect" (the default), "round", "oval" or "arched"
layoutStainedGlass({ text: "FITZGERALD", font, width: 250, shape: "arched" });

// No text at all
layoutStainedGlass({ text: "", width: 200, shape: "round" });
```

On a rectangle, the word sets the height. On the other shapes you pick the size, and the word is made as big as will fit.

## Hanging or standing it up

Pass `mount` to `buildStainedGlass`. It doesn't change the glass, so you can switch it at any time.

- `"loops"` adds rings to the top edge, each with a 4 mm hole. A rectangle gets 2, and the other shapes get 1. `glass.size` includes them.
- `"stand"` adds 2 slotted feet next to the panel, in the same filament as the lead. They print on their sides and are 12 mm tall. This only works for rectangles and arches, since the others don't have a flat bottom (you'll get a `stand-needs-flat-bottom` warning).

## Drawing your own design

A design is an SVG string that says what's painted where. This one fits the FITZGERALD layout from the README. You don't draw the lead, the frame or the letter shapes, because `buildStainedGlass` adds those.

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 250 66.8">
  <g id="background">
    <rect width="250" height="66.8" fill="#1f7a8c"/>
    <path d="M0 66.8 L0 42 C75 21 158 50 250 25 L250 66.8 Z" fill="#f3e9d2"/>
    <path fill="none" stroke="#000" d="M-10 10 C75 33 167 -7 260 22"/>
  </g>
  <g id="band"><rect width="250" height="66.8" fill="#f5b301"/></g>
  <g id="letters"><rect width="250" height="66.8" fill="#c8102e"/></g>
</svg>
```

- `background` is the glass around the word, `band` is the box right behind the word, and `letters` is the color that shows inside the letters.
- A filled shape is paint. Later shapes cover earlier ones, and there's lead wherever 2 shapes meet (even if they're the same color).
- A path with `fill="none"` and a stroke is a cut. Its width doesn't matter, only where it goes.

Use `layout.size` for the `viewBox`, and colors from `layout.palette`.

## Asking an AI model for a design

`stainedGlassPrompt` writes the prompt, and you send it with whichever model and SDK you like. It has its own import with no dependencies, so it's small enough for a server or an edge function.

```ts
import {
  stainedGlassPrompt,
  parseStainedGlassBrief,
  extractStainedGlassSvg,
} from "svg-to-3d/stained-glass/prompt";

// On your server. The client sends layout.brief, which is plain JSON
const brief = parseStainedGlassBrief(await request.json());
const { system, user } = stainedGlassPrompt(brief, {
  notes: "a sun behind the letters",
});
const reply = await yourModel({ system, user });
const design = extractStainedGlassSvg(reply); // null if there's no SVG in it
```

If `design` is null, ask again or use `starterStainedGlass`. Otherwise, pass it to `buildStainedGlass` in the browser. The reply is only read as geometry and is never added to the page.

To decide if a design is worth keeping, check `glass.stats.leadFraction`. The hand-drawn panel this was modeled on is 0.32, and past about 0.5 the design is usually too busy, or the panel is too small for the word.

## Options

### `layoutStainedGlass`

| Option          | Default                         | What it does                                                      |
| --------------- | ------------------------------- | ----------------------------------------------------------------- |
| `text`, `font`  |                                 | One line, or a list of 2. With empty text, you don't need a font  |
| `width`         |                                 | Overall width in mm, frame included                               |
| `shape`         | `"rect"`                        | `"rect"`, `"round"`, `"oval"` or `"arched"`                       |
| `height`        | See below                       | mm, for ovals, arches, and rectangles with no text                |
| `frameWidth`    | 3.7                             | mm                                                                |
| `leadWidth`     | 2.2                             | mm of lead between pieces                                         |
| `shards`        | 6                               | How busy the design is, from 1 (a few panes) to 10 (a mosaic)     |
| `colors`        | 4                               | Total number of colors, including the lead                        |
| `palette`       | Red, yellow, blue on near-black | `#rrggbb` colors, lead first, all different                       |
| `margin`        | 0.57                            | Glass between the word and the frame, as a share of letter height |
| `letterSpacing` | `leadWidth`                     | mm between letters                                                |
| `minFeature`    | 0.8                             | mm, the narrowest glass to print                                  |

These defaults are exported as `DEFAULT_STAINED_GLASS_OPTIONS`, along with the ones for `buildStainedGlass` below.

If you leave out `height`, an oval is 0.7 × its width and an arch is 0.8 × (or 1.25 × with no text). A rectangle with no text is a third as tall as it is wide. A round panel always uses its width.

### `buildStainedGlass`

| Option         | Default           | What it does                                                              |
| -------------- | ----------------- | ------------------------------------------------------------------------- |
| `thickness`    | 1.6               | mm of glass                                                               |
| `letterHeight` | `thickness`       | Raise this and the letters stick out                                      |
| `leadHeight`   | `thickness`       | Lower this and the glass sticks out                                       |
| `mount`        | `"none"`          | `"none"`, `"loops"` or `"stand"`                                          |
| `joins`        | `true`            | Split letters where their strokes meet (from `shards` 3 and up)           |
| `bridge`       | `true`            | Add lead to any piece that surrounds another, so the lead stays connected |
| `minPieceArea` | 4 × `minFeature`² | mm², smaller glass becomes lead                                           |
| `diagnostics`  | `false`           | Also return `cleanup`, the glass that was too thin to keep                |

## Printing

The hand-drawn panel this was modeled on was printed with 1 wall, 100% aligned rectilinear infill and translucent PETG for the glass, so that's a good place to start.

## Upgrading from 0.4

Layouts have new fields in 0.5, so a layout you saved from 0.4 won't build. Run `layoutStainedGlass` again with the same options.
