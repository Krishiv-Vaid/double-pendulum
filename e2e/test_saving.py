"""Saving, loading, sharing and every export, through the real buttons."""

import csv
import io
import json
import zipfile

import pytest
from conftest import state, wait_sim, wait_state
from PIL import Image


def click(page, name, scope="#view", exact=True):
    page.locator(scope).get_by_role("button", name=name, exact=exact).first.click()


def grab(page, name, scope="#view", timeout=60_000):
    with page.expect_download(timeout=timeout) as d:
        click(page, name, scope)
    with open(d.value.path(), "rb") as f:
        return d.value.suggested_filename, f.read()


def quick(page, t_max=3, theta1=77):
    """A short, recognisable run."""
    page.evaluate(f"""async () => {{ const {{ setConfig, state }} = await import('/js/state.js');
      const c = JSON.parse(JSON.stringify(state.config)); c.numerics.t_max = {t_max}; c.initial.theta1_deg = {theta1};
      setConfig(c); }}""")
    wait_state(page, f"state.sim && Math.abs(state.sim.tEnd - {t_max}) < 0.01 "
                     f"&& state.sim.config.initial.theta1_deg === {theta1}")


def test_notebook_saves_loads_exports_imports_and_deletes(open_page, tmp_path):
    page = open_page("playground")
    wait_sim(page)
    quick(page, theta1=77)
    page.evaluate("location.hash = '#/experiments'")
    click(page, "Save current experiment")
    page.get_by_label("Name", exact=True).fill("Round trip")
    page.get_by_label("Tags (comma separated)").fill("e2e")
    click(page, "Save", scope=".modal")
    card = page.locator("article.card", has_text="Round trip")
    card.wait_for()

    name, raw = grab(page, "JSON", scope="article.card:has-text('Round trip')")
    saved = json.loads(raw)
    assert name == "Round-trip.json" and saved["config"]["initial"]["theta1_deg"] == 77 and saved["tags"] == ["e2e"]

    quick(page, theta1=10)
    page.reload()  # what was saved must come from disk, not from memory
    card.get_by_role("button", name="Load").click()
    wait_state(page, "state.sim && state.sim.config.initial.theta1_deg === 77 && location.hash === '#/playground'")

    page.evaluate("location.hash = '#/experiments'")
    page.on("dialog", lambda d: d.accept())
    card.get_by_role("button", name="Delete").click()
    card.wait_for(state="detached")
    f = tmp_path / "saved.json"
    f.write_bytes(raw)
    page.locator("#view input[type=file]").set_input_files(str(f))
    card.wait_for()
    assert "77°" in card.inner_text()
    card.get_by_role("button", name="Delete").click()
    card.wait_for(state="detached")


def test_comparing_two_saved_runs(open_page):
    page = open_page("playground")
    wait_sim(page)
    ids = page.evaluate("""async () => { const { api } = await import('/js/api.js');
      const { state } = await import('/js/state.js');
      const out = []; for (const a of [30, 31]) { const c = JSON.parse(JSON.stringify(state.config));
        c.initial.theta1_deg = a; c.numerics.t_max = 2;
        out.push((await api.post('/api/experiments', { name: `cmp ${a}`, config: c })).id); } return out; }""")
    page.evaluate("location.hash = '#/experiments'")
    for a in (30, 31):
        page.locator("article.card", has_text=f"cmp {a}").get_by_label("Select for comparison").check()
    page.get_by_text("Compare: cmp", exact=False).wait_for()
    page.wait_for_function("document.querySelectorAll('.split canvas').length === 2")
    page.evaluate("async (ids) => { const { api } = await import('/js/api.js');"
                  " for (const i of ids) await api.del(`/api/experiments/${i}`); }", ids)


def test_share_link_reproduces_the_run(open_page):
    page = open_page("export")
    wait_sim(page)
    quick(page, theta1=42)
    page.evaluate("navigator.clipboard.writeText = async (t) => { window.copied = t; }")
    click(page, "Copy share link")
    page.wait_for_function("window.copied")
    url = page.evaluate("window.copied")
    other = page.context.new_page()  # a fresh tab, as for someone who was sent the link
    other.goto(url)
    wait_state(other, "state.sim && state.sim.config.initial.theta1_deg === 42")


def test_export_csv_bundle_and_png(open_page):
    page = open_page("export")
    wait_sim(page)
    quick(page)
    _, raw = grab(page, "CSV (all columns with units)")
    rows = [r for r in csv.reader(io.StringIO(raw.decode())) if r and not r[0].startswith("#")]
    assert len(rows) > 100 and len({len(r) for r in rows}) == 1
    assert float(rows[-1][0]) == pytest.approx(3, abs=0.02)
    _, raw = grab(page, "Experiment bundle (.json)")
    assert json.loads(raw)["config"]["initial"]["theta1_deg"] == 77


@pytest.mark.parametrize("kind", ["gif", "png-seq"])
def test_export_animation(open_page, kind):
    page = open_page("export")
    wait_sim(page)
    quick(page, t_max=1)
    page.get_by_label("Format").select_option(kind)
    name, raw = grab(page, "Export", timeout=90_000)
    if kind == "gif":
        im = Image.open(io.BytesIO(raw))
        assert im.format == "GIF" and im.n_frames > 5
        frames = [im.seek(k) or im.convert("L").tobytes() for k in (0, im.n_frames // 2)]
        assert frames[0] != frames[1]  # it moves
    else:
        z = zipfile.ZipFile(io.BytesIO(raw))
        pngs = [n for n in z.namelist() if n.endswith(".png")]
        assert z.testzip() is None and len(pngs) > 5
        Image.open(io.BytesIO(z.read(pngs[0]))).verify()


def test_studio_png_svg_and_gallery(open_page):
    page = open_page("studio")
    wait_sim(page)
    quick(page)
    size = page.get_by_label("Resolution").first
    w, h = min((o.split("x") for o in size.evaluate("e => [...e.options].map((o) => o.value)")),
               key=lambda s: int(s[0]) * int(s[1]))
    size.select_option(f"{w}x{h}")
    _, raw = grab(page, "PNG")
    im = Image.open(io.BytesIO(raw)).convert("L")
    assert im.size == (int(w), int(h)) and im.getextrema()[1] - im.getextrema()[0] > 60
    _, raw = grab(page, "SVG (vector)")
    assert raw.lstrip().startswith((b"<svg", b"<?xml")) and b"<path" in raw
    click(page, "Save to gallery")
    for _ in range(200):
        if page.evaluate("async () => (await (await fetch('/api/gallery')).json()).artworks.length"):
            break
        page.wait_for_timeout(100)
    page.evaluate("location.hash = '#/gallery'")
    page.wait_for_function("(document.querySelector('#view img.thumb') || {}).naturalWidth > 0")
    _, raw = grab(page, "Config")
    assert json.loads(raw)["config"]["initial"]["theta1_deg"] == 77
    page.locator("#view").get_by_role("button", name="Reproduce").first.click()
    wait_state(page, "location.hash === '#/studio' && state.sim.config.initial.theta1_deg === 77")


def test_phase_figure(open_page):
    page = open_page("phase")
    wait_sim(page)
    _, raw = grab(page, "Export figure (PNG)")
    assert Image.open(io.BytesIO(raw)).size[0] > 800


def test_settings_survive_a_reload(open_page):
    page = open_page("playground")
    wait_sim(page)
    page.keyboard.press("t")
    page.reload()
    wait_sim(page)
    assert page.locator("html").get_attribute("data-theme") == "light"
    assert state(page, "state.sim.n") > 100
