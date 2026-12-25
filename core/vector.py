"""Vector helpers using numpy for 2D operations."""

from __future__ import annotations

import numpy as np


def normalize(v: np.ndarray) -> np.ndarray:
    """Normalize a 2D vector, returning zero for zero-length input."""
    norm = np.linalg.norm(v)
    if norm < 1e-8:
        return np.zeros(2, dtype=np.float64)
    return v / norm


def limit(v: np.ndarray, max_len: float) -> np.ndarray:
    """Clamp vector magnitude to *max_len*."""
    norm = np.linalg.norm(v)
    if norm > max_len and norm > 1e-8:
        return v / norm * max_len
    return v


def distance(a: np.ndarray, b: np.ndarray) -> float:
    return float(np.linalg.norm(a - b))
