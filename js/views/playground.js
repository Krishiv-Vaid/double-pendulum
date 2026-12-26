// Playground: the main simulation lab with the Chaos Time Machine.

import { api, download, runJob } from "../api.js";
import { setSound, setVolume, sonify } from "../audio.js";
import { LineChart } from "../charts.js";
import { Timeline, applyPreset, configControls, eventColor, presetPicker, visualControls } from "../controls.js";
import { seriesStyle } from "../palettes.js";
import { perf, requestSimulation, runSimulation, setPlaying, stepFrames, jumpTo } from "../sim.js";
import { Stage } from "../stage.js";
import { wrapDeg } from "../throw.js";
import { bus, clock, cloneDeep, encodeShare, lerpAt, setConfig, setPrefs, state } from "../state.js";
import { ICONS, btn, check, fmt, fmtSig, h, hint, panel, section, select, slider, toast, workspace } from "../ui.js";
import { saveExperimentDialog } from "./experiments.js";

export const meta = { id: "playground", title: "Playground", subtitle: "Real-time double pendulum laboratory", key: "1" };

export function mount(root) {
  const cleanups = [];
  // ---------------- left: setup
  const left = h("div", { class: "panel hide-in-saver" });
  const pp = presetPicker(applyPreset);
  const rand = btn("Random", async () => {
    const seed = Math.floor(Math.random() * 1e6);
    try {
      const r = await api.post("/api/random", { seed, config: state.config });
      state.activePreset = null;
      bus.emit("preset", null);
      setConfig(r.config);
      toast(`Random experiment, seed ${seed} (reproducible)`, "ok");
    } catch (e) { toast(e.message, "err"); }
  }, { cls: "sm", icon: ICONS.dice, tip: "Valid random parameters from a saved seed" });
  const cc = configControls({ open: ["initial"] });
  const vc = visualControls({ open: [] });
  const vol = slider({ label: "Volume", min: 0, max: 1, step: 0.01, value: state.prefs.volume, onInput: (v) => { setPrefs({ volume: v }); setVolume(v); } });
  const sound = section("Sound", false,
    check("Enable sound", state.prefs.sound, (on) => { setPrefs({ sound: on }); setSound(on); }),
    vol,
    check("Keep notes in key", state.prefs.tuned !== false, (on) => setPrefs({ tuned: on })),
    hint("Each mass is a voice: the faster its arm turns, the higher the note, and the more kinetic energy it has, the louder. When energy swaps, one voice hands over to the other. A bell marks a flip. A real pendulum is silent."));
  left.append(h("div", { class: "panel-body stack" }, pp, h("div", { class: "btn-row even" }, rand,
    btn("Save", () => saveExperimentDialog(), { cls: "sm", icon: ICONS.save, tip: "Save to the notebook" }),
    btn("Share", () => share(), { cls: "sm", icon: ICONS.share, tip: "Copy a link that encodes this configuration" }))), cc, vc, sound);
  cleanups.push(pp.unsub, cc.unsub);

  // ---------------- centre: stage and transport
  const centre = h("div", { class: "stage-wrap" });
  const stage = new Stage(centre, {
    draggable: true,
    onGrab: () => { wasPlaying = clock.playing; setPlaying(false); caption.classList.remove("show"); },
    onDrag: (o, v) => {
      hudA.textContent = `θ₁ ${fmt(wrapDeg(o.th1), 1)}°   θ₂ ${fmt(wrapDeg(o.th2), 1)}°`;
      hudB.textContent = `ω₁ ${fmt(v.w1, 1)}   ω₂ ${fmt(v.w2, 1)} rad/s on release`;
    },
    onRelease: (o, v, moved) => {
      if (!o || !moved) { stage.r.override = null; setPlaying(wasPlaying); return; }
      const c = cloneDeep(state.config), thrown = Math.hypot(v.w1, v.w2) > 0.15;
      c.initial = { theta1_deg: +wrapDeg(o.th1).toFixed(3), theta2_deg: +wrapDeg(o.th2).toFixed(3), omega1: thrown ? +v.w1.toFixed(4) : 0, omega2: thrown ? +v.w2.toFixed(4) : 0 };
      playNext = thrown || wasPlaying;
      setConfig(c);
      requestSimulation(0); // at once: the pose waits on screen until the new run is in
      grabHint.remove();
      setPrefs({ thrown: true });
      toast(thrown ? `Thrown with ω₁ = ${fmt(v.w1, 1)}, ω₂ = ${fmt(v.w2, 1)} rad/s${v.capped ? " (limited)" : ""}` : `Released at rest from ${fmt(c.initial.theta1_deg, 1)}°, ${fmt(c.initial.theta2_deg, 1)}°`, "ok");
    },
  });
  let wasPlaying = false, playNext = false;
  const grabHint = h("div", { class: "grab-hint" }, "Grab a mass and throw it");
  if (!state.prefs.thrown) stage.el.append(grabHint);
  const caption = h("div", { class: "why", role: "status" });
  stage.el.append(caption);
  stage.redraw = () => stage.draw(clock.t, 0);
  const hudName = h("div", { class: "name" }), hudTime = h("div", { class: "big" }), hudA = h("div", { class: "row extra" }), hudB = h("div", { class: "row extra" });
  stage.hud.append(hudName, hudTime, hudA, hudB);

  const playBtn = btn("", () => setPlaying(!clock.playing), { cls: "icon primary play", tip: "Play / pause (Space)", icon: ICONS.play });
  const revBtn = btn("", () => { clock.reverse = !clock.reverse; revBtn.classList.toggle("on", clock.reverse); },
    { cls: "icon sm ghost opt", tip: "Play the recorded states backwards (V)", icon: ICONS.rev });
  const timeB = h("b"), timeEnd = h("span");
  const timeEl = h("div", { class: "time" }, timeB, timeEnd);
  const speedSel = select({ value: String(clock.speed), options: [["0.1", "0.1×"], ["0.25", "0.25×"], ["0.5", "0.5×"], ["1", "1×"], ["2", "2×"], ["4", "4×"]],
    onChange: (v) => { clock.speed = +v; } });
  speedSel.input.setAttribute("aria-label", "Playback speed (physical seconds per real second)");
  const rangeInfo = h("span", { class: "hint mono" });
  const tl = new Timeline(h("div"), { onSeek: (t) => { setPlaying(false); jumpTo(t); }, onRange: (r) => { state.range = r; rangeInfo.textContent = r ? `${fmt(r[0], 1)}–${fmt(r[1], 1)} s` : ""; } });
  const transport = h("div", { class: "transport hide-in-saver" },
    btn("", () => { setPlaying(false); jumpTo(0); stage.r.resetEffects(); }, { cls: "icon sm ghost", tip: "Back to the start (R)", icon: ICONS.reset }),
    btn("", () => stepFrames(-1), { cls: "icon sm ghost", tip: "Step back one sample (←)", icon: ICONS.back }),
    playBtn,
    btn("", () => stepFrames(1), { cls: "icon sm ghost", tip: "Step forward one sample (→)", icon: ICONS.step }),
    revBtn, timeEl, tl.el, h("span", { class: "push" }), rangeInfo, speedSel.input,
    btn("", () => addBookmark(), { cls: "icon sm ghost opt", tip: "Bookmark this moment (B)", icon: ICONS.bookmark }));
  centre.append(transport);

  // ---------------- right: readouts
  const right = h("div", { class: "hide-in-saver" });
  const R = {};
  const cell = (k) => { R[k] = h("span", { class: "n" }, "—"); return R[k]; };
  const arms = h("div", { class: "pair" }, h("span"), h("span", { class: "h" }, "Upper"), h("span", { class: "h" }, "Lower"),
    ...[["Angle θ", "th1", "th2"], ["Speed ω, rad/s", "w1", "w2"], ["Accel. α, rad/s²", "a1", "a2"], ["Net flips", "r1", "r2"]].flatMap(([l, a, b]) => [h("span", { class: "l" }, l), cell(a), cell(b)]));
  const ro = h("div", { class: "readouts" });
  for (const [lab, k] of [["Kinetic T", "T"], ["Potential V", "V"], ["Total E", "E"], ["ΔE / E_char", "errc"], ["ΔE / |E₀|", "err"], ["Lower mass speed", "v2"], ["Angular momentum", "Lz"]]) { const v = h("span"); R[k] = v; ro.append(h("div", { class: "r" }, h("span", {}, lab), v)); }
  const energyBox = h("div");
  const errBox = h("div");
  const chE = new LineChart(energyBox, { title: "Energy [J]", onClick: (t) => jumpTo(t) });
  const chErr = new LineChart(errBox, { title: "Energy error", onClick: (t) => jumpTo(t) });
  const evList = h("ul", { class: "events" });
  const perfBox = h("div", { class: "readouts" });
  const P = {};
  for (const [lab, k] of [["Render", "fps"], ["Integration time", "rt"], ["RK4 steps / s", "sps"], ["Stored samples", "n"], ["Function evaluations", "nfev"], ["Request", "req"], ["JS heap", "mem"]]) {
    const v = h("span"); P[k] = v; perfBox.append(h("div", { class: "r" }, h("span", {}, lab), v));
  }
  const cmpBox = h("div", {}, hint("Mark two moments with A and B to compare the states."));
  const marks = { A: null, B: null };
  const whyList = h("ul", { class: "events notes" }), whyOn = check("Show on the stage while playing", state.prefs.why !== false, (on) => { setPrefs({ why: on }); caption.classList.remove("show"); });
  const why = section("Why did it do that?", true, whyList, whyOn);
  const events = section("Events", true, evList), evCount = h("span", { class: "sum" });
  events.querySelector("summary").append(evCount);
  right.append(
    panel("State", h("div", { class: "stack" }, arms, ro)),
    panel(null, h("div", {}, energyBox, errBox)),
    h("div", { class: "panel" }, why, events,
      section("Compare two moments", false, h("div", { class: "btn-row" }, btn("Set A here", () => setMark("A"), { cls: "sm" }), btn("Set B here", () => setMark("B"), { cls: "sm" })), cmpBox),
      section("Performance", false, perfBox)));

  const ws = workspace(root, { id: "playground", left, centre, right, rightLabel: "Readouts" });
  cleanups.push(ws.unsub, () => tl.destroy());

  // ---------------- behaviour
  function setMark(k) {
    marks[k] = clock.t; tl.marks = { ...marks }; tl.draw(); renderCompare();
  }
  function stateAt(t) {
    const s = state.sim, fi = t / s.dt;
    return { th1: lerpAt(s.th1, fi), th2: lerpAt(s.th2, fi), w1: lerpAt(s.w1, fi), w2: lerpAt(s.w2, fi), E: lerpAt(s.E, fi), x2: lerpAt(s.x2, fi), y2: lerpAt(s.y2, fi) };
  }
  function renderCompare() {
    if (!state.sim || marks.A === null || marks.B === null) return;
    const a = stateAt(marks.A), b = stateAt(marks.B);
    const deg = (x) => (x * 180) / Math.PI;
    const wrap = (x) => ((x + Math.PI) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI;
    cmpBox.innerHTML = "";
    cmpBox.append(h("div", { class: "table-wrap" }, h("table", { class: "data" },
      h("tr", {}, h("th", {}, ""), h("th", {}, `A ${fmt(marks.A, 2)} s`), h("th", {}, `B ${fmt(marks.B, 2)} s`), h("th", {}, "Δ")),
      ...[["θ₁ (deg)", deg(a.th1), deg(b.th1), deg(wrap(b.th1 - a.th1))], ["θ₂ (deg)", deg(a.th2), deg(b.th2), deg(wrap(b.th2 - a.th2))],
        ["ω₁ (rad/s)", a.w1, b.w1, b.w1 - a.w1], ["ω₂ (rad/s)", a.w2, b.w2, b.w2 - a.w2], ["E (J)", a.E, b.E, b.E - a.E],
        ["x₂ (m)", a.x2, b.x2, b.x2 - a.x2], ["y₂ (m)", a.y2, b.y2, b.y2 - a.y2]]
        .map(([l, x, y, d]) => h("tr", {}, h("td", {}, l), h("td", { class: "num" }, fmt(x, 3)), h("td", { class: "num" }, fmt(y, 3)), h("td", { class: "num" }, fmt(d, 3)))))),
      hint("Angle differences are wrapped to (−180°, 180°]."));
  }
  function addBookmark() {
    if (!state.sim) return;
    state.bookmarks.push({ t: clock.t, label: `Bookmark @ ${fmt(clock.t, 2)} s` });
    renderEvents(); tl.draw();
    toast(`Bookmarked t = ${fmt(clock.t, 2)} s`, "ok");
  }
  function share() {
    const url = encodeShare(state.config, state.visual);
    navigator.clipboard?.writeText(url).then(() => toast("Share link copied — it encodes the full configuration", "ok"), () => prompt("Share link", url));
  }

  function renderEvents() {
    const s = state.sim;
    evList.innerHTML = "";
    if (!s) return;
    evCount.textContent = String((s.events || []).length + state.bookmarks.length);
    const evs = [...(s.events || []), ...state.bookmarks.map((b) => ({ ...b, kind: "bookmark" }))].sort((a, b) => a.t - b.t);
    if (!evs.length) evList.append(h("li", { class: "faint" }, "Nothing notable in this run."));
    for (const e of evs.slice(0, 300)) {
      evList.append(h("li", {}, h("button", { type: "button", onclick: () => { setPlaying(false); jumpTo(e.t); } },
        h("span", { class: "dot", style: { background: eventColor(e.kind) } }), h("span", { class: "mono" }, `${fmt(e.t, 2)} s`), e.label)));
    }
  }

  // ---- plain-language notes, computed from this run by the Python engine
  let notes = [], noteJob = null, noteTimer = null;
  function askWhy(s) {
    clearTimeout(noteTimer);
    if (noteJob) noteJob.cancel();
    notes = []; caption.classList.remove("show");
    whyList.replaceChildren(h("li", { class: "faint" }, "Reading the run…"));
    noteTimer = setTimeout(async () => {
      const job = noteJob = runJob("story", { config: s.config });
      try {
        const r = await job.promise;
        if (noteJob !== job) return;
        notes = r.notes;
        const skipped = r.counts.flip - notes.filter((n) => n.kind === "flip").length;
        whyList.replaceChildren(...notes.map((n) => h("li", {}, h("button", { type: "button", onclick: () => { jumpTo(Math.max(0, n.from - 0.2)); setPlaying(true); } },
          h("span", { class: "mono" }, `${fmt(n.t, 1)} s`), h("span", {}, h("b", {}, n.title), h("span", { class: "why-text" }, n.text))))),
          skipped > 0 ? h("li", { class: "faint" }, `${skipped} more flips are listed under Events.`) : "");
      } catch (e) { if (noteJob === job && e.message !== "cancelled") whyList.replaceChildren(h("li", { class: "faint" }, `No notes: ${e.message}`)); }
    }, 500);
  }
  cleanups.push(() => { clearTimeout(noteTimer); if (noteJob) noteJob.cancel(); noteJob = null; });
  let shownNote = null;
  function showNote(t) {
    if (state.prefs.why === false || !notes.length) return;
    // Each note stays up for four seconds of real time, however fast playback runs.
    let n = null;
    if (clock.playing && !clock.reverse) for (const q of notes) if (t >= q.t && t < q.t + 4 * clock.speed) n = q;
    if (n === shownNote) return;
    shownNote = n;
    if (n) caption.replaceChildren(h("b", {}, n.title), h("span", {}, n.text));
    caption.classList.toggle("show", !!n);
  }

  function onSim(s, { recolour = false } = {}) {
    stage.r.override = null;
    if (!recolour) askWhy(s);
    if (playNext) { playNext = false; setPlaying(true); }
    stage.r.setBodies([s]);
    stage.r.setGhost(state.ghost);
    chE.set([["E", s.E], ["T", s.T], ["V", s.V]].map(([label, y], i) => ({ x: s.t, y, label, color: seriesStyle(i).color, dash: [], width: i ? 1.2 : 2 })));
    chErr.set([{ x: s.t, y: s.errChar, ...seriesStyle(0), label: s.errCharKind }], { symmetric: true });
    hudName.textContent = s.config.name;
    timeEnd.textContent = ` / ${fmt(s.tEnd, 1)} s`;
    renderEvents();
    tl.draw();
    state.bookmarks = state.bookmarks.filter((b) => b.t <= s.tEnd);
    P.rt.textContent = `${fmt(s.summary.runtime_s, 3)} s`;
    P.sps.textContent = s.stepsPerSecond ? fmtSig(s.stepsPerSecond, 3) : "adaptive";
    P.n.textContent = s.n;
    P.nfev.textContent = s.summary.nfev;
    P.req.textContent = `${Math.round(s.requestMs)} ms`;
    stage.badge.textContent = `${s.config.numerics.method.toUpperCase()} · max |ΔE|/E_char ${fmtSig(s.summary.max_abs_energy_error_char, 2)} · flips ${s.rotations[0]}/${s.rotations[1]}`;
  }

  // Text updates run at 15 Hz while playing; the stage, timeline and chart
  // cursors run every frame.
  let lastText = 0;
  const TAU = 2 * Math.PI;
  const deg = (x) => `${fmt((((((x + Math.PI) % TAU) + TAU) % TAU) - Math.PI) * 180 / Math.PI, 1)}°`; // wrapped to (−180°, 180°]
  const turns = (a) => Math.floor((a + Math.PI) / TAU);
  const put = (el, v) => { if (el.textContent !== v) el.textContent = v; };
  function onFrame(t, dtWall) {
    const s = state.sim;
    if (!s) return;
    stage.draw(t, dtWall);
    sonify(t / s.dt, clock.playing);
    chE.setCursor(t); chErr.setCursor(t);
    tl.tick();
    showNote(t);
    const now = performance.now();
    if (clock.playing && now - lastText < 66) return;
    lastText = now;
    const fi = t / s.dt, L = (a) => lerpAt(a, fi);
    put(R.th1, deg(L(s.th1))); put(R.th2, deg(L(s.th2)));
    put(R.w1, fmt(L(s.w1), 2)); put(R.w2, fmt(L(s.w2), 2)); put(R.a1, fmt(L(s.a1), 1)); put(R.a2, fmt(L(s.a2), 1));
    put(R.r1, String(turns(L(s.th1)) - turns(s.th1[0]))); put(R.r2, String(turns(L(s.th2)) - turns(s.th2[0])));
    put(R.T, `${fmt(L(s.T), 3)} J`); put(R.V, `${fmt(L(s.V), 3)} J`); put(R.E, `${fmt(L(s.E), 5)} J`);
    put(R.err, s.errKind === "(E-E0)/|E0|" ? fmtSig(L(s.err), 2) : "n/a"); put(R.errc, fmtSig(L(s.errChar), 2));
    put(R.v2, `${fmt(L(s.speed2), 2)} m/s`); put(R.Lz, `${fmt(L(s.Lz), 2)} kg·m²/s`);
    put(timeB, fmt(t, 2));
    if (state.visual.hud && !stage.r.override) {
      hudTime.replaceChildren(fmt(t, 2), h("small", {}, ` s${clock.speed !== 1 || clock.reverse ? `  ${clock.reverse ? "−" : ""}${clock.speed}×` : ""}`));
      put(hudA, `θ₁ ${deg(L(s.th1))}   θ₂ ${deg(L(s.th2))}`); put(hudB, `E ${fmt(L(s.E), 3)} J`);
    }
    put(P.fps, `${fmt(perf.fps, 0)} fps`);
    put(P.mem, performance.memory ? `${fmt(performance.memory.usedJSHeapSize / 1e6, 0)} MB` : "n/a");
    speedSel.set(String(clock.speed));
    revBtn.classList.toggle("on", clock.reverse);
  }

  cleanups.push(
    bus.on("sim", onSim),
    bus.on("frame", onFrame),
    bus.on("sim:loading", (on) => { stage.setLoading(on && !stage.r.override); if (!on) stage.r.override = null; }),
    bus.on("play", (p) => { playBtn.innerHTML = p ? ICONS.pause : ICONS.play; }),
    bus.on("cmd:screenshot", () => stage.screenshot()),
    bus.on("cmd:fullscreen", () => stage.fullscreen()),
    bus.on("cmd:bookmark", () => addBookmark()),
    bus.on("cmd:csv", () => exportCSV()),
  );
  bus.emit("play", clock.playing);
  if (state.sim) onSim(state.sim); else runSimulation();

  async function exportCSV() {
    try {
      const body = { config: state.config };
      if (state.range) { body.t_start = state.range[0]; body.t_end = state.range[1]; }
      const res = await api.raw("POST", "/api/export/csv", body);
      download(await res.blob(), `pendulum-sim-${state.sim ? state.sim.digest : "run"}.csv`);
    } catch (e) { toast(e.message, "err"); }
  }

  return () => { vc.unsub(); cleanups.forEach((u) => u && u()); stage.destroy(); chE.destroy(); chErr.destroy(); };
}
