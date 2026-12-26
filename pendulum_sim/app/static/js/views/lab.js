// Physics Lab: pick an experiment, set it up, run it, read the result.
//
// This file is the shell every experiment shares: the picker, the numbered
// steps, running and cancelling, the plain-language explanation and exports.
// The experiments themselves live in ../lab/.

import { api, download, runJob } from "../api.js";
import { configControls } from "../controls.js";
import { bifurcation, compare, horizon, sectionLive, spectrum } from "../lab/chaos.js";
import { FORMAT, composePNG, describe, saveText } from "../lab/kit.js";
import { chain, integrators, landscape, modes, pivot, sweeps } from "../lab/mechanics.js";
import { bus, cloneDeep, setConfig, state } from "../state.js";
import { btn, h, hint, placeholder, progressBar, toast, workspace } from "../ui.js";

export const meta = { id: "lab" };
export const EXPERIMENTS = [compare, bifurcation, sectionLive, spectrum, horizon, modes, landscape, sweeps, integrators, chain, pivot];
const GROUPS = [["Chaos", "How small differences grow, and what order hides inside"], ["Motion", "Where the energy goes"], ["Methods", "Studies over many runs, and how far to trust them"], ["Other models", "Relatives of the double pendulum"]];

let pending = null; // a loaded lab file waiting for its experiment to open

export function mount(root) {
  const id = /^#\/lab\/([a-z]+)/.exec(location.hash)?.[1];
  const x = EXPERIMENTS.find((e) => e.id === id);
  return x ? experiment(root, x) : picker(root);
}

function openFile() {
  const input = h("input", { type: "file", accept: "application/json,.json" });
  input.addEventListener("change", async () => {
    try {
      const d = JSON.parse(await input.files[0].text());
      if (d.format !== FORMAT || typeof d.request !== "object") throw new Error("this is not a lab file");
      if (!EXPERIMENTS.some((e) => e.id === d.experiment)) throw new Error(`unknown experiment “${d.experiment}”`);
      pending = d;
      if (location.hash === `#/lab/${d.experiment}`) window.dispatchEvent(new HashChangeEvent("hashchange"));
      else location.hash = `#/lab/${d.experiment}`;
    } catch (e) { toast(`Could not open the file: ${e.message}`, "err"); }
  });
  input.click();
}

function picker(root) {
  const page = h("div", { class: "lab-home" }, h("div", { class: "row-between" }, h("div", {}, h("h2", { class: "lead" }, "What do you want to find out?"), hint("Every experiment runs the real equations. You get the result, what it means, and files to reproduce it.")),
    btn("Open lab file", openFile, { cls: "sm", tip: "Rerun an experiment from a file saved here" })));
  for (const [g, sub] of GROUPS) {
    page.append(h("section", { "aria-label": g }, h("h3", { class: "group" }, g, h("span", {}, sub)), h("div", { class: "grid-auto", style: { "--min": "215px" } },
      ...EXPERIMENTS.filter((e) => e.group === g).map((e) => h("a", { class: "lab-card", href: `#/lab/${e.id}` },
        h("span", { class: "glyph", html: `<svg viewBox="0 0 48 32" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${e.glyph}"/></svg>` }), h("b", {}, e.title), h("p", {}, e.question))))));
  }
  root.append(page);
  return null;
}

const step = (n, text) => h("h2", { class: "step" }, h("span", { "aria-hidden": "true" }, String(n)), text);

function experiment(root, x) {
  document.getElementById("view-subtitle").textContent = x.title;
  const e = x.make(), prog = progressBar();
  let job = null, last = null, dead = false;

  // ---- setup
  const run = btn("Run", () => go(), { cls: "primary" }), cancel = btn("Cancel", () => job && job.cancel(), { cls: "ghost", disabled: true });
  const stale = h("p", { class: "hint", role: "status" });
  const system = e.noSystem ? null : configControls({ open: [], ...(e.systemOpts || {}) });
  const left = h("div", { class: "panel lab-setup" },
    h("div", { class: "panel-body stack" }, h("a", { class: "back", href: "#/lab" }, "← All experiments"), h("div", {}, h("h2", { class: "lead" }, x.title), hint(x.question)), step(1, "Set it up"), ...e.setup),
    system,
    h("div", { class: "panel-body stack runbar" }, step(2, "Run it"), h("div", { class: "btn-row" }, run, cancel), prog, stale));
  left.addEventListener("change", (ev) => { if (last && !ev.target.closest(".runbar")) markStale(); });

  // ---- result
  const tiles = h("div", { class: "stats" });
  const tilePanel = h("div", { class: "panel lab-tiles" }, h("div", { class: "panel-body stack" }, step(3, "See the result"), tiles));
  const empty = h("div", { class: "panel lab-empty" }, placeholder(x.title, x.question, btn("Run experiment", () => go(), { cls: "primary" })));
  const area = h("div", { class: "lab-area" }, e.results);
  const centre = h("div", { class: "scroll lab-centre before" }, empty, tilePanel, area);

  // ---- meaning and exports
  const meaning = h("div", { class: "meaning", "aria-live": "polite" }, hint("The explanation is written from your result once it is in."));
  const more = h("div", { class: "btn-row" });
  const name = () => `pendulum-lab-${x.id}`;
  const file = () => ({ format: FORMAT, version: 1, app_version: state.meta?.version, experiment: x.id, kind: e.kind, request: last.req, settings: last.settings });
  const need = (f) => () => { if (!last) return toast("Run the experiment first", ""); try { f(); } catch (err) { toast(err.message, "err"); } };
  const ex = [
    btn("PNG", need(() => {
      if (e.beforeExport) e.beforeExport();
      const layers = [...(e.layers || []).map((l) => ({ el: l.el, canvas: () => l.canvas, label: l.label })), ...e.charts.map((c) => ({ el: c.el, canvas: () => c.snapshot(2) }))];
      const cap = [e.summary(last.r).map(([k, v]) => `${k}: ${v}`).join("  ·  ")];
      if (last.req.config) cap.push(describe(last.req.config)); else if (last.req.a) cap.push(`A: ${describe(last.req.a)}`, `B: ${describe(last.req.b)}`);
      composePNG(layers, x.title, cap).toBlob((b) => download(b, `${name()}.png`), "image/png");
    }), { cls: "sm" }),
    btn("CSV", need(() => saveText(e.csv(last.r, last.req), `${name()}.csv`, "text/csv")), { cls: "sm" }),
    btn("Config", need(() => saveText(JSON.stringify(file(), null, 1), `${name()}.json`, "application/json")), { cls: "sm", tip: "Everything needed to run this again, here or with: pendulum-sim lab file.json" }),
  ];
  ex.forEach((b) => { b.disabled = true; });
  const right = h("div", {}, h("div", { class: "panel" }, h("div", { class: "panel-body stack" }, step(4, "What it means"), meaning, more)),
    h("div", { class: "panel" }, h("div", { class: "panel-body stack" }, h("h2", { class: "step" }, "Take it with you"), h("div", { class: "btn-row even" }, ...ex), hint("Config files reopen with “Open lab file”, or run with "), h("code", {}, "pendulum-sim lab file.json"))));
  const ws = workspace(root, { id: "lab", left, centre, right, rightLabel: "Meaning" });

  function markStale() { stale.textContent = "Settings changed. Run again to update the result."; run.classList.add("attention"); }
  const settings = () => ({ ...Object.fromEntries(Object.entries(e.controls).map(([k, c]) => [k, c.get()])), ...Object.fromEntries(Object.entries(e.extra || {}).map(([k, f]) => [k, f()])) });

  async function go() {
    if (job) return;
    const req = cloneDeep(e.body()), set = settings();
    run.disabled = true; cancel.disabled = !!e.sync; stale.textContent = ""; run.classList.remove("attention");
    prog.set(0.02); centre.classList.add("busy");
    try {
      job = e.sync ? { promise: api.post(`/api/${e.kind}`, req), cancel() {} } : runJob(e.kind, req, { onProgress: (f) => prog.set(f) });
      const r = await job.promise;
      if (dead) return;
      last = { r, req, settings: set };
      centre.classList.remove("before");
      e.show(r, req); render();
      ex.forEach((b) => { b.disabled = false; });
      prog.set(1);
    } catch (err) {
      if (dead) return;
      prog.set(0);
      stale.textContent = err.message === "cancelled" ? "Cancelled." : "";
      if (err.message !== "cancelled") stale.append(h("span", { class: "note err block", role: "alert" }, err.message));
    } finally { job = null; run.disabled = false; cancel.disabled = true; run.textContent = last ? "Run again" : "Run"; centre.classList.remove("busy"); }
  }
  function render() {
    tiles.replaceChildren(...e.summary(last.r).map(([k, v, hot]) => h("div", { class: `stat ${hot ? "hot" : ""}` }, h("div", { class: "v" }, v), h("div", { class: "l" }, k))));
    meaning.replaceChildren(...e.explain(last.r).map((p) => h("p", {}, ...(Array.isArray(p) ? p : [p]))));
    more.replaceChildren(...(e.actions ? e.actions(last.r) : []));
  }

  const offs = [bus.on("theme", () => last && e.show(last.r, last.req)), bus.on(e.follow ? "sim" : "config", () => { if (e.noSystem) return; if (e.follow) go(); else if (last) markStale(); })];
  if (pending && pending.experiment === x.id) {
    const f = pending; pending = null;
    if (e.load) e.load(f.request, f.settings || {}); else if (f.request.config) setConfig(f.request.config);
    for (const [k, v] of Object.entries(f.settings || {})) if (e.controls[k]) e.controls[k].set(v);
    if (e.afterLoad) e.afterLoad();
    go();
  } else if (e.auto) go();
  return () => { dead = true; if (job) job.cancel(); offs.forEach((o) => o()); if (system) system.unsub(); if (e.destroy) e.destroy(); e.charts.forEach((c) => c.destroy()); ws.unsub(); };
}
