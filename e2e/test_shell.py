"""Shell: every view in both themes and three sizes, theme and focus controls, keyboard."""

from pathlib import Path

import pytest
from conftest import VIEWS, state, wait_sim

# Returns the elements below 4.5:1.
CONTRAST_JS = (Path(__file__).parent / "contrast.js").read_text()
OVERFLOW_JS = """() => [...document.querySelectorAll('#app *')].filter((e) => {
  const r = e.getBoundingClientRect();
  return r.width && !e.closest('.tabs, .table-wrap, .eq, svg') && r.right > innerWidth + 1;
}).slice(0, 3).map((e) => `${e.tagName}.${e.className}`)"""


@pytest.mark.parametrize("theme", ["dark", "light"])
@pytest.mark.parametrize("view", VIEWS)
def test_view_renders_accessibly(open_page, view, theme):
    page = open_page(view, theme)
    page.wait_for_timeout(900)
    assert page.locator("#view-title").inner_text()
    assert page.locator(".note.err").count() == 0
    assert page.evaluate(CONTRAST_JS) == []
    unnamed = page.evaluate("""() => [...document.querySelectorAll('button, input, select, textarea, [role=slider]')]
        .filter((e) => e.getBoundingClientRect().width && !(e.textContent.trim() || e.getAttribute('aria-label')
            || (e.labels && e.labels.length) || e.placeholder))
        .map((e) => e.outerHTML.slice(0, 120))""")
    assert unnamed == []


@pytest.mark.parametrize("size", [(1440, 900), (1024, 768), (390, 844)])
@pytest.mark.parametrize("view", VIEWS)
def test_view_fits_the_viewport(open_page, view, size):
    page = open_page(view, size=size)
    page.wait_for_timeout(700)
    assert page.evaluate(OVERFLOW_JS) == []


@pytest.mark.parametrize("size,share", [((1440, 900), 0.4), ((1024, 768), 0.4), ((390, 844), 0.35)])
def test_stage_is_the_largest_thing_on_screen(open_page, size, share):
    page = open_page(size=size)
    box = page.locator(".stage").bounding_box()
    assert box["y"] < 80, "the stage starts above the fold"
    assert box["width"] * box["height"] > share * size[0] * size[1]


def test_theme_modes_and_accent_persist(open_page):
    page = open_page(theme=None, scheme="light")
    html = page.locator("html")
    assert html.get_attribute("data-theme") == "dark"
    page.click("#btn-appearance")
    page.get_by_role("button", name="System").click()
    assert html.get_attribute("data-theme") == "light"
    page.emulate_media(color_scheme="dark")
    page.wait_for_function("document.documentElement.dataset.theme === 'dark'")  # the change arrives as an event
    page.get_by_role("button", name="Light").click()
    page.get_by_role("button", name="Sky").click()
    # The saved choice is applied by the head script, before the stylesheet paints.
    page.reload(wait_until="commit")
    page.wait_for_selector("body", state="attached")
    assert page.evaluate("({...document.documentElement.dataset})") == {"theme": "light", "accent": "blue"}


def test_canvas_colours_follow_theme_and_accent(open_page):
    page = open_page()
    wait_sim(page)
    pixel = "[...document.querySelector('.stage canvas').getContext('2d').getImageData(3, 200, 1, 1).data]"
    mean = f"(p => (p[0] + p[1] + p[2]) / 3)({pixel})"
    page.wait_for_function(f"(m => m > 15 && m < 40)({mean})")
    page.keyboard.press("t")
    page.wait_for_function(f"{mean} > 240")


def test_focus_mode_and_side_panels(open_page):
    page = open_page()
    before = page.locator(".stage").bounding_box()["width"]
    page.get_by_role("button", name="Setup").click()
    assert not page.locator(".ws-left").is_visible()
    assert page.locator(".stage").bounding_box()["width"] > before + 200
    page.keyboard.press("z")
    assert not page.locator(".nav").is_visible() and not page.locator(".topbar").is_visible()
    assert page.locator(".transport").is_visible()
    page.keyboard.press("Escape")
    assert page.locator(".nav").is_visible()
    page.reload()
    page.wait_for_selector(".ws")
    assert not page.locator(".ws-left").is_visible(), "panel choice is remembered"


def test_keyboard_playback_and_navigation(open_page):
    page = open_page()
    wait_sim(page)
    page.keyboard.press("Space")
    page.wait_for_timeout(400)
    page.keyboard.press("Space")
    t = state(page, "clock.t")
    assert t > 0.1 and not state(page, "clock.playing")
    page.keyboard.press("ArrowRight")
    assert state(page, "clock.t") > t
    page.locator(".timeline canvas").focus()
    page.keyboard.press("End")
    page.wait_for_selector('.timeline canvas[aria-valuenow="30"]')
    page.locator("body").press("4")
    page.wait_for_function("document.title.startsWith('Fractal')")
    page.keyboard.press("Control+k")
    page.keyboard.type("academy")
    page.keyboard.press("Enter")
    page.wait_for_function("document.title.startsWith('Academy')")


def test_visible_focus_ring(open_page):
    page = open_page()
    page.keyboard.press("Tab")
    page.keyboard.press("Tab")
    page.evaluate("window.cs = getComputedStyle(document.activeElement)")
    style = page.evaluate("[cs.outlineStyle, cs.outlineWidth]")
    assert style == ["solid", "2px"]


def test_phone_menu_reaches_every_view(open_page):
    page = open_page(size=(390, 844))
    page.get_by_role("button", name="More").click()
    assert page.locator(".sheet .nav-item").count() == len(VIEWS)
    page.locator(".sheet").get_by_role("button", name="Academy").click()
    page.wait_for_function("document.title.startsWith('Academy')")


def test_reduced_motion_follows_the_system(browser, base_url):
    ctx = browser.new_context(reduced_motion="reduce")
    page = ctx.new_page()
    page.goto(base_url)
    assert "reduced-motion" in page.locator("html").get_attribute("class")
    ctx.close()


def test_visual_controls_follow_changes_made_elsewhere(open_page):
    page = open_page("studio")
    wait_sim(page)
    state(page, "setVisual({ trail: 'exposure', trailWidth: 3.5 })")
    assert page.get_by_label("Trail mode").input_value() == "exposure"
    assert page.get_by_label("Trail width value").input_value() == "3.5"


def test_grab_hint_never_overlaps_a_caption(open_page):
    page = open_page("playground")
    page.wait_for_selector(".notes .why-text")
    state(page, "(jumpTo(2.8), setPlaying(true))")
    page.wait_for_selector(".why.show")
    seen = page.evaluate("""() => new Promise((done) => {
      let worst = 0, stopped = false; const t0 = performance.now();
      const o = (s) => +getComputedStyle(document.querySelector(s)).opacity;
      const tick = () => { worst = Math.max(worst, Math.min(o('.why'), o('.grab-hint')));
        if (!stopped && performance.now() - t0 > 300) {
          stopped = true; import('/js/sim.js').then((m) => m.setPlaying(false)); }
        if (performance.now() - t0 > 1200) done(worst); else requestAnimationFrame(tick); }; tick(); })""")
    assert seen < 0.1


def test_a_saved_accent_that_no_longer_exists_becomes_the_default(open_page):
    page = open_page("playground", accent="amber")
    wait_sim(page)
    assert page.locator("html").get_attribute("data-accent") == "lavender"
    page.click("#btn-appearance")
    assert page.get_by_role("button", name="Lavender").get_attribute("aria-pressed") == "true"
