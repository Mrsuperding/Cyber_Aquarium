"""Food entity — drops from the surface and sinks until eaten."""

from __future__ import annotations

import numpy as np


class Food:
    """A single food particle in the aquarium."""

    __slots__ = ("pos", "vel", "eaten", "id")

    _next_id = 0

    def __init__(self, x: float, y: float, sink_speed: float = 25.0):
        self.pos = np.array([x, y], dtype=np.float64)
        self.vel = np.array([np.random.uniform(-5, 5), sink_speed], dtype=np.float64)
        self.eaten = False
        self.id = Food._next_id
        Food._next_id += 1

    def update(self, dt: float, world_height: float):
        """Sink downward; remove when hitting bottom."""
        self.pos += self.vel * dt
        # Add slight horizontal drift
        self.vel[0] += np.random.uniform(-10, 10) * dt
        self.vel[0] = max(-15, min(15, self.vel[0]))
        if self.pos[1] > world_height - 5:
            self.eaten = True  # expired at bottom
