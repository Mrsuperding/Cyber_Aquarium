"""Reduce the triangle count of a GLB (one mesh, one material) while keeping its textures.

Works directly on the glTF binary: the mesh accessors (positions, normals, uv, indices) are
replaced by decimated ones appended to the file's binary buffer; images and materials are
left untouched, so the result loads exactly like the original.

Usage: python glb_decimate.py in.glb out.glb TARGET_TRIANGLES
"""
from __future__ import annotations

import json
import struct
import sys

import numpy as np
from fast_simplification import simplify, replay_simplification

src, dst, target = sys.argv[1], sys.argv[2], int(sys.argv[3])
data = open(src, "rb").read()
jlen = struct.unpack_from("<I", data, 12)[0]
gltf = json.loads(data[20:20 + jlen])
bin_len = struct.unpack_from("<I", data, 20 + jlen)[0]
bin_ = bytearray(data[28 + jlen:28 + jlen + bin_len])
base = 28 + jlen
CT = {5126: np.float32, 5123: np.uint16, 5125: np.uint32, 5121: np.uint8}
NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


def read(acc_index):
    a = gltf["accessors"][acc_index]
    bv = gltf["bufferViews"][a["bufferView"]]
    dt, n = CT[a["componentType"]], NC[a["type"]]
    return np.frombuffer(bin_, dtype=dt, count=a["count"] * n, offset=bv.get("byteOffset", 0) + a.get("byteOffset", 0)).reshape(a["count"], n)


prim = next(m["primitives"][0] for m in gltf["meshes"])
pos, nor, uv = (read(prim["attributes"][k]) for k in ("POSITION", "NORMAL", "TEXCOORD_0"))
faces_in = read(prim["indices"]).reshape(-1, 3).astype(np.int32)
tris = len(faces_in)
# Simplify the indexed geometry; the returned collapse list is then "replayed" on the normal and
# uv arrays so the reduced mesh keeps its shading and texture coordinates.
new_pos, out_faces, collapses = simplify(np.asarray(pos, dtype=np.float64), faces_in, target_count=target, return_collapses=True)
new_nor, _, _ = replay_simplification(np.asarray(nor, dtype=np.float64), faces_in, collapses)
new_uv, _, _ = replay_simplification(np.concatenate([uv, np.zeros((len(uv), 1), np.float64)], axis=1), faces_in, collapses)
n = len(new_pos)
uniq = np.concatenate([new_pos, new_nor[:n], new_uv[:n, :2]], axis=1).astype(np.float32)
out_faces = np.asarray(out_faces, dtype=np.int64).reshape(-1, 3)
keep = (out_faces[:, 0] != out_faces[:, 1]) & (out_faces[:, 1] != out_faces[:, 2]) & (out_faces[:, 0] != out_faces[:, 2])
out_faces = out_faces[keep]


extra = bytearray()                                   # new data is appended after the original buffer


def append(arr, target_acc):
    """append `arr` after the binary buffer and point accessor `target_acc` at it"""
    while len(extra) % 4:
        extra.append(0)
    blob = np.ascontiguousarray(arr).tobytes()
    gltf["bufferViews"].append({"buffer": 0, "byteOffset": len(bin_) + len(extra), "byteLength": len(blob)})
    extra.extend(blob)
    gltf["accessors"][target_acc]["bufferView"] = len(gltf["bufferViews"]) - 1
    gltf["accessors"][target_acc]["byteOffset"] = 0


# drop the (now unused) accessor min/max that would no longer be right, then reuse the accessor slots
for k in ("POSITION", "NORMAL", "TEXCOORD_0"):
    gltf["accessors"][prim["attributes"][k]].pop("min", None)
    gltf["accessors"][prim["attributes"][k]].pop("max", None)
acc = lambda k: gltf["accessors"][prim["attributes"][k]]
append(uniq[:, :3], prim["attributes"]["POSITION"]); acc("POSITION")["count"] = len(uniq)
acc("POSITION")["min"] = np.nanmin(uniq[:, :3], axis=0).tolist(); acc("POSITION")["max"] = np.nanmax(uniq[:, :3], axis=0).tolist()
append(uniq[:, 3:6], prim["attributes"]["NORMAL"]); acc("NORMAL")["count"] = len(uniq)
append(uniq[:, 6:8], prim["attributes"]["TEXCOORD_0"]); acc("TEXCOORD_0")["count"] = len(uniq)
index_type, index_dt = (5125, np.uint32) if len(uniq) > 65535 else (5123, np.uint16)
append(out_faces.astype(index_dt), prim["indices"])
gltf["accessors"][prim["indices"]].update({"count": int(out_faces.size), "componentType": index_type})
while len(extra) % 4:
    extra.append(0)
bin_ = bytes(bin_) + bytes(extra)                       # a new object: numpy still exports views of the old one
gltf["buffers"][0]["byteLength"] = len(bin_)
js = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
while len(js) % 4:
    js += b" "
out = struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(bin_)) + struct.pack("<II", len(js), 0x4E4F534A) + js + struct.pack("<II", len(bin_), 0x004E4942) + bytes(bin_)
open(dst, "wb").write(out)
print(f"{src}: {tris:,} → {len(out_faces):,} triangles, {len(uniq):,} vertices, {len(out)/1e6:.2f} MB → {dst}")
