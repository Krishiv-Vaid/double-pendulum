"""Live swarm and run notes: chunking is exact, and every sentence rests on the data."""

import base64
import json
import re

import numpy as np
import pytest

from pendulum_sim.analysis import story
from pendulum_sim.app import api
from pendulum_sim.core import physics
from pendulum_sim.core.config import Initial, Numerics, Physical, SimConfig
from pendulum_sim.core.simulation import simulate
from pendulum_sim.experiments import ensemble, swarm

DRIVEN = Physical(damping1=0.1, damping2=0.2, drive_amplitude=20, drive_frequency=3, drive_phase=0.4)


@pytest.mark.parametrize("p", [Physical(m1=1.3, L2=0.7), DRIVEN])
def test_swarm_chunks_join_without_a_seam(p):
    y0 = swarm.members([2.0, -0.2, 0.0, 0.0], 5, 0.01)
    whole, d, end = swarm.advance(p, y0, 0.0, 60, 60)
    a, _, mid = swarm.advance(p, y0, 0.0, 23, 60)
    b, _, end2 = swarm.advance(p, mid, 23 / 60, 37, 60)
    assert np.array_equal(whole, np.concatenate([a, b])) and np.array_equal(end, end2)
    # and it is the same motion the ensemble engine computes
    _, Y = ensemble.integrate_batch(p, y0, 1.0, 1 / 240, 1 / 60)
    np.testing.assert_allclose(whole, Y[:60], rtol=0, atol=1e-12)
    np.testing.assert_allclose(d[-1], [physics.state_distance(whole[-1, k], whole[-1, 0], np.sqrt(p.L1 / p.g))
                                       for k in range(5)])


def test_swarm_step_is_accurate_enough_to_watch():
    p = Physical()
    y0 = swarm.members([np.radians(120), np.radians(-10), 0, 0], 50, 0.5)
    _, _, y = swarm.advance(p, y0, 0.0, 600, 60)
    err = np.abs(physics.total_energy(y, p) - physics.total_energy(y0, p)) / physics.characteristic_energy(p)
    assert err.max() < 1e-5


def test_swarm_members_surround_an_unperturbed_reference():
    line = swarm.members([1.0, 0.5, 0, 0], 101, 0.02)
    assert np.array_equal(line[0], [1.0, 0.5, 0, 0])
    assert np.ptp(line[:, 0]) == pytest.approx(0.02) and np.all(line[:, 1] == 0.5)
    assert len(np.unique(line[:, 0])) == 101
    cloud = swarm.members([1.0, 0.5, 0, 0], 4000, 0.02, "cloud", seed=3)
    assert np.std(cloud[:, :2] - [1.0, 0.5], axis=0) == pytest.approx([0.02, 0.02], rel=0.06)
    with pytest.raises(ValueError):
        swarm.members([0, 0, 0, 0], 10, 0.1, "ring")


def test_swarm_packing_round_trips():
    th = np.array([[-3.2, 3.2], [100.0, -0.001]])
    back = np.frombuffer(swarm.pack_angles(th), "<i2").reshape(2, 2) / 65536 * 2 * np.pi
    assert np.max(np.abs(physics.wrap_angle(back - th))) <= np.pi / 65536 + 1e-12
    u = np.frombuffer(swarm.pack_divergence([0.0, 1e-5, 0.5, 10**0.7, 99.0]), np.uint8)
    assert list(u[[0, 1, 3, 4]]) == [0, 0, 255, 255] and u[2] == round(255 * (np.log10(0.5) + 5) / 5.7)


def test_swarm_endpoint_continues_from_its_own_state():
    cfg = SimConfig().to_dict()
    r1 = api.swarm_chunk({"config": cfg, "n": 20, "frames": 10, "spread_deg": 1})
    r2 = api.swarm_chunk({"config": cfg, "n": 20, "frames": 10, "spread_deg": 1,
                          "state": r1["state"], "t0": r1["t_next"]})
    whole = api.swarm_chunk({"config": cfg, "n": 20, "frames": 20, "spread_deg": 1})
    raw = [base64.b64decode(r["theta"]) for r in (r1, r2, whole)]
    assert raw[0] + raw[1] == raw[2] and r2["state"] == whole["state"] and len(raw[2]) == 20 * 20 * 2 * 2
    json.dumps(whole, allow_nan=False)
    for bad in ({"state": "AAAA"}, {"state": "%%"}, {"n": 10**6}, {"shape": "ring"}, {"spread_deg": 0}):
        with pytest.raises(api.ApiError):
            api.swarm_chunk({"config": cfg, "n": 20, **bad})


# --------------------------------------------------------------------------
# "Why did it do that?"
# --------------------------------------------------------------------------


def test_mass_energies_add_up_to_the_total():
    p = Physical(m1=1.4, m2=0.6, L1=0.8, L2=1.3)
    y = np.random.default_rng(2).uniform(-4, 4, (200, 4))
    np.testing.assert_allclose(sum(story.mass_energies(y, p)), physics.total_energy(y, p), rtol=1e-12, atol=1e-9)


def test_flip_note_states_the_energy_that_changed_hands():
    cfg = SimConfig()
    res = simulate(cfg)
    note = next(n for n in story.tell(cfg)["notes"] if n["kind"] == "flip")
    e1, e2 = story.mass_energies(res.y, res.p)
    i, k = np.searchsorted(res.t, note["t"]), np.searchsorted(res.t, note["from"])
    assert note["arm"] == 2 and note["gain"] == pytest.approx(e2[i] - e2[k], abs=0.05)
    assert note["gain"] == pytest.approx(note["given"], abs=1e-6)  # no damping: one mass's gain is the other's loss
    assert f"handed {note['gain']:.1f} J" in note["text"]
    assert note["rate"] == pytest.approx(abs(res.y[i, 3]), rel=0.02)


def test_divergence_note_matches_an_independent_twin():
    cfg = SimConfig()
    r = story.tell(cfg)
    note = next(n for n in r["notes"] if n["kind"] == "diverge")
    y0 = np.array([cfg.initial.state(), cfg.initial.state()])
    y0[1, 0] += r["twin_offset_rad"]
    t, Y = ensemble.integrate_batch(cfg.physical, y0, 30, 1e-3, 1 / 200)
    d = physics.state_distance(Y[:, 1], Y[:, 0], physics.natural_time_scale(cfg.physical))
    assert note["diverged_t"] == pytest.approx(t[np.argmax(d > 0.5)], abs=0.02)
    burst = next(n for n in r["notes"] if n["kind"] == "sensitive")
    a, b = np.searchsorted(t, burst["from"]), np.searchsorted(t, burst["t"])
    assert burst["growth"] == pytest.approx(d[b] / d[a], rel=0.1) and burst["t"] <= note["t"] + 0.01


def test_quiet_run_is_not_dramatized():
    r = story.tell(SimConfig(initial=Initial(8, 6)))
    assert r["counts"] == {"flip": 0, "near_miss": 0, "swap": 0}
    assert [n["kind"] for n in r["notes"]] == ["diverge"] and r["notes"][0]["diverged_t"] is None


def test_near_miss_is_a_real_turn_near_the_top():
    cfg = SimConfig()
    res = simulate(cfg)
    miss = next(n for n in story.tell(cfg)["notes"] if n["kind"] == "near_miss")
    i = np.searchsorted(res.t, miss["t"])
    th = res.y[max(0, i - 40):i + 40, miss["arm"] - 1]
    closest = 180 - np.max(np.abs(np.degrees(physics.wrap_angle(th))))
    assert closest == pytest.approx(miss["short_by_deg"], abs=0.05)
    assert abs(physics.wrap_angle(th[-1])) < abs(physics.wrap_angle(th[40]))  # fell back


@pytest.mark.parametrize("cfg", [SimConfig(DRIVEN), SimConfig(Physical(damping1=2, damping2=2)),
                                 SimConfig(initial=Initial(0, 0)), SimConfig(numerics=Numerics(t_max=0.2))])
def test_notes_work_for_any_run(cfg):
    r = api.story_notes({"config": cfg.to_dict()})
    json.dumps(r, allow_nan=False)
    ts = [n["t"] for n in r["notes"]]
    assert ts == sorted(ts) and len(ts) <= 14
    for n in r["notes"]:
        assert not re.search("nan|inf ", n["text"]) and n["from"] <= n["t"]
        if cfg.physical.has_forcing:
            assert "handed" not in n["text"] and "through the rod" not in n["text"]
