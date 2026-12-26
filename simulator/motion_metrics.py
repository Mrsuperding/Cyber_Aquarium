"""Measure how fish move — works on any version of the ecosystem (only reads public fields).

Runs a fixed scenario (20 neon tetras, food dropped at known times, fixed random seeds) and
reports quantities that say whether the swimming looks natural:

  heading rate      how fast fish turn (mean / p95 / max, degrees per second)
  wobble            share of quarter-second windows in which the turn direction flips ≥ 3 times
                    (a fish twitching left-right instead of turning smoothly)
  speed change      acceleration per frame (p99 / max) and frames with an abrupt change
  turn radius       median of  speed / |turn rate|  (pixels)
  polarization      0 = fish swim every which way, 1 = the whole tank moves as one block
  slow / stopped    share of time below 40 % / 10 % of the fish's own median speed
  feeding           time until the first pellet is eaten and share of pellets eaten
  rhythm spread     how much the mean speed differs between fish (0 = all fish identical)

Usage:
    python simulator/motion_metrics.py                 # 60 s at 60 fps
    python simulator/motion_metrics.py --fps 30
    python simulator/motion_metrics.py --json
"""
from __future__ import annotations

import argparse
import json
import math
import os
import random
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from core.fish_manager import FishManager  # noqa: E402

WORLD = (960, 600)
SPECIES = "neon_tetra"
COUNT = 20
FEED_TIMES = (10.0, 40.0)           # seconds
FEED_AT = (480.0, None)             # x position of the drop (None = random)


def run(seconds: float, fps: float, seed: int = 7):
    np.random.seed(seed)
    random.seed(seed)
    mgr = FishManager(*WORLD)
    for _ in range(COUNT):
        mgr.add_fish(SPECIES)
    dt, steps = 1.0 / fps, int(seconds * fps)
    n = len(mgr.fish_list)
    pos = np.zeros((steps + 1, n, 2)); vel = np.zeros((steps + 1, n, 2)); heading = np.zeros((steps + 1, n))
    has_target = np.zeros((steps + 1, n), dtype=bool)
    behaviour = {}                               # behaviour name → (steps + 1, n) bool, when the core reports it
    fed_at, eaten_times, forage_recover = [], [], 0
    prev_behaviour = [None] * n
    for s in range(steps + 1):
        t = s * dt
        for k, ft in enumerate(FEED_TIMES):
            if abs(t - ft) < dt / 2:
                mgr.feed(amount=10, x=FEED_AT[k])
                fed_at.append((t, 10))
        food_before = {f.id for f in mgr.food_list}
        for i, f in enumerate(mgr.fish_list):
            pos[s, i] = f.pos; vel[s, i] = f.vel; heading[s, i] = math.atan2(f.vel[1], f.vel[0])
            has_target[s, i] = f.target_food_id is not None
            b = getattr(f, "behavior", None)
            if b is not None:
                name = b.value
                flag = behaviour.setdefault(name, np.zeros((steps + 1, n), dtype=bool))
                flag[s, i] = True
                if prev_behaviour[i] == "forage" and name == "recover":
                    forage_recover += 1
                prev_behaviour[i] = name
        if s == steps:
            break
        mgr.update(dt)
        gone = food_before - {f.id for f in mgr.food_list}
        for _ in gone:
            eaten_times.append(t)
    return dict(dt=dt, fps=fps, pos=pos, vel=vel, heading=heading, has_target=has_target, fed_at=fed_at, eaten_times=eaten_times,
                behaviour=behaviour, forage_to_recover=forage_recover)


def analyse(run):
    dt, heading, vel = run["dt"], run["heading"], run["vel"]
    dtheta = (np.diff(heading, axis=0) + np.pi) % (2 * np.pi) - np.pi
    omega = dtheta / dt                                      # rad/s, per frame
    speed = np.linalg.norm(vel, axis=2)
    dspeed = np.abs(np.diff(speed, axis=0))

    # wobble: the turn direction flips ≥ 3 times inside one 0.25 s window. Counted properly only
    # for turns of at least 45°/s (`strong`): smaller back-and-forth is the normal fine steering.
    win = max(1, int(round(0.25 / dt)))
    strong = np.where(np.abs(omega) >= math.radians(45.0), np.sign(omega), 0.0)
    flips_strong = np.zeros(heading.shape[1:]); flips_any = np.zeros(heading.shape[1:]); windows = 0
    for s in range(0, dtheta.shape[0] - win, win):
        for arr, acc in ((strong, flips_strong), (np.sign(omega), flips_any)):
            sign = arr[s:s + win]
            sign = np.where(sign == 0, 0, np.sign(sign))
            acc += (np.diff(sign, axis=0) != 0).sum(axis=0)
        windows += 1
    flips_strong /= max(windows, 1); flips_any /= max(windows, 1)
    median_speed = np.median(speed, axis=0)

    units = vel / np.maximum(speed[..., None], 1e-9)
    polarization = np.linalg.norm(units.mean(axis=1), axis=1).mean()

    t_first = None
    for t_dropped, _ in run["fed_at"]:
        later = [t for t in run["eaten_times"] if t >= t_dropped]
        if later:
            t_first = later[0] - t_dropped if t_first is None else min(t_first, later[0] - t_dropped)
    pellets = sum(k for _, k in run["fed_at"])
    return {
        "fps": run["fps"],
        "mean_speed_px_s": round(float(speed.mean()), 1),
        "median_speed_px_s": round(float(np.median(speed)), 1),
        "turn_rate_deg_s": {"mean": round(float(np.degrees(np.abs(omega).mean())), 1),
                            "p95": round(float(np.degrees(np.percentile(np.abs(omega), 95))), 1),
                            "max": round(float(np.degrees(np.abs(omega).max())), 1)},
        "twitch_windows_pct": round(float((flips_strong >= 3).mean() * 100), 1),
        "tiny_direction_changes_per_s": round(float(flips_any.mean() * 4), 1),
        "accel_px_s2": {"p99": round(float(np.percentile(dspeed / dt, 99)), 1), "max": round(float((dspeed / dt).max()), 1)},
        "abrupt_speed_change_frames_pct": round(float((dspeed > 25).mean() * 100), 2),
        "median_turn_radius_px": round(float(np.median(speed[1:] / np.maximum(np.abs(omega), 1e-6))), 0),
        "polarization": round(float(polarization), 3),
        "time_below_40pct_of_own_median_pct": round(float((speed < 0.4 * median_speed).mean() * 100), 1),
        "time_slower_than_10_px_s_pct": round(float((speed < 10).mean() * 100), 1),
        "first_pellet_eaten_after_s": None if t_first is None else round(float(t_first), 2),
        "pellets_eaten_pct": round(float(len(run["eaten_times"]) / max(pellets, 1) * 100), 0),
        "rhythm_speed_spread_pct": round(float(np.std(speed.mean(axis=0)) / max(np.mean(speed.mean(axis=0)), 1e-6) * 100), 1),
        "rhythm_turn_spread_pct": round(float(np.std(np.abs(omega).mean(axis=0)) / max(np.abs(omega).mean(), 1e-6) * 100), 1),
        "behaviour_time_pct": {k: round(float(v.mean() * 100), 1) for k, v in sorted(run.get("behaviour", {}).items())},
        "forage_to_recover_transitions": run.get("forage_to_recover", 0),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seconds", type=float, default=60.0)
    ap.add_argument("--fps", type=float, default=60.0)
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args()
    r = analyse(run(a.seconds, a.fps))
    if a.json:
        print(json.dumps(r))
        return
    for k, v in r.items():
        print(f"{k:<40} {v}")


if __name__ == "__main__":
    main()
