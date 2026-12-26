// Cyber Aquarium — sky scene: the witch's island.
//
// The island, meadow, sea, sky, clouds, the wake and the witch herself come from Petalwake
// (MIT; see LICENSE.petalwake.txt) and live in ./src. This file is the scene's own frame:
//   • no game to play — the viewer watches the whole island from above or follows the witch;
//   • the witch flies her own routes (pilot.js) instead of being steered by the player;
//   • the time of day moves (daylight.js), which Petalwake did not have.
import * as THREE from "three";
import { U, World } from "./src/core/ctx.js";
import { Pipeline } from "./src/core/pipeline.js";
import { Terrain, makeNoiseTexture } from "./src/world/terrain.js";
import { Sky } from "./src/world/sky.js";
import { Water } from "./src/world/water.js";
import { CloudBaker } from "./src/world/clouds.js";
import { Meadow } from "./src/world/meadow.js";
import { Flight } from "./src/player/flight.js";
import { Rider } from "./src/player/rider.js";
import { Wake } from "./src/fx/wake.js";
import { VortexWake } from "./src/fx/vortex.js";
import { Strip } from "./src/fx/strip.js";
import { WindFX } from "./src/fx/windfx.js";
import { Witch, PLACES } from "./pilot.js";
import { Landmarks } from "./landmarks.js";
import { SCENES } from "/static/3d/scenes.js";

const ASSETS = "/static/sky/assets";
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

// ── renderer / pipeline (as in Petalwake) ──────────────────────────────────
const canvas = $("stage");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: "high-performance", reversedDepthBuffer: true });
renderer.autoClear = true;
renderer.setClearColor(0x000000, 1);
renderer.toneMapping = THREE.NoToneMapping;
renderer.info.autoReset = false;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const camera = new THREE.PerspectiveCamera(55, 1, 0.3, 60000);
const world = new THREE.Scene();
const pipeline = new Pipeline(renderer);
if (!pipeline.reversed) { camera.near = 1.2; camera.far = 40000; }
const game = { renderer, camera, world, pipeline, U, World, time: 0, ready: false, view: "overview", hour: 15 };
// what she remembers between visits (kept in this browser)
try { game.memory = JSON.parse(localStorage.getItem("sky.witch")) || { visits: 0, name: "" }; } catch (e) { game.memory = { visits: 0, name: "" }; }
if (typeof game.memory.visits !== "number") game.memory = { visits: 0, name: "" };
window.__sky = game;

const maxDpr = Number(params.get("dpr")) || 1.5;
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  if (!w || !h) return;
  const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  pipeline.setSize(w, h, dpr);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", resize);

const tick = () => new Promise((r) => setTimeout(r, 0));
const setLoad = (f, msg) => { $("loadFill").style.width = `${Math.round(f * 100)}%`; if (msg) $("loadStatus").textContent = msg; };

// ── day and night ──────────────────────────────────────────────────────────
// Petalwake has one fixed afternoon palette. These extend it over a whole day; a time of day
// blends between the two neighbouring palettes and moves the sun with it.
const PALETTES = [
  { h: 0, sun: [0.22, 0.26, 0.36], zenith: [0.004, 0.008, 0.026], mid: [0.010, 0.018, 0.050], horizon: [0.040, 0.055, 0.100], halo: [0.10, 0.12, 0.18], ambSky: [0.050, 0.070, 0.120], ambGround: [0.030, 0.035, 0.030], fog: [1.2e-4, 1 / 600] },
  { h: 5, sun: [0.30, 0.34, 0.46], zenith: [0.020, 0.040, 0.120], mid: [0.060, 0.090, 0.220], horizon: [0.250, 0.240, 0.330], halo: [0.40, 0.34, 0.34], ambSky: [0.120, 0.130, 0.210], ambGround: [0.070, 0.065, 0.055], fog: [1.4e-4, 1 / 480] },
  { h: 6.5, sun: [2.2, 1.35, 0.90], zenith: [0.050, 0.100, 0.320], mid: [0.260, 0.250, 0.460], horizon: [0.950, 0.620, 0.500], halo: [1.0, 0.62, 0.38], ambSky: [0.340, 0.300, 0.420], ambGround: [0.200, 0.170, 0.120], fog: [1.5e-4, 1 / 380] },
  { h: 9, sun: [3.2, 2.9, 2.5], zenith: [0.045, 0.155, 0.580], mid: [0.120, 0.370, 0.870], horizon: [0.580, 0.770, 0.940], halo: [1.0, 0.86, 0.60], ambSky: [0.370, 0.530, 0.810], ambGround: [0.200, 0.230, 0.140], fog: [1.2e-4, 1 / 460] },
  { h: 12, sun: [3.5, 3.3, 3.0], zenith: [0.040, 0.150, 0.600], mid: [0.120, 0.360, 0.880], horizon: [0.600, 0.780, 0.950], halo: [1.0, 0.95, 0.80], ambSky: [0.380, 0.540, 0.820], ambGround: [0.210, 0.240, 0.150], fog: [1.1e-4, 1 / 520] },
  { h: 15, sun: [3.3, 3.0, 2.55], zenith: [0.050, 0.170, 0.560], mid: [0.135, 0.380, 0.860], horizon: [0.560, 0.760, 0.930], halo: [1.0, 0.80, 0.52], ambSky: [0.36, 0.52, 0.80], ambGround: [0.20, 0.23, 0.14], fog: [1.35e-4, 1 / 420] },   // Petalwake's own palette
  { h: 17.5, sun: [2.6, 1.75, 1.10], zenith: [0.050, 0.110, 0.400], mid: [0.260, 0.260, 0.520], horizon: [0.950, 0.650, 0.460], halo: [1.0, 0.62, 0.34], ambSky: [0.340, 0.300, 0.400], ambGround: [0.190, 0.160, 0.110], fog: [1.5e-4, 1 / 400] },
  { h: 18.7, sun: [1.6, 0.80, 0.46], zenith: [0.040, 0.050, 0.200], mid: [0.300, 0.150, 0.280], horizon: [1.000, 0.480, 0.270], halo: [1.0, 0.48, 0.24], ambSky: [0.280, 0.190, 0.270], ambGround: [0.160, 0.120, 0.090], fog: [1.6e-4, 1 / 360] },
  { h: 20, sun: [0.34, 0.38, 0.52], zenith: [0.012, 0.022, 0.080], mid: [0.040, 0.060, 0.150], horizon: [0.160, 0.150, 0.250], halo: [0.26, 0.24, 0.32], ambSky: [0.100, 0.120, 0.200], ambGround: [0.060, 0.058, 0.050], fog: [1.4e-4, 1 / 500] },
  { h: 22, sun: [0.22, 0.26, 0.36], zenith: [0.004, 0.008, 0.026], mid: [0.010, 0.018, 0.050], horizon: [0.040, 0.055, 0.100], halo: [0.10, 0.12, 0.18], ambSky: [0.050, 0.070, 0.120], ambGround: [0.030, 0.035, 0.030], fog: [1.2e-4, 1 / 600] },
  { h: 24, sun: [0.22, 0.26, 0.36], zenith: [0.004, 0.008, 0.026], mid: [0.010, 0.018, 0.050], horizon: [0.040, 0.055, 0.100], halo: [0.10, 0.12, 0.18], ambSky: [0.050, 0.070, 0.120], ambGround: [0.030, 0.035, 0.030], fog: [1.2e-4, 1 / 600] },
];
const KEYS = { sun: "sunColor", zenith: "uSkyZenith", mid: "uSkyMid", horizon: "uSkyHorizon", halo: "uSunHalo", ambSky: "uAmbSky", ambGround: "uAmbGround" };
const lerp3 = (a, b, t, into) => into.set(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);

/** Set the time of day (0 … 24 h): blends the palettes and moves the sun (at night: moonlight). */
function setHour(hour) {
  const h = ((hour % 24) + 24) % 24;
  game.hour = h;
  let i = 0;
  while (i < PALETTES.length - 2 && !(h >= PALETTES[i].h && h <= PALETTES[i + 1].h)) i++;
  const a = PALETTES[i], b = PALETTES[i + 1], t = (h - a.h) / Math.max(b.h - a.h, 1e-6);
  for (const [k, u] of Object.entries(KEYS)) if (u === "sunColor") lerp3(a.sun, b.sun, t, U.uSunColor.value); else lerp3(a[k], b[k], t, U[u].value);
  const density = a.fog[0] + (b.fog[0] - a.fog[0]) * t, reach = 1 / a.fog[1] + (1 / b.fog[1] - 1 / a.fog[1]) * t;
  U.uFog.value.set(density, 1 / reach, 0, 0);
  // the sun: rises in the east at 6, sets in the west at 19; through the night a high moon lights the scene
  const day = (h - 6) / 13;
  if (day > -0.04 && day < 1.04) {
    const ang = Math.PI * Math.max(0, Math.min(1, day));
    U.uSunDir.value.set(Math.cos(ang), Math.max(0.05, Math.sin(ang) * 0.85 + 0.05), -0.55).normalize();
  } else {
    const n = (h + 24 - 19) % 24 / 11;                 // 0 at dusk, 1 at dawn
    U.uSunDir.value.set(Math.cos(Math.PI * n) * 0.6, 0.55, -0.45).normalize();
  }
  $("timeOut").textContent = `${String(Math.floor(h)).padStart(2, "0")}:${String(Math.floor((h % 1) * 60)).padStart(2, "0")}`;
}
game.setHour = setHour;

// ── camera ─────────────────────────────────────────────────────────────────
// overview: the whole island in the frame, slowly circling; the viewer can drag and zoom.
// (the island is 4.6 × 3.6 km, 98 % of its land within 2.05 km of (135, −86); height data: tools)
// follow: a little behind and above the witch.
const orbit = { yaw: 0.6, pitch: 1.0, dist: 4700, target: new THREE.Vector3(135, 90, -86), auto: true };
const follow = { pos: new THREE.Vector3(), look: new THREE.Vector3() };
function updateCamera(dt) {
  if (game.flight) {                                       // keep the follow pose fresh even while visiting
    const f = game.flight, fw = f.fwd;
    follow.pos.lerp(_p.set(f.pos.x - fw.x * 11, f.pos.y + 4.2 - fw.y * 11, f.pos.z - fw.z * 11), 1 - Math.exp(-dt * 3.2));
    follow.look.lerp(_dir.set(f.pos.x + fw.x * 6, f.pos.y + 0.6 + fw.y * 6, f.pos.z + fw.z * 6), 1 - Math.exp(-dt * 5));
  }
  if (game.visit) return;                                  // the visit has its own camera (updateVisitCamera)
  if (game.view === "overview") {
    if (orbit.auto && !dragging) orbit.yaw += dt * 0.018;   // one turn in about six minutes
    camera.position.copy(overviewPosition(_p, orbit.target));
    camera.up.set(0, 1, 0);
    camera.lookAt(orbit.target);
    if (Math.abs(camera.fov - 55) > 0.01) { camera.fov = 55; camera.updateProjectionMatrix(); }
  } else if (game.flight) {
    camera.position.copy(follow.pos);
    camera.up.set(0, 1, 0);
    camera.lookAt(follow.look);
    if (Math.abs(camera.fov - 72) > 0.01) { camera.fov = 72; camera.updateProjectionMatrix(); }
  }
}
game.orbit = orbit;                                              // for tests and debug views
function setView(mode) {
  game.view = mode;
  if (mode === "follow" && game.flight) { follow.pos.set(game.flight.pos.x, game.flight.pos.y + 4, game.flight.pos.z + 11); follow.look.copy(game.flight.pos); }
  for (const b of document.querySelectorAll("[data-view]")) b.classList.toggle("on", b.dataset.view === mode);
}
game.setView = setView;
let dragging = false, last = null;
canvas.addEventListener("pointerdown", (e) => { dragging = true; last = [e.clientX, e.clientY]; });
window.addEventListener("pointerup", () => { dragging = false; });
window.addEventListener("pointermove", (e) => {
  if (game.view !== "overview" || !last) return;
  if (dragging) {
    orbit.yaw -= (e.clientX - last[0]) * 0.004;
    orbit.pitch = THREE.MathUtils.clamp(orbit.pitch + (e.clientY - last[1]) * 0.003, 0.12, 1.25);
    orbit.auto = false;
  }
  last = [e.clientX, e.clientY];
});
canvas.addEventListener("wheel", (e) => {
  if (game.view !== "overview") return;
  e.preventDefault();
  orbit.dist = THREE.MathUtils.clamp(orbit.dist * Math.exp(e.deltaY * 0.001), 700, 7500);
}, { passive: false });

// ── boot ───────────────────────────────────────────────────────────────────
async function boot() {
  setHour(15);
  const noise = makeNoiseTexture();
  U.uNoiseTex.value = noise.texture;
  game.noise = noise;
  const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
  blank.needsUpdate = true;
  for (const k of ["uWakeTex", "uStripTex", "uShadowTex", "uTownSh0", "uTownSh1", "uTownMask0", "uTownMask1"]) U[k].value = blank;

  setLoad(0.05, "正在升起海岛…");
  const riderLoad = Rider.load(renderer, `${ASSETS}/models`);
  const terrain = (game.terrain = await Terrain.load(renderer, ASSETS));
  terrain.mainView.mesh.renderOrder = 500;
  world.add(terrain.mainView.mesh);
  // the village, her cottage, the mill, the stone ring, the lighthouse and the floating isle
  const landmarks = (game.landmarks = new Landmarks(terrain).build());
  world.add(landmarks.group);
  await tick();

  setLoad(0.3, "正在铺开花海…");
  const meadow = (game.meadow = new Meadow(terrain, params.get("q") || "high"));
  world.add(meadow.group);

  setLoad(0.45, "正在描绘天空…");
  const sky = (game.sky = new Sky());
  world.add(sky.mesh);
  const clouds = new CloudBaker(renderer);
  clouds.begin();
  while (!clouds.done) { setLoad(0.45 + 0.25 * clouds.step(2), "正在描绘天空…"); await tick(); }
  sky.cloudTex.value = clouds.texture;
  sky.cloudOn.value = 1;

  const water = (game.water = new Water(sky));
  water.setupReflection(renderer, terrain);
  world.add(water.mesh);

  setLoad(0.8, "正在唤醒魔女…");
  const rider = (game.rider = await riderLoad);
  pipeline.overlay.add(rider.group, rider.lights);
  pipeline.overlay.environment = sky.bakeEnvironment(renderer);
  const vortex = (game.vortex = new VortexWake(terrain));
  game.wake = new Wake(renderer, vortex);
  game.strip = new Strip(renderer, vortex);
  const fx = (game.fx = new WindFX(terrain, noise, pipeline.uDepth));
  fx.vortex = vortex;
  fx.strip = game.strip;
  pipeline.overlay.add(fx.group);
  const flight = (game.flight = new Flight(terrain));
  const witch = (game.witch = new Witch(terrain));
  // her route passes over the landmarks (see landmarks.js for where they stand)
  const c = landmarks.centre, at = { crown: c.home, bay: c.village, head: landmarks.lighthouse, mountain: c.ring, west: c.mill };
  // (x, z only: the landmarks' own heights are the ground or a roof, not where she flies)
  witch.places = PLACES.map((p) => ({ ...p, x: at[p.name].x, z: at[p.name].z })).concat([{ name: "isle", x: c.isle.x, z: c.isle.z, y: c.isle.y - 14, agl: 0, r: 95, stay: 40 }]);
  const start = witch.places[0];
  flight.auto = witch;                                     // pilot.js flies the broom from here on
  flight.pos.set(start.x - start.r, witch.placeY({ ...start, x: start.x - start.r }), start.z);
  witch.yaw = flight.yaw = Math.PI / 2;
  witch.onArrive = game.witchEvents.onArrive;
  witch.onLeave = game.witchEvents.onLeave;

  resize();
  setLoad(1, "准备好了");
  game.ready = true;
  $("loading").classList.add("done");
  requestAnimationFrame(frame);
}

// ── the witch flies herself, and comes to the camera when called ────────────
// visit: the camera first glides to a point ahead of her; she turns, flies up to it and hovers
// a few metres in front of the lens (pilot.js). While she is there the pointer moves her head,
// a click on her triggers a reaction for the part that was touched, and she leaves on request.
const VISIT = { dist: 5.2, fov: 38, glide: 2.4, max: 30 };
const visit = { from: { pos: new THREE.Vector3(), look: new THREE.Vector3(), fov: 55 }, to: { pos: new THREE.Vector3(), look: new THREE.Vector3(), fov: 55 }, t: 1, dir: 1 };
const _dir = new THREE.Vector3(), _meet = new THREE.Vector3(), _side = new THREE.Vector3(), _hit = new THREE.Vector3(), _p = new THREE.Vector3();
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
const pointer = { x: 0, y: 0, moved: performance.now() };

/** The spot she hovers at: in front of the stage camera (fixed for the whole visit, so she has a
 *  steady target while the camera is still gliding there), a little below the centre of the frame. */
function anchorPoint(out) {
  const dir = _dir.subVectors(visit.to.look, visit.to.pos).normalize();
  // centred a touch high and to the left of the lens axis: her hat is above the spot, the broom
  // tail and cape hang below and behind it (measured from a rendered frame)
  const right = _side.set(-dir.z, 0, dir.x).normalize();
  return out.copy(visit.to.pos).addScaledVector(dir, VISIT.dist).addScaledVector(_p.set(0, 1, 0), 0.34).addScaledVector(right, -0.22);
}

/** Keep the speech bubble just above her hat, wherever on the screen she is. */
function placeSpeech() {
  if (!$("bubble").classList.contains("show")) return;
  _p.set(0, 1.30, -0.12).applyMatrix4(game.rider.group.matrixWorld).project(camera);   // hat tip, in rider space
  const b = $("bubble");
  b.style.left = `${(_p.x + 1) / 2 * window.innerWidth}px`;
  b.style.top = `${(1 - _p.y) / 2 * window.innerHeight - 14}px`;
}

/** Start a visit from wherever the camera is. */
function callWitch(reason) {
  if (!game.witch || game.visit) return;
  const f = game.flight, fw = f.fwd;
  // where she will be in a couple of seconds, and a spot to the side of her path to watch from
  _meet.copy(f.pos).addScaledVector(fw, 64);
  _side.set(-fw.z, 0, fw.x).normalize();
  visit.from.pos.copy(camera.position);
  visit.from.look.copy(game.view === "follow" ? follow.look : orbit.target);
  visit.from.fov = camera.fov;
  visit.to.pos.copy(_meet).addScaledVector(fw, -30).addScaledVector(_side, 11).add(_p.set(0, 5.5, 0));
  visit.to.look.copy(_meet);
  visit.to.fov = VISIT.fov;
  visit.t = 0;
  visit.dir = 1;
  game.visit = { reason, since: 0, stage: "glide" };
  game.witch.faceYaw = () => Math.atan2(camera.position.x - game.flight.pos.x, -(camera.position.z - game.flight.pos.z)) + 0.42;
  game.witch.call(() => anchorPoint(_hit));
  $("call").hidden = true;
  $("leave").hidden = false;
  game.lastCall = game.time;
}

function endWitchVisit() {
  if (!game.visit || game.visit.stage !== "visit") return;
  game.witch.leave();
}

game.witchEvents = {
  onArrive() {
    // she remembers her visitors: how often this browser has been visited by her, and the name given to her
    const store = game.memory;
    store.visits += 1;
    try { localStorage.setItem("sky.witch", JSON.stringify(store)); } catch (e) { /* private mode: she simply forgets */ }
    const h = game.hour, again = store.visits > 1, name = store.name ? `${store.name}，` : "";
    const day = h < 5.5 ? "夜里好呀，小岛都睡着了" : h < 9 ? "早上好" : h < 12 ? "上午好" : h < 14 ? "中午好" : h < 17 ? "你好呀，欢迎来到我的岛" : h < 19.5 ? "傍晚的风最舒服了" : "晚上好，提灯借你一点光";
    const hello = h < 9 || (h >= 12 && h < 17) ? day : `你${again ? "又" : ""}来看我了吗`;
    say(h < 12 || (h >= 12 && h < 17) ? `${name}${hello}` : `${name}${day}${again ? "，你又来啦" : ""}`, 5.5);
    if (again && store.visits % 5 === 0) setTimeout(() => say(`这已经是你第 ${store.visits} 次来啦`, 3200), 5600);
    game.visit.stage = "visit";
    game.visit.since = 0;
  },
  onLeave() {
    game.visit.stage = "back";
    visit.t = 0;
    visit.dir = -1;
    $("leave").hidden = true;
    $("call").hidden = false;
    hideSpeech();
  },
};

const TOUCH_LINES = { hat: "帽子要被风吹跑啦", head: "嘿嘿，你好", lantern: "提灯亮一点，晚上就不怕黑了", broom: "看好了，翻一个跟头", cape: "斗篷被风鼓起来了" };
canvas.addEventListener("pointerdown", (e) => {
  if (!game.visit || game.visit.stage !== "visit") return;
  ndc.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hit = ray.intersectObjects(game.rider.meshes, false)[0];
  if (!hit) return;
  // the hit in her own frame (the model is 1.28 × inside the rider group)
  game.rider.group.worldToLocal(_hit.copy(hit.point));
  _hit.multiplyScalar(1 / 1.28);
  const l = _hit;
  const part = l.y > 0.62 ? "hat" : l.y > 0.42 ? "head" : l.y < -0.05 && l.z > 0 ? "lantern" : l.y < 0.08 && Math.abs(l.x) < 0.07 ? "broom" : "cape";
  game.witch.touch(l);
  say(TOUCH_LINES[part], 3);
  game.visit.since = 0;
});
canvas.addEventListener("pointermove", (e) => {
  pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
  pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
  pointer.moved = performance.now();
  game.lastInput = game.time;
});
canvas.addEventListener("wheel", () => { game.lastInput = game.time; }, { passive: true });
// the name she uses: typed once, remembered with the rest
{
  const input = $("name");
  input.value = game.memory.name || "";
  input.addEventListener("change", () => {
    game.memory.name = input.value.trim().slice(0, 12);
    try { localStorage.setItem("sky.witch", JSON.stringify(game.memory)); } catch (e) { /* private mode: not kept */ }
    if (game.visit && game.visit.stage === "visit") say(game.memory.name ? `${game.memory.name}，我记住你的名字啦` : "好呀，不告诉我名字也没关系", 3.5);
  });
}
$("call").addEventListener("click", () => callWitch("button"));
$("leave").addEventListener("click", endWitchVisit);

function say(text, seconds) {
  const b = $("bubble");
  b.textContent = text;
  b.classList.add("show");
  clearTimeout(say.timer);
  say.timer = setTimeout(hideSpeech, seconds * 1000);
}
function hideSpeech() { $("bubble").classList.remove("show"); }

function overviewPosition(out, target) {
  const cp = Math.cos(orbit.pitch);
  return out.set(target.x + Math.cos(orbit.yaw) * cp * orbit.dist, target.y + Math.sin(orbit.pitch) * orbit.dist, target.z + Math.sin(orbit.yaw) * cp * orbit.dist);
}
function updateVisitCamera(dt) {
  const v = game.visit;
  if (!v) return;
  visit.t = Math.min(1, visit.t + dt / VISIT.glide);
  const k = visit.t * visit.t * (3 - 2 * visit.t);
  if (visit.dir > 0) {                                    // gliding out to the stage beside her path
    camera.position.lerpVectors(visit.from.pos, visit.to.pos, k);
    camera.lookAt(_hit.lerpVectors(visit.from.look, visit.to.look, k));
    camera.fov = visit.from.fov + (visit.to.fov - visit.from.fov) * k;
  } else {                                                // gliding back to whichever view is chosen
    const overview = game.view === "overview";
    camera.position.lerpVectors(visit.to.pos, overview ? overviewPosition(_p, orbit.target) : follow.pos, k);
    camera.lookAt(_hit.lerpVectors(visit.to.look, overview ? orbit.target : follow.look, k));
    camera.fov = visit.to.fov + ((overview ? 55 : 72) - visit.to.fov) * k;
  }
  camera.up.set(0, 1, 0);
  camera.updateProjectionMatrix();
  if (visit.t >= 1 && visit.dir < 0) { game.visit = null; return; }
  if (v.stage === "visit") {
    v.since += dt;
    // a little life in the frame: the camera drifts with the pointer
    camera.position.x += pointer.x * 0.25;
    camera.position.y += pointer.y * 0.18;
    game.witch.face = game.witch.faceYaw();
    // her head follows the pointer; after a while without movement she tilts it, curious
    const idle = performance.now() - pointer.moved > 2600;
    game.rider.uniforms.uGaze.value.set(pointer.x * 0.55, pointer.y * 0.30 + (idle ? 0.10 + Math.sin(game.time * 0.9) * 0.05 : 0));
    if (v.since > VISIT.max) endWitchVisit();
  }
}

const _bl = new THREE.Vector3(), _br = new THREE.Vector3();
function step(dt) {
  game.time += dt;
  if (game.landmarks) game.landmarks.update(dt, game.time, game.hour, U);
  U.uTime.value = game.time;
  // a day lasts 24 minutes unless the viewer is holding the time slider
  if (!game.holdTime) setHour(game.hour + (dt * 24) / (24 * 60));
  const { flight, rider, terrain, wake, fx, vortex, witch } = game;
  flight.update(dt, null, game.time);                      // pilot.js is flying (flight.auto)
  rider.update(dt, game.time, flight, terrain);
  // her gestures (pilot.js) reach the model through its wind uniforms
  const g = witch.gesture, u = rider.uniforms;
  u.uWave.value = g.wave;
  u.uHat.value = g.hat;
  u.uRiderWind.value += g.cape * 1.6;                      // the cape flares
  if (g.lantern > 0) rider.lantern.ax = Math.sin(game.time * 5.0) * 0.55 * g.lantern;   // the lantern swings wide
  if (!(game.visit && game.visit.stage === "visit")) u.uGaze.value.set(0, 0);
  vortex.update(dt, flight, game.time, fx.env.wind);
  wake.update(dt, flight);
  updateCamera(dt);
  updateVisitCamera(dt);
  // she comes on her own: to greet a first-time visitor, and when nobody has touched anything for a while
  if (!game.visit && game.time > (game.firstGreeted ? 1e9 : 9)) { game.firstGreeted = true; callWitch("first"); }
  if (!game.visit && game.time - (game.lastInput || 0) > 75 && game.time - (game.lastCall || -999) > 150) callWitch("idle");
  if (game.visit && game.visit.stage === "visit") placeSpeech();
  fx.update(dt, game.time, flight, camera, rider.sunVis, pipeline.size, pipeline.reversed);
  rider.group.updateMatrixWorld(true);
  _bl.set(-0.17, -0.02, 1.16).applyMatrix4(rider.group.matrixWorld);
  _br.set(0.17, -0.02, 1.16).applyMatrix4(rider.group.matrixWorld);
  fx.updateRibbons(dt, _bl, _br, camera.position, THREE.MathUtils.clamp((flight.speed - 34) / 26, 0, 1) * 0.42 + flight.boosting * 0.5);
  U.uRider.value.set(flight.pos.x, flight.pos.y, flight.pos.z, flight.speed);
  U.uRiderVel.value.copy(flight.vel);
  pipeline.params.speed = 0;                                              // the viewer does not ride: no speed blur
}
game.step = step;                                                         // lets tests advance time without waiting

function render(dt) {
  if (!pipeline.sceneRT) { resize(); if (!pipeline.sceneRT) return; }
  camera.updateMatrixWorld();
  U.uCamPos.value.copy(camera.position);
  game.rider.renderShadow(pipeline.reversed);
  game.water.renderReflection(camera, pipeline.size);
  game.terrain.select(game.terrain.mainView, camera);
  game.meadow.update(camera);
  game.water.update(camera);
  renderer.info.reset();
  pipeline.render(world, camera, dt);
}

let lastT = 0, fpsT = 0, frames = 0, fps = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const raw = lastT ? (now - lastT) / 1000 : 0.016;
  lastT = now;
  const dt = Math.min(raw, 0.05);
  if (!game.paused) step(dt);
  render(dt);
  frames++;
  if (now - fpsT > 1000) { fps = (frames * 1000) / (now - fpsT); frames = 0; fpsT = now; }
}
game.stats = () => ({ fps: Math.round(fps), tris: renderer.info.render.triangles, calls: renderer.info.render.calls, view: game.view, hour: +game.hour.toFixed(2), witch: game.flight ? [Math.round(game.flight.pos.x), Math.round(game.flight.pos.y), Math.round(game.flight.pos.z), Math.round(game.flight.speed * 3.6) + " km/h"] : null, camera: camera.position.toArray().map(Math.round) });

// ── interface ──────────────────────────────────────────────────────────────
(function buildNav() {
  const icons = {
    water: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/></svg>',
    sky: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 18h11a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.2 9.3 4.5 4.5 0 0 0 6 18z"/></svg>',
    space: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5.5"/><path d="M5 9.5c-2.4 1.2-3.6 2.6-3 3.6.9 1.6 6.5.6 12.6-2.2s10.3-6.1 9.4-7.6c-.5-1-2.4-1-4.8-.5"/></svg>',
    land: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 19l6-10 4 6 3-4 5 8z"/></svg>',
  };
  for (const s of SCENES) {
    const b = document.createElement("button");
    b.className = "scene" + (s.key === "sky" ? " on" : "") + (s.available ? "" : " soon");
    if (s.available && s.key !== "sky") b.addEventListener("click", () => { location.href = s.key === "water" ? "/" : s.url; });
    else if (!s.available) b.addEventListener("click", () => $("soonName").textContent = s.title);
    b.innerHTML = `${icons[s.key]}<span>${s.name}</span>${s.available ? "" : "<em>即将推出</em>"}`;
    $("scenes").appendChild(b);
  }
})();
for (const b of document.querySelectorAll("[data-view]")) b.addEventListener("click", () => setView(b.dataset.view));
$("time").addEventListener("input", (e) => { game.holdTime = true; setHour(Number(e.target.value)); });
$("time").addEventListener("change", (e) => { game.holdTime = false; });

boot().catch((err) => {
  console.error(err);
  $("loadStatus").textContent = "天空景加载失败：" + (err && err.message ? err.message : err);
});
