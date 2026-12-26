// Theme (light / dark / system), accent and reduced motion. index.html applies
// the saved choice before first paint; this module changes it afterwards.

import { resetTokens, token } from "./palettes.js";
import { bus, state } from "./state.js";

export const THEMES = [["light", "Light"], ["dark", "Dark"], ["system", "System"]];
export const ACCENTS = [["lavender", "Lavender"], ["blue", "Sky"], ["green", "Green"], ["coral", "Coral"], ["mono", "Mono"]];

const root = document.documentElement;
const systemLight = matchMedia("(prefers-color-scheme: light)");
const read = (k, def, allowed) => {
  let v = null;
  try { v = localStorage.getItem(k); } catch {}
  return allowed.some(([id]) => id === v) ? v : def;
};
const write = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

export const themeMode = () => read("dps.theme", "dark", THEMES);
export const accent = () => read("dps.accent", "lavender", ACCENTS);
export const reducedMotion = () => root.classList.contains("reduced-motion");

function apply() {
  const mode = themeMode();
  root.dataset.theme = mode === "system" ? (systemLight.matches ? "light" : "dark") : mode;
  root.dataset.accent = accent();
  resetTokens();
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", token("bg"));
  bus.emit("theme", root.dataset.theme);
  bus.emit("visual", state.visual, {});
  if (state.sim) bus.emit("sim", state.sim, { recolour: true });
}

export function setTheme(mode) { write("dps.theme", mode); apply(); }
export function setAccent(name) { write("dps.accent", name); apply(); }
export function toggleTheme() { setTheme(root.dataset.theme === "light" ? "dark" : "light"); }
export function setReducedMotion(on) {
  root.classList.toggle("reduced-motion", on);
  write("dps.reducedMotion", on ? "1" : "0");
  bus.emit("motion", on);
}

systemLight.addEventListener("change", () => { if (themeMode() === "system") apply(); });
