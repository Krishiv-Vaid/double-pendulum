// Lab experiments about small motions, energy, solvers, parameter studies and other models.

import { decodeF32 } from "../api.js";
import { Heatmap, LineChart } from "../charts.js";
import { LocalClock, miniTransport } from "../controls.js";
import { paletteStops, rgba, sampler, seriesStyle, token } from "../palettes.js";
import { bus, cloneDeep, setConfig, state } from "../state.js";
import { btn, field, fitCanvas, fmt, fmtSig, h, hint, more, select, slider, toast } from "../ui.js";
import { F, b, card, runJobInto, toCSV, values } from "./kit.js";

const table = (head, rows) => h("div", { class: "table-wrap" }, h("table", { class: "data" }, h("tr", {}, ...head.map((x) => h("th", {}, x))), ...rows.map((r) => h("tr", {}, ...r.map((c, i) => h("td", { class: i ? "num" : "" }, c))))));
const box = (title, body) => h("div", { class: "panel" }, title ? h("div", { class: "panel-head" }, h("h2", {}, title)) : null, h("div", { class: "panel-body" }, body));

// ------------------------------------------------------------------ normal modes
export const modes = {
  id: "modes", group: "Motion", title: "Small swings and normal modes",
  question: "Tiny swings are perfectly orderly. How big can they get before that stops being true?",
  glyph: "M4 16C8 6 12 6 16 16S24 26 28 16S36 6 40 16L44 24",
  make() {
    const P = {
      amplitude_deg: slider({ label: "Swing size θ₁(0)", unit: "deg", min: 0.5, max: 90, step: 0.5, value: 5, digits: 1 }),
      shape: select({ label: "Starting shape", value: "mode1", options: [["mode1", "Slow mode: arms swing together"], ["mode2", "Fast mode: arms swing apart"], ["current", "Current θ₂/θ₁ ratio"]] }),
      t_max: slider({ label: "Watch for", unit: "s", min: 5, max: 60, step: 1, value: 20, digits: 0 }),
    };
    const c1 = card(), c2 = card(), info = h("div", { class: "stack" });
    const ch = new LineChart(c1, { title: "Angles [rad]: full equations (solid), linear theory (dashed)", xlabel: "time [s]", cls: "xl" });
    const chErr = new LineChart(c2, { title: "Error of the linear theory [rad]", xlabel: "time [s]" });
    return {
      kind: "modes", sync: true, auto: true, controls: P, setup: [P.shape, P.amplitude_deg, P.t_max], charts: [ch, chErr],
      systemOpts: { forcing: false, numerics: false },
      body: () => ({ config: state.config, breakdown_deg: 2, ...values(P) }),
      results: h("div", { class: "stack" }, c1, c2, info),
      show(r) {
        const c = r.comparison, t = F(c.t), m = r.normal_modes, a = token("accent"), g = token("fg");
        ch.set([{ x: t, y: F(c.theta1), color: a, dash: [], label: "θ₁" }, { x: t, y: F(c.theta2), color: g, dash: [], label: "θ₂" }, { x: t, y: F(c.theta1_linear), color: a, dash: [5, 4], alpha: 0.8 }, { x: t, y: F(c.theta2_linear), color: g, dash: [5, 4], alpha: 0.8 }]);
        chErr.set([{ x: t, y: F(c.max_abs_error), color: a }]);
        chErr.setHLines([{ y: (c.breakdown_threshold_deg * Math.PI) / 180, label: `${c.breakdown_threshold_deg}°` }]);
        const mk = c.breakdown_t !== null ? [{ x: c.breakdown_t, label: `off by ${c.breakdown_threshold_deg}°` }] : [];
        ch.setMarkers(mk); chErr.setMarkers(mk);
        info.replaceChildren(
          box("The two normal modes", table(["Mode", "ω [rad/s]", "Period [s]", "θ₂/θ₁"], [0, 1].map((k) => [k ? "Fast, arms opposed" : "Slow, arms together", fmt(m.omega[k], 4), fmt(m.period_s[k], 4), fmt(m.shape_ratio_theta2_over_theta1[k], 4)]))),
          box("The four ways to balance", table(["Position", "V [J]", "Eigenvalues of the linearization [1/s]", "Type"], r.equilibria.map((e) => [e.name, fmt(e.potential_energy, 2), e.eigenvalues.map(([re, im]) => `${fmt(re, 2)}${im >= 0 ? "+" : "−"}${fmt(Math.abs(im), 2)}i`).join(", "), e.classification]))));
      },
      summary: (r) => [["Slow mode period", `${fmt(r.normal_modes.period_s[0], 3)} s`], ["Fast mode period", `${fmt(r.normal_modes.period_s[1], 3)} s`], ["Linear theory holds for", r.comparison.breakdown_t === null ? "the whole run" : `${fmt(r.comparison.breakdown_t, 1)} s`, true], ["Largest angle", `${fmt(r.comparison.max_amplitude_deg, 1)}°`]],
      explain(r) {
        const c = r.comparison, m = r.normal_modes;
        return [["Near the bottom, every motion is a mix of two simple ones: a slow swing with the arms together (", b(`${fmt(m.period_s[0], 2)} s`), ") and a fast one with the arms opposed (", b(`${fmt(m.period_s[1], 2)} s`), ")."],
          c.breakdown_t === null ? `With swings up to ${fmt(c.max_amplitude_deg, 1)}°, linear theory stays within ${c.breakdown_threshold_deg}° for the whole run.` : ["With swings up to ", `${fmt(c.max_amplitude_deg, 1)}°, linear theory is off by more than ${c.breakdown_threshold_deg}° after `, b(`${fmt(c.breakdown_t, 1)} s`), ". The real swing takes longer than the linear one, so the two slip out of step."],
          "Linear theory replaces sin θ by θ. Try a larger swing and watch the dashed lines part from the solid ones sooner.",
          c.t.length ? "Damping and driving are switched off for this comparison." : ""].filter(Boolean);
      },
      csv: (r, req) => { const c = r.comparison; return toCSV("linear and nonlinear small oscillations", req, [["t_s", c.t], ["theta1", c.theta1], ["theta2", c.theta2], ["theta1_linear", c.theta1_linear], ["theta2_linear", c.theta2_linear], ["max_abs_error", c.max_abs_error]]); },
      actions: (r) => [0, 1].map((k) => btn(k ? "Play fast mode" : "Play slow mode", () => {
        const c = cloneDeep(state.config);
        c.initial = { theta1_deg: 3, theta2_deg: +(3 * r.normal_modes.shape_ratio_theta2_over_theta1[k]).toFixed(4), omega1: 0, omega2: 0 };
        c.name = `Normal mode ${k + 1}`;
        setConfig(c); location.hash = "#/playground";
      }, { cls: "sm" })),
    };
  },
};

// ------------------------------------------------------------------ energy landscape
export const landscape = {
  id: "landscape", group: "Motion", title: "Energy landscape",
  question: "Which positions can the pendulum reach with the energy it has?",
  glyph: "M4 26C12 26 12 8 20 8S28 22 34 22S40 12 44 6M8 16C14 16 14 4 20 4",
  make() {
    const c1 = card(), info = h("div");
    const wrapPi = (a) => ((((a + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI;
    const hm = new Heatmap(c1, { xlabel: "θ₁ [rad]", ylabel: "θ₂ [rad]", xname: "θ₁", yname: "θ₂", vname: "V [J]", square: true, cls: "square",
      onPick(x, y) {
        const c = cloneDeep(state.config);
        c.initial = { theta1_deg: +((x * 180) / Math.PI).toFixed(2), theta2_deg: +((y * 180) / Math.PI).toFixed(2), omega1: 0, omega2: 0 };
        setConfig(c);
        toast("New start, at rest", "ok");
      } });
    c1.style.maxWidth = "min(100%, 74vh)";
    return {
      kind: "landscape", sync: true, auto: true, follow: true, controls: {}, charts: [hm], systemOpts: { forcing: false, numerics: false },
      setup: [hint("Click the map to release the pendulum from there, at rest.")],
      body: () => ({ config: state.config, n: 181 }),
      results: h("div", { class: "stack" }, c1, info),
      show(r) {
        const V = decodeF32(r.V), n = r.n, traj = [], cont = [], s = state.sim, at = (i) => -Math.PI + (i / (n - 1)) * 2 * Math.PI;
        if (s) {
          let prev = null;
          for (let i = 0, step = Math.max(1, Math.floor(s.n / 4000)); i < s.n; i += step) {
            const p = [wrapPi(s.th1[i]), wrapPi(s.th2[i])];
            if (prev && (Math.abs(p[0] - prev[0]) > Math.PI || Math.abs(p[1] - prev[1]) > Math.PI)) traj.push([NaN, NaN]);
            traj.push(p); prev = p;
          }
        }
        // The V = E₀ contour: linear interpolation along the grid edges it crosses.
        for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
          const a = V[j * n + i] - r.E0;
          if (i + 1 < n) { const c = V[j * n + i + 1] - r.E0; if (a * c < 0) cont.push([at(i + a / (a - c)), at(j)]); }
          if (j + 1 < n) { const c = V[(j + 1) * n + i] - r.E0; if (a * c < 0) cont.push([at(i), at(j + a / (a - c))]); }
        }
        hm.overlays = [{ type: "points", pts: cont, color: token("fg"), r: 1.1, alpha: 0.9 }, { type: "path", pts: traj, color: token("fg"), width: 1, alpha: 0.45 },
          { type: "points", pts: r.equilibria.map((e) => [Math.min(e.theta1, Math.PI - 1e-6), Math.min(e.theta2, Math.PI - 1e-6), e.name]), color: token("fg"), r: 4 }];
        hm.set(V, n, n, [-Math.PI, Math.PI], [-Math.PI, Math.PI], { cmap: "auto", unit: "V [J]", clip: 0 });
        info.replaceChildren(box("Balance points", table(["Position", "V [J]", "Type"], r.equilibria.map((e) => [e.name, fmt(e.potential_energy, 2), e.classification]))));
      },
      summary(r) { const V = decodeF32(r.V), ok = V.reduce((n, v) => n + (v <= r.E0 ? 1 : 0), 0) / V.length; r.reach = ok; return [["Total energy", `${fmt(r.E0, 2)} J`], ["Reachable positions", `${Math.round(100 * ok)}%`, true], ["Lowest V", `${fmt(r.min, 2)} J`], ["Highest V", `${fmt(r.max, 2)} J`]]; },
      explain(r) {
        const eq = Object.fromEntries(r.equilibria.map((e) => [e.name, e.potential_energy])), names = Object.keys(eq).filter((k) => eq[k] > r.E0 + 1e-9);
        return ["Colour shows the potential energy of every position. The outline marks where it equals the total energy; without a drive the pendulum cannot cross it.",
          [`With ${fmt(r.E0, 2)} J, `, b(`${Math.round(100 * (r.reach ?? 0))}% of all positions`), " are within reach."],
          names.length ? `It lacks the energy to pass through: ${names.join(", ")}.` : "It has enough energy to pass through all four balance points.",
          "The thin line is the current run. Left and right edges are the same place, and so are top and bottom."];
      },
      csv(r, req) { const V = decodeF32(r.V), n = r.n, at = (i) => (-Math.PI + (i / (n - 1)) * 2 * Math.PI).toFixed(6); return toCSV("potential energy", req, [["theta1_rad", Array.from(V, (_, k) => at(k % n))], ["theta2_rad", Array.from(V, (_, k) => at(Math.floor(k / n)))], ["V_J", V]]); },
    };
  },
};

// ------------------------------------------------------------------ integrators
export const integrators = {
  id: "integrators", group: "Methods", title: "Which solver can you trust?",
  question: "Run the same pendulum through six solvers. Which numbers hold up, and for how long?",
  glyph: "M4 28H44M8 28V20M16 28V12M24 28V16M32 28V6M40 28V10",
  make() {
    const P = { t_max: slider({ label: "Run for", unit: "s", min: 2, max: 60, step: 1, value: 20, digits: 0 }) };
    const c1 = card(), c2 = card(), c3 = card(), tab = h("div"), tol = h("div");
    const chE = new LineChart(c1, { title: "Energy error", xlabel: "time [s]", cls: "tall", logY: true });
    const chD = new LineChart(c2, { title: "Distance from the reference solution", xlabel: "time [s]", cls: "tall", logY: true });
    const chC = new LineChart(c3, { title: "RK4: final error against step size (5 s run)", xlabel: "log₁₀ of the step Δt", cls: "tall", logY: true, xname: "log₁₀Δt" });
    return {
      kind: "integrators", controls: P, charts: [chE, chD, chC], systemOpts: { numerics: false },
      setup: [P.t_max, hint("RK4 at two steps, RK45 and DOP853 at two tolerances each, against DOP853 at 10⁻¹³.")],
      body: () => ({ config: state.config, ...values(P) }),
      results: h("div", { class: "stack" }, h("div", { class: "grid-2" }, c1, c2), c3, tab, box(null, h("div", { class: "stack" }, h("div", { class: "row-between" }, h("div", {}, b("What does accuracy cost?"), hint("DOP853 at five tolerances.")),
        btn("Run tolerance sweep", (e) => runJobInto(e.currentTarget, tol, "tolerance", { config: state.config, t_max: P.t_max.get() }, (r) => table(["Tolerance", "Runtime [s]", "Evaluations", "max |ΔE/E₀|", "max |ΔE/E_char|"], r.rows.map((x) => [fmtSig(x.tolerance, 1), fmt(x.runtime_s, 3), x.nfev, fmtSig(x.max_abs_rel_energy_error, 2), fmtSig(x.max_abs_energy_error_char, 2)]))), { cls: "sm" })), tol))),
      show(r) {
        const names = Object.keys(r.trajectories), S = (k) => names.map((l, i) => ({ x: F(r.trajectories[l].t), y: F(r.trajectories[l][k]), ...seriesStyle(i), label: l, width: 1.2 }));
        chE.set(S("log10_energy_error")); chD.set(S("log10_distance"));
        const cv = r.convergence, lx = cv.dt.map(Math.log10), ly = cv.error.map(Math.log10), n = lx.length - 1;
        chC.set([{ x: lx, y: ly, ...seriesStyle(0), label: `measured order ${fmt(cv.observed_order, 2)}`, points: true, noMinMax: true }, { x: lx, y: lx.map((x) => ly[n] + 4 * (x - lx[n])), color: token("fg-3"), dash: [5, 4], label: "order 4", noMinMax: true }]);
        tab.replaceChildren(box("Results", table(["Solver", "Runtime [s]", "Evaluations", "max |ΔE/E₀|", "max |ΔE/E_char|", "Final distance"], r.rows.map((x) => [x.label, fmt(x.runtime_s, 3), x.nfev, fmtSig(x.max_abs_rel_energy_error, 2), fmtSig(x.max_abs_energy_error_char, 2), fmtSig(x.final_state_difference, 2)]))));
      },
      summary(r) { const s = [...r.rows].sort((a, c) => a.max_abs_energy_error_char - c.max_abs_energy_error_char); return [["Best energy", s[0].label, true], ["Its error", fmtSig(s[0].max_abs_energy_error_char, 2)], ["RK4 order", fmt(r.convergence.observed_order, 2)], ["Solvers off by > 0.1 at the end", `${r.rows.filter((x) => x.final_state_difference > 0.1).length} of ${r.rows.length}`]]; },
      explain(r) {
        const far = r.rows.filter((x) => x.final_state_difference > 0.1), s = [...r.rows].sort((a, c) => a.max_abs_energy_error_char - c.max_abs_energy_error_char), w = s[s.length - 1];
        return [["", b(s[0].label), ` keeps the energy best, to ${fmtSig(s[0].max_abs_energy_error_char, 1)} of the system's scale. ${w.label} is worst, at ${fmtSig(w.max_abs_energy_error_char, 1)}.`],
          far.length ? [`By the end, ${far.length} of ${r.rows.length} solvers are somewhere else than the reference. `, b("That alone is not a mistake."), " Chaos amplifies any difference, even rounding, so every solver parts from every other one eventually."] : "All of them still agree with the reference at the end of this run. Run for longer to see them part.",
          `Halving the RK4 step cuts its error about ${fmt(2 ** r.convergence.observed_order, 0)} times (order ${fmt(r.convergence.observed_order, 2)}; theory says 4, or 16 times).`,
          "To judge a solver, look at energy error and at short runs. Agreement late in a chaotic run is not a fair test."];
      },
      csv(r, req) { const names = Object.keys(r.trajectories); return toCSV("integrator comparison", req, names.flatMap((l) => [[`${l} t_s`, r.trajectories[l].t], [`${l} log10_energy_error`, r.trajectories[l].log10_energy_error], [`${l} log10_distance`, r.trajectories[l].log10_distance]]).map(([k, v]) => [`"${k}"`, v])); },
    };
  },
};

// ------------------------------------------------------------------ sweeps
const KEYLABEL = { theta1_deg: "θ₁(0) [deg]", theta2_deg: "θ₂(0) [deg]", omega1: "ω₁(0) [rad/s]", omega2: "ω₂(0) [rad/s]", m1: "m₁ [kg]", m2: "m₂ [kg]", L1: "L₁ [m]", L2: "L₂ [m]", g: "g [m/s²]", mass_ratio: "m₁/m₂", length_ratio: "L₁/L₂", damping1: "b₁ [N·m·s]", damping2: "b₂ [N·m·s]", drive_amplitude: "A [N·m]", drive_frequency: "Ω [rad/s]" };
const OBS = { rotations: "Full turns", first_flip: "First flip [s]", max_omega: "Largest |ω| [rad/s]", max_speed: "Top speed [m/s]", final_energy: "Final energy [J]" };
export const sweeps = {
  id: "sweeps", group: "Methods", title: "Parameter study",
  question: "Vary one or two numbers over a range. What does the outcome depend on?",
  glyph: "M6 6H14V12H6ZM20 6H28V12H20ZM34 6H42V12H34ZM6 20H14V26H6ZM20 20H28V26H20ZM34 20H42V26H34Z",
  make() {
    const keys = (state.meta?.sweep_keys || Object.keys(KEYLABEL)).map((k) => [k, KEYLABEL[k] || k]);
    const S = (o) => slider({ min: -180, max: 180, step: 0.01, digits: 2, ...o });
    const P = {
      dim: select({ label: "Vary", value: "2d", options: [["1d", "One parameter (curve)"], ["2d", "Two parameters (map)"]], onChange: () => sync() }),
      x_key: select({ label: "Across", value: "mass_ratio", options: keys }), x0: S({ label: "from", value: 0.2 }), x1: S({ label: "to", value: 5 }), nx: slider({ label: "Points across", min: 2, max: 300, step: 1, value: 80, digits: 0 }),
      y_key: select({ label: "Up", value: "theta1_deg", options: keys }), y0: S({ label: "from", value: 0 }), y1: S({ label: "to", value: 180 }), ny: slider({ label: "Points up", min: 2, max: 300, step: 1, value: 80, digits: 0 }),
      observable: select({ label: "Measure", value: "rotations", options: (state.meta?.sweep_observables || Object.keys(OBS)).map((o) => [o, OBS[o] || o]) }),
      t_max: slider({ label: "Run each for", unit: "s", min: 1, max: 60, step: 0.5, value: 10, digits: 1 }),
      dt: slider({ label: "RK4 step", unit: "s", min: 1e-3, max: 0.02, log: true, value: 0.005 }),
    };
    const ybox = h("div", { class: "stack" }, P.y_key, P.y0, P.y1);
    const sync = () => { ybox.style.display = P.ny.style.display = P.dim.get() === "2d" ? "" : "none"; };
    const c1 = card(), c2 = card(), lc = new LineChart(c1, { cls: "xl" }), hm = new Heatmap(c2, { cls: "map-tall" });
    c1.style.display = "none";
    const vals = (r) => (r.v ||= decodeF32(r.values));
    return {
      kind: "sweep", controls: P, charts: [lc, hm], systemOpts: { numerics: false },
      setup: [P.dim, P.x_key, P.x0, P.x1, ybox, P.observable, P.t_max, more("Resolution and step", P.nx, P.ny, P.dt)],
      afterLoad: sync,
      body: () => ({ config: state.config, x_key: P.x_key.get(), x_range: [P.x0.get(), P.x1.get()], observable: P.observable.get(), ...values(P, ["nx", "t_max", "dt"]), ...(P.dim.get() === "2d" ? { y_key: P.y_key.get(), y_range: [P.y0.get(), P.y1.get()], ny: P.ny.get() } : {}) }),
      results: h("div", { class: "stack" }, c1, c2),
      show(r) {
        const v = vals(r), xs = F(r.x), two = !!r.y_key, name = OBS[r.observable] || r.observable;
        c1.style.display = two ? "none" : ""; c2.style.display = two ? "" : "none";
        if (two) hm.set(v, r.shape[1], r.shape[0], [xs[0], xs[xs.length - 1]], [r.y[0], r.y[r.y.length - 1]], { xlabel: KEYLABEL[r.x_key], ylabel: KEYLABEL[r.y_key], cmap: "auto", unit: name, vname: name, xname: r.x_key, yname: r.y_key, clip: 0.005 });
        else lc.set([{ x: xs, y: Float64Array.from(v), color: token("accent"), points: xs.length < 80, noMinMax: true }], { title: name, xlabel: KEYLABEL[r.x_key], xname: r.x_key });
      },
      summary: (r) => [["Simulations", vals(r).length.toLocaleString("en")], ["Smallest", r.min === null ? "none" : fmtSig(r.min, 3)], ["Largest", r.max === null ? "none" : fmtSig(r.max, 3), true], ["Computed in", `${fmt(r.runtime_s, 1)} s`]],
      explain(r) {
        const v = vals(r), nx = r.shape[r.shape.length - 1]; let best = 0, jump = 0, cnt = 0;
        const range = (r.max - r.min) || 1;
        v.forEach((x, i) => { if (Number.isFinite(x) && !(x <= v[best])) best = i; if (i % nx && Number.isFinite(x) && Number.isFinite(v[i - 1])) { cnt++; if (Math.abs(x - v[i - 1]) > 0.1 * range) jump++; } });
        const at = `${KEYLABEL[r.x_key]} = ${fmtSig(r.x[best % nx], 3)}${r.y_key ? ` and ${KEYLABEL[r.y_key]} = ${fmtSig(r.y[Math.floor(best / nx)], 3)}` : ""}`, nan = v.filter((x) => !Number.isFinite(x)).length;
        return [r.max === null ? "Nothing was measured: no run in this range flips." : ["The largest value, ", b(fmtSig(r.max, 3)), `, is at ${at}.`],
          cnt ? [`Neighbouring points differ by more than a tenth of the full range in ${Math.round((100 * jump) / cnt)}% of cases. `, jump / cnt > 0.15 ? "That much speckle suggests a chaotic region, where the outcome depends on tiny differences." : "So the outcome changes mostly smoothly across this range."] : "",
          nan && r.observable === "first_flip" ? `${Math.round((100 * nan) / v.length)}% of the runs never flip within ${r.t_max} s; they are left blank.` : "",
          "Every point is its own simulation. The rest of the system is the one in your setup."].filter((x) => x.length);
      },
      csv(r, req) { const v = vals(r), nx = r.shape[r.shape.length - 1]; return toCSV("parameter study", req, [[r.x_key, Array.from(v, (_, i) => r.x[i % nx])], ...(r.y_key ? [[r.y_key, Array.from(v, (_, i) => r.y[Math.floor(i / nx)])]] : []), [r.observable, v]]); },
    };
  },
};

// ------------------------------------------------------------------ other models
/** A canvas that plays a chain of rods: at(i) returns [pivot, joint 1, joint 2, …] in metres. */
function chainPlayer(emptyText) {
  const cv = h("canvas", { role: "img", "aria-label": "Pendulum animation" }), g = cv.getContext("2d");
  const lc = new LocalClock(1), tr = miniTransport(lc);
  const stage = h("div", { class: "stage tall" }, cv, h("div", { class: "placeholder" }, emptyText));
  let a = null;
  const paint = () => {
    const [W, H, dpr] = fitCanvas(cv);
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    if (!a) return;
    const i = Math.min(a.n - 1, Math.round(lc.t / a.dt)), sc = Math.min(W, H) / (2.25 * a.reach), P = ([x, y]) => [W / 2 + x * sc, H / 2 - y * sc];
    const pal = sampler(paletteStops(state.visual.palette)), k0 = Math.max(0, i - Math.round(3 / a.dt));
    g.lineCap = "round"; g.lineWidth = 1.8;
    let prev = null;
    for (let k = k0; k <= i; k += 2) { const u = (k - k0) / Math.max(1, i - k0), c = P(a.at(k).pop()); if (prev) { g.strokeStyle = rgba(pal(u), u); g.beginPath(); g.moveTo(...prev); g.lineTo(...c); g.stroke(); } prev = c; }
    const pts = a.at(i).map(P);
    g.strokeStyle = token("fg-2"); g.lineWidth = 2.2; g.beginPath(); pts.forEach((p, k) => (k ? g.lineTo(...p) : g.moveTo(...p))); g.stroke();
    pts.forEach((p, k) => { g.fillStyle = k === pts.length - 1 ? token("accent") : k ? token("fg") : token("fg-3"); g.beginPath(); g.arc(...p, k ? 7 : 4, 0, 7); g.fill(); });
  };
  const off = bus.on("frame", (_, dt) => { lc.advance(dt); tr.update(); paint(); });
  return { stage, tr, lc, el: stage, canvas: cv, off, play(anim) { a = anim; stage.querySelector(".placeholder").style.display = "none"; lc.tEnd = (a.n - 1) * a.dt; lc.set(0); lc.play(!document.documentElement.classList.contains("reduced-motion")); } };
}
const nums = (input, n, fill) => { const a = input.value.split(",").map(Number).filter(Number.isFinite); while (a.length < n) a.push(fill); return a.slice(0, n); };
const textControl = (label, value) => { const i = h("input", { type: "text", value }), el = field(label, i); el.get = () => i.value; el.set = (v) => { i.value = v; }; el.input = i; return el; };

export const chain = {
  id: "chain", group: "Other models", title: "Three arms and more",
  question: "What happens when you hang another pendulum from the last one?",
  glyph: "M10 4L18 14L12 22L26 26L40 18",
  make() {
    const P = { n: slider({ label: "Arms", min: 2, max: 8, step: 1, value: 3, digits: 0 }), theta: textControl("Start angles [deg]", "120, -10, 30"), masses: textControl("Masses [kg]", "1, 1, 1"), lengths: textControl("Lengths [m]", "1, 1, 1"), t_max: slider({ label: "Run for", unit: "s", min: 2, max: 60, step: 1, value: 20, digits: 0 }) };
    const pl = chainPlayer("Press Run to release the chain."), c1 = card(), ch = new LineChart(c1, { title: "Energy error, relative to |E₀|" });
    const off = bus.on("frame", () => ch.setCursor(pl.lc.t));
    return {
      kind: "nlink", sync: true, controls: P, charts: [ch], layers: [pl], noSystem: true, setup: [P.n, P.theta, P.masses, P.lengths, P.t_max, hint("Shorter lists are filled with 0° or 1.")],
      body() { const n = P.n.get(); return { masses: nums(P.masses.input, n, 1), lengths: nums(P.lengths.input, n, 1), theta_deg: nums(P.theta.input, n, 0), omega: Array(n).fill(0), t_max: P.t_max.get(), g: state.config.physical.g }; },
      load() {}, results: h("div", { class: "stack" }, pl.stage, pl.tr, c1),
      show(r) {
        const th = r.theta.map(F), t = F(r.t);
        pl.play({ n: t.length, dt: t[1], reach: r.lengths.reduce((x, y) => x + y, 0), at(i) { let x = 0, y = 0; return [[0, 0], ...th.map((a, j) => { x += r.lengths[j] * Math.sin(a[i]); y -= r.lengths[j] * Math.cos(a[i]); return [x, y]; })]; } });
        ch.set([{ x: t, y: F(r.energy_error), color: token("accent") }], { symmetric: true });
      },
      summary: (r) => [["Arms", String(r.n), true], ["Largest energy error", fmtSig(Math.max(...r.energy_error.map(Math.abs)), 2)], ["Computed in", `${fmt(r.runtime_s, 1)} s`]],
      explain: (r) => [`This chain has ${r.n} arms and ${2 * r.n} numbers that describe its state. More arms means more ways for motion to pass between them.`, `Energy is conserved to ${fmtSig(Math.max(...r.energy_error.map(Math.abs)), 1)} of its starting value, a good sign that the solver is keeping up.`, "It uses its own equations, built from the general mass matrix. For two arms they reduce to the double pendulum exactly, which the test suite checks."],
      csv: (r, req) => toCSV("pendulum chain", req, [["t_s", r.t], ...r.theta.map((a, i) => [`theta${i + 1}_rad`, a]), ["relative_energy_error", r.energy_error]]),
      destroy() { pl.off(); off(); },
    };
  },
};

export const pivot = {
  id: "pivot", group: "Other models", title: "Shaking pivot",
  question: "Shake the support fast enough. Can the pendulum stand upside down?",
  glyph: "M14 26H34M24 26V14L28 4M18 22V30M30 22V30",
  make() {
    const P = { theta1_deg: slider({ label: "Start angle θ₁", unit: "deg", min: -180, max: 180, step: 1, value: 175, digits: 0 }), theta2_deg: slider({ label: "Start angle θ₂", unit: "deg", min: -180, max: 180, step: 1, value: 175, digits: 0 }),
      amp_y: slider({ label: "Shake up and down", unit: "m", min: 0, max: 0.3, step: 0.005, value: 0.04, digits: 3 }), amp_x: slider({ label: "Shake sideways", unit: "m", min: 0, max: 0.3, step: 0.005, value: 0, digits: 3 }), omega: slider({ label: "Shaking frequency", unit: "rad/s", min: 0, max: 300, step: 0.5, value: 200, digits: 1 }), t_max: slider({ label: "Run for", unit: "s", min: 2, max: 30, step: 1, value: 10, digits: 0 }) };
    const pl = chainPlayer("Press Run to start shaking."), c1 = card(), ch = new LineChart(c1, { title: "Angle from upright [deg]" });
    const off = bus.on("frame", () => ch.setCursor(pl.lc.t));
    const up = (a) => Float64Array.from(a, (v) => (Math.abs((((v % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI) * 180) / Math.PI);
    const cfg = () => { const c = cloneDeep(state.config); c.initial = { theta1_deg: P.theta1_deg.get(), theta2_deg: P.theta2_deg.get(), omega1: 0, omega2: 0 }; c.numerics.t_max = P.t_max.get(); return c; };
    return {
      kind: "pivot", sync: true, controls: P, charts: [ch], layers: [pl], setup: [P.amp_y, P.omega, P.amp_x, P.theta1_deg, P.theta2_deg, P.t_max], systemOpts: { initial: false, forcing: false, numerics: false },
      body: () => ({ config: cfg(), ...values(P, ["amp_x", "amp_y", "omega"]) }), results: h("div", { class: "stack" }, pl.stage, pl.tr, c1),
      show(r, req) {
        const t = F(r.t), a = F(r.theta1), c = F(r.theta2), px = F(r.pivot_x), py = F(r.pivot_y), p = req.config.physical;
        r.u1 = up(a); r.u2 = up(c);
        pl.play({ n: t.length, dt: t[1], reach: p.L1 + p.L2, at(i) { const x1 = px[i] + p.L1 * Math.sin(a[i]), y1 = py[i] - p.L1 * Math.cos(a[i]); return [[px[i], py[i]], [x1, y1], [x1 + p.L2 * Math.sin(c[i]), y1 - p.L2 * Math.cos(c[i])]]; } });
        ch.set([{ x: t, y: r.u1, ...seriesStyle(0), label: "upper arm" }, { x: t, y: r.u2, ...seriesStyle(1), label: "lower arm" }]);
      },
      summary: (r) => [["Upper arm, furthest from upright", `${fmt(Math.max(...r.u1), 0)}°`, true], ["Lower arm, furthest from upright", `${fmt(Math.max(...r.u2), 0)}°`], ["RK4 step", `${fmtSig(r.dt, 2)} s`]],
      explain(r) {
        const m = Math.max(...r.u1, ...r.u2);
        return [m < 45 ? ["It stands. Neither arm gets further than ", b(`${fmt(m, 0)}°`), " from upright. Fast shaking makes the upside-down position stable, an effect named after Kapitza."] : m < 170 ? ["It leans up to ", b(`${fmt(m, 0)}°`), " from upright. Faster or wider shaking may hold it closer."] : ["It ", b("falls"), ". Try shaking faster, or start closer to 180°."],
          "The equations are solved in the frame that moves with the support, where shaking looks like changing gravity.", "Damping and driving are switched off here."];
      },
      csv: (r, req) => toCSV("shaking pivot", req, [["t_s", r.t], ["theta1_rad", r.theta1], ["theta2_rad", r.theta2], ["pivot_x_m", r.pivot_x], ["pivot_y_m", r.pivot_y]]),
      destroy() { pl.off(); off(); },
    };
  },
};

