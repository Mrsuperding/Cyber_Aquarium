"""Pack the 3D models into small volumes, or restore them from those volumes.

The repository carries the models (CC0, see web/static/models/README.md) as a ZIP archive cut
into volumes of `PART_BYTES` each, because some networks only let small requests through. The
ready-to-use .glb files are *not* tracked by git; after cloning, restore them once:

    python tools/models_pack.py unpack

Rebuild the volumes after adding or replacing a model:

    python tools/models_pack.py pack

Both directions verify every file's SHA-256, so a damaged or incomplete copy is reported
instead of silently loading broken models.
"""
from __future__ import annotations

import hashlib
import io
import json
import pathlib
import sys
import zipfile

MODELS = pathlib.Path(__file__).resolve().parents[1] / "web" / "static" / "models"
PACK = MODELS / "pack"
ARCHIVE = "cyber-aquarium-models"
PART_BYTES = 88 * 1024                         # stays below request-size limits of ~100 KB per upload
MANIFEST = PACK / "manifest.json"


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def pack() -> None:
    files = sorted(p for p in MODELS.glob("*.glb"))
    if not files:
        sys.exit(f"no .glb files found in {MODELS}")
    for old in PACK.glob(f"{ARCHIVE}.zip.*"):
        old.unlink()
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for p in files:
            zf.write(p, p.name)
    data = buf.getvalue()
    PACK.mkdir(parents=True, exist_ok=True)
    parts = []
    for i in range(0, len(data), PART_BYTES):
        name = f"{ARCHIVE}.zip.{len(parts) + 1:03d}"
        (PACK / name).write_bytes(data[i:i + PART_BYTES])
        parts.append(name)
    MANIFEST.write_text(json.dumps({
        "archive": ARCHIVE, "part_bytes": PART_BYTES, "zip_bytes": len(data), "zip_sha256": sha256(data), "parts": parts,
        "files": {p.name: {"bytes": p.stat().st_size, "sha256": sha256(p.read_bytes())} for p in files},
    }, indent=1) + "\n", encoding="utf-8")
    print(f"packed {len(files)} models ({sum(f.stat().st_size for f in files):,} bytes) into {len(parts)} volumes in {PACK}")


def unpack() -> None:
    if not MANIFEST.exists():
        sys.exit(f"{MANIFEST} not found — run this from a checkout of the repository")
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    data = bytearray()
    for name in manifest["parts"]:
        path = PACK / name
        if not path.exists():
            sys.exit(f"missing volume {path.name} — the checkout is incomplete")
        data += path.read_bytes()
    if sha256(bytes(data)) != manifest["zip_sha256"]:
        sys.exit("the model volumes do not match their checksum — the checkout is damaged")
    restored = 0
    with zipfile.ZipFile(io.BytesIO(bytes(data))) as zf:
        for info in zf.infolist():
            expected = manifest["files"].get(info.filename)
            content = zf.read(info)
            if expected and sha256(content) != expected["sha256"]:
                sys.exit(f"{info.filename} failed its checksum")
            (MODELS / info.filename).write_bytes(content)
            restored += 1
    print(f"restored {restored} models to {MODELS}")


if __name__ == "__main__":
    {"pack": pack, "unpack": unpack}.get(sys.argv[1] if len(sys.argv) > 1 else "", lambda: sys.exit(__doc__))()
