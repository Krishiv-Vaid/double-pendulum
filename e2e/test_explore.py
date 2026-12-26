"""Live swarm, GPU fractal preview, pixel preview and the guided tour."""

import re

import pytest
from conftest import state, wait_sim, wait_state

GPU_MAP = """async ([observable, physical, view, t_max]) => {
  const { GpuMap, compare } = await import('/js/gpu.js'), { runJob, decodeF32 } = await import('/js/api.js');
  const { state } = await import('/js/state.js');
  const config = JSON.parse(JSON.stringify(state.config)); Object.assign(config.physical, physical);
  const spec = { config, observable, theta1_range: view[0], theta2_range: view[1], nx: 48, ny: 40, t_max, dt: 0.01,
                 omega1: 0.5, omega2: 0 };
  const gpu = GpuMap.create(); if (!gpu) return null;
  const a = await gpu.map(spec), b = decodeF32((await runJob('map', spec).promise).data);
  gpu.destroy();
  return compare(a, b, observable, 0.01); }"""
FULL = [[-180, 180], [-180, 180]]


def test_swarm_runs_and_spreads(open_page):
    page = open_page("swarm")
    n = page.get_by_label("Pendulums value", exact=True)
    n.fill("400")
    n.press("Tab")
    spread = page.get_by_label("Spread of θ₁(0) value")
    spread.fill("20")
    spread.press("Tab")
    page.wait_for_function("document.querySelector('.hud .row').textContent === '400 pendulums'")
    page.wait_for_function("parseInt(document.querySelector('.hud .big').textContent) > 40", timeout=30_000)
    text = page.locator(".readouts").inner_text()
    assert re.search(r"[\d.]+× real time", text) and "of E_char" in text
    page.locator(".stage canvas").first.click()
    page.evaluate("document.activeElement.blur()")
    page.keyboard.press(" ")
    page.wait_for_timeout(100)
    t = page.locator(".transport .time").inner_text()
    page.wait_for_timeout(400)
    assert page.locator(".transport .time").inner_text() == t
    for look in ("rods", "dots", "trails"):
        page.get_by_label("Draw").select_option(look)
        page.wait_for_timeout(80)


@pytest.mark.parametrize(("observable", "physical", "view", "t_max", "least"), [
    ("first_flip", {}, FULL, 3, 0.99),
    ("rotations", {}, FULL, 3, 0.99),
    ("max_omega", {"m1": 2, "L2": 0.6}, FULL, 3, 0.99),
    ("first_flip", {"damping1": 0.2, "damping2": 0.1, "drive_amplitude": 25, "drive_frequency": 3}, FULL, 3, 0.98),
    ("first_flip", {}, [[-120, -100], [50, 70]], 3, 0.98),
])
def test_gpu_preview_agrees_with_python(open_page, observable, physical, view, t_max, least):
    """Short runs, so chaos has not yet amplified the 32-bit rounding: the engines
    must agree almost everywhere, or the shader solves different equations."""
    page = open_page("academy")
    same = page.evaluate(GPU_MAP, [observable, physical, view, t_max])
    if same is None:
        pytest.skip("no WebGL2 float rendering in this browser")
    assert same >= least


def test_wrong_physics_would_be_caught(open_page):
    """The comparison has teeth: 5% more gravity is not 'agreement'."""
    page = open_page("academy")
    same = page.evaluate(GPU_MAP.replace("const a = await gpu.map(spec)",
                                         "const w = JSON.parse(JSON.stringify(spec)); w.config.physical.g *= 1.05;"
                                         "const a = await gpu.map(w)"), ["max_omega", {}, FULL, 3])
    assert same is None or same < 0.5


def test_gpu_preview_is_labelled_and_exports_use_python(open_page):
    page = open_page("fractal")
    page.wait_for_function("document.querySelector('.map-badge').textContent.includes('Python')", timeout=30_000)
    page.get_by_label("Resolution value", exact=True).fill("80")
    page.get_by_label("Resolution value", exact=True).press("Tab")
    page.get_by_label("Integration time T value").fill("2")
    page.get_by_label("Integration time T value").press("Tab")
    page.get_by_label("While exploring").select_option("gpu")
    page.wait_for_function("document.querySelector('.map-badge').textContent.includes('GPU preview')", timeout=30_000)
    assert "lower precision" in page.locator(".map-badge").inner_text()
    page.wait_for_function("document.querySelector('#view').textContent.includes('80×80 on the GPU')", timeout=30_000)
    with page.expect_download() as d:
        page.get_by_role("button", name="CSV", exact=True).click()
    assert len(open(d.value.path()).read().splitlines()) == 80 * 80 + 3
    assert "Python" in page.locator(".map-badge").inner_text()
    page.get_by_label("Observable").select_option("sensitivity")
    page.wait_for_function("document.querySelector('#view').textContent.includes('needs 64-bit')")


def test_without_webgl_python_draws_everything(open_page):
    page = open_page("academy")
    page.evaluate("""() => { const P = HTMLCanvasElement.prototype, f = P.getContext;
      P.getContext = function (k, o) { return k === 'webgl2' ? null : f.call(this, k, o); }; }""")
    page.evaluate("location.hash = '#/fractal'")
    page.wait_for_function("document.querySelector('.map-badge')?.textContent.includes('Python')", timeout=30_000)
    assert page.get_by_label("While exploring").is_disabled()


def test_clicked_pixel_plays_the_pendulum_it_stands_for(open_page):
    page = open_page("fractal")
    page.wait_for_function("document.querySelector('#view').textContent.includes('240×240 in')", timeout=30_000)
    box = page.locator(".map-stage canvas").first.bounding_box()
    page.mouse.click(box["x"] + box["width"] * 0.22, box["y"] + box["height"] * 0.25)
    page.wait_for_selector(".pick-live")
    shown = float(re.search(r"First flip at ([\d.]+) s", page.locator(".pick-text").inner_text())[1])
    pixel = float(re.search(r"([\d.]+) s", page.locator(".kv dd").nth(2).inner_text())[1])
    assert shown == pytest.approx(pixel, abs=0.02)  # the same start and step, not merely a similar one
    t0 = page.locator(".pick-text .mono").inner_text()
    page.wait_for_timeout(400)
    assert page.locator(".pick-text .mono").inner_text() != t0
    page.get_by_label("Close preview").click()
    assert not page.locator(".pick-live").count()


def test_zoom_moves_the_picture_and_recomputes(open_page):
    page = open_page("fractal")
    page.wait_for_function("document.querySelector('#view').textContent.includes('240×240 in')", timeout=30_000)
    box = page.locator(".map-stage canvas").first.bounding_box()
    page.mouse.move(box["x"] + box["width"] * 0.3, box["y"] + box["height"] * 0.3)
    page.mouse.wheel(0, -100)
    page.wait_for_function("[...document.querySelectorAll('.btn')].some((b) => b.textContent === '1.25×')")
    page.wait_for_function("document.querySelector('.map-badge').textContent.includes('Python')")


def test_tour_is_offered_once_and_takes_about_a_minute(open_page):
    page = open_page("playground", tour=True)
    page.get_by_role("button", name="Take the tour").click()
    card = page.get_by_role("dialog", name="Guided tour")
    total = page.evaluate("async () => (await import('/js/tour.js')).STOPS.reduce((s, x) => s + x.s, 0)")
    assert 50 <= total <= 70
    seen = []
    for k in range(6):
        page.wait_for_function(f"document.querySelector('.tour-card').textContent.includes('{k + 1} of 6')")
        page.wait_for_function("getComputedStyle(document.querySelector('.tour-ring')).display !== 'none'")
        box = card.bounding_box()
        assert box["x"] >= 0 and box["y"] >= 0 and box["x"] + box["width"] <= 1440 and box["y"] + box["height"] <= 900
        seen.append(page.evaluate("location.hash"))
        page.get_by_role("button", name="Finish" if k == 5 else "Next").click()
    assert seen == ["#/playground"] * 3 + ["#/swarm", "#/fractal", "#/lab"]
    assert not page.locator(".tour-card").count()
    page.reload()
    wait_sim(page)
    assert not page.locator(".tour-card").count()


def test_tour_moves_on_by_itself_and_can_be_paused_and_left(open_page):
    page = open_page("playground", tour=True, size=(390, 844))
    page.get_by_role("button", name="Take the tour").click()
    page.evaluate("async () => { (await import('/js/tour.js')).STOPS[1].s = 1; }")
    page.locator(".tour-card .primary").click()
    page.mouse.move(5, 5)
    page.wait_for_function("document.querySelector('.tour-card').textContent.includes('3 of 6')")
    page.get_by_role("button", name="Pause", exact=True).click()
    width = page.locator(".tour-bar i").evaluate("e => e.style.width")
    page.wait_for_timeout(300)
    assert page.locator(".tour-bar i").evaluate("e => e.style.width") == width
    page.keyboard.press("Escape")
    assert not page.locator(".tour-card").count()


def test_tour_offer_can_be_declined(open_page):
    page = open_page("playground", tour=True)
    page.get_by_role("button", name="No thanks").click()
    assert page.evaluate("localStorage.getItem('dps.tour')") == "done"
    wait_state(page, "state.sim")
    assert state(page, "clock.playing") is False
