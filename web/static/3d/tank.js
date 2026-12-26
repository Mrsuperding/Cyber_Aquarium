// The tank itself: glass panes with visible cut edges, the water surface, the backdrop and the
// lighting rig. Dimensions are in centimetres, modelled on a rimless 30 cm cube (a real tank for
// small fish such as neon tetras).
import * as THREE from "three";
import { environmentTexture, gradientTexture } from "./textures.js";
import { applyRipples, water } from "./watereffects.js";

/** The tank. Geometry is built in "tank units"; `CM_PER_UNIT` says what one unit is in real life. */
export const TANK = Object.freeze({ width: 30, depth: 22, height: 22, water: 19.5, glass: 0.4, CM_PER_UNIT: 5 });   // 150 × 110 × 110 cm, water ≈ 98 cm
const { width: W, depth: D, height: H, glass: G } = TANK;

/** Build the tank and its lighting inside `scene`. Returns { update(t) }. */
export function createTank(scene, renderer) {
  water.uniforms.uWaterHeight.value = TANK.water;

  // Nature of the space: dark cabinet top below, dark backdrop behind, light teal water haze.
  scene.fog = new THREE.FogExp2(0x123b39, 0.0092);

  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromEquirectangular(environmentTexture()).texture;
  scene.environmentIntensity = 0.40;
  pmrem.dispose();

  const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(W + 90, H + 70),
    new THREE.MeshBasicMaterial({ map: gradientTexture([[0, "#16414c"], [0.42, "#0d2f39"], [1, "#07171c"]]), fog: true }));
  backdrop.position.set(0, H / 2 + 4, -D / 2 - 0.9);
  scene.add(backdrop);

  const cabinet = new THREE.Mesh(new THREE.PlaneGeometry(W + 90, D + 90),
    new THREE.MeshStandardMaterial({ color: 0x0d1013, roughness: 0.42, metalness: 0.15 }));
  cabinet.rotation.x = -Math.PI / 2;
  cabinet.position.y = -G;
  cabinet.receiveShadow = true;
  scene.add(cabinet);

  // Glass: low-iron glass reads as almost invisible with bright edge reflections.
  const glassMat = new THREE.MeshPhysicalMaterial({ color: 0xf2fbf8, metalness: 0, roughness: 0.04, transparent: true, opacity: 0.11, envMapIntensity: 1.5, depthWrite: false });
  const panes = [
    [G, H, D, -(W / 2 + G / 2), H / 2, 0],                    // left
    [G, H, D, W / 2 + G / 2, H / 2, 0],                       // right
    [W + 2 * G, H, G, 0, H / 2, -(D / 2 + G / 2)],            // back
    [W + 2 * G, G, D + 2 * G, 0, -G / 2, 0],                  // bottom
  ];
  for (const [sx, sy, sz, x, y, z] of panes) {
    const pane = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), glassMat);
    pane.position.set(x, y, z);
    pane.renderOrder = 6;
    scene.add(pane);
  }

  // Cut edges of the glass: slightly green, translucent, catching the light.
  const edgeMat = new THREE.MeshPhysicalMaterial({ color: 0x9fd3b6, roughness: 0.12, metalness: 0, transparent: true, opacity: 0.62, envMapIntensity: 1.2, depthWrite: false });
  const edges = new THREE.Group();
  const edge = (sx, sy, sz, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), edgeMat); m.position.set(x, y, z); m.renderOrder = 7; edges.add(m); };
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) edge(G, H, G, sx * (W / 2 + G / 2), H / 2, sz * (D / 2 + G / 2));   // corner joints
  edge(W + 2 * G, G, G, 0, H - G / 2, -(D / 2 + G / 2));                                                                        // back rim
  for (const sx of [-1, 1]) edge(G, G, D + 2 * G, sx * (W / 2 + G / 2), H - G / 2, 0);                                           // side rims
  edge(W + 2 * G, G, G, 0, H - G / 2, D / 2 + G / 2);                                                                           // front rim (the open top's lip)
  for (const sx of [-1, 1]) edge(G, G, D + 2 * G, sx * (W / 2 + G / 2), G / 2, 0);                                              // bottom rims
  scene.add(edges);

  // Water surface seen from below: reflective, with small travelling ripples.
  const surfaceMat = new THREE.MeshPhysicalMaterial({ color: 0x9ccfdc, metalness: 0, roughness: 0.07, transparent: true, opacity: 0.55, envMapIntensity: 1.6, side: THREE.DoubleSide, depthWrite: false });
  applyRipples(surfaceMat, 0.05);
  const surface = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.05, D - 0.05, 120, 88), surfaceMat);
  surface.rotation.x = -Math.PI / 2;
  surface.position.y = TANK.water;
  surface.renderOrder = 5;
  scene.add(surface);

  // Lighting: a dome of ambient light, one warm key light from the surface, a cool face fill.
  const hemi = new THREE.HemisphereLight(0xe9f1f1, 0x4d4232, 0.70);
  scene.add(hemi);
  const key = new THREE.DirectionalLight(0xfff3de, 2.3);
  key.position.set(5, 36, 8);
  key.target.position.set(0, 0, -1);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -W / 2 - 3, right: W / 2 + 3, top: D / 2 + 3, bottom: -D / 2 - 3, near: 10, far: 60 });
  key.shadow.bias = -0.0006; key.shadow.normalBias = 0.03;
  scene.add(key, key.target);
  const fill = new THREE.DirectionalLight(0xbfe1ee, 0.45);
  fill.position.set(-14, 12, 26);
  scene.add(fill);
  // A lamp above the tank: a soft pool of light in the middle, falling off towards the corners.
  const lamp = new THREE.SpotLight(0xfff6e8, 1700, 0, 0.80, 0.7);
  lamp.position.set(-1, 30, 2.5);
  lamp.target.position.set(0, 0, -1.5);
  scene.add(lamp, lamp.target);
  const baseIntensity = key.userData.base = key.intensity;

  // Waterline: where the water meets the glass it catches the light, with a faint shadow below.
  const lineMat = new THREE.MeshBasicMaterial({ color: 0xe6f4f6, transparent: true, opacity: 0.42, depthWrite: false, fog: false });
  const shadeMat = new THREE.MeshBasicMaterial({ color: 0x04181c, transparent: true, opacity: 0.16, depthWrite: false, fog: false });
  const lines = new THREE.Group();
  const strip = (mat, sx, sy, sz, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat); m.position.set(x, y, z); m.renderOrder = 4; lines.add(m); };
  for (const yOff of [0]) {
    strip(lineMat, W, 0.07, 0.10, 0, TANK.water + yOff, -D / 2 + 0.06);                                   // back glass
    strip(lineMat, 0.10, 0.07, D, -W / 2 + 0.06, TANK.water + yOff, 0);                                   // side glass
    strip(lineMat, 0.10, 0.07, D, W / 2 - 0.06, TANK.water + yOff, 0);
    strip(shadeMat, W, 0.22, 0.08, 0, TANK.water - 0.18, -D / 2 + 0.05);                                  // meniscus shadow
    strip(shadeMat, 0.08, 0.22, D, -W / 2 + 0.05, TANK.water - 0.18, 0);
    strip(shadeMat, 0.08, 0.22, D, W / 2 - 0.05, TANK.water - 0.18, 0);
  }
  scene.add(lines);

  return {
    key, lamp, surface,
    caustics: true,
    /** Aquarium lighting dimmer, 0 … 1 (driven by the 「灯光」 control). */
    setLight(level) {
      const l = Math.max(0, Math.min(1, level));
      key.userData.base = baseIntensity * (0.22 + 0.78 * l);
      lamp.intensity = 1700 * (0.2 + 0.8 * l);
      hemi.intensity = 0.70 * (0.4 + 0.6 * l);
      scene.environmentIntensity = 0.40 * (0.35 + 0.65 * l);
      water.uniforms.uLight = { value: l };
    },
    update(t) {
      key.intensity = key.userData.base * (1 + 0.028 * Math.sin(t * 0.37) + 0.018 * Math.sin(t * 0.93 + 1.3));   // soft light variation
      water.uniforms.uCausticStrength.value = this.caustics ? (0.92 + 0.14 * Math.sin(t * 0.61 + 0.7)) * (0.3 + 0.7 * (water.uniforms.uLight?.value ?? 1)) : 0;
    },
  };
}

/** Position on the water surface directly above a point, for ripple/bubble effects. */
export function surfacePoint(x, z) {
  return new THREE.Vector3(x, TANK.water, z);
}
