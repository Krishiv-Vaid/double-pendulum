// Double Pendulum Simulator — application shell: navigation, routing, shortcuts, commands.

import { api } from "./api.js";
import { applyPreset } from "./controls.js";
import { ACCENTS, THEMES, accent, reducedMotion, setAccent, setReducedMotion, setTheme, themeMode, toggleTheme } from "./theme.js";
import { requestSimulation, setPlaying, stepFrames, jumpTo, togglePlay } from "./sim.js";
import { bus, clock, decodeShare, setConfig, setVisual, state } from "./state.js";
import { offerTour, startTour } from "./tour.js";
import { $, ICONS, check, h, installTooltips, modal, popover, seg, toast } from "./ui.js";

const I = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
export const VIEWS = [
  { id: "playground", title: "Playground", short: "Playground", sub: "Real-time double pendulum laboratory", icon: I('<circle cx="12" cy="3" r="1"/><path d="M12 3 7 12l8 7"/><circle cx="7" cy="12" r="2"/><circle cx="15" cy="19" r="2"/>') },
  { id: "studio", title: "Chaos Studio", short: "Studio", sub: "Generative art from real trajectories", icon: I('<path d="M3 17c4-10 8 6 12-4s4-6 6-6"/><circle cx="18" cy="5" r="1.5"/>') },
  { id: "butterfly", title: "Butterfly Effect", short: "Butterfly", sub: "Sensitive dependence on initial conditions", icon: I('<path d="M12 6v14M12 9C9 3 3 4 4 10c1 4 5 4 8 2M12 9c3-6 9-5 8 1-1 4-5 4-8 2M12 13c-3 0-6 2-5 5s4 1 5-2M12 13c3 0 6 2 5 5s-4 1-5-2"/>') },
  { id: "fractal", title: "Fractal Explorer", short: "Fractals", sub: "Initial-condition maps", icon: I('<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 12h9V3M12 12h9M12 12v9M7.5 7.5h0M16.5 16.5h0"/>') },
  { id: "phase", title: "Phase Space", short: "Phase", sub: "Portraits, Poincaré sections, spectra", icon: I('<ellipse cx="12" cy="12" rx="9" ry="5"/><ellipse cx="12" cy="12" rx="5" ry="2.5"/><path d="M12 3v18"/>') },
  { id: "lab", title: "Physics Lab", short: "Lab", sub: "Guided experiments", icon: I('<path d="M9 3h6M10 3v6L4 20h16L14 9V3"/><path d="M7 15h10"/>') },
  { id: "experiments", title: "Experiments", short: "Notebook", sub: "Reproducible experiment notebook", icon: I('<path d="M5 4h11l3 3v13H5z"/><path d="M8 9h8M8 13h8M8 17h5"/>') },
  { id: "gallery", title: "Gallery", short: "Gallery", sub: "Saved artworks with exact configurations", icon: I('<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-8 8"/>') },
  { id: "export", title: "Export Studio", short: "Export", sub: "GIF, MP4, WebM, PNG, SVG, CSV, JSON", icon: I('<path d="M12 3v12M7 8l5-5 5 5M5 21h14"/>') },
  { id: "challenges", title: "Challenges", short: "Challenges", sub: "Measurable experiments with feedback", icon: I('<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/>') },
  { id: "academy", title: "Academy", short: "Academy", sub: "Guided lessons and documentation", icon: I('<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c3 2 9 2 12 0v-5"/>') },
  { id: "swarm", title: "Live Swarm", short: "Swarm", sub: "Thousands of pendulums at once", icon: I('<path d="M12 3 7 9M12 3v7M12 3l5 6M12 3l8 3M12 3 4 6"/><path d="M4 14h0M8 13h0M12 15h0M16 13h0M20 14h0M6 18h0M10 19h0M14 19h0M18 18h0" stroke-width="2.6"/>') },
];

// The rail groups the views by purpose; ids, hash routes and number keys are unchanged.
const GROUPS = [
  ["Explore", ["playground", "butterfly", "swarm", "fractal", "phase", "lab"]],
  ["Create", ["studio", "gallery", "export"]],
  ["Learn and keep", ["experiments", "challenges", "academy"]],
];
const PHONE_TABS = ["playground", "butterfly", "fractal", "lab"];

let current = null, cleanup = null;

async function show(id) {
  const v = VIEWS.find((x) => x.id === id) || VIEWS[0];
  if (cleanup) { try { cleanup(); } catch (e) { console.error(e); } cleanup = null; }
  const root = $("#view");
  root.innerHTML = "";
  root.className = "view";
  $("#view-title").textContent = v.title;
  $("#view-subtitle").textContent = v.sub;
  $("#topbar-extra").innerHTML = "";
  setFocusMode(false);
  document.querySelectorAll(".nav-item").forEach((b) => { if (b.dataset.id !== v.id) b.removeAttribute("aria-current"); else b.setAttribute("aria-current", "page"); });
  current = v.id;
  try {
    const mod = await import(`./views/${v.id}.js`);
    if (current !== v.id) return;
    cleanup = mod.mount(root) || null;
  } catch (e) {
    console.error(e);
    root.append(h("div", { class: "note err" }, `Failed to load ${v.title}: ${e.message}`));
  }
  document.title = `${v.title} · Double Pendulum Simulator`;
}

export function navigate(id) {
  if (location.hash !== `#/${id}`) location.hash = `#/${id}`;
  else show(id);
}

function route() {
  const share = decodeShare(location.hash);
  if (share) {
    setConfig(share.config, { silent: true });
    if (share.visual) setVisual(share.visual);
    toast("Loaded shared experiment", "ok");
    history.replaceState(null, "", "#/playground");
    requestSimulation(0);
    return show("playground");
  }
  const m = /^#\/([a-z]+)/.exec(location.hash);
  show(m ? m[1] : "playground");
}

function navButton(id) {
  const i = VIEWS.findIndex((v) => v.id === id), v = VIEWS[i];
  const b = h("button", { class: "nav-item", type: "button", "data-id": v.id, "aria-label": v.title, "aria-current": current === v.id ? "page" : null, "aria-keyshortcuts": i < 9 ? String(i + 1) : null },
    h("span", { html: v.icon }), h("span", { class: "nav-label" }, v.short));
  b.addEventListener("click", () => navigate(v.id));
  return b;
}

function buildNav() {
  const list = $("#nav-list");
  for (const [name, ids] of GROUPS) {
    list.append(h("li", { class: "nav-group" }, h("ul", { "aria-label": name },
      ...ids.map((id) => h("li", { class: PHONE_TABS.includes(id) ? "primary-tab" : "" }, navButton(id))))));
  }
  const moreBtn = h("button", { class: "nav-item", type: "button", "aria-haspopup": "dialog" }, h("span", { html: ICONS.menu }), h("span", { class: "nav-label" }, "More"));
  moreBtn.addEventListener("click", openSheet);
  list.append(h("li", { class: "nav-more" }, moreBtn));
  $("#btn-appearance").innerHTML = ICONS.appearance;
  $("#btn-appearance").addEventListener("click", openAppearance);
  $("#btn-palette").addEventListener("click", openPalette);
  $("#btn-help").addEventListener("click", showHelp);
  $("#btn-exit-focus").addEventListener("click", () => setFocusMode(false));
  document.addEventListener("dps:focus", () => setFocusMode(true));
}

/** Phone menu: every view, by group. */
function openSheet() {
  const sheet = h("div", { class: "sheet", role: "dialog", "aria-modal": "true", "aria-label": "All views" });
  const ov = h("div", { class: "overlay" }, sheet);
  const close = () => { ov.remove(); document.removeEventListener("keydown", esc, true); };
  const esc = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  for (const [name, ids] of GROUPS) sheet.append(h("h2", {}, name), h("div", { class: "grid" }, ...ids.map(navButton)));
  ov.addEventListener("click", (e) => { if (e.target === ov || e.target.closest(".nav-item")) close(); });
  document.addEventListener("keydown", esc, true);
  document.body.append(ov);
  sheet.querySelector("button").focus();
}

function openAppearance() {
  const accents = h("div", { class: "accents", role: "group", "aria-label": "Accent colour" });
  for (const [id, label] of ACCENTS) {
    // The swatch resolves its own accent token through the same selectors.
    const b = h("button", { type: "button", "aria-pressed": String(accent() === id) }, h("i", { "data-accent": id, "data-theme": document.documentElement.dataset.theme }), label);
    b.addEventListener("click", () => { setAccent(id); [...accents.children].forEach((x) => x.setAttribute("aria-pressed", String(x === b))); });
    accents.append(b);
  }
  const themes = seg(THEMES, themeMode(), (m) => { setTheme(m); accents.querySelectorAll("i").forEach((i) => { i.dataset.theme = document.documentElement.dataset.theme; }); });
  themes.classList.add("wide"); themes.setAttribute("aria-label", "Theme");
  popover($("#btn-appearance"), h("div", { class: "stack" },
    h("div", { class: "eyebrow" }, "Theme"), themes, h("div", { class: "eyebrow" }, "Accent"), accents,
    check("Reduce motion (no particles, blur or flashes)", reducedMotion(), setReducedMotion)), "Appearance");
}

function toggleMotion() {
  setReducedMotion(!reducedMotion());
  toast(reducedMotion() ? "Reduced motion on: particles, motion blur and flashes disabled" : "Reduced motion off");
}

function setFocusMode(on) {
  $("#app").classList.toggle("focus", on);
  if (on) $("#btn-exit-focus").focus({ preventScroll: true });
}

// ---------------- screensaver
let saverTimer = null;
function toggleSaver() {
  const app = $("#app");
  const on = !app.classList.contains("screensaver");
  app.classList.toggle("screensaver", on);
  clearInterval(saverTimer);
  if (on) {
    if (current !== "playground") navigate("playground");
    setVisual({ hud: false, trail: state.visual.trail === "lineart" ? "fade" : state.visual.trail });
    setPlaying(true);
    document.documentElement.requestFullscreen?.().catch(() => {});
    // Cycle through single-pendulum presets (no hardcoded ids: presets are data).
    const art = state.presets.filter((p) => ["playground", "studio"].includes(p.mode) && !p.config.physical.damping1 && !p.config.physical.drive_amplitude);
    let k = 0;
    saverTimer = setInterval(() => { if (art.length) { applyPreset(art[k++ % art.length]); setPlaying(true); } }, 25000);
    toast("Screensaver — press Esc to exit");
  } else {
    setVisual({ hud: true });
    if (document.fullscreenElement) document.exitFullscreen();
  }
}

// ---------------- command palette
function commands() {
  const cmds = [
    ...VIEWS.map((v) => ({ label: `Go to ${v.title}`, grp: "Navigate", run: () => navigate(v.id) })),
    { label: "Play / pause", grp: "Playback", run: togglePlay },
    { label: "Reset to t = 0", grp: "Playback", run: () => { setPlaying(false); jumpTo(0); } },
    { label: "Slow motion (0.25×)", grp: "Playback", run: () => { clock.speed = 0.25; toast("Playback 0.25×"); } },
    { label: "Normal speed (1×)", grp: "Playback", run: () => { clock.speed = 1; toast("Playback 1×"); } },
    { label: "Toggle reverse playback (recorded states)", grp: "Playback", run: () => { clock.reverse = !clock.reverse; } },
    { label: "Toggle loop", grp: "Playback", run: () => { clock.loop = !clock.loop; toast(`Loop ${clock.loop ? "on" : "off"}`); } },
    { label: "Screenshot", grp: "Capture", run: () => bus.emit("cmd:screenshot") },
    { label: "Bookmark current time", grp: "Capture", run: () => bus.emit("cmd:bookmark") },
    { label: "Export simulation data (CSV)", grp: "Capture", run: () => bus.emit("cmd:csv") },
    { label: "Quick capture: 6 s GIF", grp: "Capture", run: () => { navigate("export"); setTimeout(() => bus.emit("cmd:quickgif"), 400); } },
    { label: "Fullscreen stage", grp: "View", run: () => bus.emit("cmd:fullscreen") },
    { label: "Focus mode", grp: "View", run: () => setFocusMode(true) },
    ...THEMES.map(([id, l]) => ({ label: `Theme: ${l}`, grp: "View", run: () => setTheme(id) })),
    ...ACCENTS.map(([id, l]) => ({ label: `Accent: ${l}`, grp: "View", run: () => setAccent(id) })),
    { label: "Toggle reduced motion", grp: "View", run: toggleMotion },
    { label: "Toggle 3D presentation", grp: "View", run: () => setVisual({ render3d: !state.visual.render3d }) },
    { label: "Chaos screensaver", grp: "View", run: toggleSaver },
    { label: "Take the guided tour", grp: "Help", run: startTour },
    { label: "Keyboard shortcuts", grp: "Help", run: showHelp },
    ...state.presets.map((p) => ({ label: `Preset: ${p.title}`, grp: "Presets", run: () => { applyPreset(p); if (current !== "playground") navigate("playground"); } })),
  ];
  return cmds;
}

function openPalette() {
  const input = h("input", { type: "search", placeholder: "Type a command, view or preset…", "aria-label": "Command" });
  const list = h("ul", { role: "listbox" });
  const box = h("div", { class: "palette" }, input, list);
  const m = modal(box, { label: "Search commands" });
  m.box.classList.remove("modal");
  m.box.style.background = "none"; m.box.style.border = "0"; m.box.style.boxShadow = "none"; m.box.style.padding = "0"; m.box.style.width = "auto"; m.box.style.outline = "none";
  const all = commands();
  let sel = 0, shown = all;
  const render = () => {
    const q = input.value.toLowerCase().trim();
    shown = q ? all.filter((c) => q.split(/\s+/).every((w) => c.label.toLowerCase().includes(w) || c.grp.toLowerCase().includes(w))) : all;
    sel = Math.min(sel, Math.max(0, shown.length - 1));
    list.innerHTML = "";
    shown.slice(0, 60).forEach((c, i) => {
      const li = h("li", { role: "option", "aria-selected": String(i === sel) }, c.label, h("span", { class: "grp" }, c.grp));
      li.addEventListener("mousedown", (e) => { e.preventDefault(); m.close(); c.run(); });
      list.append(li);
    });
  };
  input.addEventListener("input", () => { sel = 0; render(); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { sel = Math.min(shown.length - 1, sel + 1); render(); e.preventDefault(); }
    if (e.key === "ArrowUp") { sel = Math.max(0, sel - 1); render(); e.preventDefault(); }
    if (e.key === "Enter" && shown[sel]) { m.close(); shown[sel].run(); }
  });
  render();
  setTimeout(() => input.focus(), 10);
}

function showHelp() {
  const rows = [["Space", "Play / pause"], ["← / →", "Step one sample (Shift: 1 s)"], ["R", "Reset to t = 0"], ["[ / ]", "Slower / faster playback"],
    ["V", "Toggle reverse playback"], ["B", "Bookmark this moment"], ["S", "Screenshot"], ["F", "Fullscreen stage"], ["Z", "Focus mode: only the stage"], ["T", "Toggle light / dark theme"],
    ["1–9", "Switch view"], ["⌘K / Ctrl+K", "Command palette"], ["Esc", "Close dialogs / exit screensaver"], ["?", "This help"]];
  const m = modal(h("div", {}, h("div", { class: "row-between" }, h("h3", {}, "Keyboard shortcuts"), h("button", { class: "btn sm", type: "button", onclick: () => { m.close(); startTour(); } }, "Take the tour")),
    h("table", { class: "data" }, ...rows.map(([k, d]) => h("tr", {}, h("td", {}, h("kbd", {}, k)), h("td", {}, d)))),
    h("p", { class: "faint" }, "On the Playground stage: scroll to zoom, drag empty space to pan, double-click to reset the view. Grab a mass at any time and let go to throw it; hold still before letting go to release it at rest. Shift-drag moves only the lower arm.")));
}

const SPEEDS = [0.1, 0.25, 0.5, 1, 2, 4];
function keys(e) {
  const tag = (e.target.tagName || "").toLowerCase();
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openPalette(); return; }
  if (e.key === "Escape" && $("#app").classList.contains("screensaver")) { toggleSaver(); return; }
  if (e.key === "Escape" && $("#app").classList.contains("focus")) { setFocusMode(false); return; }
  if (["input", "textarea", "select"].includes(tag) || e.metaKey || e.ctrlKey || e.altKey) return;
  if (document.querySelector(".overlay")) return;
  const k = e.key;
  if (k === " ") {
    // Space activates a focused button; anywhere else it plays or pauses.
    if (["button", "a", "summary"].includes(tag)) return;
    e.preventDefault(); togglePlay();
  }
  else if (k === "ArrowRight" && tag !== "canvas") { stepFrames(e.shiftKey ? Math.round(1 / (state.sim?.dt || 1)) : 1); e.preventDefault(); }
  else if (k === "ArrowLeft" && tag !== "canvas") { stepFrames(e.shiftKey ? -Math.round(1 / (state.sim?.dt || 1)) : -1); e.preventDefault(); }
  else if (k === "r" || k === "R") { setPlaying(false); jumpTo(0); }
  else if (k === "[" || k === "]") {
    const i = SPEEDS.indexOf(clock.speed);
    clock.speed = SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, (i < 0 ? 3 : i) + (k === "]" ? 1 : -1)))];
    toast(`Playback ${clock.speed}× (physical seconds per second)`);
  }
  else if (k === "v" || k === "V") { clock.reverse = !clock.reverse; toast(clock.reverse ? "Reverse playback of recorded states" : "Forward playback"); }
  else if (k === "b" || k === "B") bus.emit("cmd:bookmark");
  else if (k === "s" || k === "S") bus.emit("cmd:screenshot");
  else if (k === "f" || k === "F") bus.emit("cmd:fullscreen");
  else if (k === "t" || k === "T") toggleTheme();
  else if (k === "z" || k === "Z") setFocusMode(!$("#app").classList.contains("focus"));
  else if (k === "?") showHelp();
  else if (/^[1-9]$/.test(k)) navigate(VIEWS[+k - 1].id);
}

async function boot() {
  installTooltips();
  buildNav();
  document.addEventListener("keydown", keys);
  bus.on("config", () => requestSimulation());
  bus.on("cmd:saver", toggleSaver);
  try {
    const [meta, presets] = await Promise.all([api.get("/api/meta"), api.get("/api/presets")]);
    state.meta = meta;
    state.presets = presets.presets;
  } catch (e) {
    toast(`Could not reach the Double Pendulum Simulator server: ${e.message}`, "err");
  }
  window.addEventListener("hashchange", route);
  const arrived = location.hash; // a shared link or a deep link means they know where they are going
  route();
  if (!arrived || arrived === "#/playground") offerTour();
  const q = new URLSearchParams(location.search);
  if (q.has("autoplay")) bus.on("sim", () => setPlaying(true));
  if (q.has("t")) bus.on("sim", () => jumpTo(+q.get("t")));
  if (q.has("preset")) {
    const p = state.presets.find((x) => x.id === q.get("preset"));
    if (p) applyPreset(p);
  }
}

boot();
