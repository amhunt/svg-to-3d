// A font of blocks, in a 1000-unit em with y up, the way font files are
// drawn. Enough to lay text out and far easier to reason about than a real
// face: I is a bar, L has an inside corner, O has a counter.
const GLYPHS = {
  I: [
    [
      [0, 0],
      [300, 0],
      [300, 700],
      [0, 700],
    ],
  ],
  L: [
    [
      [0, 0],
      [500, 0],
      [500, 220],
      [240, 220],
      [240, 700],
      [0, 700],
    ],
  ],
  O: [
    [
      [0, 0],
      [600, 0],
      [600, 700],
      [0, 700],
    ],
    [
      [200, 200],
      [200, 500],
      [400, 500],
      [400, 200],
    ],
  ],
  // A block with a slot let into its right side, far narrower than the lead
  E: [
    [
      [0, 0],
      [600, 0],
      [600, 340],
      [200, 340],
      [200, 360],
      [600, 360],
      [600, 700],
      [0, 700],
    ],
  ],
};
export const font = {
  unitsPerEm: 1000,
  stringToGlyphs: (text) =>
    Array.from(text).map((char) => ({
      index: GLYPHS[char] ? 1 : 0,
      getPath: (x, y, size) => ({
        commands: (GLYPHS[char] ?? []).flatMap((ring) => [
          ...ring.map(([px, py], i) => ({
            type: i === 0 ? "M" : "L",
            x: x + (px * size) / 1000,
            y: y - (py * size) / 1000,
          })),
          { type: "Z" },
        ]),
      }),
    })),
};
