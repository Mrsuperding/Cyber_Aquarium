"""Pyglet renderer — draws the aquarium world using pyglet.shapes.

Uses pyglet 2.x shapes API (Batch + shapes), which is the stable public API.
"""

from __future__ import annotations

import math
import time
import pyglet
from pyglet import shapes
import numpy as np

from core.fish import Fish, SPECIES, FishState
from core.food import Food
from core.environment import Environment, Plant, Bubble


# Color palette (0-255 tuples for pyglet.shapes)
WATER_TOP = (10, 40, 80)
WATER_BOTTOM = (5, 20, 50)
SAND_COLOR = (194, 178, 128)
TEXT_COLOR = (220, 230, 240, 255)


class Renderer:
    """Renders the aquarium using pyglet shapes with batched drawing."""

    def __init__(self, window: pyglet.window.Window, world_w: int, world_h: int):
        self.window = window
        self.world_w = world_w
        self.world_h = world_h

        self.batch = pyglet.graphics.Batch()
        self.bg_group = pyglet.graphics.Group(order=0)
        self.mid_group = pyglet.graphics.Group(order=1)
        self.fish_group = pyglet.graphics.Group(order=2)
        self.hud_group = pyglet.graphics.Group(order=3)

        # Background: solid gradient approximated with stacked rectangles
        self._bg_rects = self._make_gradient_bg()

        # Sand strip
        self._sand = shapes.Rectangle(
            0, 0, world_w, 15, color=SAND_COLOR,
            batch=self.batch, group=self.bg_group,
        )

        # HUD labels
        self.fps_label = pyglet.text.Label(
            "", font_name="Consolas", font_size=13,
            x=10, y=world_h - 20, color=TEXT_COLOR, batch=self.batch, group=self.hud_group,
        )
        self.status_label = pyglet.text.Label(
            "", font_name="Consolas", font_size=13,
            x=10, y=world_h - 38, color=TEXT_COLOR, batch=self.batch, group=self.hud_group,
        )
        self.species_label = pyglet.text.Label(
            "", font_name="Consolas", font_size=13,
            x=10, y=world_h - 56, color=TEXT_COLOR, batch=self.batch, group=self.hud_group,
        )
        self.help_label = pyglet.text.Label(
            "[F] Feed  [A] Add Fish  [R] Remove  [C] Clear Food  [H] Toggle HUD  [ESC] Quit",
            font_name="Consolas", font_size=12,
            x=10, y=8, color=(180, 190, 200, 200), batch=self.batch, group=self.hud_group,
        )

        self.show_hud = True

        # Dynamic shape objects (recreated each frame)
        self._dynamic: list = []

    def _make_gradient_bg(self) -> list:
        """Create vertical gradient using stacked rectangles (32 bands)."""
        rects = []
        bands = 32
        for i in range(bands):
            t = i / (bands - 1)  # 0 top → 1 bottom
            r = int(WATER_TOP[0] * (1 - t) + WATER_BOTTOM[0] * t)
            g = int(WATER_TOP[1] * (1 - t) + WATER_BOTTOM[1] * t)
            b = int(WATER_TOP[2] * (1 - t) + WATER_BOTTOM[2] * t)
            band_h = self.world_h / bands + 1
            y = self.world_h - (i + 1) * (self.world_h / bands)
            rect = shapes.Rectangle(
                0, y, self.world_w, band_h, color=(r, g, b),
                batch=self.batch, group=self.bg_group,
            )
            rects.append(rect)
        return rects

    def render(self, fish_list, food_list, environment, fps):
        """Render a complete frame. Recreates dynamic shapes each frame."""
        # Clear dynamic shapes from previous frame
        self._dynamic.clear()

        # Plants
        self._draw_plants(environment.plants)

        # Bubbles
        self._draw_bubbles(environment.bubbles)

        # Food
        self._draw_food(food_list)

        # Fish
        for fish in fish_list:
            self._draw_single_fish(fish)

        # HUD
        if self.show_hud:
            self._update_hud(fish_list, food_list, environment, fps)
            for lbl in (self.fps_label, self.status_label, self.species_label, self.help_label):
                lbl.visible = True
        else:
            for lbl in (self.fps_label, self.status_label, self.species_label, self.help_label):
                lbl.visible = False

        self.batch.draw()

    def _draw_plants(self, plants):
        t = time.time()
        for plant in plants:
            base_x = plant.x
            base_y = 15
            prev_x, prev_y = base_x, base_y
            for seg in range(1, plant.segments + 1):
                ratio = seg / max(plant.segments, 1)
                sway = math.sin(t * 1.5 + plant.sway_phase + ratio * 2) * 8 * ratio
                x = base_x + sway
                y = base_y + plant.height * ratio
                w = max(2, int(6 * (1 - ratio)))
                line = shapes.Line(
                    prev_x, prev_y, x, y, thickness=w, color=plant.color,
                    batch=self.batch, group=self.mid_group,
                )
                self._dynamic.append(line)
                prev_x, prev_y = x, y

    def _draw_bubbles(self, bubbles):
        for b in bubbles:
            if 0 <= b.y <= self.world_h:
                circ = shapes.Circle(
                    b.x, b.y, b.radius, segments=8,
                    color=(180, 220, 255, 100),
                    batch=self.batch, group=self.mid_group,
                )
                self._dynamic.append(circ)

    def _draw_food(self, food_list):
        for food in food_list:
            circ = shapes.Circle(
                food.pos[0], food.pos[1], 3, segments=6,
                color=(210, 180, 100),
                batch=self.batch, group=self.mid_group,
            )
            self._dynamic.append(circ)

    def _draw_single_fish(self, fish: Fish):
        """Draw a fish: body ellipse + tail triangle + eye, rotated by heading."""
        x, y = fish.pos[0], fish.pos[1]
        size = fish.current_size
        heading = fish.heading()
        cos_h = math.cos(heading)
        sin_h = math.sin(heading)
        spec = fish.species_info
        color = spec["color"]

        # Body: ellipse (pyglet Ellipse is axis-aligned; approximate rotation
        # by drawing the ellipse and rotating via group is complex, so we draw
        # a rotated polygon body instead)
        body_w = size * 0.8
        body_h = size * 0.4
        segments = 10
        pts = []
        for i in range(segments):
            angle = 2 * math.pi * i / segments
            lx = math.cos(angle) * body_w
            ly = math.sin(angle) * body_h
            rx = lx * cos_h - ly * sin_h
            ry = lx * sin_h + ly * cos_h
            pts.append((x + rx, y + ry))

        body = shapes.Polygon(*pts, color=color, batch=self.batch, group=self.fish_group)
        self._dynamic.append(body)

        # Tail: triangle behind the fish
        tail_len = size * 0.6
        tail_w = size * 0.5
        tail_pts_local = [
            (-body_w, 0),
            (-body_w - tail_len, -tail_w),
            (-body_w - tail_len, tail_w),
        ]
        tail_pts = []
        for lx, ly in tail_pts_local:
            rx = lx * cos_h - ly * sin_h
            ry = lx * sin_h + ly * cos_h
            tail_pts.append((x + rx, y + ry))

        tail = shapes.Polygon(*tail_pts, color=color, batch=self.batch, group=self.fish_group)
        self._dynamic.append(tail)

        # Eye
        eye_x_local = body_w * 0.5
        eye_y_local = -body_h * 0.3
        ex = eye_x_local * cos_h - eye_y_local * sin_h + x
        ey = eye_x_local * sin_h + eye_y_local * cos_h + y
        eye_r = max(1.5, size * 0.1)
        eye = shapes.Circle(
            ex, ey, eye_r, segments=6, color=(255, 255, 255),
            batch=self.batch, group=self.fish_group,
        )
        self._dynamic.append(eye)

        # Hunger indicator (red dot above fish)
        if fish.hunger > 60:
            dot = shapes.Circle(
                x, y - size - 6, 3, segments=6, color=(255, 80, 80),
                batch=self.batch, group=self.fish_group,
            )
            self._dynamic.append(dot)

    def _update_hud(self, fish_list, food_list, environment, fps):
        species_counts: dict[str, int] = {}
        for f in fish_list:
            species_counts[f.species] = species_counts.get(f.species, 0) + 1
        species_str = "  ".join(
            f"{SPECIES[s]['name']}:{c}" for s, c in species_counts.items()
        )

        self.fps_label.text = f"FPS: {fps:.0f}  |  Fish: {len(fish_list)}  |  Food: {len(food_list)}"
        self.status_label.text = f"Light: {environment.light_level:.0%}  |  Bubbles: {len(environment.bubbles)}"
        self.species_label.text = f"Species: {species_str}"
