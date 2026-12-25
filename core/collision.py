"""Collision and boundary helpers."""

from __future__ import annotations

import numpy as np


def boundary_force(
    pos: np.ndarray,
    world_w: float,
    world_h: float,
    margin: float = 60.0,
    force_strength: float = 200.0,
) -> np.ndarray:
    """Steer fish away from tank walls. Returns a 2D force vector."""
    force = np.zeros(2, dtype=np.float64)

    if pos[0] < margin:
        force[0] += (margin - pos[0]) / margin * force_strength
    elif pos[0] > world_w - margin:
        force[0] -= (pos[0] - (world_w - margin)) / margin * force_strength

    if pos[1] < margin:
        force[1] += (margin - pos[1]) / margin * force_strength
    elif pos[1] > world_h - margin:
        force[1] -= (pos[1] - (world_h - margin)) / margin * force_strength

    return force


def circle_collision(
    pos_a: np.ndarray, pos_b: np.ndarray, radius_a: float, radius_b: float
) -> bool:
    """Check if two circles overlap."""
    dist = np.linalg.norm(pos_a - pos_b)
    return dist < (radius_a + radius_b)
