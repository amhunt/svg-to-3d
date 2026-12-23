// The outline of a flat panel, as one ring in millimetres: origin at the
// top-left, y down, drawn clockwise on screen from the top-left.

import type { Vec2 } from "../solids.js";
import type { PanelShape } from "../stainedGlass/prompt.js";

export type { PanelShape };

export const PANEL_SHAPES: readonly PanelShape[] = [
  "rect",
  "round",
  "oval",
  "arched",
];

/** How far a chord may sit inside the curve it stands for, mm. */
const CHORD = 0.01;

/** Steps round `sweep` radians of a circle of radius `r`, chords within `CHORD`. */
const stepsFor = (r: number, sweep: number): number => {
  const step = 2 * Math.acos(Math.max(-1, 1 - CHORD / Math.max(r, CHORD)));
  return Math.max(2, Math.ceil(sweep / step));
};

/** How far the sides of an arched panel run before the arc: half the width, or half the height if that's less. */
export const archRise = (w: number, h: number): number =>
  Math.min(w / 2, h / 2);

/**
 * A `w` × `h` panel's outline. `"round"` is a circle as wide as the smaller
 * side; `"oval"` an ellipse filling the box; `"arched"` straight sides
 * under a circular arc that rises `archRise(w, h)` to a peak at the top
 * middle.
 */
export function panelOutline(shape: PanelShape, w: number, h: number): Vec2[] {
  if (shape === "rect") {
    return [
      { x: 0, y: 0 },
      { x: w, y: 0 },
      { x: w, y: h },
      { x: 0, y: h },
    ];
  }
  if (shape === "round" || shape === "oval") {
    const a = shape === "round" ? Math.min(w, h) / 2 : w / 2;
    const b = shape === "round" ? a : h / 2;
    // A multiple of four, so the ring is as symmetrical as the shape and
    // has a corner at the top, bottom and each side
    const n = 4 * Math.ceil(stepsFor(Math.max(a, b), 2 * Math.PI) / 4);
    const out: Vec2[] = [];
    for (let i = 0; i < n; i++) {
      // From the left, so the ring starts at its top-left like the others
      const t = Math.PI + (2 * Math.PI * i) / n;
      out.push({ x: w / 2 + a * Math.cos(t), y: h / 2 + b * Math.sin(t) });
    }
    return out;
  }
  const r = archRise(w, h);
  const radius = (w * w) / 4 / (2 * r) + r / 2;
  const half = Math.asin(Math.min(1, w / 2 / radius));
  // An even count, so the peak is a corner of its own
  const n = 2 * Math.ceil(stepsFor(radius, 2 * half) / 2);
  const out: Vec2[] = [];
  for (let i = 0; i <= n; i++) {
    const t = -half + (2 * half * i) / n;
    out.push({
      x: i === 0 ? 0 : i === n ? w : w / 2 + radius * Math.sin(t),
      y: i === 0 || i === n ? r : radius - radius * Math.cos(t),
    });
  }
  out.push({ x: w, y: h }, { x: 0, y: h });
  return out;
}
