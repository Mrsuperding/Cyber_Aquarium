// Tank scenery: substrate, plants, water surface and light. index.html loads these in order: core.js, scenery.js, fish.js, app.js.
"use strict";
// ════════════════════════════════════════════════════════════
// Canvas tank (world: 960 × 600; fish positions come from the server)
// ════════════════════════════════════════════════════════════
const canvas = $("tank");
const ctx = canvas.getContext("2d");
ctx.imageSmoothingQuality = "high";
const WORLD_W = 960, WORLD_H = 600, SAND_Y = 572, SURF_Y = 10;
let k = 1;                                   // canvas px per world unit
const backdrop = document.createElement("canvas");

const QUALITY = { mode: "auto", level: "high", dprCap: 2, strips: 36, motes: 120, bubbles: 26, caustics: true };
function applyLevel(level) {
  QUALITY.level = level;
  document.body.classList.toggle("no-blur", level !== "high");
  if (level === "high") Object.assign(QUALITY, { dprCap: 2, strips: 36, motes: 120, bubbles: 26, caustics: true });
  else Object.assign(QUALITY, { dprCap: 1.25, strips: 20, motes: 50, bubbles: 14, caustics: false });
  resize();
}

// ── Deterministic scenery ───────────────────────────────────
const rnd = mulberry(20260626);
const RAYS = [{ x: 150, w: 60, ph: 0 }, { x: 360, w: 110, ph: 1.7 }, { x: 590, w: 90, ph: 3.2 }, { x: 800, w: 56, ph: 4.6 }, { x: 260, w: 36, ph: 5.5 }];
const FLORA = (() => {
  const vallis = [52, 300, 618, 902].map((x, i) => ({ x, tone: [0, 1, 2, 0][i], blades: Array.from({ length: 11 + (i % 2) * 3 }, (_, j) => ({
    dx: (rnd() - .5) * 30, L: (i % 2 ? 130 : 165) + rnd() * (i % 2 ? 95 : 130), lean: (rnd() - .5) * .55, ph: rnd() * TAU, w: 5 + rnd() * 2.6 })) }));
  const swords = [152, 470, 806].map(x => ({ x, leaves: Array.from({ length: 8 }, (_, j) => ({ ang: -Math.PI / 2 + (j - 3.5) * .3 + (rnd() - .5) * .1, L: 66 + rnd() * 62, w: 8 + rnd() * 6, ph: rnd() * TAU })) }));
  const bushy = [236, 716].map(x => ({ x, stems: Array.from({ length: 6 }, () => ({ dx: (rnd() - .5) * 36, L: 60 + rnd() * 72, ph: rnd() * TAU })) }));
  const carpet = [108, 396, 562, 862].map(x => ({ x, tufts: Array.from({ length: 10 + Math.floor(rnd() * 5) }, () => ({ dx: (rnd() - .5) * 34, L: 11 + rnd() * 13, lean: (rnd() - .5) * .9, ph: rnd() * TAU })) }));
  const far = [170, 470, 790].map(x => ({ x, blades: Array.from({ length: 7 }, () => ({ dx: (rnd() - .5) * 44, L: 70 + rnd() * 110, lean: (rnd() - .5) * .8, w: 5 + rnd() * 3 })) }));
  return { vallis, swords, bushy, carpet, far };
})();
const VALLIS_TONES = [["#0a3d2e", "#2e9c6c"], ["#1a5528", "#74c74a"], ["#0b3d45", "#3bb09a"]];
const ROCKS = [{ x: 208, w: 104, h: 44, s: 3 }, { x: 742, w: 132, h: 54, s: 11 }, { x: 548, w: 58, h: 22, s: 5 }].map(r => ({
  ...r, pts: Array.from({ length: 11 }, (_, i) => { const t = i / 10; return [r.x - r.w / 2 + r.w * t, SAND_Y + 7 - Math.sin(t * Math.PI) ** .7 * r.h * (.78 + rnd() * .3)]; }), moss: rnd() > .45 }));
const PEBBLES = Array.from({ length: 20 }, () => ({ x: rnd() * WORLD_W, y: SAND_Y + 9 + rnd() * 15, rx: 3 + rnd() * 5.5, ry: 1.8 + rnd() * 2.4, c: rnd() > .5 ? "150,160,170" : "118,98,78" }));
const SAND_FINE = Array.from({ length: 1500 }, () => ({ x: rnd() * WORLD_W, y: SAND_Y + 3 + rnd() * 25, r: .35 + rnd() * .45, a: .07 + rnd() * .17, light: rnd() > .5 }));
const SAND_COARSE = Array.from({ length: 300 }, () => ({ x: rnd() * WORLD_W, y: SAND_Y + 4 + rnd() * 22, r: .9 + rnd() * 1.3, a: .1 + rnd() * .2, light: rnd() > .5 }));
const WOOD = [   // driftwood: [start, control, end], width start → end
  { p: [[872, 584], [812, 520], [690, 452]], w: [17, 5] },
  { p: [[818, 520], [760, 492], [672, 500]], w: [10, 3] },
  { p: [[760, 486], [748, 442], [706, 418]], w: [8, 2.5] },
  { p: [[846, 556], [884, 520], [912, 500]], w: [9, 3] },
];
const MOTES = Array.from({ length: 160 }, () => ({ x: rnd() * WORLD_W, y: rnd() * WORLD_H, r: .5 + rnd() * 1.1, sp: 4 + rnd() * 9, ph: rnd() * TAU, a: .16 + rnd() * .28 }));
const BUBBLE_COLS = [96, 500, 586];
const BUBBLES = Array.from({ length: 40 }, (_, i) => ({ col: BUBBLE_COLS[i % 3], y: rnd() * WORLD_H, r: 1.1 + rnd() * 2.2, sp: 22 + rnd() * 36, ph: rnd() * TAU }));
const GLINTS = Array.from({ length: 18 }, (_, i) => ({ x: rnd() * WORLD_W, w: 5 + rnd() * 11, ph: rnd() * TAU, sp: .5 + rnd() }));
const RIPPLES = [];
function spawnRipple(x) { RIPPLES.push({ x, t: 0 }); if (RIPPLES.length > 8) RIPPLES.shift(); }

// ── Caustic tile (tileable Worley network) ──────────────────
function makeCausticTile(size = 256, cells = 7) {
  const c = document.createElement("canvas"); c.width = c.height = size;
  const g = c.getContext("2d"), img = g.createImageData(size, size), d = img.data;
  const r = mulberry(99), pts = [];
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) pts.push([(i + r()) / cells, (j + r()) / cells]);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const fx = x / size, fy = y / size; let f1 = 9, f2 = 9;
    const ci = Math.floor(fx * cells), cj = Math.floor(fy * cells);
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const p = pts[((cj + dj + cells) % cells) * cells + ((ci + di + cells) % cells)];
      let dx = p[0] - fx, dy = p[1] - fy; dx -= Math.round(dx); dy -= Math.round(dy);
      const dist = Math.sqrt(dx * dx + dy * dy) * cells;
      if (dist < f1) { f2 = f1; f1 = dist; } else if (dist < f2) f2 = dist;
    }
    const v = Math.pow(Math.max(0, 1 - (f2 - f1) * 1.15), 7);
    const o = (y * size + x) * 4; d[o] = d[o + 1] = 230; d[o + 2] = 255; d[o + 3] = Math.round(v * 255);
  }
  g.putImageData(img, 0, 0);
  return c;
}
const causticTile = makeCausticTile();
const cauBuf = document.createElement("canvas"); cauBuf.width = 480; cauBuf.height = 160;
let causticPat = null, shadowSprite = null;
function getShadow() {
  if (shadowSprite) return shadowSprite;
  const c = document.createElement("canvas"); c.width = 96; c.height = 48;
  const g = c.getContext("2d"); const rg = g.createRadialGradient(48, 24, 0, 48, 24, 46);
  rg.addColorStop(0, "rgba(0,6,16,.6)"); rg.addColorStop(.5, "rgba(0,6,16,.3)"); rg.addColorStop(1, "rgba(0,6,16,0)");
  g.fillStyle = rg; g.save(); g.translate(48, 24); g.scale(1, .5); g.beginPath(); g.arc(0, 0, 46, 0, TAU); g.fill(); g.restore();
  shadowSprite = c; return c;
}

// ── Shared shapes ───────────────────────────────────────────
// Ribbon leaf: quadratic centreline with a tapering width profile
function ribbon(g, bx, by, L, lean, w, sway, cDark, cLight, n = 6) {
  const cx = bx + lean * L * .18 + sway * L * .25, cy = by - L * .52;
  const tx = bx + lean * L * .5 + sway * L, ty = by - L;
  const left = [], right = [], mid = [];
  for (let i = 0; i <= n; i++) {
    const s = i / n, o = 1 - s;
    const x = o * o * bx + 2 * o * s * cx + s * s * tx, y = o * o * by + 2 * o * s * cy + s * s * ty;
    let dx = 2 * o * (cx - bx) + 2 * s * (tx - cx), dy = 2 * o * (cy - by) + 2 * s * (ty - cy);
    const m = Math.hypot(dx, dy) || 1; dx /= m; dy /= m;
    const ww = w * .5 * (s < .12 ? .55 + s / .12 * .45 : Math.pow(1 - (s - .12) / .88, .85));
    left.push([x + dy * ww, y - dx * ww]); right.push([x - dy * ww, y + dx * ww]); mid.push([x, y]);
  }
  g.fillStyle = cDark; g.beginPath(); smooth(g, left, true, 3); smooth(g, right.reverse(), false, 3); g.closePath(); g.fill();
  if (cLight) {
    g.strokeStyle = cLight; g.lineWidth = Math.max(.7, w * .2); g.lineCap = "round";
    g.beginPath(); g.moveTo(mid[1][0], mid[1][1]); for (let i = 2; i < n; i++) g.lineTo(mid[i][0], mid[i][1]); g.stroke();
  }
}
function woodPiece(g, p, w0, w1) {
  const [p0, c, p1] = p, L = [], R = [], N = 16;
  for (let i = 0; i <= N; i++) {
    const s = i / N, o = 1 - s;
    const x = o * o * p0[0] + 2 * o * s * c[0] + s * s * p1[0], y = o * o * p0[1] + 2 * o * s * c[1] + s * s * p1[1];
    let dx = 2 * o * (c[0] - p0[0]) + 2 * s * (p1[0] - c[0]), dy = 2 * o * (c[1] - p0[1]) + 2 * s * (p1[1] - c[1]);
    const m = Math.hypot(dx, dy) || 1; dx /= m; dy /= m;
    const w = (w0 + (w1 - w0) * s) * .5; L.push([x + dy * w, y - dx * w]); R.push([x - dy * w, y + dx * w]);
  }
  g.beginPath(); smooth(g, L); smooth(g, R.slice().reverse(), false); g.closePath();
  const wg = g.createLinearGradient(0, Math.min(p0[1], p1[1]) - 10, 0, Math.max(p0[1], p1[1]) + 10);
  wg.addColorStop(0, "#7a5234"); wg.addColorStop(.5, "#54351f"); wg.addColorStop(1, "#2e1c10");
  g.fillStyle = wg; g.fill();
  g.strokeStyle = "rgba(255,214,170,.16)"; g.lineWidth = 1.6; g.beginPath(); smooth(g, L.slice(1, -1), true, 3); g.stroke();
  g.strokeStyle = "rgba(20,10,5,.35)"; g.lineWidth = 1; g.beginPath();
  smooth(g, L.map(([x, y], i) => [x + (R[i][0] - x) * .35, y + (R[i][1] - y) * .35]).slice(1, -1), true, 3); g.stroke();
}

// ── Static backdrop (rebuilt on resize) ─────────────────────
function buildBackdrop() {
  backdrop.width = canvas.width; backdrop.height = canvas.height;
  const g = backdrop.getContext("2d"); g.setTransform(k, 0, 0, k, 0, 0);
  const wg = g.createLinearGradient(0, 0, 0, WORLD_H);
  wg.addColorStop(0, "#10385a"); wg.addColorStop(.3, "#0b2a48"); wg.addColorStop(.62, "#071d34"); wg.addColorStop(1, "#04101f");
  g.fillStyle = wg; g.fillRect(0, 0, WORLD_W, WORLD_H);
  // distant plant silhouettes
  for (const c of FLORA.far) for (const b of c.blades) ribbon(g, c.x + b.dx, SAND_Y + 6, b.L, b.lean, b.w, 0, "rgba(8,40,44,.6)", null);
  // substrate: lit top layer, darker lower layer, grain
  const sg = g.createLinearGradient(0, SAND_Y - 6, 0, WORLD_H);
  sg.addColorStop(0, "#cdb98a"); sg.addColorStop(.22, "#b8a370"); sg.addColorStop(.62, "#8f7b4a"); sg.addColorStop(1, "#5c4c2e");
  g.fillStyle = sg; g.beginPath(); g.moveTo(0, SAND_Y + 10);
  for (let x = 0; x <= WORLD_W; x += 22) g.lineTo(x, SAND_Y + 4 + Math.sin(x * .045) * 3 + Math.sin(x * .013) * 3.5);
  g.lineTo(WORLD_W, WORLD_H); g.lineTo(0, WORLD_H); g.closePath(); g.fill();
  g.strokeStyle = "rgba(255,246,214,.4)"; g.lineWidth = 1.1; g.beginPath();
  for (let x = 0; x <= WORLD_W; x += 22) { const y = SAND_Y + 4 + Math.sin(x * .045) * 3 + Math.sin(x * .013) * 3.5; x ? g.lineTo(x, y) : g.moveTo(x, y); }
  g.stroke();
  for (const d of SAND_FINE) { g.fillStyle = d.light ? `rgba(245,234,200,${d.a})` : `rgba(60,46,24,${d.a})`; g.beginPath(); g.arc(d.x, d.y, d.r, 0, TAU); g.fill(); }
  for (const d of SAND_COARSE) { g.fillStyle = d.light ? `rgba(236,224,190,${d.a})` : `rgba(50,38,20,${d.a})`; g.beginPath(); g.arc(d.x, d.y, d.r, 0, TAU); g.fill(); }
  // pebbles
  for (const p of PEBBLES) {
    ellipse(g, p.x, p.y + 1.4, p.rx * 1.05, p.ry * .8, "20,16,10", .35);
    ellipse(g, p.x, p.y, p.rx, p.ry, p.c, .92);
    ellipse(g, p.x - p.rx * .28, p.y - p.ry * .35, p.rx * .42, p.ry * .4, "255,255,255", .26);
  }
  // rocks: lit top facet, dark underside, speckles, moss
  for (const r of ROCKS) {
    g.fillStyle = "rgba(10,8,4,.35)"; g.beginPath(); g.ellipse(r.x, SAND_Y + 11, r.w * .56, 5, 0, 0, TAU); g.fill();
    g.beginPath(); g.moveTo(r.pts[0][0], r.pts[0][1]); for (const p of r.pts) g.lineTo(p[0], p[1]);
    g.lineTo(r.x + r.w / 2 + 6, SAND_Y + 10); g.lineTo(r.x - r.w / 2 - 6, SAND_Y + 10); g.closePath();
    const rg = g.createLinearGradient(0, SAND_Y - r.h, 0, SAND_Y + 10);
    rg.addColorStop(0, "#7b8c9b"); rg.addColorStop(.45, "#465560"); rg.addColorStop(1, "#1c252d"); g.fillStyle = rg; g.fill();
    g.fillStyle = "rgba(235,242,250,.14)"; g.beginPath(); g.moveTo(r.pts[3][0], r.pts[3][1]);
    for (let i = 4; i < 8; i++) g.lineTo(r.pts[i][0], r.pts[i][1]); g.lineTo(lerp(r.pts[7][0], r.x, .5), r.pts[7][1] + r.h * .3); g.closePath(); g.fill();
    const rr = mulberry(r.s); for (let i = 0; i < 40; i++) { const t = rr(), yy = rr(); g.fillStyle = rr() > .5 ? "rgba(255,255,255,.1)" : "rgba(0,0,0,.18)"; g.beginPath(); g.arc(r.x - r.w * .4 + t * r.w * .8, SAND_Y + 4 - yy * r.h * .8, .8 + rr(), 0, TAU); g.fill(); }
    if (r.moss) for (let i = 0; i < 4; i++) blob(g, r.x - r.w * .25 + i * r.w * .17, SAND_Y + 6 - r.h * (.72 - Math.abs(i - 1.5) * .12), 9, 4, "70,140,60", .55, 0, .5);
  }
  // driftwood
  for (const w of WOOD) woodPiece(g, w.p, w.w[0], w.w[1]);
  g.fillStyle = "rgba(10,8,4,.3)"; g.beginPath(); g.ellipse(872, 588, 46, 5, 0, 0, TAU); g.fill();
}

// ── Dynamic layers ──────────────────────────────────────────
function drawRays(t, light) {
  ctx.save(); ctx.globalCompositeOperation = "screen";
  for (const r of RAYS) {
    const sway = Math.sin(t * .25 + r.ph) * 28, a = (.03 + .025 * Math.sin(t * .4 + r.ph * 1.3)) * light * light;
    const g = ctx.createLinearGradient(0, 0, 0, WORLD_H);
    g.addColorStop(0, `rgba(160,215,255,${a * 1.7})`); g.addColorStop(.55, `rgba(150,210,255,${a})`); g.addColorStop(1, "rgba(150,210,255,0)");
    ctx.fillStyle = g; ctx.beginPath();
    ctx.moveTo(r.x + sway - r.w * .5, SURF_Y); ctx.lineTo(r.x + sway + r.w * .5, SURF_Y);
    ctx.lineTo(r.x + sway + r.w * 1.7 + 40, WORLD_H); ctx.lineTo(r.x + sway - r.w * 1.7 - 20, WORLD_H); ctx.closePath(); ctx.fill();
  }
  const sk = ctx.createRadialGradient(WORLD_W / 2, -60, 0, WORLD_W / 2, -60, 420);
  sk.addColorStop(0, `rgba(170,220,255,${.16 * light})`); sk.addColorStop(1, "rgba(170,220,255,0)");
  ctx.fillStyle = sk; ctx.fillRect(0, 0, WORLD_W, 240);
  ctx.restore();
}
function drawCaustics(t, light) {
  if (!QUALITY.caustics || light < .02) return;
  if (!causticPat) causticPat = cauBuf.getContext("2d").createPattern(causticTile, "repeat");
  const g = cauBuf.getContext("2d");
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, 480, 160); g.globalCompositeOperation = "source-over";
  g.fillStyle = causticPat;
  causticPat.setTransform(new DOMMatrix().translateSelf(t * 9, t * 3).scaleSelf(.62));
  g.fillRect(0, 0, 480, 160);
  causticPat.setTransform(new DOMMatrix().translateSelf(-t * 6, t * 5 + 40).scaleSelf(.41));
  g.fillRect(0, 0, 480, 160);
  const fade = g.createLinearGradient(0, 0, 0, 160);
  fade.addColorStop(0, "rgba(255,255,255,0)"); fade.addColorStop(.45, "rgba(255,255,255,.35)"); fade.addColorStop(1, "rgba(255,255,255,1)");
  g.globalCompositeOperation = "destination-in"; g.fillStyle = fade; g.fillRect(0, 0, 480, 160);
  ctx.save(); ctx.globalCompositeOperation = "screen"; ctx.globalAlpha = .5 * light;
  ctx.drawImage(cauBuf, 0, 280, WORLD_W, 320);
  ctx.restore();
}
// Water surface seen from the side: a calm, slowly breathing meniscus line separating the
// dark air gap above from the lit water below, with glints and soft under-surface reflections.
const surfY = (x, t) => SURF_Y + 1.3 * Math.sin(x * TAU / 640 + t * .42) + .85 * Math.sin(x * TAU / 285 - t * .75 + 1.7) + .45 * Math.sin(x * TAU / 150 + t * 1.15);
function traceSurface(t, offset = 0) {
  ctx.moveTo(0, surfY(0, t) + offset);
  for (let x = 16; x <= WORLD_W + 16; x += 16) ctx.lineTo(x, surfY(x, t) + offset);
}
function drawSurface(t, light, dt) {
  // air gap above the water line (seen through the glass: dark, slightly greenish)
  ctx.beginPath(); traceSurface(t); ctx.lineTo(WORLD_W + 16, -2); ctx.lineTo(0, -2); ctx.closePath();
  const air = ctx.createLinearGradient(0, 0, 0, SURF_Y + 4);
  air.addColorStop(0, "rgba(4,12,20,.95)"); air.addColorStop(1, "rgba(16,44,62,.72)");
  ctx.fillStyle = air; ctx.fill();
  // light pooling just under the surface
  ctx.save(); ctx.beginPath(); traceSurface(t); ctx.lineTo(WORLD_W + 16, SURF_Y + 26); ctx.lineTo(0, SURF_Y + 26); ctx.closePath(); ctx.clip();
  const glow = ctx.createLinearGradient(0, SURF_Y - 3, 0, SURF_Y + 26);
  glow.addColorStop(0, `rgba(150,220,255,${.2 * light})`); glow.addColorStop(1, "rgba(150,220,255,0)");
  ctx.fillStyle = glow; ctx.fillRect(0, 0, WORLD_W, SURF_Y + 28);
  // under-surface reflections: soft light streaks hanging from the line
  ctx.globalCompositeOperation = "screen";
  for (let i = 0; i < 7; i++) {
    const x = 70 + i * 130 + Math.sin(t * .3 + i * 1.9) * 22, sway = Math.sin(t * .5 + i) * 14;
    const len = 26 + 14 * Math.sin(t * .7 + i * 2.3);
    const rg = ctx.createLinearGradient(0, SURF_Y, 0, SURF_Y + len);
    rg.addColorStop(0, `rgba(190,232,255,${.11 * light})`); rg.addColorStop(1, "rgba(190,232,255,0)");
    ctx.fillStyle = rg; ctx.beginPath();
    ctx.moveTo(x - 14, surfY(x, t)); ctx.lineTo(x + 14, surfY(x, t)); ctx.lineTo(x + 4 + sway, SURF_Y + len); ctx.lineTo(x - 8 + sway, SURF_Y + len); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
  // the meniscus itself: soft shadow beneath, bright line on top
  ctx.save(); ctx.lineJoin = "round";
  ctx.strokeStyle = `rgba(0,16,30,${.34 * light + .1})`; ctx.lineWidth = 3.2; ctx.beginPath(); traceSurface(t, 1.6); ctx.stroke();
  ctx.strokeStyle = `rgba(214,240,255,${.52 * light + .12})`; ctx.lineWidth = 1.15; ctx.beginPath(); traceSurface(t, 0); ctx.stroke();
  ctx.strokeStyle = `rgba(255,255,255,${.22 * light})`; ctx.lineWidth = .5; ctx.beginPath(); traceSurface(t, -.9); ctx.stroke();
  // moving glints along the line
  for (const gl of GLINTS) {
    const x = (gl.x + t * 14 * gl.sp) % WORLD_W, tw = .5 + .5 * Math.sin(t * 2.1 * gl.sp + gl.ph);
    ctx.fillStyle = `rgba(235,250,255,${tw * .5 * light})`;
    ctx.beginPath(); ctx.ellipse(x, surfY(x, t) - .3, gl.w * (.6 + .4 * tw), .75, 0, 0, TAU); ctx.fill();
  }
  ctx.restore();
  // ripples only when something breaks the surface (food)
  ctx.save();
  for (let i = RIPPLES.length - 1; i >= 0; i--) {
    const r = RIPPLES[i]; r.t += dt; const p = r.t / 1.3;
    if (p >= 1) { RIPPLES.splice(i, 1); continue; }
    const a = (1 - p) * (1 - p) * .6 * light, y = surfY(r.x, t);
    ctx.strokeStyle = `rgba(215,242,255,${a})`; ctx.lineWidth = 1.2 - p * .7;
    ctx.beginPath(); ctx.ellipse(r.x, y, 3 + p * 24, (3 + p * 24) * .22, 0, 0, TAU); ctx.stroke();
    ctx.strokeStyle = `rgba(215,242,255,${a * .5})`;
    ctx.beginPath(); ctx.ellipse(r.x, y, 1.5 + p * 15, (1.5 + p * 15) * .22, 0, 0, TAU); ctx.stroke();
  }
  ctx.restore();
}
function drawPlants(t, layer) {
  if (layer === "back") {
    // tall ribbon plants (Vallisneria-like) with lagging tips
    for (const c of FLORA.vallis) for (const b of c.blades) {
      const sway = (Math.sin(t * .85 + b.ph) + Math.sin(t * .31 + b.ph * 2.3) * .5) * .03 * (.5 + b.L / 260);
      ribbon(ctx, c.x + b.dx, SAND_Y + 12, b.L, b.lean, b.w, sway, VALLIS_TONES[c.tone][0], VALLIS_TONES[c.tone][1]);
    }
    // fine needle fans
    for (const c of FLORA.bushy) for (const s of c.stems) {
      const sway = Math.sin(t * .9 + s.ph) * .035, bx = c.x + s.dx, by = SAND_Y + 12, tx = bx + sway * s.L, ty = by - s.L;
      ctx.strokeStyle = "#2a8a58"; ctx.lineWidth = 1.5; ctx.lineCap = "round"; ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(tx, ty); ctx.stroke();
      ctx.strokeStyle = "#46c489"; ctx.lineWidth = 1.05; ctx.beginPath();
      for (let kN = 1; kN <= 4; kN++) {
        const sN = kN / 4.6, px = bx + (tx - bx) * sN, py = by + (ty - by) * sN, rN = 6 + 6 * sN * (s.L / 130);
        for (let j = 0; j < 7; j++) { const a = -Math.PI * .5 + (j - 3) * .44 + Math.sin(t * 1.3 + kN + s.ph) * .06; ctx.moveTo(px, py); ctx.lineTo(px + Math.cos(a) * rN, py + Math.sin(a) * rN); }
      }
      ctx.stroke();
    }
    // broad ruffled leaves
    for (const c of FLORA.swords) for (const l of c.leaves) swordLeaf(ctx, c, l, t);
  } else {
    // short foreground carpet
    ctx.lineCap = "round";
    for (const c of FLORA.carpet) for (const tf of c.tufts) {
      const sway = Math.sin(t * 1.2 + tf.ph) * .05;
      ribbon(ctx, c.x + tf.dx, SAND_Y + 13, tf.L, tf.lean, 2.3, sway, "#073a2b", "#0f6b4b", 3);
    }
  }
}
function swordLeaf(g, c, l, t) {
  const sw = Math.sin(t * .72 + l.ph) * .065, a = l.ang + sw;
  const sx = c.x + Math.cos(a) * 12, sy = SAND_Y + 12;
  const ex = sx + Math.cos(a) * l.L * .3, ey = sy + Math.sin(a) * l.L * .3;
  g.strokeStyle = "#0d4a38"; g.lineWidth = 2.6; g.lineCap = "round"; g.beginPath(); g.moveTo(sx, sy); g.quadraticCurveTo(sx + Math.cos(a) * 14, sy + Math.sin(a) * 14, ex, ey); g.stroke();
  const tx = ex + Math.cos(a) * l.L * .6 + sw * l.L * .5, ty = ey + Math.sin(a) * l.L * .6;
  const nx = -Math.sin(a), ny = Math.cos(a), lp = [], rp = [];
  for (let i = 0; i <= 7; i++) {
    const s = i / 7, cxp = ex + (tx - ex) * s, cyp = ey + (ty - ey) * s;
    const ww = l.w * Math.pow(Math.sin(Math.PI * Math.min(1, .08 + s * .96)), .7) * (1 + .13 * Math.sin(s * 9.5 + l.ph));
    const droop = s * s * l.L * .1;
    lp.push([cxp + nx * ww, cyp + ny * ww + droop]); rp.push([cxp - nx * ww, cyp - ny * ww + droop]);
  }
  const grad = g.createLinearGradient(ex, ey, tx, ty + l.L * .1);
  grad.addColorStop(0, "#0c4a33"); grad.addColorStop(1, "#33a76e");
  g.fillStyle = grad; g.beginPath(); smooth(g, lp, true, 3); smooth(g, rp.reverse(), false, 3); g.closePath(); g.fill();
  g.strokeStyle = "rgba(160,235,180,.5)"; g.lineWidth = .9; g.beginPath(); g.moveTo(ex, ey); g.quadraticCurveTo((ex + tx) / 2, (ey + ty) / 2 + l.L * .05, tx, ty + l.L * .1); g.stroke();
}
function drawBubbles(dt, t, light) {
  for (let i = 0; i < QUALITY.bubbles; i++) {
    const b = BUBBLES[i];
    b.y -= b.sp * dt; const x = b.col + Math.sin(t * 2.2 + b.ph) * (3 + b.r) + b.r * 2;
    if (b.y < SURF_Y + 8) { b.y = SAND_Y + Math.random() * 20; b.ph = Math.random() * TAU; if (Math.random() < .3) spawnRipple(x); }
    ctx.strokeStyle = `rgba(190,228,255,${.35 * light + .1})`; ctx.lineWidth = .9;
    ctx.beginPath(); ctx.arc(x, b.y, b.r, 0, TAU); ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,.3)"; ctx.beginPath(); ctx.arc(x - b.r * .35, b.y - b.r * .38, b.r * .32, 0, TAU); ctx.fill();
  }
}
function drawMotes(dt, t) {
  ctx.fillStyle = "rgba(210,236,255,1)";
  for (let i = 0; i < QUALITY.motes; i++) {
    const m = MOTES[i];
    m.y += m.sp * dt; m.x += Math.sin(t * .4 + m.ph) * .12;
    if (m.y > WORLD_H) { m.y = -4; m.x = Math.random() * WORLD_W; }
    ctx.globalAlpha = m.a * (.7 + .3 * Math.sin(t * 1.3 + m.ph));
    ctx.beginPath(); ctx.arc(m.x, m.y, m.r, 0, TAU); ctx.fill();
  }
  ctx.globalAlpha = 1;
}
function drawFood() {
  if (!state) return;
  for (const [fx, fy] of state.food_positions) {
    blob(ctx, fx, fy, 5, 5, "255,220,150", .22, 0, .3);
    ctx.fillStyle = "#e8c876"; ctx.beginPath(); ctx.arc(fx, fy, 2.6, 0, TAU); ctx.fill();
    ctx.fillStyle = "rgba(255,245,205,.75)"; ctx.beginPath(); ctx.arc(fx - .8, fy - .9, 1, 0, TAU); ctx.fill();
  }
}
