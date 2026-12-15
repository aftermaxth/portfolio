// Builds models/*.glb from the SolidWorks STL exports (kept outside the repo: they are large).
//   node tools/build_models.mjs [outName ...]        e.g. robot-arena--housing
//   MODELS_SRC=<folder with the .STL files>           (default below)
// Pipeline: STL (binary, mm) -> welded positions-only GLB in meters -> gltf-transform optimize
// (weld, join, simplify within an error bound, meshopt). Viewer computes creased normals at load.
import { readFileSync, writeFileSync, statSync, mkdirSync, rmSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { MeshoptSimplifier } from "meshoptimizer";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const SRC = process.env.MODELS_SRC || "C:/Users/thorn/toDO/portfolio_update/solidworks_files";
const OUT = join(root, "models");
const TMP = join(root, "tools", ".tmp-models");

// Part classes: printed = Charles's own printed design (accent orange), panel = the ArUco marker panel.
// Purchased parts (Zumo chassis, WeMos D1, FeeTech controller, OLED display, ultrasonic sensors) are
// left out on purpose: the viewer shows only the team's own parts and no vendor CAD is redistributed.
const COLORS = {
  printed: { hex: "#ff8100", rough: 0.55, metal: 0.0 },
  panel: { hex: "#e9e7e2", rough: 0.7, metal: 0.0 },
  // USLI rocket (palette colors only): airframe tubes and nosecone in --color-ink, internal structure
  // (couplers, bulkheads, rings, motor mount) in --color-ink-muted, fins in --color-accent.
  airframe: { hex: "#f2f1ee", rough: 0.6, metal: 0.0 },
  structure: { hex: "#a0a6ad", rough: 0.7, metal: 0.0 },
  fin: { hex: "#ff8100", rough: 0.55, metal: 0.0 },
  // SAE forward fuselage: parts Charles modeled (CharlesT in the file name) in the accent, the team's parts in ink.
  own: { hex: "#ff8100", rough: 0.6, metal: 0.0 },
  team: { hex: "#d9d7d2", rough: 0.75, metal: 0.0 },
  // SAE full aircraft: two wood tones, carbon, motor metal, nylon prop.
  balsa: { hex: "#e6cfa3", rough: 0.85, metal: 0.0 },
  ply: { hex: "#c99a62", rough: 0.8, metal: 0.0 },
  carbon: { hex: "#16171a", rough: 0.35, metal: 0.2 },
  motor: { hex: "#5d636b", rough: 0.35, metal: 0.85 },
  prop: { hex: "#202124", rough: 0.55, metal: 0.0 },
};

// simplifyError is a fraction of each mesh's extent; raise it if a file is over budget.
const MODELS = {
  "robot-arena--housing": {
    simplifyError: 0.00005,
    parts: [["engr_122 - bodytry3-1.STL", "printed"]],
  },
  "robot-arena--assembly": {
    simplifyError: 0.0002,
    parts: [
      ["engr_122 - bodytry3-1.STL", "printed"],
      ["engr_122 - flat-1.STL", "panel"],
    ],
  },
  // USLI scroll scene (src/js/usli-scene.js). Lives in models/usli/, so the project scan does not turn it
  // into a drag viewer. Source: MODELS_SRC=C:/Users/thorn/toDO/portfolio_update/rocket_stls.
  // The four U-bolt STLs are left out on purpose (purchased hardware, McMaster-Carr 8896T68).
  // Node names keep the file names; the scene groups them into booster, middle, payload and nose.
  "usli/rocket": {
    simplifyError: 0.0001,
    keepParts: true, // no join or instancing: each part stays its own named node so the bodies can separate
    parts: [
      ["RocketV3 - Body_Bot-1.STL", "airframe"],
      ["RocketV3 - Motor_Mount-1.STL", "structure"],
      ["RocketV3 - centering_ring-1.STL", "structure"],
      ["RocketV3 - centering_ring-2.STL", "structure"],
      ["RocketV3 - centering_ring-3.STL", "structure"],
      ["RocketV3 - newFin-1.STL", "fin"],
      ["RocketV3 - newFin-2.STL", "fin"],
      ["RocketV3 - newFin-3.STL", "fin"],
      ["RocketV3 - newFin-4.STL", "fin"],
      ["RocketV3 - bulkhead2-1 BulkheadBottom-1.STL", "structure"],
      ["RocketV3 - Body_Mid-1.STL", "airframe"],
      ["RocketV3 - Body_Top2-1.STL", "airframe"],
      ["RocketV3 - couplerBotassembly-1 tube_coupler_bot-1.STL", "structure"],
      ["RocketV3 - couplerBotassembly-1 Bulkhead and u bolt-1 Bulkhead1-1.STL", "structure"],
      ["RocketV3 - couplerBotassembly-1 Bulkhead and u bolt-2 Bulkhead1-1.STL", "structure"],
      ["RocketV3 - Body_Top-1.STL", "airframe"],
      ["RocketV3 - tube_coupler_top-1.STL", "structure"],
      ["RocketV3 - payloadCenterRing-1.STL", "structure"],
      ["RocketV3 - payloadCenterRing-2.STL", "structure"],
      ["RocketV3 - Nosecone-1.STL", "airframe"],
      ["RocketV3 - noseconeBulkhead-1 BulkheadSide-1.STL", "structure"],
    ],
  },
  // SAE forward fuselage, from the team assembly's STL export (Fuselage_Frontbodyassembly - *.STL). Source:
  // SAE_SRC (default: OneDrive videos folder). Every part is listed by scanning the folder; file names carry
  // teammates' names, so nodes are renamed part-01, part-02... and no name ships in the GLB.
  "sae-aero-design": {
    simplifyError: 0.0001,
    src: process.env.SAE_SRC || "C:/Users/thorn/OneDrive - stevens.edu/videos/SAE AERO FULL ASSEMBLY",
    scan: /\.STL$/i,
    // Purchased hardware (screws, washers, nuts) and the servos are left out: most of the 1.1 GB, invisible at this scale.
    skip: /Washer|Screw|Nuts?\b|Hex Nut|Servo|DS-1210/i,
    preSimplify: { prop: 0.01, motor: 0.004 },
    classify: (f) =>
      /Prop/i.test(f) ? "prop"
      : /Motor(?!wall)|XBracket/i.test(f) ? "motor"
      : /CF rod|CF Rod|Carbon|RoundJoinerSpar|MainSparJoiner|MainWing_Spar\d|Spar2_01/i.test(f) ? "carbon"
      : /Rib|Frame|Bulkhead|Motorwall|plate|Mount|Joiner|Hinge|Cutter/i.test(f) ? "ply"
      : "balsa",
  },
  "plant-watering": {
    simplifyError: 0.00005,
    parts: [["engr_111 - revisedhd-1.STL", "printed"]],
  },
};

const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const hexToLinear = (hex) => [1, 3, 5].map((i) => srgbToLinear(parseInt(hex.slice(i, i + 2), 16) / 255));

// Binary STL -> welded positions (meters) + indices
function readStl(path) {
  const b = readFileSync(path);
  const n = b.readUInt32LE(80);
  if (84 + 50 * n !== b.length) throw new Error(`${path}: not a binary STL`);
  const map = new Map();
  const pos = [];
  const idx = [];
  for (let t = 0; t < n; t++) {
    const o = 84 + 50 * t + 12;
    const tri = [];
    for (let v = 0; v < 3; v++) {
      const x = b.readFloatLE(o + v * 12), y = b.readFloatLE(o + v * 12 + 4), z = b.readFloatLE(o + v * 12 + 8);
      const key = `${x}|${y}|${z}`;
      let i = map.get(key);
      if (i === undefined) { i = pos.length / 3; map.set(key, i); pos.push(x * 0.001, y * 0.001, z * 0.001); }
      tri.push(i);
    }
    if (tri[0] !== tri[1] && tri[1] !== tri[2] && tri[0] !== tri[2]) idx.push(...tri);
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}

function writeGlb(parts, path) {
  const matNames = [...new Set(parts.map((p) => p.cls))];
  const bufs = [], views = [], accessors = [], meshes = [], nodes = [];
  let offset = 0;
  const push = (buf, target) => {
    const pad = (4 - (buf.byteLength % 4)) % 4;
    views.push({ buffer: 0, byteOffset: offset, byteLength: buf.byteLength, target });
    bufs.push(Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength), Buffer.alloc(pad));
    offset += buf.byteLength + pad;
    return views.length - 1;
  };
  parts.forEach((p, i) => {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < p.positions.length; k++) { const a = k % 3; min[a] = Math.min(min[a], p.positions[k]); max[a] = Math.max(max[a], p.positions[k]); }
    const pv = push(p.positions, 34962), iv = push(p.indices, 34963);
    accessors.push({ bufferView: pv, componentType: 5126, count: p.positions.length / 3, type: "VEC3", min, max });
    accessors.push({ bufferView: iv, componentType: 5125, count: p.indices.length, type: "SCALAR" });
    meshes.push({ name: p.name, primitives: [{ attributes: { POSITION: accessors.length - 2 }, indices: accessors.length - 1, material: matNames.indexOf(p.cls) }] });
    nodes.push({ name: p.name, mesh: i });
  });
  const json = {
    asset: { version: "2.0", generator: "portfolio tools/build_models.mjs" },
    scene: 0, scenes: [{ nodes: nodes.map((_, i) => i) }], nodes, meshes,
    materials: matNames.map((c) => ({ name: c, pbrMetallicRoughness: { baseColorFactor: [...hexToLinear(COLORS[c].hex), 1], metallicFactor: COLORS[c].metal, roughnessFactor: COLORS[c].rough } })),
    buffers: [{ byteLength: offset }], bufferViews: views, accessors,
  };
  let j = Buffer.from(JSON.stringify(json));
  j = Buffer.concat([j, Buffer.alloc((4 - (j.length % 4)) % 4, 0x20)]);
  const bin = Buffer.concat(bufs);
  const header = Buffer.alloc(12);
  header.write("glTF", 0); header.writeUInt32LE(2, 4); header.writeUInt32LE(12 + 8 + j.length + 8 + bin.length, 8);
  const ch = (len, type) => { const h = Buffer.alloc(8); h.writeUInt32LE(len, 0); h.write(type, 4, "ascii"); return h; };
  writeFileSync(path, Buffer.concat([header, ch(j.length, "JSON"), j, ch(bin.length, "BIN\0"), bin]));
}

mkdirSync(OUT, { recursive: true });
mkdirSync(TMP, { recursive: true });
const wanted = process.argv.slice(2);
for (const [name, cfg] of Object.entries(MODELS)) {
  if (wanted.length && !wanted.includes(name)) continue;
  const src = cfg.src || SRC;
  const list = cfg.scan ? readdirSync(src).filter((f) => cfg.scan.test(f) && !(cfg.skip && cfg.skip.test(f))).sort().map((f) => [f, cfg.classify(f)]) : cfg.parts;
  const parts = list.map(([file, cls], k) => ({ name: cfg.scan ? `part-${String(k + 1).padStart(2, "0")}-${cls}` : file.replace(/^(engr_\d+|RocketV3) - /, "").replace(/\.STL$/i, ""), cls, ...readStl(join(src, file)) }));
  // Per-class pre-simplification (cfg.preSimplify: { cls: relative error }): dense purchased parts such as the prop and
  // motor get a coarser pass than the airframe, so the triangle budget goes where the design is.
  if (cfg.preSimplify) {
    await MeshoptSimplifier.ready;
    for (const p of parts) {
      const err = cfg.preSimplify[p.cls];
      if (!err) continue;
      const out = MeshoptSimplifier.simplify(p.indices, p.positions, 3, 0, err);
      p.indices = Uint32Array.from(out[0]);
    }
  }
  const raw = join(TMP, `${name.replaceAll("/", "_")}.raw.glb`);
  const out = join(OUT, `${name}.glb`);
  mkdirSync(dirname(out), { recursive: true });
  writeGlb(parts, raw);
  const r = spawnSync(process.execPath, [join(root, "node_modules/@gltf-transform/cli/bin/cli.js"), "optimize", raw, out, "--compress", "meshopt", "--simplify", "true", "--simplify-ratio", "0", "--simplify-error", String(cfg.simplifyError), "--texture-compress", "false", ...(cfg.keepParts ? ["--join", "false", "--instance", "false"] : [])], { cwd: root, encoding: "utf8" });
  if (r.status !== 0) { console.error(r.stdout, r.stderr); process.exit(1); }
  const tris = parts.reduce((s, p) => s + p.indices.length / 3, 0);
  console.log(`${name}: ${parts.length} part(s), ${tris} source triangles, raw ${(statSync(raw).size / 1e6).toFixed(1)} MB -> ${(statSync(out).size / 1e6).toFixed(2)} MB`);
}
rmSync(TMP, { recursive: true, force: true });
