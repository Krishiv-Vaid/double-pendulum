// First-visit tour: six stops, about a minute. It is offered, never forced; it
// moves on by itself, can be paused, and Escape ends it.

import { clock, bus } from "./state.js";
import { setPlaying } from "./sim.js";
import { btn, h } from "./ui.js";

const KEY = "dps.tour";
export const STOPS = [
  { view: "playground", at: ".stage", s: 11, title: "Two arms, one joint", text: "This is a double pendulum. Its rules fit on one line, yet nobody can say where it will be in a minute.", act: () => setPlaying(true) },
  { view: "playground", at: ".stage", s: 13, title: "Grab a mass and throw it", text: "Drag either mass and let go while moving. The new run starts with exactly the speed of your hand." },
  { view: "playground", at: ".notes", s: 9, title: "Why did it do that?", text: "Flips, energy swaps and the moment a twin parts ways, worked out from this very run. Click a note to see it happen." },
  { view: "swarm", at: ".stage", s: 11, title: "Thousands at once", text: "They start within half a degree of each other. Watch them move as one, stretch into a thread, and scatter." },
  { view: "fractal", at: ".map-stage", s: 9, title: "Every pixel is a pendulum", text: "Its colour tells how soon it flips. Click one to watch that pendulum, or scroll to zoom in." },
  { view: "lab", at: ".lab-home", wide: true, s: 7, title: "Ask a real question", text: "Guided experiments run, explain their result, and hand you the data." },
];

const remember = () => { try { localStorage.setItem(KEY, "done"); } catch {} };
let active = null;

/** Offer the tour once, in a corner, to someone who has never been here. */
export function offerTour() {
  try { if (localStorage.getItem(KEY)) return; } catch { return; }
  const close = () => { remember(); card.remove(); };
  const card = h("div", { class: "tour-card offer", role: "region", "aria-label": "Tour" }, h("b", {}, "New here?"), h("p", {}, "See the best of it in about a minute."),
    h("div", { class: "btn-row" }, btn("Take the tour", () => { close(); startTour(); }, { cls: "sm primary" }), btn("No thanks", close, { cls: "sm ghost" })));
  document.body.append(card);
}

export function startTour() {
  if (active) active();
  remember();
  document.querySelector(".tour-card.offer")?.remove();
  let i = -1, left = 0, paused = document.documentElement.classList.contains("reduced-motion"), last = performance.now(), done = false;
  const ring = h("div", { class: "tour-ring", "aria-hidden": "true" }), bar = h("i"), count = h("span", { class: "faint" });
  const title = h("b"), text = h("p", {}), pause = btn("Pause", () => { paused = !paused; label(); }, { cls: "sm ghost" });
  const back = btn("Back", () => go(i - 1), { cls: "sm ghost" }), next = btn("Next", () => go(i + 1), { cls: "sm primary" });
  const card = h("div", { class: "tour-card", role: "dialog", "aria-label": "Guided tour", "aria-live": "polite" }, h("div", { class: "row-between" }, title, count), text,
    h("div", { class: "btn-row" }, back, next, pause, btn("End tour", () => end(), { cls: "sm ghost" })), h("div", { class: "tour-bar" }, bar));
  const label = () => { pause.textContent = paused ? "Resume" : "Pause"; };
  const keys = (e) => { if (e.key === "Escape") { e.stopPropagation(); end(); } };
  function end() {
    if (done) return;
    done = true; active = null; ring.remove(); card.remove(); off(); document.removeEventListener("keydown", keys, true);
  }
  function go(k) {
    if (k < 0) return;
    if (k >= STOPS.length) { end(); location.hash = "#/playground"; return; }
    i = k; const st = STOPS[i];
    left = st.s; last = performance.now();
    if (location.hash !== `#/${st.view}`) location.hash = `#/${st.view}`;
    title.textContent = st.title; text.textContent = st.text; count.textContent = `${i + 1} of ${STOPS.length}`;
    back.disabled = i === 0; next.textContent = i === STOPS.length - 1 ? "Finish" : "Next";
    if (st.act) st.act();
    clock.speed = 1;
    document.querySelector(`#view ${st.at}`)?.scrollIntoView({ block: "nearest" });
  }
  function place() {
    const st = STOPS[i], el = document.querySelector(`#view ${st.at}`), r = el && el.getBoundingClientRect();
    const seen = r && r.width > 0 && r.height > 0;
    ring.style.display = seen ? "" : "none";
    const W = innerWidth, H = innerHeight, c = card.getBoundingClientRect();
    let x = (W - c.width) / 2, y = H - c.height - 24;
    if (seen) {
      const top = Math.max(4, r.top), bottom = Math.min(H - 4, r.bottom);
      Object.assign(ring.style, { left: `${r.left - 3}px`, top: `${top - 3}px`, width: `${r.width + 6}px`, height: `${bottom - top + 6}px` });
      if (W > 860) {
        x = r.left - c.width - 14; y = bottom - c.height; // beside it, so the show stays in view
        if (x < 8 && !st.wide) x = 8;
        if (st.wide) x = r.left + (r.width - c.width) / 2;
      }
    }
    if (W <= 860) y = H - c.height - 76; // above the tab bar
    card.style.transform = `translate(${Math.round(Math.max(8, x))}px, ${Math.round(Math.max(8, y))}px)`;
  }
  const off = bus.on("frame", () => {
    const now = performance.now(), held = paused || card.contains(document.activeElement) && document.activeElement.matches(":focus-visible");
    if (!held) left -= Math.min(0.25, (now - last) / 1000);
    last = now;
    bar.style.width = `${100 * (1 - Math.max(0, left) / STOPS[i].s)}%`;
    place();
    if (left <= 0) go(i + 1);
  });
  document.addEventListener("keydown", keys, true);
  active = end;
  document.body.append(ring, card);
  label(); go(0);
}
