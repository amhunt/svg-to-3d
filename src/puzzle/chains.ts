// Who touches whom. Pieces never share vertices exactly (every boolean
// rounds a little), so a piece's neighbours are found by walking its
// outline and looking just outside it.

import {
  areaOf,
  boundsOf,
  grow,
  polygonsOf,
  polyRegion,
  type Region,
} from "../shared/clip.js";

/** Clipper units per mm, as in `shared/clip.ts`. */
export const U = 1e4;

/** A piece while it's being cut. */
export type CutPiece = {
  kind: "letter" | "bg";
  region: Region;
  box: [number, number, number, number];
  area: number;
  knobs: number;
  /** Pieces knobbed to this one. */
  mates: CutPiece[];
  /** Background areas given to a letter, shown in wood. */
  plain: Region[];
  /** Letter areas given to a background piece, shown in the letter color. */
  inked: Region[];
  /** A letter too small to be a piece of its own. */
  dot?: boolean;
  /** Settled: too big to merge away. */
  done?: boolean;
  id: number;
  /** After the inset. */
  fin: Region;
  /** Area the inset and the trim took beyond the clearance, mm². */
  lost: number;
};

export function boxOf(r: Region): [number, number, number, number] {
  let b: [number, number, number, number] = [
    Infinity,
    Infinity,
    -Infinity,
    -Infinity,
  ];
  for (const p of r) {
    const q = boundsOf(p);
    b = [
      Math.min(b[0], q[0]),
      Math.min(b[1], q[1]),
      Math.max(b[2], q[2]),
      Math.max(b[3], q[3]),
    ];
  }
  return b;
}

export const makePiece = (
  kind: CutPiece["kind"],
  region: Region,
): CutPiece => ({
  kind,
  region,
  box: boxOf(region),
  area: areaOf(region),
  knobs: 0,
  mates: [],
  plain: [],
  inked: [],
  id: -1,
  fin: [],
  lost: 0,
});

export const setRegion = (p: CutPiece, region: Region) => {
  p.region = region;
  p.box = boxOf(region);
  p.area = areaOf(region);
};

/** Even-odd: is the point (mm) inside the region? */
export function contains(r: Region, x: number, y: number): boolean {
  let c = false;
  x *= U;
  y *= U;
  for (const p of r) {
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const a = p[i];
      const b = p[j];
      if (
        a.y > y !== b.y > y &&
        x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x
      ) {
        c = !c;
      }
    }
  }
  return c;
}

/**
 * The parts left when the region is eroded by half of `width`: two or more
 * means a neck narrower than `width`, none means the whole piece is.
 * Specks under `min` mm² don't count.
 */
export const lobes = (r: Region, width: number, min = 0.5) =>
  polygonsOf(grow(r, -width / 2)).filter((p) => areaOf(polyRegion(p)) > min);

/** One sample of an outline, mm: where, which way is out, how long. */
export type Sample = {
  x: number;
  y: number;
  nx: number;
  ny: number;
  l: number;
};

/** A run of outline along one neighbour, or along the panel's edge (`o` null). */
export type Chain = { o: CutPiece | null; s: Sample[]; len: number };

/** Sample spacing along an outline, mm. */
const STEP = 0.8;
/** How far outside the outline to look for a neighbour, mm. */
const PROBE = 0.04;

/** A piece's outline split into runs, each along one neighbour. */
export function chainsOf(p: CutPiece, all: CutPiece[]): Chain[] {
  const out: Chain[] = [];
  const near = all.filter(
    (q) =>
      q !== p &&
      q.box[0] < p.box[2] + 0.1 &&
      q.box[2] > p.box[0] - 0.1 &&
      q.box[1] < p.box[3] + 0.1 &&
      q.box[3] > p.box[1] - 0.1,
  );
  for (const path of p.region) {
    const samples: Sample[] = [];
    for (let i = 0; i < path.length; i++) {
      const a = path[i];
      const b = path[(i + 1) % path.length];
      const dx = (b.x - a.x) / U;
      const dy = (b.y - a.y) / U;
      const l = Math.hypot(dx, dy);
      if (l < 1e-6) continue;
      const n = Math.max(1, Math.round(l / STEP));
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n;
        samples.push({
          x: a.x / U + dx * t,
          y: a.y / U + dy * t,
          nx: dy / l,
          ny: -dx / l,
          l: l / n,
        });
      }
    }
    let last: CutPiece | null = null;
    const runs: { o: CutPiece | null; s: Sample[] }[] = [];
    for (const s of samples) {
      const px = s.x + s.nx * PROBE;
      const py = s.y + s.ny * PROBE;
      let o: CutPiece | null = null;
      if (last && contains(last.region, px, py)) o = last;
      else {
        for (const q of near) {
          if (contains(q.region, px, py)) {
            o = q;
            break;
          }
        }
      }
      if (runs.length && runs[runs.length - 1].o === o)
        runs[runs.length - 1].s.push(s);
      else runs.push({ o, s: [s] });
      last = o;
    }
    // A run that wraps past where the path starts is one run
    if (runs.length > 1 && runs[0].o === runs[runs.length - 1].o) {
      const e = runs.pop()!;
      runs[0].s = [...e.s, ...runs[0].s];
    }
    for (const r of runs) {
      out.push({ o: r.o, s: r.s, len: r.s.reduce((a, b) => a + b.l, 0) });
    }
  }
  return out;
}

/** Each neighbour and how much outline the piece shares with it, longest first. */
export function neighbours(p: CutPiece, all: CutPiece[]): [CutPiece, number][] {
  const m = new Map<CutPiece, number>();
  for (const c of chainsOf(p, all)) {
    if (c.o) m.set(c.o, (m.get(c.o) ?? 0) + c.len);
  }
  return [...m].sort((a, b) => b[1] - a[1]);
}
