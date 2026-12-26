"""Browser tests for the dashboard. Optional: they need Playwright.

    pip install -e ".[e2e]"
    playwright install chromium      # or set CHROMIUM_PATH to a Chromium binary
    pytest e2e -n 4

The suite starts its own server on a free port with a temporary data folder, so
it never touches saved experiments. Every test also fails on any console error.
"""

from __future__ import annotations

import os
import threading
import time

import pytest

pytest.importorskip("playwright.sync_api", reason='install the "e2e" extra')
from playwright.sync_api import sync_playwright  # noqa: E402

VIEWS = ("playground", "studio", "butterfly", "fractal", "phase", "lab",
         "experiments", "gallery", "export", "challenges", "academy", "swarm")


@pytest.fixture(scope="session")
def base_url(tmp_path_factory):
    os.environ["PENDULUM_SIM_HOME"] = str(tmp_path_factory.mktemp("home"))
    from pendulum_sim.app.server import make_server

    httpd = make_server(port=0, quiet=True)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{httpd.server_address[1]}"
    httpd.shutdown()


@pytest.fixture(scope="session")
def browser():
    path = os.environ.get("CHROMIUM_PATH")
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=path, args=["--enable-unsafe-swiftshader"])
        yield b
        b.close()


@pytest.fixture
def open_page(browser, base_url):
    """open_page(view, theme=..., size=..., storage=...) -> page; checks the console at teardown."""
    contexts, problems = [], []

    def _open(view="playground", theme="dark", size=(1440, 900), storage=None, scheme="dark", accent=None, tour=False):
        ctx = browser.new_context(viewport={"width": size[0], "height": size[1]}, color_scheme=scheme,
                                  has_touch=size[0] < 500, accept_downloads=True)
        contexts.append(ctx)
        items = {"dps.theme": theme, "dps.accent": accent, "dps.tour": None if tour else "done", **(storage or {})}
        for k, v in items.items():
            if v is not None:
                ctx.add_init_script(f"if (!localStorage.getItem({k!r})) localStorage.setItem({k!r}, {v!r})")
        page = ctx.new_page()
        page.on("pageerror", lambda e: problems.append(f"{view}: {e}"))
        page.on("console", lambda m: problems.append(f"{view}: {m.text}")
                if m.type == "error" else None)
        page.problems = problems
        page.goto(f"{base_url}/#/{view}")
        page.wait_for_function("document.querySelector('#view').children.length > 0")
        return page

    yield _open
    for c in contexts:
        c.close()
    assert not problems, problems


def state(page, expr):
    """Evaluate an expression with the app's modules in scope (state, clock, bus, ...)."""
    return page.evaluate(
        "async (e) => { const m = {...await import('/js/state.js'), ...await import('/js/sim.js')};"
        " return new Function(...Object.keys(m), 'return (' + e + ')')(...Object.values(m)); }", expr)


def wait_state(page, expr, timeout=20.0):
    """Wait until an expression over the app's modules is true. (Playwright's
    wait_for_function does not await: an async predicate would pass at once.)"""
    end = time.monotonic() + timeout
    while not state(page, f"!!({expr})"):
        assert time.monotonic() < end, f"timed out waiting for {expr}"
        page.wait_for_timeout(30)


def wait_sim(page):
    wait_state(page, "state.sim")
