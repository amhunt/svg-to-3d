// Closed rings of points in millimetres: the small measurements every
// outline needs, kept in one place.

import type { Vec2 } from "../solids.js";

/** Nonzero winding test, the rule font outlines are filled by. */
export const insideRings = (x: number, y: number, rings: Vec2[][]): boolean => {
  let winding = 0;
  for (const ring of rings) {
    for (let i = 0, n = ring.length; i < n; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % n];
      if (a.y <= y === b.y <= y) continue;
      const cross = (b.x - a.x) * (y - a.y) - (x - a.x) * (b.y - a.y);
      if (b.y > a.y ? cross > 0 : cross < 0) winding += b.y > a.y ? 1 : -1;
    }
  }
  return winding !== 0;
};

/** Shoelace area; positive for a ring drawn clockwise on screen (y down). */
export const ringArea = (ring: Vec2[]): number => {
  let a = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % n];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
};

export const ringLength = (ring: Vec2[]): number => {
  let len = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % n];
    len += Math.hypot(q.x - p.x, q.y - p.y);
  }
  return len;
};

/** `[x0, y0, x1, y1]` round every point of every ring. */
export const boundsOfRings = (
  rings: Vec2[][],
): [number, number, number, number] => {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const ring of rings) {
    for (const p of ring) {
      if (p.x < x0) x0 = p.x;
      if (p.y < y0) y0 = p.y;
      if (p.x > x1) x1 = p.x;
      if (p.y > y1) y1 = p.y;
    }
  }
  return [x0, y0, x1, y1];
};

/** The stroke width of anything long and thin: twice its area over its perimeter. */
export const strokeWidthOf = (rings: Vec2[][]): number => {
  const area = Math.abs(rings.reduce((sum, r) => sum + ringArea(r), 0));
  const perimeter = rings.reduce((sum, r) => sum + ringLength(r), 0);
  return perimeter > 0 ? (2 * area) / perimeter : 0;
};

/**
 * The same ring drawn clockwise on screen and starting where it crosses
 * x = `cx` at the top, so walking it by arc length goes round from the top
 * middle the way a clock does.
 */
export function ringFromTop(ring: Vec2[], cx: number): Vec2[] {
  const r = ringArea(ring) < 0 ? [...ring].reverse() : [...ring];
  const n = r.length;
  let best = -1;
  let bestY = Infinity;
  let at: Vec2 = r[0];
  for (let i = 0; i < n; i++) {
    const a = r[i];
    const b = r[(i + 1) % n];
    if (a.x <= cx === b.x <= cx && a.x !== cx) continue;
    const t = b.x === a.x ? 0 : (cx - a.x) / (b.x - a.x);
    const y = a.y + (b.y - a.y) * t;
    if (y < bestY) {
      bestY = y;
      best = i;
      at = { x: cx, y };
    }
  }
  if (best < 0) return r;
  return [at, ...r.slice(best + 1), ...r.slice(0, best + 1)];
}

/** A point `u` of the way round a ring by arc length, wrapping either way. */
export function alongRing(ring: Vec2[], length: number, u: number): Vec2 {
  let t = (((u * length) % length) + length) % length;
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    if (t <= d) {
      const k = d > 0 ? t / d : 0;
      return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
    }
    t -= d;
  }
  return ring[0];
}

/** The nearest point to `p` on a closed ring's edges. */
export function nearestOnRing(ring: Vec2[], p: Vec2): Vec2 {
  let best = ring[0];
  let bestD = Infinity;
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const t =
      l2 > 0
        ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2))
        : 0;
    const q = { x: a.x + dx * t, y: a.y + dy * t };
    const d = (q.x - p.x) ** 2 + (q.y - p.y) ** 2;
    if (d < bestD) {
      bestD = d;
      best = q;
    }
  }
  return best;
}

/** How far `p` is from a closed ring's edges. */
export const distanceToRing = (ring: Vec2[], p: Vec2): number => {
  const q = nearestOnRing(ring, p);
  return Math.hypot(q.x - p.x, q.y - p.y);
};

/** The two closest corners of two paths, one from each. */
export const closestPair = (a: Vec2[], b: Vec2[]): [Vec2, Vec2] => {
  let best = Infinity;
  let pair: [Vec2, Vec2] = [a[0], b[0]];
  for (const p of a) {
    for (const q of b) {
      const d = (p.x - q.x) ** 2 + (p.y - q.y) ** 2;
      if (d < best) {
        best = d;
        pair = [p, q];
      }
    }
  }
  return pair;
};

/**
 * A closed ring with a point at least every `step` mm, so the corners of
 * two outlines can stand in for their nearest points.
 */
export function resampleRing(ring: Vec2[], step: number): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    const k = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
    for (let j = 0; j < k; j++) {
      out.push({
        x: a.x + ((b.x - a.x) * j) / k,
        y: a.y + ((b.y - a.y) * j) / k,
      });
    }
  }
  return out;
}
