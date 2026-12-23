// A knob is an area moved from one piece to its neighbour: the knob's
// shape is taken out of B and added to A. Nothing is drawn across a cut,
// so cuts can't cross, and the two pieces still tile what they did.

import type { Vec2 } from "../solids.js";
import {
  areaOf,
  grow,
  overlap,
  polygonsOf,
  polyRegion,
  pointsOf,
  rectRegion,
  regionOf,
  subtract,
  unite,
  type Region,
} from "../shared/clip.js";
import { lobes, setRegion, type Chain, type CutPiece } from "./chains.js";

/** Narrowest a piece may get anywhere, mm. */
export const NECK = 3;
/** Wall a knob's socket must keep on every side, mm. */
const WALL = 2.5;
/** How far a knob may lean, either way. */
const LEAN = 0.18;

const circle = (cx: number, cy: number, r: number): Vec2[] =>
  Array.from({ length: 40 }, (_, i) => ({
    x: cx + r * Math.cos((i * Math.PI) / 20),
    y: cy + r * Math.sin((i * Math.PI) / 20),
  }));

/**
 * The knob, standing on the cut at y = 0 and reaching up into the
 * neighbour: a 4.5 mm neck and a 7 mm head, 8.2 mm tall, with 0.6 mm
 * fillets. Below y = 0 is a foot that overlaps its own piece, so the knob
 * always joins it cleanly.
 */
const TEMPLATE: Vec2[][] = (() => {
  const body = unite(
    regionOf(
      [
        [
          { x: -3.3, y: -1.5 },
          { x: 3.3, y: -1.5 },
          { x: 3.3, y: 0 },
          { x: 2.25, y: 1.2 },
          { x: 2.25, y: 4 },
          { x: -2.25, y: 4 },
          { x: -2.25, y: 1.2 },
          { x: -3.3, y: 0 },
        ],
      ],
      1e3,
    ),
    regionOf([circle(0, 4.7, 3.5)], 1e3),
  );
  return grow(grow(body, 0.6), -0.6).map(pointsOf);
})();

/** The knob's area past the cut, mm². */
const TEMPLATE_AREA = areaOf(
  overlap(regionOf(TEMPLATE, 1e3), rectRegion(-9, 0, 9, 20)),
);

const holesIn = (r: Region) =>
  polygonsOf(r).reduce((a, p) => a + p.holes.length, 0);

const SCALES = [1, 0.85, 0.7];
const POSITIONS = [0.5, 0.38, 0.62, 0.26, 0.74];

/**
 * Try to put a knob on chain `c` between A and B, biggest first, middle
 * first, either way round. It's kept only if the socket keeps a 2.5 mm
 * wall, the area moved is close to the knob's own, and both pieces stay
 * single, with no new hole and no new neck.
 */
export function tryKnob(
  A: CutPiece,
  B: CutPiece,
  c: Chain,
  rand: () => number,
): boolean {
  const len = c.len;
  const side0 = rand() < 0.5;
  const lean = (rand() - 0.5) * 2 * LEAN;
  for (const k of SCALES) {
    if (len < 9 * k) continue;
    for (const f of POSITIONS) {
      for (const sd of [side0, !side0]) {
        let at = 0;
        let m: Chain["s"][number] | null = null;
        const goal = f * len;
        for (const s of c.s) {
          at += s.l;
          if (at >= goal) {
            m = s;
            break;
          }
        }
        if (!m) continue;
        // The cut's direction near the knob, averaged over 3 mm each way
        let nx = 0;
        let ny = 0;
        for (const s of c.s) {
          if (Math.hypot(s.x - m.x, s.y - m.y) < 3 * k) {
            nx += s.nx * s.l;
            ny += s.ny * s.l;
          }
        }
        const nl = Math.hypot(nx, ny);
        if (nl < 1e-6) continue;
        nx /= nl;
        ny /= nl;
        const X = sd ? A : B;
        const Y = sd ? B : A;
        if (!sd) {
          nx = -nx;
          ny = -ny;
        }
        const mid = m;
        const K = regionOf(
          TEMPLATE.map((ring) =>
            ring.map((P) => {
              const p = { x: P.x + lean * Math.max(0, P.y), y: P.y };
              return {
                x: mid.x + (-ny * p.x + nx * p.y) * k,
                y: mid.y + (nx * p.x + ny * p.y) * k,
              };
            }),
          ),
          1e4,
        );
        const moved = overlap(K, Y.region);
        const a = areaOf(moved);
        if (
          a < 0.82 * TEMPLATE_AREA * k * k ||
          a > 1.25 * TEMPLATE_AREA * k * k
        ) {
          continue;
        }
        const both = unite(X.region, Y.region);
        if (areaOf(subtract(grow(moved, WALL), both)) > 0.02) continue;
        const rest = polygonsOf(subtract(Y.region, moved)).filter(
          (p) => areaOf(polyRegion(p)) > 0.5,
        );
        if (rest.length !== 1 || rest[0].holes.length !== holesIn(Y.region))
          continue;
        const yr = polyRegion(rest[0]);
        const x = polygonsOf(subtract(both, yr)).filter(
          (p) => areaOf(polyRegion(p)) > 0.05,
        );
        if (x.length !== 1 || x[0].holes.length !== holesIn(X.region)) continue;
        const xr = polyRegion(x[0]);
        if (
          lobes(yr, NECK).length !== 1 ||
          lobes(xr, Math.min(NECK, 4.2 * k)).length !== 1
        ) {
          continue;
        }
        setRegion(X, xr);
        setRegion(Y, yr);
        X.knobs++;
        Y.knobs++;
        X.mates.push(Y);
        Y.mates.push(X);
        return true;
      }
    }
  }
  return false;
}
