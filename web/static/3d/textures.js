// Procedural textures for the 3D aquarium: everything is generated on canvases at start-up,
// so the environment needs no downloaded assets.
import * as THREE from "three";

// ── hash value noise ──────────────────────────────────────────────────────
function hash2(ix, iy, seed) {
  let h = (ix * 374761393 + iy * 668265263 + seed * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const smooth = (t) => t * t * (3 - 2 * t);
/** value noise in [0,1]; `period` makes it tileable */
export function noise2(x, y, seed = 0, period = 0) {
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = smooth(x - x0), fy = smooth(y - y0);
  const w = (ix, iy) => hash2(period ? ((ix % period) + period) % period : ix, period ? ((iy % period) + period) % period : iy, seed);
  const a = w(x0, y0), b = w(x0 + 1, y0), c = w(x0, y0 + 1), d = w(x0 + 1, y0 + 1);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}
export function fbm(x, y, octaves = 4, seed = 0, period = 0) {
  let sum = 0, amp = 0.5, f = 1;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise2(x * f, y * f, seed + o * 17, period ? period * f : 0);
    amp *= 0.5; f *= 2;
  }
  return sum;
}

function canvas(w, h = w) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  return c;
}
function texture(c, { srgb = true, repeat = [1, 1] } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
/** height field (Float32Array size²) → tangent-space normal map */
function normalTexture(height, size, strength = 2.0) {
  const c = canvas(size), g = c.getContext("2d"), img = g.createImageData(size, size);
  const h = (x, y) => height[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = (h(x + 1, y) - h(x - 1, y)) * strength, dy = (h(x, y + 1) - h(x, y - 1)) * strength;
    const n = new THREE.Vector3(-dx, -dy, 1).normalize();
    const o = (y * size + x) * 4;
    img.data[o] = (n.x * 0.5 + 0.5) * 255; img.data[o + 1] = (n.y * 0.5 + 0.5) * 255; img.data[o + 2] = (n.z * 0.5 + 0.5) * 255; img.data[o + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// ── substrate: fine sand with gentle ripples and darker grains ────────────
export function sandTextures(size = 256) {
  const c = canvas(size), g = c.getContext("2d"), img = g.createImageData(size, size), height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size;
    const ripple = Math.sin((u * 9 + fbm(u * 4, v * 4, 3, 11, 4) * 1.6) * Math.PI * 2) * 0.5 + 0.5;   // sand ripples warped by noise
    const grain = fbm(u * 40, v * 40, 3, 5, 40);
    const fine = hash2(x, y, 3);
    height[y * size + x] = ripple * 0.35 + grain * 0.4 + fine * 0.25;
    const l = 0.62 + ripple * 0.07 + (grain - 0.5) * 0.16 + (fine - 0.5) * 0.20;
    const o = (y * size + x) * 4;
    img.data[o] = Math.min(255, l * 250); img.data[o + 1] = Math.min(255, l * 226); img.data[o + 2] = Math.min(255, l * 182); img.data[o + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return { map: texture(c), normalMap: normalTexture(height, size, 1.6) };
}

// ── rock: grey-green stone with mottling and dark crevices ─────────────────
export function rockTextures(size = 256) {
  const c = canvas(size), g = c.getContext("2d"), img = g.createImageData(size, size), height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size;
    const base = fbm(u * 3, v * 3, 5, 21, 3), veins = Math.abs(fbm(u * 6, v * 6, 3, 33, 6) - 0.5) * 2, grain = fbm(u * 30, v * 30, 2, 7, 30);
    height[y * size + x] = base * 0.7 + (1 - veins) * 0.2 + grain * 0.1;
    const shade = Math.pow(base, 1.6) * 0.9 + veins * 0.25 + (grain - 0.5) * 0.12;
    const o = (y * size + x) * 4;
    img.data[o] = 86 + shade * 118; img.data[o + 1] = 96 + shade * 120; img.data[o + 2] = 86 + shade * 106; img.data[o + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return { map: texture(c), normalMap: normalTexture(height, size, 3.0) };
}

// ── driftwood: dark brown with long grain streaks ─────────────────────────
export function woodTexture(size = 256) {
  const c = canvas(size), g = c.getContext("2d"), img = g.createImageData(size, size), height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size;
    const streak = fbm(u * 2.5, v * 26, 4, 41, 2), knots = fbm(u * 5, v * 5, 3, 55, 5), grain = fbm(u * 18, v * 90, 2, 61, 1);
    height[y * size + x] = streak * 0.6 + grain * 0.4;
    const l = 0.52 + Math.pow(streak, 1.3) * 0.56 + (knots - 0.5) * 0.16 + (grain - 0.5) * 0.10;
    const o = (y * size + x) * 4;
    img.data[o] = l * 150; img.data[o + 1] = l * 108; img.data[o + 2] = l * 76; img.data[o + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return { map: texture(c), normalMap: normalTexture(height, size, 1.4) };
}

// ── leaves: alpha-cut shapes painted on a canvas (v = 0 base → 1 tip) ──────
const LEAF = {
  ribbon:  { w: 96,  h: 256, hue: [128, 142], light: [0.20, 0.46] },
  broad:   { w: 160, h: 256, hue: [116, 136], light: [0.16, 0.40] },
  stem:    { w: 128, h: 256, hue: [96, 122],  light: [0.30, 0.58] },
  carpet:  { w: 96,  h: 96,  hue: [92, 112],  light: [0.30, 0.56] },
};
export function leafTexture(kind, sizeScale = 1) {
  const def = LEAF[kind] || LEAF.ribbon, w = Math.round(def.w * sizeScale), h = Math.round(def.h * sizeScale);
  const c = canvas(w, h), g = c.getContext("2d");
  const rnd = (s) => { let t = s; return () => { t = (t * 9301 + 49297) % 233280; return t / 233280; }; };
  const color = (l, hueJitter = 0) => { const hue = def.hue[0] + (def.hue[1] - def.hue[0]) * ((l - def.light[0]) / (def.light[1] - def.light[0])) + hueJitter; return `hsl(${hue}, ${42 + l * 25}%, ${l * 100}%)`; };
  /** one blade from the base (0, h) towards the tip; `width` is the half-width in px */
  function blade(cx, baseY, tipX, tipY, halfW, bend, tilt = 0) {
    const tipL = def.light[1], baseL = def.light[0];
    const grad = g.createLinearGradient(cx, baseY, tipX, tipY);
    for (let i = 0; i <= 6; i++) grad.addColorStop(i / 6, color(baseL + (tipL - baseL) * (i / 6), tilt));
    g.fillStyle = grad;
    const midX = (cx + tipX) / 2 + bend, midY = (baseY + tipY) / 2;
    g.beginPath();
    g.moveTo(cx, baseY);
    g.quadraticCurveTo(midX + halfW, midY, tipX, tipY);
    g.quadraticCurveTo(midX - halfW, midY, cx, baseY);
    g.closePath(); g.fill();
    g.strokeStyle = `hsla(${def.hue[0]}, 40%, ${tipL * 100 + 14}%, 0.55)`; g.lineWidth = Math.max(1, w * 0.012);   // midrib
    g.beginPath(); g.moveTo(cx, baseY); g.quadraticCurveTo(midX, midY, tipX, tipY); g.stroke();
  }
  const r = rnd(kind.length * 97 + 11);
  if (kind === "ribbon") {
    blade(w / 2, h * 1.02, w * 0.58, -h * 0.02, w * 0.40, w * 0.04);
  } else if (kind === "broad") {
    blade(w / 2, h * 1.04, w / 2, -h * 0.02, w * 0.46, 0);
    blade(w / 2, h * 1.04, w * 0.20, h * 0.06, w * 0.30, -w * 0.04, -6);     // two shorter side leaves
    blade(w / 2, h * 1.04, w * 0.80, h * 0.06, w * 0.30, w * 0.04, 5);
  } else if (kind === "stem") {
    const cx = w / 2;
    g.strokeStyle = color(0.30); g.lineWidth = Math.max(1.5, w * 0.014);
    g.beginPath(); g.moveTo(cx, h * 1.02); g.quadraticCurveTo(cx + w * 0.03, h * 0.5, cx, -h * 0.02); g.stroke();
    for (let i = 0; i < 16; i++) {                                             // whorls of fine needles
      const t = i / 16, y = h * (0.98 - t * 0.98), len = w * (0.10 + 0.36 * Math.sin(t * Math.PI)), n = 6;
      for (let k = 0; k < n; k++) {
        const a = -Math.PI / 2 + (k - (n - 1) / 2) * 0.52 + (r() - 0.5) * 0.12;
        g.strokeStyle = color(0.34 + 0.24 * t, (r() - 0.5) * 10); g.lineWidth = Math.max(1, w * 0.012);
        g.beginPath(); g.moveTo(cx, y); g.lineTo(cx + Math.cos(a) * len, y + Math.sin(a) * len); g.stroke();
      }
    }
  } else {                                                                     // carpet tuft
    for (let i = 0; i < 11; i++) {
      const x0 = w * (0.5 + (r() - 0.5) * 0.5), x1 = x0 + (r() - 0.5) * w * 0.55;
      blade(x0, h * 1.05, x1, h * (0.02 + r() * 0.25), w * 0.06, (r() - 0.5) * w * 0.08, (r() - 0.5) * 14);
    }
  }
  // fade the very base into darkness so tufts blend into the substrate
  const fade = g.createLinearGradient(0, h * 0.82, 0, h);
  fade.addColorStop(0, "rgba(0,0,0,0)"); fade.addColorStop(1, "rgba(4,14,8,0.55)");
  g.globalCompositeOperation = "source-atop"; g.fillStyle = fade; g.fillRect(0, 0, w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

// ── tileable caustic network (worley edges) ──────────────────────────────────
export function causticTexture(size = 256, cells = 6) {
  const pts = [];
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) pts.push([(i + hash2(i, j, 71)) / cells, (j + hash2(i, j, 89)) / cells]);
  const c = canvas(size), g = c.getContext("2d"), img = g.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const fx = x / size, fy = y / size, ci = Math.floor(fx * cells), cj = Math.floor(fy * cells);
    let f1 = 9, f2 = 9;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const p = pts[((cj + dj + cells) % cells) * cells + ((ci + di + cells) % cells)];
      let dx = p[0] - fx, dy = p[1] - fy; dx -= Math.round(dx); dy -= Math.round(dy);
      const d = Math.hypot(dx, dy) * cells;
      if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
    }
    const v = Math.pow(Math.max(0, 1 - (f2 - f1) * 1.1), 6);
    const o = (y * size + x) * 4;
    img.data[o] = img.data[o + 1] = img.data[o + 2] = Math.round(v * 255); img.data[o + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// ── sprites ─────────────────────────────────────────────────────────────────
export function spriteTexture(kind, size = 64) {
  const c = canvas(size), g = c.getContext("2d");
  if (kind === "bubble") {
    const rg = g.createRadialGradient(size * 0.5, size * 0.5, size * 0.28, size * 0.5, size * 0.5, size * 0.48);
    rg.addColorStop(0, "rgba(255,255,255,0.02)"); rg.addColorStop(0.72, "rgba(210,238,255,0.10)"); rg.addColorStop(0.90, "rgba(225,245,255,0.55)"); rg.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = rg; g.fillRect(0, 0, size, size);
    g.fillStyle = "rgba(255,255,255,0.85)"; g.beginPath(); g.ellipse(size * 0.36, size * 0.34, size * 0.07, size * 0.045, -0.6, 0, Math.PI * 2); g.fill();
  } else if (kind === "shaft") {
    const lg = g.createLinearGradient(0, 0, 0, size); lg.addColorStop(0, "rgba(255,255,255,0.9)"); lg.addColorStop(0.55, "rgba(255,255,255,0.28)"); lg.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = lg; g.fillRect(0, 0, size, size);
    const hg = g.createLinearGradient(0, 0, size, 0); hg.addColorStop(0, "rgba(0,0,0,1)"); hg.addColorStop(0.5, "rgba(0,0,0,0)"); hg.addColorStop(1, "rgba(0,0,0,1)");
    g.globalCompositeOperation = "destination-out"; g.fillStyle = hg; g.fillRect(0, 0, size, size);
  } else {                                                                     // soft dot
    const rg = g.createRadialGradient(size * 0.5, size * 0.5, 0, size * 0.5, size * 0.5, size * 0.5);
    rg.addColorStop(0, "rgba(255,255,255,0.9)"); rg.addColorStop(0.4, "rgba(255,255,255,0.35)"); rg.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = rg; g.fillRect(0, 0, size, size);
  }
  const t = new THREE.CanvasTexture(c);
  return t;
}

// ── environment for reflections: an equirectangular room / water gradient ──
export function environmentTexture() {
  const c = canvas(256, 128), g = c.getContext("2d");
  const lg = g.createLinearGradient(0, 0, 0, 128);
  lg.addColorStop(0, "#f4fbff"); lg.addColorStop(0.18, "#cfeaf2"); lg.addColorStop(0.40, "#4f93a6"); lg.addColorStop(0.56, "#1d4d5e"); lg.addColorStop(1, "#07161d");
  g.fillStyle = lg; g.fillRect(0, 0, 256, 128);
  const lamp = g.createRadialGradient(128, 12, 2, 128, 12, 60);               // one soft lamp overhead
  lamp.addColorStop(0, "rgba(255,248,232,1)"); lamp.addColorStop(1, "rgba(255,248,232,0)");
  g.fillStyle = lamp; g.fillRect(0, 0, 256, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.mapping = THREE.EquirectangularReflectionMapping;
  return tex;
}

/** vertical gradient used for backdrops */
export function gradientTexture(stops, h = 256) {
  const c = canvas(8, h), g = c.getContext("2d"), lg = g.createLinearGradient(0, 0, 0, h);
  for (const [p, col] of stops) lg.addColorStop(p, col);
  g.fillStyle = lg; g.fillRect(0, 0, 8, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
