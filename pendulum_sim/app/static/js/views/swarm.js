// Live swarm: thousands of pendulums, integrated by the Python engine while you
// watch. The engine sends short chunks of motion (angles and divergence per
// frame); this view keeps about a second and a half in hand and draws them.

import { api } from "../api.js";
import { LineChart } from "../charts.js";
import { configControls } from "../controls.js";
import { mix, rgba, sampler, token } from "../palettes.js";
import { bus, state } from "../state.js";
import { ICONS, btn, fitCanvas, fmt, fmtSig, h, more, panel, section, select, slider, workspace } from "../ui.js";

export const meta = { id: "swarm" };
const FPS = 60, CHUNK = 30, LEAD = 1.5, BINS = 20;

const bytes = (b64) => { const s = atob(b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };

export function mount(root) {
  const web = !!window.PENDULUM_WEB_BACKEND;
  const P = {
    n: slider({ label: "Pendulums", min: 100, max: 10000, log: true, value: web ? 1000 : 3000, digits: 0, onChange: () => restart() }),
    spread: slider({ label: "Spread of θ₁(0)", unit: "deg", min: 1e-4, max: 90, log: true, value: 0.5, onChange: () => restart(), tip: "Full width of the fan, or the standard deviation of the cloud" }),
    shape: select({ label: "Starting shape", value: "line", options: [["line", "Fan: θ₁ spread evenly"], ["cloud", "Cloud: both angles, random"]], onChange: () => restart() }),
    seed: slider({ label: "Seed (cloud)", min: 0, max: 9999, step: 1, value: 0, digits: 0, onChange: () => restart() }),
    look: select({ label: "Draw", value: "trails", options: [["trails", "Lower masses with trails"], ["dots", "Lower masses"], ["rods", "Whole pendulums"]], onChange: () => { trail.clear = true; } }),
  };
  const base = configControls({ open: ["initial"], numerics: false });
  const left = h("div", { class: "panel" }, section("Swarm", true, P.n, P.spread, P.look, more("Shape and seed", P.shape, P.seed)), base);

  // ---- stage
  const canvas = h("canvas", { role: "img", "aria-label": "Live swarm of pendulums" }), g = canvas.getContext("2d");
  const trail = { c: document.createElement("canvas"), clear: true };
  const hudBig = h("div", { class: "big" }), hudRow = h("div", { class: "row" });
  const ramp = h("div", { class: "ramp" }), wait = h("div", { class: "loading hidden", role: "status" }, h("div", { class: "spinner" }), h("div", { class: "msg" }, "Integrating…"));
  const stage = h("div", { class: "stage" }, canvas, h("div", { class: "hud" }, hudBig, hudRow),
    h("div", { class: "swarm-key" }, h("span", {}, "Close to the original"), ramp, h("span", {}, "far")), wait);
  const play = btn("", () => setPlay(!playing), { cls: "icon primary play", tip: "Play / pause (Space)", icon: ICONS.pause });
  const time = h("div", { class: "time" });
  const speed = select({ value: "1", options: [["0.25", "0.25×"], ["0.5", "0.5×"], ["1", "1×"], ["2", "2×"]] });
  speed.input.setAttribute("aria-label", "Playback speed");
  const transport = h("div", { class: "transport" }, btn("", () => restart(), { cls: "icon sm ghost", tip: "Start again (R)", icon: ICONS.reset }), play, time, h("span", { class: "push" }), speed.input);
  const centre = h("div", { class: "stage-wrap" }, stage, transport);

  // ---- readouts
  const box = h("div"), chart = new LineChart(box, { title: "Diverged at this moment [%]", cls: "tall", yrange: [0, 100], xlabel: "time [s]", empty: "Fills in as the swarm runs" });
  const R = {}, row = (k, label) => { R[k] = h("span", {}, "—"); return h("div", { class: "r" }, h("span", {}, label), R[k]); };
  const right = h("div", {}, panel(null, box),
    panel("What you are seeing", h("div", { class: "hint stack" },
      h("p", {}, "Every dot is the lower mass of its own pendulum. They all start almost together, and the bright one in front is the original."),
      h("p", {}, "At first they move as one. Then the group stretches into a thread, the thread folds, and neighbours end up far apart. Colour shows how far each has drifted from the original."),
      h("p", {}, "Diverged means a separation right now above 0.5 in the dimensionless distance of the Butterfly view."))),
    panel("Engine", h("div", { class: "readouts" }, row("rate", "Integration speed"), row("step", "RK4 step"), row("err", "Worst energy error"), row("draw", "Drawing"))));
  const ws = workspace(root, { id: "swarm", left, centre, right, rightLabel: "Readouts" });

  // ---- engine: a queue of chunks, requested one at a time
  let run = 0, chunks = [], token64 = null, tNext = 0, busy = false, failed = false, playing = true, t = 0, dead = false;
  let hist = { t: [], y: [] }, lastChart = 0, R0 = 2, p = null;

  function setPlay(on) { playing = on; play.innerHTML = on ? ICONS.pause : ICONS.play; }
  function restart() {
    run++; chunks = []; token64 = null; tNext = 0; busy = false; failed = false; t = 0; hist = { t: [], y: [] }; trail.clear = true;
    chart.set([]); wait.classList.remove("hidden"); wait.querySelector(".msg").textContent = "Integrating…";
    p = { ...state.config.physical }; R0 = p.L1 + p.L2;
    pump();
  }
  async function pump() {
    if (busy || failed || dead || tNext > t + LEAD) return;
    busy = true;
    const my = run, tick = performance.now();
    try {
      const r = await api.post("/api/swarm", { config: state.config, n: Math.round(P.n.get()), spread_deg: P.spread.get(), shape: P.shape.get(), seed: P.seed.get(), fps: FPS, frames: CHUNK, state: token64, t0: tNext });
      if (my !== run || dead) return;
      const th = bytes(r.theta);
      chunks.push({ t0: r.t0, n: r.n, th: new Int16Array(th.buffer), d: bytes(r.divergence) });
      token64 = r.state; tNext = r.t_next;
      for (let k = 0; k < r.frames; k += 6) { hist.t.push(r.t0 + k / FPS); hist.y.push(100 * r.diverged_fraction[k]); }
      wait.classList.add("hidden");
      R.rate.textContent = `${fmt((1000 * CHUNK) / FPS / (performance.now() - tick), 1)}× real time`;
      R.step.textContent = `${fmtSig(1000 * r.step, 3)} ms`;
      R.err.textContent = r.energy_error === null ? "n/a (driven or damped)" : `${fmtSig(r.energy_error, 1)} of E_char`;
    } catch (e) {
      if (my !== run) return;
      failed = true; wait.classList.remove("hidden"); wait.querySelector(".msg").textContent = `Stopped: ${e.message}`;
    } finally { if (my === run) busy = false; }
    pump();
  }

  // ---- drawing
  let pal = null;
  const colours = () => {
    const stops = [token("fg-3"), mix(token("fg-3"), token("accent"), 0.6), token("accent")];
    const s = sampler(stops);
    pal = Array.from({ length: BINS }, (_, i) => s(i / (BINS - 1)));
    ramp.style.background = `linear-gradient(90deg, ${stops.join(", ")})`;
  };
  colours();
  let drawMs = 0, X = new Float32Array(0), order = new Uint32Array(0);
  const start = new Uint32Array(BINS + 1);

  function draw() {
    const [W, H, dpr] = fitCanvas(canvas);
    const w = Math.round(W * dpr), hh = Math.round(H * dpr);
    if (trail.c.width !== w || trail.c.height !== hh) { trail.c.width = w; trail.c.height = hh; trail.clear = true; }
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, w, hh);
    const c = chunks.find((q) => t >= q.t0 - 1e-9 && t < q.t0 + CHUNK / FPS - 1e-9);
    if (!c) return;
    const f = Math.max(0, (t - c.t0) * FPS), i = Math.min(CHUNK - 1, Math.floor(f)), u = f - i, n = c.n;
    let c2 = c, j = i + 1;
    if (j === CHUNK) { j = 0; c2 = chunks[chunks.indexOf(c) + 1] || c; if (c2 === c) j = i; }
    const sc = Math.min(w, hh) / (2 * R0 * 1.12), cx = w / 2, cy = hh / 2, K = Math.PI / 32768;
    if (X.length !== 4 * n) { X = new Float32Array(4 * n); order = new Uint32Array(n); }
    // Interpolate angles, not positions: rods keep their length. The 16-bit
    // difference wraps, so it is always the short way round.
    const a = c.th, b = c2.th, ia = 2 * i * n, ib = 2 * j * n, id = i * n;
    start.fill(0);
    for (let k = 0; k < n; k++) {
      const a1 = a[ia + 2 * k], a2 = a[ia + 2 * k + 1];
      const t1 = (a1 + ((((b[ib + 2 * k] - a1) << 16) >> 16) * u)) * K, t2 = (a2 + ((((b[ib + 2 * k + 1] - a2) << 16) >> 16) * u)) * K;
      const x1 = cx + p.L1 * sc * Math.sin(t1), y1 = cy + p.L1 * sc * Math.cos(t1);
      X[4 * k] = x1; X[4 * k + 1] = y1; X[4 * k + 2] = x1 + p.L2 * sc * Math.sin(t2); X[4 * k + 3] = y1 + p.L2 * sc * Math.cos(t2);
      start[1 + ((c.d[id + k] * BINS) >> 8)]++;
    }
    for (let q = 0; q < BINS; q++) start[q + 1] += start[q];
    const at = start.slice();
    for (let k = 0; k < n; k++) order[at[(c.d[id + k] * BINS) >> 8]++] = k; // members grouped by colour

    const look = P.look.get();
    let ctx = g;
    if (look === "trails") {
      ctx = trail.c.getContext("2d");
      if (trail.clear) ctx.clearRect(0, 0, w, hh);
      else if (playing) { ctx.globalCompositeOperation = "destination-out"; ctx.fillStyle = "rgb(0 0 0 / .13)"; ctx.fillRect(0, 0, w, hh); ctx.globalCompositeOperation = "source-over"; }
      trail.clear = false;
    }
    const size = Math.max(1, (n > 4000 ? 1.3 : n > 1000 ? 1.7 : 2.4) * dpr);
    for (let q = 0; q < BINS; q++) {
      if (start[q] === start[q + 1]) continue;
      if (look === "rods") {
        ctx.strokeStyle = rgba(pal[q], Math.max(0.05, Math.min(0.5, 120 / n))); ctx.lineWidth = dpr; ctx.beginPath();
        for (let m = start[q]; m < start[q + 1]; m++) { const k = 4 * order[m]; ctx.moveTo(cx, cy); ctx.lineTo(X[k], X[k + 1]); ctx.lineTo(X[k + 2], X[k + 3]); }
        ctx.stroke();
      }
      ctx.fillStyle = rgba(pal[q], look === "trails" && !playing ? 1 : 0.85); ctx.beginPath();
      for (let m = start[q]; m < start[q + 1]; m++) { const k = 4 * order[m]; ctx.rect(X[k + 2] - size / 2, X[k + 3] - size / 2, size, size); }
      ctx.fill();
    }
    if (look === "trails") g.drawImage(trail.c, 0, 0);
    // the original, on top
    g.strokeStyle = token("fg"); g.lineWidth = 1.8 * dpr; g.lineCap = "round";
    g.beginPath(); g.moveTo(cx, cy); g.lineTo(X[0], X[1]); g.lineTo(X[2], X[3]); g.stroke();
    g.fillStyle = token("fg");
    for (const [x, y, r] of [[X[0], X[1], 4], [X[2], X[3], 5]]) { g.beginPath(); g.arc(x, y, r * dpr, 0, 7); g.fill(); }
  }

  let shown = "";
  const off = bus.on("frame", (_, dt) => {
    if (chunks.length && playing) t = Math.max(0, Math.min(tNext - 1 / FPS, t + dt * +speed.get())); // never past what is computed
    while (chunks.length > 2 && chunks[1].t0 + CHUNK / FPS < t - 0.1) chunks.shift();
    pump();
    const tick = performance.now();
    draw();
    drawMs += (performance.now() - tick - drawMs) * 0.05;
    if (!chunks.length) return;
    const text = fmt(t, 1);
    if (text === shown) return;
    shown = text;
    const k = Math.min(hist.y.length - 1, Math.floor((t * FPS) / 6));
    hudBig.replaceChildren(`${Math.round(hist.y[k])}%`, h("small", {}, " diverged")); hudRow.textContent = `${chunks[0].n.toLocaleString("en")} pendulums`;
    time.replaceChildren(h("b", {}, fmt(t, 1)), h("span", {}, " s"));
    if (tick - lastChart > 250) { lastChart = tick; chart.set([{ x: Float64Array.from(hist.t.slice(0, k + 1)), y: Float64Array.from(hist.y.slice(0, k + 1)), color: token("accent"), label: "" }]); R.draw.textContent = `${fmt(drawMs, 1)} ms per frame`; }
  });
  // Keyboard: the shell's shortcuts act on the Playground clock, so this view answers its own.
  const keys = (e) => {
    if (/^(input|select|textarea|button|summary|a)$/i.test(e.target.tagName) || e.metaKey || e.ctrlKey || document.querySelector(".overlay")) return;
    if (e.key === " ") { e.preventDefault(); e.stopImmediatePropagation(); setPlay(!playing); }
    else if (e.key === "r" || e.key === "R") { e.stopImmediatePropagation(); restart(); }
  };
  document.addEventListener("keydown", keys, true);
  let timer = null;
  const offs = [off, bus.on("config", () => { clearTimeout(timer); timer = setTimeout(restart, 250); }), bus.on("theme", () => { colours(); trail.clear = true; })];
  restart();
  return () => { dead = true; run++; clearTimeout(timer); offs.forEach((o) => o()); document.removeEventListener("keydown", keys, true); base.unsub(); chart.destroy(); ws.unsub(); };
}
