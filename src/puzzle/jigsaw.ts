// The jigsaw cutter. Letters are whole pieces; the background is cut into
// cells, cleaned up, knobbed together and checked, and the whole cut is
// tried again with another seed until every piece passes.

import {
  areaOf,
  boundsOf,
  grow,
  overlap,
  polygonsOf,
  polyRegion,
  regionOf,
  subtract,
  tidy,
  unite,
  type Region,
} from "../shared/clip.js";
import { random } from "../shared/random.js";
import { tileCells } from "./cells.js";
import {
  chainsOf,
  lobes,
  makePiece,
  neighbours,
  setRegion,
  type CutPiece,
} from "./chains.js";
import { NECK, tryKnob } from "./knob.js";

/** A piece under this share of `pieceSize²` is merged into a neighbour. */
const MIN_AREA = 0.4;
/** A merge may make a piece this many `pieceSize²`, then 3.4 if it must. */
const CAP = 2.4;
const CAP_MAX = 3.4;
/** A leftover under this (mm²) with nowhere to go joins a letter. */
const ISLAND = 50;
/** Attempts before giving up on a perfect cut. */
const ATTEMPTS = 10;
const GOLDEN = 0x9e3779b1;
/** A background chain this long needs a knob; shorter ones are drop-ins, mm. */
const LOCK_CHAIN = 6.3;

export type JigsawOptions = {
  seed: number;
  /** Rough size of a background piece, mm. Default 26. */
  pieceSize?: number;
  /** Total clearance between two pieces, mm. Default 0.2. */
  gap?: number;
};

/** What failed an attempt, piece by piece. */
export type CutFailures = {
  /** A piece with a background chain long enough to need a knob, and none. */
  unlocked: number;
  neck: number;
  hole: number;
  /** Too thin, gone, or lost too much to the trim. */
  thin: number;
};

export type JigsawCut = {
  pieces: CutPiece[];
  /** Attempts used, 1 to 10. */
  attempts: number;
  /** The failures of the cut returned; all 0 unless every attempt failed. */
  failures: CutFailures;
};

const rectHalf = (cx: number, cy: number, t: number): Region => {
  const c = Math.cos(t);
  const s = Math.sin(t);
  const M = 900;
  return regionOf(
    [
      [
        { x: cx - c * M, y: cy - s * M },
        { x: cx + c * M, y: cy + s * M },
        { x: cx + c * M - s * M, y: cy + s * M + c * M },
        { x: cx - c * M - s * M, y: cy - s * M + c * M },
      ],
    ],
    1e4,
  );
};

const slice = (r: Region, h: Region): Region[] =>
  [...polygonsOf(overlap(r, h)), ...polygonsOf(subtract(r, h))].map(polyRegion);

/** The region's parts, biggest first. */
const parts = (r: Region): Region[] =>
  polygonsOf(r)
    .map(polyRegion)
    .sort((a, b) => areaOf(b) - areaOf(a));

/** The region as one solid with no hole worth the name, or null. */
const single = (r: Region): Region | null => {
  const q = polygonsOf(r).filter((p) => areaOf(polyRegion(p)) > 0.02);
  return q.length === 1 && !q[0].holes.some((h) => areaOf([h]) > 0.02)
    ? polyRegion({ outline: q[0].outline, holes: [] })
    : null;
};

/** What a 2 mm opening keeps: tails and spurs narrower than that go. */
const opened = (r: Region) => grow(grow(r, -1), 1.5);

/** Pieces knobbed to each other, flood-filled into groups. */
function lockGroups(bg: CutPiece[], all: CutPiece[]): Map<CutPiece, number> {
  const group = new Map<CutPiece, number>();
  let n = 0;
  for (const p of bg) {
    if (group.has(p)) continue;
    const stack = [p];
    while (stack.length) {
      const x = stack.pop()!;
      if (group.has(x)) continue;
      group.set(x, n);
      stack.push(...x.mates.filter((m) => all.includes(m)));
    }
    n++;
  }
  return group;
}

const groupCount = (g: Map<CutPiece, number>) => new Set(g.values()).size;

function cutOnce(
  width: number,
  height: number,
  ink: Region,
  seed: number,
  size: number,
  gap: number,
): { pieces: CutPiece[]; failures: CutFailures; bad: number } {
  const rand = random(seed);
  const all: CutPiece[] = [];
  const remove = (p: CutPiece) => {
    const i = all.indexOf(p);
    if (i >= 0) all.splice(i, 1);
  };
  const bgOnly = () => all.filter((p) => p.kind === "bg");

  // 1. Letters whole, then the cells less the letters
  for (const p of polygonsOf(ink)) {
    const a = makePiece("letter", polyRegion(p));
    if (a.area < ISLAND) a.dot = true;
    all.push(a);
  }
  for (const c of tileCells(width, height, size, rand)) {
    for (const p of polygonsOf(subtract(c, ink))) {
      const r = polyRegion(p);
      if (areaOf(r) >= 0.02) all.push(makePiece("bg", r));
    }
  }
  const s2 = size ** 2;

  // 2. A piece round a hole (a counter, a letter in a cell) is sliced
  // through the hole's middle, at whichever of 12 angles leaves the
  // smallest part biggest
  for (let g = 0; g < 20; g++) {
    const p = all.find(
      (p) =>
        p.kind === "bg" &&
        p.region.length > 1 &&
        polygonsOf(p.region)[0].holes.length,
    );
    if (!p) break;
    const b = boundsOf(polygonsOf(p.region)[0].holes[0]);
    const cx = (b[0] + b[2]) / 2;
    const cy = (b[1] + b[3]) / 2;
    let best: { sc: number; q: Region[] } | null = null;
    for (let i = 0; i < 12; i++) {
      const q = slice(p.region, rectHalf(cx, cy, (i * Math.PI) / 12 + 0.05));
      const sc = Math.min(...q.map(areaOf)) / q.length;
      if (!best || sc > best.sc) best = { sc, q };
    }
    remove(p);
    for (const r of best!.q) if (areaOf(r) > 0.02) all.push(makePiece("bg", r));
  }

  // 3. Merge small pieces, smallest first; split at necks
  const small = (p: CutPiece) =>
    p.area < MIN_AREA * s2 || lobes(p.region, NECK).length === 0;
  const splitNeck = (q: CutPiece) => {
    const ls = lobes(q.region, NECK).sort(
      (a, b) => areaOf(polyRegion(a)) - areaOf(polyRegion(b)),
    );
    const near = overlap(q.region, grow(polyRegion(ls[0]), NECK / 2 + 0.02));
    const z = [...polygonsOf(near), ...polygonsOf(subtract(q.region, near))]
      .map(polyRegion)
      .filter((r) => areaOf(r) > 0.02);
    remove(q);
    for (const r of z) all.push(makePiece("bg", r));
  };
  for (let g = 0; g < 600; g++) {
    const p = all
      .filter((p) => p.kind === "bg" && !p.done && small(p))
      .sort((a, b) => a.area - b.area)[0];
    if (!p) {
      const q = all.find(
        (p) => p.kind === "bg" && lobes(p.region, NECK).length > 1,
      );
      if (!q) break;
      splitNeck(q);
      continue;
    }
    const nb = neighbours(p, all);
    const bg = nb.filter((x) => x[0].kind === "bg" && x[1] > 0.5);
    let ok: [CutPiece, Region] | null = null;
    for (const cap of [CAP * s2, CAP_MAX * s2]) {
      for (const [q] of bg) {
        if (q.area + p.area > cap) continue;
        const r = single(unite(p.region, q.region));
        if (!r) continue;
        if (lobes(r, NECK).length > Math.max(1, lobes(q.region, NECK).length))
          continue;
        ok = [q, r];
        break;
      }
      if (ok) break;
    }
    if (ok) {
      ok[0].done = false;
      setRegion(ok[0], ok[1]);
      remove(p);
      continue;
    }
    const n = lobes(p.region, NECK).length;
    if (n > 1) {
      splitNeck(p);
      continue;
    }
    if (p.area >= ISLAND && n === 1) {
      p.done = true;
      continue;
    }
    // Too small to be a piece and nowhere to merge: part of a letter, in wood
    const lt = nb.find((x) => x[0].kind === "letter");
    if (lt) {
      lt[0].plain.push(p.region);
      setRegion(lt[0], unite(lt[0].region, p.region));
      remove(p);
      continue;
    }
    p.done = true;
  }

  // 4. Slivers: what a 2 mm opening takes off a piece goes to the
  // background neighbour it lies along
  for (const p of bgOnly()) {
    const op = parts(overlap(p.region, opened(p.region)))[0];
    if (!op) continue;
    for (const r of parts(subtract(p.region, op))) {
      if (areaOf(r) < 1) continue;
      const t = makePiece("bg", r);
      const rest = single(subtract(p.region, r));
      if (!rest) continue;
      const nb = neighbours(
        t,
        all.filter((q) => q !== p),
      ).filter((x) => x[0].kind === "bg" && x[1] > 1);
      for (const [q] of nb) {
        const u = single(unite(q.region, r));
        if (!u || lobes(u, NECK).length > 1) continue;
        const spurs =
          areaOf(subtract(u, opened(u))) -
          areaOf(subtract(q.region, opened(q.region)));
        if (spurs > areaOf(r) * 0.5) continue;
        setRegion(q, u);
        setRegion(p, rest);
        break;
      }
    }
  }

  // 5. One knob per pair of background neighbours, on their longest chain
  let id = 0;
  for (const p of all) p.id = id++;
  for (const p of bgOnly()) {
    const later = neighbours(p, all)
      .map((x) => x[0])
      .filter((q) => q.kind === "bg" && q.id > p.id);
    for (const q of later) {
      const c = chainsOf(p, all)
        .filter((c) => c.o === q)
        .sort((a, b) => b.len - a.len)[0];
      if (c) tryKnob(p, q, c, rand);
    }
  }
  // A piece no knob would fit is merged into a neighbour
  for (const p of bgOnly().filter((p) => !p.knobs)) {
    for (const [q] of neighbours(p, all).filter((x) => x[0].kind === "bg")) {
      if (p.area + q.area > CAP_MAX * s2) continue;
      const r = single(unite(p.region, q.region));
      if (!r || lobes(r, NECK).length > 1) continue;
      setRegion(q, r);
      q.mates.push(...p.mates);
      remove(p);
      break;
    }
  }

  // 6. Lock separate groups together: a knob across, or failing that a merge
  for (let g = 0; g < 12; g++) {
    const bg = bgOnly();
    const group = lockGroups(bg, all);
    if (groupCount(group) < 2) break;
    let did = false;
    out: for (const p of bg) {
      const across = chainsOf(p, all)
        .filter((c) => c.o?.kind === "bg" && group.get(c.o) !== group.get(p))
        .sort((a, b) => b.len - a.len);
      for (const c of across) {
        if (tryKnob(p, c.o!, c, rand)) {
          did = true;
          break out;
        }
      }
    }
    if (!did) break;
  }
  for (let g = 0; g < 8; g++) {
    const bg = bgOnly();
    const group = lockGroups(bg, all);
    if (groupCount(group) < 2) break;
    let best: { a: number; p: CutPiece; q: CutPiece; r: Region } | null = null;
    for (const p of bg) {
      for (const [q, l] of neighbours(p, all)) {
        const a = p.area + q.area;
        if (
          q.kind !== "bg" ||
          l < 2 ||
          group.get(q) === group.get(p) ||
          a > CAP_MAX * s2 ||
          (best && a >= best.a)
        ) {
          continue;
        }
        const r = single(unite(p.region, q.region));
        if (!r || lobes(r, NECK).length !== 1) continue;
        best = { a, p, q, r };
      }
    }
    if (!best) break;
    const { p, q, r } = best;
    setRegion(q, r);
    q.knobs += p.knobs;
    for (const m of p.mates) {
      q.mates.push(m);
      m.mates.push(q);
    }
    remove(p);
  }

  // 7. A letter too small to be a piece (a full stop) joins the background
  // piece it shares most edge with, in its own color
  for (const d of all.filter((p) => p.dot)) {
    const h = neighbours(d, all).filter((x) => x[0].kind === "bg")[0];
    if (!h) continue;
    h[0].inked.push(d.region);
    setRegion(h[0], unite(h[0].region, d.region));
    remove(d);
  }

  // 8. Inset by half the gap, trim tails, and check every piece
  const failures: CutFailures = { unlocked: 0, neck: 0, hole: 0, thin: 0 };
  for (const p of all) {
    const g = grow(p.region, -gap / 2);
    const op = p.kind === "bg" ? overlap(g, grow(grow(g, -0.5), 0.8)) : g;
    const z = parts(op)[0];
    const t = z ? tidy(polygonsOf(z)[0]) : null;
    p.fin = t ? polyRegion(t) : [];
    p.lost = areaOf(g) - areaOf(p.fin);
    if (p.kind !== "bg") continue;
    if (p.lost > 4 || !t || !grow(p.fin, -2.5).length) failures.thin++;
    if (p.fin.length > 1) failures.hole++;
    if (lobes(p.fin, 2.4, 1).length > 1) failures.neck++;
    if (
      !p.knobs &&
      chainsOf(p, all).some((c) => c.o?.kind === "bg" && c.len >= LOCK_CHAIN)
    ) {
      failures.unlocked++;
    }
  }
  let i = 0;
  for (const p of all) p.id = i++;
  const bad = failures.unlocked + failures.neck + failures.hole + failures.thin;
  return { pieces: all, failures, bad };
}

/**
 * Cut a `width` × `height` panel round the letters in `ink` (each letter
 * one solid, holes and all). Pieces come back with their regions as cut
 * (`region`, tiling the panel) and as printed (`fin`, inset by `gap/2`).
 *
 * A cut that fails a check is tried again with the next seed, up to 10
 * times; if none passes, the best is returned with its failures.
 */
export function cutJigsaw(
  size: { width: number; height: number },
  ink: Region,
  o: JigsawOptions,
): JigsawCut {
  const pieceSize = o.pieceSize ?? 26;
  const gap = o.gap ?? 0.2;
  let best: {
    pieces: CutPiece[];
    failures: CutFailures;
    bad: number;
    attempts: number;
  } | null = null;
  for (let a = 0; a < ATTEMPTS; a++) {
    const seed = (o.seed + a * GOLDEN) >>> 0;
    const r = cutOnce(size.width, size.height, ink, seed, pieceSize, gap);
    if (!best || r.bad < best.bad) best = { ...r, attempts: a + 1 };
    if (r.bad === 0)
      return { pieces: r.pieces, failures: r.failures, attempts: a + 1 };
  }
  return { pieces: best!.pieces, failures: best!.failures, attempts: ATTEMPTS };
}
