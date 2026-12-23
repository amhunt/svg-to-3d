import JSZip from "jszip";

import type { ColorMesh } from "./svgProcessor.js";

export type GroupingMode = "objects" | "parts";

export type ExportOptions = {
  /** Model name shown in the slicer's object list. */
  name?: string;
  /** Gap between objects on the plate in `"objects"` mode, in mm. */
  gap?: number;
};

const CORE_NS = "http://schemas.microsoft.com/3dmanufacturing/core/2015/02";
const MATERIAL_NS =
  "http://schemas.microsoft.com/3dmanufacturing/material/2015/02";

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
  <Default Extension="config" ContentType="text/xml"/>
</Types>`;

const RELS = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`;

function escapeXml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function fmt(n: number): string {
  if (!Number.isFinite(n)) return "0";
  // Six decimals is plenty for FDM and keeps the file small.
  const s = Number(n.toFixed(6)).toString();
  return s === "-0" ? "0" : s;
}

/** `#rrggbb` → the `#RRGGBBAA` a 3MF color group wants. */
function colorAttr(color: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color.trim());
  return `#${(m ? m[1] : "808080").toUpperCase()}FF`;
}

/** Part names as the slicer's object list shows them. */
function partName(mesh: ColorMesh, index: number): string {
  return mesh.name
    ? `${mesh.name} ${mesh.color}`
    : `${index + 1} ${mesh.color}`;
}

/**
 * Meshes are built Y-up (the art in XZ, the way three.js likes it). 3MF
 * puts the build plate in XY with Z up, so rotate +90° about X: (x, y, z)
 * → (x, -z, y). A rotation keeps the winding, so the triangles pass through
 * untouched and every face still points out.
 */
function meshXml(mesh: ColorMesh): string {
  const v = mesh.vertices;
  const t = mesh.triangles;
  const verts: string[] = [];
  for (let i = 0; i < v.length; i += 3) {
    verts.push(
      `<vertex x="${fmt(v[i])}" y="${fmt(-v[i + 2])}" z="${fmt(v[i + 1])}"/>`,
    );
  }
  const tris: string[] = [];
  for (let i = 0; i < t.length; i += 3) {
    tris.push(`<triangle v1="${t[i]}" v2="${t[i + 1]}" v3="${t[i + 2]}"/>`);
  }
  return `<mesh><vertices>${verts.join("")}</vertices><triangles>${tris.join("")}</triangles></mesh>`;
}

/** Plate-space bounds (3MF x/y) of a mesh. */
function footprint(mesh: ColorMesh): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
} {
  const v = mesh.vertices;
  const f = {
    minX: Infinity,
    maxX: -Infinity,
    minY: Infinity,
    maxY: -Infinity,
  };
  for (let i = 0; i < v.length; i += 3) {
    const x = v[i];
    const y = -v[i + 2];
    if (x < f.minX) f.minX = x;
    if (x > f.maxX) f.maxX = x;
    if (y < f.minY) f.minY = y;
    if (y > f.maxY) f.maxY = y;
  }
  return f;
}

/**
 * In `"objects"` mode every color ships as its own build item. They were
 * built in one frame, so left alone they'd all land on top of each other;
 * lay them out in a row instead, each one nudged so its own footprint is
 * clear of the last.
 */
function rowTransforms(meshes: ColorMesh[], gap: number): string[] {
  const prints = meshes.map(footprint);
  const totalWidth =
    prints.reduce((w, f) => w + (f.maxX - f.minX), 0) +
    gap * Math.max(0, meshes.length - 1);
  let cursor = -totalWidth / 2;
  return prints.map((f) => {
    const tx = cursor - f.minX;
    const ty = -(f.minY + f.maxY) / 2;
    cursor += f.maxX - f.minX + gap;
    return `1 0 0 0 1 0 0 0 1 ${fmt(tx)} ${fmt(ty)} 0`;
  });
}

/** One mesh of an object, and the filament slot it starts on (1-based). */
export type ExportPart = {
  mesh: ColorMesh;
  slot: number;
  /** What the slicer's object list calls it. Default: the mesh's name and color. */
  name?: string;
};

/** A model on the plate, made of one or more parts. */
export type ExportObject = {
  name: string;
  parts: ExportPart[];
  /**
   * Where to move it on the plate, mm in the plate's x and y. Left out,
   * it stays where its meshes were built.
   */
  at?: [x: number, y: number];
};

/** Everything both writers need, with the ids settled. */
type Plan = {
  name: string;
  /** Every mesh in order, each with its own id and color index. */
  meshes: { mesh: ColorMesh; id: number; name: string; slot: number }[];
  /** The objects; `id` null means a lone mesh placed on its own. */
  objects: {
    id: number | null;
    name: string;
    slot: number;
    parts: number[];
    transform: string | null;
  }[];
};

const COLOR_GROUP_ID = 1;

function buildModelXml(plan: Plan): string {
  // One display color per part, so viewers that read the material extension
  // (and Bambu Studio, for standalone objects) can tell the parts apart.
  const colorGroup =
    `<m:colorgroup id="${COLOR_GROUP_ID}">` +
    plan.meshes
      .map((m) => `<m:color color="${colorAttr(m.mesh.color)}"/>`)
      .join("") +
    `</m:colorgroup>`;

  const objects = plan.meshes.map(
    (m, idx) =>
      `<object id="${m.id}" type="model" name="${escapeXml(
        m.name,
      )}" pid="${COLOR_GROUP_ID}" pindex="${idx}">` +
      meshXml(m.mesh) +
      `</object>`,
  );

  // An object of several parts wraps them using <components>.
  for (const o of plan.objects) {
    if (o.id === null) continue;
    objects.push(
      `<object id="${o.id}" type="model" name="${escapeXml(o.name)}">` +
        `<components>` +
        o.parts
          .map((i) => `<component objectid="${plan.meshes[i].id}"/>`)
          .join("") +
        `</components>` +
        `</object>`,
    );
  }

  const buildItems = plan.objects.map((o) => {
    const id = o.id ?? plan.meshes[o.parts[0]].id;
    return o.transform === null
      ? `<item objectid="${id}"/>`
      : `<item objectid="${id}" transform="${o.transform}"/>`;
  });

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<model unit="millimeter" xml:lang="en-US" xmlns="${CORE_NS}" xmlns:m="${MATERIAL_NS}">`,
    `<metadata name="Application">svg-to-3d</metadata>`,
    `<metadata name="Title">${escapeXml(plan.name)}</metadata>`,
    `<resources>`,
    colorGroup,
    ...objects,
    `</resources>`,
    `<build>`,
    ...buildItems,
    `</build>`,
    `</model>`,
  ].join("");
}

/**
 * The one piece of slicer-specific metadata worth writing. Bambu Studio and
 * OrcaSlicer read `Metadata/model_settings.config` for part names and the
 * filament slot each part starts on, and both ignore the standard 3MF
 * material extensions for that job.
 */
function modelSettingsXml(plan: Plan): string {
  const part = (idx: number, withExtruder: boolean): string => {
    const m = plan.meshes[idx];
    return (
      `    <part id="${m.id}" subtype="normal_part">\n` +
      `      <metadata key="name" value="${escapeXml(m.name)}"/>\n` +
      (withExtruder
        ? `      <metadata key="extruder" value="${m.slot}"/>\n`
        : "") +
      `    </part>\n`
    );
  };
  const body = plan.objects
    .map((o) => {
      const lone = o.id === null;
      const id = o.id ?? plan.meshes[o.parts[0]].id;
      return (
        `  <object id="${id}">\n` +
        `    <metadata key="name" value="${escapeXml(o.name)}"/>\n` +
        `    <metadata key="extruder" value="${o.slot}"/>\n` +
        o.parts.map((idx) => part(idx, !lone)).join("") +
        `  </object>\n`
      );
    })
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<config>\n${body}</config>\n`;
}

async function writePackage(plan: Plan): Promise<Blob> {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", CONTENT_TYPES);
  zip.folder("_rels")?.file(".rels", RELS);
  zip.folder("3D")?.file("3dmodel.model", buildModelXml(plan));
  zip.folder("Metadata")?.file("model_settings.config", modelSettingsXml(plan));
  return zip.generateAsync({
    type: "blob",
    mimeType: "model/3mf",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
}

const translate = (x: number, y: number) =>
  `1 0 0 0 1 0 0 0 1 ${fmt(x)} ${fmt(y)} 0`;

/**
 * Write a 3MF package. `"parts"` makes every color a part of one object so
 * the slicer sees one model to assign filaments to (they arrive assigned:
 * color 1 on slot 1, color 2 on slot 2 …); `"objects"` drops every color on
 * the plate separately, laid out in a row, to print apart and glue up.
 */
export async function exportToThreeMf(
  meshes: ColorMesh[],
  mode: GroupingMode,
  options: ExportOptions = {},
): Promise<Blob> {
  const name = options.name ?? "svg-to-3d";
  const planned = meshes.map((mesh, idx) => ({
    mesh,
    id: COLOR_GROUP_ID + 1 + idx,
    name: partName(mesh, idx),
    slot: idx + 1,
  }));
  const objects: Plan["objects"] =
    mode === "parts"
      ? [
          {
            id: COLOR_GROUP_ID + 1 + meshes.length,
            name,
            slot: 1,
            parts: planned.map((_, idx) => idx),
            transform: null,
          },
        ]
      : rowTransforms(meshes, options.gap ?? 5).map((transform, idx) => ({
          id: null,
          name: planned[idx].name,
          slot: idx + 1,
          parts: [idx],
          transform,
        }));
  return writePackage({ name, meshes: planned, objects });
}

/**
 * Write a 3MF package of named objects, each made of parts with the
 * filament slot each starts on given outright, so a puzzle of ninety
 * pieces in two colors asks for two slots, not ninety. Each object is one
 * model in the slicer's list, its parts listed under it; `at` moves an
 * object on the plate.
 */
export async function exportObjectsToThreeMf(
  objects: ExportObject[],
  options: { name?: string } = {},
): Promise<Blob> {
  const name = options.name ?? "svg-to-3d";
  const meshes: Plan["meshes"] = [];
  for (const o of objects) {
    if (o.parts.length === 0) {
      throw new RangeError(`"${o.name}" has no parts to export`);
    }
    for (const p of o.parts) {
      if (!Number.isInteger(p.slot) || p.slot < 1) {
        throw new RangeError("a part's slot must be a whole number from 1");
      }
      meshes.push({
        mesh: p.mesh,
        id: COLOR_GROUP_ID + 1 + meshes.length,
        name: p.name ?? partName(p.mesh, meshes.length),
        slot: p.slot,
      });
    }
  }
  let next = 0;
  const planned: Plan["objects"] = objects.map((o, idx) => {
    const parts = o.parts.map(() => next++);
    return {
      id: COLOR_GROUP_ID + 1 + meshes.length + idx,
      name: o.name,
      slot: o.parts[0].slot,
      parts,
      transform: o.at ? translate(o.at[0], o.at[1]) : null,
    };
  });
  return writePackage({ name, meshes, objects: planned });
}
