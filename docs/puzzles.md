# Puzzle guide

This covers everything past the example in the [README](../README.md#name-puzzles). In Node, [load the font this way](stained-glass.md#fonts) instead.

`layoutPuzzle` works out the size and cuts the pieces, and `buildPuzzle` makes the meshes.

## What you get back

```ts
layout.size; // { width, height } in mm
layout.pieces; // letters first, then the background pieces

const puzzle = buildPuzzle(layout);

puzzle.objects; // "Puzzle" and "Tray", for exportObjectsToThreeMf
puzzle.meshes; // one per color, for a preview
puzzle.svg; // the cuts from above, in mm
puzzle.pieceCount;
puzzle.warnings; // [{ code, message }]
```

The same options and `seed` always give you the same puzzle.

## Getting a good fit

`clearance` is the gap between 2 jigsaw pieces, and it's the setting most likely to need changing for your printer. For a letter tray, the gap around each letter is 0.2 mm plus half of `clearance`. Print a short word first at the clearance you want to use. If the pieces are too tight, raise it from 0.2 mm.

Pick a font with thick strokes. Letters have to be at least 12 mm tall, so a long word needs a wider puzzle (you'll get a `RangeError` that says so).

## How it handles letters

- Every character is one piece. The dot on an "i" is joined to its stem with a strip in the wood color.
- Holes that are too small to cut are filled in with the wood color, like the ones in the "B" on the jigsaw in the [README picture](../README.md#name-puzzles).
- In a jigsaw, a mark smaller than about 7 mm across (like a period in small text) is printed on the piece around it. A bigger one is its own piece.

## How the jigsaw is cut

The background is cut into pieces about `pieceSize` wide, with knobs that hold neighboring pieces together. The letters don't have knobs.

Every cut is checked for thin or loose pieces. If one fails, it tries another cut, up to 10 times. If none of them pass, you'll still get a puzzle, with a `cut-imperfect` warning.

## Options

### `layoutPuzzle`

| Option         | Default | What it does                                                                                                 |
| -------------- | ------- | ------------------------------------------------------------------------------------------------------------ |
| `style`        |         | `"jigsaw"` or `"tray"`                                                                                       |
| `text`, `font` |         | One line of text, and a font from opentype.js (see [Fonts](stained-glass.md#fonts))                          |
| `width`        |         | mm. The height depends on the text. A jigsaw's tray is 12.8 mm wider, so leave room for it on your print bed |
| `clearance`    | 0.2     | mm between 2 pieces, from 0.1 to 0.5                                                                         |
| `seed`         | 1       | Which cut you get, for a jigsaw                                                                              |
| `pieceSize`    | 26      | Rough width of the background pieces in mm, from 18 to 40. It goes up by itself on a big puzzle              |

### `buildPuzzle`

| Option      | Default                       | What it does                                                                                                               |
| ----------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `thickness` | 4 for a jigsaw, 10 for a tray | mm, from 3 to 6 for a jigsaw or 8 to 14 for a tray                                                                         |
| `tray`      | `true`                        | Include the tray                                                                                                           |
| `colorMode` | `"face"`                      | `"face"` colors the top 0.6 mm. `"solid"` runs the color all the way through, which means a filament change on every layer |
| `colors`    | Tan with red letters          | `{ board, letters, tray }` as `#rrggbb`. The tray matches the board unless you set it                                      |

The defaults for both are exported as `DEFAULT_PUZZLE_OPTIONS`, and the colors as `DEFAULT_PUZZLE_COLORS`.

`puzzle.meshes` is in filament order, so the first mesh is on slot 1. Wood comes first when there is any. With `"solid"` letters in a tray of another color, nothing is made of wood, so the letters are on slot 1.

## Exporting your own objects

`exportObjectsToThreeMf` isn't only for puzzles. It takes a list of named objects, and you choose the filament slot for each part. Here, `badge` and `clip` are meshes from `processAnalysis`:

```ts
await exportObjectsToThreeMf(
  [
    { name: "Badge", parts: [{ mesh: badge, slot: 1 }] },
    { name: "Clip", parts: [{ mesh: clip, slot: 2 }], at: [60, 0] },
  ],
  { name: "badge-with-clip" },
);
```

`at` is how far to move the object on the plate, as `[x, y]` in mm. Without it, the object stays where its meshes were built.

## Safety

None of this has been checked against a toy safety standard. The pieces can be small, so keep them away from children under 3.
