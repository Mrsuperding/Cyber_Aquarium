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
) -> np.ndarray:
    """Compute per-fish boids acceleration (N, 2).

    Fully vectorized: all pairwise interactions computed in one pass.
    """
    n = positions.shape[0]
    if n == 0:
        return np.zeros((0, 2), dtype=np.float64)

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

    # --- Cohesion: steer toward center of neighbors ---
    coh_mask = dist < params.cohesion_radius
    neighbor_pos = np.where(coh_mask[:, :, np.newaxis], positions[np.newaxis, :, :], 0.0)
    coh_count = coh_mask.sum(axis=1, keepdims=True)
    center = np.divide(
        neighbor_pos.sum(axis=1), coh_count, out=np.zeros_like(positions), where=coh_count > 0
    )
    coh_force = (center - positions) * params.cohesion_weight

    total = sep_force + align_force + coh_force

    # Clamp force magnitude
    force_mag = np.linalg.norm(total, axis=1, keepdims=True)
    over = (force_mag > params.max_force).flatten()
    if over.any():
        total[over] = total[over] / force_mag[over] * params.max_force

    return total
