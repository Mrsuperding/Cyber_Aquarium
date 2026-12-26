// Phase 1 prototype scene: one Neon Tetra in a neutral, softly lit "photo tank" corner.
// It exercises FishView (model, material, GPU swim deformation, lighting, shadows) on its own,
// before the full aquarium environment and the ecosystem are connected.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { SPECIES_3D } from "./species3d.js";
import { FishView, loadFishModel } from "./fishview.js";

const canvas = document.getElementById("stage");
const statusEl = document.getElementById("status");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;          // PCFSoftShadowMap was removed in r188

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x0d2b3f, 0.032);

// Backdrop: a quiet vertical gradient (lit water above, darker below) — no glow, no bloom.
function gradientTexture(stops) {
  const c = document.createElement("canvas"); c.width = 8; c.height = 512;
  const g = c.getContext("2d"), lg = g.createLinearGradient(0, 0, 0, 512);
  for (const [p, col] of stops) lg.addColorStop(p, col);
  g.fillStyle = lg; g.fillRect(0, 0, 8, 512);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
scene.background = gradientTexture([[0, "#1d516b"], [0.45, "#0f3349"], [0.72, "#0a2436"], [1, "#06141f"]]);
scene.userData.bg = scene.background;

// Neutral studio environment for PBR reflections (soft white room), kept subtle.
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.32;

const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
camera.position.set(2.6, 1.05, 3.4);
const controls = new OrbitControls(camera, canvas);
controls.target.set(0.05, 0.0, 0);
controls.enableDamping = true; controls.dampingFactor = 0.08;
controls.minDistance = 2.2; controls.maxDistance = 14; controls.maxPolarAngle = 1.5;
controls.update();

// Lighting: soft ambient dome, one warm key light from the surface, one cool fill from behind.
scene.add(new THREE.HemisphereLight(0xd6ecf5, 0x5a4a34, 0.75));
const key = new THREE.DirectionalLight(0xfff3df, 2.0);
key.position.set(3.5, 9, 4.5);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
key.shadow.camera.left = key.shadow.camera.bottom = -5; key.shadow.camera.right = key.shadow.camera.top = 5;
key.shadow.camera.near = 1; key.shadow.camera.far = 24; key.shadow.bias = -0.0004; key.shadow.normalBias = 0.02;
scene.add(key);
const fill = new THREE.DirectionalLight(0xbfe3f2, 0.7);
fill.position.set(-5, 3, -4);
scene.add(fill);

// Sandy floor fading into the backdrop, receiving the fish's shadow.
function sandTexture() {
  const c = document.createElement("canvas"); c.width = c.height = 512;
  const g = c.getContext("2d");
  const rg = g.createRadialGradient(256, 256, 40, 256, 256, 250);
  rg.addColorStop(0, "rgba(186,164,120,1)"); rg.addColorStop(0.55, "rgba(160,140,102,0.9)"); rg.addColorStop(1, "rgba(120,106,80,0)");
  g.fillStyle = rg; g.fillRect(0, 0, 512, 512);
  let seed = 7;
  for (let i = 0; i < 9000; i++) {                       // fine grain
    seed = (seed * 9301 + 49297) % 233280; const x = (seed / 233280) * 512;
    seed = (seed * 9301 + 49297) % 233280; const y = (seed / 233280) * 512;
    const d = Math.hypot(x - 256, y - 256) / 250; if (d > 1) continue;
    g.fillStyle = `rgba(${Math.random() > 0.5 ? "232,214,176" : "96,80,54"},${(0.16 * (1 - d)).toFixed(3)})`;
    g.fillRect(x, y, 1.6, 1.6);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const floor = new THREE.Mesh(new THREE.CircleGeometry(7, 64), new THREE.MeshStandardMaterial({ map: sandTexture(), transparent: true, roughness: 1, metalness: 0 }));
floor.rotation.x = -Math.PI / 2; floor.position.y = -1.15; floor.receiveShadow = true;
scene.add(floor);

// ── The fish ───────────────────────────────────────────────
const spec = SPECIES_3D.neon_tetra;
let fish = null;
const pose = { position: { x: 0, y: 0, z: 0 }, heading: { x: 1, y: 0, z: 0 }, speed: 0.9, turn: 0 };
try {
  const model = await loadFishModel(spec);
  fish = new FishView(model, { bodyLength: 1.5 });
  scene.add(fish.root);
  statusEl.textContent = `${spec.name} · ${model.triangles.toLocaleString()} 三角面 · 胸鳍顶点 ${model.finVertices} · 模型 ${spec.license}`;
  document.getElementById("loading").remove();
} catch (err) {
  document.getElementById("loading").textContent = "模型加载失败：" + err.message;
  console.error(err);
}

// ── Controls ───────────────────────────────────────────────
const speedEl = document.getElementById("speed"), turnEl = document.getElementById("turn");
let paused = false;
speedEl.addEventListener("input", () => { pose.speed = speedEl.value / 100 * 2.0; });
turnEl.addEventListener("input", () => { pose.turn = turnEl.value / 100 * 3.0; });
document.getElementById("pause").addEventListener("click", (e) => { paused = !paused; e.target.textContent = paused ? "继续" : "暂停"; });
document.getElementById("reset").addEventListener("click", () => { camera.position.set(2.6, 1.05, 3.4); controls.target.set(0.05, 0, 0); controls.update(); });

// ── Resize + loop ──────────────────────────────────────────
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
}
window.addEventListener("resize", resize);
resize();

const clock = new THREE.Timer();
let fps = 0, shown = 0;
function loop() {
  requestAnimationFrame(loop);
  clock.update();
  const dt = Math.min(clock.getDelta(), 0.05);
  fps = fps * 0.95 + (dt > 0 ? 1 / dt : 0) * 0.05;
  if (fish) fish.update(pose, paused ? 0 : dt);
  if (performance.now() - shown > 500) {
    shown = performance.now();
    document.getElementById("fps").textContent = `${Math.round(fps)} FPS · ${renderer.info.render.triangles.toLocaleString()} 三角面 · 像素比 ${renderer.getPixelRatio().toFixed(2)}`;
  }
  controls.update();
  renderer.render(scene, camera);
}
loop();

// hooks for automated checks
window.__lab = {
  stats: () => ({ tris: renderer.info.render.triangles, calls: renderer.info.render.calls, fps: Math.round(fps), gl: renderer.getContext().getParameter(renderer.getContext().VERSION), fin: fish && fish.model.finVertices, phase: fish && fish.phase }),
  setPose: (p) => Object.assign(pose, p),
  setPhase: (ph, pect) => { if (fish) { fish.phase = ph; fish.pectPhase = pect === undefined ? ph * 1.7 : pect; fish.update(pose, 0); fish.turnSmooth = pose.turn || 0; fish.update(pose, 0); } },
  // screen position (CSS px) of a point given in the fish's root frame (+X = nose)
  project: (x, y, z) => { const v = new THREE.Vector3(x, y, z); fish && fish.root.localToWorld(v); v.project(camera); return [(v.x + 1) / 2 * window.innerWidth, (1 - v.y) / 2 * window.innerHeight]; },
  fish: () => fish,
  isolate: (on) => { floor.visible = !on; scene.fog = on ? null : new THREE.FogExp2(0x0d2b3f, 0.032); scene.background = on ? null : scene.userData.bg || scene.background; },
  cameraTo: (x, y, z, tx, ty, tz) => { camera.position.set(x, y, z); controls.target.set(tx, ty, tz); controls.update(); },
};
