"""Fish behavior — combines boids flocking with feeding, boundary avoidance, and wandering.

This module produces the final steering force for each fish by layering:
1. Boids forces (separation, alignment, cohesion)
2. Boundary avoidance
3. Food-seeking (when hungry)
4. Random wander (when idle)
"""

from __future__ import annotations

import numpy as np

from .boids import BoidsParams, compute_boids_forces
from .collision import boundary_force
from .fish import Fish, FishState
from .food import Food


class BehaviorEngine:
    """Computes steering forces for all fish each tick."""

    def __init__(self, world_w: float, world_h: float):
        self.world_w = world_w
        self.world_h = world_h
        self.boids_params = BoidsParams()
        self.wander_strength = 15.0
        self.food_seek_weight = 3.0
        self.boundary_margin = 60.0
        self.boundary_strength = 200.0
        # Habitat forces: keep the school spread across the tank
        self.depth_weight = 2.2        # pull toward preferred depth band
        self.home_weight = 0.9         # gentle pull toward preferred x-region
        self.corner_avoid_weight = 3.0 # repel from corners
        self.corner_radius = 130.0

    def compute_forces(
        self, fish_list: list[Fish], food_list: list[Food]
    ) -> np.ndarray:
        """Return (N, 2) force array for all fish."""
        n = len(fish_list)
        if n == 0:
            return np.zeros((0, 2), dtype=np.float64)

        positions = np.array([f.pos for f in fish_list])
        velocities = np.array([f.vel for f in fish_list])

        # 1. Boids forces
        forces = compute_boids_forces(positions, velocities, self.boids_params)

        # 2. Per-fish: boundary, food-seeking, wander
        for i, fish in enumerate(fish_list):
            # Boundary avoidance
            b_force = boundary_force(
                fish.pos, self.world_w, self.world_h,
                self.boundary_margin, self.boundary_strength,
            )
            forces[i] += b_force

            # Habitat: pull toward preferred depth band (vertical stratification)
            target_y = fish.preferred_depth * self.world_h
            dy = target_y - fish.pos[1]
            forces[i][1] += np.clip(dy / 100.0, -1.0, 1.0) * self.depth_weight

            # Habitat: gentle pull toward preferred horizontal region
            target_x = fish.home_x * self.world_w
            dx = target_x - fish.pos[0]
            forces[i][0] += np.clip(dx / 200.0, -1.0, 1.0) * self.home_weight

            # Corner avoidance: repel from the four corners so fish don't pile up
            for cx, cy in ((0, 0), (self.world_w, 0), (0, self.world_h), (self.world_w, self.world_h)):
                d = np.array([fish.pos[0] - cx, fish.pos[1] - cy])
                dist = np.linalg.norm(d)
                if 1e-6 < dist < self.corner_radius:
                    push = d / dist * (1.0 - dist / self.corner_radius)
                    forces[i] += push * self.corner_avoid_weight

            # Food-seeking behavior
            if fish.state in (FishState.HUNGRY, FishState.NORMAL) and food_list:
                food_force = self._seek_food(fish, food_list)
                if food_force is not None:
                    forces[i] += food_force * self.food_seek_weight

            # Wander: add gentle random steering when no strong drives
            if fish.state == FishState.NORMAL:
                fish.wander_angle += np.random.uniform(-0.3, 0.3)
                wander_dir = np.array([
                    np.cos(fish.wander_angle),
                    np.sin(fish.wander_angle),
                ])
                forces[i] += wander_dir * self.wander_strength

        return forces

    def _seek_food(self, fish: Fish, food_list: list[Food]) -> np.ndarray | None:
        """Find nearest uneaten food and return steering force toward it."""
        # If fish already has a target, keep pursuing it
        if fish.target_food_id is not None:
            for food in food_list:
                if food.id == fish.target_food_id and not food.eaten:
                    return self._steer_toward(fish.pos, food.pos)
            fish.target_food_id = None  # target gone

        # Find nearest food within sensing range
        sense_range = 200.0 if fish.state == FishState.HUNGRY else 120.0
        nearest = None
        nearest_dist = sense_range

        for food in food_list:
            if food.eaten:
                continue
            dist = np.linalg.norm(food.pos - fish.pos)
            if dist < nearest_dist:
                nearest_dist = dist
                nearest = food

        if nearest is not None:
            fish.target_food_id = nearest.id
            return self._steer_toward(fish.pos, nearest.pos)

        return None

    @staticmethod
    def _steer_toward(pos: np.ndarray, target: np.ndarray) -> np.ndarray:
        """Compute a normalized steering force toward a target."""
        diff = target - pos
        dist = np.linalg.norm(diff)
        if dist < 1e-6:
            return np.zeros(2, dtype=np.float64)
        return diff / dist
