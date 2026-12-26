"""Pyglet renderer — draws the aquarium world using pyglet.shapes.

Uses pyglet 2.x shapes API (Batch + shapes), which is the stable public API.
"""

from __future__ import annotations

import math
import time
import pyglet
from pyglet import shapes, gl
import numpy as np

from core.fish import Fish, SPECIES, FishState
from core.food import Food
from core.environment import Environment, Plant, Bubble
from core.motion import body_wave_offset


# Color palette (0-255 tuples for pyglet.shapes)
WATER_TOP = (10, 40, 80)
WATER_BOTTOM = (5, 20, 50)
SAND_COLOR = (194, 178, 128)
TEXT_COLOR = (220, 230, 240, 255)


class BodyMesh(shapes.ShapeBase):
    """A triangle mesh with one colour per vertex, drawn through the batch
    (pyglet 2 has no `Batch.add` any more; shapes are the stable way to add geometry)."""

    def __init__(self, verts, colors, batch, group):
        self._positions, self._colours = [], []          # the base class builds an empty list first
        super().__init__(len(verts) // 2, batch=batch, group=group)
        self._positions = [float(v) for v in verts]
        self._colours = [int(c) for c in colors]
        self._create_vertex_list()

    def _create_vertex_list(self):
        if not self._positions:
            return
        n = self._num_verts
        self._vertex_list = self._program.vertex_list(
            n, self._draw_mode, self._batch, self._group,
            position=("f", self._positions), colors=("Bn", self._colours),
            translation=("f", (0.0, 0.0) * n), rotation=("f", (0.0,) * n))

    def _update_vertices(self):
        pass

    def contains_point(self, x, y):
        return False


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
            "[F] Feed  [A] Add Fish  [R] Remove  [C] Clear Food  [H] Toggle HUD  [D] Motion Debug  [ESC] Quit",
            font_name="Consolas", font_size=12,
            x=10, y=8, color=(180, 190, 200, 200), batch=self.batch, group=self.hud_group,
        )

        self.show_hud = True
        self.show_motion_debug = False    # key D: heading / wanted heading / waypoints / data panel
        self.debug_focus = 0               # key N: next fish in the data panel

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

        # ── motion debug overlay (key D) ──
        if self.show_motion_debug and fish_list:
            self._draw_motion_overlay(fish_list)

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
        """Draw a swimming fish from its spine.

        The body is a chain of segments along the spine. Each segment is displaced sideways by
        the body wave  y(x, t) = A(x) · sin(phase − k·x)  whose amplitude grows from the head
        (almost still) to the tail, plus a curve into the turn. The tail fin is a separate
        polygon attached at the peduncle that swings with its own (larger, lagging) amplitude,
        and the pectoral fin sculls with its own phase. Phase and amplitudes come from the
        ecosystem core (core/motion.py), so this window and the web pages show the same swim.
        """
        x, y = fish.pos[0], fish.pos[1]
        size = fish.current_size
        heading = fish.heading
        cos_h, sin_h = math.cos(heading), math.sin(heading)
        color = fish.species_info["color"]

        half = size * 0.78                       # nose → centre distance (peduncle at −half)
        amp = fish.tail_amplitude * 2.0 * half   # lateral amplitude at the peduncle, in pixels
        bend = fish.turn_bend * 0.22 * half      # the body curls into the turn
        n = 10
        head = 0.22                              # share of the amplitude at the head

        def to_world(lx, ly):
            return (x + lx * cos_h - ly * sin_h, y + lx * sin_h + ly * cos_h)

        # ── spine: the body wave y(x, t) = A(x)·sin(phase − k·x), shared with the web renderers ──
        spine = []
        for k in range(n + 1):
            t = k / n                                      # 0 nose … 1 peduncle
            spine.append((half * (1.0 - t), body_wave_offset(t, fish.swim_phase, fish.tail_amplitude, 2.0 * half, fish.turn_bend)))
        # ── body outline: half-height profile of a fish (fullest just behind the head) ──
        body_h = size * 0.34
        top, bottom = [], []
        for k, (lx, ly) in enumerate(spine):
            t = k / n
            profile = math.sqrt(max(0.0, 1.0 - ((t - 0.30) / 0.74) ** 2)) if t > 0.0 else 0.25
            h = body_h * profile
            top.append(to_world(lx, ly + h))
            bottom.append(to_world(lx, ly - h))
        # triangles between consecutive spine stations (two per segment)
        verts, cols = [], []
        # darker back, lighter belly
        back = tuple(int(c * 0.78) for c in color) + (255,)
        belly = tuple(min(255, int(c * 1.25 + 22)) for c in color) + (255,)
        for k in range(n):
            a_top, a_bot, b_top, b_bot = top[k], bottom[k], top[k + 1], bottom[k + 1]
            verts += [a_top[0], a_top[1], a_bot[0], a_bot[1], b_bot[0], b_bot[1]]
            verts += [a_top[0], a_top[1], b_bot[0], b_bot[1], b_top[0], b_top[1]]
            cols += list(back) + list(belly) + list(belly) + list(back) + list(belly) + list(back)
        self._dynamic.append(BodyMesh(verts, cols, self.batch, self.fish_group))

        # ── tail fin: swings more than the peduncle and lags behind it ──
        ped_x, ped_y = spine[-1]
        tail_len, tail_w = size * 0.62, size * 0.40
        tip = amp * 1.85 * math.sin(fish.swim_phase - 4.2 - 0.9) + bend * -1.0
        ped_h = body_h * math.sqrt(max(0.0, 1.0 - ((1.0 - 0.30) / 0.74) ** 2)) + size * 0.04
        tail_local = [(ped_x, ped_y + ped_h), (ped_x - tail_len * 0.92, tip + tail_w * 0.55), (ped_x - tail_len * 0.70, tip),
                      (ped_x - tail_len * 0.92, tip - tail_w * 0.55), (ped_x, ped_y - ped_h)]      # base → upper lobe → fork → lower lobe → base
        tail_pts = [to_world(lx, ly) for lx, ly in tail_local]
        tail = shapes.Polygon(*tail_pts, color=tuple(int(c * 0.88) for c in color) + (235,), batch=self.batch, group=self.fish_group)
        self._dynamic.append(tail)

        # ── pectoral fin: sculling with its own rhythm (a translucent triangle) ──
        fin_base = to_world(half * 0.22, spine[3][1] - body_h * 0.45)
        scull = math.sin(fish.fin_phase) * (0.5 + 0.5 * (1.0 - fish.glide_factor))
        fin_len = size * 0.42
        fin_ang = heading + math.pi * 0.80 + scull * 0.55          # sweeps backwards and forwards
        fin_tip = (fin_base[0] + math.cos(fin_ang) * fin_len, fin_base[1] + math.sin(fin_ang) * fin_len)
        fin = shapes.Triangle(fin_base[0], fin_base[1], fin_tip[0], fin_tip[1],
                              fin_base[0] + math.cos(heading) * fin_len * 0.45 - math.sin(heading) * fin_len * 0.15,
                              fin_base[1] + math.sin(heading) * fin_len * 0.45 + math.cos(heading) * fin_len * 0.15,
                              color=(255, 255, 255, 120), batch=self.batch, group=self.fish_group)
        self._dynamic.append(fin)

        # ── eye, carried by the (barely moving) head ──
        ex_world, ey_world = to_world(half * 0.62, spine[0][1] - body_h * 0.12)
        self._dynamic.append(shapes.Circle(ex_world, ey_world, max(1.5, size * 0.09), segments=8, color=(255, 255, 255),
                                           batch=self.batch, group=self.fish_group))
        self._dynamic.append(shapes.Circle(ex_world, ey_world, max(1.0, size * 0.05), segments=8, color=(20, 20, 30),
                                           batch=self.batch, group=self.fish_group))

        # Hunger indicator (red dot above fish)
        if fish.hunger > 60:
            self._dynamic.append(shapes.Circle(x, y - size - 6, 3, segments=6, color=(255, 80, 80),
                                               batch=self.batch, group=self.fish_group))

    def _draw_motion_overlay(self, fish_list):
        """Motion debug overlay: heading, wanted heading, waypoint and a data panel (key D)."""
        for fish in fish_list:
            x, y = fish.pos
            L = max(46.0, fish.current_size * 3.0) * (0.6 + 0.4 * fish.current_speed / max(fish.motion.burst_speed, 1.0))
            for ang, length, color in ((fish.heading, L, (255, 255, 255, 230)), (fish.target_heading, L * 0.8, (255, 210, 60, 230))):
                self._dynamic.append(shapes.Line(x, y, x + math.cos(ang) * length, y + math.sin(ang) * length, thickness=2, color=color,
                                                 batch=self.batch, group=self.hud_group))
            if fish.wander_target is not None:
                tx, ty = fish.wander_target
                self._dynamic.append(shapes.Line(tx - 5, ty, tx + 5, ty, thickness=1, color=(120, 220, 255, 220), batch=self.batch, group=self.hud_group))
                self._dynamic.append(shapes.Line(tx, ty - 5, tx, ty + 5, thickness=1, color=(120, 220, 255, 220), batch=self.batch, group=self.hud_group))
            self._dynamic.append(shapes.Circle(x, y, fish.current_speed * 0.15, segments=10, color=(80, 200, 255, 70), batch=self.batch, group=self.hud_group))
        focus = fish_list[self.debug_focus % len(fish_list)]
        rows = [
            f"[D] motion debug   fish #{focus.id} {focus.species}   (N: next fish)",
            f"heading        {math.degrees(focus.heading):8.1f}°     target heading {math.degrees(focus.target_heading):8.1f}°",
            f"speed          {focus.current_speed:8.1f}     target speed    {focus.target_speed:8.1f}",
            f"behaviour      {focus.behavior.value:<10}   for {focus.behavior_age:5.1f} s  (left {max(focus.behavior_timer, 0.0):4.1f} s)",
            f"turn rate      {math.degrees(focus.angular_velocity):8.1f}°/s  (limit {math.degrees(focus.max_turn_rate):.0f}°/s)",
            f"swim phase     {focus.swim_phase % (2 * math.pi):8.3f} rad    frequency {focus.swim_frequency:5.2f} Hz",
            f"tail amplitude {focus.tail_amplitude:8.4f}      glide {focus.glide_factor:4.2f}   blend {focus.animation_blend:4.2f}",
            f"wander target  ({focus.wander_target[0]:6.1f}, {focus.wander_target[1]:6.1f})",
        ]
        y0 = self.world_h - 92
        for i, text in enumerate(rows):
            self._dynamic.append(pyglet.text.Label(text, font_name="Consolas", font_size=12, x=10, y=y0 - i * 15,
                                                   color=(235, 240, 250, 255), batch=self.batch, group=self.hud_group))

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
