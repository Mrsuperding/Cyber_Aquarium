"""Boids flocking algorithm — vectorized with numpy for performance.

Implements the three classic Reynolds rules (separation, alignment, cohesion)
plus optional steering forces for boundary avoidance and target seeking.
"""

from __future__ import annotations

import numpy as np


class BoidsParams:
    """Tunable parameters controlling flocking behavior."""

    def __init__(
        self,
        separation_radius: float = 55.0,
        alignment_radius: float = 60.0,
        cohesion_radius: float = 70.0,
        separation_weight: float = 3.0,
        alignment_weight: float = 0.8,
        cohesion_weight: float = 0.5,
        max_speed: float = 80.0,
        max_force: float = 6.0,
    ):
        self.separation_radius = separation_radius
        self.alignment_radius = alignment_radius
        self.cohesion_radius = cohesion_radius
        self.separation_weight = separation_weight
        self.alignment_weight = alignment_weight
        self.cohesion_weight = cohesion_weight
        self.max_speed = max_speed
        self.max_force = max_force


def compute_boids_forces(
    positions: np.ndarray,      # (N, 2)
    velocities: np.ndarray,     # (N, 2)
    params: BoidsParams,
    school: np.ndarray | None = None,   # (N,) per-fish factor for alignment and cohesion (1 = species default)
) -> np.ndarray:
    """Compute per-fish boids acceleration (N, 2).

    Fully vectorized: all pairwise interactions computed in one pass.

    `school` scales alignment and cohesion for each fish (0 = ignore the neighbours' course and
    position, 1 = full). Separation is never scaled: no fish swims through another. Alignment
    and cohesion also fade when a fish is tightly surrounded, so a dense group does not lock
    into one rigid formation.
    """
    n = positions.shape[0]
    if n == 0:
        return np.zeros((0, 2), dtype=np.float64)
    if school is None:
        school = np.ones(n)
    school = np.asarray(school, dtype=np.float64).reshape(-1)

    # Pairwise displacement and distance matrices
    diff = positions[:, np.newaxis, :] - positions[np.newaxis, :, :]  # (N, N, 2)
    dist = np.linalg.norm(diff, axis=2)                                # (N, N)
    np.fill_diagonal(dist, np.inf)  # ignore self

    # --- Separation: steer away from neighbors, force grows as they get closer ---
    sep_mask = dist < params.separation_radius
    # Weight by inverse distance: touching fish get pushed hard apart
    inv_dist = np.where(sep_mask, 1.0 / np.maximum(dist, 5.0), 0.0)
    sep_diff = np.where(sep_mask[:, :, np.newaxis], diff, 0.0)
    # Normalize each displacement, then weight by closeness
    sep_dist = np.where(sep_mask, dist, 1.0)
    sep_dir = sep_diff / sep_dist[:, :, np.newaxis]
    weighted = sep_dir * inv_dist[:, :, np.newaxis]
    sep_count = sep_mask.sum(axis=1, keepdims=True)
    sep_force = np.divide(
        weighted.sum(axis=1), sep_count, out=np.zeros_like(positions), where=sep_count > 0
    )
    # Normalize to a consistent magnitude, then scale by weight
    sep_mag = np.linalg.norm(sep_force, axis=1, keepdims=True)
    sep_force = np.divide(
        sep_force, sep_mag, out=np.zeros_like(sep_force), where=sep_mag > 1e-8
    ) * params.separation_weight

    # --- Alignment: match average velocity of neighbors ---
    align_mask = dist < params.alignment_radius
    neighbor_vel = np.where(align_mask[:, :, np.newaxis], velocities, 0.0)
    align_count = align_mask.sum(axis=1, keepdims=True)
    avg_vel = np.divide(
        neighbor_vel.sum(axis=1), align_count, out=np.zeros_like(positions), where=align_count > 0
    )
    align_force = (avg_vel - velocities) * params.alignment_weight

    # Neighbour count: alignment / cohesion lose weight when a fish is tightly surrounded
    # (a dense group would otherwise lock into one rigid block that moves in lock-step).
    follow = school.reshape(-1, 1) / (1.0 + align_count / 12.0)

    # --- Cohesion: steer toward center of neighbors ---
    coh_mask = dist < params.cohesion_radius
    neighbor_pos = np.where(coh_mask[:, :, np.newaxis], positions[np.newaxis, :, :], 0.0)
    coh_count = coh_mask.sum(axis=1, keepdims=True)
    center = np.divide(
        neighbor_pos.sum(axis=1), coh_count, out=np.zeros_like(positions), where=coh_count > 0
    )
    coh_force = (center - positions) * params.cohesion_weight

    total = sep_force + (align_force + coh_force) * follow

    # Clamp force magnitude
    force_mag = np.linalg.norm(total, axis=1, keepdims=True)
    over = (force_mag > params.max_force).flatten()
    if over.any():
        total[over] = total[over] / force_mag[over] * params.max_force

    return total


def compute_boids_directions(
    positions: np.ndarray,      # (N, 2)
    velocities: np.ndarray,     # (N, 2)
    params: BoidsParams,
    school: np.ndarray | None = None,   # (N,) per-fish factor for alignment and cohesion
):
    """The three Boids rules as *directions with bounded weight* — (separation, alignment, cohesion), each (N, 2).

    `compute_boids_forces` above feeds a force-based motion model: its alignment term grows with
    the velocity *difference* to the neighbours and saturates as soon as their courses differ by
    a few degrees. Fed into fish that follow a wanted heading, that makes every fish chase the
    neighbours' average course and never settle. This version expresses the same three rules so
    that they can be added to a wanted direction:

      separation  sum over neighbours of  away-direction × (1 − distance / radius)²
                  (0 when nobody is close, growing quickly when someone is)
      alignment   mean of the neighbours' unit headings, weight ≤ school
                  (= 1 when the neighbours all swim the same way, 0 when they disagree)
      cohesion   unit direction to the neighbours' centre, weight ≤ school
    """
    n = positions.shape[0]
    zero = np.zeros((0, 2), dtype=np.float64)
    if n == 0:
        return zero, zero, zero
    school = np.ones(n) if school is None else np.asarray(school, dtype=np.float64).reshape(-1, 1)

    diff = positions[:, np.newaxis, :] - positions[np.newaxis, :, :]           # i → j vector, from j to i
    dist = np.linalg.norm(diff, axis=2)
    np.fill_diagonal(dist, np.inf)

    # separation
    sep_mask = dist < params.separation_radius
    closeness = np.where(sep_mask, (1.0 - dist / params.separation_radius) ** 2, 0.0)
    away = np.where(sep_mask[:, :, np.newaxis], diff / np.where(dist == 0, 1.0, dist)[:, :, np.newaxis], 0.0)
    separation = (away * closeness[:, :, np.newaxis]).sum(axis=1)

    # alignment and cohesion
    speed = np.linalg.norm(velocities, axis=1, keepdims=True)
    unit = np.divide(velocities, speed, out=np.zeros_like(velocities), where=speed > 1e-9)
    align_mask = dist < params.alignment_radius
    align_count = align_mask.sum(axis=1, keepdims=True)
    alignment = np.divide((unit[np.newaxis, :, :] * align_mask[:, :, np.newaxis]).sum(axis=1), align_count,
                          out=np.zeros_like(positions), where=align_count > 0)
    coh_mask = dist < params.cohesion_radius
    coh_count = coh_mask.sum(axis=1, keepdims=True)
    centre = np.divide((positions[np.newaxis, :, :] * coh_mask[:, :, np.newaxis]).sum(axis=1), coh_count,
                       out=np.zeros_like(positions), where=coh_count > 0)
    to_centre = centre - positions
    c = np.linalg.norm(to_centre, axis=1, keepdims=True)
    cohesion = np.divide(to_centre, c, out=np.zeros_like(positions), where=c > 1e-9)

    # a tightly surrounded fish follows its neighbours less, so a dense group does not lock into one block
    crowd = 1.0 / (1.0 + align_count / 12.0)
    return separation, alignment * school * crowd, cohesion * school * crowd
