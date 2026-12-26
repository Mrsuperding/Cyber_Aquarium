"""Copy the three.js modules used by the web console into web/static/vendor/three.

`web/static/vendor/` is not committed (see .gitignore), so run this once after cloning.
Usage:
    python tools/vendor_three.py                 # installs three@0.188.0 with npm into a temp folder
    python tools/vendor_three.py path/to/node_modules/three   # or copies from an existing install

Requires Node.js / npm only for the first form. No Python packages are needed.
"""
from __future__ import annotations

import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

VERSION = "0.188.0"
FILES = [
    "build/three.module.js", "build/three.core.js",
    "examples/jsm/loaders/GLTFLoader.js", "examples/jsm/utils/BufferGeometryUtils.js", "examples/jsm/utils/SkeletonUtils.js",
    "examples/jsm/controls/OrbitControls.js", "examples/jsm/environments/RoomEnvironment.js",
    "examples/jsm/postprocessing/EffectComposer.js", "examples/jsm/postprocessing/MaskPass.js", "examples/jsm/postprocessing/OutputPass.js",
    "examples/jsm/postprocessing/Pass.js", "examples/jsm/postprocessing/RenderPass.js", "examples/jsm/postprocessing/ShaderPass.js",
    "examples/jsm/postprocessing/UnrealBloomPass.js",
    "examples/jsm/shaders/CopyShader.js", "examples/jsm/shaders/LuminosityHighPassShader.js", "examples/jsm/shaders/OutputShader.js",
]
dest = Path(__file__).resolve().parents[1] / "web" / "static" / "vendor" / "three"

src = Path(sys.argv[1]) if len(sys.argv) > 1 else None
if src is None:
    npm = shutil.which("npm")
    if not npm:
        sys.exit("npm was not found: install Node.js, or pass the path to an existing node_modules/three folder")
    tmp = Path(tempfile.mkdtemp(prefix="three-vendor-"))
    print(f"installing three@{VERSION} into {tmp} …")
    subprocess.run([npm, "install", f"three@{VERSION}", "--prefix", str(tmp), "--no-auditlog", "--no-fund", "--loglevel=error"], check=True)
    src = tmp / "node_modules" / "three"
missing = [f for f in FILES if not (src / f).is_file()]
if missing:
    sys.exit("missing in the three.js install:\n  " + "\n  ".join(missing))
for rel in FILES:
    (dest / rel).parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src / rel, dest / rel)
version = next((line.split("'")[1] for line in (dest / "build" / "three.core.js").read_text(encoding="utf-8", errors="ignore").splitlines()[:40] if "REVISION" in line), "?")
print(f"copied {len(FILES)} files into {dest}  (three.js revision {version})")
