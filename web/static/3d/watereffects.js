// Water look shared by everything inside the tank: animated caustics projected from the surface,
// depth tint and a shared time uniform. Kept apart from any object so the same shading can be
// applied to the substrate, rocks, wood and plants.
import * as THREE from "three";
import { causticTexture } from "./textures.js";

export const water = {
  uniforms: {
    uTime: { value: 0 },
    uCaustic: { value: null },
    uCausticStrength: { value: 1.0 },
    uWaterHeight: { value: 20 },            // cm; set by the tank
  },
};

const CAUSTIC_GLSL = /* glsl */ `
  uniform float uTime, uCausticStrength, uWaterHeight;
  uniform sampler2D uCaustic;
  varying vec3 vWaterPos;
  varying float vWaterUp;
`;

/** Patch a MeshStandard / Physical material so it receives caustics and the water depth tint. */
export function applyWaterLook(material, { caustics = true, depthTint = true } = {}) {
  if (!water.uniforms.uCaustic.value) water.uniforms.uCaustic.value = causticTexture();
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (previous) previous(shader, renderer);
    Object.assign(shader.uniforms, water.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWaterPos;\nvarying float vWaterUp;")
      .replace("#include <project_vertex>", `#include <project_vertex>
        {
          vec4 wp4 = vec4(transformed, 1.0);
          vec3 wn = objectNormal;
          #ifdef USE_INSTANCING
            wp4 = instanceMatrix * wp4;
            wn = mat3(instanceMatrix) * wn;
          #endif
          vWaterPos = (modelMatrix * wp4).xyz;
          vWaterUp = clamp(normalize(mat3(modelMatrix) * wn).y, 0.0, 1.0);
        }`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\n" + CAUSTIC_GLSL)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        ${depthTint ? "diffuseColor.rgb *= mix(0.80, 1.0, clamp(vWaterPos.y / uWaterHeight, 0.0, 1.0));" : ""}
        ${caustics ? `
        {
          vec2 cuv = vWaterPos.xz * 0.085;
          float c1 = texture2D(uCaustic, cuv + uTime * vec2(0.010, 0.006)).r;
          float c2 = texture2D(uCaustic, cuv * 1.41 - uTime * vec2(0.007, 0.009)).r;
          float caustic = pow(c1 * c2 * 3.4, 1.5);
          float reach = mix(1.0, 0.35, clamp(vWaterPos.y / uWaterHeight, 0.0, 1.0));   // strongest on the floor
          totalEmissiveRadiance += vec3(0.62, 0.80, 0.86) * caustic * (0.2 + 0.8 * vWaterUp) * reach * uCausticStrength;
        }` : ""}`);
  };
  const key = material.customProgramCacheKey ? material.customProgramCacheKey() : "";
  material.customProgramCacheKey = () => key + "|water" + (caustics ? "c" : "") + (depthTint ? "d" : "");
  material.needsUpdate = true;
  return material;
}

/** Add a gentle sway to vegetation: the offset grows towards the tip (aH = 0 base … 1 tip). */
export function applySway(material, { amount = 0.9, speed = 1.0 } = {}) {
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (previous) previous(shader, renderer);
    shader.uniforms.uTime = water.uniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTime;\nattribute float aH;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        {
          float h = pow(clamp(aH, 0.0, 1.0), 1.6);
          vec3 root = vec3(0.0);
          #ifdef USE_INSTANCING
            root = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
          #endif
          transformed.x += ${amount.toFixed(3)} * h * sin(uTime * ${(1.1 * speed).toFixed(3)} + root.x * 0.7 + root.z * 0.5);
          transformed.z += ${(amount * 0.6).toFixed(3)} * h * sin(uTime * ${(0.8 * speed).toFixed(3)} + root.z * 0.6 + 2.0);
        }`);
  };
  const key = material.customProgramCacheKey ? material.customProgramCacheKey() : "";
  material.customProgramCacheKey = () => key + "|sway" + amount;
  material.needsUpdate = true;
  return material;
}

// ── drifting motes ─────────────────────────────────────────────────────────
export function createMotes(count = 600, bounds) {
  const geo = new THREE.BufferGeometry(), pos = new Float32Array(count * 3), seed = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = (Math.random() - 0.5) * bounds.width;
    pos[i * 3 + 1] = Math.random() * bounds.water;
    pos[i * 3 + 2] = (Math.random() - 0.5) * bounds.depth;
    seed[i] = Math.random() * 100;
  }
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
  // soft round sprite drawn on a tiny canvas
  const c = document.createElement("canvas"); c.width = c.height = 32;
  const g = c.getContext("2d"), rg = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  rg.addColorStop(0, "rgba(255,255,255,0.9)"); rg.addColorStop(0.4, "rgba(255,255,255,0.35)"); rg.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = rg; g.fillRect(0, 0, 32, 32);
  const mat = new THREE.PointsMaterial({ size: 0.11, map: new THREE.CanvasTexture(c), transparent: true, opacity: 0.42, depthWrite: false, color: 0xd8ecf4, sizeAttenuation: true });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.userData.update = (t, dt) => {
    const p = geo.attributes.position.array;
    for (let i = 0; i < count; i++) {
      p[i * 3] += Math.sin(t * 0.3 + seed[i]) * 0.08 * dt;
      p[i * 3 + 1] += (0.22 + 0.18 * Math.sin(seed[i] * 3.0)) * dt;                // slow upward drift
      p[i * 3 + 2] += Math.cos(t * 0.23 + seed[i] * 1.7) * 0.08 * dt;
      if (p[i * 3 + 1] > bounds.water - 0.5) p[i * 3 + 1] = 0.2;
    }
    geo.attributes.position.needsUpdate = true;
  };
  return points;
}

// ── bubble stream from an air stone ─────────────────────────────────────────
export function createBubbles(count, origin, diameter = 0.4) {
  const geo = new THREE.SphereGeometry(1, 12, 9);
  const mat = new THREE.MeshPhysicalMaterial({ color: 0xdff3fb, transparent: true, opacity: 0.34, roughness: 0.06, metalness: 0, envMapIntensity: 1.4, depthWrite: false });
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.frustumCulled = false;
  const state = Array.from({ length: count }, (_, i) => ({ y: (i / count) * origin.height, phase: Math.random() * 6.28, speed: 7 + Math.random() * 7, size: diameter * (0.35 + Math.random() * 0.65) }));
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  mesh.userData.update = (t, dt) => {
    for (let i = 0; i < count; i++) {
      const b = state[i];
      b.y += b.speed * dt;
      if (b.y > origin.height) { b.y = 0.4; b.phase = Math.random() * 6.28; b.size = diameter * (0.35 + Math.random() * 0.65); }
      const sway = Math.sin(t * 3.1 + b.phase) * (0.25 + b.y * 0.04), swayZ = Math.cos(t * 2.3 + b.phase * 1.7) * (0.18 + b.y * 0.03);
      p.set(origin.x + sway, origin.y + b.y, origin.z + swayZ);
      s.setScalar(b.size * (0.75 + 0.25 * Math.min(1, b.y / 6)));                  // bubbles expand as they rise
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
  return mesh;
}

// ── soft light shafts falling from the surface ─────────────────────────────
export function createLightShafts(count, bounds, sprite) {
  const group = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ map: sprite, transparent: true, opacity: 0.075, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
  for (let i = 0; i < count; i++) {
    const w = 3 + Math.random() * 7;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, bounds.water * 1.02), mat);
    mesh.position.set(-bounds.width / 2 + (i + 0.5) * (bounds.width / count) + (Math.random() - 0.5) * 3, bounds.water / 2, -bounds.depth * 0.18 + (Math.random() - 0.5) * bounds.depth * 0.5);
    mesh.rotation.set(0, (Math.random() - 0.5) * 0.5, 0.10 + (Math.random() - 0.5) * 0.12);
    mesh.userData.phase = Math.random() * 6.28;
    group.add(mesh);
  }
  group.userData.update = (t) => {
    for (const m of group.children) {
      m.rotation.z = 0.10 + Math.sin(t * 0.17 + m.userData.phase) * 0.045;
      m.position.x += Math.sin(t * 0.11 + m.userData.phase) * 0.0025;
    }
  };
  return group;
}

/** Water surface: small travelling ripples displaced in the vertex shader (a subdivided plane
 *  lying in the XZ plane; local z is up). Normals are taken from the analytic slope of the same
 *  wave field so the reflections shimmer. */
export function applyRipples(material, amplitude = 0.05) {
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (previous) previous(shader, renderer);
    shader.uniforms.uTime = water.uniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>
        uniform float uTime;
        // six travelling waves; returns the height in local z
        float waveH(vec2 p) {
          return sin(p.x * 1.30 + uTime * 1.10) + sin(p.x * 3.10 + p.y * 1.70 + uTime * 1.90) + sin(p.x * 5.70 - p.y * 2.30 + uTime * 2.60)
               + sin(p.y * 1.10 - uTime * 0.90) + sin(p.x * 1.70 + p.y * 3.10 - uTime * 1.60) + sin(p.x * 2.30 - p.y * 5.10 + uTime * 2.20);
        }
        vec2 waveSlope(vec2 p) {
          float dx = 1.30 * cos(p.x * 1.30 + uTime * 1.10) + 3.10 * cos(p.x * 3.10 + p.y * 1.70 + uTime * 1.90) + 5.70 * cos(p.x * 5.70 - p.y * 2.30 + uTime * 2.60)
                   + 1.70 * cos(p.x * 1.70 + p.y * 3.10 - uTime * 1.60) + 2.30 * cos(p.x * 2.30 - p.y * 5.10 + uTime * 2.20);
          float dy = 1.70 * cos(p.x * 3.10 + p.y * 1.70 + uTime * 1.90) - 2.30 * cos(p.x * 5.70 - p.y * 2.30 + uTime * 2.60)
                   + 1.10 * cos(p.y * 1.10 - uTime * 0.90) + 3.10 * cos(p.x * 1.70 + p.y * 3.10 - uTime * 1.60) - 5.10 * cos(p.x * 2.30 - p.y * 5.10 + uTime * 2.20);
          return vec2(dx, dy);
        }`)
      .replace("#include <beginnormal_vertex>", `#include <beginnormal_vertex>
        { vec2 s = waveSlope(position.xy) * ${amplitude.toFixed(3)};
          objectNormal = normalize(vec3(-s.x, -s.y, 1.0)); }`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        transformed.z += waveH(position.xy) * ${amplitude.toFixed(3)};`);
  };
  const key = material.customProgramCacheKey ? material.customProgramCacheKey() : "";
  material.customProgramCacheKey = () => key + "|ripple" + amplitude;
  material.needsUpdate = true;
  return material;
}
