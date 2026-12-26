"""Fish motion — per-species parameters and the swim-animation state.

Everything a renderer needs to draw a swimming fish is produced here, in the platform-
independent core, so that the pyglet window, the Canvas 2D page and the Three.js page all show
the *same* swimming. Nothing in this file knows about a display.

Layers (see docs/fish_motion.md):

    BehaviorController (core/behavior_controller.py)  what the fish wants to do next
    Motion model        (core/fish.py, Fish.apply_steering)  how heading and speed change
    Swim animation      (core/motion.py, update_swim)  how the body bends for that motion

Speeds are in world units per second (the ecosystem world is 960 × 600 units), angles in
radians. Distances between fish are in the same units.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, replace

import numpy as np

TAU = 2.0 * math.pi


@dataclass(frozen=True)
class MotionProfile:
    """How one species moves and swims. Speeds in world units / s, rates per second."""

    cruise_speed: float          # relaxed swimming
    burst_speed: float           # short maximum (fleeing, darting at food)
    acceleration: float          # speed gain, units / s²
    deceleration: float          # speed loss, units / s²
    max_turn_rate: float         # rad / s — a fish cannot turn faster than this
    max_turn_acceleration: float  # rad / s² — turning itself starts and stops gradually
    velocity_smoothing: float    # 1 / s — how quickly speed approaches its target
    swim_frequency: float        # tail beats / s at cruising speed
    tail_amplitude: float        # tail sweep as a fraction of the body length
    schooling_strength: float    # 0 = solitary … 1 = strong schooling
    wander_strength: float       # how much the course meanders (0 … 1+)
    pause_probability: float     # pauses (INSPECT) per minute of cruising
    turn_gain: float = 7.0       # heading error → wanted turn rate (1 / s)
    glide_speed: float = 0.35    # fraction of cruise_speed kept while gliding
    hover_speed: float = 5.0     # forward speed while inspecting something


# Tuned per species from how these fish actually behave:
#  • neon tetras and guppies are small, quick swimmers with a fast tail beat and a tight turn;
#  • angelfish and discus are tall, stiff-bodied and slow to turn;
#  • bettas swim deliberately with big fins; goldfish are steady all-rounders.
SPECIES_MOTION: dict[str, MotionProfile] = {
    "neon_tetra": MotionProfile(
        cruise_speed=58.0, burst_speed=175.0, acceleration=170.0, deceleration=110.0,
        max_turn_rate=4.6, max_turn_acceleration=13.0, velocity_smoothing=2.6,
        swim_frequency=4.8, tail_amplitude=0.075, schooling_strength=1.0, wander_strength=1.0, pause_probability=0.35),
    "guppy": MotionProfile(
        cruise_speed=52.0, burst_speed=168.0, acceleration=150.0, deceleration=125.0,
        max_turn_rate=4.3, max_turn_acceleration=12.0, velocity_smoothing=3.0,
        swim_frequency=5.2, tail_amplitude=0.085, schooling_strength=0.55, wander_strength=1.35, pause_probability=0.9),
    "angelfish": MotionProfile(
        cruise_speed=38.0, burst_speed=112.0, acceleration=75.0, deceleration=55.0,
        max_turn_rate=1.9, max_turn_acceleration=4.5, velocity_smoothing=1.8,
        swim_frequency=2.4, tail_amplitude=0.05, schooling_strength=0.15, wander_strength=0.8, pause_probability=1.8),
    "betta": MotionProfile(
        cruise_speed=31.0, burst_speed=96.0, acceleration=60.0, deceleration=60.0,
        max_turn_rate=3.3, max_turn_acceleration=7.0, velocity_smoothing=1.6,
        swim_frequency=3.2, tail_amplitude=0.07, schooling_strength=0.10, wander_strength=0.7, pause_probability=2.4),
    "discus": MotionProfile(
        cruise_speed=36.0, burst_speed=104.0, acceleration=62.0, deceleration=52.0,
        max_turn_rate=1.8, max_turn_acceleration=4.0, velocity_smoothing=1.7,
        swim_frequency=2.6, tail_amplitude=0.05, schooling_strength=0.45, wander_strength=0.7, pause_probability=1.2),
    "goldfish": MotionProfile(
        cruise_speed=40.0, burst_speed=122.0, acceleration=78.0, deceleration=62.0,
        max_turn_rate=2.4, max_turn_acceleration=5.5, velocity_smoothing=2.0,
        swim_frequency=3.0, tail_amplitude=0.065, schooling_strength=0.40, wander_strength=0.8, pause_probability=1.0),
}
DEFAULT_PROFILE = SPECIES_MOTION["neon_tetra"]


def motion_profile(species: str) -> MotionProfile:
    return SPECIES_MOTION.get(species, DEFAULT_PROFILE)


def profile_with(profile: MotionProfile, **changes) -> MotionProfile:
    """A copy of a profile with some values changed (used for per-fish variety and tests)."""
    return replace(profile, **changes)


def wrap_angle(a: float) -> float:
    """Map an angle to (−π, π]."""
    return (a + math.pi) % TAU - math.pi


# How the behaviour shapes the swimming: tail amplitude multiplier and what counts as "gliding".
BEHAVIOUR_SWIM = {
    "cruise":   {"amp": 1.00, "glide": False},
    "explore":  {"amp": 1.10, "glide": False},
    "glide":    {"amp": 0.45, "glide": True},
    "forage":   {"amp": 1.25, "glide": False},
    "inspect":  {"amp": 0.30, "glide": True},
    "burst":    {"amp": 1.35, "glide": False},
    "flee":     {"amp": 1.40, "glide": False},
    "recover":  {"amp": 0.90, "glide": False},
}


def body_wave_offset(u: float, phase: float, tail_amplitude: float, length: float, bend: float = 0.0,
                     head: float = 0.22, k: float = 4.2) -> float:
    """Sideways offset of the body at `u` (0 = snout … 1 = peduncle) for a renderer, in the same
    units as `length` (the snout → peduncle length):

        y(u, t) = A(u) · sin(phase − k·u) + bend · (length · 0.45) · u²
        A(u)  = tail_amplitude · length · (head + (1 − head) · u^1.6)

    The head sways only `head` of the tail's amplitude, the amplitude grows towards the tail, the
    wave travels backwards (the −k·u term) and a turn curls the body into the bend. Renderers
    continue it past the peduncle for the tail fin (larger, and lagging a little more).
    """
    a = tail_amplitude * length * (head + (1.0 - head) * u ** 1.6)
    return a * math.sin(phase - k * u) + bend * length * 0.45 * u * u


def update_swim(fish, dt: float) -> None:
    """Advance the swim-animation state of `fish` for one step.

    The animation follows from motion and behaviour, never the other way round:
      • the tail beats faster and wider as the fish swims faster (and darts when it bursts),
      • while gliding or hovering the tail nearly stops and the pectorals do the work,
      • the phase always advances, so the wave never jumps.
    Renderers read: swim_phase, swim_frequency, tail_amplitude, body_wave_amplitude, fin_phase,
    glide_factor, animation_blend, turn_bend.
    """
    prof = fish.motion
    shape = BEHAVIOUR_SWIM.get(fish.behavior.value, BEHAVIOUR_SWIM["cruise"])
    speed_ratio = fish.current_speed / max(prof.cruise_speed, 1e-6)     # 1 at cruising speed, ≈ 3 at full burst
    freq = prof.swim_frequency * (0.35 + 0.65 * min(speed_ratio, 3.2) ** 0.6) * fish.rhythm_freq   # faster swim → faster beat
    if fish.behavior.value == "inspect":
        freq = prof.swim_frequency * 0.30                               # slow sculling in place
    elif fish.behavior.value == "glide":
        freq *= 0.65                                                    # coast with a lazy beat
    fish.swim_frequency += (freq - fish.swim_frequency) * min(1.0, dt * 3.0)
    fish.swim_phase += TAU * fish.swim_frequency * dt                  # never reset: the wave must stay continuous

    active = math.sqrt(min(1.0, fish.current_speed / (0.5 * prof.cruise_speed)))   # the body already works below cruising speed

    amp = prof.tail_amplitude * (0.28 + 0.72 * active) * shape["amp"] * fish.rhythm_amp
    fish.tail_amplitude += (amp - fish.tail_amplitude) * min(1.0, dt * 4.0)
    fish.body_wave_amplitude = fish.tail_amplitude * 0.55
    fish.fin_phase = (fish.fin_phase + TAU * (0.9 + 2.0 * active) * dt) % TAU          # pectorals: an independent, slower rhythm

    glide_target = 1.0 if (shape["glide"] or active < 0.22) else 0.0
    fish.glide_factor += (glide_target - fish.glide_factor) * min(1.0, dt * 1.8)
    fish.animation_blend += (active - fish.animation_blend) * min(1.0, dt * 2.5)
    fish.turn_bend += (max(-1.0, min(1.0, fish.angular_velocity / prof.max_turn_rate)) - fish.turn_bend) * min(1.0, dt * 5.0)
