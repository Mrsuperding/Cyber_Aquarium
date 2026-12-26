"""Steering — turns what a fish wants (its behaviour) into where it wants to go.

The BehaviourController (core/behavior_controller.py) decides the current behaviour. This
module then computes, for every fish, the heading and speed it *wants* this step:

    wanted direction  =  waypoint  +  neighbours (Boids)  +  home depth
                         +  walls  +  corners  +  (food | escape)
    wanted speed      =  depends on the behaviour (cruise, glide, hover, burst …)

The fish itself (core/fish.py → apply_steering) turns towards that heading at a limited
rate with inertia and changes speed smoothly — so nothing here needs to know about forces.

Boids (core/boids.py) is unchanged in substance: separation always applies, while alignment
and cohesion are scaled by the species' schooling strength, the current behaviour and a slow
"formation" rhythm. Schooling fish therefore loosely follow each other instead of moving as
one block, and solitary species mostly ignore each other.
"""

from __future__ import annotations

import math

import numpy as np

from .boids import BoidsParams, compute_boids_directions
from .collision import boundary_force
from .behavior_controller import Behavior
from .fish import Fish, FishState
from .food import Food
from .motion import wrap_angle

# How strongly the neighbours matter in each behaviour (× species schooling strength).
BEHAVIOUR_SCHOOL = {
    Behavior.CRUISE: 1.0, Behavior.EXPLORE: 0.6, Behavior.GLIDE: 0.55, Behavior.INSPECT: 0.2,
    Behavior.FORAGE: 0.10, Behavior.BURST: 0.45, Behavior.FLEE: 0.05, Behavior.RECOVER: 0.8,
}
# Relative speed wanted in each behaviour (× cruise speed; × burst speed for burst / flee).
BEHAVIOUR_SPEED = {
    Behavior.CRUISE: ("cruise", 1.0), Behavior.EXPLORE: ("cruise", 1.15), Behavior.RECOVER: ("cruise", 0.75),
    Behavior.INSPECT: ("hover", 1.0), Behavior.BURST: ("burst", 0.85), Behavior.FLEE: ("burst", 1.0),
    Behavior.GLIDE: ("glide", 1.0), Behavior.FORAGE: ("cruise", 1.25),
}
# Amplitude of the slow meander in each behaviour (× species wander strength).
BEHAVIOUR_WANDER = {
    Behavior.CRUISE: 1.0, Behavior.EXPLORE: 1.0, Behavior.GLIDE: 0.5, Behavior.RECOVER: 0.6,
    Behavior.INSPECT: 0.3, Behavior.FORAGE: 0.2, Behavior.BURST: 0.0, Behavior.FLEE: 0.0,
}
# Share of its maximum turn rate a fish uses in each behaviour. A cruising fish bends into a
# wide arc over a second or two; only chasing and escaping use the full rate.
BEHAVIOUR_TURN = {
    Behavior.CRUISE: 0.36, Behavior.EXPLORE: 0.45, Behavior.GLIDE: 0.30, Behavior.INSPECT: 0.35,
    Behavior.RECOVER: 0.50, Behavior.FORAGE: 1.0, Behavior.BURST: 1.0, Behavior.FLEE: 1.0,
}


class BehaviorEngine:
    """Computes the wanted heading and speed for all fish each tick."""

    def __init__(self, world_w: float, world_h: float):
        self.world_w = world_w
        self.world_h = world_h
        self.boids_params = BoidsParams()
        # How much the three Boids rules may turn the wanted course (see boids.compute_boids_directions).
        self.separation_weight = 1.6   # grows quickly only when another fish is very close
        self.alignment_weight = 0.75   # × schooling strength: course follows the neighbours' mean heading
        self.cohesion_weight = 0.40    # × schooling strength: drift towards the neighbours' centre
        self.waypoint_weight = 1.0     # the fish's own destination
        self.max_social_bend = 0.9     # rad: the most the neighbours may turn the course (≈ 50°)
        self.home_weight = 0.12          # gentle pull towards preferred depth band / region
        self.corner_avoid_weight = 0.35
        self.corner_radius = 130.0
        self.boundary_margin = 90.0
        self.boundary_weight = 9.0   # × (closeness)²: ≈ 3.6 halfway into the margin, 9 at the glass
        self.drive_weight = 6.0          # food or escape outranks everything else
        self.time = 0.0

    # ── the whole tank, one tick ──────────────────────────────────────────────
    def compute_steering(self, fish_list: list[Fish], food_list: list[Food], dt: float = 0.0):
        """Return (headings, speeds, turn_shares): where every fish wants to go this tick, and
        how much of its turning ability it may use for it (see BEHAVIOUR_TURN)."""
        n = len(fish_list)
        self.time += dt
        if n == 0:
            return np.zeros(0), np.zeros(0), np.zeros(0)
        positions = np.array([f.pos for f in fish_list])
        velocities = np.array([f.vel for f in fish_list])

        # Neighbours: schooling strength per fish (species × behaviour × slow formation rhythm).
        school = np.ones(n)
        for i, fish in enumerate(fish_list):
            formation = 0.75 + 0.25 * math.sin(self.time * 0.045 + fish.id * 2.39 + fish.rhythm_pause)
            school[i] = fish.motion.schooling_strength * BEHAVIOUR_SCHOOL[fish.behavior] * formation
        neighbours_sep, neighbours_align, neighbours_cohesion = compute_boids_directions(positions, velocities, self.boids_params, school=school)

        headings = np.zeros(n)
        speeds = np.zeros(n)
        for i, fish in enumerate(fish_list):
            # Notice food: a hungry fish that is not busy escaping looks for a pellet within
            # sensing range; once it has a target the behaviour controller switches it to FORAGE.
            if food_list and fish.behavior not in (Behavior.FORAGE, Behavior.FLEE) and fish.hunger > 20.0:
                self._seek_food(fish, food_list)
            headings[i], speeds[i] = self._wants(fish, neighbours_sep[i], neighbours_align[i], neighbours_cohesion[i], dt, food_list)
        turns = np.array([BEHAVIOUR_TURN.get(fish.behavior, 0.5) for fish in fish_list], dtype=np.float64)
        return headings, speeds, turns

    def compute_forces(self, fish_list: list[Fish], food_list: list[Fish], dt: float = 0.0) -> np.ndarray:
        """Compatibility entry point: the wanted heading and speed as a desired velocity (N, 2)."""
        headings, speeds, _turns = self.compute_steering(fish_list, food_list, dt)
        return np.stack([np.cos(headings) * speeds, np.sin(headings) * speeds], axis=1)

    # ── one fish ─────────────────────────────────────────────────────────────
    def _wants(self, fish: Fish, separation: np.ndarray, alignment: np.ndarray, cohesion: np.ndarray, dt: float, food_list: list[Food]):
        prof, behavior = fish.motion, fish.behavior
        wx, wy = fish.wander_target if fish.wander_target is not None else (self.world_w * 0.5, self.world_h * 0.5)
        # ── the fish's own course, bent a little towards its neighbours ──────────────
        # Adding the neighbours' pull to the course as vectors would let the two cancel out,
        # and the wanted direction would then flip between them (fish chasing each other's
        # course). Instead the neighbours may *bend* the course by a limited angle: calm and
        # continuous, still a school. Separation, walls, food and escape are added on top.
        waypoint = np.array([wx - fish.pos[0], wy - fish.pos[1]])
        d = np.linalg.norm(waypoint)
        course_dir = waypoint / d if d > 1e-6 else np.array([math.cos(fish.heading), math.sin(fish.heading)])
        home = np.array([fish.home_x * self.world_w - fish.pos[0], fish.preferred_depth * self.world_h - fish.pos[1]])
        course_dir = course_dir + np.clip(home / 220.0, -1.0, 1.0) * self.home_weight
        course = math.atan2(course_dir[1], course_dir[0])
        social = alignment * self.alignment_weight + cohesion * self.cohesion_weight
        social_strength = min(1.0, float(np.linalg.norm(social)))
        if social_strength > 1e-6:
            bend = wrap_angle(math.atan2(social[1], social[0]) - course)
            course += max(-self.max_social_bend, min(self.max_social_bend, bend)) * social_strength
        purpose = 1.0 if behavior in (Behavior.CRUISE, Behavior.EXPLORE) else 0.35 if behavior is Behavior.GLIDE else 0.12
        wanted = np.array([math.cos(course), math.sin(course)]) * self.waypoint_weight * prof.wander_strength * purpose
        # neighbours: separation always counts (it grows quickly only when another fish is very close)
        wanted += separation * self.separation_weight
        # corners
        for cx, cy in ((0, 0), (self.world_w, 0), (0, self.world_h), (self.world_w, self.world_h)):
            away = np.array([fish.pos[0] - cx, fish.pos[1] - cy])
            dist = np.linalg.norm(away)
            if 1e-6 < dist < self.corner_radius:
                wanted += away / dist * (1.0 - dist / self.corner_radius) * self.corner_avoid_weight
        # walls: the closer, the more the wanted course bends into open water (strong long
        # before the glass, so fish turn away in a wide arc instead of touching it)
        wall = boundary_force(fish.pos, self.world_w, self.world_h, self.boundary_margin, 1.0)
        wanted += wall * np.linalg.norm(wall) * self.boundary_weight

        # the strong drives
        kind, scale = BEHAVIOUR_SPEED[behavior]
        if behavior is Behavior.FORAGE:
            food_dir = self._seek_food(fish, food_list)
            if food_dir is not None:
                wanted += food_dir * self.drive_weight
            kind, scale = ("cruise", 1.25)
            if fish.target_food_id is not None and self._distance_to_target(fish, food_list) < 90.0:
                kind, scale = ("burst", 0.75)                       # the final dart at the pellet
        elif behavior is Behavior.FLEE:
            origin = getattr(fish, "flee_from", None)
            if origin is not None:
                away = fish.pos - np.asarray(origin, dtype=np.float64)
                if np.linalg.norm(away) > 1e-6:
                    away = away / np.linalg.norm(away)
                    wanted += away * self.drive_weight
                    side = np.array([-away[1], away[0]]) * (1.0 if fish.id % 2 else -1.0)
                    wanted += side * 0.8                          # a sidestep makes the flight an escape arc
        elif behavior is Behavior.BURST:
            wanted += np.array([math.cos(fish.target_heading), math.sin(fish.target_heading)]) * 3.0

        if kind == "cruise":
            speed = prof.cruise_speed * scale * fish.rhythm_cruise
        elif kind == "burst":
            speed = min(prof.burst_speed * scale, fish.max_speed)
        elif kind == "glide":
            speed = prof.cruise_speed * prof.glide_speed * fish.rhythm_cruise
        else:
            speed = prof.hover_speed
        if np.linalg.norm(wall) > 0.0:
            speed = min(speed, prof.cruise_speed)                   # slow down while turning away from the glass

        norm = np.linalg.norm(wanted)
        heading = math.atan2(wanted[1], wanted[0]) if norm > 1e-6 else fish.heading
        # slow meander: a sum of three slow sines, different for every fish — never frame noise
        meander = prof.wander_strength * BEHAVIOUR_WANDER[behavior] * (
            0.09 * math.sin(self.time * 0.21 + fish.rhythm_amp * 31.0 + fish.id * 1.7)
            + 0.06 * math.sin(self.time * 0.095 + fish.rhythm_pause * 17.0 + fish.id * 0.9)
            + 0.04 * math.sin(self.time * 0.37 + fish.id * 2.3))
        return heading + meander, speed

    @staticmethod
    def _distance_to_target(fish: Fish, food_list: list[Food]) -> float:
        for food in food_list:
            if food.id == fish.target_food_id:
                return float(np.linalg.norm(food.pos - fish.pos))
        return float("inf")

    def _seek_food(self, fish: Fish, food_list: list[Food]) -> np.ndarray | None:
        """Direction to the pellet the fish is going for (keeping a target once chosen)."""
        target = None
        for food in food_list:
            if food.id == fish.target_food_id and not food.eaten:
                target = food
        if target is None:
            fish.target_food_id = None                            # the pellet is gone
            # notice the nearest pellet within sensing range (hungry fish notice further)
            if not (fish.hunger > 20.0 or fish.state in (FishState.HUNGRY, FishState.NORMAL)):
                return None
            sense = 210.0 if fish.hunger > 60 else 130.0
            best, best_d = None, sense
            for food in food_list:
                if food.eaten:
                    continue
                d = float(np.linalg.norm(food.pos - fish.pos))
                if d < best_d:
                    best, best_d = food, d
            target = best
            if target is not None:
                fish.target_food_id = target.id
        if target is None:
            return None
        diff = target.pos - fish.pos
        d = np.linalg.norm(diff)
        return diff / d if d > 1e-6 else None
