// Shared parts of the Physics Lab: result exports and small formatting helpers.
//
// Every experiment is an object {id, group, title, question, glyph, make()}.
// make() returns {kind, sync, body(), controls, setup, results, charts, show(r),
// summary(r), explain(r), csv(r), load?, destroy?}. The shell in views/lab.js
// runs it and owns everything the experiments have in common.

import { download, runJob } from "../api.js";
import { font } from "../charts.js";
import { token } from "../palettes.js";
import { state } from "../state.js";
import { h } from "../ui.js";

export const F = (a) => Float64Array.from(a || [], (v) => (v === null ? NaN : v));
export const FORMAT = "double-pendulum-lab";

/** Current values of a set of named controls. */
export const values = (P, keys = Object.keys(P)) => Object.fromEntries(keys.map((k) => [k, P[k].get()]));

/** Run a secondary job from a button and put render(result) into a box. */
export async function runJobInto(button, box, kind, body, render) {
  button.disabled = true;
  box.replaceChildren(h("p", { class: "hint", role: "status" }, "Running…"));
  try { box.replaceChildren(render(await runJob(kind, body).promise)); } catch (e) { box.replaceChildren(h("div", { class: "note err" }, e.message)); }
  button.disabled = false;
}

export const card = (cls = "") => h("div", { class: `panel chart-card ${cls}` });
export const b = (...c) => h("b", {}, ...c);

/** Compose what the results area shows (canvases at their on-screen places) into one image. */
export function composePNG(layers, title, lines, scale = 2) {
  const pad = 24;
  const parts = layers.map(({ el, canvas, label }) => ({ r: el.getBoundingClientRect(), c: canvas(), label })).filter((p) => p.r.width);
  const left = Math.min(...parts.map((p) => p.r.left)), top = Math.min(...parts.map((p) => p.r.top));
  const width = Math.max(...parts.map((p) => p.r.right)) - left, height = Math.max(...parts.map((p) => p.r.bottom)) - top;
  const out = document.createElement("canvas"), g = out.getContext("2d");
  const wrap = [];
  g.font = font(12);
  for (const l of lines) { // break long caption lines at the figure width
    let cur = "";
    for (const w of l.split(" ")) { if (cur && g.measureText(`${cur} ${w}`).width > width) { wrap.push(cur); cur = w; } else cur = cur ? `${cur} ${w}` : w; }
    wrap.push(cur);
  }
  const head = 34 + wrap.length * 18 + 10;
  out.width = Math.round((width + 2 * pad) * scale); out.height = Math.round((height + head + 2 * pad) * scale);
  g.scale(scale, scale);
  g.fillStyle = token("bg"); g.fillRect(0, 0, out.width, out.height);
  g.textBaseline = "top"; g.fillStyle = token("text"); g.font = font(18, 600); g.fillText(title, pad, pad);
  g.fillStyle = token("text-2"); g.font = font(12); wrap.forEach((l, i) => g.fillText(l, pad, pad + 32 + i * 18));
  for (const p of parts) {
    const x = p.r.left - left + pad, y = p.r.top - top + pad + head;
    g.fillStyle = token("panel"); g.beginPath(); g.roundRect(x - 6, y - 6, p.r.width + 12, p.r.height + 12, 8); g.fill();
    g.drawImage(p.c, x, y, p.r.width, p.r.height);
    if (p.label) { g.fillStyle = token("text"); g.font = font(12, 600); g.fillText(p.label, x + 12, y + 12); }
  }
  return out;
}

/** Columns of possibly different lengths → CSV with a provenance header. */
export function toCSV(title, request, columns) {
  const n = Math.max(...columns.map((c) => c[1].length));
  const cell = (v) => (v === undefined || v === null || (typeof v === "number" && !Number.isFinite(v)) ? "" : String(v));
  const rows = [`# Double Pendulum Simulator ${state.meta?.version || ""}: ${title}`, `# request: ${JSON.stringify(request)}`, columns.map((c) => c[0]).join(",")];
  for (let i = 0; i < n; i++) rows.push(columns.map((c) => cell(c[1][i])).join(","));
  return `${rows.join("\n")}\n`;
}

export const saveText = (text, name, type) => download(new Blob([text], { type }), name);

export const PARAMS = [
  ["initial", "theta1_deg", "θ₁(0)", "°"], ["initial", "theta2_deg", "θ₂(0)", "°"], ["initial", "omega1", "ω₁(0)", "rad/s"], ["initial", "omega2", "ω₂(0)", "rad/s"],
  ["physical", "m1", "m₁", "kg"], ["physical", "m2", "m₂", "kg"], ["physical", "L1", "L₁", "m"], ["physical", "L2", "L₂", "m"], ["physical", "g", "g", "m/s²"],
  ["physical", "damping1", "b₁", "N·m·s"], ["physical", "damping2", "b₂", "N·m·s"], ["physical", "drive_amplitude", "A", "N·m"], ["physical", "drive_frequency", "Ω", "rad/s"], ["physical", "drive_phase", "φ", "rad"],
  ["numerics", "method", "Method", ""], ["numerics", "dt", "Δt", "s"], ["numerics", "rtol", "rtol", ""], ["numerics", "atol", "atol", ""], ["numerics", "t_max", "Duration", "s"],
];

/** One line that says which system was studied (used in captions). */
export function describe(c) {
  const p = c.physical, i = c.initial, g = (v) => String(Number((+v).toPrecision(9)));
  const drive = p.drive_amplitude ? `, drive ${g(p.drive_amplitude)} N·m at ${g(p.drive_frequency)} rad/s` : "";
  const damp = p.damping1 || p.damping2 ? `, damping ${g(p.damping1)} / ${g(p.damping2)}` : "";
  return `θ₁ ${g(i.theta1_deg)}°, θ₂ ${g(i.theta2_deg)}°, ω ${g(i.omega1)} / ${g(i.omega2)} rad/s, m ${g(p.m1)} / ${g(p.m2)} kg, L ${g(p.L1)} / ${g(p.L2)} m, g ${g(p.g)} m/s²${damp}${drive}`;
}
