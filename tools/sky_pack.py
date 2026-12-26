"""Pack the sky scene's assets into small volumes, or restore them from those volumes.

The repository carries the assets of the sky scene (the island's baked terrain, the ground
textures and the witch model — about 21 MB; sources and licences in web/static/sky/ and its
README section) as one ZIP archive cut into volumes of `PART_BYTES`, because some networks only
let small requests through. The ready-to-use files are *not* tracked by git; after cloning,
restore them once:

    python tools/sky_pack.py unpack

Rebuild the volumes after adding or replacing an asset:

    python tools/sky_pack.py pack

Both directions verify the archive's SHA-256, so a damaged or incomplete copy is reported
instead of silently loading broken assets.
"""
from __future__ import annotations

import hashlib
import io
import json
import pathlib
import sys
import zipfile

ASSETS = pathlib.Path(__file__).resolve().parents[1] / "web" / "static" / "sky" / "assets"
PACK = ASSETS / "pack"
ARCHIVE = "cyber-aquarium-sky"
PART_BYTES = 88 * 1024                         # stays below request-size limits of ~100 KB per upload
MANIFEST = PACK / "manifest.json"


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def pack() -> None:
    files = sorted(p for p in ASSETS.rglob("*") if p.is_file() and PACK not in p.parents)
    if not files:
        sys.exit(f"no assets found in {ASSETS}")
    PACK.mkdir(parents=True, exist_ok=True)
    for old in PACK.glob(f"{ARCHIVE}.zip.*"):
        old.unlink()
    buf = io.BytesIO()
    entries = {}
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for p in files:
            rel = p.relative_to(ASSETS).as_posix()
            data = p.read_bytes()
            zf.writestr(rel, data)
            entries[rel] = {"bytes": len(data), "sha256": sha256(data)}
    data = buf.getvalue()
    parts = []
    for i in range(0, len(data), PART_BYTES):
        name = f"{ARCHIVE}.zip.{len(parts) + 1:03d}"
        (PACK / name).write_bytes(data[i:i + PART_BYTES])
        parts.append(name)
    MANIFEST.write_text(json.dumps({
        "archive": ARCHIVE, "part_bytes": PART_BYTES, "zip_bytes": len(data), "zip_sha256": sha256(data), "parts": parts, "files": entries,
    }, indent=1) + "\n", encoding="utf-8")
    print(f"packed {len(files)} files ({sum(e['bytes'] for e in entries.values()):,} bytes) into {len(parts)} volumes of {PART_BYTES // 1024} KB")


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
        sys.exit("the asset volumes do not match their checksum — the checkout is damaged")
    restored = 0
    with zipfile.ZipFile(io.BytesIO(bytes(data))) as zf:
        for info in zf.infolist():
            expected = manifest["files"].get(info.filename)
            content = zf.read(info)
            if expected and sha256(content) != expected["sha256"]:
                sys.exit(f"{info.filename} failed its checksum")
            target = ASSETS / info.filename
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(content)
            restored += 1
    print(f"restored {restored} files to {ASSETS}")


if __name__ == "__main__":
    {"pack": pack, "unpack": unpack}.get(sys.argv[1] if len(sys.argv) > 1 else "", lambda: sys.exit(__doc__))()
