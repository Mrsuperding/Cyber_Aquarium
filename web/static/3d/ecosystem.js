// Link between the 3D aquarium and the ecosystem running on the server (phase 3).
//
// The ecosystem (core/) stays the single source of truth: positions, speeds, species, hunger
// and food arrive as JSON over the same WebSocket the 2D console uses, and every change the user
// makes goes through the same HTTP API. This module only *renders* that data:
//   • maps the ecosystem's 2-D world (960 × 600 px) onto the 3-D tank,
//   • gives each fish a depth of its own so the school fills the water,
//   • nudges the rendered position if a fish would pass through a stone or the driftwood.
import * as THREE from "three";
import { TANK } from "./tank.js";
import { species3d } from "./species3d.js";
import { FishView, loadFishModel, clamp } from "./fishview.js";

/** The ecosystem's 2-D world in pixels (see simulator/main.py: AQUARIUM_W / AQUARIUM_H). */
export const ECOSYSTEM = { width: 960, height: 600 };
const PX_TO_CM = 27 / 960;                                        // tank units per ecosystem pixel (horizontal)
const wrapAngle = (a) => ((a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;   // …−π … +π
const SWIM_BAND = { top: TANK.water - 2.0, bottom: 4.6 };         // vertical band the fish are drawn in (cm)

/** Ecosystem pixel coordinates → tank space. x: left…right, y: top (surface) … bottom (sand). */
export function toTank(x, y) {
  return {
    x: (x / ECOSYSTEM.width - 0.5) * (TANK.width - 3.4),
    y: SWIM_BAND.top - (y / ECOSYSTEM.height) * (SWIM_BAND.top - SWIM_BAND.bottom),
  };
}
/** Tank space (cm) → the ecosystem's horizontal pixel coordinate (for feeding at a spot). */
export function toEcosystemX(xCm) {
  return (xCm / (TANK.width - 3.4) + 0.5) * ECOSYSTEM.width;
}

// ── HTTP API of the web console (unchanged; shared with the 2D page) ────────
async function post(path, body) {
  const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.json();
}
export const api = {
  species: async () => (await fetch("/api/species")).json(),
  config: async () => (await fetch("/api/config")).json(),
  feed: (amount, xPx) => post("/api/feed", { amount, x: xPx }),
  clearFood: () => post("/api/food/clear"),
  addFish: (species, count = 1) => post("/api/fish/add", { species, count }),
  removeFish: (fishId) => post("/api/fish/remove", { fish_id: fishId }),
  clearFish: () => post("/api/fish/clear"),
  setConfig: (cfg) => post("/api/config", cfg),
};

/** subscribe({ onState, onConnection }) → { close() }; reconnects by itself. */
export function subscribe({ onState, onConnection }) {
  let ws = null, closed = false;
  const open = () => {
    if (closed) return;
    const proto = location.protocol === "https:" ? "wss" : "ws";
    ws = new WebSocket(`${proto}://${location.host}/ws`);
    ws.onopen = () => onConnection && onConnection(true);
    ws.onclose = () => { onConnection && onConnection(false); if (!closed) setTimeout(open, 2000); };
    ws.onmessage = (e) => { try { onState(JSON.parse(e.data)); } catch (err) { console.warn("bad ecosystem packet", err); } };
  };
  open();
  return { close() { closed = true; ws && ws.close(); } };
}

// ── obstacle handling (hardscape only: plants are soft and may be swum through) ───────────
/**
 * Smallest move that takes a point out of every box, expanded by `radius`. Moves towards the
 * front (the open water) or upwards are preferred over backwards / downwards.
 */
export function resolveObstacles(p, boxes, radius) {
  for (const b of boxes) {
    const min = b.min, max = b.max;
    if (p.x < min[0] - radius || p.x > max[0] + radius || p.y < min[1] - radius || p.y > max[1] + radius || p.z < min[2] - radius || p.z > max[2] + radius) continue;
    const moves = [
      { axis: "z", d: max[2] + radius - p.z + 0.01 },                 // towards the front glass
      { axis: "y", d: max[1] + radius - p.y + 0.01 },                 // up
      { axis: "x", d: (p.x < (min[0] + max[0]) / 2 ? min[0] : max[0]) + (p.x < (min[0] + max[0]) / 2 ? -radius : radius) - p.x },
      { axis: "z", d: min[2] - radius - p.z - 0.01 },                 // backwards
      { axis: "y", d: min[1] - radius - p.y - 0.01 },                 // down
    ];
    const bias = { z: 1, y: 1.15, x: 1.9 };                            // moving sideways reads as a stutter; use it last
    moves.sort((a, b) => Math.abs(a.d) * bias[a.axis] - Math.abs(b.d) * bias[b.axis]);
    p[moves[0].axis] += moves[0].d;
  }
  p.y = Math.max(p.y, 2.2);
  return p;
}

// ── the fish in the tank ──────────────────────────────────────────────────
/** Renders the ecosystem's fish. Call `sync(state)` on every ecosystem packet and `update(dt, t)` per frame. */
export class TankFish {
  constructor(scene) {
    this.scene = scene;
    this.views = new Map();            // id → { view, cur: Vector3, depth, phase, lastYaw }
    this.pending = new Map();          // id → species while its model loads
    this.hard = [];                    // solid keep-out boxes
    this.state = null;
    this.models = new Map();           // species key → loaded model
  }
  /** keep-out boxes of the current aquascape (see aquascape.js → keepOutFor). */
  setObstacles(boxes) { this.hard = boxes.filter((b) => b.kind !== "plants"); }

  sync(state) {
    this.state = state;
    const alive = new Set(), retired = new Set();
    for (const f of state.fish) {
      alive.add(f.id);
      const spec = species3d(f.species);
      if (spec.retired) { retired.add(f.id); continue; }                // no model for this species in 3D
      if (this.views.has(f.id) || this.pending.has(f.id)) continue;
      this.pending.set(f.id, f.species);
      loadFishModel(spec).then((model) => {
        this.models.set(f.species, model);
        if (!this.pending.has(f.id)) return;                           // removed while loading
        this.pending.delete(f.id);
        const start = toTank(f.x, f.y);
        const view = new FishView(model, { bodyLength: f.size * spec.lengthPerSize });
        const depth = 1.0 + Math.random() * 7.4;
        view.root.position.set(start.x, start.y, depth);
        this.scene.add(view.root);
        const yaw = Math.atan2(f.vy, f.vx);                            // start facing the way it is moving
        view.root.rotation.set(0, yaw, 0);
        this.views.set(f.id, { view, cur: new THREE.Vector3(start.x, start.y, depth), depth, phase: Math.random() * 6.28, target: new THREE.Vector3(), yaw, heading: new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)) });
      }).catch((err) => console.warn("fish model failed to load", f.species, err));
    }
    for (const id of [...this.views.keys()]) if (!alive.has(id) || retired.has(id)) { this.views.get(id).view.dispose(); this.views.delete(id); }
    for (const id of [...this.pending.keys()]) if (!alive.has(id) || retired.has(id)) this.pending.delete(id);
    this.retired = retired.size;
  }

  get count() { return this.views.size; }

  update(dt, t) {
    if (!this.state) return;
    const k = 1 - Math.exp(-dt * 9);                                   // smooth follow between 10 Hz packets
    const timeScale = this.state.speed_scale ?? 1;                     // the server advances the world by this factor
    for (const f of this.state.fish) {
      const r = this.views.get(f.id);
      if (!r) continue;
      const spec = species3d(f.species), v = r.view;
      const size = f.size * spec.lengthPerSize;
      if (Math.abs(size - v.bodyLength) > 0.01) v.setSize(size);       // growth
      const p = toTank(f.x, f.y);
      const depth = r.depth + Math.sin(t * 0.13 + r.phase) * 1.1;      // gentle front/back drift for parallax
      r.target.set(p.x, p.y - v.bodyLength * 0.18, depth);
      resolveObstacles(r.target, this.hard, v.bodyLength * 0.42);
      r.target.z = Math.min(r.target.z, TANK.depth / 2 - 2.2);
      r.cur.lerp(r.target, k);

      // Heading: follow the ecosystem's direction of travel, but turn like a fish — a limited
      // turning rate and no flips while the fish is (nearly) standing still.
      const speedRaw = Math.hypot(f.vx, f.vy) * PX_TO_CM;              // tank units / s at speed 1×
      const hasSwim = typeof f.swim_phase === "number";                 // the ecosystem reports the swim (core/motion.py)
      if (hasSwim ? Math.abs(Math.cos(f.heading)) + speedRaw > 0.12 : speedRaw > 0.12) {
        // which way the fish faces (left / right across the tank): its own heading when the
        // ecosystem reports it, otherwise its direction of travel
        r.heading.set(hasSwim ? Math.cos(f.heading) : f.vx, hasSwim ? 0 : -f.vy, 0).normalize();
      }
      const targetYaw = Math.atan2(-r.heading.z, r.heading.x);
      const maxTurn = 7 / (1 + 0.25 * v.bodyLength);                   // rad / s; larger fish turn more slowly
      const step = clamp(wrapAngle(targetYaw - r.yaw), -maxTurn * dt, maxTurn * dt);
      r.yaw += step;
      const turn = step / Math.max(dt, 1e-3);
      const heading = new THREE.Vector3(Math.cos(r.yaw), 0, -Math.sin(r.yaw));
      const swim = hasSwim ? { phase: f.swim_phase, frequency: f.swim_frequency, tail: f.tail_amplitude, finPhase: f.fin_phase,
                               glide: f.glide_factor, blend: f.animation_blend, bend: f.turn_bend || 0 } : undefined;
      v.update({ position: r.cur, heading, yaw: r.yaw, speed: speedRaw * timeScale, turn, effort: 0.9, swim }, dt);
    }
  }

  /** positions of the fish in tank space, for clicks and tests */
  positions() {
    return [...this.views.entries()].map(([id, r]) => ({ id, species: this.state && (this.state.fish.find((f) => f.id === id) || {}).species, p: r.cur.clone() }));
  }
}

// ── food pellets ─────────────────────────────────────────────────────────
export class TankFood {
  constructor(scene) {
    const geo = new THREE.SphereGeometry(0.06, 10, 8);               // ≈ 3 mm pellets
    const mat = new THREE.MeshStandardMaterial({ color: 0xd9b25f, roughness: 0.8 });
    this.mesh = new THREE.InstancedMesh(geo, mat, 120);
    this.mesh.frustumCulled = false;
    this.n = 0;
    scene.add(this.mesh);
    this.m = new THREE.Matrix4();
  }
  sync(state) {
    const list = (state && state.food_positions) || [];
    this.n = Math.min(list.length, 120);
    for (let i = 0; i < this.n; i++) {
      const p = toTank(list[i][0], list[i][1]);
      this.m.makeTranslation(p.x, p.y, 3.2 + (i % 3) * 0.9);           // pellets sink in the open water in front
      this.mesh.setMatrixAt(i, this.m);
    }
    this.mesh.count = this.n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
