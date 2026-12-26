"""Cyber Aquarium — PC Simulator (pyglet version)

A self-contained desktop aquarium simulation built on the platform-independent
core/ ecosystem engine. Run this file to start the aquarium window.

Controls:
  F     — Feed (drop 5 food particles)
  A     — Add a random fish
  R     — Remove the last fish
  C     — Clear all food
  H     — Toggle HUD overlay
  D     — Toggle the motion debug overlay (heading, wanted heading, speed, behaviour, swim phase)
  N     — Next fish in the debug panel
  Click — Drop food at cursor position
  ESC   — Quit
"""

from __future__ import annotations

import sys
import os
import random
import time

# Ensure project root is on sys.path so `core` is importable
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import pyglet
import numpy as np

from core.fish_manager import FishManager
from core.fish import SPECIES
from simulator.renderer import Renderer
from web.server import AquariumWebServer, get_lan_ip


# ── Configuration ──────────────────────────────────────────────
WINDOW_W = 960
WINDOW_H = 600
AQUARIUM_W = 960
AQUARIUM_H = 600
TARGET_FPS = 60
INITIAL_FISH = 20
# Cycled through when the tank is stocked. Every species listed has a 3D model in the water
# scene; the goldfish is left out on purpose (see web/static/3d/species3d.js → "retired").
INITIAL_SPECIES = ["neon_tetra", "angelfish", "guppy", "neon_tetra", "betta", "discus"]
MAX_FISH = 60
WEB_PORT = 8123


def main():
    # Create ecosystem
    manager = FishManager(AQUARIUM_W, AQUARIUM_H)

    # Populate initial fish
    for i in range(INITIAL_FISH):
        species = INITIAL_SPECIES[i % len(INITIAL_SPECIES)]
        manager.add_fish(species)

    # Create window
    window = pyglet.window.Window(
        width=WINDOW_W, height=WINDOW_H,
        caption="Cyber Aquarium — PC Simulator",
        vsync=True,
    )

    renderer = Renderer(window, AQUARIUM_W, AQUARIUM_H)
    renderer.show_hud = True

    # Start LAN web server (background thread, shares the same FishManager)
    web_server = AquariumWebServer(manager, host="0.0.0.0", port=WEB_PORT)
    web_server.start_background()

    fps_display = [0.0]

    print(f"Cyber Aquarium started — {INITIAL_FISH} fish, {len(SPECIES)} species")
    print(f"Window: {WINDOW_W}x{WINDOW_H}  |  Target FPS: {TARGET_FPS}")
    print(f"Web console: http://{get_lan_ip()}:{WEB_PORT}  (phone/PC on same LAN)")
    print("Controls: [F] Feed  [A] Add Fish  [R] Remove  [C] Clear Food  [H] Toggle HUD  [D] Motion Debug  [ESC] Quit")

    @window.event
    def on_draw():
        window.clear()
        renderer.render(
            fish_list=manager.fish_list,
            food_list=manager.food_list,
            environment=manager.environment,
            fps=fps_display[0],
        )

    @window.event
    def on_key_press(symbol, modifiers):
        if symbol == pyglet.window.key.ESCAPE:
            pyglet.app.exit()
        elif symbol == pyglet.window.key.F:
            manager.feed(amount=5)
            print(f"  [Feed] Dropped 5 food — total food: {len(manager.food_list)}")
        elif symbol == pyglet.window.key.A:
            if manager.get_fish_count() < MAX_FISH:
                species = random.choice(list(SPECIES.keys()))
                f = manager.add_fish(species)
                print(f"  [Add] {SPECIES[species]['name']} #{f.id} — total: {manager.get_fish_count()}")
        elif symbol == pyglet.window.key.R:
            if manager.fish_list:
                f = manager.fish_list[-1]
                manager.remove_fish(f.id)
                print(f"  [Remove] Fish #{f.id} — total: {manager.get_fish_count()}")
        elif symbol == pyglet.window.key.C:
            manager.clear_food()
            print("  [Clear] All food removed")
        elif symbol == pyglet.window.key.H:
            renderer.show_hud = not renderer.show_hud
        elif symbol == pyglet.window.key.D:
            renderer.show_motion_debug = not renderer.show_motion_debug
            print(f"  [Debug] Motion debug overlay {'on' if renderer.show_motion_debug else 'off'}")
        elif symbol == pyglet.window.key.N:
            renderer.debug_focus += 1

    @window.event
    def on_mouse_press(x, y, button, modifiers):
        if button == pyglet.window.mouse.LEFT:
            manager.feed(amount=3, x=float(x))
            print(f"  [Click] Fed at ({x},{y})")

    # Fixed timestep update
    last_time = [time.perf_counter()]

    def update(dt):
        fps_display[0] = fps_display[0] * 0.9 + (1.0 / max(dt, 1e-6)) * 0.1
        # Apply web-configured speed scale to simulation time
        manager.update(dt * web_server.speed_scale)

    pyglet.clock.schedule_interval(update, 1.0 / TARGET_FPS)

    pyglet.app.run()

    print(f"Aquarium closed. Uptime: {time.time() - manager.start_time:.1f}s")


if __name__ == "__main__":
    main()
