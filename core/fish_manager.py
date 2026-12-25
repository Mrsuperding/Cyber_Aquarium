"""FishManager — owns all fish and food, runs the ecosystem tick.

This is the central orchestrator that the simulator and (future) ESP32 firmware
both call. It has zero rendering dependencies.
"""

from __future__ import annotations

import numpy as np
import random
import threading
import time

from .fish import Fish, SPECIES, FishState
from .food import Food
from .fish_behavior import BehaviorEngine
from .environment import Environment
from .collision import circle_collision


class FishManager:
    """Manages fish population, food, and ecosystem simulation."""

    def __init__(self, world_w: float = 800, world_h: float = 480):
        self.world_w = world_w
        self.world_h = world_h
        self.fish_list: list[Fish] = []
        self.food_list: list[Food] = []
        self.behavior = BehaviorEngine(world_w, world_h)
        self.environment = Environment(world_w, world_h)
        self.start_time = time.time()
        self._food_spawn_cooldown = 0.0
        # Thread safety: web server mutates fish/food from a background thread
        # while the simulator tick runs on the main thread.
        self._lock = threading.RLock()

    # --- Population management ---

    def add_fish(self, species: str, x: float | None = None, y: float | None = None) -> Fish:
        """Add a fish of the given species at a random or specified position."""
        with self._lock:
            if x is None:
                x = random.uniform(50, self.world_w - 50)
            if y is None:
                y = random.uniform(50, self.world_h - 50)
            fish = Fish(species, x, y)
            self.fish_list.append(fish)
            return fish

    def remove_fish(self, fish_id: int) -> bool:
        """Remove a fish by ID."""
        with self._lock:
            for i, f in enumerate(self.fish_list):
                if f.id == fish_id:
                    self.fish_list.pop(i)
                    return True
            return False

    def remove_fish_by_species(self, species: str, count: int = 1) -> int:
        """Remove up to *count* fish of the given species."""
        with self._lock:
            removed = 0
            for i in range(len(self.fish_list) - 1, -1, -1):
                if self.fish_list[i].species == species and removed < count:
                    self.fish_list.pop(i)
                    removed += 1
            return removed

    def get_fish_count(self) -> int:
        return len(self.fish_list)

    def get_species_counts(self) -> dict[str, int]:
        counts: dict[str, int] = {}
        for f in self.fish_list:
            counts[f.species] = counts.get(f.species, 0) + 1
        return counts

    # --- Food management ---

    def feed(self, amount: int = 5, x: float | None = None) -> int:
        """Drop food from the surface. Returns number of food items created."""
        with self._lock:
            for _ in range(amount):
                fx = x if x is not None else random.uniform(50, self.world_w - 50)
                self.food_list.append(Food(fx, 5))
            return amount

    def clear_food(self):
        with self._lock:
            self.food_list.clear()

    # --- Simulation tick ---

    def update(self, dt: float):
        """Run one ecosystem tick: update states, compute forces, move fish, handle eating."""
        with self._lock:
            # 1. Update fish internal states
            for fish in self.fish_list:
                fish.update_state(dt)

            # 2. Update food (sinking)
            for food in self.food_list:
                food.update(dt, self.world_h)

            # 3. Compute steering forces
            forces = self.behavior.compute_forces(self.fish_list, self.food_list)

            # 4. Apply forces and move fish
            for i, fish in enumerate(self.fish_list):
                fish.apply_force(forces[i], dt)

            # 4.5 Hard separation: push overlapping fish apart at position level
            self._resolve_overlaps()

            # 5. Handle eating
            self._handle_eating()

            # 6. Clean up eaten/expired food
            self.food_list = [f for f in self.food_list if not f.eaten]

            # 7. Update environment
            self.environment.update(dt)

    def _resolve_overlaps(self):
        """Position-level separation: directly push apart fish that overlap.

        Boids separation force steers gradually; this guarantees no visual
        overlap by enforcing a minimum center distance each frame. Velocity
        is also redirected along the push direction so fish actually swim
        apart instead of being pushed back into each other every frame.
        """
        n = len(self.fish_list)
        if n < 2:
            return
        sizes = np.array([f.current_size for f in self.fish_list])
        # Body footprint per species (half-width, half-height) in units of size,
        # matching what the renderer draws including fins. Angelfish are tall,
        # goldfish have long trailing tails, tetras are slim.
        footprint = {"angelfish": (0.80, 1.60), "goldfish": (1.05, 0.95)}
        rx = np.array([footprint.get(f.species, (0.85, 0.50))[0] for f in self.fish_list]) * sizes
        ry = np.array([footprint.get(f.species, (0.85, 0.50))[1] for f in self.fish_list]) * sizes

        for _pass in range(3):  # relaxation passes
            positions = np.array([f.pos for f in self.fish_list])
            diff = positions[:, np.newaxis, :] - positions[np.newaxis, :, :]  # (N,N,2)
            dist = np.linalg.norm(diff, axis=2)
            np.fill_diagonal(dist, np.inf)

            # Elliptical separation: normalise each axis by the two fish's radii,
            # so a value < 1 means their footprints overlap.
            sep_x = rx[:, np.newaxis] + rx[np.newaxis, :]
            sep_y = ry[:, np.newaxis] + ry[np.newaxis, :]
            ell = np.sqrt((diff[:, :, 0] / sep_x) ** 2 + (diff[:, :, 1] / sep_y) ** 2)
            np.fill_diagonal(ell, np.inf)
            overlap = ell < 1.0
            required = np.minimum(sep_x, sep_y)  # reference length for the crowd radius

            # Count neighbors within 1.2x required distance → true crowding
            crowd = (ell < 1.2).sum(axis=1)

            for i in range(n):
                for j in range(i + 1, n):
                    if not overlap[i, j]:
                        continue
                    d = dist[i, j]
                    if d < 1e-6:
                        # Exactly stacked: push in random direction
                        angle = np.random.uniform(0, 2 * np.pi)
                        push = np.array([np.cos(angle), np.sin(angle)])
                        need = required[i, j]
                    else:
                        push = diff[i, j] / d
                        # Scale the gap so the pair lands on the ellipse boundary:
                        # ell is the current normalised distance, so 1/ell is the
                        # factor that separates them exactly.
                        need = d * (1.0 / max(ell[i, j], 1e-6) - 1.0)
                    # Split the correction between both fish
                    self.fish_list[i].pos += push * need * 0.5
                    self.fish_list[j].pos -= push * need * 0.5
                    # Redirect velocities along the push axis so they swim apart.
                    # Blend (not replace) to keep motion natural.
                    fi, fj = self.fish_list[i], self.fish_list[j]
                    vi = np.linalg.norm(fi.vel)
                    vj = np.linalg.norm(fj.vel)
                    fi.vel = fi.vel * 0.6 + push * vi * 0.4
                    fj.vel = fj.vel * 0.6 - push * vj * 0.4

            # Crowded fish (surrounded by many neighbors) panic: burst out.
            # Also trigger if fish has been slow (stuck) — it's being squeezed.
            for i in range(n):
                fish = self.fish_list[i]
                speed = np.linalg.norm(fish.vel)
                is_crowded = crowd[i] >= 6
                is_slow = speed < 10.0
                if (is_crowded or is_slow) and fish.panic_timer <= 0:
                    fish.panic_timer = 1.5  # 1.5s burst
                    # Escape direction: away from the local crowd centroid.
                    # (Previously used tank-center-out, which pushed fish into
                    # corners and caused the corner-clustering problem.)
                    neighbors = np.where(dist[i] < required[i] * 1.6)[0]
                    if len(neighbors) > 0:
                        centroid = positions[neighbors].mean(axis=0)
                        away = fish.pos - centroid
                        if np.linalg.norm(away) < 1e-6:
                            angle = np.random.uniform(0, 2 * np.pi)
                            away = np.array([np.cos(angle), np.sin(angle)])
                    else:
                        angle = np.random.uniform(0, 2 * np.pi)
                        away = np.array([np.cos(angle), np.sin(angle)])
                    away = away / np.linalg.norm(away)
                    fish.vel = away * fish.current_speed * 0.9

    def _handle_eating(self):
        """Check if any fish are close enough to eat food."""
        for fish in self.fish_list:
            eat_range = fish.species_info["eat_range"] + fish.current_size * 0.3
            for food in self.food_list:
                if food.eaten:
                    continue
                if circle_collision(fish.pos, food.pos, eat_range, food.vel[1] * 0 + 3):
                    food.eaten = True
                    fish.eat(nutrition=25.0)

    # --- Status ---

    def get_status(self) -> dict:
        """Return full ecosystem status for API/WebSocket."""
        with self._lock:
            return {
                "uptime": round(time.time() - self.start_time, 1),
                "fish_count": len(self.fish_list),
                "food_count": len(self.food_list),
                "species_counts": self.get_species_counts(),
                "environment": self.environment.to_dict(),
                "fish": [f.to_dict() for f in self.fish_list],
                "food_positions": [[round(f.pos[0], 1), round(f.pos[1], 1)] for f in self.food_list],
            }

    def get_available_species(self) -> list[dict]:
        """Return list of species info for UI."""
        return [
            {
                "key": key,
                "name": info["name"],
                "base_size": info["base_size"],
                "base_speed": info["base_speed"],
                "color": info["color"],
            }
            for key, info in SPECIES.items()
        ]
