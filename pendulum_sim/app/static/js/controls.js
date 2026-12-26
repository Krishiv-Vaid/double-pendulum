// Reusable control groups: physical/numerical configuration, visuals, presets, timeline.

import { PALETTES, cssGradient, isLight, mix, paletteStops, token } from "./palettes.js";
import { bus, clock, cloneDeep, setConfig, setVisual, state } from "./state.js";
import { ICONS, h, check, fitCanvas, hint, info, more, section, select, slider, fmt } from "./ui.js";

export const GRAVITY = [
  ["Earth", 9.81], ["Moon", 1.62], ["Mars", 3.71], ["Jupiter", 24.79],
];

export const TRAIL_MODES = [
  ["fade", "Fading tail"], ["full", "Full history"], ["exposure", "Long exposure"], ["velocity", "Velocity-coloured"],
  ["acceleration", "Acceleration-coloured"], ["energy", "Kinetic-energy-coloured"], ["time", "Time gradient"],
  ["dashed", "Segmented dashed"], ["dual", "Dual-mass trails"], ["lineart", "Minimal line art"],
  ["ghost", "Ghost of previous run"], ["particles", "Particle emission"],
];

export const PARTICLES = [
  ["none", "None"], ["sparks", "Sparks"], ["dust", "Glowing dust"], ["comet", "Comet tail"], ["burst", "Energy bursts (flips)"],
  ["confetti", "Confetti"], ["stars", "Starfield"], ["smoke", "Smoke"],
];

export const BACKGROUNDS = [["theme", "Theme"], ["black", "Charcoal"], ["white", "Paper"], ["transparent", "Transparent"]];

function commit(mutator) {
  const c = cloneDeep(state.config);
  mutator(c);
  setConfig(c);
}

/** Physical + initial + forcing + numerics controls bound to state.config. */
export function configControls({ open = ["initial", "physical"], initial = true, forcing = true, numerics = true } = {}) {
  const c = state.config;
  const S = (sec, key, o) => slider({
    ...o, value: c[sec][key],
    onChange: (v) => commit((cfg) => { cfg[sec][key] = v; }),
  });
  const refs = {};
  const sections = [];
  if (initial) {
  refs.th1 = S("initial", "theta1_deg", { label: "θ₁(0)", unit: "deg", min: -180, max: 180, step: 0.1, digits: 2, tip: "Upper rod angle from the downward vertical, counter-clockwise positive" });
  refs.th2 = S("initial", "theta2_deg", { label: "θ₂(0)", unit: "deg", min: -180, max: 180, step: 0.1, digits: 2, tip: "Lower rod angle from the downward vertical" });
  refs.w1 = S("initial", "omega1", { label: "ω₁(0)", unit: "rad/s", min: -15, max: 15, step: 0.01, digits: 3 });
  refs.w2 = S("initial", "omega2", { label: "ω₂(0)", unit: "rad/s", min: -15, max: 15, step: 0.01, digits: 3 });
  sections.push(section("Starting position", open.includes("initial"), refs.th1, refs.th2,
    more("Starting velocities", refs.w1, refs.w2)));
  }

  refs.m1 = S("physical", "m1", { label: "m₁", unit: "kg", min: 0.05, max: 10, step: 0.01, digits: 3 });
  refs.m2 = S("physical", "m2", { label: "m₂", unit: "kg", min: 0.05, max: 10, step: 0.01, digits: 3 });
  refs.L1 = S("physical", "L1", { label: "L₁", unit: "m", min: 0.1, max: 3, step: 0.01, digits: 3 });
  refs.L2 = S("physical", "L2", { label: "L₂", unit: "m", min: 0.1, max: 3, step: 0.01, digits: 3 });
  refs.g = S("physical", "g", { label: "g", unit: "m/s²", min: 0.1, max: 30, step: 0.01, digits: 3, tip: "Constant uniform gravitational acceleration" });
  const gbtns = h("div", { class: "btn-row" }, ...GRAVITY.map(([n, g]) =>
    h("button", { class: "btn sm", type: "button", onclick: () => commit((cfg) => { cfg.physical.g = g; }), "data-tip": `${n}: g = ${g} m/s² (simplified constant-gravity experiment)` }, n)));
  sections.push(section("Masses, lengths, gravity", open.includes("physical"), refs.m1, refs.m2, refs.L1, refs.L2, refs.g, gbtns));

  if (forcing) {
    refs.b1 = S("physical", "damping1", { label: "Pivot damping b₁", unit: "N·m·s", min: 0, max: 3, step: 0.001, digits: 3, tip: "Viscous torque −b₁ω₁ at the pivot" });
    refs.b2 = S("physical", "damping2", { label: "Elbow damping b₂", unit: "N·m·s", min: 0, max: 3, step: 0.001, digits: 3, tip: "Viscous torque −b₂(ω₂−ω₁) at the elbow joint" });
    refs.A = S("physical", "drive_amplitude", { label: "Drive torque A", unit: "N·m", min: 0, max: 50, step: 0.01, digits: 3, tip: "Applied torque A cos(Ωt + φ) on the upper rod at the pivot" });
    refs.W = S("physical", "drive_frequency", { label: "Drive frequency Ω", unit: "rad/s", min: 0, max: 15, step: 0.01, digits: 3 });
    refs.phi = S("physical", "drive_phase", { label: "Drive phase φ", unit: "rad", min: -3.1416, max: 3.1416, step: 0.01, digits: 3 });
    sections.push(section("Damping & driving", open.includes("forcing"), refs.b1, refs.b2, refs.A, refs.W, refs.phi,
      hint("With forcing, the energy diagnostic becomes the energy-balance residual E(t) − E₀ − (W_drive − W_damp).")));
  }

  if (numerics) {
    refs.method = select({ label: "Integrator", value: c.numerics.method, options: [["rk4", "RK4 (fixed step)"], ["rk45", "RK45 (Dormand–Prince 5(4))"], ["dop853", "DOP853 (8th order)"]],
      onChange: (v) => commit((cfg) => { cfg.numerics.method = v; }) });
    refs.dt = S("numerics", "dt", { label: "RK4 step Δt", unit: "s", min: 1e-5, max: 0.05, log: true, tip: "Used by RK4 only" });
    refs.rtol = S("numerics", "rtol", { label: "rtol", min: 1e-13, max: 1e-3, log: true, tip: "Relative tolerance (adaptive methods)" });
    refs.atol = S("numerics", "atol", { label: "atol", min: 1e-13, max: 1e-3, log: true, tip: "Absolute tolerance (adaptive methods)" });
    refs.tmax = S("numerics", "t_max", { label: "Duration", unit: "s (physical)", min: 1, max: 120, step: 1, digits: 1 });
    refs.odt = S("numerics", "output_dt", { label: "Output spacing", unit: "s", min: 1 / 960, max: 1 / 30, log: true, tip: "Spacing of stored samples. Playback interpolates between samples for display only." });
    sections.push(section("Duration & solver", open.includes("numerics"), refs.tmax, refs.method, refs.dt,
      more("Tolerances and sampling", refs.rtol, refs.atol, refs.odt)));
  }

  const el = h("div", {}, ...sections);
  const sync = (cfg) => {
    const m = { th1: ["initial", "theta1_deg"], th2: ["initial", "theta2_deg"], w1: ["initial", "omega1"], w2: ["initial", "omega2"],
      m1: ["physical", "m1"], m2: ["physical", "m2"], L1: ["physical", "L1"], L2: ["physical", "L2"], g: ["physical", "g"],
      b1: ["physical", "damping1"], b2: ["physical", "damping2"], A: ["physical", "drive_amplitude"], W: ["physical", "drive_frequency"], phi: ["physical", "drive_phase"],
      dt: ["numerics", "dt"], rtol: ["numerics", "rtol"], atol: ["numerics", "atol"], tmax: ["numerics", "t_max"], odt: ["numerics", "output_dt"] };
    for (const [k, [s, key]] of Object.entries(m)) if (refs[k]) refs[k].set(cfg[s][key]);
    if (refs.method) refs.method.set(cfg.numerics.method);
  };
  el.sync = sync;
  el.unsub = bus.on("config", sync);
  return el;
}

export function paletteGrid(onPick) {
  const grid = h("div", { class: "palette-grid" });
  const btns = Object.entries(PALETTES).filter(([, p]) => !p.hidden).map(([k, p]) => {
    const sw = h("span", { class: "swatch" });
    const b = h("button", { type: "button", "aria-pressed": String(state.visual.palette === k || (k === "white" && state.visual.palette === "black")) }, sw, p.label);
    b.paint = () => { sw.style.background = cssGradient(paletteStops(k)); };
    b.paint();
    b.addEventListener("click", () => {
      btns.forEach((x) => x.setAttribute("aria-pressed", "false"));
      b.setAttribute("aria-pressed", "true");
      setVisual({ palette: k });
      onPick && onPick(k);
    });
    return b;
  });
  grid.append(...btns);
  const off = bus.on("theme", () => { if (grid.isConnected) btns.forEach((b) => b.paint()); else off(); });
  return grid;
}

/** Visual settings. `full` adds the studio-only controls. */
export function visualControls({ full = false, open = [] } = {}) {
  const v = state.visual;
  const live = {}; // controls by the setting they show
  const keep = (key, el) => (live[key] = el);
  const V = (key, o) => keep(key, slider({ ...o, value: v[key], onInput: (x) => setVisual({ [key]: x }) }));
  const parts = [];
  parts.push(section("Trail", open.includes("palette"),
    paletteGrid(),
    keep("trail", select({ label: "Trail mode", value: v.trail, options: TRAIL_MODES, onChange: (x) => setVisual({ trail: x }) })),
    V("trailSeconds", { label: "Trail length", unit: "s", min: 0.1, max: 30, step: 0.1, digits: 1 }),
    V("trailWidth", { label: "Trail width", unit: "px", min: 0.5, max: 8, step: 0.1, digits: 1 }),
    V("glow", { label: "Bloom", min: 0, max: 0.25, step: 0.01, digits: 2, tip: "A faint bloom around the trail; a rendering effect only" }),
  ));
  if (full) {
    parts.push(section("Particles", open.includes("particles"),
      keep("particles", select({ label: "Effect", value: v.particles, options: PARTICLES, onChange: (x) => setVisual({ particles: x }) })),
      V("particleRate", { label: "Emission rate", min: 0, max: 5, step: 0.05, digits: 2 }),
      V("particleLife", { label: "Lifetime", unit: "s", min: 0.1, max: 5, step: 0.05, digits: 2 }),
      V("particleSize", { label: "Size", min: 0.2, max: 4, step: 0.05, digits: 2 }),
      V("particleSpeed", { label: "Speed", min: 0, max: 4, step: 0.05, digits: 2 }),
      V("particleOpacity", { label: "Opacity", min: 0.05, max: 1, step: 0.01, digits: 2 }),
      hint("Particles are purely decorative; they never touch the numerical simulation.")));
    parts.push(section("Camera", open.includes("camera"),
      keep("camera", select({ label: "Mode", value: v.camera, options: [["static", "Static (centre on pivot)"], ["autofit", "Auto-fit"], ["follow", "Follow lower mass"]], onChange: (x) => setVisual({ camera: x }) })),
      V("zoom", { label: "Zoom", min: 0.3, max: 4, step: 0.01, digits: 2 }),
      V("easing", { label: "Camera easing", min: 0.01, max: 0.6, step: 0.01, digits: 2 }),
      V("motionBlur", { label: "Motion blur", min: 0, max: 0.95, step: 0.01, digits: 2 }),
      hint("Scroll to zoom and drag empty space to pan. Double-click resets the view. Scaling is uniform, so the geometry is never distorted.")));
    parts.push(section("Scene", open.includes("scene"),
      keep("background", select({ label: "Background", value: v.background, options: BACKGROUNDS, onChange: (x) => setVisual({ background: x }) })),
      V("massSize", { label: "Mass size", min: 0.3, max: 3, step: 0.05, digits: 2 }),
      keep("rods", check("Show rods", v.rods, (x) => setVisual({ rods: x }))),
      keep("showPivot", check("Show pivot", v.showPivot, (x) => setVisual({ showPivot: x })))));
  }
  parts.push(section("Overlays", open.includes("overlays"),
    keep("hud", check("Readout on the stage", v.hud, (x) => setVisual({ hud: x }))),
    keep("grid", check("Metric grid + scale bar", v.grid, (x) => setVisual({ grid: x }))),
    keep("com", check("Centre-of-mass tracker", v.com, (x) => setVisual({ com: x }))),
    keep("vectors", select({ label: "Vectors at lower mass", value: v.vectors, options: [["none", "None"], ["velocity", "Velocity v₂"], ["acceleration", "Acceleration a₂"]], onChange: (x) => setVisual({ vectors: x }),
      tip: "Vectors at the current trajectory sample only — not a vector field over the 4D state space" })),
    keep("render3d", check("3D presentation", v.render3d, (x) => setVisual({ render3d: x }), "A perspective rendering of the same planar motion; no extra degree of freedom"))));
  const el = h("div", {}, ...parts);
  // Presets, saved artworks and the art generator change these settings too.
  el.unsub = bus.on("visual", (now, patch) => { for (const key of Object.keys(patch || {})) if (live[key] && !live[key].contains(document.activeElement)) live[key].set(now[key]); });
  return el;
}

export function presetPicker(onPick) {
  const sel = select({
    label: "Preset", value: state.activePreset || "",
    options: [["", "Choose a preset"], ...state.presets.map((p) => [p.id, p.title])],
    onChange: (id) => { const p = state.presets.find((x) => x.id === id); if (p) onPick(p); },
  });
  const desc = h("p", { class: "hint", style: { display: state.activePreset ? "" : "none" } });
  const show = (id) => {
    const p = state.presets.find((x) => x.id === id);
    if (!p) { desc.style.display = "none"; return; }
    desc.style.display = "";
    desc.innerHTML = "";
    desc.append(p.description, " ", h("span", { class: "muted" }, `Expect: ${p.expected}`));
  };
  show(state.activePreset);
  const el = h("div", { class: "field" }, sel, desc);
  el.unsub = bus.on("preset", (id) => { sel.set(id || ""); show(id); });
  return el;
}

export function applyPreset(p) {
  state.activePreset = p.id;
  // The palette is the viewer's choice, so presets leave it alone here (their
  // palette still applies to CLI and Python renders).
  if (p.visual) setVisual({ ...p.visual, palette: state.visual.palette, trailSeconds: p.visual.trail_seconds ?? state.visual.trailSeconds });
  setConfig(p.config);
  bus.emit("preset", p.id);
}

// Event kinds are told apart by label, tone and marker height, not by hue alone.
const EVENT_COLORS = { flip: "accent", max_speed: "fg-2", acceleration: "fg-3", energy_error: "fg-2", bookmark: "fg", divergence: "accent", poincare: "fg-2" };
export function eventColor(kind) { return token(EVENT_COLORS[kind] || "fg-2"); }

/** Timeline scrubber: kinetic-energy silhouette, event ticks, bookmarks, A/B
 *  marks and a selection range. The static part is cached; only the played
 *  portion and the head are redrawn per frame. */
export class Timeline {
  constructor(container, { onSeek, onRange } = {}) {
    this.canvas = h("canvas", { "aria-label": "Timeline", "aria-description": "Drag to scrub. Shift-drag selects a range for export.", role: "slider", tabindex: "0", "aria-valuemin": "0" });
    this.tip = h("div", { class: "tip" });
    this.el = h("div", { class: "timeline" }, this.canvas, this.tip);
    container.append(this.el);
    this.layer = document.createElement("canvas");
    this.onSeek = onSeek; this.onRange = onRange;
    this.range = null; this.marks = {};
    let mode = null, start = 0;
    const tAt = (e) => {
      const r = this.canvas.getBoundingClientRect();
      return Math.max(0, Math.min(1, (e.clientX - r.left - 8) / (r.width - 16))) * (state.sim ? state.sim.tEnd : 0);
    };
    const c = this.canvas;
    c.addEventListener("pointerdown", (e) => {
      c.setPointerCapture(e.pointerId);
      if (e.shiftKey) { mode = "range"; start = tAt(e); this.range = [start, start]; }
      else { mode = "seek"; onSeek && onSeek(tAt(e)); }
    });
    c.addEventListener("pointermove", (e) => {
      this.hover(e, tAt(e));
      if (mode === "seek") onSeek && onSeek(tAt(e));
      else if (mode === "range") { const t = tAt(e); this.range = [Math.min(start, t), Math.max(start, t)]; this.draw(); }
    });
    c.addEventListener("pointerleave", () => { this.tip.style.display = "none"; });
    const end = () => {
      if (mode === "range") { if (this.range[1] - this.range[0] < 0.05) this.range = null; onRange && onRange(this.range); }
      mode = null; this.draw();
    };
    c.addEventListener("pointerup", end); c.addEventListener("pointercancel", end);
    c.addEventListener("keydown", (e) => {
      const s = state.sim;
      if (!s) return;
      const step = e.shiftKey ? 1 : s.dt, to = { ArrowRight: clock.t + step, ArrowLeft: clock.t - step, PageUp: clock.t + 5, PageDown: clock.t - 5, Home: 0, End: s.tEnd }[e.key];
      if (to === undefined) return;
      onSeek(Math.max(0, Math.min(s.tEnd, to)));
      e.preventDefault(); e.stopPropagation();
    });
    this.ro = new ResizeObserver(() => this.draw());
    this.ro.observe(this.el);
  }

  hover(e, t) {
    const s = state.sim;
    if (!s || e.pointerType === "touch") return;
    const r = this.canvas.getBoundingClientRect(), tol = (s.tEnd / r.width) * 6;
    const near = [...(s.events || []), ...state.bookmarks].filter((x) => Math.abs(x.t - t) < tol).slice(0, 2);
    this.tip.replaceChildren(h("span", { class: "tv" }, `${fmt(t, 2)} s`), ...near.map((x) => h("div", {}, x.label)));
    this.tip.style.display = "block";
    this.tip.style.left = `${Math.max(0, Math.min(r.width - this.tip.offsetWidth, e.clientX - r.left - this.tip.offsetWidth / 2))}px`;
  }

  /** Repaint everything (new data, marks, theme or size). */
  draw() {
    const [w, hh, dpr] = fitCanvas(this.canvas);
    this.w = w; this.h = hh; this.dpr = dpr;
    this.layer.width = this.canvas.width; this.layer.height = this.canvas.height;
    const ctx = this.layer.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const s = state.sim, x = (t) => 8 + (s ? t / s.tEnd : 0) * (w - 16), base = hh - 12;
    this.x = x; this.base = base;
    if (s) {
      this.canvas.setAttribute("aria-valuemax", String(+s.tEnd.toFixed(2)));
      if (this.range) { ctx.fillStyle = token("raised-2"); ctx.fillRect(x(this.range[0]), 2, x(this.range[1]) - x(this.range[0]), hh - 4); }
      // Kinetic energy, peak per pixel: shows where the action is.
      const nx = Math.max(1, Math.floor(w - 16)), top = base - 10;
      this.wave = new Path2D(); this.wave.moveTo(8, base - 2);
      for (let i = 0; i < nx; i += 2) {
        let m = 0;
        for (let k = Math.floor((i / nx) * s.n), k1 = Math.min(s.n, Math.floor(((i + 2) / nx) * s.n) + 1); k < k1; k++) if (s.T[k] > m) m = s.T[k];
        this.wave.lineTo(8 + i, base - 2 - (m / s.maxT) * top);
      }
      this.wave.lineTo(w - 8, base - 2); this.wave.closePath();
      ctx.fillStyle = token("raised-2"); ctx.fill(this.wave);
    }
    ctx.fillStyle = token("fg-4"); roundRect(ctx, 8, base - 2, w - 16, 4, 2); ctx.fill();
    if (s) {
      for (const e of s.events || []) {
        if (e.kind !== "flip") continue;
        ctx.fillStyle = eventColor(e.kind); ctx.fillRect(x(e.t) - 0.75, base + 5, 1.5, 5);
      }
      ctx.fillStyle = token("fg");
      for (const b of state.bookmarks) { ctx.beginPath(); ctx.moveTo(x(b.t) - 4, 0); ctx.lineTo(x(b.t) + 4, 0); ctx.lineTo(x(b.t) + 4, 9); ctx.lineTo(x(b.t), 6); ctx.lineTo(x(b.t) - 4, 9); ctx.fill(); }
      ctx.font = `600 11px ${token("font")}`; ctx.textAlign = "center"; ctx.textBaseline = "top";
      for (const [k, t] of Object.entries(this.marks)) {
        if (t === null || t === undefined) continue;
        ctx.fillRect(x(t) - 0.5, 12, 1, base - 12); ctx.fillText(k, x(t), 0);
      }
    }
    this.tick();
  }

  /** Per-frame update: played portion and head. */
  tick() {
    if (!this.w) return;
    const ctx = this.canvas.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.drawImage(this.layer, 0, 0);
    const s = state.sim;
    if (!s) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const px = this.x(clock.t);
    if (!this.played || this.playedKey !== `${token("stage")}${token("accent")}`) { this.playedKey = `${token("stage")}${token("accent")}`; this.played = mix(token("panel"), token("accent"), isLight() ? 0.34 : 0.42); }
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, px, this.h); ctx.clip();
    ctx.fillStyle = this.played; ctx.fill(this.wave);
    ctx.fillStyle = token("accent"); roundRect(ctx, 8, this.base - 2, this.w - 16, 4, 2); ctx.fill();
    ctx.restore();
    ctx.fillStyle = token("accent"); ctx.beginPath(); ctx.arc(px, this.base, 6.5, 0, 7); ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = token("panel"); ctx.stroke();
    const now = Math.round(clock.t * 10) / 10;
    if (now !== this.aria) { this.aria = now; this.canvas.setAttribute("aria-valuenow", String(now)); this.canvas.setAttribute("aria-valuetext", `${now} seconds`); }
  }
  destroy() { this.ro.disconnect(); }
}

function roundRect(ctx, x, y, w, hh, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + hh, r); ctx.arcTo(x + w, y + hh, x, y + hh, r);
  ctx.arcTo(x, y + hh, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

export { info };

/** Local playback clock for views that animate their own datasets. */
export class LocalClock {
  constructor(tEnd = 1) { this.t = 0; this.tEnd = tEnd; this.playing = false; this.speed = 1; this.loop = true; this.listeners = new Set(); }
  advance(dtWall) {
    if (!this.playing) return this.t;
    this.t += dtWall * this.speed;
    if (this.t > this.tEnd) { if (this.loop) this.t = 0; else { this.t = this.tEnd; this.playing = false; this.emit(); } }
    return this.t;
  }
  set(t) { this.t = Math.max(0, Math.min(this.tEnd, t)); this.emit(); }
  play(p) { this.playing = p; this.emit(); }
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit() { this.listeners.forEach((f) => f(this)); }
}

export function miniTransport(lc, { speeds = [0.1, 0.25, 0.5, 1, 2, 4] } = {}) {
  const play = h("button", { class: "btn icon primary play", type: "button", "aria-label": "Play or pause" });
  const setIcon = () => { play.innerHTML = lc.playing ? ICONS.pause : ICONS.play; };
  play.addEventListener("click", () => lc.play(!lc.playing));
  const restart = h("button", { class: "btn icon sm ghost", type: "button", "aria-label": "Restart", "data-tip": "Restart", html: ICONS.reset });
  restart.addEventListener("click", () => lc.set(0));
  const sp = h("select", { "aria-label": "Playback speed" }, ...speeds.map((s) => h("option", { value: s }, `${s}×`)));
  sp.value = String(lc.speed);
  sp.addEventListener("change", () => { lc.speed = +sp.value; });
  const scrub = h("input", { type: "range", min: 0, max: 1000, value: 0, "aria-label": "Time", style: { flex: 1, minWidth: "110px" } });
  scrub.addEventListener("input", () => { const t = (scrub.value / 1000) * lc.tEnd; lc.play(false); lc.set(t); });
  const time = h("span", { class: "time" });
  const el = h("div", { class: "transport mini" }, restart, play, scrub, time, sp);
  el.update = () => {
    time.replaceChildren(h("b", {}, fmt(lc.t, 2)), ` / ${fmt(lc.tEnd, 1)} s`);
    sp.value = String(lc.speed);
    if (document.activeElement !== scrub || lc.playing) scrub.value = Math.round((lc.t / (lc.tEnd || 1)) * 1000);
    scrub.style.setProperty("--fill", `${(lc.t / (lc.tEnd || 1)) * 100}%`);
  };
  lc.on(() => { setIcon(); el.update(); });
  setIcon(); el.update();
  return el;
}
