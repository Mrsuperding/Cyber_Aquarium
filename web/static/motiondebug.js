// Motion debug overlay — shared by the 2D console and the 3D water scene. Key D shows / hides it,
// key N steps to the next fish. It only *reads* what the ecosystem reports about each fish
// (core/motion.py); none of the swimming logic lives here.
//
//   MotionDebug.init({ fish, point })      — fish(): the state's fish array (may be null);
//                                            point(f): → [sx, sy, dx, dy]: the fish's position on
//                                            screen and the screen vector of "one unit to the right
//                                            along the fish's heading" (so arrows can be drawn).
//   MotionDebug.draw(dt)                   — call once per frame from the page's frame function.
"use strict";
window.MotionDebug = (() => {
  let host = null, canvas = null, g = null, on = false, focus = 0, focusId = null;
  const DEG = 180 / Math.PI;
  const COLOURS = { heading: "rgba(255,255,255,.92)", target: "rgba(255,206,64,.95)", waypoint: "rgba(110,220,255,.9)", text: "rgba(238,243,247,.96)" };

  function ensureCanvas() {
    if (!canvas) {
      canvas = document.createElement("canvas");
      canvas.id = "motion-debug";
      canvas.style.cssText = "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:30;";
      document.body.appendChild(canvas);
      g = canvas.getContext("2d");
    }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = innerWidth * dpr; canvas.height = innerHeight * dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function setOn(v) {
    on = v;
    if (on) ensureCanvas();
    if (canvas) canvas.style.display = on ? "block" : "none";
    if (host && host.onToggle) host.onToggle(on);
  }
  document.addEventListener("keydown", (e) => {
    if (!host || e.target.tagName === "INPUT") return;
    if (e.key === "d" || e.key === "D") setOn(!on);
    else if ((e.key === "n" || e.key === "N") && on) focus++;
  });
  window.addEventListener("resize", () => { if (on) ensureCanvas(); });

  function arrow(x, y, dx, dy, colour, width, dash) {
    const len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len, tipX = x + dx, tipY = y + dy, s = 6 + width;
    g.strokeStyle = colour; g.fillStyle = colour; g.lineWidth = width; g.setLineDash(dash || []);
    g.beginPath(); g.moveTo(x, y); g.lineTo(tipX, tipY); g.stroke(); g.setLineDash([]);
    g.beginPath(); g.moveTo(tipX + ux * s, tipY + uy * s); g.lineTo(tipX - uy * s * 0.55, tipY + ux * s * 0.55); g.lineTo(tipX + uy * s * 0.55, tipY - ux * s * 0.55); g.closePath(); g.fill();
  }
  function count(list, key) { const c = {}; for (const f of list) c[f[key]] = (c[f[key]] || 0) + 1; return Object.entries(c).map(([k, v]) => `${k} ${v}`).join("   "); }

  function draw() {
    if (!on || !host) return;
    const fish = host.fish() || [];
    g.clearRect(0, 0, innerWidth, innerHeight);
    g.font = "12px Consolas, 'SF Mono', Menlo, monospace";
    if (fish.length) {
      const pick = fish[Math.max(0, focus) % fish.length];                 // the panel follows one fish (its id stays while it exists)
      const shown = fish.find((f) => f.id === focusId) || pick; if (shown) focusId = shown.id;
      for (const f of fish) {
        if (typeof f.swim_phase !== "number") continue;
        const [x, y, ux, uy] = host.point(f), L = 34 + 0.25 * (f.speed || 0);
        arrow(x, y, ux * L, uy * L, COLOURS.heading, 2);                     // heading
        const tx = Math.cos(f.target_heading), ty = Math.sin(f.target_heading);
        arrow(x, y, (ux * tx - uy * ty) * L * 0.8, (uy * tx + ux * ty) * L * 0.8, COLOURS.target, 1.5, [4, 3]);   // target heading
        if (f.wander_target) {                                               // wander target: a small cross
          const [wx, wy] = host.point({ x: f.wander_target[0], y: f.wander_target[1] });
          g.strokeStyle = COLOURS.waypoint; g.lineWidth = 1.5; g.beginPath(); g.moveTo(wx - 5, wy); g.lineTo(wx + 5, wy); g.moveTo(wx, wy - 5); g.lineTo(wx, wy + 5); g.stroke();
          g.globalAlpha = 0.35; g.beginPath(); g.moveTo(x, y); g.lineTo(wx, wy); g.stroke(); g.globalAlpha = 1;
        }
        g.fillStyle = f.behavior === "flee" ? "rgba(255,110,110,.35)" : "rgba(80,200,255,.22)"; // speed disc
        g.beginPath(); g.arc(x, y, 4 + (f.speed || 0) * 0.16, 0, Math.PI * 2); g.fill();
        if (shown && f.id === shown.id) { g.strokeStyle = "#fff"; g.lineWidth = 1.2; g.beginPath(); g.arc(x, y, 14, 0, Math.PI * 2); g.stroke(); }
      }
      if (shown && typeof shown.swim_phase === "number") {
        const rows = [
          `motion debug   ·   fish #${shown.id} ${shown.species}   (D: hide, N: next fish)`,
          `heading          ${(shown.heading * DEG).toFixed(1).padStart(8)}°        target heading   ${(shown.target_heading * DEG).toFixed(1).padStart(8)}°`,
          `speed            ${shown.speed.toFixed(1).padStart(8)}          target speed       ${shown.target_speed.toFixed(1).padStart(8)}`,
          `behaviour        ${shown.behavior.padEnd(12)}    turn rate         ${(shown.turn_rate * DEG).toFixed(1).padStart(7)} °/s`,
          `swim phase       ${shown.swim_phase.toFixed(3).padStart(8)} rad    frequency         ${shown.swim_frequency.toFixed(2).padStart(7)} Hz`,
          `tail amplitude   ${shown.tail_amplitude.toFixed(4).padStart(8)}          glide / blend     ${shown.glide_factor.toFixed(2)} / ${shown.animation_blend.toFixed(2)}`,
          `wander target    ${shown.wander_target ? "(" + shown.wander_target.map((v) => v.toFixed(0)).join(", ") + ")" : "—"}`,
          `behaviours now   ${count(fish, "behavior")}`,
        ];
        const w = 640, h = rows.length * 16 + 14, x0 = 12, y0 = innerHeight > 700 ? 72 : 124;
        g.fillStyle = "rgba(6,12,18,.82)"; g.strokeStyle = "rgba(255,255,255,.14)"; g.lineWidth = 1;
        g.beginPath(); g.roundRect(x0, y0, w, h, 10); g.fill(); g.stroke();
        g.fillStyle = COLOURS.text; g.textBaseline = "top";
        rows.forEach((text, i) => g.fillText(text, x0 + 12, y0 + 9 + i * 16));
      }
    } else {
      g.fillStyle = COLOURS.text; g.fillText("motion debug   ·   no fish", 14, 74);
    }
  }
  return { init(h) { host = h; }, draw, setOn, get on() { return on; } };
})();
