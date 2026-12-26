"""Web server — FastAPI + WebSocket layer for LAN control of the aquarium.

Runs in a background thread alongside the pyglet simulator. The web UI is
served from web/static/index.html. All endpoints operate on the shared
FishManager instance (the ecosystem keeps running even with no clients).

Endpoints:
  GET  /                     — Web UI: 3D water scene (Three.js)
  GET  /2d                   — Canvas 2D console (lightweight fallback)
  GET  /classic              — Legacy lightweight 2D front-end
  GET  /three                — Experimental Three.js front-end
  GET  /static/*             — Console assets (app.css, *.js)
  GET  /lab                   — 3D fish prototype (Three.js)
  GET  /3d                    — Alias of /
  GET  /api/status           — Full ecosystem status JSON
  GET  /api/species          — Available species list
  POST /api/fish/add         — {"species": "goldfish", "count": 1}
  POST /api/fish/remove      — {"fish_id": 3} or {"species": "goldfish", "count": 1}
  POST /api/fish/clear       — Remove all fish
  POST /api/feed             — {"amount": 5, "x": null}
  POST /api/food/clear       — Remove all food
  POST /api/config           — {"speed_scale": 0.5, "light_level": 1.0}   (defaults; 1.0 = raw ecosystem speed)
  WS   /ws                   — Real-time status push (2 Hz)
"""

from __future__ import annotations

import asyncio
import json
import threading
import time
from typing import Optional

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from core.fish_manager import FishManager
from core.fish import SPECIES


class AddFishRequest(BaseModel):
    species: str = "goldfish"
    count: int = 1


class RemoveFishRequest(BaseModel):
    fish_id: Optional[int] = None
    species: Optional[str] = None
    count: int = 1


class FeedRequest(BaseModel):
    amount: int = 5
    x: Optional[float] = None


class ConfigRequest(BaseModel):
    speed_scale: Optional[float] = None
    light_level: Optional[float] = None


class AquariumWebServer:
    """Web server wrapper that shares the FishManager with the simulator."""

    def __init__(self, manager: FishManager, host: str = "0.0.0.0", port: int = 8000):
        self.manager = manager
        self.host = host
        self.port = port
        self.app = FastAPI(title="Cyber Aquarium")
        self.speed_scale = 0.5        # default pacing: calm, aquarium-like swimming (1.0 = the raw ecosystem speed)
        self._ws_clients: set[WebSocket] = set()
        self._loop: asyncio.AbstractEventLoop | None = None
        self._thread: threading.Thread | None = None
        self._setup_static()
        self._setup_routes()

    def _setup_static(self):
        """Serve the console's front-end assets: its style sheet and scripts (/static) and
        vendor libraries such as three.js for the WebGL front-end (/vendor)."""
        import os
        import mimetypes
        # On Windows the registry may map .js to text/plain, which breaks scripts and ES modules.
        mimetypes.add_type("application/javascript", ".js")
        mimetypes.add_type("text/javascript", ".mjs")
        mimetypes.add_type("text/css", ".css")
        static_dir = os.path.join(
            os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
            "web", "static",
        )
        if os.path.isdir(static_dir):
            self.app.mount("/static", StaticFiles(directory=static_dir), name="static")
        vendor_dir = os.path.join(static_dir, "vendor")
        if os.path.isdir(vendor_dir):
            self.app.mount("/vendor", StaticFiles(directory=vendor_dir), name="vendor")

    def _setup_routes(self):
        app = self.app

        @app.get("/", response_class=HTMLResponse)
        async def index():
            """Default front-end: the 3D water scene (falls back to /2d without WebGL)."""
            html_path = _find_web_index("aquarium.html")
            if html_path:
                with open(html_path, "r", encoding="utf-8") as f:
                    return HTMLResponse(f.read())
            return HTMLResponse("<h1>Cyber Aquarium</h1><p><a href='/2d'>Open the 2D console</a></p>")

        @app.get("/2d", response_class=HTMLResponse)
        async def console_2d():
            """Canvas 2D console — the lightweight fallback and performance reference."""
            html_path = _find_web_index("index.html")
            if html_path:
                with open(html_path, "r", encoding="utf-8") as f:
                    return HTMLResponse(f.read())
            return HTMLResponse("<h1>Cyber Aquarium</h1><p>Web UI not found</p>", status_code=404)

        @app.get("/sky", response_class=HTMLResponse)
        async def sky_scene():
            """Sky scene: the witch's island (Three.js, reused from Petalwake, MIT)."""
            html_path = _find_web_index("sky.html")
            if html_path:
                with open(html_path, "r", encoding="utf-8") as f:
                    return HTMLResponse(f.read())
            return HTMLResponse("<h1>Cyber Aquarium</h1><p>sky.html not found</p>", status_code=404)

        @app.get("/three", response_class=HTMLResponse)
        async def three():
            """Experimental Three.js front-end (not the default page)."""
            html_path = _find_web_index("three-version.html")
            if html_path:
                with open(html_path, "r", encoding="utf-8") as f:
                    return HTMLResponse(f.read())
            return HTMLResponse("<h1>three-version.html not found</h1>", status_code=404)

        @app.get("/classic", response_class=HTMLResponse)
        async def classic():
            """Legacy 2D canvas front-end (kept as a lightweight fallback)."""
            html_path = _find_web_index("classic.html")
            if html_path:
                with open(html_path, "r", encoding="utf-8") as f:
                    return HTMLResponse(f.read())
            return HTMLResponse("<h1>classic.html not found</h1>", status_code=404)

        @app.get("/lab", response_class=HTMLResponse)
        async def lab():
            """3D fish prototype (Three.js): one model in a neutral test scene."""
            html_path = _find_web_index("lab.html")
            if html_path:
                with open(html_path, "r", encoding="utf-8") as f:
                    return HTMLResponse(f.read())
            return HTMLResponse("<h1>lab.html not found</h1>", status_code=404)

        @app.get("/3d", response_class=HTMLResponse)
        async def aquarium_3d():
            """Alias of / (kept so earlier links keep working)."""
            return await index()

        @app.get("/api/status")
        async def status():
            return JSONResponse(self.manager.get_status())

        @app.get("/api/species")
        async def species():
            return JSONResponse(self.manager.get_available_species())

        @app.post("/api/fish/add")
        async def add_fish(req: AddFishRequest):
            if req.species not in SPECIES:
                return JSONResponse({"error": f"unknown species: {req.species}"}, status_code=400)
            added = []
            for _ in range(max(1, min(req.count, 20))):
                f = self.manager.add_fish(req.species)
                added.append(f.id)
            return {"ok": True, "added": added, "fish_count": self.manager.get_fish_count()}

        @app.post("/api/fish/remove")
        async def remove_fish(req: RemoveFishRequest):
            if req.fish_id is not None:
                ok = self.manager.remove_fish(req.fish_id)
                return {"ok": ok, "fish_count": self.manager.get_fish_count()}
            if req.species:
                removed = self.manager.remove_fish_by_species(req.species, req.count)
                return {"ok": True, "removed": removed, "fish_count": self.manager.get_fish_count()}
            return JSONResponse({"error": "fish_id or species required"}, status_code=400)

        @app.post("/api/fish/clear")
        async def clear_fish():
            with self.manager._lock:
                n = self.manager.get_fish_count()
                self.manager.fish_list.clear()
            return {"ok": True, "removed": n}

        @app.post("/api/feed")
        async def feed(req: FeedRequest):
            amount = max(1, min(req.amount, 50))
            self.manager.feed(amount=amount, x=req.x)
            return {"ok": True, "food_count": len(self.manager.food_list)}

        @app.post("/api/food/clear")
        async def clear_food():
            self.manager.clear_food()
            return {"ok": True, "food_count": 0}

        @app.post("/api/config")
        async def config(req: ConfigRequest):
            if req.speed_scale is not None:
                self.speed_scale = max(0.1, min(req.speed_scale, 3.0))
            if req.light_level is not None:
                self.manager.environment.light_level = max(0.0, min(req.light_level, 1.0))
            return {
                "ok": True,
                "speed_scale": self.speed_scale,
                "light_level": self.manager.environment.light_level,
            }

        @app.get("/api/config")
        async def get_config():
            return {
                "speed_scale": self.speed_scale,
                "light_level": self.manager.environment.light_level,
            }

        @app.websocket("/ws")
        async def websocket_endpoint(ws: WebSocket):
            await ws.accept()
            self._ws_clients.add(ws)
            try:
                # Push status at 10 Hz for smooth client-side interpolation
                while True:
                    status = self.manager.get_status()
                    status["speed_scale"] = self.speed_scale
                    await ws.send_text(json.dumps(status))
                    await asyncio.sleep(0.1)
            except WebSocketDisconnect:
                pass
            except Exception:
                pass
            finally:
                self._ws_clients.discard(ws)

    def start_background(self):
        """Start the web server in a daemon thread."""
        import uvicorn

        def run():
            config = uvicorn.Config(
                self.app, host=self.host, port=self.port,
                log_level="warning", loop="asyncio",
            )
            server = uvicorn.Server(config)
            self._loop = asyncio.new_event_loop()
            asyncio.set_event_loop(self._loop)
            server.run()

        self._thread = threading.Thread(target=run, daemon=True, name="aquarium-web")
        self._thread.start()
        print(f"  [Web] LAN server started → http://0.0.0.0:{self.port}")
        print(f"  [Web] Open from phone/PC: http://<your-ip>:{self.port}")


def _find_web_index(filename: str = "index.html") -> str | None:
    """Locate a page under web/static/ relative to project root."""
    import os
    candidates = [
        os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "web", "static", filename),
        os.path.join(os.getcwd(), "web", "static", filename),
    ]
    for c in candidates:
        if os.path.exists(c):
            return c
    return None


def get_lan_ip() -> str:
    """Get the local LAN IP address for display."""
    import socket
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"
