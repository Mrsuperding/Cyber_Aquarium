// The aquascape: substrate, pebbles and stones are generated procedurally; the driftwood and
// the planting come from CC0 models (flora.js), with a procedural stand-in if they fail to load.
// Composition (seen from the front): driftwood with fern rosettes on the back-left, a stone
// group with tall grass on the right, a short carpet along the front, open water in the middle.
import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { sandTextures, rockTextures, woodTexture, leafTexture, fbm } from "./textures.js";
import { applyWaterLook, applySway } from "./watereffects.js";
import { TANK } from "./tank.js";
import { loadFlora, createFlora } from "./flora.js";

const { width: W, depth: D } = TANK;
const rnd16 = (seed) => () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };

// Where things stand. Stones: [x, z, sx, sy, sz, yaw]. Driftwood: [control points, radius start,
// radius end] (the procedural stand-in used when the model is unavailable).
const STONE_SETS = {
  forest: [
    [5.6, -1.6, 3.5, 2.5, 2.8, 0.4], [8.9, 0.9, 2.5, 1.8, 2.3, 1.2], [3.0, 0.7, 2.0, 1.6, 1.8, 2.0], [7.4, 3.2, 1.6, 1.2, 1.5, 0.9],
    [10.6, -2.4, 2.2, 1.7, 2.0, 2.7], [1.4, -4.2, 1.7, 1.3, 1.9, 0.2], [-3.9, -2.6, 1.5, 1.1, 1.4, 1.7], [-6.6, 0.6, 1.2, 0.9, 1.1, 1.1],
  ],
  jungle: [[-4.4, -3.2, 1.4, 1.0, 1.3, 0.5], [6.6, -3.4, 1.7, 1.2, 1.5, 1.4], [11.2, 0.4, 1.2, 0.9, 1.1, 2.4]],
  iwagumi: [[-1.6, -2.4, 4.6, 3.4, 3.8, 0.3], [5.0, -0.4, 3.2, 2.2, 2.8, 1.4], [9.8, 2.2, 2.0, 1.4, 1.7, 0.8], [-7.4, 1.8, 1.1, 0.8, 1.0, 2.0]],
  minimal: [[8.6, -4.8, 1.3, 0.9, 1.2, 1.1]],
};

// Aquascape styles the user can choose from: which stones, whether there is driftwood, and how
// densely each kind of plant is used (1 = the default layout).
export const AQUASCAPES = {
  forest:  { name: "沉木森林", desc: "沉木配蕨类，前景矮草，中央留白", stones: "forest", wood: true, plants: { fern: 1, moss: 3, tall: 1, wall: 1, carpet: 1 } },
  jungle:  { name: "水草丛林", desc: "茂密的高草与蕨类，藻球点缀", stones: "jungle", wood: true, plants: { fern: 1.5, moss: 4, tall: 1.7, wall: 1.5, carpet: 1.3 } },
  iwagumi: { name: "石组", desc: "几块主石与开阔的沙面，少量矮草", stones: "iwagumi", wood: false, plants: { fern: 0.3, moss: 0, tall: 0.25, wall: 0.6, carpet: 0.7 } },
  minimal: { name: "简约", desc: "只有白沙、卵石和两颗藻球", stones: "minimal", wood: false, plants: { fern: 0, moss: 2, tall: 0, wall: 0, carpet: 0 } },
};
export const DEFAULT_AQUASCAPE = "forest";
/** Resolve a style key (unknown keys fall back to the default) to `{ key, ...definition }`. */
export function aquascapeStyle(key) {
  const k = AQUASCAPES[key] ? key : DEFAULT_AQUASCAPE;
  return { key: k, ...AQUASCAPES[k] };
}
const stonesFor = (style) => STONE_SETS[style.stones] || STONE_SETS.forest;

const WOOD_BRANCHES = [                                     // [control points, radius start, radius end]
  [[[-9.6, 3.4, -5.6], [-7.4, 5.8, -5.0], [-5.0, 8.4, -5.6], [-2.4, 11.6, -6.6]], 1.05, 0.32],   // main arm reaching up-right
  [[[-7.2, 6.0, -5.1], [-9.2, 7.6, -7.0], [-11.4, 9.8, -8.4]], 0.50, 0.16],                      // fork towards the back-left
  [[[-4.8, 8.6, -5.7], [-4.4, 10.8, -4.2], [-3.4, 12.6, -2.6]], 0.36, 0.12],                     // small upward twig
  [[[-8.9, 4.0, -6.3], [-7.2, 3.4, -3.4], [-4.6, 3.0, -1.2]], 0.62, 0.22],                       // low root running forward
];

/** Height of the sand surface (cm) at tank coordinates x (left → right), z (front +, back −). */
export function sandHeight(x, z) {
  const back = (-z + D / 2) / D;
  let h = 2.3 + 2.5 * Math.pow(back, 1.6);
  h += 2.6 * Math.exp(-(((x + 9.5) ** 2) / 36 + ((z + 6.5) ** 2) / 22));       // mound under the driftwood
  h += 1.2 * Math.exp(-(((x - 8) ** 2) / 28 + ((z - 0.5) ** 2) / 20));         // low rise among the stones
  h += (fbm(x * 0.22 + 7, z * 0.22 + 3, 3, 13) - 0.5) * 0.5;
  return h;
}

// ── keep-out volumes ───────────────────────────────────────────────────────
// Boxes (cm) that fish must stay out of: `stone` / `wood` are solid, `plants` marks dense tall
// vegetation a fish would visibly clip through. Built for the selected aquascape style; the
// fish navigation (and the tests) read the list stored on the aquascape group.

/** Bounding box of one stone, matching where rocks() places it. */
export function stoneBox([x, z, sx, sy, sz]) {
  const y0 = sandHeight(x, z) - sy * 0.28;
  return { kind: "stone", min: [x - sx * 0.92, y0 - 1.5, z - sz * 0.92], max: [x + sx * 0.92, y0 + sy * 0.92, z + sz * 0.92] };
}
function proceduralWoodBoxes() {
  const out = [];
  for (const [pts, r0] of WOOD_BRANCHES) {
    for (let i = 0; i < pts.length - 1; i++) {                 // one box per branch segment
      const a = pts[i], b = pts[i + 1], r = r0 * (1 - 0.6 * i / pts.length) + 0.15;
      out.push({ kind: "wood", min: [Math.min(a[0], b[0]) - r, Math.min(a[1], b[1]) - r, Math.min(a[2], b[2]) - r], max: [Math.max(a[0], b[0]) + r, Math.max(a[1], b[1]) + r, Math.max(a[2], b[2]) + r] });
    }
  }
  return out;
}
function modelWoodBox(wood) {
  return { kind: "wood", min: [wood.x - wood.radius, 0, wood.z - wood.radius], max: [wood.x + wood.radius, wood.height, wood.z + wood.radius] };
}
function plantZones(style) {
  const d = style.plants, out = [];
  if (style.wood || d.fern > 0.4) out.push({ kind: "plants", min: [-12.8, 0, -8.0], max: [-2.4, 16.0, -0.3] });          // driftwood with fern rosettes
  if (d.tall > 0.5) out.push({ kind: "plants", min: [0.4, 0, -7.2], max: [13.0, sandHeight(6, -4) + 11.5, -2.6] });        // tall grass beside the stones
  if (d.wall > 0) out.push({ kind: "plants", min: [-14.6, 0, -10.9], max: [14.6, TANK.water, -7.2] });                      // grass wall at the back glass
  return out;
}
/**
 * Keep-out boxes for a style. `wood` is `{ x, z, radius, height }` of the driftwood model when it
 * is in use; otherwise the procedural branch is assumed.
 */
export function keepOutFor(style, wood = null) {
  return [...stonesFor(style).map(stoneBox), ...(style.wood ? (wood ? [modelWoodBox(wood)] : proceduralWoodBoxes()) : []), ...plantZones(style)];
}

/** True when (x, z) lies over the footprint of a stone — nothing should be planted there. */
export function overStone(x, z, stoneBoxes, margin = 0.25) {
  return stoneBoxes.some((b) => x > b.min[0] - margin && x < b.max[0] + margin && z > b.min[2] - margin && z < b.max[2] + margin);
}

function substrate() {
  const group = new THREE.Group();
  const tex = sandTextures(); tex.map.repeat.set(3.2, 2.4); tex.normalMap.repeat.set(3.2, 2.4);
  const mat = applyWaterLook(new THREE.MeshStandardMaterial({ map: tex.map, normalMap: tex.normalMap, roughness: 0.94, metalness: 0 }));
  const geo = new THREE.PlaneGeometry(W - 0.1, D - 0.1, 120, 92).rotateX(-Math.PI / 2);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, sandHeight(p.getX(i), p.getZ(i)));
  geo.computeVertexNormals();
  const top = new THREE.Mesh(geo, mat);
  top.receiveShadow = true;
  group.add(top);
  const soil = new THREE.Mesh(new THREE.BoxGeometry(W - 0.1, 2.4, D - 0.1), new THREE.MeshStandardMaterial({ color: 0x2a221a, roughness: 1 }));
  soil.position.y = 1.2;
  group.add(soil);
  return group;
}

function pebbles(rockMat, n = 110) {
  const r = rnd16(5);
  const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 7), rockMat, n);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), e = new THREE.Euler();
  for (let i = 0; i < n; i++) {
    const nearStone = i < 55;
    const x = nearStone ? 1 + r() * 10 : -W / 2 + 0.8 + r() * (W - 1.6);
    const z = nearStone ? -4 + r() * 8 : -D / 2 + 0.8 + r() * (D - 1.6);
    const size = 0.18 + r() * 0.55;
    p.set(x, sandHeight(x, z) - size * 0.25, z);
    e.set(r() * 0.6, r() * Math.PI, r() * 0.6); q.setFromEuler(e); s.set(size, size * 0.62, size * (0.7 + r() * 0.5));
    m.compose(p, q, s); mesh.setMatrixAt(i, m);
  }
  mesh.receiveShadow = true;
  return mesh;
}

function rockGeometry(seed) {
  let geo = new THREE.IcosahedronGeometry(1, 3);
  geo = mergeVertices(geo);
  const p = geo.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = fbm(v.x * 1.5 + seed, v.y * 1.5 + v.z * 0.9 + seed * 2, 4, seed);
    const ridge = 1 - Math.abs(fbm(v.x * 2.6 + seed, v.z * 2.6 - v.y * 1.3, 3, seed + 5) * 2 - 1);
    v.multiplyScalar(0.80 + n * 0.40 + ridge * 0.10);
    v.y *= 0.74;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

function rocks(stones) {
  const tex = rockTextures();
  const mat = applyWaterLook(new THREE.MeshStandardMaterial({ map: tex.map, normalMap: tex.normalMap, roughness: 0.82, metalness: 0.02 }));
  const geos = [rockGeometry(3), rockGeometry(17), rockGeometry(41)];
  const spots = stones;
  const group = new THREE.Group();
  geos.forEach((geo, gi) => {
    const mine = spots.filter((_, i) => i % geos.length === gi);
    const mesh = new THREE.InstancedMesh(geo, mat, mine.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    mine.forEach(([x, z, sx, sy, sz, yaw], i) => {
      p.set(x, sandHeight(x, z) - sy * 0.28, z);              // settled into the sand
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw); s.set(sx, sy, sz);
      m.compose(p, q, s); mesh.setMatrixAt(i, m);
    });
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  });
  group.add(pebbles(mat, stones.length > 4 ? 110 : 70));
  return group;
}

/** A tapering, slightly irregular tube along a curve — one driftwood branch. */
function branch(points, r0, r1, radial = 10) {
  const curve = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
  const N = 44, frames = curve.computeFrenetFrames(N, false), pos = [], nor = [], uv = [], idx = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N, pnt = curve.getPointAt(t), r = r0 + (r1 - r0) * t;
    for (let j = 0; j <= radial; j++) {
      const a = j / radial * Math.PI * 2;
      const nrm = frames.normals[i].clone().multiplyScalar(Math.cos(a)).addScaledVector(frames.binormals[i], Math.sin(a));
      const knot = 1 + 0.07 * Math.sin(a * 5 + t * 24) + 0.10 * (fbm(Math.cos(a) * 2 + t * 9, Math.sin(a) * 2 + t * 3, 2) - 0.5);
      pos.push(pnt.x + nrm.x * r * knot, pnt.y + nrm.y * r * knot, pnt.z + nrm.z * r * knot);
      nor.push(nrm.x, nrm.y, nrm.z); uv.push(j / radial * 1.5, t * 5);
    }
  }
  for (let i = 0; i < N; i++) for (let j = 0; j < radial; j++) {
    const a = i * (radial + 1) + j, b = a + radial + 1;
    // counter-clockwise seen from outside, so the outer surface faces the viewer
    idx.push(a, a + 1, b, b, a + 1, b + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  return geo;
}

function driftwood() {
  const tex = woodTexture(); tex.map.repeat.set(1, 1); tex.normalMap.repeat.set(1, 1);
  const mat = applyWaterLook(new THREE.MeshStandardMaterial({ map: tex.map, normalMap: tex.normalMap, roughness: 0.70, metalness: 0 }));
  const group = new THREE.Group();
  for (const [pts, r0, r1] of WOOD_BRANCHES) {
    const mesh = new THREE.Mesh(branch(pts, r0, r1), mat);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

// A unit blade standing on y = 0 (1 wide, 1 tall) with aH = height fraction for the sway shader.
function bladeGeometry(widthSegments = 3, heightSegments = 12, crossed = false) {
  let geo = new THREE.PlaneGeometry(1, 1, widthSegments, heightSegments).translate(0, 0.5, 0);
  if (crossed) {
    const other = new THREE.PlaneGeometry(1, 1, widthSegments, heightSegments).translate(0, 0.5, 0).rotateY(Math.PI / 2);
    geo = mergeGeometriesPair(geo, other);
  }
  const aH = new Float32Array(geo.attributes.position.count);
  for (let i = 0; i < aH.length; i++) aH[i] = geo.attributes.position.getY(i);
  geo.setAttribute("aH", new THREE.BufferAttribute(aH, 1));
  return geo;
}
function mergeGeometriesPair(a, b) {
  const byName = (g) => { const o = {}; for (const k of Object.keys(g.attributes)) o[k] = Array.from(g.attributes[k].array); return o; };
  const A = byName(a), B = byName(b), out = new THREE.BufferGeometry();
  for (const k of Object.keys(A)) out.setAttribute(k, new THREE.Float32BufferAttribute(A[k].concat(B[k]), a.attributes[k].itemSize));
  const ia = Array.from(a.index.array), ib = Array.from(b.index.array), off = a.attributes.position.count;
  out.setIndex(ia.concat(ib.map((i) => i + off)));
  return out;
}

function plantInstances(geometry, material, map, items, { sway = 0.8 } = {}) {
  const mesh = new THREE.InstancedMesh(geometry, material, items.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), p = new THREE.Vector3(), c = new THREE.Color();
  items.forEach((it, i) => {
    e.set(it.tiltX || 0, it.rotY || 0, it.tiltZ || 0); q.setFromEuler(e);
    s.set(it.w, it.h, 1); p.set(it.x, it.y, it.z);
    m.compose(p, q, s); mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, c.setScalar(0.78 + Math.random() * 0.40));               // natural variation in tone
  });
  mesh.castShadow = mesh.receiveShadow = true;
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.45 });
  applySway(depth, { amount: sway });
  mesh.customDepthMaterial = depth;
  return mesh;
}

function leafMaterial(map, sway) {
  const mat = new THREE.MeshStandardMaterial({ map, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.5, metalness: 0, emissive: 0x16381c, emissiveIntensity: 0.22 });
  applyWaterLook(mat);
  applySway(mat, { amount: sway });
  return mat;
}

function plants(stoneBoxes = []) {
  const group = new THREE.Group();
  const place = (x, z) => sandHeight(x, z) - 0.12;
  const blocked = (x, z) => overStone(x, z, stoneBoxes);
  const spread = (n, x0, x1, z0, z1, h0, h1, wRatio, seed, tilt = 0.16, clusters = 1) => {
    const r = rnd16(seed), items = [];
    // plants grow in clumps: pick a few cluster centres and scatter around them
    const centres = Array.from({ length: clusters }, (_, i) => ({
      x: x0 + (i + 0.5) * (x1 - x0) / clusters + (r() - 0.5) * (x1 - x0) / clusters * 0.35, z: z0 + (0.2 + 0.6 * r()) * (z1 - z0),
    }));
    for (let i = 0; i < n; i++) {
      let x, z, tries = 0;
      const c = centres[Math.floor(r() * clusters)];
      do {
        x = c.x + (r() + r() - 1) * (x1 - x0) / clusters * 0.6;
        z = c.z + (r() + r() - 1) * (z1 - z0) * 0.5;
        x = Math.min(x1, Math.max(x0, x)); z = Math.min(z1, Math.max(z0, z));
      } while (blocked(x, z) && ++tries < 14);                  // nothing sprouts out of a stone
      if (blocked(x, z)) continue;
      const y = place(x, z);
      const h = Math.min(h0 + r() * (h1 - h0), TANK.water - 0.8 - y);       // never poke through the water surface
      if (h < h0 * 0.5) continue;
      items.push({ x, z, y, h, w: Math.max(h * wRatio, 0.2), rotY: r() * Math.PI, tiltX: (r() - 0.5) * tilt, tiltZ: (r() - 0.5) * tilt });
    }
    return items;
  };
  // ribbon plants (Vallisneria-like) in the two back corners
  const ribbonMap = leafTexture("ribbon");
  const ribbonMat = leafMaterial(ribbonMap, 1.0);
  group.add(plantInstances(bladeGeometry(3, 14), ribbonMat, ribbonMap, spread(48, -14.4, -8.2, -10.4, -6.8, 12, 16.5, 0.13, 101, 0.16, 3), { sway: 1.1 }));
  group.add(plantInstances(bladeGeometry(3, 14), ribbonMat, ribbonMap, spread(36, 6.8, 14.4, -10.2, -6.4, 10, 15, 0.13, 202, 0.16, 2), { sway: 1.1 }));
  // fine stem plants behind and between the stones
  const stemMap = leafTexture("stem");
  group.add(plantInstances(bladeGeometry(1, 8, true), leafMaterial(stemMap, 0.6), stemMap, spread(44, 1.6, 10.4, -6.4, -1.6, 8.5, 13.0, 0.62, 303, 0.10, 2), { sway: 0.6 }));
  // broad leaves around the driftwood roots
  const broadMap = leafTexture("broad");
  group.add(plantInstances(bladeGeometry(3, 8), leafMaterial(broadMap, 0.35), broadMap, spread(13, -9.2, -3.6, -7.4, -2.2, 4.6, 6.6, 0.72, 404, 0.5, 2), { sway: 0.35 }));
  // short carpet along the front-left
  const carpetMap = leafTexture("carpet");
  group.add(plantInstances(bladeGeometry(2, 4), leafMaterial(carpetMap, 0.16), carpetMap, spread(470, -14.6, 4.6, 3.6, 9.9, 1.4, 2.4, 1.1, 505, 0.3), { sway: 0.16 }));
  return group;
}

/** Soft dark patches that seat the stones and the driftwood on the sand. */
function contactShadows(stones) {
  const group = new THREE.Group();
  const c = document.createElement("canvas"); c.width = c.height = 64;
  const g = c.getContext("2d"), rg = g.createRadialGradient(32, 32, 4, 32, 32, 32);
  rg.addColorStop(0, "rgba(8,10,6,0.5)"); rg.addColorStop(0.6, "rgba(8,10,6,0.26)"); rg.addColorStop(1, "rgba(8,10,6,0)");
  g.fillStyle = rg; g.fillRect(0, 0, 64, 64);
  const mat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false });
  const add = (x, z, r) => {
    const geo = new THREE.CircleGeometry(r, 24).rotateX(-Math.PI / 2), p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, sandHeight(p.getX(i) + x, p.getZ(i) + z) + 0.06);     // follow the sand surface
    geo.translate(x, 0, z);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 1;
    group.add(mesh);
  };
  for (const [x, z, sx, , sz] of stones) add(x, z, Math.max(sx, sz) * 1.1);
  group.userData.add = add;                                       // used for the driftwood once it is known
  return group;
}

/**
 * Build the aquascape in the requested style. Resolves once the plant models are in place; if
 * they cannot be loaded the procedural driftwood and foliage are used instead, so the tank is
 * never empty. The keep-out boxes for the fish are stored on `group.userData.keepOut`.
 */
export async function createAquascape({ style: styleKey = DEFAULT_AQUASCAPE, lod = 1 } = {}) {
  const style = aquascapeStyle(styleKey), stones = stonesFor(style), stoneBoxes = stones.map(stoneBox);
  const group = new THREE.Group();                                // children order: substrate, contact shadows, rocks, driftwood, plants
  const shadows = contactShadows(stones);
  group.add(substrate(), shadows, rocks(stones));
  let woodPart = new THREE.Group(), plantPart = new THREE.Group();
  let built = null;
  try {
    built = createFlora(await loadFlora(), lod, { style, stoneBoxes });
    if (built.woodMesh) {
      woodPart.add(built.woodMesh);
      shadows.userData.add(built.wood.x, built.wood.z, built.wood.radius);
    }
    plantPart = built.plantGroup;
    for (const m of built.moss) shadows.userData.add(m.x, m.z, m.s * 1.6);
    group.userData.modelPlants = true;
  } catch (err) {
    console.warn("3D plant models could not be loaded — using procedural plants instead.", err);
    if (style.wood) {
      woodPart = driftwood();
      for (const [pts, r0] of WOOD_BRANCHES) for (const e of [pts[0], pts[pts.length - 1]]) shadows.userData.add(e[0], e[2], r0 * 2.2 + 0.5);
    }
    plantPart = plants(stoneBoxes);                               // procedural stand-in
  }
  group.add(woodPart, plantPart);
  Object.assign(group.userData, { style: style.key, name: style.name, stoneBoxes, keepOut: keepOutFor(style, built && built.wood) });
  return group;
}
