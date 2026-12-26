"""Plain-language notes on a run, each computed from the simulated data.

Every sentence states measured quantities: which mass gained how much energy
before a flip, how fast the arm was at the top, how a deliberately displaced twin
separates from the run. Nothing is inferred that the numbers do not show, so a
quiet run gives few notes.

The energy of mass i is its own kinetic plus potential energy,
``E_i = m_i |v_i|^2 / 2 + m_i g y_i``. They sum to the total energy, so without
damping or a drive whatever one mass gains came from the other, through the rod.
"""

from __future__ import annotations

import numpy as np
from scipy.signal import find_peaks

from pendulum_sim.analysis.events import flip_events
from pendulum_sim.core import physics
from pendulum_sim.core.config import SimConfig
from pendulum_sim.core.simulation import simulate

ARM = {1: "upper", 2: "lower"}
TWIN_OFFSET = 1e-6  # rad, in theta1
DIVERGED = 0.5  # dimensionless distance, the default of the other experiments


def mass_energies(y, p) -> tuple[np.ndarray, np.ndarray]:
    """Mechanical energy of each mass (J); the sum is the total energy."""
    _, y1, _, y2 = physics.positions(y, p)
    vx1, vy1, vx2, vy2 = physics.velocities(y, p)
    return (0.5 * p.m1 * (vx1**2 + vy1**2) + p.m1 * p.g * y1, 0.5 * p.m2 * (vx2**2 + vy2**2) + p.m2 * p.g * y2)


def _fmt(x: float) -> str:
    return f"{x:.1f}" if abs(x) >= 0.95 else f"{x:.2f}"


def _direction(d: int) -> str:
    return "counter-clockwise" if d > 0 else "clockwise"


def flip_notes(t, y, p, scale: float) -> list[dict]:
    """One note per flip: what carried the arm over, and how narrowly."""
    e = mass_energies(y, p)
    exchange_only = not p.has_forcing
    notes, last = [], {1: 0.0, 2: 0.0}
    for f in flip_events(t, y):
        arm, tf = f["arm"], f["t"]
        i = min(len(t) - 1, int(np.searchsorted(t, tf)))
        a = int(np.searchsorted(t, max(last[arm], tf - 1.5)))
        last[arm] = tf
        own, other = e[arm - 1], e[2 - arm]
        k = a + int(np.argmin(own[a:i + 1]))
        gain, given = float(own[i] - own[k]), float(other[k] - other[i])
        rate = float(abs(np.interp(tf, t, y[:, arm + 1])))
        lasted = tf - float(t[k])
        who = ARM[arm]
        if gain > 0.1 * scale and exchange_only:
            text = (f"In the {lasted:.2f} s before, the {ARM[3 - arm]} mass handed {_fmt(gain)} J to the {who} one. "
                    f"That carried it over the top.")
        elif gain > 0.1 * scale:
            text = (f"The {who} mass gained {_fmt(gain)} J in the {lasted:.2f} s before. The {ARM[3 - arm]} mass "
                    + (f"lost {_fmt(given)} J; " if given > 0 else f"gained {_fmt(-given)} J too; ")
                    + "damping and the drive account for the difference.")
        else:
            text = f"The {who} mass took on little new energy just before. It had the speed already."
        tight = rate < 1.0 / physics.natural_time_scale(p) * 0.5
        text += (f" It only just made it, passing the top at {_fmt(rate)} rad/s." if tight
                 else f" It passed the top at {_fmt(rate)} rad/s.")
        notes.append({"t": tf, "from": float(t[k]), "kind": "flip", "arm": arm, "gain": gain, "given": given,
                      "rate": rate, "title": f"The {who} arm flips {_direction(f['direction'])}", "text": text,
                      "weight": 3.0 + gain / scale + (1.5 if tight else 0.0)})
    return notes


def near_miss_notes(t, y, p) -> list[dict]:
    """Swings that nearly reached the top and fell back."""
    notes = []
    for arm in (1, 2):
        th, w = y[:, arm - 1], y[:, arm + 1]
        turn = np.nonzero(np.sign(w[1:]) * np.sign(w[:-1]) < 0)[0]
        for i in turn:
            off = 180.0 - abs(float(np.degrees(physics.wrap_angle(th[i]))))
            if off < 15.0:
                notes.append({"t": float(t[i]), "from": float(t[i]), "kind": "near_miss", "arm": arm,
                              "short_by_deg": off,
                              "title": f"The {ARM[arm]} arm almost flips",
                              "text": f"It stops {off:.1f}° short of the top and falls back.",
                              "weight": 3.0 + (15.0 - off) / 10.0})
    return notes


def swap_notes(t, y, p, scale: float) -> list[dict]:
    """Large transfers of energy between the masses, between turning points of E_2."""
    e1, e2 = mass_energies(y, p)
    prom = 0.35 * scale
    ext = np.sort(np.concatenate([find_peaks(e2, prominence=prom)[0], find_peaks(-e2, prominence=prom)[0]]))
    notes = []
    for a, b in zip(ext[:-1], ext[1:]):
        d2, d1 = float(e2[b] - e2[a]), float(e1[b] - e1[a])
        if abs(d2) < prom or d1 * d2 > 0:
            continue
        src, dst = ("upper", "lower") if d2 > 0 else ("lower", "upper")
        moved = min(abs(d1), abs(d2))
        dt = float(t[b] - t[a])
        if p.has_forcing:
            text = (f"In {dt:.2f} s the {src} mass loses {_fmt(-min(d1, d2))} J and the {dst} one gains "
                    f"{_fmt(max(d1, d2))} J.")
        else:
            text = f"In {dt:.2f} s, {_fmt(moved)} J moves through the rod from the {src} mass to the {dst} one."
        text += (" The upper arm slows down and the lower one whips round." if d2 > 0
                 else " The lower arm gives up its speed and the upper one takes over.") \
            if _speeds_agree(y, a, b, d2 > 0) else ""
        notes.append({"t": float(t[b]), "from": float(t[a]), "kind": "swap", "moved": moved, "to": dst,
                      "title": f"Energy swaps to the {dst} mass", "text": text, "weight": 1.0 + moved / scale})
    return notes


def _speeds_agree(y, a: int, b: int, to_lower: bool) -> bool:
    """True if the arm speeds changed in the sense the sentence would claim."""
    d1, d2 = abs(y[b, 2]) - abs(y[a, 2]), abs(y[b, 3]) - abs(y[a, 3])
    return (d1 < 0 < d2) if to_lower else (d2 < 0 < d1)


def twin_distance(cfg: SimConfig, res, offset: float = TWIN_OFFSET) -> np.ndarray:
    twin = simulate(cfg.with_(**{"initial.theta1_deg": cfg.initial.theta1_deg + float(np.degrees(offset))}))
    n = min(len(res.t), len(twin.t))
    return physics.state_distance(res.y[:n], twin.y[:n], physics.natural_time_scale(cfg.physical))


def divergence_notes(t, y, d, p, offset: float = TWIN_OFFSET) -> list[dict]:
    """When a copy started ``offset`` rad away parts from the run, and where the gap grew most."""
    t, y = t[:len(d)], y[:len(d)]
    over = np.nonzero(d > DIVERGED)[0]
    start = f"A copy started {np.degrees(offset):.5f}° away"
    if not len(over):
        return [{"t": float(t[-1]), "from": 0.0, "kind": "diverge", "diverged_t": None, "title": "A copy still agrees",
                 "text": f"{start} is still close at the end: the gap grew {_times(float(d[-1] / d[0]))}. "
                         "This stretch of motion is predictable.", "weight": 9.0}]
    i = int(over[0])
    notes = [{"t": float(t[i]), "from": 0.0, "kind": "diverge", "diverged_t": float(t[i]),
              "title": "Two runs part here",
              "text": f"{start} has followed until now. The gap has grown {_times(float(d[i] / d[0]))}, and from here "
                      "the copy goes its own way.", "weight": 10.0}]
    w = max(1, int(round(0.5 / (t[1] - t[0]))))
    if i > 2 * w:
        g = np.log(np.maximum(d[w:i + 1], 1e-300) / np.maximum(d[:i + 1 - w], 1e-300))
        k = int(np.argmax(g))
        off = np.degrees(np.pi - np.abs(physics.wrap_angle(y[k:k + w + 1, :2])))
        arm = int(np.argmin(off.min(axis=0)))
        near, grown = float(off[:, arm].min()), _times(float(np.exp(g[k])))
        text = f"Between {t[k]:.1f} and {t[k + w]:.1f} s the gap to that copy grows {grown}"
        text += (f", while the {ARM[arm + 1]} arm passes {near:.0f}° from straight up. Near the top, a tiny difference "
                 "decides how it falls." if near < 25.0 else ".")
        notes.append({"t": float(t[k + w]), "from": float(t[k]), "kind": "sensitive", "growth": float(np.exp(g[k])),
                      "near_top_deg": near, "title": "The most sensitive moment", "text": text, "weight": 8.0})
    return notes


def _times(x: float) -> str:
    if x < 10:
        return f"{x:.1f} times"
    r = float(f"{x:.2g}")
    return f"{r:,.0f} times" if r < 1e6 else f"{r / 1e6:.2g} million times"


def tell(cfg: SimConfig, max_notes: int = 14) -> dict:
    """Notes on a run in time order, most telling first when there are too many."""
    res = simulate(cfg)
    p = cfg.physical
    t, y = res.t, res.y
    scale = physics.characteristic_energy(p)
    d = twin_distance(cfg, res)
    found = {"flip": flip_notes(t, y, p, scale), "near_miss": near_miss_notes(t, y, p),
             "swap": swap_notes(t, y, p, scale)}
    # A swap that ends in a flip is already told by the flip.
    found["swap"] = [s for s in found["swap"]
                     if not any(s["from"] - 0.1 <= f["t"] <= s["t"] + 0.3 for f in found["flip"])]
    found["swap"].sort(key=lambda n: -n["weight"])
    for arm in (1, 2):  # the first flip of each arm always counts
        first = next((f for f in found["flip"] if f["arm"] == arm), None)
        if first:
            first["weight"] += 4.0
    notes = divergence_notes(t, y, d, p) + sorted(
        found["flip"] + found["near_miss"] + found["swap"][:4], key=lambda n: -n["weight"])
    chosen = sorted(notes[:max_notes], key=lambda n: n["t"])
    for n in chosen:
        del n["weight"]
    return {"notes": chosen, "counts": {k: len(v) for k, v in found.items()}, "twin_offset_rad": TWIN_OFFSET,
            "threshold": DIVERGED}
