import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import JSZip from "jszip";

import {
  exportObjectsToThreeMf,
  exportToThreeMf,
} from "../dist/threeMfExporter.js";
import { GOLDEN_CASES, goldenMeshes } from "./exportCases.js";

// What 0.5.0 wrote for the same meshes, file for file. exportToThreeMf
// now shares its writer with exportObjectsToThreeMf, and a file someone
// sliced last month has to come out the same today.
const golden = JSON.parse(
  readFileSync(
    new URL("./fixtures/threeMf-0.5.0.json", import.meta.url),
    "utf8",
  ),
);

const files = async (blob) => {
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const out = {};
  for (const name of Object.keys(zip.files).sort()) {
    if (!zip.files[name].dir) out[name] = await zip.files[name].async("string");
  }
  return out;
};

test("exportToThreeMf writes what 0.5.0 wrote, byte for byte", async () => {
  assert.equal(golden.length, GOLDEN_CASES.length);
  for (const [i, c] of GOLDEN_CASES.entries()) {
    const blob = await exportToThreeMf(
      goldenMeshes().slice(0, c.meshes),
      c.mode,
      c.options,
    );
    assert.deepEqual(
      await files(blob),
      golden[i].files,
      `${c.meshes} meshes as ${c.mode}`,
    );
  }
});

test("exportObjectsToThreeMf: named objects, given slots, placement", async () => {
  const [red, blue, yellow] = goldenMeshes();
  const blob = await exportObjectsToThreeMf(
    [
      {
        name: "Puzzle",
        parts: [
          { mesh: red, slot: 1, name: "Wood" },
          { mesh: blue, slot: 2, name: "Letters" },
        ],
      },
      {
        name: "Tray & lid",
        at: [120, -4.5],
        parts: [{ mesh: yellow, slot: 1 }],
      },
    ],
    { name: "hunt" },
  );
  const { "3D/3dmodel.model": model, "Metadata/model_settings.config": cfg } =
    await files(blob);
  // Color group 1, meshes 2-4, then one wrapper per object
  assert.match(
    model,
    /<object id="2" type="model" name="Wood" pid="1" pindex="0">/,
  );
  assert.match(
    model,
    /<object id="4" type="model" name="Dot &amp; &quot;tittle&quot; &lt;i&gt; #ffcc00"/,
  );
  assert.match(
    model,
    /<object id="5" type="model" name="Puzzle"><components><component objectid="2"\/><component objectid="3"\/><\/components><\/object>/,
  );
  assert.match(
    model,
    /<object id="6" type="model" name="Tray &amp; lid"><components><component objectid="4"\/>/,
  );
  assert.match(
    model,
    /<item objectid="5"\/><item objectid="6" transform="1 0 0 0 1 0 0 0 1 120 -4.5 0"\/>/,
  );
  assert.match(model, /<metadata name="Title">hunt<\/metadata>/);
  // Slots as given: two filaments for three meshes
  const extruders = [...cfg.matchAll(/key="extruder" value="(\d+)"/g)].map(
    (m) => m[1],
  );
  assert.deepEqual(extruders, ["1", "1", "2", "1", "1"]);
  assert.match(
    cfg,
    /<object id="6">\n {4}<metadata key="name" value="Tray &amp; lid"\/>/,
  );
});

test("exportObjectsToThreeMf refuses an empty object or a bad slot", async () => {
  const [red] = goldenMeshes();
  await assert.rejects(
    exportObjectsToThreeMf([{ name: "Empty", parts: [] }]),
    RangeError,
  );
  await assert.rejects(
    exportObjectsToThreeMf([{ name: "A", parts: [{ mesh: red, slot: 0 }] }]),
    RangeError,
  );
});
