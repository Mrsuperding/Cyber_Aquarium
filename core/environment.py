"""Environment — water plants, bubbles, background, and ambient effects.

Platform-independent: stores decorative element positions and states.
The renderer (simulator or ESP32) reads these for drawing.
"""

from __future__ import annotations

import numpy as np
from dataclasses import dataclass, field
import random


@dataclass
class Plant:
    x: float
    height: float
    sway_phase: float
    color: tuple = (34, 120, 60)
    segments: int = 5


@dataclass
class Bubble:
    x: float
    y: float
    radius: float
    speed: float
    wobble: float = 0.0


class Environment:
    """Manages decorative and ambient elements of the aquarium."""

    def __init__(self, world_w: float, world_h: float):
        self.world_w = world_w
        self.world_h = world_h
        self.plants: list[Plant] = []
        self.bubbles: list[Bubble] = []
        self.light_level = 1.0       # 0 (dark) → 1 (bright)
        self.water_flow = 0.0        # -1 (left) → 1 (right)
        self._init_decor()

    def _init_decor(self):
        """Generate initial plants and bubbles."""
        # Plants along the bottom
        for _ in range(8):
            self.plants.append(Plant(
                x=random.uniform(30, self.world_w - 30),
                height=random.uniform(40, 90),
                sway_phase=random.uniform(0, 2 * np.pi),
                color=random.choice([
                    (34, 120, 60), (20, 80, 50), (45, 140, 70), (60, 100, 40),
                ]),
                segments=random.randint(4, 7),
            ))

        # Bubbles
        for _ in range(15):
            self.bubbles.append(self._spawn_bubble())

    def _spawn_bubble(self) -> Bubble:
        return Bubble(
            x=random.uniform(0, self.world_w),
            y=self.world_h + random.uniform(0, 50),
            radius=random.uniform(2, 5),
            speed=random.uniform(20, 50),
            wobble=random.uniform(0, 2 * np.pi),
        )

    def update(self, dt: float):
        """Update ambient animations."""
        # Bubbles rise
        for b in self.bubbles:
            b.y -= b.speed * dt
            b.wobble += dt * 3
            b.x += np.sin(b.wobble) * 0.5
            if b.y < -10:
                b.y = self.world_h + random.uniform(0, 30)
                b.x = random.uniform(0, self.world_w)

    def to_dict(self) -> dict:
        return {
            "light_level": round(self.light_level, 2),
            "water_flow": round(self.water_flow, 2),
            "plant_count": len(self.plants),
            "bubble_count": len(self.bubbles),
        }
