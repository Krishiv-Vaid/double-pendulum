// Fractal Universe Explorer: initial-condition maps.
//
// Two engines draw the same map. The GPU preview (32-bit) follows zooming and
// panning live; Python (64-bit) renders finals and every export. Without WebGL2,
// or past the depth 32-bit numbers can resolve, Python does everything.

import { api, decodeF32, download, runJob } from "../api.js";
import { Heatmap } from "../charts.js";
import { nanRGB, rgba, token, tokenRGB } from "../palettes.js";
import { LocalClock, configControls } from "../controls.js";
import { GPU_OBSERVABLES, GpuMap, MIN_PIXEL, compare } from "../gpu.js";
import { Stage } from "../stage.js";
import { addPositions, bus, cloneDeep, setConfig, state } from "../state.js";
import { btn, check, fmt, fmtSig, h, more, panel, progressBar, section, select, slider, toast, workspace } from "../ui.js";

export const meta = { id: "fractal" };

const OBS = {
  first_flip: { label: "First-flip time", unit: "s", nan: "no flip within T (or energetically impossible)", cmap: "auto", log: true,
    def: "Time until either arm first passes over the top (unwrapped angle crosses ±π). Background-coloured pixels: no flip before T." },
  rotations: { label: "Rotation count", unit: "flips", nan: "—", cmap: "auto", log: false, def: "Total over-the-top crossings of both arms during T." },
  max_omega: { label: "Max angular velocity", unit: "rad/s", nan: "—", cmap: "auto", log: false, def: "max over [0,T] of max(|ω₁|, |ω₂|)." },
  sensitivity: { label: "Finite-time sensitivity", unit: "1/s", nan: "—", cmap: "auto", log: false,
    def: "ln(d(T)/d₀)/T between the pixel and a twin displaced by d₀ in θ₁ (wrapped dimensionless norm). Saturates once separations become O(1): read it as an index, not a Lyapunov exponent." },
  energy: { label: "Initial energy", unit: "J", nan: "—", cmap: "auto", log: false, def: "Exact total energy of the initial condition (no integration)." },
};

let BOOKMARKS_KEY = "dps.fractalBookmarks";

export function mount(root) {
  const gpu = GpuMap.create();
  let engine = gpu && !gpu.software ? "gpu" : "python";
  const again = () => { if (gpuNow()) preview(); };
  const S = {
    obs: select({ label: "Observable", value: "first_flip", options: Object.entries(OBS).map(([k, o]) => [k, o.label]), onChange: () => { cmap.set(OBS[S.obs.get()].cmap); logScale.set(OBS[S.obs.get()].log); defBox.textContent = OBS[S.obs.get()].def; showEngine(); again(); } }),
    res: slider({ label: "Resolution", unit: "px", min: 40, max: 800, step: 10, value: 240, digits: 0, onChange: again }),
    tmax: slider({ label: "Integration time T", unit: "s", min: 1, max: 60, step: 0.5, value: 10, digits: 1, onChange: again }),
    dt: slider({ label: "RK4 step", unit: "s", min: 0.001, max: 0.02, log: true, value: 0.005, onChange: again }),
    w1: slider({ label: "ω₁(0) for all pixels", unit: "rad/s", min: -10, max: 10, step: 0.1, value: 0, digits: 2, onChange: again }),
    w2: slider({ label: "ω₂(0) for all pixels", unit: "rad/s", min: -10, max: 10, step: 0.1, value: 0, digits: 2, onChange: again }),
  };
  let progressive = true;
  const cmap = select({ label: "Ramp", value: "auto", options: [["auto", "Accent"], ["gray-full", "Neutral"], ["gray-light", "Neutral, inverted"]], onChange: () => repaint() });
  const logScale = check("Log colour scale", true, () => repaint());
  logScale.set(true);
  const inv = check("Invert colormap", false, () => repaint());
  const clip = slider({ label: "Percentile clip", min: 0, max: 0.2, step: 0.005, value: 0.01, digits: 3, onChange: () => repaint() });
  const defBox = h("p", { class: "hint" }, OBS.first_flip.def);
  const prog = progressBar();
  const status = h("div", { class: "hint mono" });
  const runBtn = btn("Render with Python", () => compute(), { cls: "primary" });
  const cancelBtn = btn("Cancel", () => job && job.cancel(), { cls: "sm", disabled: true });
  const histBox = h("div", { class: "btn-row" });
  const bmBox = h("div", { style: { display: "grid", gap: "4px" } });
  const pick = h("div", { class: "hint" }, "Click any pixel to watch that pendulum.");
  const engineSel = select({ label: "While exploring", value: engine, options: [["gpu", "GPU preview (32-bit)"], ["python", "Python (64-bit)"]], onChange: (v) => { engine = v; showEngine(); compute(); } });
  const engineNote = h("p", { class: "hint" }), checkBox = h("div", { role: "status" });
  const checkBtn = btn("Check preview against Python", () => checkPreview(), { cls: "sm" });
  if (!gpu) { engineSel.input.disabled = true; checkBtn.disabled = true; }

  const base = configControls({ open: [], initial: false, numerics: false });
  const left = h("div", { class: "panel" },
    h("div", { class: "panel-body stack" },
      S.obs, defBox, engineSel, engineNote, h("div", { class: "btn-row" }, runBtn, cancelBtn), prog, status),
    section("Resolution & time", true, S.res, S.tmax, more("Solver and starting velocities", S.dt, S.w1, S.w2, check("Show a quarter-resolution preview first", true, (v) => { progressive = v; }))),
    section("Colour", false, cmap, logScale, inv, clip),
    base,
    section("Preview accuracy", false, h("p", { class: "hint" }, "Runs the same grid of 96 × 96 starts on both engines, for the view on screen."), checkBtn, checkBox),
    section("Zoom movie", false, ...movieControls()));

  const mapBox = h("div", { style: { height: "100%" } });
  const hm = new Heatmap(mapBox, {
    xlabel: "θ₁(0) [deg]", ylabel: "θ₂(0) [deg]", xname: "θ₁", yname: "θ₂", square: true, cls: "fill", empty: "Computing the first view…",
    onPick: (x, y, v) => showPick(x, y, v),
    onBox: (xr, yr) => { pushView([xr, yr]); fly(); if (gpuNow()) preview(); else compute(); },
    onPan: (dx, dy) => { const [xr, yr] = view; pushView([[xr[0] + dx, xr[1] + dx], [yr[0] + dy, yr[1] + dy]], true); shown = view; hm.setView(...view); if (gpuNow()) preview(); else compute(); },
    onZoom: (x, y, f) => { const [xr, yr] = view; pushView([[x + (xr[0] - x) * f, x + (xr[1] - x) * f], [y + (yr[0] - y) * f, y + (yr[1] - y) * f]], true); fly(); if (gpuNow()) preview(); else debounceCompute(); },
  });
  const badge = h("div", { class: "map-badge" });
  const mapStage = h("div", { class: "stage map-stage" }, mapBox, badge);
  const centre = h("div", {}, mapStage,
    h("p", { class: "hint" }, "Drag to pan, scroll to zoom, Shift-drag to box-zoom. Every view is recomputed, never just enlarged. Intricate boundaries suggest sensitive dependence; a picture does not prove that a set is fractal."));
  const right = h("div", {},
    panel("Selected pixel", pick),
    panel("Zoom history", histBox),
    panel("Bookmarks", h("div", { class: "stack" }, btn("Bookmark this view", () => addBookmark(), { cls: "sm" }), bmBox)),
    panel("Export", h("div", { class: "btn-row" },
      btn("PNG (map pixels)", () => exportPNG(1), { cls: "sm" }), btn("PNG ×4", () => exportPNG(4), { cls: "sm" }),
      btn("PNG with axes", async () => { if (await final()) hm.snapshot(2).toBlob((b) => download(b, "chaos-map-figure.png")); }, { cls: "sm" }),
      btn("CSV", () => exportCSV(), { cls: "sm" })), h("p", { class: "hint", style: { marginTop: "8px" } }, "Exports are always rendered by Python in 64-bit.")));
  const ws = workspace(root, { id: "fractal", left, centre, right, rightLabel: "Pixel & views" });
  const offTheme = bus.on("theme", () => repaint());

  let view = [[-180, 180], [-180, 180]];
  const history = [view];
  let job = null, last = null, timer = null, turn = 0;
  let shown = view, flight = 0; // the ranges on screen while a zoom is easing towards `view`

  // ---- engines
  const pixel = () => ((view[0][1] - view[0][0]) * Math.PI) / 180 / S.res.get();
  function gpuNow() { return !!gpu && engine === "gpu" && GPU_OBSERVABLES.includes(S.obs.get()) && pixel() > MIN_PIXEL; }
  function showEngine() {
    engineNote.textContent = !gpu ? "This browser has no WebGL2 float rendering, so Python draws every view."
      : engine === "gpu" && !GPU_OBSERVABLES.includes(S.obs.get()) ? "This observable needs 64-bit numbers, so Python draws it."
        : engine === "gpu" && !gpuNow() ? "This zoom is too deep for 32-bit numbers, so Python draws it."
          : engine === "gpu" ? `A lower-precision preview that follows zooming live.${gpu.software ? " This browser emulates the GPU on the processor, so it will be slow." : ""}` : "Each view is computed after you stop moving.";
  }
  const label = (who) => { badge.textContent = who === "gpu" ? "GPU preview · 32-bit, lower precision" : who === "python" ? "Python · 64-bit" : ""; };

  /** Ease the picture towards the new view while the engine catches up. */
  function fly() {
    cancelAnimationFrame(flight);
    if (document.documentElement.classList.contains("reduced-motion")) { shown = view; hm.setView(...view); return; }
    const from = shown, to = view, t0 = performance.now(), mixR = (a, b, u) => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
    const tick = (now) => {
      const u = Math.max(0, Math.min(1, (now - t0) / 180)), e = 1 - (1 - u) ** 3;
      shown = u < 1 ? [mixR(from[0], to[0], e), mixR(from[1], to[1], e)] : to;
      hm.setView(...shown);
      if (u < 1) flight = requestAnimationFrame(tick);
    };
    flight = requestAnimationFrame(tick);
  }

  // GPU: a coarse pass at once, then full resolution. New input lets the coarse
  // pass finish (so something always moves) but interrupts the full one.
  let want = 0, pumping = false, full = false;
  async function preview() {
    want++; showEngine();
    if (job) job.cancel();
    if (pumping) { if (full) gpu.stop(); return; }
    pumping = true;
    try {
      for (let my = -1; my !== want;) {
        my = want;
        const v = view, n = Math.round(S.res.get()), t0 = performance.now(), coarse = Math.min(n, 110);
        let data = await gpu.map(spec(coarse, coarse, ...v));
        if (!data) continue;
        paint(data, coarse, coarse, v); label("gpu");
        if (my !== want) continue;
        full = true;
        data = coarse === n ? data : await gpu.map(spec(n, n, ...v), (_, f) => prog.set(f));
        full = false;
        if (!data || my !== want) { my = -1; continue; }
        last = { data, nx: n, ny: n, view: v, engine: "gpu" };
        paint(data, n, n, v); prog.set(1);
        status.textContent = `${n}×${n} on the GPU in ${fmt((performance.now() - t0) / 1000, 2)} s`;
      }
    } catch (e) { engine = "python"; engineSel.set("python"); toast(`GPU preview stopped: ${e.message}. Using Python.`, "err"); pumping = full = false; showEngine(); compute(); return; }
    pumping = full = false;
  }

  async function checkPreview() {
    checkBtn.disabled = true;
    checkBox.replaceChildren(h("p", { class: "hint" }, "Computing on both…"));
    try {
      if (!GPU_OBSERVABLES.includes(S.obs.get())) throw new Error("the GPU does not draw this observable");
      const sp = spec(96, 96), ref = await runJob("map", sp).promise, own = GpuMap.create(), g = await own.map(sp);
      own.destroy();
      const same = compare(g, decodeF32(ref.data), S.obs.get(), sp.dt);
      checkBox.replaceChildren(h("p", {}, h("b", {}, `${fmt(100 * same, 1)}% of 9,216 pixels agree.`)), h("p", { class: "hint" },
        S.obs.get() === "first_flip" ? "Agreement means the same flip time within one step, or no flip in both." : S.obs.get() === "rotations" ? "Agreement means the same count." : "Agreement means within 1%."),
      h("p", { class: "hint" }, "The rest are chaotic starts, where rounding in the seventh digit grows until the outcome changes. Longer times and deeper zooms agree less."));
      checkBox.dataset.agreement = same;
    } catch (e) { checkBox.replaceChildren(h("div", { class: "note err" }, e.message)); }
    checkBtn.disabled = false;
  }

  /** Make sure the picture on screen is a Python render of this view. */
  async function final() {
    if (last && last.engine === "python" && last.view === view) return true;
    toast("Rendering this view with Python first");
    return compute(true);
  }

  function pushView(v, replaceLast = false) {
    view = v.map((r) => [+r[0].toFixed(6), +r[1].toFixed(6)]);
    if (replaceLast && history.length > 1 && history[history.length - 1].pan) history[history.length - 1] = Object.assign(view, { pan: true });
    else history.push(replaceLast ? Object.assign(view, { pan: true }) : view);
    renderHistory();
  }
  function debounceCompute() { clearTimeout(timer); timer = setTimeout(compute, 350); }

  function renderHistory() {
    histBox.innerHTML = "";
    history.slice(-12).forEach((v, i, arr) => {
      const zoom = 360 / (v[0][1] - v[0][0]);
      const b = h("button", { class: `btn sm ${i === arr.length - 1 ? "primary" : ""}`, type: "button", "data-tip": `θ₁ ${fmt(v[0][0], 2)}…${fmt(v[0][1], 2)}°, θ₂ ${fmt(v[1][0], 2)}…${fmt(v[1][1], 2)}°` }, `${fmtSig(zoom, 3)}×`);
      b.addEventListener("click", () => { view = v; fly(); compute(); });
      histBox.append(b);
    });
  }

  function spec(nx, ny, xr = view[0], yr = view[1]) {
    return { config: state.config, observable: S.obs.get(), theta1_range: xr, theta2_range: yr, nx, ny, t_max: S.tmax.get(), dt: S.dt.get(), omega1: S.w1.get(), omega2: S.w2.get() };
  }

  async function compute(python = false) {
    if (python !== true && gpuNow()) { preview(); return true; }
    if (job) job.cancel();
    if (gpu) { want++; gpu.stop(); }
    showEngine();
    const my = ++turn, v = view; let ok = false;
    const n = Math.round(S.res.get());
    runBtn.disabled = true; cancelBtn.disabled = false;
    clearTimeout(timer);
    const passes = progressive && n >= 120 ? [Math.round(n / 4), n] : [n];
    try {
      for (const res of passes) {
        status.textContent = `computing ${res}×${res} = ${res * res} initial conditions…`;
        prog.set(0);
        job = runJob("map", spec(res, res, ...v), {
          partial: true, interval: 300,
          onProgress: (f, info) => {
            prog.set(f);
            if (info.partial && info.partial.data) paint(decodeF32(info.partial.data), info.partial.nx, info.partial.ny, v);
          },
        });
        const r = await job.promise;
        if (my !== turn) return false;
        last = { ...r, data: decodeF32(r.data), view: v, engine: "python" };
        paint(last.data, r.nx, r.ny, v); label("python"); ok = r.nx === n;
        status.textContent = `${r.nx}×${r.ny} in ${fmt(r.runtime_s, 2)} s by Python · NaN ${fmt(100 * r.nan_fraction, 1)}% · cached by digest ${r.digest.slice(0, 8)}`;
      }
    } catch (e) { if (e.message !== "cancelled") toast(e.message, "err"); if (my === turn) status.textContent = e.message; }
    if (my === turn) { runBtn.disabled = false; cancelBtn.disabled = true; job = null; }
    return ok;
  }

  function paint(data, nx, ny, v = view) {
    const o = OBS[S.obs.get()];
    hm.set(data, nx, ny, v[0], v[1], { cmap: cmap.get(), log: logScale.querySelector("input").checked, invert: inv.querySelector("input").checked,
      clip: clip.get(), unit: `${o.label} [${o.unit}]${logScale.querySelector("input").checked ? " (log)" : ""}`, vname: o.label, nanLabel: o.nan,
      nanColor: nanRGB() });
    if (shown !== v) hm.setView(...shown);
  }
  function repaint() { if (last) paint(last.data, last.nx, last.ny, last.view); }

  function showPick(x, y, v) {
    const o = OBS[S.obs.get()];
    if (last) { // the start this pixel stands for: its centre
      const snap = (q, [lo, hi], n) => lo + ((Math.floor(((q - lo) / (hi - lo)) * n) + 0.5) * (hi - lo)) / n;
      x = snap(x, last.view[0], last.nx); y = snap(y, last.view[1], last.ny);
    }
    hm.overlays = [{ type: "cross", x, y, color: token("fg") }];
    hm.draw();
    pick.innerHTML = "";
    pick.append(h("dl", { class: "kv" },
      h("dt", {}, "θ₁(0)"), h("dd", {}, `${fmt(x, 3)}°`), h("dt", {}, "θ₂(0)"), h("dd", {}, `${fmt(y, 3)}°`),
      h("dt", {}, o.label), h("dd", {}, Number.isFinite(v) ? `${fmtSig(v, 4)} ${o.unit}` : o.nan)),
      h("div", { class: "btn-row", style: { marginTop: "8px" } },
        btn("Open in Playground", () => {
          const c = cloneDeep(state.config);
          c.initial = { theta1_deg: +x.toFixed(9), theta2_deg: +y.toFixed(9), omega1: S.w1.get(), omega2: S.w2.get() };
          c.name = `Map pixel (${fmt(x, 1)}°, ${fmt(y, 1)}°)`;
          setConfig(c);
          location.hash = "#/playground";
        }, { cls: "sm primary" })));
    watch(x, y);
  }

  // ---- live preview of the clicked pixel
  let live = null, asked = 0;
  function closeLive() { asked++; if (live) { live.off(); live.stage.destroy(); live.el.remove(); live = null; } }
  async function watch(x, y) {
    const my = ++asked, c = cloneDeep(state.config);
    c.initial = { theta1_deg: x, theta2_deg: y, omega1: S.w1.get(), omega2: S.w2.get() };
    c.numerics = { ...c.numerics, method: "rk4", dt: S.dt.get(), t_max: Math.max(6, S.tmax.get()), output_dt: Math.max(1 / 120, S.dt.get()) }; // the step of the map, so the preview is the same calculation
    try {
      const r = await api.post("/api/simulate", { config: c });
      if (my !== asked) return;
      const F = (a) => Float64Array.from(a, (v) => (v === null ? NaN : v));
      const s = { p: r.config.physical, config: r.config, th1: F(r.theta1), th2: F(r.theta2), t: F(r.t) };
      s.n = s.t.length; s.dt = s.t[1] - s.t[0]; s.tEnd = s.t[s.n - 1];
      addPositions(s, s.p);
      if (!live) {
        const box = h("div", { class: "stage-wrap" }), text = h("div", { class: "pick-text" });
        const el = h("div", { class: "pick-live", role: "group", "aria-label": "Live preview of the selected pixel" }, box, text, h("button", { class: "btn ghost sm icon", type: "button", "aria-label": "Close preview", onclick: closeLive }, "×"));
        mapStage.append(el);
        const stage = new Stage(box, { toolbar: false, hud: false }), clk = new LocalClock(1);
        live = { el, stage, clk, text, off: bus.on("frame", (_, dt) => { const t = clk.advance(dt); stage.draw(t, dt); live.time.textContent = `${fmt(t, 1)} s`; }) };
      }
      const m = hm.map, [sx] = m ? m.fwd(x, y) : [0];
      live.el.classList.toggle("left", !!m && sx > m.ox + m.W / 2); // away from the pixel itself
      live.time = h("span", { class: "mono" });
      const flip = r.events.find((e) => e.kind === "flip");
      live.text.replaceChildren(h("b", {}, `${fmt(x, 1)}°, ${fmt(y, 1)}°`), live.time, h("span", {}, flip ? `First flip at ${fmt(flip.t, 2)} s` : `No flip in ${fmt(s.tEnd, 0)} s`));
      live.stage.r.setBodies([s]); live.stage.r.resetEffects();
      live.clk.tEnd = s.tEnd; live.clk.set(0); live.clk.play(true);
    } catch (e) { if (my === asked) toast(e.message, "err"); }
  }

  function loadBookmarks() { try { return JSON.parse(localStorage.getItem(BOOKMARKS_KEY) || "[]"); } catch { return []; } }
  function renderBookmarks() {
    bmBox.innerHTML = "";
    const bms = loadBookmarks();
    if (!bms.length) bmBox.append(h("p", { class: "hint" }, "No bookmarks yet."));
    bms.forEach((b, i) => bmBox.append(h("div", { class: "field-row" },
      h("button", { class: "btn ghost sm", type: "button", onclick: () => { S.obs.set(b.obs); view = b.view; pushView(b.view); compute(); } }, b.name),
      h("button", { class: "btn ghost sm", type: "button", "aria-label": "Delete bookmark", onclick: () => { const x = loadBookmarks(); x.splice(i, 1); localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(x)); renderBookmarks(); } }, "×"))));
  }
  function addBookmark() {
    const name = prompt("Bookmark name", `${OBS[S.obs.get()].label} @ ${fmt((view[0][0] + view[0][1]) / 2, 1)}°, ${fmt((view[1][0] + view[1][1]) / 2, 1)}°`);
    if (!name) return;
    const x = loadBookmarks(); x.push({ name, view, obs: S.obs.get() });
    try { localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(x)); } catch {}
    renderBookmarks();
  }

  async function exportPNG(scale) {
    if (!(await final())) return;
    hm.toPNG(scale).toBlob((b) => download(b, `chaos-map-${S.obs.get()}-${last.digest.slice(0, 8)}.png`));
  }
  async function exportCSV() {
    if (!(await final())) return;
    const view = last.view;
    const xs = [], ys = [];
    for (let i = 0; i < last.nx; i++) xs.push(view[0][0] + ((i + 0.5) / last.nx) * (view[0][1] - view[0][0]));
    for (let j = 0; j < last.ny; j++) ys.push(view[1][0] + ((j + 0.5) / last.ny) * (view[1][1] - view[1][0]));
    const lines = [`# Double Pendulum Simulator map: ${S.obs.get()} [${OBS[S.obs.get()].unit}]`, `# spec: ${JSON.stringify(last.spec)}`, "theta1_deg,theta2_deg,value"];
    for (let j = 0; j < last.ny; j++) for (let i = 0; i < last.nx; i++) { const v = last.data[j * last.nx + i]; lines.push(`${xs[i].toFixed(6)},${ys[j].toFixed(6)},${Number.isFinite(v) ? v : ""}`); }
    download(new Blob([lines.join("\n")], { type: "text/csv" }), `chaos-map-${S.obs.get()}.csv`);
  }

  // --- zoom movie: recompute the map at every zoom level and encode on the server
  function movieControls() {
    const frames = slider({ label: "Frames", min: 4, max: 120, step: 1, value: 24, digits: 0 });
    const factor = slider({ label: "Total zoom", unit: "×", min: 2, max: 1000, log: true, value: 20 });
    const mres = slider({ label: "Frame resolution", unit: "px", min: 80, max: 400, step: 10, value: 180, digits: 0 });
    const fmtSel = select({ label: "Format", value: "gif", options: [["gif", "GIF"], ["mp4", "MP4"]] });
    const mprog = progressBar();
    let cancel = false;
    const go = btn("Render zoom movie", async () => {
      cancel = false; go.disabled = true;
      const [xr, yr] = view;
      const cx = (xr[0] + xr[1]) / 2, cy = (yr[0] + yr[1]) / 2, w0 = xr[1] - xr[0], h0 = yr[1] - yr[0];
      const N = frames.get(), F = factor.get(), res = Math.round(mres.get());
      const size = 640;
      try {
        const enc = await api.post("/api/encode/start", { format: fmtSel.get(), fps: 8, width: size, height: size, loop: true });
        for (let k = 0; k < N && !cancel; k++) {
          const z = Math.pow(F, k / Math.max(1, N - 1));
          const xrk = [cx - w0 / 2 / z, cx + w0 / 2 / z], yrk = [cy - h0 / 2 / z, cy + h0 / 2 / z];
          const j = runJob("map", spec(res, res, xrk, yrk));
          const r = await j.promise;
          const data = decodeF32(r.data);
          const cv = frameCanvas(data, r.nx, r.ny, xrk, yrk, z, size);
          const blob = await new Promise((rs) => cv.toBlob(rs, "image/png"));
          await fetch(`/api/encode/${enc.id}/frame`, { method: "POST", body: blob });
          mprog.set((k + 1) / N);
        }
        if (cancel) { await api.del(`/api/encode/${enc.id}`); toast("Zoom movie cancelled"); }
        else {
          const info = await api.post(`/api/encode/${enc.id}/finish`, {});
          const res2 = await fetch(`/api/encode/${enc.id}/file`);
          download(await res2.blob(), `fractal-zoom.${info.format}`);
          toast(`Zoom movie: ${info.frames} recomputed frames, ${fmt(info.bytes / 1e6, 2)} MB`, "ok");
        }
      } catch (e) { toast(e.message, "err"); }
      go.disabled = false;
    }, { cls: "sm primary" });
    const stop = btn("Cancel", () => { cancel = true; }, { cls: "sm" });
    return [frames, factor, mres, fmtSel, h("div", { class: "btn-row" }, go, stop), mprog,
      h("p", { class: "hint" }, "Zooms toward the centre of the current view. Every frame is a new computation at its own zoom level.")];
  }

  function frameCanvas(data, nx, ny, xr, yr, z, size) {
    const tmp = document.createElement("div");
    tmp.style.cssText = `position:fixed;left:-9999px;width:${size}px;height:${size}px`;
    document.body.append(tmp);
    const off = new Heatmap(tmp, { square: true });
    off.set(data, nx, ny, xr, yr, { cmap: cmap.get(), log: logScale.querySelector("input").checked, invert: inv.querySelector("input").checked, clip: clip.get() });
    const c = document.createElement("canvas");
    c.width = size; c.height = size;
    const ctx = c.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(off.img, 0, 0, size, size);
    ctx.fillStyle = rgba(tokenRGB("panel"), 0.85); ctx.fillRect(0, size - 26, size, 26);
    ctx.fillStyle = token("text"); ctx.font = `13px ${token("mono")}`;
    ctx.fillText(`${OBS[S.obs.get()].label} · zoom ${fmtSig(z, 3)}× · θ₁ ${fmt((xr[0] + xr[1]) / 2, 3)}°, θ₂ ${fmt((yr[0] + yr[1]) / 2, 3)}°`, 10, size - 9);
    off.destroy(); tmp.remove();
    return c;
  }

  renderHistory();
  renderBookmarks();
  showEngine();
  compute();
  const offConfig = bus.on("config", again);
  return () => { offConfig(); closeLive(); cancelAnimationFrame(flight); turn++; want++; if (gpu) gpu.destroy(); base.unsub(); ws.unsub(); offTheme(); if (job) job.cancel(); clearTimeout(timer); hm.destroy(); };
}
