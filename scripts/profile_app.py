"""Measure the dashboard's real frame rate in a browser.

    pip install -e ".[e2e]" && playwright install chromium
    python scripts/profile_app.py                    # a visible window, your real GPU
    python scripts/profile_app.py --headless         # no window (software rendering on most machines)

For each scene it reports the frames per second the browser achieved, the
slowest 5% of frames, and "work": the time this app's own JavaScript spends on
one frame. 60 fps leaves 16.7 ms per frame for that work plus the browser's
own painting. Set CHROMIUM_PATH to use a particular Chromium.
"""

from __future__ import annotations

import argparse
import os
import sys
import tempfile
import threading

SCENES = [
    ("Playground, default trail", "playground", "setPlaying(true)"),
    ("Playground, everything on", "playground",
     "setVisual({ trail: 'full', grid: true, vectors: 'velocity', com: true, glow: 0.25 }); setPlaying(true)"),
    ("Chaos Studio, long exposure", "studio", "setVisual({ ...DEFAULT_VISUAL, trail: 'exposure' }); setPlaying(true)"),
    ("Live Swarm", "swarm", ""),
    # Again, to show how much of the first row was start-up work.
    ("Playground, default (again)", "playground", "setVisual({ ...DEFAULT_VISUAL }); setPlaying(true)"),
]
# `loop` in sim.js runs inside requestAnimationFrame, so wrapping that call times exactly the app's own work.
HOOK = """(() => { const raf = window.requestAnimationFrame.bind(window); window.__work = [];
  window.requestAnimationFrame = (f) => raf((t) => { const a = performance.now(); f(t);
    window.__work.push([t, performance.now() - a]); }); })()"""
MEASURE = """(seconds) => new Promise((done) => { window.__work.length = 0;
  setTimeout(() => { const by = new Map(); for (const [t, w] of window.__work) by.set(t, (by.get(t) || 0) + w);
    const ts = [...by.keys()].sort((a, b) => a - b), gaps = ts.slice(1).map((t, i) => t - ts[i]);
    gaps.sort((a, b) => a - b);
    const work = [...by.values()].sort((a, b) => a - b);
    const q = (a, p) => a[Math.min(a.length - 1, Math.floor(p * a.length))];
    done({ fps: 1000 * gaps.length / (ts[ts.length - 1] - ts[0]), gap95: q(gaps, 0.95),
           work50: q(work, 0.5), work95: q(work, 0.95), frames: ts.length }); }, seconds * 1000); })"""
RUN = """async (code) => { const m = {...await import('/js/state.js'), ...await import('/js/sim.js')};
  new Function(...Object.keys(m), code)(...Object.values(m)); }"""


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--headless", action="store_true")
    ap.add_argument("--seconds", type=float, default=5.0, help="measuring time per scene")
    ap.add_argument("--size", default="1440x900")
    ap.add_argument("--scale", type=float, default=1.0, help="device pixel ratio (2 for a Retina screen)")
    args = ap.parse_args()
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        print('Playwright is missing: pip install -e ".[e2e]"', file=sys.stderr)
        return 1
    os.environ["PENDULUM_SIM_HOME"] = tempfile.mkdtemp(prefix="pendulum-profile-")
    from pendulum_sim.app.server import make_server

    httpd = make_server(port=0, quiet=True)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    w, h = (int(v) for v in args.size.split("x"))
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=args.headless, executable_path=os.environ.get("CHROMIUM_PATH"))
        page = browser.new_page(viewport={"width": w, "height": h}, device_scale_factor=args.scale)
        page.add_init_script(HOOK)
        page.add_init_script("localStorage.setItem('dps.tour', 'done')")
        page.goto(f"http://127.0.0.1:{httpd.server_address[1]}/")
        renderer = page.evaluate("""() => { const g = document.createElement('canvas').getContext('webgl');
          const e = g && g.getExtension('WEBGL_debug_renderer_info');
          return e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'no WebGL'; }""")
        print(f"{w}x{h} at scale {args.scale:g}, {'headless' if args.headless else 'windowed'}, renderer: {renderer}\n")
        print(f"{'scene':<30}{'fps':>7}{'95% gap':>10}{'work':>9}{'95% work':>10}")
        for name, view, code in SCENES:
            page.evaluate("v => { location.hash = '#/' + v; }", view)
            page.wait_for_timeout(1500)
            if code:
                page.evaluate(RUN, code)
            page.wait_for_timeout(1500)
            r = page.evaluate(MEASURE, args.seconds)
            print(f"{name:<30}{r['fps']:>7.1f}{r['gap95']:>7.1f} ms{r['work50']:>6.1f} ms{r['work95']:>7.1f} ms")
        browser.close()
    httpd.shutdown()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
