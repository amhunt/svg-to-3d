// Meshes and options the 3MF writer's golden output was recorded from.
// Built from plain polygons, so the cases need no DOM and no font.
import { buildColorMeshes, DEFAULT_PART_OPTIONS } from "../dist/solids.js";

const square = (x, y, size) => [
  { x, y },
  { x: x + size, y },
  { x: x + size, y: y + size },
  { x, y: y + size },
];

const part = (color, outline, depth, holes = []) => ({
  color,
  polys: [{ outline, holes }],
  options: { ...DEFAULT_PART_OPTIONS, extrudeDepth: depth },
});

/** Three meshes: a red slab with a hole, a blue block, a named yellow one. */
export const goldenMeshes = () => {
  const [red, blue, yellow] = buildColorMeshes([
    part("#ff0000", square(0, 0, 20), 2, [square(5, 5, 6).reverse()]),
    part("#0000ff", square(30, -10, 8.123457), 3.5),
    part("#ffcc00", square(-25, 12, 5), 1.2),
  ]);
  yellow.name = `Dot & "tittle" <i>`;
  return [red, blue, yellow];
};

export const GOLDEN_CASES = [
  { meshes: 1, mode: "parts", options: {} },
  { meshes: 2, mode: "parts", options: { name: "Sign's <one>" } },
  { meshes: 3, mode: "parts", options: { name: "three" } },
  { meshes: 1, mode: "objects", options: {} },
  { meshes: 2, mode: "objects", options: { gap: 12.5 } },
  { meshes: 3, mode: "objects", options: { name: "row & co" } },
];
