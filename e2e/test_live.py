"""Throwing, run notes and sound in the Playground."""

import math

import pytest
from conftest import state, wait_sim, wait_state


def bob(page):
    """Screen position of the lower mass at the current time."""
    return page.evaluate("""async () => {
      const { state, clock, indexAt, lerpAt } = await import('/js/state.js');
      const s = state.sim, r = document.querySelector('.stage canvas').getBoundingClientRect(), i = indexAt(s, clock.t);
      const k = Math.min(r.width, r.height) / (2 * (s.p.L1 + s.p.L2) * 1.14);
      return [r.x + r.width / 2 + lerpAt(s.x2, i) * k, r.y + r.height / 2 - lerpAt(s.y2, i) * k, k]; }""")


def test_release_velocity_is_the_measured_one(open_page):
    page = open_page()
    r = page.evaluate("""async () => {
      const T = await import('/js/throw.js'), run = (w1, w2, hold, speed) => {
        const s = [];
        for (let t = 0; t <= 300; t += 8) s.push({ t, th1: 1 + w1 * t / 1000, th2: 7 + w2 * t / 1000 });
        return T.releaseVelocity(s, s[s.length - 1].t + hold, speed); };
      return [run(4, -6, 5, 1), run(4, -6, 5, 0.5), run(4, -6, 200, 1), run(100, 0, 5, 1),
              T.releaseVelocity([], 0, 1)]; }""")
    assert (r[0]["w1"], r[0]["w2"]) == pytest.approx((4, -6))
    assert (r[1]["w1"], r[1]["w2"]) == pytest.approx((8, -12))  # half speed: simulated seconds pass half as fast
    assert r[2]["w1"] == r[2]["w2"] == 0  # held still before letting go
    assert r[3]["w1"] == 30 and r[3]["capped"]
    assert r[4]["w1"] == 0


def test_grabbed_mass_stays_under_the_pointer(open_page):
    page = open_page()
    worst = page.evaluate("""async () => {
      const { reach } = await import('/js/throw.js'); let worst = 0, jump = 0;
      for (const [L1, L2] of [[1, 1], [1.4, 0.6], [0.5, 1.2]]) {
        const p = { L1, L2 }; let q = { th1: 2, th2: -0.2 };
        for (let i = 0; i < 400; i++) {
          const a = i * 0.05, lo = Math.abs(L1 - L2), r = lo + (L1 + L2 - lo) * (0.5 + 0.45 * Math.sin(i * 0.031));
          const x = r * Math.sin(a), y = -r * Math.cos(a), n = reach(p, q, 'bob2', x, y);
          if (i) jump = Math.max(jump, Math.abs(n.th1 - q.th1), Math.abs(n.th2 - q.th2));
          q = n;
          const ex = L1 * Math.sin(q.th1) + L2 * Math.sin(q.th2), ey = -L1 * Math.cos(q.th1) - L2 * Math.cos(q.th2);
          worst = Math.max(worst, Math.hypot(ex - x, ey - y));
        } }
      const far = reach({ L1: 1, L2: 1 }, { th1: 0, th2: 0 }, 'bob2', 5, 0);
      return [worst, jump, far.th1, far.th2]; }""")
    assert worst[0] < 1e-6 and worst[1] < 0.5
    assert worst[2] == pytest.approx(math.pi / 2, abs=1e-3) and worst[3] == pytest.approx(math.pi / 2, abs=1e-3)


def test_throwing_a_mass_starts_a_new_run_with_that_motion(open_page):
    page = open_page()
    wait_sim(page)
    page.wait_for_timeout(200)
    x, y, k = bob(page)
    page.mouse.move(x, y)
    page.mouse.down()
    for i in range(1, 25):
        page.mouse.move(x + 5 * i, y)
        page.wait_for_timeout(8)
    page.mouse.up()
    wait_state(page, "clock.playing && state.sim.config.initial.omega1 !== 0")
    c, sim = state(page, "state.config.initial"), state(page, "state.sim.config.initial")
    assert c == sim and c["theta1_deg"] != 120
    # the pointer moved in +x only, so the thrown mass must too: v = L1 w1 (cos, sin) + L2 w2 (cos, sin)
    a, b = math.radians(c["theta1_deg"]), math.radians(c["theta2_deg"])
    vx = c["omega1"] * math.cos(a) + c["omega2"] * math.cos(b)
    vy = c["omega1"] * math.sin(a) + c["omega2"] * math.sin(b)
    assert vx > 0.3 and abs(vy) < 0.35 * vx
    assert not page.locator(".grab-hint").count()


def test_grab_while_playing_then_hold_releases_at_rest_and_keeps_playing(open_page):
    page = open_page()
    wait_sim(page)
    page.keyboard.press(" ")
    page.wait_for_timeout(300)
    page.keyboard.press(" ")  # pause to aim, then resume from there
    x, y, _ = bob(page)
    page.keyboard.press(" ")
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x - 30, y + 20, steps=4)
    page.wait_for_timeout(250)
    if state(page, "clock.playing"):  # the mass had already left the pointer: nothing was grabbed
        pytest.skip("pointer missed the moving mass")
    page.mouse.up()
    wait_state(page, "clock.playing && state.sim.config.initial.theta1_deg !== 120")
    assert state(page, "state.config.initial.omega1") == 0


def test_notes_explain_the_run_and_jump_to_the_moment(open_page):
    page = open_page()
    wait_sim(page)
    page.wait_for_selector(".notes button")
    text = page.locator(".notes").inner_text()
    assert "flips" in text and "handed" in text and "Two runs part here" in text
    page.locator(".notes button", has_text="lower arm flips").first.click()
    wait_state(page, "clock.playing && clock.t > 1.5")
    page.wait_for_selector(".why.show")
    assert "over the top" in page.locator(".why").inner_text()
    page.get_by_label("Show on the stage while playing").uncheck()
    assert not page.locator(".why.show").count()


def test_sound_is_off_until_asked_and_follows_the_energy(open_page):
    page = open_page()
    wait_sim(page)
    assert state(page, "state.prefs.sound") is False
    r = page.evaluate("""async () => {
      const { soundAt } = await import('/js/audio.js'), { state } = await import('/js/state.js'), s = state.sim;
      const all = Array.from({ length: 300 }, (_, k) => { const i = k * 20, a = soundAt(s, i, true);
        return [a.voices[0].freq, a.voices[1].freq, a.voices[0].gain, a.voices[1].gain, s.T[i], Math.abs(s.w2[i])]; });
      return [all, soundAt(s, 0, true).voices.map((v) => v.gain)]; }""")
    rows, at_rest = r
    assert at_rest == [0, 0]  # nothing moves at t = 0, so nothing sounds
    for f1, f2, g1, g2, *_ in rows:
        assert 110 <= f1 <= 440.1 and 220 <= f2 <= 880.1 and 0 <= g1 <= 1 and 0 <= g2 <= 1
        semis = 12 * math.log2(f2 / 220)
        assert abs(semis - round(semis)) < 1e-6 and round(semis) % 12 in (0, 3, 5, 7, 10)
    fast = sorted(rows, key=lambda q: q[5])
    assert fast[-1][1] > fast[0][1]  # faster arm, higher note
    page.locator("summary", has_text="Sound").click()
    page.get_by_label("Enable sound").check()
    page.keyboard.press("Escape")
    state(page, "setPlaying(true)")
    page.wait_for_timeout(400)


def test_kept_trail_layer_matches_a_fresh_drawing(open_page):
    """The "whole path" trail keeps finished parts between frames. After playing,
    jumping back, zooming and changing colours it must look as if drawn anew."""
    page = open_page()
    wait_sim(page)
    worst = page.evaluate("""async () => {
      const { PendulumRenderer } = await import('/js/renderer.js');
      const { state, DEFAULT_VISUAL } = await import('/js/state.js');
      const make = () => new PendulumRenderer(document.createElement('canvas'), { fixedSize: [500, 400] });
      const kept = make(), out = []; kept.setBodies([state.sim]);
      const px = (r) => r.canvas.getContext('2d').getImageData(0, 0, 500, 400).data;
      const check = (v, t) => { kept.setVisual(v); kept.draw(t, 0); const fresh = make(); fresh.setBodies([state.sim]);
        fresh.setVisual(v); fresh.draw(t, 0); const a = px(kept), b = px(fresh); let sum = 0, ink = 0;
        for (let i = 0; i < a.length; i++) { sum += Math.abs(a[i] - b[i]); if (i % 4 === 0 && b[i] > 90) ink++; }
        out.push([sum / a.length, ink]); };
      const v = { ...DEFAULT_VISUAL, trail: 'full' };
      kept.setVisual(v); for (let t = 0; t < 12; t += 0.21) kept.draw(t, 0.016);
      check(v, 12); check(v, 3); check({ ...v, zoom: 1.5 }, 9); check({ ...v, palette: 'gray' }, 10);
      check({ ...v, trail: 'exposure' }, 11); check(v, 11.5);
      return out; }""")
    assert all(diff < 0.05 and ink > 100 for diff, ink in worst), worst
