// Generic GLB assets for the 3D aquarium: one loader, shared cache, and a common preparation
// step — geometry is moved so the model stands on y = 0 and is centred horizontally, and gets an
// `aH` attribute (height fraction 0 at the base … 1 at the top) that the sway shader uses.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const loader = new GLTFLoader();
const cache = new Map();

/** @returns {Promise<{geometry: THREE.BufferGeometry, material: THREE.Material, width: number, depth: number, height: number}>} */
export function loadAsset(url) {
  if (!cache.has(url)) {
    cache.set(url, loader.loadAsync(url).then((gltf) => {
      gltf.scene.updateMatrixWorld(true);
      let mesh = null;
      gltf.scene.traverse((o) => { if ((o.isMesh || o.isSkinnedMesh) && !mesh) mesh = o; });
      if (!mesh) throw new Error("no mesh in " + url);
      const geometry = mesh.geometry;
      geometry.computeBoundingBox();
      const b = geometry.boundingBox, c = b.getCenter(new THREE.Vector3()), height = b.max.y - b.min.y;
      geometry.translate(-c.x, -b.min.y, -c.z);                // stand on y = 0, centred in x / z
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
      geometry.boundingSphere.radius *= 1.15;                  // the tips sway beyond the resting bounds
      const pos = geometry.attributes.position, aH = new Float32Array(pos.count);
      for (let i = 0; i < pos.count; i++) aH[i] = pos.getY(i) / height;
      geometry.setAttribute("aH", new THREE.BufferAttribute(aH, 1));
      return { geometry, material: mesh.material, width: Math.max(b.max.x - b.min.x, b.max.z - b.min.z), depth: b.max.z - b.min.z, height };
    }));
  }
  return cache.get(url);
}

/** Load a JSON file (used for the plant-card manifest). */
export async function loadJSON(url) {
  const r = await fetch(url, { cache: "no-cache" });
  if (!r.ok) throw new Error("HTTP " + r.status + " for " + url);
  return r.json();
}

/** Load a texture as sRGB colour data, ready for alpha-cut cards. */
export async function loadTexture(url) {
  const t = await new THREE.TextureLoader().loadAsync(url);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
