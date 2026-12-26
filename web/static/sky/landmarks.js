// The landmarks of the witch's island, built procedurally: a harbour village, her cottage with
// its tower, a windmill, a ring of standing stones, a lighthouse, and a small island that floats
// above the peak. They stand on their own in the world scene with a pair of lights that follow
// the same sun and sky as everything else (uSunColor / uAmbSky / uAmbGround, see core/ctx.js).
//
// Scale: a house here is about twice real size. From the overview camera, 4.7 km out, a
// true-to-scale cottage would be a single pixel; at this size the village, the mill and the
// lighthouse still read as the things they are when the whole island is in the frame.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

const S = 2.2;                                   // story-book scale of the buildings
const clamp = THREE.MathUtils.clamp, smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const rnd = (seed) => () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };

/** A gabled roof: a prism as long as the house (x), with eaves. */
function gable(w, d, h, over) {
  const x = w / 2 + over, z = d / 2 + over, p = [];
  // two slopes (quads) and the two gable-end triangles
  const quad = (a, b, c, e) => p.push(...a, ...b, ...c, ...a, ...c, ...e);
  quad([-x, 0, z], [x, 0, z], [x, h, 0], [-x, h, 0]);
  quad([x, 0, -z], [-x, 0, -z], [-x, h, 0], [x, h, 0]);
  p.push(x, 0, z, x, 0, -z, x, h, 0, -x, 0, -z, -x, 0, z, -x, h, 0);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
  g.computeVertexNormals();
  return g;
}

/** One material per surface type; every box of that type in a landmark is merged into one mesh. */
function kit() {
  const bags = new Map();
  const put = (mat, geo, x, y, z, ry = 0) => {
    const g = geo.clone();
    g.deleteAttribute("uv");                                  // no textures here: keep every geometry alike for merging
    if (ry) g.rotateY(ry);
    g.translate(x, y, z);
    if (!bags.has(mat)) bags.set(mat, []);
    bags.get(mat).push(g);
    geo.dispose();
  };
  return {
    put,
    build(materials) {
      const group = new THREE.Group();
      for (const [name, geos] of bags) {
        const mesh = new THREE.Mesh(mergeGeometries(geos, false), materials[name]);
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        group.add(mesh);
        geos.forEach((g) => g.dispose());
      }
      bags.clear();
      return group;
    },
  };
}

export class Landmarks {
  constructor(terrain) {
    this.terrain = terrain;
    this.group = new THREE.Group();
    this.r = rnd(77);
    // the things that move or glow
    this.windows = new THREE.MeshStandardMaterial({ color: 0x3a2a1c, roughness: 0.5, emissive: 0xffb44d, emissiveIntensity: 0 });
    this.beamMat = new THREE.MeshBasicMaterial({ color: 0xffe6a8, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    this.materials = {
      wall: new THREE.MeshStandardMaterial({ color: 0xe8dcc0, roughness: 0.92 }),
      wall2: new THREE.MeshStandardMaterial({ color: 0xd9c2a0, roughness: 0.92 }),
      timber: new THREE.MeshStandardMaterial({ color: 0x6a4a30, roughness: 0.8 }),
      roof: new THREE.MeshStandardMaterial({ color: 0xb4553a, roughness: 0.86 }),
      roofBlue: new THREE.MeshStandardMaterial({ color: 0x4d6578, roughness: 0.8 }),
      stone: new THREE.MeshStandardMaterial({ color: 0x8c8b84, roughness: 0.95 }),
      white: new THREE.MeshStandardMaterial({ color: 0xf1efe6, roughness: 0.7 }),
      red: new THREE.MeshStandardMaterial({ color: 0xc23b2c, roughness: 0.7 }),
      grass: new THREE.MeshStandardMaterial({ color: 0x5f9440, roughness: 1 }),
      rock: new THREE.MeshStandardMaterial({ color: 0x6f6a62, roughness: 1 }),
      leaf: new THREE.MeshStandardMaterial({ color: 0x2f6b3a, roughness: 0.95 }),
      wood: new THREE.MeshStandardMaterial({ color: 0x7a5636, roughness: 0.85 }),
      window: this.windows,
    };
    // lights for everything above: the same sun and sky the terrain and the witch use
    this.sun = new THREE.DirectionalLight(0xffffff, Math.PI);
    this.sky = new THREE.HemisphereLight(0xffffff, 0x404040, Math.PI * 0.55);
    this.group.add(this.sun, this.sun.target, this.sky);
    this.places = {};
    this.spinners = [];
  }

  height(x, z) { return this.terrain.heightAt(x, z); }

  /** The most level spot between r0 and r1 metres of (cx, cz) whose height is in [hMin, hMax]. */
  flatSpot(cx, cz, r0, r1, hMin, hMax, seed = 1) {
    const r = rnd(seed);
    let best = null;
    for (let i = 0; i < 420; i++) {
      const a = r() * Math.PI * 2, d = r0 + r() * (r1 - r0), x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
      const h = this.height(x, z);
      if (h < hMin || h > hMax) continue;
      const slope = Math.max(Math.abs(this.height(x + 14, z) - h), Math.abs(this.height(x, z + 14) - h), Math.abs(this.height(x + 10, z + 10) - h));
      if (!best || slope < best.slope) best = { x, z, h, slope };
    }
    return best || { x: cx, z: cz, h: this.height(cx, cz), slope: 1 };
  }

  cottage(k, x, y, z, ry, opt = {}) {
    const r = this.r, w = (7 + r() * 3) * S, d = (5.5 + r() * 2) * S, h = 3.2 * S;
    const wall = r() < 0.5 ? "wall" : "wall2", roof = r() < 0.72 ? "roof" : "roofBlue";
    const place = (name, geo, lx, ly, lz) => {
      // local (x along the front) → world, turned by ry around the house's centre
      const c = Math.cos(ry), s = Math.sin(ry);
      k.put(name, geo, x + lx * c + lz * s, y + ly, z - lx * s + lz * c, ry);
    };
    place("stone", new THREE.BoxGeometry(w + 0.9, 1.6, d + 0.9), 0, 0.8, 0);             // plinth: hides the slope
    place(wall, new THREE.BoxGeometry(w, h, d), 0, h / 2, 0);
    place(roof, gable(w, d, 2.6 * S, 0.7 * S), 0, h, 0);
    place("timber", new THREE.BoxGeometry(1.3, 2.3 * S, 0.3), 0, 1.15 * S, d / 2 + 0.05);   // door
    for (const sx of [-0.3, 0.3]) {
      place("window", new THREE.BoxGeometry(1.1 * S, 1.2 * S, 0.2), w * sx, h * 0.62, d / 2 + 0.04);
      place("window", new THREE.BoxGeometry(0.2, 1.2 * S, 1.1 * S), (w / 2 + 0.04) * Math.sign(sx), h * 0.62, 0);
    }
    place("stone", new THREE.BoxGeometry(1.0 * S, 3.4 * S, 1.0 * S), w * 0.28, h + 1.5 * S, 0);   // chimney
    if (opt.pier) place("wood", new THREE.BoxGeometry(w * 0.6, 0.35, 3 * S), 0, 0.1, d / 2 + 1.5 * S);
  }

  build() {
    const T = this;
    const k = kit();
    const r2 = this.r;

    // ── the harbour village on the shore of the lagoon ──
    const bay = this.flatSpot(250, 1500, 0, 520, 6, 30, 11);
    this.centre = { village: bay };
    let n = 0;
    for (let i = 0; i < 90 && n < 17; i++) {
      const a = r2() * Math.PI * 2, d = 22 + r2() * 120, x = bay.x + Math.cos(a) * d, z = bay.z + Math.sin(a) * d, h = this.height(x, z);
      if (h < 4 || h > 46) continue;
      this.cottage(k, x, h - 0.5, z, Math.atan2(bay.x - x, bay.z - z) + (r2() - 0.5) * 0.5, { pier: r2() < 0.25 });
      n++;
    }
    // ── the lighthouse on its headland ──
    const lh = this.flatSpot(-1654, -1375, 0, 120, 60, 220, 5);
    {
      const y = this.height(lh.x, lh.z) - 0.6;
      k.put("stone", new THREE.CylinderGeometry(4.6 * S, 5.2 * S, 1.4, 20), lh.x, y + 0.7, lh.z);
      k.put("white", new THREE.CylinderGeometry(2.1 * S, 3.0 * S, 15 * S, 18), lh.x, y + 7.5 * S + 0.8, lh.z);
      k.put("red", new THREE.CylinderGeometry(2.52 * S, 2.62 * S, 2.0 * S, 18), lh.x, y + 8.2 * S + 0.8, lh.z);
      k.put("stone", new THREE.CylinderGeometry(2.6 * S, 2.6 * S, 0.5, 18), lh.x, y + 15.2 * S + 0.8, lh.z);
      this.lighthouse = new THREE.Vector3(lh.x, y + 17.2 * S + 0.8, lh.z);
    }
    // ── her cottage, with a tower, below the peak ──
    const home = this.flatSpot(926, 38, 90, 300, 150, 440, 3);
    {
      const y = this.height(home.x, home.z) - 0.5;
      this.cottage(k, home.x, y, home.z, r2() * 6.28);
      k.put("stone", new THREE.CylinderGeometry(2.6 * S, 2.9 * S, 9 * S, 14), home.x - 7 * S, y + 4.5 * S, home.z - 2 * S);
      k.put("roof", new THREE.ConeGeometry(3.4 * S, 3.4 * S, 14), home.x - 7 * S, y + 10.6 * S, home.z - 2 * S);
      for (let i = 0; i < 3; i++) k.put("window", new THREE.BoxGeometry(0.5, 1.0 * S, 0.5), home.x - 7 * S + Math.cos(i * 2.1) * 2.75 * S, y + (4 + i * 2) * S, home.z - 2 * S + Math.sin(i * 2.1) * 2.75 * S);
      this.centre.home = { x: home.x, z: home.z };
    }
    // ── the windmill out west ──
    const mill = this.flatSpot(-1500, 300, 0, 420, 40, 220, 7);
    {
      const y = this.height(mill.x, mill.z) - 0.5;
      k.put("wall2", new THREE.CylinderGeometry(3.0 * S, 4.0 * S, 11 * S, 14), mill.x, y + 5.5 * S, mill.z);
      k.put("roof", new THREE.ConeGeometry(3.6 * S, 2.6 * S, 14), mill.x, y + 12.1 * S, mill.z);
      k.put("window", new THREE.BoxGeometry(0.9 * S, 1.1 * S, 0.3), mill.x, y + 6 * S, mill.z + 3.6 * S);
      this.centre.mill = { x: mill.x, z: mill.z, y: y + 10.4 * S };
    }
    // ── the ring of standing stones on the massif ──
    const ring = this.flatSpot(980, -90, 60, 620, 180, 440, 9);
    {
      const R = 11 * S;
      for (let i = 0; i < 9; i++) {
        const a = i / 9 * Math.PI * 2, x = ring.x + Math.cos(a) * R, z = ring.z + Math.sin(a) * R, y = this.height(x, z);
        const g = new THREE.CylinderGeometry(0.7 * S, 1.1 * S, (3.6 + r2() * 1.4) * S, 6);
        g.rotateZ((r2() - 0.5) * 0.25);
        g.rotateX((r2() - 0.5) * 0.25);
        k.put("stone", g, x, y + 1.8 * S, z);
      }
      this.centre.ring = { x: ring.x, z: ring.z, y: this.height(ring.x, ring.z) };
    }
    this.group.add(k.build(this.materials));

    // ── the lighthouse beam: a long soft cone that turns after dark ──
    this.beam = new THREE.Mesh(new THREE.ConeGeometry(9, 620, 10, 1, true), this.beamMat);
    this.beam.geometry.translate(0, -310, 0);                 // apex at the lamp, opening outwards
    const beamPivot = new THREE.Group();
    this.beam.rotation.z = Math.PI / 2 - 0.06;                 // almost level, dipping a little
    this.beam.position.x = 0;
    beamPivot.add(this.beam);
    beamPivot.position.copy(this.lighthouse);
    this.lamp = new THREE.Mesh(new THREE.CylinderGeometry(1.9 * S, 1.9 * S, 2.0 * S, 12), this.windows);
    this.lamp.position.copy(this.lighthouse).y -= 1.0 * S;
    this.group.add(beamPivot, this.lamp);
    this.spinners.push({ node: beamPivot, axis: "y", rate: 0.55, only: "night" });

    // ── the windmill's sails ──
    const sails = new THREE.Group();
    const hub = new THREE.CylinderGeometry(0.5 * S, 0.5 * S, 1.2 * S, 8);
    hub.rotateX(Math.PI / 2);
    sails.add(new THREE.Mesh(hub, this.materials.wood));
    for (let i = 0; i < 4; i++) {
      const arm = new THREE.Group();
      const spar = new THREE.Mesh(new THREE.BoxGeometry(0.4 * S, 8.5 * S, 0.3 * S), this.materials.wood);
      spar.position.y = 4.2 * S;
      const canvas = new THREE.Mesh(new THREE.BoxGeometry(1.9 * S, 6.2 * S, 0.08), this.materials.white);
      canvas.position.set(1.1 * S, 4.8 * S, 0);
      arm.add(spar, canvas);
      arm.rotation.z = i * Math.PI / 2;
      sails.add(arm);
    }
    sails.position.set(this.centre.mill.x, this.centre.mill.y, this.centre.mill.z + 3.6 * S);
    this.group.add(sails);
    this.spinners.push({ node: sails, axis: "z", rate: 0.5, only: "day" });

    // ── the floating isle above the peak ──
    const isle = new THREE.Group();
    const top = new THREE.Mesh(new THREE.CylinderGeometry(17, 19, 2.4, 16), this.materials.grass);
    const under = new THREE.Mesh(new THREE.ConeGeometry(18, 30, 14), this.materials.rock);
    under.rotation.x = Math.PI;
    under.position.y = -16;
    isle.add(top, under);
    for (const [dx, dz, s] of [[-5, 2, 1.3], [6, -4, 1.0], [2, 7, 0.8]]) {
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.7, 4, 7), this.materials.wood);
      const crown = new THREE.Mesh(new THREE.ConeGeometry(3.4, 8, 8), this.materials.leaf);
      trunk.position.set(dx, 3.2, dz);
      crown.position.set(dx, 8.5, dz);
      trunk.scale.setScalar(s);
      crown.scale.setScalar(s);
      isle.add(trunk, crown);
    }
    const peak = this.height(926, 38);
    isle.position.set(926, peak + 250, 38);
    this.group.add(isle);
    this.floaters = [{ node: isle, base: isle.position.y, amp: 4, rate: 0.25, phase: 0 }];
    for (let i = 0; i < 5; i++) {
      const chip = new THREE.Mesh(new THREE.DodecahedronGeometry(1.1 + r2() * 1.5, 0), this.materials.rock);
      this.group.add(chip);
      this.floaters.push({ node: chip, base: isle.position.y - 6 + r2() * 14, amp: 1.2, rate: 0.4 + r2() * 0.3, phase: r2() * 6.28, orbit: 24 + r2() * 14, speed: 0.08 + r2() * 0.06, cx: 926, cz: 38 });
    }
    this.centre.isle = { x: 926, z: 38, y: isle.position.y };
    return this;
  }

  /** Light, glow and motion for one frame. `U` holds the scene's sun and sky colours (core/ctx.js). */
  update(dt, time, hour, U) {
    // the same sun and sky as the rest of the scene (see Rider: lights for the sharp layer)
    const sc = U.uSunColor.value, sky = U.uAmbSky.value, gr = U.uAmbGround.value;
    this.sun.color.setRGB(sc.x, sc.y, sc.z);
    this.sky.color.setRGB(sky.x, sky.y, sky.z);
    this.sky.groundColor.setRGB(gr.x * 1.6, gr.y * 1.6, gr.z * 1.6);
    this.sun.position.copy(U.uSunDir.value).multiplyScalar(2500);
    // after dark the windows fill with lamplight and the lighthouse turns its beam
    const night = clamp(1 - smooth(6.1, 7.3, hour) + smooth(18.4, 19.5, hour), 0, 1);
    this.windows.emissiveIntensity = night * (2.6 + 0.25 * Math.sin(time * 7.3) * Math.sin(time * 2.1));
    this.beamMat.opacity = night * 0.085;
    this.beam.visible = night > 0.02;
    // the mill turns by day, the lighthouse beam by night
    for (const s of this.spinners) s.node.rotation[s.axis] += dt * s.rate * (s.only === "night" ? night : 1 - night * 0.8);
    for (const f of this.floaters) {
      f.node.position.y = f.base + Math.sin(time * f.rate + (f.phase || 0)) * f.amp;
      if (f.orbit) {
        const a = time * f.speed + f.phase;
        f.node.position.x = f.cx + Math.cos(a) * f.orbit;
        f.node.position.z = f.cz + Math.sin(a) * f.orbit;
      }
    }
  }
}
