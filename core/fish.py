"""Fish entity — the core actor of the ecosystem.

Each fish has position, velocity, species, hunger, growth, and behavioral state.
This class is platform-independent: it only uses numpy for math.
"""

from __future__ import annotations

import numpy as np
from dataclasses import dataclass, field
from enum import Enum
from typing import Optional


class FishState(Enum):
    NORMAL = "normal"
    HUNGRY = "hungry"
    EATING = "eating"
    FLEEING = "fleeing"


# Species definitions: name, base_size, base_speed, color (RGB), personality
SPECIES = {
    "goldfish": {
        "name": "金鱼",
        "base_size": 18,
        "base_speed": 70,
        "color": (255, 165, 0),
        "hunger_rate": 0.8,   # hunger increase per second
        "eat_range": 22,
        "growth_rate": 0.02,
    },
    "neon_tetra": {
        "name": "霓虹灯鱼",
        "base_size": 12,
        "base_speed": 95,
        "color": (30, 144, 255),
        "hunger_rate": 1.0,
        "eat_range": 16,
        "growth_rate": 0.015,
    },
    "angelfish": {
        "name": "神仙鱼",
        "base_size": 24,
        "base_speed": 55,
        "color": (218, 165, 32),
        "hunger_rate": 0.6,
        "eat_range": 28,
        "growth_rate": 0.025,
    },
    "guppy": {
        "name": "孔雀鱼",
        "base_size": 11,
        "base_speed": 80,
        "color": (64, 205, 180),
        "hunger_rate": 1.0,
        "eat_range": 15,
        "growth_rate": 0.012,
    },
    "betta": {
        "name": "斗鱼",
        "base_size": 17,
        "base_speed": 48,
        "color": (128, 70, 200),
        "hunger_rate": 0.7,
        "eat_range": 22,
        "growth_rate": 0.02,
    },
    "discus": {
        "name": "七彩神仙鱼",
        "base_size": 22,
        "base_speed": 46,
        "color": (205, 125, 85),
        "hunger_rate": 0.55,
        "eat_range": 26,
        "growth_rate": 0.022,
    },
}


class Fish:
    """A single fish in the aquarium."""

    __slots__ = (
        "id", "species", "pos", "vel", "accel",
        "size", "hunger", "satiation", "growth", "age",
        "state", "target_food_id", "wander_angle", "panic_timer",
        "preferred_depth", "home_x",
    )

    _next_id = 0

    def __init__(self, species: str, x: float, y: float):
        if species not in SPECIES:
            raise ValueError(f"Unknown species: {species}")
        self.id = Fish._next_id
        Fish._next_id += 1
        self.species = species
        self.pos = np.array([x, y], dtype=np.float64)
        self.vel = np.array([
            np.random.uniform(-30, 30),
            np.random.uniform(-15, 15),
        ], dtype=np.float64)
        self.accel = np.zeros(2, dtype=np.float64)

        spec = SPECIES[species]
        self.size = spec["base_size"]
        self.hunger = 0.0          # 0 (full) → 100 (starving)
        self.satiation = 80.0       # 0 → 100
        self.growth = 0.0           # 0 → 100, affects size
        self.age = 0.0              # seconds alive
        self.state = FishState.NORMAL
        self.target_food_id: Optional[int] = None
        self.wander_angle = np.random.uniform(0, 2 * np.pi)
        self.panic_timer = 0.0  # >0 while escaping crowding
        # Preferred vertical band (0 = surface, 1 = bottom) — creates natural
        # stratification instead of everyone piling into one corner.
        self.preferred_depth = np.clip(np.random.normal(0.5, 0.22), 0.12, 0.88)
        # Preferred horizontal home region (fraction of tank width)
        self.home_x = np.random.uniform(0.2, 0.8)

    @property
    def species_info(self) -> dict:
        return SPECIES[self.species]

    @property
    def current_size(self) -> float:
        """Size adjusted by growth."""
        return self.species_info["base_size"] * (1.0 + self.growth / 100.0 * 0.5)

    @property
    def current_speed(self) -> float:
        """Max speed adjusted by species, hunger, and panic."""
        base = self.species_info["base_speed"]
        # Hungry fish swim faster when seeking food
        if self.state == FishState.HUNGRY:
            base *= 1.2
        # Panicking fish burst speed to escape crowding
        if self.panic_timer > 0:
            base *= 1.8
        return base

    def update_state(self, dt: float):
        """Update internal state (hunger, growth, age)."""
        spec = self.species_info
        self.age += dt
        self.hunger = min(100, self.hunger + spec["hunger_rate"] * dt)
        self.satiation = max(0, self.satiation - spec["hunger_rate"] * dt * 0.5)
        if self.panic_timer > 0:
            self.panic_timer = max(0, self.panic_timer - dt)

        # Growth slows with age
        if self.growth < 100:
            self.growth = min(100, self.growth + spec["growth_rate"] * dt)

        # State transitions
        if self.target_food_id is not None:
            self.state = FishState.HUNGRY
        elif self.hunger > 60:
            self.state = FishState.HUNGRY
        else:
            self.state = FishState.NORMAL

    def eat(self, nutrition: float = 20.0):
        """Consume food, reduce hunger, increase satiation."""
        self.hunger = max(0, self.hunger - nutrition)
        self.satiation = min(100, self.satiation + nutrition)
        self.target_food_id = None
        self.state = FishState.EATING

    def apply_force(self, force: np.ndarray, dt: float):
        """Apply a steering force and integrate motion."""
        self.accel = force
        self.vel += self.accel * dt

        # Clamp speed
        max_spd = self.current_speed
        speed = np.linalg.norm(self.vel)
        if speed > max_spd:
            self.vel = self.vel / speed * max_spd
        elif speed < 5:
            # Ensure minimum movement
            self.wander_angle += np.random.uniform(-0.5, 0.5)
            self.vel = np.array([np.cos(self.wander_angle), np.sin(self.wander_angle)]) * 10

        self.pos += self.vel * dt

    def heading(self) -> float:
        """Return heading angle in radians."""
        return np.arctan2(self.vel[1], self.vel[0])

    def to_dict(self) -> dict:
        """Serialize for API/WebSocket."""
        return {
            "id": self.id,
            "species": self.species,
            "species_name": self.species_info["name"],
            "x": round(self.pos[0], 1),
            "y": round(self.pos[1], 1),
            "vx": round(self.vel[0], 1),
            "vy": round(self.vel[1], 1),
            "size": round(self.current_size, 1),
            "hunger": round(self.hunger, 1),
            "satiation": round(self.satiation, 1),
            "growth": round(self.growth, 1),
            "age": round(self.age, 1),
            "depth": round(self.preferred_depth, 3),
            "state": self.state.value,
        }
