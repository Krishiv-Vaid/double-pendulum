"""Design-system rules for the dashboard (see CONTRIBUTING.md).

These read the static files only; the browser suite in e2e/ measures the
rendered result.
"""

import re
from pathlib import Path

import pytest

STATIC = Path(__file__).resolve().parents[1] / "pendulum_sim" / "app" / "static"
CSS = (STATIC / "css" / "app.css").read_text()
ACCENTS = ("lavender", "blue", "green", "coral", "mono")
HEX = re.compile(r"(?:#|%23)([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b(?!-)")
RGB = re.compile(r"rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)")


def _tokens(theme, accent):
    """Resolve the custom properties for a theme and accent, in cascade order."""
    out = {}
    for selector, body in re.findall(r"^([^\n{}@]+)\{([^{}]*)\}", CSS, re.M):
        attrs = dict(re.findall(r'\[data-(theme|accent)="(\w+)"\]', selector))
        if not attrs or attrs.get("theme") != theme or attrs.get("accent", accent) != accent:
            continue
        out.update(re.findall(r"--([\w-]+):\s*(#[0-9a-f]{6})", body))
    return out


def _rgb(h):
    return [int(h[i : i + 2], 16) for i in (1, 3, 5)]


def _luminance(h):
    c = [v / 255 for v in _rgb(h)]
    c = [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c]
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]


def _contrast(a, b):
    hi, lo = sorted((_luminance(a), _luminance(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


def test_contrast_helper_matches_wcag_reference():
    assert _contrast("#000000", "#ffffff") == pytest.approx(21)
    assert _contrast("#767676", "#ffffff") == pytest.approx(4.54, abs=0.01)


def test_colour_literals_live_only_in_the_token_blocks():
    """Canvases, charts and components must read the tokens, so a theme or accent
    change reaches everything."""
    offenders = []
    for f in STATIC.rglob("*.js"):
        text = f.read_text()
        offenders += [f"{f.name}: {m.group(0)}" for m in HEX.finditer(text)]
        offenders += [f"{f.name}: {m.group(0)}" for m in RGB.finditer(text)]
    for selector, body in re.findall(r"([^{}]+)\{([^{}]*)\}", CSS):
        if "[data-theme=" not in selector:
            offenders += [f"app.css {selector.strip()}: {m.group(0)}" for m in HEX.finditer(body)]
            offenders += [f"app.css {selector.strip()}: {m.group(0)}" for m in RGB.finditer(body)]
    assert not offenders, offenders


def test_no_pure_black_anywhere():
    for f in STATIC.rglob("*"):
        if f.suffix not in {".js", ".css", ".html"}:
            continue
        text = f.read_text()
        assert not re.search(r"(?:#|%23)(?:000|000000)\b", text), f.name
        assert not re.search(r"rgba?\(\s*0\s*,\s*0\s*,\s*0", text), f.name
        assert not re.search(r"(?:color|background|fill|stroke)\S*:\s*black\b", text), f.name


@pytest.mark.parametrize("accent", ACCENTS)
@pytest.mark.parametrize("theme", ["dark", "light"])
def test_text_and_controls_meet_wcag_aa(theme, accent):
    t = _tokens(theme, accent)
    for ink in ("text", "text-2", "text-3", "danger", "accent"):
        for surface in ("bg", "panel", "stage", "raised"):
            assert _contrast(t[ink], t[surface]) >= 4.5, (ink, surface, _contrast(t[ink], t[surface]))
    assert _contrast(t["accent-ink"], t["accent"]) >= 4.5
    # Non-text contrast (WCAG 1.4.11): chart lines, control outlines.
    for mark in ("accent", "fg", "fg-2", "fg-3"):
        assert _contrast(t[mark], t["panel"]) >= 3, mark
    for surface in ("panel", "raised"):
        assert _contrast(t["control"], t[surface]) >= 3, ("control", surface)


@pytest.mark.parametrize("theme", ["dark", "light"])
def test_monochrome_option_has_no_hue(theme):
    for name, value in _tokens(theme, "mono").items():
        r, g, b = _rgb(value)
        assert r == g == b, (name, value)


def test_dark_theme_is_charcoal_with_layered_surfaces():
    t = _tokens("dark", "lavender")
    layers = [_luminance(t[k]) for k in ("bg", "panel", "raised", "raised-2")]
    assert layers == sorted(layers) and layers[0] > 0.005
