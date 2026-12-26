// Species descriptors for the 3D renderer.
//
// Everything here is a *fact about an asset* or a *swimming style*: the geometry values are
// measured from the mesh (model units: nose → +Z, up → +Y, roughly 1 unit ≈ the model's own
// length), and nothing in this file knows about the ecosystem. The same descriptors drive the
// WebGL renderer; a lighter renderer (e.g. on ESP32) can read the same numbers to pick a
// simplified asset or bake a sprite sheet.
//
// All models: Mint free library, CC0 1.0 Universal — see web/static/models/README.md.
//
// Size chain — one rule for every fish:
//   ecosystem size unit  ──(lengthPerSize)──▶  snout → peduncle length in tank units
//   tank unit (tank.js → TANK.CM_PER_UNIT = 5 cm), so `lengthPerSize × base size × 5 × 1.2`
//   is roughly the fish's total length in centimetres.
// The fish are deliberately small relative to the tank (the owner wants them to look very
// small in a large display tank): the tank reads as about 150 × 110 × 110 cm, a neon tetra as
// about 2.6 cm and an angelfish as about 11 cm. Scaling the fish again means changing only
// the six `lengthPerSize` values (and TANK.CM_PER_UNIT to keep this comment true).

const swim = (o) => Object.assign({ head: 0.35, amp: 0.07, k: 2.4, st: 0.35, fmin: 1.6, fmax: 12, bend: 0.40 }, o);
// Pectoral fin region as fractions: lateral edge (`sx` of the half-width), position along the
// body (`f`, 0 = snout … 1 = peduncle) and height band (`y`, from the bottom). Only used for a
// subtle rowing motion and kept small on purpose.
const pectoral = (o = {}) => Object.assign({ sx: 0.93, f: [0.18, 0.5], y: [0.3, 0.6], amp: 0.008 }, o);

export const SPECIES_3D = {
  neon_tetra: {
    name: "霓虹灯鱼", ui: "#3aa0ff",
    url: "/static/models/neon-tetra-fish.glb",
    license: "CC0 1.0",
    // measured in the vertex data of the mesh
    noseZ: 0.957,        // tip of the snout
    pedZ: -0.611,        // caudal peduncle (where the tail fin starts)
    pivotZ: 0.267,        // body centre used as the rotation pivot
    lengthPerSize: 0.0712,  // 12 → 0.85 units snout → peduncle (3.4 % of the tank width with the tail)
    swim: swim({ head: 0.30, amp: 0.075, k: 2.4, st: 0.38, fmin: 2.2, fmax: 9 }),
    // hand-tuned and verified: 146 fin-tip vertices, z 0.42–0.60, y −0.20…0.10
    pectoral: { absX: 0.205, z: [0.42, 0.6], y: [-0.2, 0.1] },
  },
  // The goldfish model was dropped at the owner's request. The entry stays so the renderer knows
  // not to draw goldfish (`retired`); the ecosystem itself may still hold goldfish.
  goldfish: { name: "金鱼", ui: "#ff8a3a", retired: true },
  angelfish: {
    name: "神仙鱼", ui: "#e8c86a",
    url: "/static/models/freshwater-angelfish.glb",
    license: "CC0 1.0",
    noseZ: 0.795, pedZ: -0.234, pivotZ: 0.342,
    lengthPerSize: 0.0596,  // 24 → 1.43 units (≈ 11 cm long, ≈ 13 cm tall with the fins)
    swim: swim({ head: 0.14, amp: 0.045, k: 2.0, st: 0.20, fmin: 1.0, fmax: 4.0, bend: 0.30 }),  // stiff body, fin-driven
    pectoral: pectoral({ amp: 0.014 }),
  },
  guppy: {
    name: "孔雀鱼", ui: "#40cdb4",
    url: "/static/models/guppy-fish.glb",
    license: "CC0 1.0",
    noseZ: 0.955, pedZ: -0.420, pivotZ: 0.350,
    lengthPerSize: 0.0448,  // 11 → 0.49 units (≈ 3.4 cm with the tail fan)
    swim: swim({ head: 0.42, amp: 0.09, k: 2.4, st: 0.42, fmin: 2.5, fmax: 10 }),
    pectoral: pectoral({ amp: 0.010 }),
  },
  betta: {
    name: "斗鱼", ui: "#9b7bea",
    url: "/static/models/betta-fish.glb",
    license: "CC0 1.0",
    noseZ: 0.945, pedZ: -0.048, pivotZ: 0.508,
    lengthPerSize: 0.040,  // 17 → 0.68 units (≈ 6.5 cm; the flowing fins make it look bigger)
    swim: swim({ head: 0.55, amp: 0.07, k: 2.1, st: 0.20, fmin: 1.2, fmax: 4.8, bend: 0.36 }),  // slow, deliberate
    pectoral: pectoral({ amp: 0 }),
  },
  discus: {
    name: "七彩神仙鱼", ui: "#d08a6a",
    url: "/static/models/discus-fish.glb",
    license: "CC0 1.0",
    noseZ: 0.944, pedZ: -0.289, pivotZ: 0.401,
    lengthPerSize: 0.0884,  // 22 → 1.95 units (≈ 15 cm)
    swim: swim({ head: 0.15, amp: 0.05, k: 2.0, st: 0.20, fmin: 1.0, fmax: 3.8, bend: 0.30 }),
    pectoral: pectoral({ amp: 0.010 }),
  },
};

/** Descriptor for an ecosystem species key (falls back to the neon tetra). */
export function species3d(key) {
  return SPECIES_3D[key] || SPECIES_3D.neon_tetra;
}
