// FishView — a GLB fish with its swim motion executed on the GPU.
//
// This is the render-side component for one fish. It knows nothing about the ecosystem: it
// receives a pose (position, heading, speed, turn rate) and turns it into motion. Several
// FishView instances share one loaded model (geometry + textures); each has its own material
// uniforms, so 60 fish still compile a single shader program.
//
// Motion model (mirrors the validated 2D implementation):
//   • a wave travels from head to tail; its amplitude grows towards the tail, so the head barely
//     sways while the tail fin sweeps the most,
//   • the tail-beat frequency follows the Strouhal relation  f = St · speed / amplitude,
//   • acceleration / deceleration scale the amplitude (via `effort`),
//   • turning curls the body into the turn,
//   • pectoral fin tips row with their own phase.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wrapAngle = (a) => ((a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;

const modelCache = new Map();
/** Load and prepare a model once per URL; resolves to { geometry, material, spec, ... }. */
export function loadFishModel(spec) {
  if (!modelCache.has(spec.url)) {
    modelCache.set(spec.url, new GLTFLoader().loadAsync(spec.url).then((gltf) => prepare(gltf, spec)));
  }
  return modelCache.get(spec.url);
}

function prepare(gltf, spec) {
  let mesh = null;
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o) => { if ((o.isMesh || o.isSkinnedMesh) && !mesh) mesh = o; });
  if (!mesh) throw new Error("fish model has no mesh");
  const geometry = mesh.geometry;
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  geometry.boundingSphere.radius *= 1.25;             // the tail sweeps beyond the resting bounds

  // Per-vertex fin weights (0 = body, 1 = pectoral fin tip). Either a hand-tuned region in model
  // units (`absX` / `z` / `y`) or fractions of the measured half-width, body length and height.
  const pos = geometry.attributes.position, p = spec.pectoral, fin = new Float32Array(pos.count);
  let finVertices = 0;
  if (p && p.amp !== 0) {
    const bb = geometry.boundingBox, halfW = (bb.max.x - bb.min.x) / 2, height = bb.max.y - bb.min.y, len = spec.noseZ - spec.pedZ;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const hit = p.absX !== undefined
        ? Math.abs(x) > p.absX && z > p.z[0] && z < p.z[1] && y > p.y[0] && y < p.y[1]
        : Math.abs(x) > p.sx * halfW && (spec.noseZ - z) / len > p.f[0] && (spec.noseZ - z) / len < p.f[1] && (y - bb.min.y) / height > p.y[0] && (y - bb.min.y) / height < p.y[1];
      if (hit) { fin[i] = 1; finVertices++; }
    }
  }
  geometry.setAttribute("aFin", new THREE.BufferAttribute(fin, 1));
  return { mesh, geometry, material: mesh.material, spec, finVertices, triangles: geometry.index ? geometry.index.count / 3 : pos.count / 3 };
}

// GLSL injected into the standard material: offsets are in model units.
const SWIM_GLSL = /* glsl */ `
  uniform float uPhase, uAmp, uBend, uHead, uK, uSpan, uNoseZ, uPectAmp, uPectPhase;
  attribute float aFin;
  float swimT(vec3 p) { return clamp((uNoseZ - p.z) / uSpan, 0.0, 1.9); }
  float swimEnv(float t) { return uHead + (1.0 - uHead) * pow(t, 1.6); }
  float swimSlope(vec3 p) {                       // d(offset)/d(z): tilts the normal so lighting follows the wave
    float t = swimT(p);
    float w = sin(uPhase - uK * t), dw = -uK * cos(uPhase - uK * t);
    float e = swimEnv(t), de = (1.0 - uHead) * 1.6 * pow(max(t, 1e-4), 0.6);
    return (uAmp * (de * w + e * dw) + 2.0 * uBend * t) / uSpan;
  }
  vec3 swimOffset(vec3 p) {
    float t = swimT(p);
    vec3 o = vec3(0.0);
    o.x = uAmp * swimEnv(t) * sin(uPhase - uK * t) + uBend * t * t;     // lateral wave + curl into the turn
    o.y = aFin * uPectAmp * sin(uPectPhase);                             // pectoral fin rowing
    o.x += aFin * uPectAmp * 0.45 * cos(uPectPhase) * sign(p.x);
    return o;
  }
`;

function patchMaterial(material, uniforms) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\n" + SWIM_GLSL);
    if (shader.vertexShader.includes("#include <beginnormal_vertex>")) {
      shader.vertexShader = shader.vertexShader.replace("#include <beginnormal_vertex>", `#include <beginnormal_vertex>
        { float a = swimSlope(position); float c = cos(a), s = sin(a);
          objectNormal = vec3(objectNormal.x * c - objectNormal.z * s, objectNormal.y, objectNormal.x * s + objectNormal.z * c); }`);
    }
    shader.vertexShader = shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n        transformed += swimOffset(position);");
  };
  material.customProgramCacheKey = () => "fish-swim-" + material.type;
  material.needsUpdate = true;
}

export class FishView {
  /**
   * @param model   as returned by loadFishModel
   * @param {{bodyLength?: number}} opts
   */
  constructor(model, opts = {}) {
    this.model = model;
    const spec = this.spec = model.spec, sw = spec.swim;
    this.phase = null;                    // set from the first swim state (or started locally on the prototype page)
    this.pectPhase = Math.random() * Math.PI * 2;
    this.turnSmooth = 0;
    this.uniforms = {
      uPhase: { value: 0 }, uAmp: { value: sw.amp }, uBend: { value: 0 }, uHead: { value: sw.head }, uK: { value: sw.k },
      uSpan: { value: spec.noseZ - spec.pedZ }, uNoseZ: { value: spec.noseZ }, uPectAmp: { value: 0.02 }, uPectPhase: { value: 0 },
    };
    this.bodyLength = opts.bodyLength || 2.2;                    // tank units; callers pass the fish's own size
    this.scale = this.bodyLength / (spec.noseZ - spec.pedZ);

    this.root = new THREE.Group();                    // world pose (position + heading)
    this.body = new THREE.Group();                    // uniform scale
    this.body.scale.setScalar(this.scale);
    const material = model.material.clone();
    patchMaterial(material, this.uniforms);
    this.mesh = new THREE.Mesh(model.geometry, material);
    // The shadow pass draws with a depth material: give it the same deformation so the
    // cast shadow follows the swimming tail.
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    patchMaterial(depth, this.uniforms);
    this.mesh.customDepthMaterial = depth;
    this.mesh.rotation.y = Math.PI / 2;               // model: nose → +Z ; root frame: nose → +X
    // Put the measured body pivot on the root origin: after the rotation the pivot lies on +X.
    this.container = new THREE.Group();
    this.container.add(this.mesh);
    this.container.position.x = -spec.pivotZ;
    this.body.add(this.container);
    this.root.add(this.body);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = false;
    this.mesh.frustumCulled = false;
  }

  /**
   * Advance the swim animation.
   * @param {{position:{x:number,y:number,z:number}, heading:{x:number,y:number,z:number}, yaw?:number, speed:number, turn?:number, effort?:number}} pose
   *   heading is a unit vector; speed is tank units / second; turn is the yaw rate in rad / s;
   *   `yaw` optionally overrides the heading's angle (heading still sets the pitch).
   */
  update(pose, dt) {
    const sw = this.spec.swim, u = this.uniforms, L = this.bodyLength;
    const speed = Math.max(0, pose.speed || 0);
    const speedN = clamp(speed / (1.6 * L), 0, 1);
    const activity = pose.effort === undefined ? 1 : clamp(pose.effort, 0.3, 1.5);
    this.turnSmooth += ((pose.turn || 0) - this.turnSmooth) * Math.min(1, dt * 6);
    u.uPectAmp.value = (this.spec.pectoral && this.spec.pectoral.amp !== undefined ? this.spec.pectoral.amp : 0.018) * (0.6 + 0.8 * speedN);

    const s = pose.swim;
    if (s) {
      // The ecosystem core computes the swim (core/motion.py): the phases arrive as running
      // counters with every update. Between updates they run on locally with the reported
      // frequency and are eased onto the server's counters, so the wave never jumps.
      if (this.phase === null) { this.phase = s.phase; this.pectPhase = s.finPhase; this.freq = s.frequency; }
      const now = performance.now() / 1000;
      if (s.phase !== this.serverPhase) { this.serverPhase = s.phase; this.serverFin = s.finPhase; this.packetAt = now; }
      const age = Math.min(Math.max(now - this.packetAt, 0), 2.0);      // how old the last state is (real time)
      this.freq += (s.frequency - this.freq) * Math.min(1, dt * 6);
      // follow the server's counter; a large gap (a stalled frame) is closed quickly — it is many
      // cycles anyway, so the eye cannot see it — a small one gently, so the wave stays smooth
      const follow = (err) => Math.min(1, dt * 8 + Math.abs(err) * 0.08);
      this.phase += Math.PI * 2 * this.freq * dt;
      this.phase += (this.serverPhase + Math.PI * 2 * this.freq * age - this.phase) * follow(this.serverPhase + Math.PI * 2 * this.freq * age - this.phase);
      this.pectPhase += Math.PI * 2 * (0.9 + 2.0 * s.blend) * dt;
      this.pectPhase += wrapAngle(this.serverFin + Math.PI * 2 * (0.9 + 2.0 * s.blend) * age - (this.pectPhase % (Math.PI * 2))) * follow;
      u.uPhase.value = this.phase;
      u.uAmp.value = s.tail * (this.spec.noseZ - this.spec.pedZ);          // fraction of the body length → model units
      u.uPectPhase.value = this.pectPhase;
      u.uPectAmp.value *= 1 - (s.glide || 0) * 0.8;                        // gliding: the body rests, the fins scull
      // Turning: the body curls into the turn; the head leads and the tail lags.
      u.uBend.value = clamp(-s.bend * sw.bend, -0.4, 0.4) * (0.35 + 0.65 * s.blend);
    } else {
      // No swim state from the server (e.g. the single-fish prototype page): estimate it here.
      const ampWorld = 2 * sw.amp * this.scale;                 // peak-to-peak tail amplitude in world units
      const f = clamp(sw.st * speed / Math.max(ampWorld, 1e-4), sw.fmin, sw.fmax);
      this.phase += Math.PI * 2 * f * dt;
      this.pectPhase += Math.PI * 2 * (2.8 + 2.4 * speedN) * dt; // pectorals row faster than the tail beats
      u.uPhase.value = this.phase;
      u.uAmp.value = sw.amp * (0.7 + 0.3 * speedN) * activity;
      u.uPectPhase.value = this.pectPhase;
      u.uBend.value = clamp(-this.turnSmooth * sw.bend, -0.4, 0.4);
    }

    this.root.position.set(pose.position.x, pose.position.y, pose.position.z);
    const h = pose.heading;
    // `pose.yaw` lets the caller supply an already smoothed heading angle (taxi turn)
    const yaw = pose.yaw !== undefined ? pose.yaw : Math.atan2(-h.z, h.x);
    const pitch = Math.asin(clamp(h.y, -1, 1));
    this.root.rotation.order = "YZX";
    this.root.rotation.set(-this.turnSmooth * 0.1, yaw, pitch);      // yaw, then pitch, then a slight bank on turn
  }

  /** Rescale the fish (growth): `bodyLength` is the snout → peduncle length in tank units. */
  setSize(bodyLength) {
    this.bodyLength = bodyLength;
    this.scale = bodyLength / (this.spec.noseZ - this.spec.pedZ);
    this.body.scale.setScalar(this.scale);
  }

  dispose() {
    this.mesh.material.dispose();
    this.mesh.customDepthMaterial.dispose();
    this.root.removeFromParent();
  }
}
