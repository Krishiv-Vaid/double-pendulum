"""Numerics behind the Physics Lab: Lyapunov spectrum, bifurcations, live sections, comparisons."""

import json

import numpy as np
import pytest

from pendulum_sim.analysis import lyapunov, poincare
from pendulum_sim.app import api
from pendulum_sim.core import physics
from pendulum_sim.core.config import Initial, Numerics, Physical, SimConfig
from pendulum_sim.core.simulation import simulate
from pendulum_sim.experiments import bifurcation, compare

# ------------------------------------------------------------ Lyapunov spectrum


def test_spectrum_matches_known_lorenz63_values():
    """Published values 0.9056, 0, -14.5723 (Sprott 2003); the trace of the
    Jacobian is constant, so the sum must equal -(sigma + 1 + beta) = -41/3."""
    r = lyapunov.lyapunov_spectrum(lyapunov.lorenz, [1.0, 1.0, 1.0], 150.0, dt=0.005, transient=20.0)
    assert r.exponents[0] == pytest.approx(0.9056, abs=0.03)
    assert r.exponents[1] == pytest.approx(0.0, abs=0.02)
    assert r.exponents[2] == pytest.approx(-14.5723, abs=0.03)
    assert r.total == pytest.approx(-41 / 3, abs=1e-4)
    assert r.kaplan_yorke == pytest.approx(2.062, abs=0.003)


def test_spectrum_of_a_linear_system_is_its_eigenvalues():
    A = np.array([[-1.0, 2.0, 0.0], [0.0, 0.5, 1.0], [0.0, 0.0, -3.0]])
    r = lyapunov.lyapunov_spectrum(lambda t, y: y @ A.T, [1.0, 1.0, 1.0], 40.0, dt=0.01, transient=20.0)
    assert r.exponents == pytest.approx([0.5, -1.0, -3.0], abs=1e-6)


def test_undamped_spectrum_sums_to_zero_and_pairs_up():
    cfg = SimConfig()
    r = lyapunov.double_pendulum_spectrum(cfg, 40.0, dt=2e-3)
    assert r.exponents[0] > 0.4  # chaotic release
    assert abs(r.total) < 0.02
    # Exact finite-time value: phase volume is conserved in (angle, momentum), so in
    # (angle, velocity) it only changes through det M ~ m1 + m2 sin^2(theta1 - theta2).
    p = cfg.physical
    logdet = [np.log(p.m1 + p.m2 * np.sin(y[0] - y[1]) ** 2) for y in (r.y_start, r.y_end)]
    assert r.total * r.t[-1] == pytest.approx(-(logdet[1] - logdet[0]), abs=1e-5)
    # Hamiltonian exponents come in +/- pairs in the limit; finite-time slack.
    assert abs(r.exponents[0] + r.exponents[3]) < 0.15
    assert abs(r.exponents[1] + r.exponents[2]) < 0.15


def test_damped_spectrum_sums_to_the_mean_divergence():
    p = Physical(m1=1.2, m2=0.7, damping1=0.3, damping2=0.2)
    cfg = SimConfig(p, Initial(100, 20), Numerics())
    r = lyapunov.double_pendulum_spectrum(cfg, 10.0, dt=2e-3)
    sim = simulate(SimConfig(p, cfg.initial, Numerics(t_max=10.0, dt=2e-3, output_dt=0.02)))
    trace = np.array([np.trace(physics.jacobian(t, y, p)) for t, y in zip(sim.t, sim.y)])
    mean = np.trapezoid(trace, sim.t) / 10.0 if hasattr(np, "trapezoid") else np.trapz(trace, sim.t) / 10.0
    assert mean < -0.3
    assert r.total == pytest.approx(mean, rel=1e-3)


def test_spectrum_top_exponent_agrees_with_the_single_vector_estimator():
    cfg = SimConfig()
    a = lyapunov.double_pendulum_spectrum(cfg, 30.0, dt=2e-3, transient=5.0)
    b = lyapunov.double_pendulum_lyapunov(cfg, 30.0, dt=2e-3, transient=5.0)
    assert a.exponents[0] == pytest.approx(b.lam, abs=0.08)


@pytest.mark.parametrize("lam,dim", [([0.9056, 0, -14.5723], 2.0621), ([-1, -2], 0), ([1, -1], 2), ([1, -2], 1.5)])
def test_kaplan_yorke_dimension(lam, dim):
    assert lyapunov.kaplan_yorke_dimension(lam) == pytest.approx(dim, abs=1e-4)


# ------------------------------------------------------------ bifurcations


def test_bifurcation_reproduces_the_textbook_driven_pendulum():
    """With a massless lower arm the upper one is the driven, damped single pendulum of
    Baker & Gollub (q = 2, drive frequency 2/3), whose response is documented:
    period 1, 2, chaos, 1, 2, 4 at these amplitudes."""
    p = Physical(m1=1, m2=1e-9, L1=1, L2=0.3, g=1, damping1=0.5, drive_frequency=2 / 3)
    cfg = SimConfig(p, Initial(11.46, 0), Numerics())
    r = bifurcation.bifurcation(cfg, "drive_amplitude", [0.9, 1.07, 1.15, 1.35, 1.45, 1.47], 220, 40, 60)
    assert bifurcation.detect_period(r.states, components=(0, 2)).tolist() == [1, 2, 0, 1, 2, 4]


def test_weak_drive_matches_the_linear_steady_state():
    """Small forcing: the strobed state is the analytic solution of
    M q'' + B q' + K q = (A cos Wt, 0), at several drive frequencies at once."""
    p = Physical(m1=1.3, m2=0.6, L1=0.9, L2=1.2, damping1=0.8, damping2=0.5, drive_amplitude=1e-3)
    W = np.array([1.0, 3.0, 6.0])
    r = bifurcation.bifurcation(SimConfig(p, Initial(0, 0), Numerics()), "drive_frequency", W, 60, 8, 200)
    M = np.array([[(p.m1 + p.m2) * p.L1**2, p.m2 * p.L1 * p.L2], [p.m2 * p.L1 * p.L2, p.m2 * p.L2**2]])
    B = np.array([[p.damping1 + p.damping2, -p.damping2], [-p.damping2, p.damping2]])
    K = np.diag([(p.m1 + p.m2) * p.g * p.L1, p.m2 * p.g * p.L2])
    for k, w in enumerate(W):
        q = np.linalg.solve(K - w**2 * M + 1j * w * B, [1e-3, 0])
        exact = np.concatenate([q.real, (1j * w * q).real])
        assert r.states[k, -1] == pytest.approx(exact, rel=1e-3, abs=1e-8)
    assert r.period.tolist() == [1, 1, 1]


def test_period_detection_ignores_full_turns_but_not_drift():
    n = np.arange(40)
    turning = np.stack([2 * np.pi * n, 0 * n, 3 + 0 * n, 0 * n], -1)
    drifting = np.stack([0.01 * n, 0 * n, 0 * n, 0 * n], -1)
    three = np.stack([(n % 3) * 0.5, 0 * n, 0 * n, 0 * n], -1)
    assert bifurcation.detect_period(np.stack([turning, drifting, three])).tolist() == [1, 0, 3]


@pytest.mark.parametrize("phys,match", [({"drive_frequency": 0, "damping1": 1}, "frequency"),
                                        ({"drive_frequency": 2}, "damping")])
def test_bifurcation_rejects_systems_without_an_attractor(phys, match):
    with pytest.raises(ValueError, match=match):
        bifurcation.bifurcation(SimConfig(Physical(**phys)), "drive_amplitude", [1.0, 2.0])


# ------------------------------------------------------------ live section


def test_live_section_points_lie_on_the_surface_and_on_the_trajectory():
    cfg = SimConfig(initial=Initial(50, 40))
    p = cfg.physical
    r = poincare.live_section(p, cfg.initial.state(), 60.0, 1 / 60)
    y, tc = r["crossing_y"], r["crossing_t"]
    assert len(tc) > 20
    assert np.max(np.abs(np.sin(y[:, 0]))) < 1e-9 and np.all(np.cos(y[:, 0]) > 0) and np.all(y[:, 2] > 0)
    E0 = physics.total_energy(np.array(cfg.initial.state()), p)
    assert np.max(np.abs(physics.total_energy(y, p) - E0)) < 1e-6
    # The upper angle changes sign between the samples on either side of each crossing.
    i = np.minimum((tc * 60).astype(int), len(r["t"]) - 2)
    before, after = np.sin(r["y"][i, 0]), np.sin(r["y"][i + 1, 0])
    assert np.all(before <= 1e-9) and np.all(after >= -1e-9)
    # Nothing was missed: every upward sign change in the samples has its crossing.
    s, c = np.sin(r["y"][:, 0]), np.cos(r["y"][:, 0])
    assert np.count_nonzero((s[:-1] < 0) & (s[1:] >= 0) & (c[1:] > 0)) == len(tc)


def test_live_drive_section_is_sampled_once_per_period():
    p = Physical(damping1=2, damping2=1.5, drive_amplitude=17, drive_frequency=2.0)
    r = poincare.live_section(p, [0.1, 0.1, 0, 0], 120.0, 1 / 60, "drive")
    assert np.diff(r["crossing_t"]) == pytest.approx(np.pi)
    # Below the first period doubling the settled section is a single point.
    assert np.ptp(r["omega"][-10:]) < 1e-5


def test_live_drive_section_needs_a_drive():
    with pytest.raises(ValueError, match="drive"):
        poincare.live_section(Physical(), [1, 0, 0, 0], 5.0, 0.01, "drive")


# ------------------------------------------------------------ comparison


def test_compare_aligns_samples_without_interpolation():
    a = SimConfig(numerics=Numerics(dt=0.001, t_max=5.0, output_dt=1 / 60))
    b = SimConfig(numerics=Numerics(dt=0.003, t_max=8.0, output_dt=0.05))
    r = compare.compare(a, b)
    assert np.array_equal(r["a"].t, r["b"].t) or np.max(np.abs(r["a"].t - r["b"].t)) < 1e-12
    assert r["b"].config.numerics.dt <= 0.003
    # Same physics, slightly different step: only the (small) integration error separates them.
    assert r["separation"].max() < 1e-5


def test_compare_measures_growth_at_the_lyapunov_rate():
    a = SimConfig(numerics=Numerics(dt=0.001, t_max=30.0, output_dt=0.02))
    b = a.with_(**{"initial.theta1_deg": 120 + np.degrees(1e-8)})
    r = compare.compare(a, b)
    d = r["divergence"]
    assert d["initial"] == pytest.approx(1e-8, rel=1e-3)
    assert d["time"] == pytest.approx(r["a"].t[np.argmax(r["separation"] > 0.5)])
    assert 0.5 < d["rate"] < 2.5


def test_compare_of_identical_runs_never_parts():
    d = compare.compare(SimConfig(numerics=Numerics(t_max=3.0)), SimConfig(numerics=Numerics(t_max=3.0)))["divergence"]
    assert d["time"] is None and d["max"] == 0 and d["rate"] is None


# ------------------------------------------------------------ API


def test_lab_endpoints_return_strict_json():
    cfg = SimConfig(numerics=Numerics(t_max=2.0, dt=0.002, output_dt=0.02)).to_dict()
    driven = SimConfig(Physical(damping1=2, damping2=1.5, drive_amplitude=17, drive_frequency=2)).to_dict()
    out = [
        api.compare_runs({"a": cfg, "b": cfg}),
        api.lyapunov_spectrum({"config": cfg, "t_max": 2, "transient": 1}),
        api.poincare_live({"config": cfg, "t_max": 5}),
        api.poincare_live({"config": driven, "t_max": 20, "surface": "drive"}),
        api.bifurcation_run({"config": driven, "min": 15, "max": 20, "n": 3, "transient": 5, "samples": 4}),
    ]
    json.dumps(out, allow_nan=False)
    assert out[1]["sum"] == pytest.approx(out[1]["expected_sum"], abs=1e-6)


@pytest.mark.parametrize("body", [{"key": "name"}, {"min": 3, "max": 2}, {"key": "damping1", "min": -5, "max": 1},
                                  {"n": 800, "transient": 2000, "steps_per_period": 2000}])
def test_bifurcation_endpoint_rejects_bad_input(body):
    cfg = SimConfig(Physical(damping1=2, drive_amplitude=17, drive_frequency=2)).to_dict()
    with pytest.raises(api.ApiError):
        api.bifurcation_run({"config": cfg, **body})


@pytest.mark.parametrize(("start", "chaotic"),
                         [((8, 6), False), ((40, 40), False), ((90, 0), True), ((120, -10), True)])
def test_live_section_tells_regular_from_chaotic_motion(start, chaotic):
    r = api.poincare_live({"config": SimConfig(initial=Initial(*start)).to_dict(), "t_max": 30})
    assert (r["log_growth"] > 9) if chaotic else (r["log_growth"] < 6)


def test_modes_endpoint_starts_in_the_requested_mode():
    cfg = SimConfig(Physical(m1=1.5, m2=0.8, L1=0.7, L2=1.1)).to_dict()
    r = api.modes({"config": cfg, "shape": "mode2", "amplitude_deg": 0.5, "t_max": 5})
    c, nm = r["comparison"], r["normal_modes"]
    ratio = np.array(c["theta2"][:20]) / np.array(c["theta1"][:20])
    assert ratio == pytest.approx(nm["shape_ratio_theta2_over_theta1"][1], rel=1e-3)
    assert c["breakdown_t"] is None
    with pytest.raises(api.ApiError):
        api.modes({"config": cfg, "shape": "mode3"})


def test_cli_reruns_a_lab_file(tmp_path, capsys):
    from pendulum_sim.cli import main

    req = {"config": SimConfig().to_dict(), "t_max": 5, "surface": "theta1"}
    f, out = tmp_path / "lab.json", tmp_path / "out.json"
    f.write_text(json.dumps({"format": "double-pendulum-lab", "version": 1, "experiment": "section",
                             "kind": "poincare_live", "request": req}))
    main(["lab", str(f), "-o", str(out)])
    assert json.loads(out.read_text())["result"]["crossing_t"] == api.poincare_live(req)["crossing_t"]
    f.write_text("{}")
    with pytest.raises(SystemExit, match="not a Physics Lab file"):
        main(["lab", str(f)])
