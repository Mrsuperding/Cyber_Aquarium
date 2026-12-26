// Model-based vegetation for the aquarium, built from CC0 plant models (see
// web/static/models/README.md). Fern, moss, driftwood and grass are real 3D meshes; the two
// grasses are reduced copies of the originals (about 1.6k / 2k triangles instead of 19k, made
// with tools/decimate_glb.py) so they can carpet the tank as instances while still looking
// solid from every angle. How much of each plant is used comes from the aquascape style
// (aquascape.js → AQUASCAPES).
import * as THREE from "three";
import { loadAsset } from "./assets.js";
import { applyWaterLook, applySway } from "./watereffects.js";
import { TANK } from "./tank.js";
import { sandHeight, overStone } from "./aquascape.js";

const MODELS = "/static/models/";

/** Load every plant model. Rejects if one is missing (the caller then falls back). */
export async function loadFlora() {
  const [wood, fern, moss, tall, clump] = await Promise.all([
    loadAsset(MODELS + "driftwood-branch.glb"), loadAsset(MODELS + "green-fern-frond.glb"), loadAsset(MODELS + "green-moss-ball.glb"),
    loadAsset(MODELS + "tall-wild-grass-clump.glb"), loadAsset(MODELS + "green-grass-clump.glb"),
  ]);
  return { wood, fern, moss, tall, clump };
}

const rnd16 = (seed) => () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
const inside = (x, z, m = 1.3) => Math.abs(x) < TANK.width / 2 - m && Math.abs(z) < TANK.depth / 2 - m;

/** Foliage material: matte, softly lit, swaying. */
function plantMaterial(base, sway) {
  const m = base.clone();
  m.metalness = 0;
  m.roughness = Math.max(0.62, Math.min(1, m.roughness ?? 1));
  m.envMapIntensity = 0.55;
  applyWaterLook(m);
  applySway(m, { amount: sway });
  return m;
}

/** Place `items` ({x, y, z, s | sx, sy, sz, rx, ry, rz}) as one instanced mesh. */
function instances(asset, material, items, cast = true) {
  if (!items.length) return new THREE.Group();
  const mesh = new THREE.InstancedMesh(asset.geometry, material, items.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3(), c = new THREE.Color();
  items.forEach((it, i) => {
    e.set(it.rx || 0, it.ry || 0, it.rz || 0, "YXZ"); q.setFromEuler(e);
    const k = it.s ?? 1;
    s.set(it.sx ?? k, it.sy ?? k, it.sz ?? k);
    p.set(it.x, it.y, it.z);
    m.compose(p, q, s); mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, c.setScalar(0.84 + Math.random() * 0.26));
  });
  mesh.castShadow = cast; mesh.receiveShadow = true;
  return mesh;
}

/**
 * Build the planting for an aquascape style.
 * @param flora  as returned by loadFlora
 * @param lod    1 = full; below 1 keeps a share of the heavy plants (ferns) and drops some shadows
 * @param ctx    { style, stoneBoxes } — the style definition and the stones' bounding boxes
 */
export function createFlora(flora, lod = 1, ctx = {}) {
  const style = ctx.style || { wood: true, plants: { fern: 1, moss: 3, tall: 1, wall: 1, carpet: 1 } };
  const d = style.plants, stoneBoxes = ctx.stoneBoxes || [];
  const group = new THREE.Group();
  const r = rnd16(4242);
  const ground = (x, z) => sandHeight(x, z);
  const hero = () => lod >= 1 || r() < lod;                           // keeps a share of the heavy plants
  /** Re-roll a random spot until it is inside the tank and not over a stone. */
  const freeSpot = (pick, margin = 1.3) => {
    for (let i = 0; i < 24; i++) {
      const p = pick();
      if (inside(p.x, p.z, margin) && !overStone(p.x, p.z, stoneBoxes, 0.15)) return p;
    }
    return null;
  };

  // ── driftwood: a natural forked branch lying on the back-left mound ──
  const ws = 5.2, wx = -7.4, wz = -5.3;
  let wood = null, woodInfo = null;
  if (style.wood) {
    wood = new THREE.Mesh(flora.wood.geometry, plantMaterial(flora.wood.material, 0));
    wood.scale.setScalar(ws);
    wood.position.set(wx, ground(wx, wz) - 0.6, wz);
    wood.rotation.y = -0.18;
    wood.castShadow = wood.receiveShadow = true;
    group.add(wood);
    woodInfo = { x: wx, z: wz, radius: flora.wood.width * ws * 0.46, height: flora.wood.height * ws + ground(wx, wz) };
  }

  // ── fern rosettes: the classic "Java fern on driftwood" look ──
  const ferns = [];
  const rosette = (cx, cy, cz, n, tilt0, tilt1, scale) => {
    for (let i = 0; i < Math.round(n * d.fern); i++) {
      if (!hero()) continue;
      const ry = (i / n) * Math.PI * 2 + r() * 0.6, tilt = tilt0 + (tilt1 - tilt0) * r();
      const fx = cx + (r() - 0.5) * 1.2, fz = cz + (r() - 0.5) * 1.2;
      if (overStone(fx, fz, stoneBoxes, 0.2)) continue;                 // never sprout out of a stone
      ferns.push({ x: fx, y: cy, z: fz, s: scale * (0.85 + r() * 0.35), ry, rx: tilt });
    }
  };
  if (d.fern > 0) {
    if (wood) rosette(-6.6, ground(wx, wz) - 0.6 + 7.3, -5.0, 6, 0.65, 1.05, 3.3);   // growing out of the wood joint
    else rosette(-3.0, ground(-3.0, -3.2) - 0.1, -3.2, 4, 0.55, 0.95, 3.0);
    rosette(-6.0, ground(-6.0, -1.0) - 0.1, -1.0, 5, 0.55, 0.95, 3.1);
    rosette(-10.8, ground(-10.8, -3.0) - 0.1, -3.0, 4, 0.55, 0.95, 2.9);
    group.add(instances(flora.fern, plantMaterial(flora.fern.material, 0.035), ferns, lod >= 1));
  }

  // ── moss balls ──
  const mossSpots = [{ x: -2.8, z: 1.6, s: 1.9, ry: 0.4 }, { x: 4.0, z: 5.2, s: 2.1, ry: 2.1 }, { x: -11.8, z: 0.2, s: 1.65, ry: 1.2 }, { x: 9.6, z: 6.4, s: 1.8, ry: 2.6 }];
  const moss = mossSpots.slice(0, Math.round(d.moss)).filter((m) => !overStone(m.x, m.z, stoneBoxes, 0.5))
    .map((m) => ({ ...m, y: ground(m.x, m.z) - m.s * flora.moss.height * 0.42 }));
  if (moss.length) group.add(instances(flora.moss, plantMaterial(flora.moss.material, 0), moss));

  // ── tall grass ──
  // The model carries a clump of soil at its base: it is sunk into the sand so only the blades show.
  const tall = [], tallMat = plantMaterial(flora.tall.material, 0.045);
  const tallAt = (x, z, s, sx) => tall.push({ x, z, y: ground(x, z) - s * flora.tall.height * 0.29, s, ry: r() * Math.PI * 2, sx });
  for (const [x0, z0] of [[6.6, -4.6], [8.8, -3.6], [4.0, -3.4], [10.2, -5.8], [-1.8, -6.2], [12.2, -4.4], [3.0, -6.0], [7.6, -6.4]]) {
    if (d.tall < 1 && r() > d.tall * 3) continue;                       // sparse styles keep a few clumps
    const spot = freeSpot(() => ({ x: x0 + (r() - 0.5) * 1.6, z: z0 - Math.abs(r() - 0.5) * 1.2 }), 1.6);
    if (spot) tallAt(spot.x, spot.z, 4.2 + r() * 1.2, 0.85 + r() * 0.2);
  }
  for (let i = 0, n = Math.round(22 * Math.min(d.tall, 1.5)); i < n; i++) {                               // mid-depth clumps beside the stones and the far left
    const left = i % 3 === 0, spot = freeSpot(() => ({ x: left ? -13.6 + r() * 3.6 : 1.4 + r() * 10.8, z: -6.6 + r() * 2.2 }));
    if (spot) tallAt(spot.x, spot.z, 3.6 + r() * 1.0, 0.50 + r() * 0.10);
  }
  for (let i = 0, n = Math.round(58 * d.wall); i < n; i++) {                                             // green wall along the back glass
    tallAt(-13.6 + r() * 27.2, -10.2 + r() * 2.4, 4.4 + r() * 1.2, 0.52 + r() * 0.12);
  }
  group.add(instances(flora.tall, tallMat, tall));

  // ── carpet: short tufts of grass over the sand in front ──
  // The tufts are spread on a jittered grid so the carpet closes without bare patches, in two
  // offset layers so it looks thick rather than combed. Only the blades rise above the sand.
  const clumps = [], carpet = Math.round(96 * d.carpet);
  const step = Math.sqrt((19.0 * 6.0) / Math.max(carpet, 1));
  for (let layer = 0; layer < 2 && clumps.length < carpet; layer++) {
    for (let gx = -14.0 + (layer ? step * 0.5 : 0); gx < 5.0 && clumps.length < carpet; gx += step) {
      for (let gz = 3.8 + (layer ? step * 0.45 : 0); gz < 9.8 && clumps.length < carpet; gz += step) {
        const spot = freeSpot(() => ({ x: gx + (r() - 0.5) * step * 0.7, z: gz + (r() - 0.5) * step * 0.7 }), 1.1);
        if (!spot) continue;
        const s = 1.25 + r() * 0.55;                                    // ≈ 0.6–0.8 units of blades above the sand
        clumps.push({ x: spot.x, z: spot.z, y: ground(spot.x, spot.z) - s * flora.clump.height * 0.48, s, sx: 0.60 + r() * 0.14, sz: 0.60 + r() * 0.14, ry: r() * Math.PI * 2 });
      }
    }
  }
  group.add(instances(flora.clump, plantMaterial(flora.clump.material, 0.03), clumps, lod >= 1 && d.carpet <= 0.7));   // a dense carpet's shadows are invisible; skip them

  // driftwood on its own, everything green together (so the two can be toggled separately)
  const plantGroup = new THREE.Group();
  for (const child of [...group.children]) if (child !== wood) plantGroup.add(child);
  return { woodMesh: wood, wood: woodInfo, plantGroup, moss };
}
