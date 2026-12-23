// The brief a language model draws a stained-glass design from, and the two
// checks on what goes in and comes out. No imports on purpose: this file is
// what a server bundles to make the call, and it should cost a few KB.

/** `[x0, y0, x1, y1]` in millimetres, origin at the panel's top-left, y down. */
export type BriefBox = [number, number, number, number];

/**
 * The outline of a panel. `"rect"` is the default; `"round"` is a circle,
 * `"oval"` an ellipse, and `"arched"` has straight sides under a round top.
 */
export type PanelShape = "rect" | "round" | "oval" | "arched";

/** How many pieces to aim for; advice for the model, not a guarantee. */
export type StainedGlassTargets = {
  /** Glass pieces outside the word. */
  background: number;
  /** Cut lines across the background that get them there. */
  cuts: number;
  /** Pieces each letter is split into. */
  perLetter: number;
};

/**
 * Everything the model needs to know about one panel, as plain JSON. It's
 * `layout.brief` on the client and the request body on the server:
 * numbers, single characters and hex colors only, so nothing in it can
 * steer the model.
 */
export type StainedGlassBrief = {
  width: number;
  height: number;
  frameWidth: number;
  leadWidth: number;
  minFeature: number;
  /** The glass area inside the frame. */
  inner: BriefBox;
  /** The box around the word, or null for a panel with no text. */
  band: BriefBox | null;
  letters: { char: string; box: BriefBox }[];
  /** Glass colors as `#rrggbb`; the lead color isn't the model's to use. */
  glass: string[];
  targets: StainedGlassTargets;
  /** Where the letters' ink is: one string per row, `#` for ink. */
  map: { cell: number; rows: string[] } | null;
  /** Left out for a rectangle. */
  shape?: Exclude<PanelShape, "rect">;
  /** Each line of text, full band width, when there are two. */
  lines?: BriefBox[];
};

const BACKGROUND_TARGETS = [6, 9, 13, 18, 24, 31, 38, 46, 56, 68];
const PER_LETTER_TARGETS = [1, 1, 2, 2, 2, 3, 3, 3, 4, 4];

/**
 * Piece counts for a 1–10 density. 1 is a handful of big panes, 10 is a
 * mosaic; the sign this was modelled on sits at 7.
 */
export function stainedGlassTargets(shards: number): StainedGlassTargets {
  const i = Math.min(10, Math.max(1, Math.round(shards))) - 1;
  const background = BACKGROUND_TARGETS[i];
  return {
    background,
    cuts: Math.round(background / 4) + 1,
    perLetter: PER_LETTER_TARGETS[i],
  };
}

// The system message is built from parts, so a panel with a word and a
// panel with a picture share their format and their rules for glass. The
// word version joins back to exactly what it was before scenes existed.
const REPLY = `

Reply with one <svg> element only. No markdown, comments, <style>, <defs>, <text>, transform, gradients or opacity.

Format
- <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 W H">, in millimetres, at most one decimal.
- Three groups in this order: <g id="background">, <g id="band">, <g id="letters">.
- Paint: path, polygon, rect, circle or ellipse with fill set to a palette hex. Path commands M L C Q A Z, absolute. Later shapes cover earlier ones, so overlap generously instead of matching edges. Two touching shapes are two pieces of glass, even in the same color.
- Cut: <path fill="none" stroke="#000" d="..."/>, a line where glass is split. It splits only its own group.
- Every attribute value in double quotes.

Groups
`;

// A scene has no band, so it gets its own copy of the first rule
const ENDS_ON_BAND = `
- Every lead line ends on another lead line, the band, or the frame.`;
const ENDS_ON_FRAME = `
- Every lead line ends on another lead line or the frame.`;

const LINES = ` A cut never stops in the middle of glass: run it a little past the line it ends on, and no further.
- Lines meet in T-junctions. Avoid crossings, and never let more than three lines meet at a point.
- Pieces are compact and roughly convex: no slivers, no long thin tapers, nothing longer than three times its width, no hourglass shapes, no deep inside curves. Where lines meet at a sharp angle, add a line from the point.
- Pieces in one area are similar in size, and sizes change gradually.
- Keep lines simple: straight lines or one gentle curve each, no wiggles.`;

const WORD_SYSTEM = `You design leaded stained-glass panels as SVG. A program turns your drawing into glass and lead: it puts lead of the correct width along every edge where two shapes meet and along every cut line, and it adds the frame and the exact letter outlines. Never draw lead, outlines or letterforms.${REPLY}- background: first a rect covering the viewBox in the ground color, then the composition. The band hides what is under it, so lines may run behind it.
- band: one rect over the band box in one flat color that contrasts with the letters. No cuts.
- letters: one rect over the band box in the letter color. The program already leads each letter where its strokes join; add no cuts unless the theme asks for it.

How glass is designed (follow all of these)
- Build the background from the word outwards. Carry the band's edges or corners on to the frame, so the word sits in the structure instead of floating on it, then divide each area.${ENDS_ON_BAND}${LINES}
- Color: one ground color covers most of the background. Pick out about one piece in five in the other colors, spaced out, never two accent pieces side by side, and repeat them with a rhythm (both corners, both ends) rather than at random. Every palette color appears somewhere.
- Strongest contrast between the letters and the band; the background frames them and doesn't compete.

Compositions that work (choose one unless the theme says otherwise)
- Shards: the band's two ends carried to the top and bottom of the frame, a few long gentle curves across the background, and the large pieces between them divided by short cuts that end on those curves.
- Border: a strip of glass inside the frame, cut into equal lengths, a square jewel in each corner; the field between it and the band mitred from the band's corners to the strip's corners and divided symmetrically.
- Halo: one to three rings round the band (rounded rectangles), each cut by short rays square to the band, every other ring's rays shifted half a step; rays alternate a light color with the ground.
- A theme motif (a sun, a wave, leaves) goes behind the word in one or two large simple shapes, divided like everything else.

Example for a 100 x 40 panel, band x 18-82 y 11-29 (shards):
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40"><g id="background"><rect width="100" height="40" fill="#3c8dea"/><path d="M82 40 L82 24 C90 27 96 28 105 25 L105 45 Z" fill="#fdbc00"/><path d="M-5 -5 L18.5 -5 L18.5 1 L-5 14 Z" fill="#cd000e"/><path fill="none" stroke="#000" d="M18 -5 L18 45"/><path fill="none" stroke="#000" d="M82 -5 L82 45"/><path fill="none" stroke="#000" d="M-5 22 C4 20 10 24 18.5 21"/><path fill="none" stroke="#000" d="M40 -1 C42 4 44 8 44 11.5"/><path fill="none" stroke="#000" d="M60 -1 C58 4 57 8 58 11.5"/><path fill="none" stroke="#000" d="M50 28.5 C50 34 48 37 47 41"/><path fill="none" stroke="#000" d="M81.5 10 C90 11 96 14 105 12"/></g><g id="band"><rect x="18" y="11" width="64" height="18" fill="#fdbc00"/></g><g id="letters"><rect x="18" y="11" width="64" height="18" fill="#cd000e"/></g></svg>`;

const SCENE_SYSTEM = `You design leaded stained-glass panels as SVG. This panel has no words: it is a picture. A program turns your drawing into glass and lead: it puts lead of the correct width along every edge where two shapes meet and along every cut line, and it adds the frame. Never draw lead or outlines.${REPLY}- background: first a rect covering the viewBox in the ground color, then the picture.
- band and letters: leave both empty.

How glass is designed (follow all of these)
- Draw the theme as one large subject in 3 to 7 simple shapes, over a ground split into sky, land or rays. Keep it bold and flat, like a window seen from across a room: no small details, no faces, no text.
- Carry each edge of the subject on to the frame with a cut, so the subject sits in the structure instead of floating on it, then divide each area.${ENDS_ON_FRAME}${LINES}
- Color: the subject in the strongest colors, the ground in the quieter ones, and no two pieces of one color side by side where it can be helped. Every palette color appears somewhere.

Example for a 100 x 80 panel (theme: a sun over hills):
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 80"><g id="background"><rect width="100" height="80" fill="#3c8dea"/><circle cx="50" cy="46" r="18" fill="#fdbc00"/><path d="M-5 58 C20 48 36 50 50 57 C64 50 80 48 105 58 L105 85 L-5 85 Z" fill="#cd000e"/><path fill="none" stroke="#000" d="M50 29 L50 -5"/><path fill="none" stroke="#000" d="M38 33.5 L20 -5"/><path fill="none" stroke="#000" d="M62 33.5 L80 -5"/><path fill="none" stroke="#000" d="M33 41 L-5 30"/><path fill="none" stroke="#000" d="M67 41 L105 30"/><path fill="none" stroke="#000" d="M25 52.5 L20 85"/><path fill="none" stroke="#000" d="M75 52.5 L80 85"/><path fill="none" stroke="#000" d="M50 57 L50 85"/></g><g id="band"></g><g id="letters"></g></svg>`;

const n1 = (n: number) => String(Math.round(n * 10) / 10);
const span = (a: number, b: number) => `${n1(a)}-${n1(b)}`;

/** What `notes` may carry into the prompt: one line, no markup, capped. */
const tidyNotes = (notes: string | undefined): string =>
  (notes ?? "").replace(/[<>`]/g, "").replace(/\s+/g, " ").trim().slice(0, 200);

/**
 * The system and user messages for any chat model. Send them as they are;
 * the reply goes through `extractStainedGlassSvg` and then to
 * `buildStainedGlass`.
 *
 * A panel with no band gets a system message of its own, for a picture
 * with no words: there `notes` says what the picture is of, and without
 * them the model picks a simple subject from nature.
 *
 * `notes` is the one piece of free text ("a sun rising behind the letters").
 * It's trimmed to a line of 200 characters, but it is still someone's
 * words: moderate it the way you would any prompt.
 */
export function stainedGlassPrompt(
  brief: StainedGlassBrief,
  options: { notes?: string } = {},
): { system: string; user: string } {
  const lines: string[] = [];
  const [ix0, iy0, ix1, iy1] = brief.inner;
  lines.push(
    `Panel ${n1(brief.width)} x ${n1(brief.height)} mm. Glass area x ${span(ix0, ix1)}, y ${span(iy0, iy1)}.`,
  );
  if (brief.shape === "round" || brief.shape === "oval") {
    lines.push(
      `The panel is ${brief.shape === "round" ? "a circle" : "an ellipse"} filling the viewBox. Everything outside it is cut away, so run lines past the edge and keep the subject within the middle 70%.`,
    );
  } else if (brief.shape === "arched") {
    const rise = Math.min(brief.width / 2, brief.height / 2);
    lines.push(
      `The top is an arc: the sides are straight below y ${n1(rise)} and the peak is at x ${n1(brief.width / 2)}, y 0. The corners above the arc are cut away.`,
    );
  }
  if (brief.band) {
    const [bx0, by0, bx1, by1] = brief.band;
    lines.push(`Band x ${span(bx0, bx1)}, y ${span(by0, by1)}.`);
    if (brief.lines && brief.lines.length > 1) {
      const [a, b] = brief.lines;
      lines.push(
        `Two lines of text: y ${span(a[1], a[3])} and y ${span(b[1], b[3])}. The program leads between them.`,
      );
    }
    lines.push("Letters:");
    for (const letter of brief.letters) {
      const [x0, y0, x1, y1] = letter.box;
      lines.push(`${letter.char} x ${span(x0, x1)} y ${span(y0, y1)}`);
    }
    if (brief.map) {
      lines.push(
        `Letter map of the band, 1 character = ${n1(brief.map.cell)} mm, # = letter:`,
        ...brief.map.rows,
      );
    }
  } else {
    lines.push(
      'No word on this panel: leave the "band" and "letters" groups empty.',
    );
  }
  lines.push(
    `Lead is ${n1(brief.leadWidth)} mm wide and glass narrower than ${n1(brief.minFeature + brief.leadWidth)} mm is lost, so keep lines at least ${n1(3 * brief.leadWidth)} mm apart and meet edges at no less than 35 degrees.`,
    `Palette: ${brief.glass.join(" ")}`,
    brief.band
      ? `Colors: letters ${brief.glass[0]}, band ${brief.glass[1 % brief.glass.length]}, ground ${brief.glass[2 % brief.glass.length]}${brief.glass.length > 3 ? `, accents ${brief.glass.slice(3).join(" ")}` : ""}.`
      : `Colors: ground ${brief.glass[2 % brief.glass.length]}, the rest as accents.`,
    `Targets: about ${brief.targets.background} background pieces.`,
    `Theme: ${tidyNotes(options.notes) || (brief.band ? "none: pick a composition, no motif" : "none: pick one simple subject from nature")}`,
  );
  return {
    system: brief.band ? WORD_SYSTEM : SCENE_SYSTEM,
    user: lines.join("\n"),
  };
}

const HEX = /^#[0-9a-f]{6}$/;
/** More letters than this and it's a paragraph, not a sign */
const MAX_LETTERS = 64;

const num = (
  value: unknown,
  name: string,
  min: number,
  max: number,
): number => {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < min ||
    value > max
  ) {
    throw new TypeError(`brief.${name} must be a number from ${min} to ${max}`);
  }
  return value;
};

const box = (value: unknown, name: string): BriefBox => {
  if (!Array.isArray(value) || value.length !== 4) {
    throw new TypeError(`brief.${name} must be [x0, y0, x1, y1]`);
  }
  return value.map((v, i) =>
    num(v, `${name}[${i}]`, -10_000, 10_000),
  ) as BriefBox;
};

/**
 * Rebuild a brief from untrusted JSON, keeping only what the prompt uses.
 * Throws a `TypeError` naming the first field that isn't what it should be.
 * Anything `layoutStainedGlass` lays out passes, up to 64 letters on a
 * panel up to five metres across.
 * Run a request body through this before `stainedGlassPrompt`: afterwards
 * the brief holds numbers, hex colors and single printable characters, and
 * nothing else.
 */
export function parseStainedGlassBrief(value: unknown): StainedGlassBrief {
  if (!value || typeof value !== "object")
    throw new TypeError("brief must be an object");
  const v = value as Record<string, unknown>;

  if (!Array.isArray(v.letters) || v.letters.length > MAX_LETTERS) {
    throw new TypeError(
      `brief.letters must be a list of at most ${MAX_LETTERS} letters`,
    );
  }
  const letters = v.letters.map((raw, i) => {
    const letter = (raw ?? {}) as Record<string, unknown>;
    const char = letter.char;
    const chars = Array.from(
      typeof char === "string" || typeof char === "number" ? String(char) : "",
    );
    // Any one visible character: a sign may say R&D or ANDY'S, and a lone
    // character can't carry an instruction whatever it is. What's refused
    // is what can't be seen — whitespace, control characters, and the
    // zero-width and direction-switching ones that hide in \p{C}.
    if (chars.length !== 1 || /[\s\p{C}]/u.test(chars[0])) {
      throw new TypeError(
        `brief.letters[${i}].char must be one printable character`,
      );
    }
    return { char: chars[0], box: box(letter.box, `letters[${i}].box`) };
  });

  if (!Array.isArray(v.glass) || v.glass.length < 1 || v.glass.length > 12) {
    throw new TypeError("brief.glass must list 1 to 12 colors");
  }
  const glass = v.glass.map((c, i) => {
    const hex = String(c).toLowerCase();
    if (!HEX.test(hex))
      throw new TypeError(`brief.glass[${i}] must be #rrggbb`);
    return hex;
  });

  const targets = (v.targets ?? {}) as Record<string, unknown>;
  let map: StainedGlassBrief["map"] = null;
  if (v.map) {
    const m = v.map as Record<string, unknown>;
    if (!Array.isArray(m.rows) || m.rows.length > 24) {
      throw new TypeError("brief.map.rows must be at most 24 rows");
    }
    map = {
      cell: num(m.cell, "map.cell", 0.01, 1000),
      rows: m.rows.map((row, i) => {
        if (typeof row !== "string" || row.length > 160 || /[^#.]/.test(row)) {
          throw new TypeError(
            `brief.map.rows[${i}] must be up to 160 # and . characters`,
          );
        }
        return row;
      }),
    };
  }

  let shape: StainedGlassBrief["shape"];
  if (v.shape != null && v.shape !== "rect") {
    if (v.shape !== "round" && v.shape !== "oval" && v.shape !== "arched") {
      throw new TypeError("brief.shape must be rect, round, oval or arched");
    }
    shape = v.shape;
  }
  let lines: BriefBox[] | undefined;
  if (v.lines != null) {
    if (!Array.isArray(v.lines) || v.lines.length < 1 || v.lines.length > 2) {
      throw new TypeError("brief.lines must list 1 or 2 boxes");
    }
    lines = v.lines.map((line, i) => box(line, `lines[${i}]`));
  }

  const brief: StainedGlassBrief = {
    width: num(v.width, "width", 1, 5000),
    height: num(v.height, "height", 1, 5000),
    frameWidth: num(v.frameWidth, "frameWidth", 0.01, 500),
    leadWidth: num(v.leadWidth, "leadWidth", 0.01, 500),
    minFeature: num(v.minFeature, "minFeature", 0.01, 500),
    inner: box(v.inner, "inner"),
    band: v.band ? box(v.band, "band") : null,
    letters,
    glass,
    targets: {
      background: Math.round(
        num(targets.background, "targets.background", 1, 400),
      ),
      cuts: Math.round(num(targets.cuts, "targets.cuts", 0, 200)),
      perLetter: Math.round(num(targets.perLetter, "targets.perLetter", 1, 12)),
    },
    map,
  };
  if (shape) brief.shape = shape;
  // Lines of text belong to a band; a panel without one has no text to set
  if (lines && brief.band) brief.lines = lines;
  return brief;
}

/**
 * The first whole `<svg>…</svg>` in a model's reply, with any code fence or
 * chatter around it dropped. Null when there isn't one, or when it was cut
 * short.
 *
 * One pass over the text, a tag at a time, so a reply written to waste a
 * server's time can't: comments are stepped over, a tag ends at its `>`
 * outside any quotes, and "the <svg below" in passing is a mention, not a
 * tag. A reply with a draft and a second attempt gives the draft alone.
 */
export function extractStainedGlassSvg(reply: string): string | null {
  const next = /<!--|<(\/?)([a-zA-Z][\w:-]*)/g;
  /** Where each `<svg` still waiting for its `</svg>` began. */
  const open: number[] = [];
  let best: [number, number] | null = null;
  for (let m = next.exec(reply); m; m = next.exec(reply)) {
    if (m[0] === "<!--") {
      const end = reply.indexOf("-->", m.index + 4);
      if (end < 0) break;
      next.lastIndex = end + 3;
      continue;
    }
    // To the end of this tag: the first `>` that isn't inside quotes
    let at = m.index + m[0].length;
    let quote = "";
    let end = -1;
    for (; at < reply.length; at++) {
      const c = reply[at];
      if (quote) {
        if (c === quote) quote = "";
      } else if (c === '"' || c === "'") quote = c;
      else if (c === ">") {
        end = at;
        break;
      } else if (c === "<") break;
    }
    if (end < 0) {
      // Ran into another `<` first: this one was prose. Off the end of the
      // text: nothing after it can be a tag either.
      if (at >= reply.length) break;
      next.lastIndex = at;
      continue;
    }
    next.lastIndex = end + 1;
    if (m[2].toLowerCase() !== "svg") continue;
    if (!m[1]) {
      if (reply[end - 1] !== "/") open.push(m.index);
      continue;
    }
    const start = open.pop();
    if (start === undefined) continue;
    // Nothing left open: this is the first drawing, whole
    if (open.length === 0) return reply.slice(start, end + 1);
    // Something before it never closed ("here is the <svg> you wanted").
    // Keep the earliest finished one, and let one that encloses it win.
    if (!best || start < best[0]) best = [start, end + 1];
  }
  return best ? reply.slice(best[0], best[1]) : null;
}
