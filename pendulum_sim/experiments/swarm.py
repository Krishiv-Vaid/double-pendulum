"""Live swarm: thousands of nearly identical pendulums, integrated in short chunks.

The caller keeps the state between chunks, so there is nothing to clean up on the
server and any chunk can be reproduced. Each chunk is fixed-step RK4 with
``SUBSTEPS`` steps per displayed frame. Member 0 is the unperturbed reference;
"divergence" is the dimensionless state-space distance from it (the same metric
as the Butterfly experiment).
"""

from __future__ import annotations

import numpy as np

from pendulum_sim.core import physics
from pendulum_sim.core.config import Physical
from pendulum_sim.core.integrators import rk4_step

SHAPES = ("line", "cloud")
SUBSTEPS = 4
# Colour scale of the divergence byte: log10(distance) from 1e-5 to about 5.
LOG_MIN, LOG_MAX = -5.0, 0.7


def members(start, n: int, spread: float, shape: str = "line", seed: int = 0) -> np.ndarray:
    """Initial states (n, 4). ``spread`` (rad) is the full width of the fan of
    theta1 for "line", and the standard deviation in both angles for "cloud"."""
    if n < 2:
        raise ValueError("need at least 2 members")
    y = np.tile(np.asarray(start, dtype=float), (n, 1))
    if shape == "line":  # centred on the reference, which stays member 0
        off = np.linspace(-0.5, 0.5, n) * spread
        y[:, 0] += np.concatenate([[0.0], np.delete(off, n // 2)])
    elif shape == "cloud":
        off = np.random.default_rng(seed).normal(0.0, spread, (n, 2))
        off[0] = 0.0
        y[:, :2] += off
    else:
        raise ValueError(f"shape must be one of {SHAPES}")
    return y


def advance(p: Physical, y: np.ndarray, t0: float, frames: int, fps: float, tau: float | None = None):
    """States at ``t0 + k/fps`` for k = 0..frames-1, their distances from member 0,
    and the state at ``t0 + frames/fps``: ``(Y (frames, n, 4), d (frames, n), y_end)``."""
    if tau is None:
        tau = physics.natural_time_scale(p)
    h = 1.0 / (fps * SUBSTEPS)
    f = lambda t, s: physics.derivatives(t, s, p)  # noqa: E731
    out = np.empty((frames,) + y.shape)
    step0 = round(t0 * fps * SUBSTEPS)  # integer step count: chunk joins add no rounding
    for k in range(frames):
        out[k] = y
        for j in range(SUBSTEPS):
            y = rk4_step(f, (step0 + k * SUBSTEPS + j) * h, y, h)
    if not np.all(np.isfinite(y)):
        raise FloatingPointError("the integration became non-finite")
    return out, physics.state_distance(out, out[:, :1], tau), y


def pack_angles(theta) -> bytes:
    """Angles as little-endian int16 fractions of a turn (resolution 0.0055 deg).
    Differences wrap by themselves in 16-bit arithmetic."""
    turns = np.asarray(theta) / (2.0 * np.pi)
    return ((np.round(turns * 65536.0).astype(np.int64) + 32768) % 65536 - 32768).astype("<i2").tobytes()


def pack_divergence(d) -> bytes:
    with np.errstate(divide="ignore"):
        u = (np.log10(np.asarray(d)) - LOG_MIN) / (LOG_MAX - LOG_MIN)
    return np.round(255.0 * np.clip(u, 0.0, 1.0)).astype(np.uint8).tobytes()
