"""Two runs on one time axis: how far apart are they, and when did they part?"""

from __future__ import annotations

import math
from dataclasses import replace

import numpy as np

from pendulum_sim.core import physics
from pendulum_sim.core.config import SimConfig
from pendulum_sim.core.simulation import Result, simulate


def aligned(a: SimConfig, b: SimConfig, max_samples: int = 40_000) -> tuple[SimConfig, SimConfig]:
    """Copies of both configs that produce samples at identical times.

    The duration is the shorter of the two. The sample spacing comes from ``a``;
    an RK4 step that does not divide it is shortened (never lengthened) so that
    no interpolation is needed: it would swamp the tiny separations of interest."""
    t_max = min(a.numerics.t_max, b.numerics.t_max)
    out_dt = max(a.numerics.output_dt, t_max / max_samples)
    if a.numerics.method == "rk4":
        out_dt = max(1, round(out_dt / a.numerics.dt)) * a.numerics.dt
    # Whole number of samples, so both runs end together.
    n = max(1, math.floor(t_max / out_dt + 1e-9))

    def fit(c: SimConfig) -> SimConfig:
        step = out_dt / math.ceil(out_dt / c.numerics.dt - 1e-9)
        return replace(c, numerics=replace(c.numerics, t_max=n * out_dt, output_dt=out_dt, dt=step))

    return fit(a), fit(b)


def separation(ra: Result, rb: Result) -> np.ndarray:
    """||(wrap dtheta1, wrap dtheta2, tau domega1, tau domega2)|| with tau = sqrt(L1/g) of run A."""
    return physics.state_distance(ra.y, rb.y, physics.natural_time_scale(ra.config.physical))


def divergence(t: np.ndarray, d: np.ndarray, threshold: float = 0.5) -> dict:
    """When the separation first exceeds ``threshold``, and how fast it grew until then.

    ``rate`` is the least-squares slope of ln(d) up to the first time d reaches a
    tenth of the threshold: later the growth saturates because angles are bounded."""
    over = np.nonzero(d > threshold)[0]
    out = {"threshold": threshold, "time": float(t[over[0]]) if len(over) else None,
           "initial": float(d[0]), "final": float(d[-1]), "max": float(d.max()), "rate": None}
    small = np.nonzero(d > threshold / 10)[0]
    end = int(small[0]) if len(small) else len(d)
    m = d[:end] > 0
    if m.sum() >= 20:
        out["rate"] = float(np.polyfit(t[:end][m], np.log(d[:end][m]), 1)[0])
    return out


def compare(a: SimConfig, b: SimConfig, threshold: float = 0.5) -> dict:
    ca, cb = aligned(a, b)
    ra, rb = simulate(ca), simulate(cb)
    for r in (ra, rb):
        if not r.success:
            raise FloatingPointError(r.message)
    d = separation(ra, rb)
    return {"a": ra, "b": rb, "separation": d, "divergence": divergence(ra.t, d, threshold)}
