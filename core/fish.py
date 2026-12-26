"""Fish entity — the core actor of the ecosystem.

Each fish has position, velocity, species, hunger, growth, and behavioral state.
This class is platform-independent: it only uses numpy for math.

Motion is a two-stage process (docs/fish_motion.md):
  1. the BehaviourController and the steering decide where the fish *wants* to go
     (`apply_steering(desired_heading, target_speed, dt)`);
  2. the fish turns towards that heading at a limited rate with turning inertia, and its
     speed drifts towards the target within its acceleration limits — it never snaps.
The swim-animation state (swim_phase, amplitudes …) is then advanced by motion.update_swim.
"""

from __future__ import annotations

import math

import numpy as np
from dataclasses import dataclass, field
from enum import Enum
from typing import Optional

from .motion import TAU, motion_profile, wrap_angle, update_swim
from .behavior_controller import Behavior, start as start_behavior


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
        "state", "target_food_id", "wander_angle", "panic_timer", "eat_timer",
        "preferred_depth", "home_x",
        # motion model (see core/motion.py and docs/fish_motion.md)
        "motion", "heading", "target_heading", "angular_velocity", "target_speed", "current_speed",
        "max_turn_rate", "max_turn_acceleration", "max_linear_acceleration", "deceleration", "velocity_smoothing",
        "wander_target", "wander_timer", "arrival_radius", "wall_contact", "flee_from",
        # behaviour controller
        "behavior", "behavior_timer", "behavior_age", "rng",
        # swim animation
        "swim_phase", "swim_frequency", "tail_amplitude", "body_wave_amplitude", "fin_phase",
        "glide_factor", "animation_blend", "turn_bend",
        # per-fish rhythm (each fish beats and pauses a little differently)
        "rhythm_freq", "rhythm_amp", "rhythm_pause", "rhythm_cruise",
    )

    _next_id = 0

    def __init__(self, species: str, x: float, y: float):
        if species not in SPECIES:
            raise ValueError(f"Unknown species: {species}")
        self.id = Fish._next_id
        Fish._next_id += 1
        self.species = species
        self.pos = np.array([x, y], dtype=np.float64)

        # own random generator (seeded from the global one so runs stay reproducible)
        self.rng = np.random.default_rng(np.random.randint(2**31 - 1))

        # ── motion model ────────────────────────────────────────────────────
        self.motion = motion_profile(species)
        prof = self.motion
        u = self.rng.uniform
        self.heading = self.target_heading = u(0.0, TAU)
        self.angular_velocity = 0.0                                   # rad / s, turning inertia
        self.target_speed = self.current_speed = prof.cruise_speed * u(0.6, 0.9)
        self.vel = np.array([math.cos(self.heading), math.sin(self.heading)]) * self.current_speed
        self.accel = np.zeros(2, dtype=np.float64)
        # every fish sits a little off the species' values
        self.max_turn_rate = prof.max_turn_rate * u(0.90, 1.10)
        self.max_turn_acceleration = prof.max_turn_acceleration * u(0.88, 1.12)
        self.max_linear_acceleration = prof.acceleration * u(0.90, 1.10)
        self.deceleration = prof.deceleration * u(0.90, 1.10)
        self.velocity_smoothing = prof.velocity_smoothing * u(0.92, 1.08)
        self.wander_target = None
        self.wander_timer = 0.0
        self.arrival_radius = 46.0
        self.wall_contact = False
        self.flee_from = None                                     # point a fleeing fish swims away from

        # ── behaviour controller ───────────────────────────────────────────
        self.behavior = Behavior.CRUISE
        self.behavior_timer = 0.0
        self.behavior_age = 0.0
        start_behavior(self, Behavior.CRUISE)

        # ── swim animation ─────────────────────────────────────────────────
        self.swim_phase = u(0.0, TAU)
        self.swim_frequency = prof.swim_frequency * 0.7
        self.tail_amplitude = prof.tail_amplitude * 0.6
        self.body_wave_amplitude = self.tail_amplitude * 0.55
        self.fin_phase = u(0.0, TAU)
        self.glide_factor = 0.0
        self.animation_blend = 0.5
        self.turn_bend = 0.0
        self.rhythm_freq, self.rhythm_amp, self.rhythm_pause = u(0.90, 1.10), u(0.90, 1.10), u(0.75, 1.35)
        self.rhythm_cruise = u(0.86, 1.14)                # some fish simply cruise faster than others

        spec = SPECIES[species]
        self.size = spec["base_size"]
        self.hunger = 0.0          # 0 (full) → 100 (starving)
        self.satiation = 80.0       # 0 → 100
        self.growth = 0.0           # 0 → 100, affects size
        self.age = 0.0              # seconds alive
        self.state = FishState.NORMAL
        self.target_food_id: Optional[int] = None
        self.wander_angle = self.heading      # kept for compatibility: equals the heading
        self.panic_timer = 0.0  # >0 while escaping crowding
        self.eat_timer = 0.0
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
    def max_speed(self) -> float:
        """Top speed right now (species burst speed, raised by hunger and panic)."""
        base = self.motion.burst_speed
        if self.hunger > 60:
            base *= 1.1
        if self.behavior is Behavior.FLEE:
            base *= 1.1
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

        # State shown by the API. "eating" stays for a moment after a pellet is swallowed.
        if self.state is FishState.EATING:
            self.eat_timer -= dt
            if self.eat_timer > 0.0:
                return
        if self.behavior is Behavior.FLEE:
            self.state = FishState.FLEEING
        elif self.target_food_id is not None or self.behavior is Behavior.FORAGE:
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
        self.eat_timer = 0.8                                     # shown as "eating" for this long

    # ── motion model ──────────────────────────────────────────────────────
    def apply_steering(self, desired_heading: float, target_speed: float, dt: float,
                       bounds: tuple[float, float, float, float] | None = None, turn_share: float = 1.0):
        """Move the fish for one step of `dt` seconds towards where it wants to go.

        Heading: the error to the desired heading is turned into a wanted turn rate (limited
        to `max_turn_rate` × `turn_share`); the fish's actual turn rate moves towards that at no
        more than `max_turn_acceleration`. So a fish turns in an arc, never on the spot — and
        a cruising fish (small `turn_share`) bends in a wide arc over a second or two.
        Speed: drifts towards the target with time constant 1 / `velocity_smoothing`, and never
        changes faster than its acceleration / deceleration limits. So it never jumps.
        `bounds` = (x_min, x_max, y_min, y_max) keeps the fish inside the glass.
        """
        dt = max(float(dt), 1e-4)
        self.target_heading = desired_heading
        self.target_speed = target_speed
        # Wanted turn rate: proportional to the heading error, but never more than the fish can
        # brake before reaching the new course — so it settles on the heading without overshoot.
        err = wrap_angle(desired_heading - self.heading)
        brake = math.sqrt(2.0 * self.max_turn_acceleration * abs(err))
        wanted = math.copysign(min(self.max_turn_rate * max(turn_share, 0.05), brake, abs(err) * self.motion.turn_gain), err)
        turn_step = self.max_turn_acceleration * dt
        self.angular_velocity += max(-turn_step, min(turn_step, wanted - self.angular_velocity))
        self.heading = wrap_angle(self.heading + self.angular_velocity * dt)

        if target_speed > self.current_speed:
            limit = self.max_linear_acceleration
        else:
            limit = self.deceleration
        step = limit * dt
        self.current_speed += max(-step, min(step, (target_speed - self.current_speed) * self.velocity_smoothing * dt))
        self.current_speed = max(0.0, min(self.current_speed, self.max_speed))

        direction = np.array([math.cos(self.heading), math.sin(self.heading)])
        self.accel = direction * self.current_speed - self.vel            # actual velocity change of this step
        self.vel = direction * self.current_speed
        self.pos += self.vel * dt
        self.wander_angle = self.heading
        self.wall_contact = False
        if bounds is not None:
            # The glass is only a safety net: steering turns fish away long before this. If a
            # fish still touches it, the position is held inside — the heading is never changed
            # here (that is the motion model's job, at its own limited rate).
            x0, x1, y0, y1 = bounds
            for axis, lo, hi in ((0, x0, x1), (1, y0, y1)):
                if self.pos[axis] < lo or self.pos[axis] > hi:
                    self.pos[axis] = min(max(self.pos[axis], lo), hi)
                    self.wall_contact = True

    def apply_force(self, steering: np.ndarray, dt: float):
        """Compatibility entry point: `steering` is now the *desired velocity* (direction and
        speed in world units / s) — see apply_steering."""
        s = float(np.linalg.norm(steering))
        if s < 1e-6:
            self.apply_steering(self.heading, 0.0, dt)
        else:
            self.apply_steering(math.atan2(steering[1], steering[0]), s, dt)

    def update_swim(self, dt: float):
        """Advance the swim animation (phase, amplitudes, fin rhythm) for this step."""
        update_swim(self, dt)

    def heading_angle(self) -> float:
        """Heading angle in radians (kept as a method for callers that used `heading()`)."""
        return self.heading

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
            # motion and swim animation (read by every renderer; see docs/fish_motion.md)
            "behavior": self.behavior.value,
            "heading": round(self.heading, 4),
            "target_heading": round(self.target_heading, 4),
            "turn_rate": round(self.angular_velocity, 4),                 # rad / s
            "speed": round(self.current_speed, 2),
            "target_speed": round(self.target_speed, 2),
            "swim_phase": round(self.swim_phase, 4),                      # radians, continuously increasing
            "swim_frequency": round(self.swim_frequency, 4),              # tail beats / s
            "tail_amplitude": round(self.tail_amplitude, 5),
            "body_wave_amplitude": round(self.body_wave_amplitude, 5),
            "fin_phase": round(self.fin_phase, 4),
            "glide_factor": round(self.glide_factor, 4),
            "animation_blend": round(self.animation_blend, 4),
            "turn_bend": round(self.turn_bend, 4),
            "wander_target": None if self.wander_target is None else [round(self.wander_target[0], 1), round(self.wander_target[1], 1)],
            "max_turn_rate": round(self.max_turn_rate, 4),
        }
