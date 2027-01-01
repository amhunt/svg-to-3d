// How different two colors look, so near-identical ones can share a filament.

/** CIELAB with a D65 white: `[L, a, b]`. */
export type Lab = [number, number, number];

const linear = (byte: number): number => {
  const c = byte / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

const EPSILON = (6 / 29) ** 3;
const KAPPA = 3 * (6 / 29) ** 2;
const curve = (t: number): number =>
  t > EPSILON ? Math.cbrt(t) : t / KAPPA + 4 / 29;

/** `#rrggbb` → CIELAB, with Lindbloom's sRGB matrix. */
export function hexToLab(hex: string): Lab {
  const rgb = parseInt(hex.slice(1), 16);
  const r = linear((rgb >> 16) & 0xff);
  const g = linear((rgb >> 8) & 0xff);
  const b = linear(rgb & 0xff);
  const x = curve((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047);
  const y = curve(0.2126729 * r + 0.7151522 * g + 0.072175 * b);
  const z = curve((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

const RAD = Math.PI / 180;
const POW7_25 = 25 ** 7;

/** In degrees, and 0 for a gray, which has no hue. */
const hueOf = (a: number, b: number): number => {
  if (a === 0 && b === 0) return 0;
  const h = Math.atan2(b, a) / RAD;
  return h < 0 ? h + 360 : h;
};

/**
 * CIEDE2000 (Sharma, Wu and Dalal, 2005). Under 1 can't be seen, 2 to 3 shows
 * side by side, 5 is plainly two colors, and black to white is 100.
 */
export function colorDifference([L1, a1, b1]: Lab, [L2, a2, b2]: Lab): number {
  const c7 = ((Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2) ** 7;
  const g = 0.5 * (1 - Math.sqrt(c7 / (c7 + POW7_25)));
  const c1 = Math.hypot((1 + g) * a1, b1);
  const c2 = Math.hypot((1 + g) * a2, b2);
  const h1 = hueOf((1 + g) * a1, b1);
  const h2 = hueOf((1 + g) * a2, b2);
  const gray = c1 * c2 === 0;

  let dh = gray ? 0 : h2 - h1;
  if (dh > 180) dh -= 360;
  else if (dh < -180) dh += 360;
  const dH = 2 * Math.sqrt(c1 * c2) * Math.sin((dh / 2) * RAD);

  const lMean = (L1 + L2) / 2;
  const cMean = (c1 + c2) / 2;
  let hMean = h1 + h2;
  if (!gray) {
    if (Math.abs(h1 - h2) <= 180) hMean /= 2;
    else hMean = hMean < 360 ? (hMean + 360) / 2 : (hMean - 360) / 2;
  }

  const t =
    1 -
    0.17 * Math.cos((hMean - 30) * RAD) +
    0.24 * Math.cos(2 * hMean * RAD) +
    0.32 * Math.cos((3 * hMean + 6) * RAD) -
    0.2 * Math.cos((4 * hMean - 63) * RAD);
  const twist = 30 * Math.exp(-(((hMean - 275) / 25) ** 2));
  const cMean7 = cMean ** 7;
  const rC = 2 * Math.sqrt(cMean7 / (cMean7 + POW7_25));
  const l50 = (lMean - 50) ** 2;
  const l = (L2 - L1) / (1 + (0.015 * l50) / Math.sqrt(20 + l50));
  const c = (c2 - c1) / (1 + 0.045 * cMean);
  const h = dH / (1 + 0.015 * cMean * t);
  return Math.sqrt(
    l * l + c * c + h * h - Math.sin(2 * twist * RAD) * rC * c * h,
  );
}
