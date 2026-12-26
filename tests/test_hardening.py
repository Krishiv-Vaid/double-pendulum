"""Regression tests for the request checks, forced maps, the map cache and the energy diagnostics."""

import base64
import http.client
import io
import json
import re
import shutil
import subprocess
import sys
import threading
from pathlib import Path

import numpy as np
import pytest

from pendulum_sim import Initial, Numerics, Physical, SimConfig, cli, simulate
from pendulum_sim.analysis import events
from pendulum_sim.app import api
from pendulum_sim.app.server import make_server, trusted_hostnames
from pendulum_sim.experiments import maps

ROOT = Path(__file__).resolve().parents[1]
JSON = {"Content-Type": "application/json"}


# ---------------------------------------------------------------- request checks


@pytest.fixture(scope="module")
def port(tmp_path_factory):
    mp = pytest.MonkeyPatch()
    mp.setenv("PENDULUM_SIM_HOME", str(tmp_path_factory.mktemp("home")))
    httpd = make_server("127.0.0.1", 0, quiet=True, allow_hosts=["lab.example"])
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    yield httpd.server_port
    httpd.shutdown()
    httpd.server_close()
    mp.undo()


def send(port, method, path, headers=None, body=None, host=None):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
    c.putrequest(method, path, skip_host=True)
    if host is not False:
        c.putheader("Host", host or f"127.0.0.1:{port}")
    for k, v in (headers or {}).items():
        c.putheader(k, v)
    data = body if isinstance(body, bytes) else json.dumps(body).encode() if body is not None else b""
    c.putheader("Content-Length", str(len(data)))
    c.endheaders(data)
    r = c.getresponse()
    out = r.status, r.read(), r.headers
    c.close()
    return out


API_ROUTES = [
    ("GET", "/api/meta"), ("GET", "/api/presets"), ("GET", "/api/challenges"), ("GET", "/api/experiments"),
    ("GET", "/api/experiments/0123456789ab"), ("GET", "/api/gallery"), ("GET", "/api/gallery/0123456789ab/image"),
    ("GET", "/api/jobs"), ("GET", "/api/jobs/x"), ("GET", "/api/encode/x/file"), ("HEAD", "/api/meta"),
    ("POST", "/api/simulate"), ("POST", "/api/jobs/map"), ("POST", "/api/challenges/flip"),
    ("POST", "/api/experiments"), ("POST", "/api/gallery"), ("POST", "/api/export/csv"),
    ("POST", "/api/encode/start"), ("POST", "/api/encode/x/frame"), ("POST", "/api/encode/x/finish"),
    ("PUT", "/api/experiments/0123456789ab"), ("DELETE", "/api/experiments/0123456789ab"),
    ("DELETE", "/api/jobs/x"), ("DELETE", "/api/gallery/0123456789ab"), ("DELETE", "/api/encode/x"),
    ("GET", "//api/meta"),
]


@pytest.mark.parametrize("method,path", API_ROUTES)
def test_every_api_route_rejects_unknown_host_and_origin(port, method, path):
    body = {} if method in ("POST", "PUT") else None
    assert send(port, method, path, JSON, body, host="evil.example")[0] == 403
    assert send(port, method, path, JSON, body, host=False)[0] == 403
    for origin in ("https://evil.example", "null", f"http://localhost:{port + 1}",
                   f"http://127.0.0.1:{port}.evil.example"):
        assert send(port, method, path, JSON | {"Origin": origin}, body)[0] == 403, origin
    assert send(port, method, path, JSON | {"Sec-Fetch-Site": "cross-site"}, body)[0] == 403


def test_same_origin_and_non_browser_clients_are_accepted(port):
    for host in (f"127.0.0.1:{port}", f"localhost:{port}", "localhost", f"[::1]:{port}", f"lab.example:{port}"):
        assert send(port, "GET", "/api/meta", host=host)[0] == 200, host
        assert send(port, "GET", "/api/meta", {"Origin": f"http://{host}"}, host=host)[0] == 200, host
    status, _, headers = send(port, "GET", "/api/meta")
    assert "chaos" not in headers["Server"].lower()


@pytest.mark.parametrize("path", ["/api/simulate", "/api/jobs/map", "/api/experiments", "/api/challenges/flip",
                                  "/api/export/csv", "/api/encode/start", "/api/encode/x/finish", "/api/gallery"])
def test_json_routes_require_json_content_type(port, path):
    for headers in ({}, {"Content-Type": "text/plain"}, {"Content-Type": "application/x-www-form-urlencoded"}):
        assert send(port, "POST", path, headers, {})[0] == 415
    assert send(port, "POST", path, {"Content-Type": "application/json; charset=utf-8"}, b"{")[0] in (400, 404)


def test_binary_frame_upload_still_works(port):
    from PIL import Image

    status, raw, _ = send(port, "POST", "/api/encode/start", JSON,
                          {"format": "gif", "fps": 10, "width": 32, "height": 32})
    assert status == 200
    buf = io.BytesIO()
    Image.new("RGB", (32, 32), "white").save(buf, "PNG")
    url = f"/api/encode/{json.loads(raw)['id']}"
    for ctype in ("image/png", "application/octet-stream"):
        assert send(port, "POST", url + "/frame", {"Content-Type": ctype}, buf.getvalue())[0] == 200
    assert send(port, "POST", url + "/finish", JSON, {})[0] == 200
    assert send(port, "DELETE", url)[0] == 200


def test_host_option_trusts_its_own_names():
    import socket

    assert "192.168.1.20" in trusted_hostnames("192.168.1.20")
    assert "evil.example" not in trusted_hostnames("0.0.0.0")
    assert socket.gethostname().lower() in trusted_hostnames("0.0.0.0")
    assert "lab.example" in trusted_hostnames("127.0.0.1", ["Lab.Example:8080"])
    # bound to every interface: the address the client connected to is accepted, others are not
    httpd = make_server("0.0.0.0", 0, quiet=True)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    try:
        c = http.client.HTTPConnection("127.0.0.2", httpd.server_port, timeout=10)
        try:
            c.request("GET", "/api/meta")
        except OSError:
            pytest.skip("127.0.0.2 is not a loopback address on this platform")
        assert c.getresponse().status == 200
        assert send(httpd.server_port, "GET", "/api/meta", host="127.0.0.3")[0] == 403
    finally:
        httpd.shutdown()
        httpd.server_close()


# ---------------------------------------------------------------- forced maps


def _flip_times_by_direct_simulation(spec):
    t1, t2 = spec.axes()
    out = np.empty((spec.ny, spec.nx))
    for j in range(spec.ny):
        for i in range(spec.nx):
            r = simulate(SimConfig(spec.physical, Initial(t1[i], t2[j]),
                                   Numerics(t_max=spec.t_max, dt=spec.dt, output_dt=spec.dt)))
            out[j, i] = events.first_flip_time(r.t, r.y)
    return out


@pytest.mark.parametrize("physical", [
    Physical(drive_amplitude=20, drive_frequency=3.0),
    Physical(drive_amplitude=20, drive_frequency=3.0, drive_phase=1.2, damping1=0.3, damping2=0.1),
    Physical(damping1=0.02, damping2=0.02),
])
def test_forced_first_flip_map_matches_direct_simulation(physical):
    spec = maps.MapSpec(nx=5, ny=4, theta1_range=(-170, 170), theta2_range=(-150, 150), t_max=8.0, dt=0.005,
                        physical=physical)
    m = maps.compute_map(spec, workers=1, use_cache=False)
    ref = _flip_times_by_direct_simulation(spec)
    assert np.array_equal(np.isnan(m), np.isnan(ref))
    ok = ~np.isnan(ref)
    assert ok.any() and np.all(np.abs(m[ok] - ref[ok]) <= spec.dt + 1e-9)


def test_drive_can_flip_a_pixel_below_the_flip_energy():
    p = Physical(drive_amplitude=20, drive_frequency=3.0)
    spec = maps.MapSpec(nx=3, ny=3, theta1_range=(-20, 20), theta2_range=(-20, 20), physical=p)
    E = maps.compute_map(maps.MapSpec(**{**spec.__dict__, "observable": "energy"}), workers=1, use_cache=False)
    assert np.all(E < maps.min_flip_energy(p))  # the old shortcut skipped all of these
    assert np.all(np.isfinite(maps.compute_map(spec, workers=1, use_cache=False)))


def test_api_and_cli_accept_forced_maps(tmp_path, monkeypatch):
    monkeypatch.setattr(maps, "CACHE_DIR", tmp_path / "cache")
    phys = {"damping1": 0.1, "damping2": 0.1, "drive_amplitude": 20.0, "drive_frequency": 3.0}
    r = api.chaos_map({"config": {"physical": phys}, "nx": 6, "ny": 6, "t_max": 5, "dt": 0.01})
    assert r["spec"]["physical"]["drive_amplitude"] == 20.0 and r["nan_fraction"] < 1
    out = tmp_path / "m.png"
    cli.main(["map", "--res", "6", "--t-max", "5", "--dt", "0.01", "--damping", "0.1", "--drive-amplitude", "20",
              "--drive-frequency", "3", "-o", str(out)])
    data = np.load(out.with_suffix(".npy"))
    got = np.frombuffer(base64.b64decode(r["data"]), dtype="<f4").reshape(6, 6)
    assert np.allclose(data, got, equal_nan=True, atol=1e-6)
    assert out.exists() and json.loads(Path(f"{out}.json").read_text())["physical"]["damping2"] == 0.1


# ---------------------------------------------------------------- map cache


def test_cache_key_includes_solver_version(tmp_path, monkeypatch):
    monkeypatch.setattr(maps, "CACHE_DIR", tmp_path)
    spec = maps.MapSpec(nx=3, ny=3, t_max=0.5, dt=0.01, observable="max_omega")
    before = spec.digest()
    good = maps.compute_map(spec, workers=1)
    np.save(tmp_path / f"{before}.npy", good + 1)  # pretend an older solver wrote this
    monkeypatch.setattr(maps, "SOLVER_VERSION", maps.SOLVER_VERSION + 1)
    assert spec.digest() != before
    assert np.array_equal(maps.compute_map(spec, workers=1), good)


def test_cache_write_is_atomic_and_bad_files_are_recomputed(tmp_path, monkeypatch):
    monkeypatch.setattr(maps, "CACHE_DIR", tmp_path)
    spec = maps.MapSpec(nx=3, ny=3, t_max=0.5, dt=0.01, observable="max_omega")
    path = tmp_path / f"{spec.digest()}.npy"
    path.write_bytes(b"\x93NUMPY truncated")
    good = maps.compute_map(spec, workers=1)
    assert np.array_equal(np.load(path), good)

    def crash(fh, arr):
        fh.write(b"half a file")
        raise RuntimeError("disk trouble")

    path.unlink()
    monkeypatch.setattr(maps.np, "save", crash)
    with pytest.raises(RuntimeError):
        maps.compute_map(spec, workers=1)
    assert list(tmp_path.iterdir()) == []  # neither a partial map nor a stray temporary file


# ---------------------------------------------------------------- energy error


def test_energy_error_relative_to_characteristic_energy():
    r = simulate(SimConfig(numerics=Numerics(t_max=10.0)))
    p = r.p
    e_char = (p.m1 + p.m2) * p.g * p.L1 + p.m2 * p.g * p.L2
    E = r.energy["E"]
    assert np.allclose(r.energy_error_char, (E - E[0]) / e_char, atol=0, rtol=1e-12)
    # the default start has E0 near zero: dividing by it inflates the error by E_char/|E0| ~ 200
    s = r.summary()
    ratio = s["max_abs_rel_energy_error"] / s["max_abs_energy_error_char"]
    assert ratio == pytest.approx(e_char / abs(E[0]), rel=1e-9) and ratio > 100
    assert s["energy_error_kind"] == "(E-E0)/|E0|" and s["energy_error_char_kind"] == "(E-E0)/E_char"


def test_energy_error_char_reaches_api_and_csv():
    cfg = SimConfig(numerics=Numerics(t_max=1.0)).to_dict()
    r = api.simulate({"config": cfg})
    assert len(r["energy_error_char"]) == len(r["energy_error"])
    assert r["energy_error_char_kind"] == "(E-E0)/E_char"
    _, text = api.export_csv({"config": cfg})
    header = next(line for line in text.splitlines() if not line.startswith("#")).split(",")
    assert header[-2:] == ["dE_rel", "dE_char"]


def test_forced_run_uses_balance_residual_for_both():
    r = simulate(SimConfig(Physical(damping1=0.2), numerics=Numerics(t_max=3.0)))
    assert np.array_equal(r.energy_error_char, r.relative_energy_error)
    assert r.energy_error_kind == r.energy_error_char_kind == "balance residual / E_char"


# ---------------------------------------------------------------- names, docs, CI


def test_no_old_project_name_left():
    files = subprocess.run(["git", "ls-files"], cwd=ROOT, capture_output=True, text=True).stdout.split("\n")
    old = re.compile("chaos" + r"[ _-]?" + "lab", re.I)
    checked = 0
    for name in files:
        f = ROOT / name
        if f.suffix in {".py", ".js", ".html", ".css", ".md", ".toml", ".yml", ".json"} and f.is_file():
            checked += 1
            assert not old.search(f.read_text(encoding="utf-8")), name
    if not checked:
        pytest.skip("not a git checkout")


def test_readme_test_count_is_current():
    out = subprocess.run([sys.executable, "-m", "pytest", "--collect-only", "-q", "-p", "no:cacheprovider", "tests"],
                         cwd=ROOT, capture_output=True, text=True).stdout
    collected = int(re.search(r"(\d+) tests collected", out).group(1))
    stated = int(re.search(r"\*\*Engineering\*\* \| (\d+) tests", (ROOT / "README.md").read_text()).group(1))
    assert stated == collected


def test_ci_covers_every_supported_python_and_stays_manual():
    ci = (ROOT / ".github/workflows/ci.yml").read_text()
    lowest = re.search(r'requires-python = ">=([\d.]+)"', (ROOT / "pyproject.toml").read_text()).group(1)
    assert f'"{lowest}"' in ci
    active = [line for line in ci.splitlines() if not line.lstrip().startswith("#")]
    trigger = "\n".join(active).split("jobs:")[0]
    assert "workflow_dispatch" in trigger and "push" not in trigger and "pull_request" not in trigger


@pytest.mark.skipif(not shutil.which("node"), reason="needs Node.js")
def test_share_links_keep_the_page_path():
    """On GitHub Pages the app lives under /double-pendulum/; links must keep that path."""
    code = """
    globalThis.location = {origin: "https://x.test", pathname: "/double-pendulum/"};
    globalThis.document = {documentElement: {dataset: {}}};
    globalThis.localStorage = {getItem: () => null, setItem() {}};
    const s = await import(process.argv[1]);
    const c = s.cloneDeep(s.DEFAULT_CONFIG); c.initial.theta1_deg = 12.5;
    const url = s.encodeShare(c, s.DEFAULT_VISUAL);
    console.log(JSON.stringify([url, s.decodeShare(new URL(url).hash).config.initial.theta1_deg]));
    """
    mod = (ROOT / "pendulum_sim/app/static/js/state.js").as_uri()
    out = subprocess.run(["node", "--input-type=module", "-e", code, mod], capture_output=True, text=True)
    url, theta = json.loads(out.stdout or f"[{json.dumps(out.stderr)}, null]")
    assert url.startswith("https://x.test/double-pendulum/#share=") and theta == 12.5
