"""Retake the README screenshots from the running app (needs the "e2e" extra).

    python scripts/take_screenshots.py              # -> assets/screenshots/
    python scripts/take_screenshots.py swarm        # only one

Everything shown is computed live by the app; nothing is drawn over or edited.
"""

from __future__ import annotations

import os
import sys
import tempfile
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

OUT = Path(__file__).resolve().parent.parent / "assets" / "screenshots"
RUN = """async (code) => { const m = {...await import('/js/state.js'), ...await import('/js/sim.js')};
  return new Function(...Object.keys(m), code)(...Object.values(m)); }"""


def at(t, visual="{}"):
    """Play for a moment (so trails and notes are drawn as in use), arriving at time t."""
    def go(page):
        page.wait_for_timeout(1500)
        page.evaluate(RUN, f"setVisual({visual}); jumpTo({t} - 1.2); setPlaying(true)")
        page.wait_for_timeout(1200)
        page.evaluate(RUN, "setPlaying(false)")
        page.wait_for_timeout(900)  # let a caption finish fading
    return go


def swarm(page):
    page.wait_for_function("parseInt(document.querySelector('.hud .big')?.textContent) > 60", timeout=60_000)
    page.wait_for_timeout(900)
    page.keyboard.press(" ")


def butterfly(page):
    page.get_by_role("button", name="Run ensemble").first.click()
    replay = page.get_by_role("button", name="Replay divergence")
    page.wait_for_function("(b => b && !b.disabled)([...document.querySelectorAll('button')]"
                           ".find((b) => b.textContent.trim() === 'Replay divergence'))", timeout=60_000)
    page.wait_for_timeout(800)
    replay.click()
    page.mouse.move(5, 5)
    page.wait_for_timeout(13_000)


def fractal(page):
    page.wait_for_function("document.querySelector('#view').textContent.includes('240×240 in')", timeout=60_000)
    res = page.get_by_label("Resolution value", exact=True)
    res.fill("600")
    res.press("Tab")
    page.get_by_role("button", name="Render with Python").click()
    page.wait_for_function("document.querySelector('#view').textContent.includes('600×600 in')", timeout=120_000)
    box = page.locator(".map-stage canvas").first.bounding_box()
    page.mouse.click(box["x"] + box["width"] * 0.24, box["y"] + box["height"] * 0.3)
    page.wait_for_selector(".pick-live")
    page.mouse.move(5, 5)
    page.wait_for_timeout(2500)


def lab(page):
    page.get_by_text("Bifurcation diagram").first.click()
    page.get_by_role("button", name="Run", exact=True).click()
    page.wait_for_function("!document.querySelector('#view').textContent.includes('written from your result')",
                           timeout=180_000)
    page.wait_for_timeout(600)


SHOTS = {
    "playground": ("playground", "dark", at(6.4)),
    "playground-light": ("playground", "light", at(6.4)),
    "studio": ("studio", "dark", at(29, "{ trail: 'exposure' }")),
    "butterfly": ("butterfly", "dark", butterfly),
    "swarm": ("swarm", "dark", swarm),
    "fractal-explorer": ("fractal", "dark", fractal),
    "phase-space": ("phase", "dark", at(12)),
    "physics-lab": ("lab", "dark", lab),
}


def main() -> None:
    os.environ["PENDULUM_SIM_HOME"] = tempfile.mkdtemp(prefix="pendulum-shots-")
    from pendulum_sim.app.server import make_server

    httpd = make_server(port=0, quiet=True)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"))
        for name in sys.argv[1:] or SHOTS:
            view, theme, prepare = SHOTS[name]
            ctx = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
            for key, value in (("dps.tour", "done"), ("dps.theme", theme)):
                ctx.add_init_script(f"localStorage.setItem({key!r}, {value!r})")
            page = ctx.new_page()
            page.goto(f"http://127.0.0.1:{httpd.server_address[1]}/#/{view}")
            prepare(page)
            page.screenshot(path=OUT / f"{name}.png")
            print(name)
            ctx.close()
        browser.close()
    httpd.shutdown()


if __name__ == "__main__":
    main()
