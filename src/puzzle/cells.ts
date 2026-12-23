// The first cut of a jigsaw: Voronoi cells round jittered seeds, each
// shared edge bent into a gentle S, tiled over the panel with no gap and
// no overlap.

import type { Vec2 } from "../solids.js";
import {
  overlap,
  rectRegion,
  regionOf,
  subtract,
  type Region,
} from "../shared/clip.js";

/** How far a seed may stray from its grid point, as a share of a cell. */
const JITTER = 0.28;
/** How far an edge may bow, as a share of its length. */
const WAVE = 0.1;
/** Edges shorter than this stay straight, mm. */
const MIN_WAVE_EDGE = 4;
/** Points along one bent edge. */
const WAVE_STEPS = 12;

type Corner = Vec2 & { e: number };

/**
 * Cells of about `size` mm over a `width` × `height` panel. Seeds sit in
 * offset rows, so the cells start out roughly hexagonal; the jitter and
 * the bends take the grid out of them.
 */
export function voronoiCells(
  width: number,
  height: number,
  size: number,
  rand: () => number,
): Region[] {
  const W = width;
  const H = height;
  const nr = Math.max(2, Math.round(H / size));
  const rh = H / nr;
  const nc = Math.max(2, Math.round(W / size));
  const cw = W / nc;
  const seeds: Vec2[] = [];
  for (let r = 0; r < nr; r++) {
    const odd = r % 2 === 1;
    const n = odd ? nc + 1 : nc;
    for (let c = 0; c < n; c++) {
      // Odd rows have a seed on each side edge, pulled in a little
      const edge = odd && c === 0 ? cw * 0.2 : odd && c === nc ? -cw * 0.2 : 0;
      seeds.push({
        x: Math.min(
          W - 2,
          Math.max(
            2,
            (c + (odd ? 0 : 0.5)) * cw +
              edge +
              (rand() - 0.5) * 2 * JITTER * cw,
          ),
        ),
        y: (r + 0.5) * rh + (rand() - 0.5) * 2 * JITTER * rh,
      });
    }
  }
  // One bend per pair of seeds, so both cells along an edge bend it alike
  const wobble = seeds.map(() => seeds.map(() => 0));
  for (let i = 0; i < seeds.length; i++) {
    for (let j = i + 1; j < seeds.length; j++) {
      wobble[i][j] = (rand() - 0.5) * 2;
    }
  }

  return seeds.map((a, i) => {
    let P: Corner[] = [
      { x: 0, y: 0, e: -1 },
      { x: W, y: 0, e: -1 },
      { x: W, y: H, e: -1 },
      { x: 0, y: H, e: -1 },
    ];
    // Clip by the half-plane nearer `a` than each other seed; a corner
    // remembers which seed's edge starts there
    seeds.forEach((b, j) => {
      if (i === j) return;
      const nx = b.x - a.x;
      const ny = b.y - a.y;
      const d = (b.x * b.x + b.y * b.y - a.x * a.x - a.y * a.y) / 2;
      const f = (p: Vec2) => p.x * nx + p.y * ny - d;
      const Q: Corner[] = [];
      for (let k = 0; k < P.length; k++) {
        const p = P[k];
        const q = P[(k + 1) % P.length];
        const fp = f(p);
        const fq = f(q);
        if (fp <= 0) Q.push(p);
        if ((fp < 0 && fq > 0) || (fp > 0 && fq < 0)) {
          const t = fp / (fp - fq);
          Q.push({
            x: p.x + (q.x - p.x) * t,
            y: p.y + (q.y - p.y) * t,
            e: fp < 0 ? j : p.e,
          });
        }
      }
      P = Q;
    });
    const ring: Vec2[] = [];
    P.forEach((p, k) => {
      const q = P[(k + 1) % P.length];
      ring.push({ x: p.x, y: p.y });
      if (p.e < 0) return;
      const l = Math.hypot(q.x - p.x, q.y - p.y);
      if (l < MIN_WAVE_EDGE) return;
      // Walk the edge from the lower seed's side, so both cells draw the
      // same curve
      const lo = i < p.e;
      const A = lo ? p : q;
      const B = lo ? q : p;
      const w = wobble[Math.min(i, p.e)][Math.max(i, p.e)] * WAVE * l;
      const ux = (B.x - A.x) / l;
      const uy = (B.y - A.y) / l;
      const pts: Vec2[] = [];
      for (let m = 1; m < WAVE_STEPS; m++) {
        const t = m / WAVE_STEPS;
        const h =
          w * Math.sin(Math.PI * 2 * t) + w * 0.6 * Math.sin(Math.PI * t);
        pts.push({
          x: A.x + ux * l * t - uy * h,
          y: A.y + uy * l * t + ux * h,
        });
      }
      if (!lo) pts.reverse();
      ring.push(...pts);
    });
    return regionOf([ring], 1e4);
  });
}

/**
 * The cells clipped so they tile the panel exactly. Neighbouring bends can
 * cross near a corner, so each cell keeps only what the cells before it
 * left uncovered, and whatever is still uncovered at the end is a cell too.
 */
export function tileCells(
  width: number,
  height: number,
  size: number,
  rand: () => number,
): Region[] {
  let left = rectRegion(0, 0, width, height);
  const tiles = voronoiCells(width, height, size, rand).map((c) => {
    const r = overlap(c, left);
    left = subtract(left, c);
    return r;
  });
  if (left.length) tiles.push(left);
  return tiles;
}
