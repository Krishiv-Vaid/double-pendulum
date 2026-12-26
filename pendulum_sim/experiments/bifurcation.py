"""Bifurcation diagrams of the driven, damped double pendulum.

The state is sampled once per drive period (a stroboscopic Poincaré section):
a response that repeats every k periods leaves k dots above its parameter
value, a chaotic one a smear. All parameter values are integrated together as
one batch, with the RK4 step tied to the drive period so that samples fall
exactly on step boundaries even when the drive frequency itself is swept.
"""

from __future__ import annotations

import time
from dataclasses import dataclass, replace

import numpy as np

from pendulum_sim.core import physics
from pendulum_sim.core.config import SimConfig

KEYS = ("drive_amplitude", "drive_frequency", "damping1", "damping2", "m1", "m2", "L1", "L2", "g")
MAX_PERIOD = 16


@dataclass
class Bifurcation:
    key: str
    values: np.ndarray  # (n,)
    states: np.ndarray  # (n, samples, 4) strobed states, angles unwrapped
    period: np.ndarray  # (n,) repeat length in drive periods, 0 = none up to MAX_PERIOD
    steps_per_period: int
    transient: int
    runtime_s: float


def strobe(p, y0, transient: int, samples: int, steps_per_period: int = 200, callback=None) -> np.ndarray:
    """States at t = n * 2 pi / Omega for a batch of driven pendulums.

    Fields of ``p`` may be arrays of shape (n,). Returns (n, samples, 4), the
    first sample being taken after ``transient`` periods."""
    y = np.array(y0, dtype=float)
    T = 2 * np.pi / np.asarray(p.drive_frequency, dtype=float)
    dt = np.broadcast_to(T / steps_per_period, y.shape[:-1])
    d = dt[..., None]
    out = np.empty((samples,) + y.shape)
    f = physics.derivatives
    for k in range(transient + samples):
        if k >= transient:
            out[k - transient] = y
        for i in range(steps_per_period):
            # The drive is periodic, so time restarts every period and never loses digits.
            t = i * dt
            k1 = f(t, y, p)
            k2 = f(t + dt / 2, y + d / 2 * k1, p)
            k3 = f(t + dt / 2, y + d / 2 * k2, p)
            k4 = f(t + dt, y + d * k3, p)
            y = y + d / 6 * (k1 + 2 * k2 + 2 * k3 + k4)
        if callback is not None and callback((k + 1) / (transient + samples)):
            raise InterruptedError
    return np.moveaxis(out, 0, -2)


def detect_period(states, tol: float = 1e-3, max_period: int = MAX_PERIOD, components=(0, 1, 2, 3)) -> np.ndarray:
    """Smallest k <= max_period with state(n + k) = state(n) for every stored n
    (angles modulo 2 pi, velocities relative to their own scale), else 0."""
    s = np.asarray(states, dtype=float)[..., list(components)]
    is_angle = np.array(components) < 2
    period = np.zeros(s.shape[:-2], dtype=int)
    scale = np.where(is_angle, 1.0, np.maximum(1.0, np.max(np.abs(s), axis=-2, keepdims=True)))
    for k in range(1, min(max_period, s.shape[-2] // 2) + 1):
        d = s[..., k:, :] - s[..., :-k, :]
        d = np.where(is_angle, physics.wrap_angle(d), d) / scale
        hit = np.all(np.abs(d) < tol, axis=(-1, -2))
        period = np.where((period == 0) & hit, k, period)
    return period


def bifurcation(cfg: SimConfig, key: str, values, transient: int = 200, samples: int = 64,
                steps_per_period: int = 200, callback=None) -> Bifurcation:
    if key not in KEYS:
        raise ValueError(f"key must be one of {KEYS}")
    v = np.asarray(values, dtype=float)
    p = replace(cfg.physical, **{key: v})
    if np.any(np.asarray(p.drive_frequency) <= 0):
        raise ValueError("the drive frequency must be positive: samples are taken once per drive period")
    if np.any(np.asarray(p.damping1) + np.asarray(p.damping2) <= 0):
        raise ValueError("add some damping: without it there is no attractor to settle on")
    t0 = time.perf_counter()
    y0 = np.broadcast_to(np.array(cfg.initial.state(), dtype=float), v.shape + (4,))
    states = strobe(p, y0, transient, samples, steps_per_period, callback)
    return Bifurcation(key, v, states, detect_period(states), steps_per_period, transient, time.perf_counter() - t0)
