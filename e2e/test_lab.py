"""Physics Lab: every experiment runs, explains itself and exports; files reopen."""

import csv
import io
import json

import pytest
from conftest import state

EXPERIMENTS = ["compare", "bifurcation", "section", "spectrum", "horizon", "modes",
               "landscape", "sweeps", "integrators", "chain", "pivot"]
# Smaller settings so the suite stays quick; the numerics are tested in tests/test_lab.py.
FAST = {"bifurcation": {"Drive torque from": "17", "Drive torque to": "22"}, "section": {"Watch for": "60"},
        "spectrum": {"Averaging time": "10"}, "horizon": {"Averaging time": "10"}, "integrators": {"Run for": "3"},
        "sweeps": {"Run each for": "2"}, "chain": {"Run for": "3"}, "pivot": {"Run for": "3"}}


def run(page, name):
    for label, value in FAST.get(name, {}).items():
        box = page.get_by_label(f"{label} value", exact=True)
        box.fill(value)
        box.press("Tab")
    if page.locator(".lab-centre.before").count():
        page.locator(".runbar .btn.primary").click()
    page.wait_for_selector(".lab-centre:not(.before):not(.busy) .stat", timeout=60_000)


def download(page, button):
    with page.expect_download() as d:
        page.get_by_role("button", name=button, exact=True).click()
    return open(d.value.path(), "rb").read()


@pytest.mark.parametrize("name", EXPERIMENTS)
def test_experiment_runs_explains_and_exports(open_page, name):
    page = open_page(f"lab/{name}")
    run(page, name)
    assert page.locator(".stat .v").count() >= 3
    text = page.locator(".meaning").inner_text()
    assert len(text) > 80 and "undefined" not in text and "NaN" not in text and "null" not in text
    assert "NaN" not in page.locator(".stats").inner_text()

    png = download(page, "PNG")
    assert png[:8] == b"\x89PNG\r\n\x1a\n" and int.from_bytes(png[16:20], "big") > 1000

    rows = [r for r in csv.reader(io.StringIO(download(page, "CSV").decode())) if not r[0].startswith("#")]
    assert len(rows) > 10 and all(len(r) == len(rows[0]) for r in rows)

    cfg = json.loads(download(page, "Config"))
    assert cfg["format"] == "double-pendulum-lab" and cfg["experiment"] == name and cfg["request"]


def test_picker_lists_every_experiment(open_page):
    page = open_page("lab")
    assert page.locator(".lab-card").count() == len(EXPERIMENTS)
    page.get_by_role("link", name="Bifurcation diagram").click()
    page.wait_for_selector(".lab-setup")
    page.get_by_role("link", name="All experiments").click()
    page.wait_for_selector(".lab-card")


def test_config_file_reopens_with_the_same_result(open_page, tmp_path):
    page = open_page("lab/spectrum")
    run(page, "spectrum")
    before = page.locator(".stats").inner_text()
    f = tmp_path / "lab.json"
    f.write_bytes(download(page, "Config"))
    other = open_page("lab")
    with other.expect_file_chooser() as fc:
        other.get_by_role("button", name="Open lab file").click()
    fc.value.set_files(str(f))
    other.wait_for_selector(".lab-centre:not(.before):not(.busy) .stat", timeout=60_000)
    assert other.locator(".stats").inner_text() == before


def test_compare_plays_both_runs_on_one_clock_and_shows_the_diff(open_page):
    page = open_page("lab/compare")
    assert page.locator(".diff .changed").count() == 1
    run(page, "compare")
    b = page.get_by_label("θ₁(0) in run B")
    b.fill("120")
    b.press("Tab")
    assert "Run again" in page.locator(".runbar").inner_text()
    assert "Settings changed" in page.locator(".runbar").inner_text()
    page.locator(".runbar .btn.primary").click()
    page.wait_for_function("document.querySelector('.meaning').innerText.includes('identical')")


def test_section_dots_follow_the_clock(open_page):
    page = open_page("lab/section")
    run(page, "section")
    scrub = page.locator(".lab-area .transport input[type=range]")

    def dots(at, wanted):
        scrub.evaluate("(e, v) => { e.value = v; e.dispatchEvent(new Event('input', {bubbles: true})); }", at)
        page.wait_for_function(f"(n => {wanted})(parseInt(document.querySelector('.hud .big').innerText))")

    total = int(page.locator(".stat .v").first.inner_text())
    dots(0, "n === 0")
    dots(500, f"n > 0 && n < {total}")
    dots(1000, f"n === {total}")


def test_bifurcation_pick_opens_that_pendulum(open_page):
    page = open_page("lab/bifurcation")
    run(page, "bifurcation")
    page.locator(".lab-area .chart canvas").first.click(position={"x": 300, "y": 150})
    page.get_by_role("button", name="Live section").click()
    page.wait_for_function("location.hash === '#/lab/section'")
    p = state(page, "state.config.physical")
    assert 17 <= p["drive_amplitude"] <= 22 and p["damping1"] == 2


def test_errors_are_shown_and_recoverable(open_page):
    page = open_page("lab/bifurcation")
    lo = page.get_by_label("Drive torque from value")
    lo.fill("50")
    lo.press("Tab")
    error = {"error": "max must be larger than min"}
    page.route("**/api/jobs/bifurcation", lambda r: r.fulfill(status=400, json=error))
    page.locator(".runbar .btn.primary").click()
    page.wait_for_selector(".runbar .note.err")
    assert page.locator(".runbar .btn.primary").is_enabled()
    page.problems.clear()  # the browser logs the deliberate 400
