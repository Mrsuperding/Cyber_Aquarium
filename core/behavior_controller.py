"""BehaviourController — decides what each fish is trying to do, and for how long.

The controller is a small state machine per fish. A behaviour stays active for a sampled
duration (so fish do not flip between behaviours from frame to frame) and is only interrupted
by things that matter: a threat (crowding → FLEE) or food (→ FORAGE). What each behaviour
means for the motion is up to the steering in fish_behavior.py; what it means for the body
is in motion.py (BEHAVIOUR_SWIM).

Behaviours
    CRUISE    swim a relaxed course between a few waypoints
    EXPLORE   head for a place further away, a little faster
    GLIDE     stop beating the tail and coast
    INSPECT   come almost to a standstill and look at something
    BURST     a short dart
    FORAGE    chase a pellet
    FLEE      escape from crowding
    RECOVER   slow back down to cruising after a dart, a chase or a flight

Each fish has its own random generator and its own rhythm multipliers, so no two fish share
a schedule.
"""

from __future__ import annotations

import math
from enum import Enum

import numpy as np


class Behavior(Enum):
    CRUISE = "cruise"
    EXPLORE = "explore"
    GLIDE = "glide"
    FORAGE = "forage"
    INSPECT = "inspect"
    BURST = "burst"
    FLEE = "flee"
    RECOVER = "recover"


# How long a behaviour lasts before another one is chosen (seconds, sampled uniformly).
DURATION = {
    Behavior.CRUISE: (4.0, 9.0),
    Behavior.EXPLORE: (3.5, 7.5),
    Behavior.GLIDE: (1.0, 2.6),       # small fish swim in bursts and often coast between them
    Behavior.FORAGE: (1.5, 4.0),       # re-evaluated whenever the target pellet disappears
    Behavior.INSPECT: (1.2, 3.6),
    Behavior.BURST: (0.35, 0.8),
    Behavior.FLEE: (1.0, 1.8),
    Behavior.RECOVER: (1.0, 2.2),
}

# What follows a finished behaviour: (behaviour, weight). The remainder continues the same one —
# except for transitional behaviours (burst, forage, flee, recover), which always end in
# `AFTER` below: a fish that has just darted must not keep "recovering" for half a minute.
NEXT = {
    Behavior.CRUISE: [(Behavior.GLIDE, 0.30), (Behavior.EXPLORE, 0.26), (Behavior.BURST, 0.07)],
    Behavior.EXPLORE: [(Behavior.GLIDE, 0.34), (Behavior.CRUISE, 0.50), (Behavior.BURST, 0.05)],
    Behavior.GLIDE: [(Behavior.CRUISE, 0.70), (Behavior.EXPLORE, 0.10), (Behavior.BURST, 0.05)],
    Behavior.INSPECT: [(Behavior.CRUISE, 0.55), (Behavior.EXPLORE, 0.25), (Behavior.BURST, 0.10)],
    Behavior.BURST: [(Behavior.RECOVER, 1.0)],
    Behavior.FORAGE: [(Behavior.RECOVER, 1.0)],
    Behavior.FLEE: [(Behavior.RECOVER, 1.0)],
    Behavior.RECOVER: [(Behavior.EXPLORE, 0.20)],
}
AFTER = {Behavior.BURST: Behavior.RECOVER, Behavior.FORAGE: Behavior.RECOVER, Behavior.FLEE: Behavior.RECOVER, Behavior.RECOVER: Behavior.CRUISE}


def start(fish, behavior: Behavior, duration: float | None = None) -> None:
    """Switch `fish` to `behavior` and sample how long it will last."""
    fish.behavior = behavior
    fish.behavior_age = 0.0
    lo, hi = DURATION[behavior]
    fish.behavior_timer = fish.rng.uniform(lo, hi) if duration is None else duration
    if behavior in (Behavior.GLIDE, Behavior.INSPECT):
        fish.behavior_timer *= fish.rhythm_pause


def pick_wander_target(fish, world_w: float, world_h: float, far: bool = False) -> None:
    """Choose the place the fish will swim to next.

    Targets are scattered around the fish's own preferred region (its depth band and home
    side of the tank), well away from the glass. Exploration picks a point that is far away,
    so the fish crosses some open water instead of circling.
    """
    prof = fish.motion
    heading_now = fish.heading
    for _ in range(10):
        x = fish.home_x * world_w + fish.rng.normal(0.0, 200.0)
        y = fish.preferred_depth * world_h + fish.rng.normal(0.0, 115.0)
        x = min(max(x, 90.0), world_w - 90.0)
        y = min(max(y, 70.0), world_h - 60.0)
        d = math.hypot(x - fish.pos[0], y - fish.pos[1])
        if d < 1e-6:
            continue
        off_course = abs((math.atan2(y - fish.pos[1], x - fish.pos[0]) - heading_now + math.pi) % (2.0 * math.pi) - math.pi)
        if far and d > 260.0:
            break                                                # exploring: go somewhere distant, any direction
        if not far and d > 120.0 and off_course < 2.0:           # cruising: ahead-ish of the fish (no pointless U-turns)
            break
    fish.wander_target = np.array([x, y])
    fish.wander_timer = fish.rng.uniform(5.0, 13.0) / (0.7 + 0.6 * prof.wander_strength)
    fish.arrival_radius = 46.0


def update_behavior(fish, world_w: float, world_h: float, food_in_tank: bool, dt: float) -> None:
    """Advance the state machine of one fish by `dt` seconds."""
    here = fish.behavior
    fish.behavior_age += dt
    if fish.wander_target is None:
        pick_wander_target(fish, world_w, world_h)

    # ── interrupts ──────────────────────────────────────────────────────────
    if fish.panic_timer > 0.0 and here is not Behavior.FLEE:
        start(fish, Behavior.FLEE, max(0.8, fish.panic_timer + 0.3))
        pick_wander_target(fish, world_w, world_h, far=True)
        fish.panic_timer = 0.0
        return
    if fish.target_food_id is not None and here not in (Behavior.FORAGE, Behavior.FLEE):
        start(fish, Behavior.FORAGE)
        return
    if here is Behavior.FORAGE and fish.target_food_id is None:
        # pellet eaten or gone: look around for another one, otherwise settle down
        if not food_in_tank or fish.hunger < 20.0:
            start(fish, Behavior.RECOVER)
            return

    # ── timed transitions ───────────────────────────────────────────────────
    fish.behavior_timer -= dt
    fish.wander_timer -= dt
    if fish.behavior_timer <= 0.0:
        options = list(NEXT[here])
        pause = fish.motion.pause_probability * 0.16 * fish.rhythm_pause       # ≈ chance per change for a pause
        if here in (Behavior.CRUISE, Behavior.EXPLORE, Behavior.GLIDE):
            options.append((Behavior.INSPECT, pause))
        remainder = max(0.0, 1.0 - sum(w for _, w in options))
        choice = options + [(AFTER.get(here, here), remainder)]          # the remainder: carry on (or, for a transitional state, what follows it)
        weights = np.array([w for _, w in choice], dtype=np.float64)
        nxt = choice[int(fish.rng.choice(len(choice), p=weights / weights.sum()))][0]
        start(fish, nxt)
        if nxt is Behavior.EXPLORE:
            pick_wander_target(fish, world_w, world_h, far=True)
        return

    # ── the course: a new waypoint now and then, with a varying rhythm ──────
    dx, dy = fish.wander_target - fish.pos
    if fish.wander_timer <= 0.0 or (dx * dx + dy * dy) < fish.arrival_radius ** 2:
        if here in (Behavior.GLIDE, Behavior.INSPECT, Behavior.BURST, Behavior.FLEE, Behavior.RECOVER):
            fish.wander_timer = 1.0                                     # keep the current course while not cruising
        else:
            pick_wander_target(fish, world_w, world_h)
            fish.wander_timer *= fish.rng.uniform(0.6, 1.4)
