// Cyber Aquarium — water scene (3D, Three.js).
//
// The ecosystem running on the server is the single source of truth (core/ → WebSocket). This
// page renders it inside a real-scale planted tank:
//   • fish are drawn from CC0 models and driven by the ecosystem (ecosystem.js / fishview.js),
//   • the aquascape comes from the selected style (aquascape.js / flora.js),
//   • the tank, lighting and water effects live in tank.js / watereffects.js,
//   • all user actions go through the same HTTP API the 2D console uses.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { TANK, createTank } from "./tank.js";
import { createAquascape, AQUASCAPES, DEFAULT_AQUASCAPE, aquascapeStyle } from "./aquascape.js";
import { water, createMotes, createBubbles, createLightShafts } from "./watereffects.js";
import { spriteTexture } from "./textures.js";
import { species3d } from "./species3d.js";
import { TankFish, TankFood, subscribe, api, toEcosystemX, toTank } from "./ecosystem.js";
import { SCENES } from "./scenes.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const quality = params.get("q") === "low" ? { dpr: 1, lod: 0.5 } : { dpr: 2, lod: 1 };

// ── capability check: fall back to the 2D console when WebGL is missing ────
{
  const probe = document.createElement("canvas");
  const gl = probe.getContext("webgl2") || probe.getContext("webgl");
  if (!gl) { $("noWebGL").classList.add("show"); $("loading").classList.add("done"); throw new Error("WebGL unavailable"); }
}

const canvas = $("stage");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality.dpr));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.02;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const scene = new THREE.Scene();
const tank = createTank(scene, renderer);
const aquascapeHolder = new THREE.Group();
scene.add(aquascapeHolder);

// water effects
const bounds = { width: TANK.width - 2, depth: TANK.depth - 2, water: TANK.water - 1 };
const motes = createMotes(quality.lod >= 1 ? 700 : 320, bounds);
const bubbles = createBubbles(quality.lod >= 1 ? 36 : 18, { x: 12.4, y: 5.0, z: 8.3, height: TANK.water - 5.6 }, 0.42);
const shafts = createLightShafts(6, bounds, spriteTexture("shaft"));
scene.add(motes, bubbles, shafts);

// the living part: ecosystem fish and food
const fish = new TankFish(scene);
const food = new TankFood(scene);

// ── camera: an eye-level view into the tank, with a limited orbit ───────────
const camera = new THREE.PerspectiveCamera(34, 1, 0.5, 400);
const HOME = { pos: new THREE.Vector3(0, 10.2, 37), target: new THREE.Vector3(-0.4, 9.4, -1) };
camera.position.copy(HOME.pos);
const controls = new OrbitControls(camera, canvas);
controls.target.copy(HOME.target);
controls.enableDamping = true; controls.dampingFactor = 0.08;
controls.minDistance = 11; controls.maxDistance = 62;             // come close enough to watch the small fish
controls.minPolarAngle = 1.02; controls.maxPolarAngle = 1.66;          // stay inside a natural viewing cone
controls.minAzimuthAngle = -0.72; controls.maxAzimuthAngle = 0.72;
controls.update();

// ── state ───────────────────────────────────────────────────────────────────
const app = { style: DEFAULT_AQUASCAPE, aquascape: null, state: null, connected: false, light: 1, speed: 1, building: null };
let simTime = 0, paused = false, lastState = null;

function toast(msg) {
  const el = document.createElement("div"); el.className = "toast"; el.textContent = msg;
  $("toasts").appendChild(el);
  setTimeout(() => { el.classList.add("hide"); setTimeout(() => el.remove(), 320); }, 1800);
}
const setLoading = (text) => { const l = $("loadingText"); if (text) l.textContent = text; };

// ── aquascape style ─────────────────────────────────────────────────────────
async function setStyle(key, { silent = false } = {}) {
  const style = aquascapeStyle(key);
  if (app.building) app.building = null;                                   // a newer request supersedes the pending one
  const token = {};
  app.building = token;
  app.style = style.key;
  localStorage.setItem("aquascape", style.key);
  $("styleName").textContent = style.name;
  document.getElementById("sceneName").textContent = "水景";
  for (const b of $("styles").children) { b.classList.toggle("on", b.dataset.key === style.key); b.classList.toggle("busy", false); }
  setLoading(silent ? null : "正在布置水景…");
  try {
    const built = await createAquascape({ style: style.key, lod: quality.lod });
    if (app.building !== token) return;                                    // superseded
    const old = app.aquascape;
    app.aquascape = built;
    aquascapeHolder.add(built);
    if (old) aquascapeHolder.remove(old);
    fish.setObstacles(built.userData.keepOut);
    if (!silent) toast(`水景：${style.name}`);
  } catch (err) {
    console.error(err);
    if (!silent) toast("水景布置失败");
  } finally {
    if (app.building === token) app.building = null;
  }
}

// ── effects ─────────────────────────────────────────────────────────────────
const effects = {
  caustics: { label: "焦散光斑", on: true, apply: (on) => { tank.caustics = on; } },
  shafts: { label: "光柱", on: true, apply: (on) => { shafts.visible = on; } },
  motes: { label: "悬浮微粒", on: true, apply: (on) => { motes.visible = on; } },
  bubbles: { label: "气泡", on: true, apply: (on) => { bubbles.visible = on; } },
  surface: { label: "水面反射", on: true, apply: (on) => { tank.surface.visible = on; } },
};
function setEffect(name, on) {
  const e = effects[name]; if (!e) return;
  e.on = on; e.apply(on);
  const b = document.querySelector(`.tg[data-effect="${name}"]`); if (b) b.classList.toggle("on", on);
}

// ── environment controls ────────────────────────────────────────────────────
function paintRange(el) { const min = +el.min, max = +el.max; el.style.setProperty("--p", ((+el.value - min) / (max - min) * 100) + "%"); }
function applyLight(v) {
  app.light = v; tank.setLight(v);
  $("lightOut").textContent = Math.round(v * 100) + "%";
  paintRange($("light"));
}
function applySpeed(v) { app.speed = v; $("speedOut").textContent = v.toFixed(1) + "×"; paintRange($("speed")); }
const sendLater = {};                                                    // one debounced request per control
$("light").addEventListener("input", (e) => {
  applyLight(+e.target.value);
  app.lightTouched = performance.now();                                  // keep the mirror (below) from reverting the slider
  clearTimeout(sendLater.light); sendLater.light = setTimeout(() => api.setConfig({ light_level: +$("light").value }).catch(() => toast("灯光设置失败")), 160);
});
$("speed").addEventListener("input", (e) => {
  applySpeed(+e.target.value);
  clearTimeout(sendLater.speed); sendLater.speed = setTimeout(() => api.setConfig({ speed_scale: +$("speed").value }).catch(() => toast("游速设置失败")), 160);
});

// ── fish and food actions (all through the existing API) ────────────────────
let speciesInfo = [];
async function addFish(key) { try { await api.addFish(key, 1); toast(`添加一条${(species3d(key) || {}).name || key}`); } catch (e) { toast("添加失败"); } }
async function removeFish(key) {
  const mine = (app.state ? app.state.fish : []).filter((f) => f.species === key);
  if (!mine.length) return;
  try { await api.removeFish(mine[mine.length - 1].id); toast(`移除一条${species3d(key).name}`); } catch (e) { toast("移除失败"); }
}
async function feed(amount) { try { await api.feed(amount); toast(`已投食 ${amount} 份`); } catch (e) { toast("投食失败"); } }

// ── user interface construction ─────────────────────────────────────────────
const ICONS = {
  water: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/></svg>',
  sky: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 18h11a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.2 9.3 4.5 4.5 0 0 0 6 18z"/></svg>',
  space: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5.5"/><path d="M5 9.5c-2.4 1.2-3.6 2.6-3 3.6.9 1.6 6.5.6 12.6-2.2s10.3-6.1 9.4-7.6c-.5-1-2.4-1-4.8-.5"/></svg>',
  land: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 19l6-10 4 6 3-4 5 8z"/></svg>',
};
function buildScenes() {
  const nav = $("scenes");
  for (const s of SCENES) {
    const b = document.createElement("button");
    b.className = "scene" + (s.available && s.key === "water" ? " on" : "") + (s.available ? "" : " soon");
    b.dataset.scene = s.key;
    b.innerHTML = `${ICONS[s.key] || ""}<span>${s.name}</span>${s.available ? "" : "<em>即将推出</em>"}`;
    b.addEventListener("click", () => showScene(s));
    nav.appendChild(b);
  }
}
function showScene(s) {
  if (s.available) { if (s.url && s.url !== location.pathname) location.href = s.url; return; }
  $("soonIcon").innerHTML = ICONS[s.key] || "";
  $("soonTitle").textContent = s.title;
  $("soonHint").textContent = s.hint;
  $("soon").classList.add("show");
}
$("soonClose").addEventListener("click", () => $("soon").classList.remove("show"));
$("soon").addEventListener("click", (e) => { if (e.target === $("soon")) $("soon").classList.remove("show"); });

function buildStyles() {
  const host = $("styles");
  for (const [key, def] of Object.entries(AQUASCAPES)) {
    const b = document.createElement("button");
    b.className = "style"; b.dataset.key = key;
    const preview = `/static/textures/previews/${key}.jpg`;
    b.innerHTML = `<img src="${preview}" alt="" loading="lazy"><span class="cap">${def.name}</span>`;
    b.querySelector("img").addEventListener("error", () => b.querySelector("img").replaceWith(Object.assign(document.createElement("div"), { className: "noimg" })));
    b.title = def.desc;
    b.addEventListener("click", () => setStyle(key));
    host.appendChild(b);
  }
}
function buildEffects() {
  const host = $("effects");
  for (const [name, e] of Object.entries(effects)) {
    const b = document.createElement("button");
    b.className = "tg" + (e.on ? " on" : ""); b.dataset.effect = name;
    b.innerHTML = `<i></i>${e.label}`;
    b.addEventListener("click", () => setEffect(name, !e.on));
    host.appendChild(b);
  }
}
const speciesCards = new Map();
async function buildSpecies() {
  speciesInfo = await api.species();
  const host = $("species");
  for (const s of speciesInfo) {
    const sp = species3d(s.key);
    if (sp.retired) continue;                                         // no 3D model for this species at the moment
    const b = document.createElement("button");
    b.className = "sp"; b.dataset.key = s.key; b.style.setProperty("--c", sp.ui || "#9aa7b2");
    b.innerHTML = `<span class="sw"></span><b>${sp.name || s.name}</b><span class="n">0</span><span class="minus" title="移除一条">−</span>`;
    b.addEventListener("click", (e) => { if (e.target.classList.contains("minus")) removeFish(s.key); else addFish(s.key); });
    host.appendChild(b);
    speciesCards.set(s.key, b);
  }
}

function updateUI(state) {
  const set = (id, v) => { const el = $(id); if (el.textContent !== String(v)) el.textContent = v; };
  set("mFish", state.fish_count); set("mFood", state.food_count);
  const hungry = state.fish.filter((f) => f.state === "hungry").length;
  set("mHungry", hungry); $("cHungry").classList.toggle("warn", hungry > 0);
  const up = state.uptime;
  set("mUp", up > 3600 ? (up / 3600).toFixed(1) + "h" : up > 60 ? Math.round(up / 60) + "m" : Math.round(up) + "s");
  const counts = {};
  for (const f of state.fish) counts[f.species] = (counts[f.species] || 0) + 1;
  for (const [key, card] of speciesCards) {
    const n = counts[key] || 0;
    card.classList.toggle("has", n > 0);
    card.querySelector(".n").textContent = n;
  }
  $("fishSummary").textContent = `${state.fish.length} 条鱼 · ${Object.keys(counts).length} 种` + (fish.retired ? ` · ${fish.retired} 条暂不支持 3D 显示` : "");
  // mirror settings that may have been changed on another device (e.g. the 2D page) — but never
  // while the user is adjusting the slider here or a change of ours is still on its way
  const env = state.environment || {};
  const lightIdle = performance.now() - (app.lightTouched || 0) > 2500 && !sendLater.light && document.activeElement !== $("light");
  if (lightIdle && typeof env.light_level === "number" && Math.abs(env.light_level - app.light) > 0.06) {
    $("light").value = env.light_level; applyLight(env.light_level);
  }
}

// ── pointer: click the front glass to feed there (drag == orbit) ────────────
let down = null;
canvas.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY]; });
canvas.addEventListener("pointerup", (e) => {
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
  down = null;
  const ndc = new THREE.Vector2((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
  const ray = new THREE.Raycaster(); ray.setFromCamera(ndc, camera);
  const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -3.2);           // the plane the pellets sink in
  const hit = new THREE.Vector3();
  if (ray.ray.intersectPlane(plane, hit) && Math.abs(hit.x) < TANK.width / 2 - 1 && hit.y > 1 && hit.y < TANK.water) {
    api.feed(3, toEcosystemX(hit.x)).then(() => toast("已投食 3 份")).catch(() => toast("投食失败"));
  }
});
// ripple flash where the pellets enter the water
const flash = new THREE.PointLight(0xbfe9ff, 0, 14);
scene.add(flash);

// ── wire up the remaining controls ──────────────────────────────────────────
$("feed").addEventListener("click", () => feed(5));
$("clearFood").addEventListener("click", () => api.clearFood().then(() => toast("已清空食物")).catch(() => toast("操作失败")));
$("clearFish").addEventListener("click", () => { if (app.state && app.state.fish_count) api.clearFish().then(() => toast("已清空鱼群")).catch(() => toast("操作失败")); });
$("panelBtn").addEventListener("click", () => { $("panel").classList.toggle("hide"); frame(); });
const toggleCinema = () => { document.body.classList.toggle("cinema"); frame(); };
$("cinemaBtn").addEventListener("click", toggleCinema);
document.addEventListener("keydown", (e) => {
  if (e.target.tagName === "INPUT") return;
  if (e.key === "f" || e.key === "F") feed(5);
  else if (e.key === "h" || e.key === "H") toggleCinema();
  else if (e.key === "Escape") { if ($("soon").classList.contains("show")) $("soon").classList.remove("show"); else { document.body.classList.remove("cinema"); frame(); } }
});

// ── resize + loop ───────────────────────────────────────────────────────────
/** Keep the tank centred in the area not covered by the side panel. */
function frame() {
  const covered = window.innerWidth > 920 && !$("panel").classList.contains("hide") && !document.body.classList.contains("cinema");
  if (covered) camera.setViewOffset(window.innerWidth, window.innerHeight, 170, 0, window.innerWidth, window.innerHeight);
  else camera.clearViewOffset();
  camera.updateProjectionMatrix();
}
function resize() {
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  camera.aspect = window.innerWidth / window.innerHeight;
  frame();
}
window.addEventListener("resize", resize);
resize();

const timer = new THREE.Timer();
let fps = 0, shown = 0;
function loop() {
  requestAnimationFrame(loop);
  timer.update();
  const dt = Math.min(timer.getDelta(), 0.05);
  fps = fps * 0.94 + (dt > 0 ? 1 / dt : 0) * 0.06;
  if (!paused) simTime += dt;
  const t = simTime;
  water.uniforms.uTime.value = t;
  tank.update(t);
  motes.userData.update(t, dt);
  bubbles.userData.update(t, dt);
  shafts.userData.update(t);
  fish.update(dt, t);
  flash.intensity *= Math.exp(-dt * 4);
  if (performance.now() - shown > 600) {
    shown = performance.now();
    const info = renderer.info.render;
    $("connText").textContent = app.connected ? `${app.state ? app.state.fish_count : 0} 条鱼 · ${Math.min(Math.round(fps), 240)} FPS` : "重连中…";
    void info;
  }
  controls.update();
  renderer.render(scene, camera);
  if (window.MotionDebug) MotionDebug.draw();                         // key D: swim state read back from the ecosystem
  if (app.state && !$("loading").classList.contains("done") && app.aquascape) $("loading").classList.add("done");
}
loop();

// ── start-up ─────────────────────────────────────────────────────────────────
buildScenes(); buildStyles(); buildEffects();
(async () => {
  try {
    const cfg = await api.config();
    if (typeof cfg.light_level === "number") { $("light").value = cfg.light_level; applyLight(cfg.light_level); }
    if (typeof cfg.speed_scale === "number") { $("speed").value = cfg.speed_scale; applySpeed(cfg.speed_scale); }
  } catch (e) { console.warn("config unavailable", e); }
  await Promise.all([buildSpecies().catch((e) => console.warn(e)), setStyle(localStorage.getItem("aquascape") || params.get("style") || DEFAULT_AQUASCAPE, { silent: true })]);
  subscribe({
    onConnection: (on) => { app.connected = on; $("dot").classList.toggle("on", on); },
    onState: (state) => {
      app.state = state; lastState = state;
      fish.sync(state); food.sync(state); updateUI(state);
      if (state.food_count > (food.lastCount || 0)) { const p = toTankLocal(state.food_positions[state.food_positions.length - 1]); flash.position.set(p.x, TANK.water - 1.2, p.z); flash.intensity = 60; }
      food.lastCount = state.food_count;
      if (app.aquascape) $("loading").classList.add("done");
    },
  });
  setTimeout(() => $("loading").classList.add("done"), 9000);               // never trap the user on the loading screen
})();
const toTankLocal = (xy) => (xy ? { x: (xy[0] / 960 - 0.5) * (TANK.width - 3.4), z: 3.2 } : { x: 0, z: 3.2 });
if (window.MotionDebug) {                                             // key D / key N: motion debug overlay
  MotionDebug.init({ fish: () => app.state && app.state.fish, point: (f) => window.__aq3d.motionPoint(f) });
  const hint = document.querySelector(".hint");
  if (hint) hint.innerHTML += " · <kbd>D</kbd> 运动调试";
}

// hooks for automated checks and for the other scenes to reuse
window.__aq3d = {
  app, tank, scene, camera, fish, effects,
  /** Position on screen of an ecosystem point (and of one tank unit to its right), for the debug overlay. */
  motionPoint: (f) => {
    const v3 = new THREE.Vector3(), view = f.id !== undefined ? fish.views.get(f.id) : null;
    const p = toTank(f.x, f.y), z = view ? view.cur.z : 3.0, dy = view ? view.view.bodyLength * 0.18 : 0;
    const at = (x, y) => { v3.set(x, y, z).project(camera); return [(v3.x + 1) / 2 * window.innerWidth, (1 - v3.y) / 2 * window.innerHeight]; };
    const [sx, sy] = at(p.x, p.y - dy), [ax, ay] = at(p.x + 1, p.y - dy);
    return [sx, sy, ax - sx, ay - sy];
  },
  app, tank, scene, camera, fish, effects,
  stats: () => ({ calls: renderer.info.render.calls, tris: renderer.info.render.triangles, fish: fish.count, style: app.style, connected: app.connected, modelPlants: !!(app.aquascape && app.aquascape.userData.modelPlants) }),
  setStyle: (key) => setStyle(key, { silent: true }),
  setEffect,
  applyLight, applySpeed,
  feed: (n) => feed(n),
  listSpecies: () => speciesInfo.map((s) => s.key),
  project: (x, y, z) => { const v = new THREE.Vector3(x, y, z).project(camera); return [(v.x + 1) / 2 * window.innerWidth, (1 - v.y) / 2 * window.innerHeight]; },
  cameraTo: (...v) => { camera.position.set(v[0], v[1], v[2]); controls.target.set(v[3], v[4], v[5]); controls.update(); },
  freeze: (on) => { paused = on; },
  state: () => lastState,
  /** sample the fish for `ms` milliseconds: closest any fish gets to solid scenery (cm, negative = clipping) */
  audit: (ms = 4000) => new Promise((resolve) => {
    let best = Infinity, worst = null; const t0 = performance.now();
    const tick = () => {
      const hard = (app.aquascape && app.aquascape.userData.keepOut || []).filter((b) => b.kind !== "plants");
      for (const { id, p } of fish.positions()) for (const b of hard) {
        const dx = Math.max(b.min[0] - p.x, p.x - b.max[0]), dy = Math.max(b.min[1] - p.y, p.y - b.max[1]), dz = Math.max(b.min[2] - p.z, p.z - b.max[2]);
        const c = (dx <= 0 && dy <= 0 && dz <= 0) ? Math.max(dx, dy, dz) : Math.hypot(Math.max(dx, 0), Math.max(dy, 0), Math.max(dz, 0));
        if (c < best) { best = c; worst = { id, kind: b.kind, p: [+p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2)] }; }
      }
      if (performance.now() - t0 < ms) requestAnimationFrame(tick);
      else resolve({ ms, minClearanceCm: +best.toFixed(2), worst, fish: fish.count });
    };
    requestAnimationFrame(tick);
  }),
};
