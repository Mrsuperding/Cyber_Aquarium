// Fish motion and rendering, scene composition, live portrait. index.html loads these in order: core.js, scenery.js, fish.js, app.js.
"use strict";
// ════════════════════════════════════════════════════════════
// Fish: dead-reckoned motion + a travelling body wave
// The sprite is sliced into narrow strips that are displaced laterally by a wave whose
// amplitude grows from head to tail, so the whole body swims (not just the tail).
// ════════════════════════════════════════════════════════════
const sim = new Map();        // id → render state
let selectedId = null;
function ensure(f) {
  let r = sim.get(f.id);
  if (!r) {
    r = { x: f.x, y: f.y, sx: f.x, sy: f.y, st: performance.now() / 1000, ox: 0, oy: 0,      // sx/sy: last server position; ox/oy: decaying residual
          lx: f.x, ly: f.y, mvx: f.vx, mvy: f.vy, vx: f.vx, vy: f.vy, h: Math.atan2(f.vy, f.vx), turn: 0, phase: f.id * 1.7, pt: f.id * .9,
          amp: .06, act: 1, surge: 1, speed: Math.hypot(f.vx, f.vy), variant: f.id % 3, blink: 0, nextBlink: 1.5 + (f.id * .37) % 4,
          nA: hashNoise(f.id * 1.37 + .5), nB: hashNoise(f.id * 2.11 + 2), meta: f };
    sim.set(f.id, r);
  }
  return r;
}
function updateFish(r, f, dt, t) {
  const sp = SPECIES[f.species] || SPECIES.goldfish, sw = sp.swim;
  r.meta = f;
  // heading follows the direction the fish actually travels on screen (falling back to the
  // server velocity when it is barely moving), so a fish never drifts tail-first
  const mdx = r.x - r.lx, mdy = r.y - r.ly, mspd = Math.hypot(mdx, mdy) / Math.max(dt, 1e-3);
  if (mspd > 10) { const w = Math.min(1, dt * 12); r.mvx += (mdx / dt - r.mvx) * w; r.mvy += (mdy / dt - r.mvy) * w; }
  else { const w = Math.min(1, dt * 4); r.mvx += (r.vx - r.mvx) * w; r.mvy += (r.vy - r.mvy) * w; }
  const d = wrapAngle(Math.atan2(r.mvy, r.mvx) - r.h), dh = d * Math.min(1, dt * 16);
  r.h += dh;                                                         // fish turn the head first, quickly
  r.turn += (dh / Math.max(dt, 1e-3) - r.turn) * Math.min(1, dt * 6);
  const speed = Math.hypot(r.vx, r.vy); r.speed = speed;
  const speedN = Math.min(speed / 110, 1);
  const bodyPx = (sp.nose - sp.ped) * f.size * SIZE_BOOST;
  r.act = 1 + .35 * r.nA(t * .35 + f.id);                            // burst & coast activity
  // tail-beat frequency from the Strouhal relation  St = f·A / U
  const fBeat = clamp(sw.st * speed / Math.max(2 * sw.amp * bodyPx, 1), sw.fmin, sw.fmax) * (.78 + .22 * r.act);
  r.phase += dt * TAU * fBeat;
  r.amp = sw.amp * (.72 + .28 * speedN) * (.75 + .25 * r.act);
  r.pt += dt * (sw.pectF[0] + sw.pectF[1] * speedN);
  r.surge = 1 + .22 * r.nB(t * .55 + f.id * .7);                     // surge / glide, reconciled by the server
  r.nextBlink -= dt;
  if (r.nextBlink <= 0) { r.blink = .16; r.nextBlink = 2.5 + Math.random() * 4.5; }
  if (r.blink > 0) r.blink -= dt;
}
function drawFish(r, f, light, g = ctx) {
  const sp = SPECIES[f.species] || SPECIES.goldfish, sw = sp.swim, S = f.size * SIZE_BOOST;
  const sprite = getSprite(f.species, r.variant, r.blink > 0);
  const speedN = Math.min((r.speed || 0) / 110, 1);
  const bend = clamp(r.turn * .12, -.38, .38);                       // body curls into the turn
  const flip = Math.abs(r.h) > Math.PI / 2 ? -1 : 1;                 // keep the back up when facing left
  const off = (x) => {
    const u = Math.max(0, (sp.nose - x) / (sp.nose - sp.ped));      // 0 nose … 1 peduncle … >1 tail fin
    return r.amp * (sw.head + (1 - sw.head) * Math.pow(u, 1.5)) * Math.sin(r.phase - sw.k * u) + bend * Math.pow(u, 1.3);
  };
  g.save();
  g.translate(r.x, r.y); g.rotate(r.h);
  // small yaw of the head in antiphase with the beat + a slow wander of the pose
  const yaw = sw.yaw * (.6 + .8 * speedN) * Math.sin(r.phase + .9);
  g.translate(.08 * S, 0); g.rotate(yaw); g.translate(-.08 * S, 0);
  g.scale(1, flip);
  // body strips (slight overlap avoids seams)
  const n = QUALITY.strips, uw = (sp.nx + sp.ex) / n, swid = sprite.canvas.width / n, sh = sprite.canvas.height;
  for (let i = 0; i < n; i++) {
    const x0 = -sp.ex + i * uw, xc = x0 + uw * .5;
    g.drawImage(sprite.canvas, i * swid, 0, swid + 1, sh, x0 * S, (-sp.ey + off(xc)) * S, (uw + 1 / PSS) * S, sp.ey * 2 * S);
  }
  // near-side pectoral fin: rowing / sculling sweep (not locked to the tail beat)
  const P = sp.pect, th = 2.36 + sw.pectAmp * Math.sin(TAU * r.pt * .5 + .6), len = P.l * S * (.86 + .14 * Math.cos(TAU * r.pt * .5));
  g.save(); g.translate(P.x * S, (P.y + off(P.x)) * S); g.rotate(th);
  g.fillStyle = P.col; g.beginPath(); g.moveTo(0, 0);
  g.quadraticCurveTo(len * .5, -len * .14, len, -len * .05);
  g.quadraticCurveTo(len * .55, len * .14, 0, 0); g.closePath(); g.fill();
  g.strokeStyle = "rgba(255,255,255,.35)"; g.lineWidth = .7; g.beginPath(); g.moveTo(len * .08, len * .01); g.quadraticCurveTo(len * .5, -len * .11, len * .96, -len * .05); g.stroke();
  g.restore();
  // hungry fish gape
  if (f.state === "hungry" && f.species !== "neon_tetra") {
    const mx = (sp.nose - (.02 + .012 * Math.sin(r.phase))) * S;
    ellipse(g, mx, off(sp.nose) * S + .022 * S, .04 * S, .034 * S, "70,20,0", .8);
  }
  g.restore();

  if (g !== ctx) return;
  // selection ring
  if (f.id === selectedId) {
    ctx.save(); ctx.translate(r.x, r.y); ctx.rotate(r.h);
    ctx.strokeStyle = "rgba(130,225,255,.9)"; ctx.lineWidth = 1.4 / k; ctx.setLineDash([6 / k, 5 / k]); ctx.lineDashOffset = -performance.now() * .02;
    ctx.beginPath(); ctx.ellipse(0, 0, (sp.nx + sp.ex) * .52 * S + 4, Math.max(S * .45, sp.ey * S * .82) + 3, 0, 0, TAU); ctx.stroke();
    ctx.restore();
  }
  // hunger marker
  if (f.hunger > 60) {
    const pulse = .5 + .5 * Math.sin(performance.now() * .006 + f.id);
    const my = r.y - sp.ey * S - 9;
    blob(ctx, r.x, my, 7 + pulse * 4, 7 + pulse * 4, "255,150,80", .45 * light + .15, 0, .2);
    ctx.fillStyle = `rgba(255,170,100,${.7 + pulse * .3})`; ctx.beginPath(); ctx.arc(r.x, my, 2.3, 0, TAU); ctx.fill();
  }
}
function drawShadow(r, sp, S) {
  const hr = clamp((SAND_Y - r.y) / (SAND_Y - 60), 0, 1);
  const rx = S * (1.0 + hr * .8), x = r.x - Math.cos(r.h) * (sp.nx + sp.ex) * .5 * S * .5;
  ctx.globalAlpha = .55 * (1 - hr * .55);
  ctx.drawImage(getShadow(), x + 6 - rx * .5, SAND_Y - 6 + hr * 8, rx, rx * .5);
  ctx.globalAlpha = 1;
}

// ── Frame ───────────────────────────────────────────────────
let state = null, lastLight = 1, lightSmooth = 1;
function drawScene(dt, t) {
  const lightTarget = state ? state.environment.light_level : 1;
  lightSmooth += (lightTarget - lightSmooth) * Math.min(1, dt * 3);
  const light = lightSmooth;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(backdrop, 0, 0);
  ctx.setTransform(k, 0, 0, k, 0, 0);

  drawRays(t, light);
  drawCaustics(t, light);
  drawSurface(t, light, dt);

  if (state) {
    const order = [];
    for (const f of state.fish) { const r = ensure(f); updateFish(r, f, dt, t); order.push(r); }
    order.sort((a, b) => (a.meta.species === "angelfish" ? 0 : 1) - (b.meta.species === "angelfish" ? 0 : 1) || a.y - b.y);
    for (const r of order) drawShadow(r, SPECIES[r.meta.species] || SPECIES.goldfish, r.meta.size * SIZE_BOOST);
    drawPlants(t, "back");
    drawFood();
    for (const r of order) drawFish(r, r.meta, light);
  } else {
    drawPlants(t, "back");
  }
  drawPlants(t, "front");

  drawBubbles(dt, t, light);
  drawMotes(dt, t);

  // light level darkens the whole tank; CSS var lights the room
  if (light < .995) { ctx.fillStyle = `rgba(3,8,16,${(1 - light) * .62})`; ctx.fillRect(0, 0, WORLD_W, WORLD_H); }
  if (Math.abs(light - lastLight) > .015) { lastLight = light; document.documentElement.style.setProperty("--l", light.toFixed(3)); }
}
// Live portrait of the selected fish in the detail card (large scale → detail becomes visible)
function drawPortrait() {
  const r = sim.get(selectedId); if (!r) return;
  const el = $("dPortrait"); if (!el) return;
  const g = el.getContext("2d"), W = el.width, H = el.height, sp = SPECIES[r.meta.species] || SPECIES.goldfish;
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, H);
  const sh = g.createLinearGradient(0, H * .7, 0, H); sh.addColorStop(0, "rgba(0,0,0,0)"); sh.addColorStop(1, "rgba(0,10,20,.4)");
  g.fillStyle = sh; g.fillRect(0, H * .7, W, H * .3);
  blob(g, W * .5, H * .9, W * .3, 9, "0,6,16", .45, 0, .5);
  g.imageSmoothingQuality = "high";
  const size = Math.min(150 / sp.ey, 420 / (sp.nx + sp.ex)) / SIZE_BOOST;
  drawFish(Object.assign({}, r, { x: W * .52, y: H * .47, h: 0, turn: 0 }), Object.assign({}, r.meta, { size, id: -1, hunger: 0 }), 1, g);
}
