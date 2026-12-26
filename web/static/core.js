// Fish catalogue, shared helpers and sprite painters. index.html loads these in order: core.js, scenery.js, fish.js, app.js.
"use strict";
// ════════════════════════════════════════════════════════════
// Utilities
// ════════════════════════════════════════════════════════════
const $ = (id) => document.getElementById(id);
const TAU = Math.PI * 2;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const wrapAngle = (a) => { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; };
function mulberry(seed) { let t = seed >>> 0; return () => { t += 0x6D2B79F5; let r = Math.imul(t ^ t >>> 15, 1 | t); r ^= r + Math.imul(r ^ r >>> 7, 61 | r); return ((r ^ r >>> 14) >>> 0) / 4294967296; }; }
// smooth pseudo-noise in roughly [-1, 1] from a seed (burst & coast, micro wander)
const hashNoise = (seed) => (t) => Math.sin(t + seed) * .6 + Math.sin(t * 2.17 + seed * 1.7) * .3 + Math.sin(t * 3.71 + seed * .37) * .1;

// ════════════════════════════════════════════════════════════
// Species catalogue
// Design space: nose points to +x, 1 unit = fish size (S); y is down.
// Proportions follow standard fish morphometrics (body depth, eye
// position, fin bases measured in units of standard length = snout →
// caudal peduncle), converted with each species' length in units of S.
// ════════════════════════════════════════════════════════════
const SPECIES = {
  goldfish: { name: "金鱼", ui: "#ff8a3a", back: "#d2470f", mid: "#ff8a1e", low: "#ffbb6e", belly: "#ffe6bd",
              outline: "rgba(120,40,0,.6)", nx: .76, ex: 1.36, ey: .84, nose: .62, ped: -.52,
              swim: { head: .38, amp: .085, yaw: .034, k: 2.5, st: .33, fmin: 1.6, fmax: 7, pectAmp: .26, pectF: [.6, 1.0] },
              pect: { x: .30, y: .09, l: .30, col: "rgba(255,176,96,.66)" } },
  neon_tetra: { name: "霓虹灯鱼", ui: "#3aa0ff", back: "#34556c", mid: "#b6d4e6", low: "#e6f1f8", belly: "#f7fbfd",
              outline: "rgba(25,70,110,.6)", nx: .76, ex: 1.02, ey: .42, nose: .70, ped: -.56,
              swim: { head: .42, amp: .085, yaw: .028, k: 2.4, st: .38, fmin: 2.2, fmax: 11, pectAmp: .2, pectF: [1.2, 2.2] },
              pect: { x: .30, y: .06, l: .17, col: "rgba(235,247,255,.6)" } },
  angelfish: { name: "神仙鱼", ui: "#e3c268", back: "#8f8a5c", mid: "#d8d7cf", low: "#eeeee8", belly: "#fbfbf6",
              outline: "rgba(60,55,30,.7)", nx: .76, ex: 1.0, ey: 1.54, nose: .60, ped: -.50,
              swim: { head: .12, amp: .045, yaw: .012, k: 2.0, st: .18, fmin: 1.0, fmax: 4, pectAmp: .5, pectF: [1.0, 1.6] },
              pect: { x: .24, y: .12, l: .30, col: "rgba(248,232,180,.6)" } },
};
// Species added later draw with the closest existing painter and their own colours.
// (The 3D water scene has a real model for each of them.)
Object.assign(SPECIES, {
  guppy: { ...SPECIES.neon_tetra, name: "孔雀鱼", ui: "#40cdb4", back: "#1f7f78", mid: "#8fe0d0", low: "#d6f7ef", belly: "#f2fffb", outline: "rgba(15,90,80,.6)" },
  betta: { ...SPECIES.goldfish, name: "斗鱼", ui: "#9b7bea", back: "#4b2f9a", mid: "#7d63d8", low: "#b39cf0", belly: "#e9e2ff", outline: "rgba(50,30,110,.6)" },
  discus: { ...SPECIES.angelfish, name: "七彩神仙鱼", ui: "#d08a6a", back: "#9a4a32", mid: "#d08a6a", low: "#eab39a", belly: "#f8e4d8", outline: "rgba(110,50,30,.65)" },
});
const SP_KEYS = Object.keys(SPECIES);
const SIZE_BOOST = 1.22;              // drawn slightly larger than the simulation radius

// ── Path helpers (Catmull-Rom → smooth polyline) ───────────
function smooth(g, pts, move = true, n = 5) {
  const m = pts.length;
  if (move) g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 0; i < m - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(m - 1, i + 2)];
    for (let j = 1; j <= n; j++) {
      const t = j / n, t2 = t * t, t3 = t2 * t;
      g.lineTo(
        .5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        .5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3));
    }
  }
}
const mirror = (pts) => pts.map(([x, y]) => [x, -y]);
// Soft radial blob (rgb string + alpha) fading to transparent
function blob(g, cx, cy, rx, ry, rgb, a, rot = 0, hard = .45) {
  g.save(); g.translate(cx, cy); g.rotate(rot); g.scale(rx, ry);
  const rg = g.createRadialGradient(0, 0, 0, 0, 0, 1);
  rg.addColorStop(0, `rgba(${rgb},${a})`); rg.addColorStop(hard, `rgba(${rgb},${a * .8})`); rg.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = rg; g.beginPath(); g.arc(0, 0, 1, 0, TAU); g.fill(); g.restore();
}
function ellipse(g, cx, cy, rx, ry, rgb, a, rot = 0) { g.fillStyle = `rgba(${rgb},${a})`; g.beginPath(); g.ellipse(cx, cy, rx, ry, rot, 0, TAU); g.fill(); }

// Translucent fin membrane: denser colour at the base, fading to a pale,
// semi-transparent edge, with radiating fin rays and a lit rim
function finMembrane(g, pts, cfg) {
  const base = cfg.base;
  g.save();
  g.beginPath(); smooth(g, pts); g.closePath();
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const grad = g.createLinearGradient(base[0], base[1], (Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2);
  grad.addColorStop(0, cfg.a); grad.addColorStop(.55, cfg.a); grad.addColorStop(1, cfg.b);
  g.globalAlpha = cfg.alpha; g.fillStyle = grad; g.fill();
  g.save(); g.clip();
  g.strokeStyle = cfg.ray || "rgba(255,255,255,.5)"; g.lineWidth = .0085; g.lineCap = "round";
  for (const tp of cfg.rays) {
    g.beginPath(); g.moveTo(base[0], base[1]);
    g.quadraticCurveTo((base[0] + tp[0]) / 2, (base[1] + tp[1]) / 2, lerp(base[0], tp[0], .94), lerp(base[1], tp[1], .94)); g.stroke();
  }
  // soft shading where the fin meets the body
  g.globalAlpha = cfg.alpha * .35; g.fillStyle = cfg.shade || "rgba(0,0,0,.35)";
  const sg = g.createRadialGradient(base[0], base[1], 0, base[0], base[1], .3);
  sg.addColorStop(0, cfg.shade || "rgba(0,0,0,.35)"); sg.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = sg; g.fillRect(base[0] - .3, base[1] - .3, .6, .6);
  g.restore();
  g.globalAlpha = cfg.alpha * .8; g.strokeStyle = cfg.edge || "rgba(255,255,255,.4)"; g.lineWidth = .012;
  g.beginPath(); smooth(g, pts); g.closePath(); g.stroke();
  g.restore();
}

function eye(g, cx, cy, r, irisA, irisB, ring) {
  ellipse(g, cx, cy + r * .16, r * 1.5, r * 1.3, "40,20,5", .38);            // socket shadow
  g.fillStyle = ring; g.beginPath(); g.arc(cx, cy, r * 1.14, 0, TAU); g.fill();
  g.fillStyle = "#f8fbff"; g.beginPath(); g.arc(cx, cy, r, 0, TAU); g.fill();
  const ig = g.createRadialGradient(cx - r * .2, cy - r * .25, r * .05, cx, cy, r * .74);
  ig.addColorStop(0, irisA); ig.addColorStop(1, irisB);
  g.fillStyle = ig; g.beginPath(); g.arc(cx, cy, r * .7, 0, TAU); g.fill();
  g.fillStyle = "#07090c"; g.beginPath(); g.arc(cx + r * .04, cy, r * .44, 0, TAU); g.fill();
  g.fillStyle = "rgba(255,255,255,.95)"; g.beginPath(); g.arc(cx + r * .34, cy - r * .36, r * .19, 0, TAU); g.fill();
  g.fillStyle = "rgba(255,255,255,.4)"; g.beginPath(); g.arc(cx - r * .3, cy + r * .32, r * .08, 0, TAU); g.fill();
  g.strokeStyle = "rgba(20,10,0,.55)"; g.lineWidth = .008; g.beginPath(); g.arc(cx, cy, r, 0, TAU); g.stroke();
}
function lid(g, cx, cy, r, col, line) {
  ellipse(g, cx, cy, r * 1.16, r * .92, col, 1);
  g.strokeStyle = line; g.lineWidth = .016; g.beginPath(); g.moveTo(cx - r * 1.1, cy); g.quadraticCurveTo(cx, cy + r * .26, cx + r * 1.1, cy); g.stroke();
}
// Gill cover: a shaded plate with a lit trailing edge
function opercle(g, x, y, h, dark, light) {
  blob(g, x - h * .18, y, h * .5, h * .95, "60,30,10", .16);
  g.strokeStyle = dark; g.lineWidth = .02; g.beginPath(); g.moveTo(x, y - h); g.bezierCurveTo(x - h * .62, y - h * .3, x - h * .62, y + h * .3, x, y + h); g.stroke();
  g.strokeStyle = light; g.lineWidth = .011; g.beginPath(); g.moveTo(x + .034, y - h * .88); g.bezierCurveTo(x - h * .46, y - h * .25, x - h * .46, y + h * .25, x + .034, y + h * .88); g.stroke();
}
// Embossed scales: a dark crescent plus an offset light crescent
function scales(g, dark, light, x0, x1, y0, y1, step = .08, r = .04) {
  g.lineWidth = .0065;
  const cDark = `rgba(${dark})`, cLight = `rgba(${light})`;
  let row = 0;
  for (let y = y0; y < y1; y += step * .72, row++)
    for (let x = x0 + (row % 2) * step * .5; x < x1; x += step) {
      g.strokeStyle = cLight; g.beginPath(); g.arc(x, y + .004, r, Math.PI * .1, Math.PI * .9); g.stroke();
      g.strokeStyle = cDark; g.beginPath(); g.arc(x, y, r, Math.PI * .1, Math.PI * .9); g.stroke();
    }
}
// Cylindrical body shading: multiply-gradient darkening both rims, specular band on the upper flank
function bodyShade(g, y0, y1, top, bot, specA) {
  const cyl = g.createLinearGradient(0, y0, 0, y1);
  cyl.addColorStop(0, top); cyl.addColorStop(.22, "rgb(240,240,240)"); cyl.addColorStop(.5, "rgb(255,255,255)"); cyl.addColorStop(.82, "rgb(228,228,228)"); cyl.addColorStop(1, bot);
  g.globalCompositeOperation = "multiply"; g.fillStyle = cyl; g.fillRect(-1.4, y0, 3, y1 - y0);
  g.globalCompositeOperation = "screen";
  const sp = g.createLinearGradient(0, y0 + (y1 - y0) * .14, 0, y0 + (y1 - y0) * .55);
  sp.addColorStop(0, "rgba(255,255,255,0)"); sp.addColorStop(.5, `rgba(255,250,240,${specA})`); sp.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = sp; g.fillRect(-1.4, y0, 3, y1 - y0);
  g.globalCompositeOperation = "source-over";
}
// Body shell: gradient fill + clipped interior decoration + outline
function shell(g, sp, top, bot, decorate) {
  const path = () => { g.beginPath(); smooth(g, top); smooth(g, bot, false); g.closePath(); };
  const yTop = top.reduce((m, p) => Math.min(m, p[1]), 0), yBot = bot.reduce((m, p) => Math.max(m, p[1]), 0);
  path();
  const bg = g.createLinearGradient(0, yTop, 0, yBot);
  bg.addColorStop(0, sp.back); bg.addColorStop(.4, sp.mid); bg.addColorStop(.74, sp.low); bg.addColorStop(1, sp.belly);
  g.fillStyle = bg; g.fill();
  g.save(); g.clip();
  decorate(yTop, yBot);
  g.restore();
  path(); g.strokeStyle = sp.outline; g.lineWidth = .016; g.stroke();
}

// ════════════════════════════════════════════════════════════
// Species painters (rendered once per species × variant × blink)
// ════════════════════════════════════════════════════════════
const PAINTERS = {
  // Common goldfish: depth ≈ 0.44 SL, blunt snout, long-based dorsal, flowing forked tail
  goldfish(g, sp, v, blink) {
    const finA = "#ff9238", finB = "rgba(255,190,135,.62)", ray = "rgba(255,236,210,.6)", edge = "rgba(255,220,180,.75)";
    const up = [[-.50, -.055], [-.66, -.24], [-.87, -.41], [-1.08, -.53], [-1.24, -.56], [-1.15, -.41], [-1.02, -.27], [-.88, -.12], [-.80, 0]];
    const upRays = [[-.66, -.22], [-.86, -.38], [-1.06, -.5], [-1.2, -.53], [-1.12, -.38], [-.98, -.24], [-.86, -.1]];
    finMembrane(g, up, { base: [-.5, -.02], a: finA, b: finB, alpha: .78, rays: upRays, ray, edge });
    finMembrane(g, mirror(up), { base: [-.5, .02], a: finA, b: finB, alpha: .78, rays: mirror(upRays), ray, edge });
    const dorsal = [[.09, -.235], [.06, -.34], [0, -.44], [-.09, -.495], [-.17, -.475], [-.25, -.38], [-.31, -.235]];
    finMembrane(g, dorsal, { base: [-.11, -.24], a: finA, b: finB, alpha: .82, rays: [[.07, -.33], [.03, -.44], [-.04, -.49], [-.11, -.495], [-.18, -.46], [-.24, -.36]], ray, edge });
    g.strokeStyle = "rgba(255,214,170,.85)"; g.lineWidth = .014; g.beginPath(); g.moveTo(.09, -.235); g.quadraticCurveTo(.055, -.33, .005, -.43); g.stroke();   // stiff leading spine
    finMembrane(g, [[-.23, .19], [-.3, .3], [-.39, .31], [-.41, .15]], { base: [-.3, .17], a: finA, b: finB, alpha: .76, rays: [[-.31, .29], [-.38, .3]], ray, edge });   // anal
    finMembrane(g, [[.04, .22], [-.02, .36], [-.1, .38], [-.06, .23]], { base: [0, .22], a: finA, b: finB, alpha: .72, rays: [[-.04, .35], [-.09, .36]], ray, edge });      // pelvic
    finMembrane(g, [[.26, .14], [.14, .34], [.04, .31], [.14, .13]], { base: [.22, .14], a: finA, b: finB, alpha: .42, rays: [[.08, .3]], ray, edge });                   // far-side pectoral

    shell(g, sp,
      [[.62, -.02], [.55, -.12], [.44, -.20], [.28, -.255], [.10, -.272], [-.08, -.258], [-.24, -.205], [-.38, -.135], [-.52, -.075]],
      [[-.52, .075], [-.38, .135], [-.22, .205], [-.04, .232], [.14, .222], [.32, .185], [.48, .11], [.58, .04], [.62, -.02]],
      (y0, y1) => {
        blob(g, .04, -.17, .5, .075, "150,45,5", .5, -.05);                 // dark back
        blob(g, .08, .165, .44, .075, "255,248,232", .72, .05);             // luminous belly
        if (v === 0) blob(g, -.18, .05, .17, .13, "255,246,232", .9, .5, .55);
        if (v === 1) { blob(g, .3, -.06, .1, .06, "255,246,232", .9, -.3, .55); blob(g, -.22, .03, .17, .12, "255,246,232", .9, .2, .55); blob(g, .04, -.02, .2, .12, "170,50,5", .5, 0, .5); }
        if (v === 2) { blob(g, .1, -.13, .28, .06, "160,45,5", .55, -.08, .5); blob(g, -.04, .14, .26, .06, "255,246,232", .85, .08, .55); }
        scales(g, "150,55,10,.26", "255,235,210,.34", -.5, .5, -.25, .25, .082, .04);
        g.fillStyle = "rgba(120,40,0,.22)";                                  // lateral line (pores)
        for (let x = .45; x > -.5; x -= .05) { g.beginPath(); g.arc(x, -.012 + .018 * Math.sin(x * 4), .0055, 0, TAU); g.fill(); }
        bodyShade(g, y0, y1, "rgb(150,78,48)", "rgb(228,210,196)", .4);
      });

    opercle(g, .22, 0, .135, "rgba(130,45,0,.42)", "rgba(255,230,180,.45)");
    if (blink) lid(g, .33, -.055, .058, "252,142,46", "rgba(120,40,0,.6)");
    else eye(g, .33, -.055, .058, "#5a3a16", "#140d06", "rgba(255,214,150,.95)");
    g.strokeStyle = "rgba(120,40,0,.8)"; g.lineWidth = .018; g.beginPath(); g.arc(.603, .012, .034, Math.PI * .78, Math.PI * 1.32); g.stroke();
    g.strokeStyle = "rgba(255,236,210,.5)"; g.lineWidth = .009; g.beginPath(); g.arc(.607, .004, .036, Math.PI * 1.05, Math.PI * 1.6); g.stroke();   // lip highlight
  },

  // Neon tetra: slender (depth ≈ 0.27 SL), neon-blue stripe, red rear stripe, forked tail, adipose fin
  neon_tetra(g, sp, v, blink) {
    const finA = "rgba(184,208,224,.72)", finB = "rgba(240,250,255,.35)", ray = "rgba(255,255,255,.5)", edge = "rgba(255,255,255,.55)";
    const tail = [[-.56, -.045], [-.7, -.19], [-.94, -.34], [-.8, -.12], [-.71, 0], [-.8, .12], [-.94, .34], [-.7, .19], [-.56, .045]];
    finMembrane(g, tail, { base: [-.55, 0], a: finA, b: finB, alpha: .8, rays: [[-.7, -.17], [-.9, -.31], [-.76, -.09], [-.76, .09], [-.9, .31], [-.7, .17]], ray, edge });
    finMembrane(g, [[.08, -.15], [.03, -.25], [-.05, -.275], [-.09, -.14]], { base: [0, -.16], a: finA, b: finB, alpha: .8, rays: [[.03, -.24], [-.05, -.26]], ray, edge });                 // dorsal
    finMembrane(g, [[-.37, -.095], [-.335, -.142], [-.295, -.105]], { base: [-.335, -.095], a: finA, b: finB, alpha: .6, rays: [[-.335, -.134]], ray, edge });                               // adipose
    finMembrane(g, [[-.02, .17], [-.09, .265], [-.23, .27], [-.34, .15]], { base: [-.12, .17], a: finA, b: finB, alpha: .8, rays: [[-.09, .25], [-.17, .265], [-.26, .24], [-.33, .16]], ray, edge }); // anal
    finMembrane(g, [[.1, .18], [.04, .275], [-.02, .25], [.05, .17]], { base: [.08, .18], a: finA, b: finB, alpha: .75, rays: [[.03, .26]], ray, edge });                                 // pelvic

    shell(g, sp,
      [[.70, 0], [.60, -.07], [.45, -.125], [.28, -.158], [.10, -.17], [-.10, -.155], [-.30, -.11], [-.44, -.062], [-.56, -.035]],
      [[-.56, .035], [-.44, .062], [-.30, .115], [-.10, .178], [.10, .19], [.30, .168], [.48, .118], [.62, .058], [.70, 0]],
      (y0, y1) => {
        blob(g, .0, -.085, .55, .045, "40,70,100", .5, 0);                  // dark back
        blob(g, .03, .11, .5, .045, "255,255,255", .75, 0);                 // silver belly
        const glow = v === 2 ? 1.25 : 1;
        g.fillStyle = "rgba(10,148,250,.97)"; g.beginPath();              // iridescent blue stripe: eye → adipose fin
        g.moveTo(.64, -.022); g.bezierCurveTo(.3, -.13, -.1, -.118, -.5, -.028); g.lineTo(-.5, .004); g.bezierCurveTo(-.1, -.068, .3, -.082, .64, .042); g.closePath(); g.fill();
        g.fillStyle = "rgba(238,36,52,.95)"; g.beginPath();                 // red stripe: mid-body → tail, lower half
        g.moveTo(.1, .016); g.bezierCurveTo(-.12, .05, -.4, .04, -.55, .012); g.lineTo(-.55, .04);
        g.bezierCurveTo(-.4, .09, -.22, .15, 0, .178); g.bezierCurveTo(.06, .15, .1, .08, .1, .016); g.closePath(); g.fill();
        g.globalCompositeOperation = "screen";
        const sg = g.createLinearGradient(0, -.14, 0, .06); sg.addColorStop(0, "rgba(120,230,255,.45)"); sg.addColorStop(1, "rgba(120,230,255,0)");
        g.fillStyle = sg; g.fillRect(-.55, -.14, 1.2, .2);
        g.fillStyle = `rgba(255,70,80,${.2 * glow})`; g.fillRect(-.55, .0, .7, .2);
        blob(g, .4, -.05, .12, .04, "255,255,255", .45, 0, .6);             // iridescent shoulder
        g.globalCompositeOperation = "source-over";
        scales(g, "60,100,130,.16", "255,255,255,.3", -.48, .5, -.15, .17, .062, .03);
        bodyShade(g, y0, y1, "rgb(112,132,150)", "rgb(224,232,238)", .32);
      });

    opercle(g, .26, 0, .1, "rgba(30,80,120,.4)", "rgba(255,255,255,.6)");
    if (blink) lid(g, .33, -.03, .07, "170,205,226", "rgba(25,70,110,.6)");
    else eye(g, .33, -.03, .07, "#1c3b58", "#0b1420", "rgba(235,248,255,.95)");
    g.strokeStyle = "rgba(25,70,110,.8)"; g.lineWidth = .014; g.beginPath(); g.moveTo(.685, .018); g.quadraticCurveTo(.66, .034, .635, .026); g.stroke();
  },

  // Freshwater angelfish: disc depth ≈ 0.95 SL, steep forehead, tall front-swept dorsal / anal
  // streamers, three dark bars, orange-red iris, pelvic filaments
  angelfish(g, sp, v, blink) {
    const dark = v === 1 ? .3 : 0, barA = v === 2 ? .45 : .84;
    const finA = "rgba(140,148,156,.8)", finB = "rgba(232,236,240,.4)", ray = "rgba(255,255,255,.5)", edge = "rgba(255,255,255,.45)";
    const dorsal = [[.24, -.40], [.21, -.78], [.17, -1.2], [.12, -1.45], [.08, -1.22], [-.03, -.98], [-.16, -.68], [-.28, -.42], [-.38, -.23]];
    const dRays = [[.21, -.75], [.18, -1.15], [.12, -1.4], [.05, -1.12], [-.06, -.86], [-.2, -.55], [-.33, -.3]];
    finMembrane(g, dorsal, { base: [-.06, -.4], a: finA, b: finB, alpha: .86, rays: dRays, ray, edge });
    finMembrane(g, mirror(dorsal), { base: [-.06, .4], a: finA, b: finB, alpha: .86, rays: mirror(dRays), ray, edge });
    finMembrane(g, [[-.5, -.06], [-.66, -.22], [-.86, -.34], [-.9, 0], [-.86, .34], [-.66, .22], [-.5, .06]],
      { base: [-.49, 0], a: finA, b: finB, alpha: .86, rays: [[-.66, -.2], [-.85, -.32], [-.88, 0], [-.85, .32], [-.66, .2]], ray, edge });
    // dark bands continuing into the streamers between the body bars
    g.save(); g.globalAlpha = .5; g.fillStyle = "rgba(20,16,8,.9)";
    for (const bx of [.14, -.08]) for (const s of [-1, 1]) {
      g.beginPath(); g.moveTo(bx + .035, s * .5); g.lineTo(bx - .03, s * 1.28); g.lineTo(bx - .085, s * 1.28); g.lineTo(bx - .035, s * .5); g.closePath(); g.fill();
    }
    g.restore();
    // pelvic filaments
    g.lineCap = "round";
    g.strokeStyle = "rgba(238,228,200,.9)"; g.lineWidth = .022; g.beginPath(); g.moveTo(.20, .32); g.quadraticCurveTo(.1, .74, -.04, 1.12); g.stroke();
    g.strokeStyle = "rgba(238,228,200,.5)"; g.lineWidth = .014; g.beginPath(); g.moveTo(.25, .33); g.quadraticCurveTo(.2, .7, .08, .98); g.stroke();

    shell(g, sp,
      [[.60, 0], [.52, -.16], [.42, -.34], [.28, -.47], [.12, -.52], [-.04, -.50], [-.20, -.40], [-.34, -.22], [-.44, -.10], [-.50, -.052]],
      [[-.50, .052], [-.44, .10], [-.34, .22], [-.20, .40], [-.04, .50], [.12, .52], [.28, .47], [.42, .34], [.52, .16], [.60, 0]],
      (y0, y1) => {
        blob(g, .14, .30, .36, .16, "255,252,240", .5, .2);                 // pale lower body
        if (dark) ellipse(g, 0, 0, .7, .7, "40,32,12", dark);
        g.globalCompositeOperation = "screen";
        blob(g, .06, -.2, .36, .2, "190,235,205", .22, -.2, .4);            // greenish iridescence on the upper half
        g.globalCompositeOperation = "source-over";
        g.fillStyle = `rgba(22,17,8,${barA})`;                               // bars: through the eye, mid-body, peduncle
        for (const [bx, bw] of [[.29, .034], [0, .044], [-.46, .03]]) {
          g.beginPath(); g.moveTo(bx + bw, -.6); g.bezierCurveTo(bx + bw * 2.4, -.2, bx + bw * 2.4, .2, bx + bw, .6);
          g.lineTo(bx - bw, .6); g.bezierCurveTo(bx - bw * 2.4, .2, bx - bw * 2.4, -.2, bx - bw, -.6); g.closePath(); g.fill();
        }
        const rn = mulberry(7 + v * 13); g.fillStyle = "rgba(50,40,14,.42)";
        for (let i = 0, n = v === 2 ? 14 : 46; i < n; i++) { g.beginPath(); g.arc(.5 - rn() * .95, (rn() - .5) * .95, .0095, 0, TAU); g.fill(); }
        scales(g, "70,72,52,.14", "255,255,255,.26", -.46, .52, -.36, .36, .07, .034);
        bodyShade(g, y0, y1, "rgb(138,146,152)", "rgb(226,226,220)", .34);
      });

    opercle(g, .20, -.01, .13, "rgba(70,60,30,.5)", "rgba(255,250,225,.55)");
    if (blink) lid(g, .29, -.06, .055, "222,218,204", "rgba(60,55,30,.7)");
    else eye(g, .29, -.06, .055, "#b8401a", "#3a1206", "rgba(255,214,120,.95)");
    g.strokeStyle = "rgba(60,55,30,.8)"; g.lineWidth = .016; g.beginPath(); g.moveTo(.596, .012); g.quadraticCurveTo(.575, .03, .552, .026); g.stroke();
  },
};

// ── Sprite cache ────────────────────────────────────────────
PAINTERS.guppy = PAINTERS.neon_tetra; PAINTERS.betta = PAINTERS.goldfish; PAINTERS.discus = PAINTERS.angelfish;
const PSS = 144;                              // sprite pixels per design unit
const spriteCache = new Map();
function getSprite(key, variant = 0, blink = false) {
  const k = key + ":" + variant + ":" + (blink ? 1 : 0);
  let s = spriteCache.get(k);
  if (s) return s;
  key = SPECIES[key] ? key : "goldfish";
  const sp = SPECIES[key];
  const c = document.createElement("canvas");
  c.width = Math.ceil((sp.nx + sp.ex) * PSS); c.height = Math.ceil(sp.ey * 2 * PSS);
  const g = c.getContext("2d");
  g.translate(sp.ex * PSS, sp.ey * PSS); g.scale(PSS, PSS);     // origin: left extent = ex, top = ey
  g.lineJoin = "round"; g.lineCap = "round";
  PAINTERS[key](g, sp, variant, blink);
  s = { canvas: c, sp };
  spriteCache.set(k, s);
  return s;
}
