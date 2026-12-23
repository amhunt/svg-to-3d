// What 0.4.0 made, locked. Every one-line rectangular panel must come out of
// later versions exactly as it did then: the same starter design, brief,
// flat SVG, meshes, stats and pieces, to the last bit. The fixture holds
// hashes of each (and the prompts in full), made from the 0.4.0 build.
//
// To remake it, which should only ever happen on purpose:
//   GOLDEN_WRITE=1 node --test test/glassGolden.test.js

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

import {
  buildStainedGlass,
  layoutStainedGlass,
  stainedGlassPrompt,
  starterStainedGlass,
  STARTER_STYLES,
} from "../dist/stainedGlass/index.js";
import { font } from "./blockFont.js";

const FIXTURE = new URL("./fixtures/glass-0.4.0.json", import.meta.url);

const TEXTS = ["ILO", "LEO", "OIL EL", ""];
const SEEDS = [1, 2, 3];
const SHARDS = [2, 6, 10];
const NOTES = "a sun rising behind the letters";

const hash = (...parts) => {
  const h = createHash("sha256");
  for (const part of parts) {
    h.update(
      ArrayBuffer.isView(part)
        ? new Uint8Array(part.buffer, part.byteOffset, part.byteLength)
        : typeof part === "string"
          ? part
          : JSON.stringify(part),
    );
    h.update("\u0000");
  }
  return h.digest("hex").slice(0, 24);
};

/** The layout's 0.4.0 fields only, so fields added later don't count. */
const LAYOUT_KEYS = [
  "text",
  "size",
  "frameWidth",
  "leadWidth",
  "minFeature",
  "inner",
  "band",
  "letters",
  "palette",
  "shards",
  "targets",
  "missing",
  "warnings",
];

const layoutFor = (text, shards) =>
  layoutStainedGlass({ text, font, width: 200, shards });

function snapshot() {
  const layouts = {};
  const prompts = {};
  const systems = {};
  const builds = {};
  // The system message is long and shared, so it's kept once by its hash
  const message = ({ system, user }) => {
    const id = hash(system);
    systems[id] = system;
    return { system: id, user };
  };
  for (const text of TEXTS) {
    for (const shards of SHARDS) {
      const key = `${JSON.stringify(text)} shards ${shards}`;
      const layout = layoutFor(text, shards);
      layouts[key] = {
        layout: hash(LAYOUT_KEYS.map((k) => layout[k])),
        brief: hash(layout.brief),
      };
      prompts[key] = {
        plain: message(stainedGlassPrompt(layout.brief)),
        notes: message(stainedGlassPrompt(layout.brief, { notes: NOTES })),
      };
      for (const style of STARTER_STYLES) {
        for (const seed of SEEDS) {
          const design = starterStainedGlass(layout, { seed, style });
          const glass = buildStainedGlass(layout, design);
          builds[`${key} ${style} seed ${seed}`] = {
            starter: hash(design),
            svg: hash(glass.svg),
            meshes: glass.meshes.map((m) =>
              hash(
                m.name ?? "",
                m.color,
                [m.nonManifoldEdges, m.bevelFallbacks],
                m.vertices,
                m.triangles,
              ),
            ),
            size: glass.size,
            stats: hash(glass.stats),
            pieces: hash(glass.pieces),
            warnings: glass.warnings.map((w) => w.code),
          };
        }
      }
    }
  }
  return { layouts, prompts, systems, builds };
}

if (process.env.GOLDEN_WRITE) {
  writeFileSync(FIXTURE, JSON.stringify(snapshot(), null, 1) + "\n");
}

const golden = JSON.parse(readFileSync(FIXTURE, "utf8"));

test("golden: rectangles with one line come out as they did in 0.4.0", () => {
  const now = snapshot();
  assert.deepEqual(Object.keys(now.builds), Object.keys(golden.builds));
  for (const [key, want] of Object.entries(golden.layouts)) {
    assert.deepEqual(now.layouts[key], want, key);
  }
  for (const [key, want] of Object.entries(golden.builds)) {
    assert.deepEqual(now.builds[key], want, key);
  }
  for (const [key, want] of Object.entries(golden.prompts)) {
    const got = now.prompts[key];
    // A panel with a word keeps both messages byte for byte. From 0.5.0 on
    // a wordless panel gets its own system message, and with no notes its
    // own fallback theme, on purpose; its user message with notes is kept.
    const wordless = key.startsWith('""');
    for (const kind of ["plain", "notes"]) {
      if (wordless && kind === "plain") continue;
      assert.equal(got[kind].user, want[kind].user, `${key} ${kind}`);
      if (wordless) continue;
      assert.equal(
        now.systems[got[kind].system],
        golden.systems[want[kind].system],
        `${key} ${kind}`,
      );
    }
  }
});
