// Lab experiments about chaos: comparing runs, Lyapunov exponents, bifurcations, Poincaré sections.

import { api, decodeF32 } from "../api.js";
import { LineChart, Scatter } from "../charts.js";
import { LocalClock, miniTransport } from "../controls.js";
import { seriesStyle, token } from "../palettes.js";
import { Stage } from "../stage.js";
import { addPositions, bus, cloneDeep, ingestSim, mergeConfig, setConfig, state } from "../state.js";
import { btn, check, fmt, fmtSig, h, hint, more, select, slider } from "../ui.js";
import { F, PARAMS, b, card, runJobInto, toCSV, values } from "./kit.js";

const hudName = (stage, text) => stage.hud.append(h("div", { class: "name" }, text));
const LABEL = { theta1: "θ₁", theta2: "θ₂", omega1: "ω₁", omega2: "ω₂" };

// ------------------------------------------------------------------ compare
export const compare = {
  id: "compare", group: "Chaos", title: "Two runs, side by side",
  question: "Change one number a little. How long do two pendulums stay together?",
  glyph: "M4 26C10 6 18 6 24 16S38 26 44 8M4 26C10 6 18 6 24 16S36 6 44 26",
  make() {
    let A = cloneDeep(state.config), B = cloneDeep(state.config), showAll = false, saved = [];
    B.initial.theta1_deg = +(A.initial.theta1_deg + 0.001).toFixed(6); B.name = `${A.name}, θ₁ + 0.001°`;
    const threshold = slider({ label: "Call it diverged at a separation of", min: 0.01, max: 3, log: true, value: 0.5, tip: "Dimensionless distance between the two states, with wrapped angles and velocities scaled by √(L₁/g)" });
    const table = h("div", { class: "table-wrap" });
    const allToggle = check("Show every parameter", false, (v) => { showAll = v; paint(); });
    const touched = () => table.dispatchEvent(new Event("change", { bubbles: true }));

    const sources = () => [["", "Load from…"], ["current", "Current setup"], ...state.presets.map((p) => [`p:${p.id}`, p.title]), ...saved.map((e) => [`s:${e.id}`, `Saved: ${e.name}`])];
    const pick = (which) => {
      const sel = h("select", { "aria-label": `Load run ${which} from` });
      const fill = () => sel.replaceChildren(...sources().map(([v, l]) => h("option", { value: v }, l)));
      fill();
      sel.addEventListener("change", () => {
        const v = sel.value, src = v === "current" ? state.config : v.startsWith("p:") ? state.presets.find((p) => p.id === v.slice(2)).config : saved.find((e) => e.id === v.slice(2))?.config;
        if (!src) return;
        if (which === "A") A = mergeConfig(cloneDeep(src)); else B = mergeConfig(cloneDeep(src));
        sel.value = ""; paint();
      });
      sel.refill = fill;
      return sel;
    };
    const srcA = pick("A"), srcB = pick("B");
    api.get("/api/experiments").then((r) => { saved = r.experiments || []; srcA.refill(); srcB.refill(); }).catch(() => {});

    function paint() {
      const cell = (c, s, k, name) => {
        const i = k === "method" ? h("select", { "aria-label": name }, ...["rk4", "rk45", "dop853"].map((m) => h("option", { value: m }, m))) : h("input", { type: "text", inputmode: "decimal", "aria-label": name });
        i.value = c[s][k];
        i.addEventListener("change", () => {
          const v = k === "method" ? i.value : parseFloat(i.value);
          if (k !== "method" && !Number.isFinite(v)) { i.value = c[s][k]; return; }
          c[s][k] = v; paint(); touched();
        });
        return h("td", {}, i);
      };
      const rows = PARAMS.filter(([s, k]) => showAll || A[s][k] !== B[s][k]);
      table.replaceChildren(h("table", { class: "data diff" }, h("tr", {}, h("th", {}, "Parameter"), h("th", {}, "A"), h("th", {}, "B")),
        ...rows.map(([s, k, label, unit]) => h("tr", { class: A[s][k] !== B[s][k] ? "changed" : "" }, h("td", {}, label, unit ? h("span", { class: "unit" }, ` ${unit}`) : null), cell(A, s, k, `${label} in run A`), cell(B, s, k, `${label} in run B`)))),
        rows.length ? "" : hint("Both runs are identical. Show every parameter to change one."));
    }
    paint();

    const stages = h("div", { class: "grid-2 duo" });
    const boxA = h("div", { class: "stage-wrap" }), boxB = h("div", { class: "stage-wrap" });
    stages.append(boxA, boxB);
    const sa = new Stage(boxA, { toolbar: false }), sb = new Stage(boxB, { toolbar: false });
    sa.label = "Run A"; sb.label = "Run B";
    hudName(sa, "Run A"); hudName(sb, "Run B");
    const lc = new LocalClock(1), tr = miniTransport(lc);
    const cS = card(), cT = card();
    const seek = (t) => { lc.play(false); lc.set(t); };
    const chS = new LineChart(cS, { title: "Separation between the two states", logY: true, cls: "tall", onClick: seek });
    const chT = new LineChart(cT, { title: "Lower arm angle θ₂ [rad]", cls: "tall", onClick: seek });
    const results = h("div", { class: "stack" }, stages, tr, h("div", { class: "grid-2" }, cS, cT));
    const off = bus.on("frame", (_, dt) => {
      const t = lc.advance(dt);
      tr.update(); sa.draw(t, dt); sb.draw(t, dt); chS.setCursor(t); chT.setCursor(t);
    });
    return {
      kind: "compare", controls: { threshold }, noSystem: true,
      setup: [h("div", { class: "pair-select" }, h("label", { class: "field" }, h("span", {}, "Run A"), srcA), h("label", { class: "field" }, h("span", {}, "Run B"), srcB)),
        h("div", { class: "btn-row" }, btn("Swap", () => { [A, B] = [B, A]; paint(); touched(); }, { cls: "sm" }), btn("Copy A to B", () => { B = cloneDeep(A); paint(); touched(); }, { cls: "sm" })),
        table, allToggle, threshold],
      body: () => ({ a: A, b: B, threshold: threshold.get() }),
      load(req) { A = mergeConfig(req.a); B = mergeConfig(req.b); paint(); },
      results, charts: [chS, chT], layers: [sa, sb],
      show(r) {
        const a = ingestSim(r.a), c = ingestSim(r.b);
        sa.r.setBodies([a]); sb.r.setBodies([c]); sa.r.resetEffects(); sb.r.resetEffects();
        chS.set([{ x: a.t, y: F(r.log10_separation), ...seriesStyle(0), label: "‖A − B‖", width: 1.6 }], { legend: false });
        const d = r.divergence;
        chS.setHLines([{ y: Math.log10(d.threshold), label: `diverged at ${fmtSig(d.threshold, 2)}` }]);
        const mk = d.time === null ? [] : [{ x: d.time, label: `${fmt(d.time, 1)} s` }];
        chS.setMarkers(mk); chT.setMarkers(mk);
        chT.set([{ x: a.t, y: a.th2, ...seriesStyle(0), label: "A" }, { x: c.t, y: c.th2, ...seriesStyle(1), label: "B" }]);
        lc.tEnd = Math.min(a.tEnd, c.tEnd); lc.set(0); lc.play(!document.documentElement.classList.contains("reduced-motion"));
      },
      summary: (r) => [["Start apart", fmtSig(r.divergence.initial, 3)], ["Diverged at", r.divergence.time === null ? "never" : `${fmt(r.divergence.time, 2)} s`, true], ["Largest gap", fmtSig(r.divergence.max, 3)],
        ["Doubling time", r.divergence.rate > 0 ? `${fmt(Math.log(2) / r.divergence.rate, 2)} s` : "none"]],
      explain(r) {
        const d = r.divergence, changed = PARAMS.filter(([s, k]) => r.a.config[s][k] !== r.b.config[s][k]).map((p) => p[2]);
        if (d.max === 0) return ["The runs are bit-for-bit identical: the equations are deterministic, and so is the solver."];
        const out = [["The runs differ in ", b(changed.join(", ") || "nothing"), d.initial > 0 ? `, which puts them ${fmtSig(d.initial, 2)} apart at the start.` : ". They start in the same state."]];
        if (d.time !== null) out.push(["They stay close until ", b(`${fmt(d.time, 1)} s`), `, when the separation passes ${fmtSig(d.threshold, 2)}. From then on, knowing A tells you little about B.`]);
        else out.push(`The separation never reaches ${fmtSig(d.threshold, 2)} in this run; its largest value is ${fmtSig(d.max, 2)}.`);
        if (d.rate > 0.2 && d.time !== null) out.push(["Before that the gap doubles about every ", b(`${fmt(Math.log(2) / d.rate, 2)} s`), ". That is exponential growth, the mark of sensitive dependence. Making the first difference ten times smaller would buy only ", b(`${fmt(Math.log(10) / d.rate, 1)} s`), " more agreement."]);
        else if (d.initial > 0) out.push("The gap grows slowly rather than exponentially, as it does for regular motion.");
        return out;
      },
      csv: (r, req) => toCSV("two runs", req, [["t_s", r.a.t], ["theta1_A", r.a.theta1], ["theta2_A", r.a.theta2], ["omega1_A", r.a.omega1], ["omega2_A", r.a.omega2], ["theta1_B", r.b.theta1], ["theta2_B", r.b.theta2], ["omega1_B", r.b.omega1], ["omega2_B", r.b.omega2], ["separation", r.separation]]),
      actions: () => [btn("Open A in Playground", () => { setConfig(A); location.hash = "#/playground"; }, { cls: "sm" }), btn("Open B in Playground", () => { setConfig(B); location.hash = "#/playground"; }, { cls: "sm" })],
      destroy() { off(); sa.destroy(); sb.destroy(); },
    };
  },
};

// ------------------------------------------------------------------ full spectrum
export const spectrum = {
  id: "spectrum", group: "Chaos", title: "Lyapunov spectrum",
  question: "A small cloud of starting points gets stretched. How fast, in each of the four directions?",
  glyph: "M4 16H44M4 16C16 15 26 10 44 3M4 16C18 16 28 14 44 12M4 16C18 16 28 18 44 20M4 16C16 17 26 22 44 29",
  make() {
    const P = {
      t_max: slider({ label: "Averaging time", unit: "s", min: 5, max: 300, step: 5, value: 60, digits: 0 }),
      transient: slider({ label: "Discard first", unit: "s", min: 0, max: 50, step: 1, value: 5, digits: 0, tip: "Lets the tangent vectors line up, and a damped system settle, before averaging begins" }),
      dt: slider({ label: "RK4 step", unit: "s", min: 5e-4, max: 0.005, log: true, value: 0.002 }),
      renorm_interval: slider({ label: "Re-orthonormalize every", unit: "s", min: 0.02, max: 1, log: true, value: 0.1 }),
    };
    const box = card(), ch = new LineChart(box, { title: "Running estimates λ₁ … λ₄ [1/s]", xlabel: "averaging time [s]", cls: "xl" });
    const val = h("div");
    return {
      kind: "lyapunov_spectrum", controls: P,
      setup: [P.t_max, P.transient, more("Method details", P.dt, P.renorm_interval, hint("QR re-orthonormalization of four tangent vectors advanced by the exact derivative of each RK4 step."))],
      body: () => ({ config: state.config, ...values(P) }),
      results: h("div", { class: "stack" }, box, h("div", { class: "panel" }, h("div", { class: "panel-body stack" }, h("div", { class: "row-between" }, h("div", {}, b("Check the method"), hint("The same code on the Lorenz-63 system, whose exponents are published.")),
        btn("Run Lorenz check", (e) => runJobInto(e.currentTarget, val, "lyapunov_validate", {}, (r) => h("div", { class: "note ok" }, `Measured ${r.spectrum.map((x) => fmt(x, 3)).join(", ")}. Published ${r.spectrum_reference.map((x) => fmt(x, 3)).join(", ")}. The sum must be exactly −41/3 = ${fmt(r.sum_reference, 5)}; measured ${fmt(r.sum, 5)}.`)), { cls: "sm" })), val))),
      charts: [ch],
      show(r) {
        ch.set(r.running.map((y, i) => ({ x: F(r.t), y: F(y), ...seriesStyle(i), label: `λ${"₁₂₃₄"[i]} = ${fmt(r.exponents[i], 3)}` })));
        ch.setHLines([{ y: 0, color: token("fg-4") }]);
      },
      summary: (r) => [...r.exponents.map((x, i) => [`λ${"₁₂₃₄"[i]} [1/s]`, fmt(x, 3), i === 0]), ["Sum [1/s]", fmtSig(r.sum, 3)], ...(r.kaplan_yorke !== null ? [["Kaplan–Yorke dimension", fmt(r.kaplan_yorke, 2)]] : [])],
      explain(r) {
        const l = r.exponents, out = [];
        if (l[0] > 0.1) out.push(["The largest exponent is ", b(`${fmt(l[0], 2)} per second`), `. Nearby starts separate about e-fold every ${fmt(1 / l[0], 1)} s, so this motion is chaotic over the time measured.`]);
        else out.push(["The largest exponent is ", b(`${fmt(l[0], 2)} per second`), ", close to zero. Nearby starts drift apart slowly; over this time the motion looks regular."]);
        if (r.conservative) {
          out.push(["The four add up to ", b(fmtSig(r.sum, 2)), `, essentially zero. Without friction, a cloud of states keeps its volume: stretching in one direction is paid for by squeezing in another. The exact finite-time value for this run is ${fmtSig(r.expected_sum, 2)}.`]);
          out.push(`They also pair up: λ₁ + λ₄ = ${fmtSig(l[0] + l[3], 2)} and λ₂ + λ₃ = ${fmtSig(l[1] + l[2], 2)}, both heading to zero as the average gets longer.`);
        } else {
          out.push(["The four add up to ", b(`${fmt(r.sum, 2)} per second`), ". Damping shrinks every cloud of states at this average rate, so the motion settles onto a set of zero volume."]);
          out.push(l[0] > 0.05 && r.driven ? `That set has a Kaplan–Yorke dimension of about ${fmt(r.kaplan_yorke, 2)}${r.driven ? ", not counting the drive phase" : ""}: a strange attractor.` : "With no positive exponent, it ends in a steady state or a repeating cycle.");
        }
        out.push("These are averages over a finite time. A longer run or another start gives slightly different numbers.");
        return out;
      },
      csv: (r, req) => toCSV("Lyapunov spectrum", req, [["averaging_time_s", r.t], ...r.running.map((y, i) => [`lambda${i + 1}_per_s`, y])]),
    };
  },
};

// ------------------------------------------------------------------ largest exponent + horizon
export const horizon = {
  id: "horizon", group: "Chaos", title: "How far ahead can you predict?",
  question: "You know the start to a millionth. When does the forecast fail?",
  glyph: "M4 22C14 22 18 20 24 16S36 4 44 4M4 22C14 22 18 23 24 24S36 28 44 29M24 4V29",
  make() {
    const P = {
      delta0: slider({ label: "Error at the start δ₀", min: 1e-12, max: 1e-1, log: true, value: 1e-6 }),
      delta_max: slider({ label: "Error you can accept", min: 1e-3, max: 3, log: true, value: 0.5 }),
      t_max: slider({ label: "Averaging time", unit: "s", min: 5, max: 300, step: 5, value: 60, digits: 0 }),
      method: select({ label: "Estimator", value: "tangent", options: [["tangent", "Tangent vector"], ["two_trajectory", "Two trajectories (Benettin)"]] }),
      transient: slider({ label: "Discard first", unit: "s", min: 0, max: 30, step: 1, value: 0, digits: 0 }),
      dt: slider({ label: "RK4 step", unit: "s", min: 2e-4, max: 0.005, log: true, value: 0.002 }),
      renorm_interval: slider({ label: "Renormalize every", unit: "s", min: 0.01, max: 2, log: true, value: 0.1 }),
      d0: slider({ label: "Separation d₀ (two trajectories)", min: 1e-12, max: 1e-4, log: true, value: 1e-8 }),
    };
    const c1 = card(), c2 = card(), scan = h("div");
    const ch = new LineChart(c1, { title: "Running estimate λ(t) [1/s]", xlabel: "time [s]", cls: "tall" });
    const chL = new LineChart(c2, { title: "Local stretching rate [1/s]", xlabel: "time [s]", cls: "tall" });
    const results = h("div", { class: "stack" }, h("div", { class: "grid-2" }, c1, c2),
      h("div", { class: "panel" }, h("div", { class: "panel-body stack" }, h("div", { class: "row-between" }, h("div", {}, b("Does the answer depend on the method?"), hint("Twelve estimates of 30 s each, with different separations and intervals.")),
        btn("Run settings scan", (e) => runJobInto(e.currentTarget, scan, "lyapunov_scan", { config: state.config, t_max: 30 }, (r) => h("div", { class: "table-wrap" }, h("p", {}, `Mean ${fmt(r.mean, 3)}, spread (standard deviation) ${fmt(r.std, 3)}, range ${fmt(r.min, 3)} to ${fmt(r.max, 3)} per second.`),
          h("table", { class: "data" }, h("tr", {}, ...["Method", "d₀", "Interval [s]", "λ [1/s]"].map((x) => h("th", {}, x))), ...r.rows.map((x) => h("tr", {}, h("td", {}, x.method === "tangent" ? "tangent" : "two trajectories"), h("td", { class: "num" }, x.d0 === null ? "—" : fmtSig(x.d0, 1)), h("td", { class: "num" }, fmt(x.renorm_interval, 2)), h("td", { class: "num" }, fmt(x.lambda, 4))))))), { cls: "sm" })), scan)));
    return {
      kind: "lyapunov", controls: P, results, charts: [ch, chL],
      setup: [P.delta0, P.delta_max, P.t_max, more("Method details", P.method, P.transient, P.dt, P.renorm_interval, P.d0)],
      body: () => ({ config: state.config, ...values(P) }),
      show(r) {
        ch.set([{ x: F(r.t), y: F(r.running), ...seriesStyle(0) }]);
        ch.setHLines([{ y: r.lambda, label: `λ ≈ ${fmt(r.lambda, 3)}` }, { y: 0, color: token("fg-4") }]);
        chL.set([{ x: F(r.t), y: F(r.local), color: token("fg-2"), width: 1 }]);
        chL.setHLines([{ y: 0, color: token("fg-4") }]);
      },
      summary: (r) => [["λ [1/s]", fmt(r.lambda, 3)], ["Forecast lasts", r.horizon.T === null || !Number.isFinite(r.horizon.T) ? "no limit found" : `${fmt(r.horizon.T, 1)} s`, true], ["Error doubles every", r.lambda > 0 ? `${fmt(Math.log(2) / r.lambda, 2)} s` : "—"]],
      explain(r) {
        if (!(r.lambda > 0.02)) return [["The estimate is ", b(`${fmt(r.lambda, 3)} per second`), ", too close to zero to set a forecast limit. Small errors grow slowly here, as in regular motion."], "A longer averaging time narrows the estimate."];
        return [["Small errors grow by a factor of e every ", b(`${fmt(1 / r.lambda, 2)} s`), " on average."],
          ["Starting with an error of ", fmtSig(r.horizon.delta0, 2), " and accepting ", fmtSig(r.horizon.delta_max, 2), ", the forecast holds for about ", b(`${fmt(r.horizon.T, 1)} s`), "."],
          [`Measuring the start a thousand times better adds only ${fmt(Math.log(1000) / r.lambda, 1)} s. That is why precision alone cannot beat chaos.`],
          "This assumes steady exponential growth. The local rate on the right shows how unevenly it really happens, so read the time as a rough scale."];
      },
      csv: (r, req) => toCSV("largest Lyapunov exponent", req, [["t_s", r.t], ["running_per_s", r.running], ["local_per_s", r.local]]),
    };
  },
};

// ------------------------------------------------------------------ bifurcation
const RECIPES = {
  doubling: { label: "Period doubling (two equal arms)", physical: {}, set: { damping1: 2, damping2: 1.5, W: 2, min: 15, max: 45, th1: 5, th2: 5 } },
  textbook: { label: "Textbook single pendulum", physical: { m1: 1, m2: 1e-9, L1: 1, L2: 0.3, g: 1 }, set: { damping1: 0.5, damping2: 0, W: 0.66667, min: 0.9, max: 1.5, th1: 11.46, th2: 0 },
    note: "The lower mass is a billionth of a kilogram, so the upper arm behaves like the driven, damped pendulum in Baker and Gollub's textbook (g = 1, q = 2)." },
};
export const bifurcation = {
  id: "bifurcation", group: "Chaos", title: "Bifurcation diagram",
  question: "Push a damped pendulum harder and harder. When does its rhythm break?",
  glyph: "M4 16H16C20 16 20 8 28 7S34 3 44 2M16 16C20 16 20 24 28 25S34 29 44 30M28 7C32 7 34 10 44 11M28 25C32 25 34 22 44 21",
  make() {
    let recipe = "doubling", last = null;
    const V = RECIPES.doubling.set;
    const P = {
      damping1: slider({ label: "Pivot damping b₁", unit: "N·m·s", min: 0, max: 5, step: 0.01, value: V.damping1, digits: 2 }),
      damping2: slider({ label: "Elbow damping b₂", unit: "N·m·s", min: 0, max: 5, step: 0.01, value: V.damping2, digits: 2 }),
      W: slider({ label: "Drive frequency Ω", unit: "rad/s", min: 0.1, max: 12, step: 0.00001, value: V.W, digits: 4 }),
      min: slider({ label: "Drive torque from", unit: "N·m", min: 0, max: 80, step: 0.01, value: V.min, digits: 2 }),
      max: slider({ label: "Drive torque to", unit: "N·m", min: 0, max: 80, step: 0.01, value: V.max, digits: 2 }),
      n: slider({ label: "Drive values", min: 20, max: 600, step: 10, value: 240, digits: 0 }),
      transient: slider({ label: "Periods to discard", min: 0, max: 600, step: 10, value: 150, digits: 0, tip: "Drive periods integrated before recording, so the motion has settled" }),
      samples: slider({ label: "Periods to record", min: 8, max: 200, step: 4, value: 64, digits: 0 }),
      steps_per_period: slider({ label: "RK4 steps per period", min: 40, max: 400, step: 10, value: 100, digits: 0 }),
      th1: slider({ label: "Start angle θ₁", unit: "deg", min: -180, max: 180, step: 0.01, value: V.th1, digits: 2 }),
      th2: slider({ label: "Start angle θ₂", unit: "deg", min: -180, max: 180, step: 0.01, value: V.th2, digits: 2 }),
    };
    const note = hint("");
    const rec = select({ label: "Start from", value: recipe, options: Object.entries(RECIPES).map(([k, r]) => [k, r.label]), onChange: (k) => { recipe = k; note.textContent = RECIPES[k].note || ""; for (const [key, v] of Object.entries(RECIPES[k].set)) P[key].set(v); } });
    const obs = select({ label: "", value: "omega1", options: [["omega1", "ω₁"], ["theta1", "θ₁"], ["omega2", "ω₂"], ["theta2", "θ₂"]]});
    obs.setAttribute("aria-label", "Plotted variable"); obs.style.width = "auto";
    const c1 = card("fill-h"), c2 = card(), picked = h("div", { class: "note", "aria-live": "polite" }, "Click the diagram to pick a drive torque and watch that pendulum.");
    const sc = new Scatter(c1, { xname: "A", pointSize: 1.2, cls: "xl", onPick: (x) => pick(x) });
    const chP = new LineChart(c2, { title: "Repeats after how many drive periods?", xlabel: "drive torque A [N·m]", xname: "A" });
    const config = (A) => {
      const c = cloneDeep(state.config);
      Object.assign(c.physical, RECIPES[recipe].physical, { damping1: P.damping1.get(), damping2: P.damping2.get(), drive_frequency: P.W.get(), drive_amplitude: A, drive_phase: 0 });
      Object.assign(c.initial, { theta1_deg: P.th1.get(), theta2_deg: P.th2.get(), omega1: 0, omega2: 0 });
      return c;
    };
    function draw(r) {
      const k = obs.get(), y = decodeF32(r[k]), x = new Float32Array(y.length);
      for (let i = 0; i < r.n; i++) x.fill(r.values[i], i * r.samples, (i + 1) * r.samples);
      sc.set([{ x, y, color: token("accent"), alpha: 0.6 }], { title: `${LABEL[k]} once per drive period`, xlabel: "drive torque A [N·m]", ylabel: `${LABEL[k]} [${k.startsWith("om") ? "rad/s" : "rad"}]`, yname: LABEL[k] });
    }
    function pick(x) {
      if (!last) return;
      let i = 0; last.r.values.forEach((v, j) => { if (Math.abs(v - x) < Math.abs(last.r.values[i] - x)) i = j; });
      const A = last.r.values[i], p = last.r.period[i], cfg = cloneDeep(last.req.config);
      cfg.physical.drive_amplitude = A; cfg.name = `Driven, A = ${fmt(A, 3)} N·m`; cfg.numerics.t_max = 60;
      picked.replaceChildren(h("div", { class: "row-between" }, h("span", {}, "At ", b(`A = ${fmt(A, 3)} N·m`), p ? ` the settled motion repeats every ${p === 1 ? "drive period" : `${p} drive periods`}.` : ` no repeat was found within ${last.r.max_period} drive periods.`),
        h("span", { class: "btn-row" }, btn("Live section", () => { setConfig(cfg); location.hash = "#/lab/section"; }, { cls: "sm" }), btn("Playground", () => { setConfig(cfg); location.hash = "#/playground"; }, { cls: "sm" }))));
    }
    const drawLast = () => last && draw(last.r);
    obs.input.addEventListener("change", drawLast);
    return {
      kind: "bifurcation", controls: P, charts: [sc, chP], extra: { recipe: () => recipe },
      setup: [rec, note, P.min, P.max, P.W, P.damping1, P.damping2, more("Accuracy and start", P.n, P.transient, P.samples, P.steps_per_period, P.th1, P.th2)],
      systemOpts: { initial: false, forcing: false, numerics: false },
      body: () => ({ config: config(P.min.get()), key: "drive_amplitude", ...values(P, ["min", "max", "n", "transient", "samples", "steps_per_period"]) }),
      load(req, s) { if (s.recipe in RECIPES) { recipe = s.recipe; rec.set(recipe); } setConfig(req.config, { silent: true }); },
      results: h("div", { class: "stack" }, h("div", { class: "row-between" }, h("span", { class: "hint" }, "Each column is one drive torque, sampled once per drive period."), obs), c1, picked, c2),
      show(r, req) {
        last = { r, req }; draw(r);
        chP.set([{ x: F(r.values), y: Float64Array.from(r.period, (p) => p || NaN), color: token("accent"), points: true, noMinMax: true }]);
      },
      summary(r) { const first = r.period.findIndex((p) => p === 0); return [["Drive values", String(r.n)], ["Repeating", `${Math.round((100 * r.period.filter((p) => p).length) / r.n)}%`], ["First break in rhythm", first < 0 ? "none" : `${fmt(r.values[first], 2)} N·m`, true], ["Longest cycle found", `${Math.max(...r.period)} periods`]]; },
      explain(r) {
        const out = ["One dot in a column means the pendulum does the same thing on every push. Two dots mean it alternates. A smear means it never settles into a rhythm."];
        const runs = []; r.period.forEach((p, i) => { const l = runs[runs.length - 1]; if (l && l.p === p) l.to = r.values[i]; else runs.push({ p, from: r.values[i], to: r.values[i], }); });
        const dbl = runs.findIndex((x, i) => i && x.p && runs[i - 1].p && x.p === 2 * runs[i - 1].p);
        if (dbl > 0) out.push(["At about ", b(`${fmt(runs[dbl].from, 2)} N·m`), ` the rhythm changes from ${runs[dbl - 1].p} to ${runs[dbl].p} drive periods. That is a period doubling, a common road to chaos.`]);
        const wide = runs.filter((x) => x.p === 0).sort((x, y) => (y.to - y.from) - (x.to - x.from))[0];
        if (wide && wide.to > wide.from) out.push(["The widest stretch without a repeat runs from ", b(`${fmt(wide.from, 2)} to ${fmt(wide.to, 2)} N·m`), "."]);
        const win = wide ? runs.find((x) => x.p > 1 && x.from > wide.to) : null;
        if (win) out.push(`Order returns further on: near ${fmt(win.from, 2)} N·m the motion repeats every ${win.p} periods. Such windows inside chaos are typical.`);
        out.push(`“No repeat” means none within ${r.max_period} periods after discarding ${r.transient}. Very slow settling can look the same, so discard more to be sure. Another starting angle can also settle into a different rhythm.`);
        return out;
      },
      csv(r, req) {
        const n = r.n * r.samples, A = new Array(n), k = new Array(n);
        for (let i = 0; i < n; i++) { A[i] = r.values[Math.floor(i / r.samples)]; k[i] = r.period[Math.floor(i / r.samples)] || ""; }
        return toCSV("bifurcation diagram, one row per drive period", req, [["drive_amplitude", A], ["theta1", decodeF32(r.theta1)], ["theta2", decodeF32(r.theta2)], ["omega1", decodeF32(r.omega1)], ["omega2", decodeF32(r.omega2)], ["period", k]]);
      },
    };
  },
};

// ------------------------------------------------------------------ live Poincaré section
export const sectionLive = {
  id: "section", group: "Chaos", title: "Live Poincaré section",
  question: "Take one snapshot per swing. Does a pattern appear, or a cloud?",
  glyph: "M10 5a1 1 0 1 0 .1 0M18 9a1 1 0 1 0 .1 0M26 7a1 1 0 1 0 .1 0M34 11a1 1 0 1 0 .1 0M38 18a1 1 0 1 0 .1 0M32 24a1 1 0 1 0 .1 0M23 27a1 1 0 1 0 .1 0M14 24a1 1 0 1 0 .1 0M8 16a1 1 0 1 0 .1 0M23 16a1 1 0 1 0 .1 0",
  make() {
    const driven = () => state.config.physical.drive_amplitude > 0 && state.config.physical.drive_frequency > 0;
    const P = {
      surface: select({ label: "Take a snapshot", value: driven() ? "drive" : "theta1", options: [["theta1", "when the upper arm hangs straight down"], ["theta2", "when the lower arm hangs straight down"], ["drive", "once per drive period"]] }),
      t_max: slider({ label: "Watch for", unit: "s", min: 30, max: 1500, step: 10, value: 300, digits: 0 }),
    };
    const wrapS = h("div", { class: "stage-wrap" }), stage = new Stage(wrapS, { toolbar: false });
    const count = h("div", { class: "big" }), what = h("div", { class: "row" });
    stage.hud.append(count, what);
    const lc = new LocalClock(1), tr = miniTransport(lc, { speeds: [0.5, 1, 2, 5, 10, 25, 50] });
    lc.loop = false;
    const c1 = card("fill-h"), sc = new Scatter(c1, { title: "Snapshots", cls: "fill", pointSize: 3.4, empty: "Dots appear here as the pendulum crosses" });
    let d = null, shown = -1;
    const reveal = (t) => {
      let k = 0, hi = d.t.length; // crossings up to now, by bisection
      while (k < hi) { const m = (k + hi) >> 1; if (d.t[m] <= t) k = m + 1; else hi = m; }
      if (k === shown) return;
      shown = k;
      sc.groups[0].x = d.x.subarray(0, k); sc.groups[0].y = d.y.subarray(0, k);
      sc.draw();
      sc.setHeads(k ? [{ x: d.x[k - 1], y: d.y[k - 1] }] : []);
      count.replaceChildren(String(k), h("small", {}, k === 1 ? " snapshot" : " snapshots"));
    };
    const off = bus.on("frame", (_, dt) => { const t = lc.advance(dt); tr.update(); if (d) { stage.draw(t, dt); reveal(t); } });
    return {
      kind: "poincare_live", controls: P, charts: [sc], layers: [stage],
      setup: [P.surface, P.t_max, hint("The motion and the dots come from one integration (DOP853, tolerance 10⁻¹⁰), so every dot belongs to the pendulum you are watching.")],
      systemOpts: { numerics: false },
      body: () => ({ config: state.config, ...values(P) }),
      results: h("div", { class: "stack grow" }, h("div", { class: "grid-2 duo tall" }, wrapS, c1), tr),
      show(r) {
        const s = { p: r.config.physical, config: r.config, th1: F(r.theta1), th2: F(r.theta2), dt: r.dt };
        s.n = s.th1.length; s.t = Float64Array.from({ length: s.n }, (_, i) => i * r.dt); s.tEnd = s.t[s.n - 1];
        addPositions(s, s.p);
        stage.r.setBodies([s]); stage.r.resetEffects();
        d = { t: F(r.crossing_t), x: F(r.angle), y: F(r.omega) }; shown = -1;
        const i = r.plotted + 1, lo = Math.min(...d.y), hi = Math.max(...d.y), pad = Math.max((hi - lo) * 0.06, 1e-3);
        what.textContent = r.surface === "drive" ? "one per drive period" : `each time θ${r.surface === "theta1" ? "₁" : "₂"} passes 0 upwards`;
        sc.set([{ x: d.x, y: d.y, color: token("accent"), alpha: 0.9 }], { xlabel: `θ${"₁₂"[i - 1]} [rad]`, ylabel: `ω${"₁₂"[i - 1]} [rad/s]`, xname: "θ", yname: "ω", xrange: [-Math.PI, Math.PI], yrange: d.y.length ? [lo - pad, hi + pad] : [-1, 1] });
        lc.tEnd = s.tEnd; lc.speed = 5; lc.set(0);
        if (document.documentElement.classList.contains("reduced-motion")) lc.set(s.tEnd); else lc.play(true);
      },
      beforeExport() { lc.play(false); lc.set(lc.tEnd); if (d) { stage.draw(lc.t, 0); reveal(lc.t); } },
      summary: (r) => [["Snapshots", String(r.crossing_t.length), true], ["Watched for", `${fmt(r.dt * (r.theta1.length - 1), 0)} s`], r.period !== null ? ["Repeats every", r.period ? `${r.period} periods` : "no repeat"] : ["Lyapunov exponent", `${fmt(r.lyapunov, 2)} /s`],
        ...(r.energy_drift !== null ? [["Energy drift", `${fmtSig(r.energy_drift, 1)} J`]] : [])],
      explain(r) {
        const n = r.crossing_t.length, out = ["Each dot is one snapshot of the motion, taken at the same moment of every swing. Four-dimensional motion becomes a flat picture you can read."];
        const g = r.log_growth, rate = `${fmt(r.lyapunov, 2)} per second`;
        if (r.period) out.push(["The dots settle on ", b(r.period === 1 ? "a single point" : `${r.period} points`), `: the motion repeats every ${r.period === 1 ? "drive period" : `${r.period} drive periods`}.`]);
        else if (g > 9) out.push(["The dots scatter into a ", b("cloud"), `. This motion is chaotic: neighbouring starts separate at ${rate}, so it never settles into a repeating pattern.`]);
        else if (g < 6) out.push(["The dots fall on ", b("smooth curves"), `. This is regular motion: neighbouring starts barely separate (${rate} over ${fmt(r.lyapunov_time, 0)} s), and the swings keep to a steady mix of rhythms.`]);
        else out.push([b("Between order and chaos."), ` Neighbouring starts separate slowly, at ${rate} over ${fmt(r.lyapunov_time, 0)} s. A longer average, in the Lyapunov experiment, would settle it.`]);
        if (n < 60 && !r.period) out.push(`There are only ${n} snapshots so far. Watch for longer to see the shape clearly.`);
        if (r.conservative) out.push(`Nothing drains energy here, so all dots share one total energy, ${fmt(r.energy, 2)} J. It drifted by ${r.energy_drift === null ? "0" : fmtSig(r.energy_drift, 1)} J during the integration.`);
        else if (r.surface !== "drive") out.push("This system gains or loses energy, so the dots do not share one energy. With a drive, “once per drive period” gives a cleaner picture.");
        return out;
      },
      csv: (r, req) => toCSV("Poincaré section", req, [["t_s", r.crossing_t], [`theta${r.plotted + 1}_rad`, r.angle], [`omega${r.plotted + 1}_rad_per_s`, r.omega]]),
      destroy() { off(); stage.destroy(); },
    };
  },
};
