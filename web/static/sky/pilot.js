// The witch's own pilot and behaviour.
//
// The flight model (src/player/flight.js) lets an outside autopilot fly the broom through
// `flight.auto`: every step this object gives a position, velocity and attitude, and the model
// keeps the books (turn rates, height above ground, …) for the rider, the wake and the effects.
//
// What she does:
//   cruise   flies between the island's places, circling each one for a while;
//   approach when called (or on a whim), flies up to the camera and stops in front of it;
//   visit    hovers there, looking at the pointer, greeting, reacting to being touched;
//   leave    turns away and resumes her route.
import * as THREE from "three";

const clamp = THREE.MathUtils.clamp;
const damp = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** Places she visits: (x, z) on the island, how high above the ground, how wide she circles, how long she stays. */
export const PLACES = [
  { name: "crown", x: 926, z: 38, agl: 75, r: 270, stay: 40 },        // below the peak
  { name: "bay", x: 250, z: 1760, agl: 24, r: 330, stay: 38 },        // the lagoon and the shore
  { name: "head", x: -1654, z: -1375, agl: 46, r: 230, stay: 34 },    // the lighthouse head
  { name: "mountain", x: 980, z: -90, agl: 120, r: 540, stay: 46 },   // a wide ring over the massif
  { name: "west", x: -1500, z: 300, agl: 22, r: 430, stay: 40 },      // low over the western meadows
];

export class Witch {
  constructor(terrain) {
    this.terrain = terrain;
    this.places = PLACES;
    this.state = "cruise";
    this.place = 0;
    this.timer = 0;
    this.speed = 30;
    this.yaw = 0;
    this.hover = new THREE.Vector3();            // where she hovers during a visit
    this.face = 0;                               // yaw while visiting: towards the camera
    this.gaze = new THREE.Vector2();             // head turn (x) and tilt (y), radians
    this.gesture = { wave: 0, hat: 0, lantern: 0, cape: 0, flip: 0 };  // 0 … 1 each, eased
    this.onArrive = null;
    this.onLeave = null;
    this.flip = 0;
    this._v = new THREE.Vector3();
  }

  /** How high to fly at (x, z): above the ground or the sea, never below `agl`. */
  heightAt(x, z, agl) {
    return Math.max(this.terrain.heightAt(x, z), 0) + agl;
  }

  /** Fly to the camera. `anchor` is a function giving the point to hover at (world space). */
  call(anchor) {
    if (this.state === "approach" || this.state === "visit") return false;
    this.anchor = anchor;
    this.state = "approach";
    return true;
  }

  leave() {
    if (this.state !== "visit" && this.state !== "approach") return;
    this.state = "leave";
    this.timer = 0;
    this.gesture.wave = this.gesture.hat = this.gesture.lantern = 0;
    this.gaze.set(0, 0);
    if (this.onLeave) this.onLeave();
  }

  /** She is touched at `local` (a point on the model, in her own frame): react to the part. */
  touch(local) {
    const g = this.gesture;
    if (local.y > 0.62) g.hat = 1;                           // the hat: a tap to set it right
    else if (local.y > 0.42) g.wave = 0.8;                   // the head: she waves back
    else if (local.y < -0.05 && local.z > 0) g.lantern = 1;  // the lantern: a big swing
    else if (local.y < 0.08 && Math.abs(local.x) < 0.07) this.flip = 1;           // the broom: a barrel roll
    else g.cape = 1;                                        // cape or body: the cape flares
  }

  /** @param flight the Flight state this object is the autopilot of. */
  step(dt, time, flight) {
    const g = this.gesture;
    for (const k of ["wave", "hat", "lantern", "cape"]) g[k] = Math.max(0, g[k] - dt * 0.55);
    // a barrel roll on the broom: one full turn in about 1.7 s
    if (this.flip > 0) {
      this.flip = Math.max(0, this.flip - dt * 0.6);
      flight.roll = this.flip === 0 ? 0 : (1 - this.flip) * Math.PI * 2;
    }

    if (this.state === "approach") {
      const p = this.anchor();
      this.hover.copy(p);
      const d = this._d(flight.pos, p);
      if (d > 5) {
        this._seek(flight, p, clamp(d * 0.7, 5, 22), dt, true);
      } else {
        // close in: she has too much way on to circle onto the spot, so she slides straight onto it
        const k = 1 - Math.exp(-dt * 2.4);
        flight.vel.set((p.x - flight.pos.x) * 2.4, (p.y - flight.pos.y) * 2.4, (p.z - flight.pos.z) * 2.4);
        flight.pos.x += (p.x - flight.pos.x) * k;
        flight.pos.y += (p.y - flight.pos.y) * k;
        flight.pos.z += (p.z - flight.pos.z) * k;
        this.speed = damp(this.speed, Math.min(d * 2.4, 6), 3, dt);
        this.yaw = this.yaw + wrap(this.face - this.yaw) * (1 - Math.exp(-dt * 2.5));
        flight.yaw = this.yaw;
        flight.pitch = damp(flight.pitch, 0, 4, dt);
        flight.roll = damp(flight.roll, 0, 4, dt);
        flight.speed = this.speed;
      }
      if (d < 0.3) {
        this.state = "visit";
        this.timer = 0;
        this.speed = 0;
        flight.pos.copy(p);
        flight.vel.set(0, 0, 0);
        g.wave = 1;
        if (this.onArrive) this.onArrive();
      }
      return;
    }

    if (this.state === "visit") {
      this.timer += dt;
      const p = this.anchor();
      // hold the spot with a slow bob; ease towards it if the camera moved
      const bob = Math.sin(time * 1.6) * 0.06;
      flight.pos.x = damp(flight.pos.x, p.x, 3, dt);
      flight.pos.y = damp(flight.pos.y, p.y + bob, 4, dt);
      flight.pos.z = damp(flight.pos.z, p.z, 3, dt);
      this.speed = damp(this.speed, 0, 4, dt);
      flight.vel.set(0, 0, 0);
      this.yaw = this.face;
      flight.yaw = this.yaw;
      flight.pitch = damp(flight.pitch, 0, 4, dt);
      if (this.flip === 0) flight.roll = damp(flight.roll, 0, 4, dt);
      flight.speed = this.speed;
      return;
    }

    if (this.state === "leave") {
      this.timer += dt;
      const P = this.places[this.place];
      this._seek(flight, this._v.set(P.x, this.placeY(P), P.z), 30, dt, false);
      if (this.timer > 6) this.state = "cruise";
      return;
    }

    // cruise: between the places, circling each for a while
    const P = this.places[this.place];
    const dx = flight.pos.x - P.x, dz = flight.pos.z - P.z, r = Math.hypot(dx, dz) || 1, want = P.r * (1 + 0.2 * Math.sin(time * 0.11));
    if (this.circling) {
      this.timer += dt;
      this._circle(flight, P, dx, dz, r, want, time, dt);
      if (this.timer > P.stay) { this.circling = false; this.place = (this.place + 1) % this.places.length; }
    } else {
      const high = Math.max(flight.pos.y - Math.max(this.terrain.heightAt(flight.pos.x, flight.pos.z), 0), 0);
      this._seek(flight, this._v.set(P.x, this.placeY(P), P.z), high < 18 ? 24 : 34, dt, false);
      if (r < want * 1.25) { this.circling = true; this.timer = 0; }
    }
  }

  /** Height she flies at around place P: an absolute height if it has one (the floating isle), else above the ground. */
  placeY(P) { return P.y !== undefined ? P.y : this.heightAt(P.x, P.z, P.agl); }

  _d(a, b) { return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z); }

  /** Steer towards `target` at `speed` m/s. `gentle`: a small, slow turn (used close to the camera). */
  _seek(flight, target, speed, dt, gentle) {
    const dx = target.x - flight.pos.x, dz = target.z - flight.pos.z, dxz = Math.hypot(dx, dz);
    const wantYaw = Math.atan2(dx, -dz);                    // her yaw: 0 = towards -z
    const turn = clamp(wrap(wantYaw - this.yaw) * 2.2, -(gentle ? 0.9 : 0.62), gentle ? 0.9 : 0.62);
    this.yaw = wrap(this.yaw + turn * dt);
    this.speed = damp(this.speed, speed, gentle ? 1.6 : 0.6, dt);
    const hs = dxz > 0.2 ? this.speed : 0;
    flight.pos.x += Math.sin(this.yaw) * hs * dt;
    flight.pos.z += -Math.cos(this.yaw) * hs * dt;
    // height: close in on the target's height, fastest when far from it
    const vy = clamp((target.y - flight.pos.y) * 0.5, -10, 10) * (gentle ? 1 : 0.6);
    flight.pos.y += vy * dt;
    const floor = Math.max(this.terrain.heightAt(flight.pos.x, flight.pos.z), 0) + (gentle ? 6 : 12);
    if (flight.pos.y < floor) flight.pos.y = damp(flight.pos.y, floor, 6, dt);
    flight.yaw = this.yaw;
    flight.pitch = damp(flight.pitch, clamp(vy * 0.05, -0.35, 0.35), 3, dt);
    flight.roll = damp(flight.roll, -turn * (gentle ? 0.25 : 0.5), 3, dt);
    flight.speed = Math.hypot(hs, vy * 0.3);
    flight.vel.set(Math.sin(this.yaw) * hs, vy, -Math.cos(this.yaw) * hs);
  }

  _circle(flight, P, dx, dz, r, want, time, dt) {
    const tx = -dz / r, tz = dx / r;                         // clockwise tangent (seen from above)
    const k = clamp((r - want) / 160, -1, 1);                // drift back towards the ring
    const wx = tx - (dx / r) * k, wz = tz - (dz / r) * k;
    const wantYaw = Math.atan2(wx, -wz);
    const turn = clamp(wrap(wantYaw - this.yaw) * 1.3, -0.5, 0.5);
    this.yaw = wrap(this.yaw + turn * dt);
    const breathe = 1 + 0.22 * Math.sin(time * 0.21);
    this.speed = damp(this.speed, 30 * breathe, 0.5, dt);
    flight.pos.x += Math.sin(this.yaw) * this.speed * dt;
    flight.pos.z += -Math.cos(this.yaw) * this.speed * dt;
    const wantY = P.y !== undefined ? P.y + 6 * Math.sin(time * 0.3) : this.heightAt(P.x, P.z, P.agl * (1 + 0.25 * Math.sin(time * 0.17)));
    const vy = clamp((wantY - flight.pos.y) * 0.5, -9, 9);
    flight.pos.y += vy * dt;
    const floor = Math.max(this.terrain.heightAt(flight.pos.x, flight.pos.z), 0) + 12;
    if (flight.pos.y < floor) flight.pos.y = damp(flight.pos.y, floor, 6, dt);
    flight.yaw = this.yaw;
    flight.pitch = damp(flight.pitch, clamp(vy * 0.04, -0.3, 0.3), 3, dt);
    flight.roll = damp(flight.roll, -turn * 0.45, 4, dt);
    flight.speed = this.speed;
    flight.vel.set(Math.sin(this.yaw) * this.speed, vy, -Math.cos(this.yaw) * this.speed);
  }
}
