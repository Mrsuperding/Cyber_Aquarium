// Networking, UI and the main loop. index.html loads these in order: core.js, scenery.js, fish.js, app.js.
"use strict";
// ── Resize ──────────────────────────────────────────────────
function resize() {
  const w = $("tankWrap").clientWidth, h = $("tankWrap").clientHeight;
  if (!w || !h) return;
  const dpr = Math.min(window.devicePixelRatio || 1, QUALITY.dprCap);
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  if (Math.abs(canvas.width / WORLD_W - k) > 1e-6 || backdrop.width !== canvas.width) { k = canvas.width / WORLD_W; buildBackdrop(); }
}
new ResizeObserver(resize).observe($("tankWrap"));

// ── Loop with adaptive quality ──────────────────────────────
let lastT = 0, frameAcc = 0, frameN = 0, lastSwitch = 0;
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min((now - lastT) / 1000 || .016, .05); lastT = now;
  const t = now / 1000;
  // position = last server position + forward extrapolation + a residual that decays within ~0.2 s.
  // Nothing ever pulls a fish backwards: at a U-turn the residual is tiny, and the heading below
  // follows the real on-screen motion.
  const nowS = now / 1000;
  for (const r of sim.values()) {
    r.lx = r.x; r.ly = r.y;
    const el = Math.min(Math.max(nowS - r.st, 0), 0.5), decay = Math.exp(-el * 10), s = r.surge || 1;
    r.x = clamp(r.sx + r.vx * el * s + r.ox * decay, 2, WORLD_W - 2);
    r.y = clamp(r.sy + r.vy * el * s + r.oy * decay, 2, WORLD_H - 2);
  }
  drawScene(dt, t);
  if (selectedId !== null) drawPortrait();
  // Motion debug overlay (key D / key N) — reads the swim state the ecosystem reports.
  if (window.MotionDebug) {
    MotionDebug.init({ fish: () => state && state.fish, point: (f) => [f.x * k, f.y * k, k, 0] });   // world → screen is a plain scale here
    MotionDebug.draw();
  }
  if (QUALITY.mode === "auto") {
    frameAcc += dt; frameN++;
    if (frameN >= 45) {
      const avg = frameAcc / frameN; frameAcc = 0; frameN = 0;
      if (now - lastSwitch > 4000) {
        if (avg > .028 && QUALITY.level === "high") { applyLevel("smooth"); lastSwitch = now; }
        else if (avg < .014 && QUALITY.level === "smooth") { applyLevel("high"); lastSwitch = now; }
      }
    }
  }
}
requestAnimationFrame(loop);

// ════════════════════════════════════════════════════════════
// WebSocket + UI
// ════════════════════════════════════════════════════════════
let ws = null, lastMsgT = 0, hzEma = 10;
function connect() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.onopen = () => { $("dot").classList.add("on"); $("connText").textContent = "已连接"; log("已连接到鱼缸"); };
  ws.onclose = () => { $("dot").classList.remove("on"); $("connText").textContent = "重连中"; setTimeout(connect, 2000); };
  ws.onmessage = (e) => {
    const now = performance.now();
    if (lastMsgT) hzEma = hzEma * .9 + (1000 / (now - lastMsgT)) * .1;
    lastMsgT = now;
    state = JSON.parse(e.data);
    const seen = new Set(), nowS = now / 1000;
    for (const f of state.fish) {
      seen.add(f.id);
      const r = ensure(f), kk = .6;
      // residual = how far the old extrapolation missed the new server position (≈0 on a straight
      // course); it keeps the rendered position continuous and then decays. The normal forward
      // lead (velocity × elapsed) is deliberately NOT part of it.
      const el = Math.min(Math.max(nowS - r.st, 0), 0.5), decay = Math.exp(-el * 10), s = r.surge || 1;
      r.ox = (r.sx + r.vx * el * s - f.x) + r.ox * decay;
      r.oy = (r.sy + r.vy * el * s - f.y) + r.oy * decay;
      r.sx = f.x; r.sy = f.y; r.st = nowS;
      r.vx += (f.vx - r.vx) * kk; r.vy += (f.vy - r.vy) * kk;
    }
    for (const id of [...sim.keys()]) if (!seen.has(id)) { sim.delete(id); if (selectedId === id) select(null); }
    if (selectedId !== null && !seen.has(selectedId)) select(null);
    $("connText").textContent = `已连接 · ${hzEma.toFixed(0)} Hz`;
    syncUI();
  };
}

// ── UI helpers ──────────────────────────────────────────────
function toast(msg) {
  const el = document.createElement("div"); el.className = "toast"; el.textContent = msg;
  $("toasts").appendChild(el);
  setTimeout(() => { el.classList.add("hide"); setTimeout(() => el.remove(), 320); }, 1700);
}
function log(msg) {
  const el = $("log"), t = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const d = document.createElement("div"); d.innerHTML = `<b>${t}</b><span></span>`; d.lastChild.textContent = msg;
  el.prepend(d); while (el.children.length > 4) el.lastChild.remove();
}
const setNum = (el, v) => { if (el.textContent !== String(v)) { el.textContent = v; el.animate && el.animate([{ transform: "scale(1.18)", opacity: .5 }, { transform: "scale(1)", opacity: 1 }], { duration: 260, easing: "ease-out" }); } };
const fmtAge = (s) => s > 3600 ? (s / 3600).toFixed(1) + "h" : s > 60 ? Math.round(s / 60) + "m" : Math.round(s) + "s";
const depthLabel = (d) => d < .37 ? "上层" : d < .63 ? "中层" : "下层";
const stateLabel = { normal: "正常", hungry: "饥饿", eating: "进食中", panic: "惊慌" };
const hungerClass = (h) => h > 70 ? "bad" : h > 40 ? "warn" : "";

async function api(path, body) {
  const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  return r.json();
}
window.feed = async (n) => { await api("/api/feed", { amount: n }); toast(`已投食 ${n} 份`); log(`投食 ${n} 份`); };
window.clearFood = async () => { await api("/api/food/clear"); toast("已清空食物"); log("清空食物"); };
window.addRandom = async () => { const s = SP_KEYS[Math.floor(Math.random() * SP_KEYS.length)]; await addFish(s); };
window.addFish = async (s) => { await api("/api/fish/add", { species: s, count: 1 }); toast(`已添加 ${SPECIES[s].name}`); log(`添加 ${SPECIES[s].name}`); };
window.removeLast = async () => { if (!state || !state.fish.length) return; const f = state.fish[state.fish.length - 1]; await api("/api/fish/remove", { fish_id: f.id }); toast(`已移除 ${SPECIES[f.species].name} #${f.id}`); log(`移除 #${f.id}`); };
window.clearFish = async () => { if (!confirm("确定清空所有鱼？")) return; await api("/api/fish/clear"); toast("已清空鱼群"); log("清空鱼群"); };
window.setSpeed = async (v) => { v = parseFloat(v); $("speedOut").textContent = v.toFixed(1) + "×"; $("speed").style.setProperty("--p", ((v - .2) / 2.3 * 100) + "%"); await api("/api/config", { speed_scale: v }); };
window.setLight = async (v) => { v = parseFloat(v); $("lightOut").textContent = Math.round(v * 100) + "%"; $("light").style.setProperty("--p", (v * 100) + "%"); await api("/api/config", { light_level: v }); };

// ── Species chips + resident list ───────────────────────────
const rows = new Map(), speciesBtns = [];
function syncUI() {
  if (!state) return;
  setNum($("cFish").firstElementChild, state.fish_count);
  setNum($("cFood").firstElementChild, state.food_count);
  const hungry = state.fish.filter(f => f.state === "hungry").length;
  setNum($("cHungry").firstElementChild, hungry);
  $("cHungry").classList.toggle("warn", hungry > 0);
  const up = state.uptime;
  setNum($("cUp").firstElementChild, up > 3600 ? (up / 3600).toFixed(1) + "h" : up > 60 ? Math.round(up / 60) + "m" : Math.round(up) + "s");
  $("fishTotal").textContent = `${state.fish_count} 条`;
  for (const b of speciesBtns) b.querySelector("b").textContent = state.species_counts[b.dataset.key] || 0;

  const list = $("fishList"), seen = new Set(), frag = document.createDocumentFragment();
  let prev = null;
  for (const f of state.fish) {
    seen.add(f.id);
    const row = rows.get(f.id) || makeRow(f);
    updateRow(row, f);
    if ((prev && prev.nextSibling !== row) || (!prev && list.firstChild !== row)) frag.appendChild(row);
    prev = row;
  }
  if (frag.childNodes.length) list.appendChild(frag);
  for (const [id, row] of rows) if (!seen.has(id)) { row.remove(); rows.delete(id); }
  const empty = list.querySelector(".empty");
  if (!state.fish.length && !empty) list.innerHTML = `<div class="empty">鱼缸里还没有鱼</div>`;
  else if (state.fish.length && empty) empty.remove();

  const f = selectedId !== null ? state.fish.find(x => x.id === selectedId) : null;
  if (f) renderDetail(f);
}
function makeRow(f) {
  const sp = SPECIES[f.species] || SPECIES.goldfish;
  const row = document.createElement("div"); row.className = "frow"; row.dataset.id = f.id;
  row.innerHTML = `<canvas width="124" height="68"></canvas><div class="fi"><b>${sp.name}</b><span>#${f.id}</span></div>
    <svg class="ring" viewBox="0 0 22 22"><circle class="bg" cx="11" cy="11" r="8"/><circle class="fg" cx="11" cy="11" r="8"/></svg><span class="fp"></span>`;
  const sprite = getSprite(f.species, f.id % 3, false).canvas;
  const cg = row.firstChild.getContext("2d"), s = Math.min(118 / sprite.width, 62 / sprite.height);
  cg.imageSmoothingQuality = "high";
  cg.drawImage(sprite, (124 - sprite.width * s) / 2, (68 - sprite.height * s) / 2, sprite.width * s, sprite.height * s);
  row.addEventListener("click", () => select(selectedId === f.id ? null : f.id, true));
  rows.set(f.id, row);
  return row;
}
function updateRow(row, f) {
  const h = clamp(f.hunger, 0, 100);
  row.style.setProperty("--h", (h / 100).toFixed(3));
  row.querySelector(".ring").setAttribute("class", "ring " + hungerClass(h));
  row.querySelector(".fp").textContent = Math.round(h) + "%";
  row.querySelector(".fi span").textContent = `#${f.id} · ${depthLabel(f.depth)} · ${stateLabel[f.state] || f.state}`;
  row.classList.toggle("sel", f.id === selectedId);
}
function select(id, scroll) {
  selectedId = id;
  const d = $("detail");
  if (id === null) { d.hidden = true; d.dataset.id = ""; for (const r of rows.values()) r.classList.remove("sel"); return; }
  const f = (state && state.fish.find(x => x.id === id)) || (sim.get(id) || {}).meta;
  if (f) renderDetail(f);
  d.hidden = false;
  if (scroll) { const row = rows.get(id); if (row) row.scrollIntoView({ block: "nearest", behavior: "smooth" }); }
}
function renderDetail(f) {
  const d = $("detail"), sp = SPECIES[f.species] || SPECIES.goldfish, h = clamp(f.hunger, 0, 100);
  if (d.dataset.id !== String(f.id)) {                      // build once per fish; later updates only touch values
    d.dataset.id = f.id;
    d.innerHTML = `<canvas class="portrait" id="dPortrait" width="544" height="208"></canvas>
      <div class="detail-body">
      <div class="dh"><b>${sp.name}<i>#${f.id}</i></b><button class="x" onclick="select(null)" title="关闭">✕</button></div>
      <div class="drow"><span class="k">状态</span><span class="tag" data-v="state"></span><span class="k" style="width:auto;margin-left:8px">水层</span><span class="v" data-v="depth"></span></div>
      <div class="drow"><svg class="ring" data-v="ring" viewBox="0 0 22 22"><circle class="bg" cx="11" cy="11" r="8"/><circle class="fg" cx="11" cy="11" r="8"/></svg><span class="k">饥饿</span><span class="v" data-v="hunger"></span></div>
      <div class="drow"><span class="k">成长</span><div class="meter"><i data-v="growth"></i></div><span class="v" data-v="growthT"></span></div>
      <div class="drow" style="flex-wrap:wrap"><span class="k">体型</span><span class="v" data-v="size"></span><span class="k" style="width:auto;margin-left:8px">游速</span><span class="v" data-v="speed"></span><span class="k" style="width:auto;margin-left:8px">年龄</span><span class="v" data-v="age"></span></div>
      <div class="dbtns"><button class="btn primary sm" onclick="feedHere(${f.id})">投喂它</button><button class="btn sm" onclick="select(null)">取消选择</button></div>
      </div>`;
  }
  const q = (k) => d.querySelector(`[data-v="${k}"]`);
  const tag = q("state"); tag.textContent = stateLabel[f.state] || f.state;
  tag.className = "tag " + (f.state === "hungry" ? "hungry" : f.state === "eating" ? "eating" : "");
  q("depth").textContent = depthLabel(f.depth);
  const ring = q("ring"); ring.style.setProperty("--h", (h / 100).toFixed(3)); ring.setAttribute("class", "ring " + hungerClass(h));
  q("hunger").textContent = Math.round(h) + "%";
  q("growth").style.width = Math.round(f.growth) + "%"; q("growthT").textContent = Math.round(f.growth) + "%";
  q("size").textContent = f.size.toFixed(1); q("speed").textContent = Math.round(Math.hypot(f.vx, f.vy)) + " px/s"; q("age").textContent = fmtAge(f.age);
}
window.feedHere = async (id) => { const f = state && state.fish.find(x => x.id === id); if (!f) return; await api("/api/feed", { amount: 3, x: f.x }); toast(`在 ${SPECIES[f.species].name} #${id} 附近投食`); log(`投喂 #${id}`); };
window.select = select;

// ── Pointer: click water → feed, click fish → select ────────
canvas.addEventListener("click", (e) => {
  const rect = canvas.getBoundingClientRect();
  const x = (e.clientX - rect.left) / rect.width * WORLD_W, y = (e.clientY - rect.top) / rect.height * WORLD_H;
  let best = null, bd = 1e9;
  if (state) for (const f of state.fish) {
    const r = sim.get(f.id) || f, sp = SPECIES[f.species] || SPECIES.goldfish, S = f.size * SIZE_BOOST;
    const dx = (r.x - x) / (S * (sp.nx + sp.ex) * .55), dy = (r.y - y) / (S * Math.max(.7, sp.ey * .95));
    const d = dx * dx + dy * dy;
    if (d < 1 && d < bd) { bd = d; best = f.id; }
  }
  if (best !== null) { select(best === selectedId ? null : best, true); return; }
  api("/api/feed", { amount: 3, x });
  spawnRipple(x);
  toast("已投食 3 份"); log(`投食 @ ${Math.round(x)}`);
});

// ── Keyboard / quality / cinema / fullscreen ────────────────
document.addEventListener("keydown", (e) => {
  if (e.target.tagName === "INPUT") return;
  if (e.key === "f" || e.key === "F") feed(5);
  else if (e.key === "c" || e.key === "C") clearFood();
  else if (e.key === "a" || e.key === "A") addRandom();
  else if (e.key === "h" || e.key === "H") toggleCinema();
  else if (e.key === "Escape") { if (document.body.classList.contains("cinema")) toggleCinema(); else select(null); }
});
$("qualitySeg").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  for (const x of $("qualitySeg").children) x.classList.toggle("on", x === b);
  QUALITY.mode = b.dataset.q;
  applyLevel(QUALITY.mode === "smooth" ? "smooth" : "high");
});
function toggleCinema() {
  const on = document.body.classList.toggle("cinema");
  $("cinemaHint").classList.toggle("show", on);
  if (on) setTimeout(() => $("cinemaHint").classList.remove("show"), 3200);
  resize();
}
$("cinemaBtn").addEventListener("click", toggleCinema);
$("fsBtn").addEventListener("click", () => { document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen && document.documentElement.requestFullscreen(); });
document.addEventListener("fullscreenchange", resize);

// ── Init ────────────────────────────────────────────────────
(async () => {
  try {
    const species = await (await fetch("/api/species")).json();
    const host = $("speciesBtns");
    for (const s of species) {
      const sp = SPECIES[s.key]; if (!sp) continue;
      const b = document.createElement("button"); b.className = "sp-chip"; b.dataset.key = s.key; b.style.setProperty("--c", sp.ui);
      b.innerHTML = `<span class="sw"></span>${sp.name}<b>0</b><span class="plus">+</span>`;
      b.addEventListener("click", () => addFish(s.key));
      host.appendChild(b); speciesBtns.push(b);
    }
    const cfg = await (await fetch("/api/config")).json();
    $("speed").value = cfg.speed_scale; setSpeed(cfg.speed_scale);
    $("light").value = cfg.light_level; setLight(cfg.light_level);
  } catch (err) { log("初始化失败: " + err.message); }
  resize();
  connect();
})();

// debug hooks for automated checks
window.__aquarium = { SPECIES, getSprite, sim, drawFish, get state() { return state; }, world: [WORLD_W, WORLD_H], QUALITY, SIZE_BOOST };
