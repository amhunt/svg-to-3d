// The puzzle entry, run without a DOM. Every check on a cut is made here
// from the pieces alone, with plain region booleans, so a bug in the
// cutter's own checks can't hide a bad piece.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import opentype from "opentype.js";
import JSZip from "jszip";

import {
  buildPuzzle,
  exportObjectsToThreeMf,
  layoutPuzzle,
} from "../dist/puzzle/index.js";
import { cutJigsaw } from "../dist/puzzle/jigsaw.js";
import { setPuzzleText } from "../dist/puzzle/layout.js";
import { letterRegion } from "../dist/puzzle/letters.js";
import { contains } from "../dist/puzzle/chains.js";
import {
  areaOf,
  grow,
  overlap,
  polygonsOf,
  polyRegion,
  rectRegion,
  regionOf,
  subtract,
  unite,
} from "../dist/shared/clip.js";

const font = (name) => {
  const b = readFileSync(
    new URL(`./fixtures/fonts/${name}-Regular.ttf`, import.meta.url),
  );
  return opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
};
const RIGHTEOUS = font("Righteous");
const POPPINS = font("Poppins");

const U = 1e4;
const lobes = (r, width, min) =>
  polygonsOf(grow(r, -width / 2)).filter((p) => areaOf(polyRegion(p)) > min);
const boxOf = (r) => {
  let b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const path of r)
    for (const p of path)
      b = [
        Math.min(b[0], p.x / U),
        Math.min(b[1], p.y / U),
        Math.max(b[2], p.x / U),
        Math.max(b[3], p.y / U),
      ];
  return b;
};
const near = (a, b, by) =>
  a[0] < b[2] + by && b[0] < a[2] + by && a[1] < b[3] + by && b[1] < a[3] + by;
const shift = (r, dx, dy) =>
  r.map((path) =>
    path.map((p) => ({
      x: p.x + Math.round(dx * U),
      y: p.y + Math.round(dy * U),
    })),
  );

// One layout per case, shared by the tests that read it
const cache = new Map();
const jigsaw = (text, width, seed, f = RIGHTEOUS, extra = {}) => {
  const key = [
    text,
    width,
    seed,
    f === RIGHTEOUS,
    JSON.stringify(extra),
  ].join();
  if (!cache.has(key)) {
    cache.set(
      key,
      layoutPuzzle({ style: "jigsaw", text, font: f, width, seed, ...extra }),
    );
  }
  return cache.get(key);
};

const SETS = [
  ["HUNT", 200, RIGHTEOUS],
  ["Mia", 200, RIGHTEOUS],
  ["Andrew", 160, RIGHTEOUS],
  ["jiffy", 160, POPPINS],
];
// PUZZLE_SEEDS=20 for the full sweep; six keeps the suite quick
const SEEDS = Array.from(
  { length: Number(process.env.PUZZLE_SEEDS) || 6 },
  (_, i) => 40000 + i,
);

test("cells tile the panel before the inset", () => {
  // Seeds where neighbouring S-curves crossed, before cells were clipped
  for (const [text, width, f, seed] of [
    ["Christopher", 160, RIGHTEOUS, 40016],
    ["jiffy", 160, POPPINS, 40032],
    ["jiffy", 160, POPPINS, 40056],
    ["HUNT", 200, RIGHTEOUS, 7],
  ]) {
    const set = setPuzzleText({ style: "jigsaw", text, font: f, width });
    const ink = set.letters.reduce((a, l) => unite(a, letterRegion(l)), []);
    const { pieces } = cutJigsaw(set.size, ink, {
      seed,
      pieceSize: set.pieceSize,
      gap: 0.2,
    });
    const panel = set.size.width * set.size.height;
    const sum = pieces.reduce((a, p) => a + areaOf(p.region), 0);
    assert.ok(
      Math.abs(sum - panel) < 0.05,
      `${text} ${seed}: ${sum} of ${panel}`,
    );
    let overlapArea = 0;
    for (let i = 0; i < pieces.length; i++) {
      for (let j = i + 1; j < pieces.length; j++) {
        if (!near(pieces[i].box, pieces[j].box, 0.1)) continue;
        overlapArea += areaOf(overlap(pieces[i].region, pieces[j].region));
      }
    }
    assert.ok(
      overlapArea < 0.01,
      `${text} ${seed}: ${overlapArea} mm² overlap`,
    );
  }
});

test("every piece is whole, sturdy, clear of its neighbours and locked", () => {
  let pairs = 0;
  let slips = 0;
  for (const [text, width, f] of SETS) {
    for (const seed of SEEDS) {
      const l = jigsaw(text, width, seed, f);
      const label = `${text} ${width} seed ${seed}`;
      assert.ok(
        !l.warnings.some((w) => w.code === "cut-imperfect"),
        `${label} cut cleanly`,
      );
      const gap = l.clearance;
      for (const p of l.pieces) {
        const polys = polygonsOf(p.footprint);
        assert.equal(polys.length, 1, `${label} ${p.name} is one part`);
        assert.ok(
          grow(p.footprint, -0.01).every((path) =>
            path.every(
              (q) =>
                q.x >= 0 &&
                q.y >= 0 &&
                q.x <= l.size.width * U &&
                q.y <= l.size.height * U,
            ),
          ),
          `${label} ${p.name} is on the panel`,
        );
        if (p.kind !== "piece") continue;
        assert.equal(
          polys[0].holes.length,
          0,
          `${label} ${p.name} has no hole`,
        );
        assert.ok(
          lobes(p.footprint, 2.4, 1).length <= 1,
          `${label} ${p.name} has no neck`,
        );
        assert.ok(
          grow(p.footprint, -2.5).length > 0,
          `${label} ${p.name} isn't thin`,
        );
      }
      // Clearance: nothing comes closer than the gap, give or take tidying
      const boxes = l.pieces.map((p) => boxOf(p.footprint));
      for (let i = 0; i < l.pieces.length; i++) {
        const grown = grow(l.pieces[i].footprint, gap - 0.02);
        for (let j = i + 1; j < l.pieces.length; j++) {
          if (!near(boxes[i], boxes[j], 1)) continue;
          assert.ok(
            areaOf(overlap(grown, l.pieces[j].footprint)) < 1e-4,
            `${label} ${l.pieces[i].name} and ${l.pieces[j].name} keep the gap`,
          );
        }
      }
      // A background piece touching another along a real edge has a knob
      const reach = gap / 2 + 0.1;
      const bg = l.pieces.filter((p) => p.kind === "piece");
      const fat = new Map(bg.map((p) => [p, grow(p.footprint, reach)]));
      for (const p of bg.filter((p) => p.knobs === 0)) {
        for (const q of bg) {
          if (q === p || !near(boxOf(p.footprint), boxOf(q.footprint), 1))
            continue;
          const contact =
            areaOf(overlap(fat.get(p), fat.get(q))) / (2 * reach - gap);
          assert.ok(
            contact < 8,
            `${label} ${p.name} touches ${q.name} for ${contact} mm with no knob`,
          );
        }
      }
      // Interlock: a knobbed pair can't slide 1.5 mm apart in any of 32 ways
      for (const a of l.pieces) {
        for (const id of a.mates) {
          if (id < a.id) continue;
          const b = l.pieces[id];
          pairs++;
          for (let k = 0; k < 32; k++) {
            const t = (k * Math.PI) / 16;
            const moved = shift(
              b.footprint,
              1.5 * Math.cos(t),
              1.5 * Math.sin(t),
            );
            if (areaOf(overlap(a.footprint, moved)) < 0.02) {
              slips++;
              break;
            }
          }
        }
      }
    }
  }
  assert.ok(pairs > 200, `${pairs} knobbed pairs checked`);
  assert.ok(
    slips / pairs <= 0.01,
    `${slips} of ${pairs} knobbed pairs slide apart`,
  );
});

test("every character is one piece: dots bridged, small holes filled", () => {
  const l = jigsaw("Bië", 200, 3);
  const letters = l.pieces.filter((p) => p.kind === "letter");
  assert.deepEqual(
    letters.map((p) => p.name),
    ["B", "i", "ë"],
  );
  for (const p of letters) {
    assert.equal(polygonsOf(p.footprint).length, 1, `${p.name} is one piece`);
  }
  const [B, i, e] = letters;
  assert.equal(
    polygonsOf(B.footprint)[0].holes.length,
    2,
    "B keeps both counters",
  );
  assert.ok(areaOf(i.plain) > 1, "the i's bridge is in the wood color");
  assert.ok(areaOf(e.plain) > 1, "so are the ë's");
  assert.ok(l.warnings.some((w) => w.code === "joined-part"));

  // Each letter is its solid less its counters, inset by half the gap,
  // plus what was merged into it
  const set = setPuzzleText({
    style: "jigsaw",
    text: "Bië",
    font: RIGHTEOUS,
    width: 200,
  });
  for (const [k, letter] of set.letters.entries()) {
    const want = grow(letterRegion(letter), -l.clearance / 2);
    assert.ok(
      areaOf(subtract(want, letters[k].footprint)) < 0.5,
      `${letter.char} lost nothing`,
    );
  }

  // A small e: its counter is under 8 mm across, so it's filled with wood
  const small = jigsaw("Hello", 160, 1);
  const smallE = small.pieces.find((p) => p.name === "e");
  assert.equal(polygonsOf(smallE.footprint)[0].holes.length, 0);
  assert.ok(areaOf(smallE.plain) > 5);
  assert.ok(small.warnings.some((w) => w.code === "filled-counter"));
});

test("a full stop too small to be a piece is printed on one, with a warning", () => {
  const l = jigsaw("A.J.", 100, 1);
  assert.deepEqual(
    l.pieces.filter((p) => p.kind === "letter").map((p) => p.name),
    ["A", "J"],
  );
  const w = l.warnings.find((x) => x.code === "merged-mark");
  assert.ok(w, "merged-mark is reported");
  assert.match(w.message, /^"\." is too small to cut as a piece/);
  // The tray style keeps every mark its own piece
  const t = layoutPuzzle({
    style: "tray",
    text: "A.J.",
    font: RIGHTEOUS,
    width: 100,
  });
  assert.deepEqual(
    t.pieces.map((p) => p.name),
    ["A", ".", "J", "."],
  );
  assert.ok(!t.warnings.some((x) => x.code === "merged-mark"));
});

test("small text is cut down to 12 mm letters, and refused below", () => {
  const l = jigsaw("ELIZABETH", 160, 40000);
  assert.ok(!l.warnings.some((w) => w.code === "cut-imperfect"));
  assert.ok(Math.min(...l.letters.map((x) => x.box.height)) >= 12);
  assert.throws(
    () =>
      layoutPuzzle({
        style: "jigsaw",
        text: "Christopher Robin",
        font: RIGHTEOUS,
        width: 120,
      }),
    (e) =>
      e instanceof RangeError &&
      /at least 12/.test(e.message) &&
      /tray style/.test(e.message),
  );
  // The tray style has the same floor, but its narrower margin leaves
  // room for bigger letters at the same width
  assert.throws(
    () =>
      layoutPuzzle({
        style: "jigsaw",
        text: "ELIZABETH",
        font: RIGHTEOUS,
        width: 140,
      }),
    RangeError,
  );
  const tray = layoutPuzzle({
    style: "tray",
    text: "ELIZABETH",
    font: RIGHTEOUS,
    width: 140,
  });
  assert.ok(Math.min(...tray.letters.map((x) => x.box.height)) >= 12);
  assert.throws(
    () =>
      layoutPuzzle({
        style: "tray",
        text: "ELIZABETH",
        font: RIGHTEOUS,
        width: 120,
      }),
    (e) => e instanceof RangeError && /at least 12/.test(e.message),
  );
  // So many letters that the gaps alone fill the width
  assert.throws(
    () =>
      layoutPuzzle({
        style: "jigsaw",
        text: "MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM",
        font: RIGHTEOUS,
        width: 80,
      }),
    (e) =>
      e instanceof RangeError &&
      /no room for 40 letters/.test(e.message) &&
      !/0 mm tall/.test(e.message),
  );
  // A single tall letter is capped at 0.45 × the width
  const I = layoutPuzzle({
    style: "jigsaw",
    text: "I",
    font: RIGHTEOUS,
    width: 200,
  });
  assert.ok(I.letters[0].box.height <= 90 + 1e-6);
});

test("a pocket behind a narrow throat is a drop-in, with no knob", () => {
  const circle = (r) =>
    Array.from({ length: 90 }, (_, i) => ({
      x: 60 + r * Math.cos((i * Math.PI) / 45),
      y: 40 + r * Math.sin((i * Math.PI) / 45),
    }));
  // A thick ring with a 2.4 mm slot in its side
  const ink = subtract(
    subtract(regionOf([circle(22)], 1e4), regionOf([circle(11)], 1e4)),
    rectRegion(60, 38.8, 90, 41.2),
  );
  for (const seed of [1, 2, 3]) {
    const cut = cutJigsaw({ width: 120, height: 80 }, ink, { seed });
    assert.deepEqual(cut.failures, { unlocked: 0, neck: 0, hole: 0, thin: 0 });
    const pocket = cut.pieces.find((p) => contains(p.region, 60, 40));
    assert.equal(pocket.kind, "bg");
    assert.equal(pocket.knobs, 0, "a drop-in needs no knob");
  }
});

test("the same seed cuts the same puzzle", () => {
  const a = layoutPuzzle({
    style: "jigsaw",
    text: "HUNT",
    font: RIGHTEOUS,
    width: 200,
    seed: 40000,
  });
  const b = jigsaw("HUNT", 200, 40000);
  assert.deepEqual(a.pieces, b.pieces);
  const c = jigsaw("HUNT", 200, 40001);
  assert.notDeepEqual(
    a.pieces.map((p) => p.footprint),
    c.pieces.map((p) => p.footprint),
  );
});

/** Signed volume by the divergence theorem: positive when faces point out. */
const volume = (mesh) => {
  const v = mesh.vertices;
  const t = mesh.triangles;
  let six = 0;
  for (let i = 0; i < t.length; i += 3) {
    const [a, b, c] = [t[i] * 3, t[i + 1] * 3, t[i + 2] * 3];
    six +=
      v[a] * (v[b + 1] * v[c + 2] - v[b + 2] * v[c + 1]) -
      v[a + 1] * (v[b] * v[c + 2] - v[b + 2] * v[c]) +
      v[a + 2] * (v[b] * v[c + 1] - v[b + 1] * v[c]);
  }
  return six / 6;
};
const heights = (mesh) => {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 1; i < mesh.vertices.length; i += 3) {
    lo = Math.min(lo, mesh.vertices[i]);
    hi = Math.max(hi, mesh.vertices[i]);
  }
  return [lo, hi];
};
const partOf = (puzzle, object, name) =>
  puzzle.objects
    .find((o) => o.name === object)
    .parts.find((p) => p.name === name);

test("both color modes: watertight, same split, same volume", () => {
  const l = jigsaw("HUNT", 200, 40000);
  const face = buildPuzzle(l);
  const solid = buildPuzzle(l, { colorMode: "solid" });
  for (const p of [face, solid]) {
    assert.deepEqual(
      p.objects.map((o) => [o.name, o.parts.map((x) => [x.name, x.slot])]),
      [
        [
          "Puzzle",
          [
            ["Wood", 1],
            ["Letters", 2],
          ],
        ],
        [
          "Tray",
          [
            ["Floor", 1],
            ["Frame", 1],
          ],
        ],
      ],
    );
    for (const o of p.objects) {
      for (const x of o.parts) {
        assert.equal(
          x.mesh.nonManifoldEdges,
          0,
          `${o.name} ${x.name} is watertight`,
        );
        assert.ok(volume(x.mesh) > 0, `${o.name} ${x.name} faces out`);
      }
    }
    assert.equal(p.pieceCount, l.pieces.length);
  }
  const area = l.pieces.reduce((a, p) => a + areaOf(p.footprint), 0);
  const ink = l.pieces.reduce(
    (a, p) => a + areaOf(subtract(p.footprint, p.plain)),
    0,
  );
  // Face: lettering only in the top 0.6 mm
  const faceInk = partOf(face, "Puzzle", "Letters").mesh;
  assert.deepEqual(
    heights(faceInk).map((h) => +h.toFixed(4)),
    [3.4, 4],
  );
  assert.ok(Math.abs(volume(faceInk) - ink * 0.6) / (ink * 0.6) < 0.002);
  // Solid: the full height, the same split
  const solidInk = partOf(solid, "Puzzle", "Letters").mesh;
  assert.deepEqual(
    heights(solidInk).map((h) => +h.toFixed(4)),
    [0, 4],
  );
  assert.ok(Math.abs(volume(solidInk) - ink * 4) / (ink * 4) < 0.002);
  for (const p of [face, solid]) {
    const total =
      volume(partOf(p, "Puzzle", "Wood").mesh) +
      volume(partOf(p, "Puzzle", "Letters").mesh);
    assert.ok(
      Math.abs(total - area * 4) / (area * 4) < 0.002,
      "the pieces' volume",
    );
  }
  // The frame stands 3 mm over a 1.6 mm floor; the well clears the panel by 0.4
  assert.deepEqual(
    heights(partOf(face, "Tray", "Frame").mesh).map((h) => +h.toFixed(4)),
    [1.6, 4.6],
  );
  assert.ok(Math.abs(face.traySize.width - (200 + 2 * 6.4)) < 0.01);
  // Puzzle and tray side by side, not on top of each other
  assert.notDeepEqual(face.objects[0].at, face.objects[1].at);
  assert.match(
    face.svg,
    /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="-6.4 -6.4 212.8 /,
  );
});

test("the tray style: one piece per letter, in watertight wells with posts", () => {
  const l = layoutPuzzle({
    style: "tray",
    text: "BOB",
    font: RIGHTEOUS,
    width: 160,
  });
  assert.deepEqual(
    l.pieces.map((p) => p.name),
    ["B", "O", "B"],
  );
  // B, O, B: five counters, so five posts stand in the wells
  const rim = subtract(l.board, l.wells);
  assert.equal(polygonsOf(rim).length, 6);
  for (const p of l.pieces) {
    // 0.3 mm round a letter in its well: half the clearance and 0.2 more
    assert.ok(
      areaOf(
        subtract(grow(p.footprint, l.clearance / 2 + 0.2 - 0.02), l.wells),
      ) < 1e-4,
      `${p.name} sits in its well with room to spare`,
    );
    assert.ok(
      areaOf(overlap(grow(p.footprint, 0.35), rim)) > 0,
      `${p.name} isn't loose`,
    );
  }
  for (const colorMode of ["face", "solid"]) {
    const t = buildPuzzle(l, { colorMode, colors: { tray: "#2e9e6b" } });
    const wells = partOf(t, "Tray", "Wells");
    // Solid letters leave nothing in the wood color, so it takes no slot
    const slots = colorMode === "face" ? 3 : 2;
    assert.equal(wells.slot, slots, "the tray's own color gets its own slot");
    assert.deepEqual(
      t.meshes.map((m) => m.color),
      t.objects
        .flatMap((o) => o.parts)
        .sort((a, b) => a.slot - b.slot)
        .map((part) => part.mesh.color)
        .filter((color, i, all) => all.indexOf(color) === i),
      "the preview's meshes come in slot order",
    );
    assert.deepEqual(
      heights(wells.mesh).map((h) => +h.toFixed(4)),
      [1.6, 5.6],
    );
    for (const o of t.objects) {
      for (const x of o.parts)
        assert.equal(x.mesh.nonManifoldEdges, 0, `${o.name} ${x.name}`);
    }
    const tops = t.objects[0].parts.flatMap((x) => heights(x.mesh));
    assert.deepEqual(
      [Math.min(...tops), +Math.max(...tops).toFixed(4)],
      [0, 10],
    );
  }
  assert.throws(() => buildPuzzle(l, { thickness: 4 }), RangeError);
});

test("dots, accents and close strokes still mesh watertight", () => {
  // Each of these once left zero-width slivers in the lettering or the wells
  for (const [text, width, f] of [
    ["Zoë", 160, RIGHTEOUS],
    ["Olivia", 200, RIGHTEOUS],
    ["i:j;", 160, RIGHTEOUS],
    ["Sam", 160, POPPINS],
  ]) {
    for (const style of ["jigsaw", "tray"]) {
      const l =
        style === "jigsaw"
          ? jigsaw(text, width, 3, f)
          : layoutPuzzle({ style, text, font: f, width });
      for (const colorMode of ["face", "solid"]) {
        const p = buildPuzzle(l, { colorMode });
        for (const o of p.objects) {
          for (const x of o.parts) {
            assert.equal(
              x.mesh.nonManifoldEdges,
              0,
              `${text} ${style} ${colorMode}: ${o.name} ${x.name}`,
            );
            assert.ok(volume(x.mesh) > 0, `${text} ${o.name} ${x.name}`);
          }
        }
      }
    }
  }
});

test("the 3MF: two objects, two filaments", async () => {
  const p = buildPuzzle(jigsaw("HUNT", 200, 40000));
  const blob = await exportObjectsToThreeMf(p.objects, { name: "hunt" });
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const model = await zip.file("3D/3dmodel.model").async("string");
  const cfg = await zip.file("Metadata/model_settings.config").async("string");
  assert.equal(
    [...model.matchAll(/<item objectid="\d+" transform=/g)].length,
    2,
  );
  assert.deepEqual(
    [...cfg.matchAll(/key="extruder" value="(\d+)"/g)].map((m) => m[1]),
    ["1", "1", "2", "1", "1", "1"],
  );
});

test(
  "./puzzle loads neither three nor a DOM",
  // npm test runs this file once with a DOM registered and once without
  { skip: typeof globalThis.document !== "undefined" && "a DOM is registered" },
  () => {
    const seen = new Set();
    const walk = (url) => {
      if (seen.has(url.href)) return;
      seen.add(url.href);
      const src = readFileSync(url, "utf8");
      for (const [, spec] of src.matchAll(
        /(?:^|\n)(?:import|export)[^;]*?from\s+"([^"]+)"/g,
      )) {
        assert.ok(
          !/^three(\/|$)/.test(spec),
          `${url.pathname} imports ${spec}`,
        );
        if (spec.startsWith(".")) walk(new URL(spec, url));
      }
    };
    walk(new URL("../dist/puzzle/index.js", import.meta.url));
    assert.ok(seen.size > 5);
  },
);
