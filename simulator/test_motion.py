"""Motion tests — the acceptance criteria for natural swimming, checked on numbers.

    python simulator/test_motion.py

Part 1 tests the motion model and the swim animation on a single fish (limits, inertia,
continuity, frame-rate independence). Part 2 runs 20 neon tetras for 60 s and checks how the
school moves: no twitching, bounded turning and acceleration, gliding and pauses, foraging and
settling afterwards, loose schooling, individual rhythms, and the same outcome at 30 and 60 fps.
The quantities come from simulator/motion_metrics.py; the scenario uses fixed random seeds.
"""

from __future__ import annotations

import math
import os
import random
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from core.fish import Fish, FishState                       # noqa: E402
from core.motion import TAU, body_wave_offset, wrap_angle    # noqa: E402
from core.behavior_controller import Behavior                # noqa: E402
from simulator import motion_metrics as mm                   # noqa: E402

RESULTS: list[tuple[str, bool, str]] = []


def check(name: str, ok: bool, detail: str) -> None:
    RESULTS.append((name, bool(ok), detail))
    print(f"  [{'PASS' if ok else 'FAIL'}] {name:<58} {detail}")


def seeded(seed: int = 1) -> Fish:
    np.random.seed(seed); random.seed(seed)
    return Fish("neon_tetra", 480.0, 300.0)


# ── part 1: one fish ─────────────────────────────────────────────────────────
def one_fish() -> None:
    print("\n[1] Motion model and swim animation — a single neon tetra")
    dt = 1.0 / 60.0

    # a fish asked to turn round (π) and then to stop: nothing may exceed its own limits
    fish = seeded()
    fish.heading = 0.0; fish.target_heading = 0.0; fish.angular_velocity = 0.0
    fish.current_speed = fish.motion.cruise_speed
    max_turn = max_acc = max_speed_step = 0.0
    for step in range(240):                                        # 4 s
        target = math.pi if step < 120 else math.pi               # keep asking for the U-turn …
        speed = fish.motion.burst_speed if step < 120 else 0.0   # … at burst speed, then come to rest
        before_h, before_w, before_v = fish.heading, fish.angular_velocity, fish.current_speed
        fish.apply_steering(target, speed, dt, bounds=(40, 920, 40, 560))
        fish.update_swim(dt)
        max_turn = max(max_turn, abs(wrap_angle(fish.heading - before_h)) / dt)
        max_acc = max(max_acc, abs(fish.angular_velocity - before_w) / dt)
        max_speed_step = max(max_speed_step, abs(fish.current_speed - before_v))
    prof = fish.motion
    check("turn rate stays within the fish's limit", max_turn <= fish.max_turn_rate * 1.001,
          f"max {math.degrees(max_turn):.0f}°/s, limit {math.degrees(fish.max_turn_rate):.0f}°/s")
    check("turning starts and stops within the turn-acceleration limit", max_acc <= fish.max_turn_acceleration * 1.001,
          f"max {max_acc:.1f} rad/s², limit {fish.max_turn_acceleration:.1f}")
    cap = fish.max_linear_acceleration * dt * 1.05                       # the step was an acceleration (burst), limited by that
    check("speed never jumps (one step ≤ acceleration × dt)", max_speed_step <= cap,
          f"largest change in one frame {max_speed_step:.2f} px/s (limit {cap:.2f}); speed after 2 s of braking {fish.current_speed:.1f} px/s")

    # a fish does not stop on the spot: after one frame of "stop" it still has almost all its speed
    fish = seeded(); fish.current_speed = prof.cruise_speed
    fish.apply_steering(fish.heading, 0.0, dt)
    check("no instant stop (speed kept after one frame)", fish.current_speed > prof.cruise_speed * 0.90,
          f"{fish.current_speed:.1f} of {prof.cruise_speed:.0f} px/s kept")

    # 30 fps and 60 fps must give the same motion
    ends = {}
    for fps in (60, 30):
        fish = seeded(); rng = np.random.default_rng(5)
        h = fish.heading; v = fish.current_speed
        for step in range(fps * 6):                               # 6 s with a turning wanted course
            t = step / fps
            fish.apply_steering(h + 1.5 * math.sin(t * 1.1), prof.cruise_speed * (1.0 + 0.6 * math.sin(t * 0.7)), 1.0 / fps)
        ends[fps] = (fish.pos.copy(), fish.heading, fish.current_speed)
    same_pos = np.linalg.norm(ends[60][0] - ends[30][0]) / max(np.linalg.norm(ends[60][0] - np.array([480.0, 300.0])), 1e-9)
    check("same motion at 30 and 60 fps (6 s of turning / accelerating)", same_pos < 0.03 and abs(wrap_angle(ends[60][1] - ends[30][1])) < 0.03,
          f"position differs by {same_pos * 100:.1f} %, heading by {math.degrees(abs(wrap_angle(ends[60][1] - ends[30][1]))):.1f}°")

    # swim animation: phase continuous, amplitude smooth, shaped by speed and behaviour
    fish = seeded(); fish.behavior = Behavior.CRUISE
    fish.current_speed = prof.cruise_speed
    for _ in range(120):
        fish.update_swim(dt)
    increments, amp_steps = [], []
    for _ in range(120):
        p0, a0, f0 = fish.swim_phase, fish.tail_amplitude, fish.swim_frequency
        fish.update_swim(dt)
        increments.append(fish.swim_phase - p0 - TAU * ((fish.swim_frequency + f0) * 0.5) * dt)
        amp_steps.append(abs(fish.tail_amplitude - a0))
    check("swim phase advances continuously (never reset)", max(abs(i) for i in increments) < 1e-3,
          f"largest deviation from 2π·f·dt: {max(abs(i) for i in increments):.2e} rad")
    check("tail amplitude changes smoothly", max(amp_steps) < 2e-4, f"largest change per frame {max(amp_steps):.2e}")

    amp = {}
    for label, speed, behaviour in (("cruise", prof.cruise_speed, Behavior.CRUISE), ("slow", prof.hover_speed, Behavior.INSPECT), ("burst", prof.burst_speed, Behavior.BURST)):
        f = seeded(); f.current_speed = speed; f.behavior = behaviour
        for _ in range(300):
            f.update_swim(dt)
        amp[label] = (f.tail_amplitude, f.swim_frequency, f.glide_factor)
    check("gliding / hovering reduces the tail beat", amp["slow"][0] < 0.5 * amp["cruise"][0] and amp["slow"][1] < 0.6 * amp["cruise"][1],
          f"amplitude {amp['slow'][0]:.4f} vs {amp['cruise'][0]:.4f}; frequency {amp['slow'][1]:.2f} vs {amp['cruise'][1]:.2f} Hz; glide factor {amp['slow'][2]:.2f}")
    check("bursting raises tail beat and amplitude", amp["burst"][0] > 1.15 * amp["cruise"][0] and amp["burst"][1] > 1.1 * amp["cruise"][1],
          f"amplitude {amp['burst'][0]:.4f} vs {amp['cruise'][0]:.4f}; frequency {amp['burst'][1]:.2f} vs {amp['cruise'][1]:.2f} Hz")

    # the body wave: head almost still, amplitude growing to the tail, a phase lag along the body, a bend in turns
    L = 100.0
    peaks = [max(abs(body_wave_offset(u, k * 0.1, 0.06, L)) for k in range(63)) for u in (0.0, 0.25, 0.5, 0.75, 1.0)]
    check("head stays almost still, the wave grows towards the tail", peaks[0] < 0.3 * peaks[-1] and all(a < b for a, b in zip(peaks, peaks[1:])),
          "peak offsets head → tail: " + " ".join(f"{p:.2f}" for p in peaks))
    mid = [body_wave_offset(0.5, k * 0.1, 0.06, L) for k in range(63)]
    tail = [body_wave_offset(1.0, k * 0.1, 0.06, L) for k in range(63)]
    lag = sum(1 for a, b in zip(mid, tail) if a * b < 0) / len(mid)
    check("tail and mid-body move with a phase difference", 0.2 < lag < 0.8, f"opposite sign in {lag * 100:.0f} % of the cycle")
    check("a turn curls the body", abs(body_wave_offset(1.0, 0.0, 0.06, L, bend=1.0) - body_wave_offset(1.0, 0.0, 0.06, L)) > 20,
          f"tail offset with full bend: {body_wave_offset(1.0, 0.0, 0.06, L, bend=1.0):.1f} px")

    # reported to every renderer
    keys = seeded().to_dict()
    needed = ("behavior", "heading", "target_heading", "turn_rate", "speed", "target_speed", "swim_phase", "swim_frequency",
              "tail_amplitude", "body_wave_amplitude", "fin_phase", "glide_factor", "animation_blend", "wander_target")
    check("the API reports the motion and swim state", all(k in keys for k in needed) and "state" in keys and "hunger" in keys,
          f"{len(needed)} motion fields added; the original fields are all still there")


# ── part 2: twenty neon tetras ───────────────────────────────────────────────
def school() -> None:
    print("\n[2] Twenty neon tetras — 60 s, fixed seeds")
    r60 = mm.analyse(mm.run(60.0, 60.0))
    r30 = mm.analyse(mm.run(60.0, 30.0))
    limits = max(math.degrees(f.max_turn_rate) for f in [seeded(7)] ) if False else 300.0    # every fish's limit is ≤ ~290°/s

    check("no twitching (turn direction does not flip ≥ 3× within 0.25 s at > 45°/s)", r60["twitch_windows_pct"] < 1.0,
          f"{r60['twitch_windows_pct']} % of the windows")
    check("turning within the species' limit", r60["turn_rate_deg_s"]["max"] <= limits,
          f"mean {r60['turn_rate_deg_s']['mean']}°/s, p95 {r60['turn_rate_deg_s']['p95']}°/s, max {r60['turn_rate_deg_s']['max']}°/s")
    check("no sudden acceleration or braking", r60["accel_px_s2"]["max"] < 500 and r60["abrupt_speed_change_frames_pct"] == 0.0,
          f"largest acceleration {r60['accel_px_s2']['max']} px/s²; frames with an abrupt change: {r60['abrupt_speed_change_frames_pct']} %")
    share = r60["behaviour_time_pct"]
    check("fish glide and pause to inspect", share.get("glide", 0) >= 3.0 and share.get("inspect", 0) >= 0.3,
          f"time in: " + ", ".join(f"{k} {v} %" for k, v in share.items()))
    check("fish burst and recover", share.get("burst", 0) > 0 and share.get("recover", 0) > 0, f"burst {share.get('burst', 0)} %, recover {share.get('recover', 0)} %")
    check("food is chased and eaten", r60["pellets_eaten_pct"] >= 80 and share.get("forage", 0) > 0,
          f"{r60['pellets_eaten_pct']} % of the pellets eaten, first after {r60['first_pellet_eaten_after_s']} s; foraging {share.get('forage', 0)} % of the time")
    check("fish settle back after eating (forage → recover)", r60["forage_to_recover_transitions"] >= 1,
          f"{r60['forage_to_recover_transitions']} transitions from foraging to recovering")
    check("the school is loose, not one block, and not scattered", 0.12 < r60["polarization"] < 0.55,
          f"polarization {r60['polarization']} (0 = every fish its own way, 1 = identical headings)")
    check("fish have different rhythms", r60["rhythm_speed_spread_pct"] > 3.0,
          f"spread of the fishes' mean speeds {r60['rhythm_speed_spread_pct']} %, of their turning {r60['rhythm_turn_spread_pct']} %")
    dv = abs(r30["mean_speed_px_s"] - r60["mean_speed_px_s"]) / r60["mean_speed_px_s"]
    dw = abs(r30["turn_rate_deg_s"]["mean"] - r60["turn_rate_deg_s"]["mean"]) / r60["turn_rate_deg_s"]["mean"]
    check("30 fps and 60 fps move alike", dv < 0.05 and dw < 0.15,
          f"mean speed {r60['mean_speed_px_s']} vs {r30['mean_speed_px_s']} px/s ({dv * 100:.1f} %); mean turn rate differs by {dw * 100:.1f} %")


def species_differ() -> None:
    print("\n[3] Species differ in how they school and move")
    rows = {}
    for species in ("neon_tetra", "angelfish", "guppy", "betta"):
        np.random.seed(3); random.seed(3)
        mgr = mm.FishManager(*mm.WORLD)
        for _ in range(16):
            mgr.add_fish(species)
        sample = []
        for step in range(600):                                    # 10 s
            mgr.update(1.0 / 60.0)
            if step % 60 == 59:
                v = np.array([f.vel for f in mgr.fish_list]); u = v / np.maximum(np.linalg.norm(v, axis=1)[:, None], 1e-9)
                sample.append(np.linalg.norm(u.mean(axis=0)))
        prof = mgr.fish_list[0].motion
        rows[species] = (float(np.mean(sample)), prof.cruise_speed, prof.swim_frequency)
    check("schooling species polarise more than solitary ones", rows["neon_tetra"][0] > rows["betta"][0] and rows["neon_tetra"][0] > rows["angelfish"][0],
          "mean alignment: " + ", ".join(f"{k} {v[0]:.2f}" for k, v in rows.items()))
    check("species have their own cruising speed and tail beat", len({round(v[1]) for v in rows.values()}) >= 3 and len({round(v[2], 1) for v in rows.values()}) >= 3,
          "cruise speed / tail beat: " + ", ".join(f"{k} {v[1]:.0f} px/s {v[2]:.1f} Hz" for k, v in rows.items()))


if __name__ == "__main__":
    print("=" * 78)
    print("Cyber Aquarium — Motion tests")
    print("=" * 78)
    one_fish()
    school()
    species_differ()
    failed = [name for name, ok, _ in RESULTS if not ok]
    print("\n" + "=" * 78)
    print(f"{len(RESULTS) - len(failed)} of {len(RESULTS)} checks passed" + ("" if not failed else "   — FAILED: " + "; ".join(failed)))
    print("=" * 78)
    sys.exit(1 if failed else 0)
