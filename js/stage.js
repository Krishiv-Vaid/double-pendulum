// Stage: a canvas viewport hosting a PendulumRenderer, with HUD, toolbar and
// pointer interaction (zoom, pan, orbit, grab and throw).

import { download } from "./api.js";
import { PendulumRenderer } from "./renderer.js";
import { bus, clock, state } from "./state.js";
import { reach, releaseVelocity } from "./throw.js";
import { ICONS, btn, h, toast } from "./ui.js";

export class Stage {
  constructor(container, { hud = true, toolbar = true, draggable = false, onGrab, onDrag, onRelease, extraTools = [] } = {}) {
    this.canvas = h("canvas", { "aria-label": "Pendulum animation", role: "img" });
    this.hud = h("div", { class: "hud", "aria-live": "off" });
    this.loading = h("div", { class: "loading hidden", role: "status" }, h("div", { class: "spinner" }), h("div", { class: "msg" }, "Integrating…"));
    this.badge = h("div", { class: "badge-bl" });
    const tools = h("div", { class: "toolbar hide-in-saver" },
      ...extraTools,
      toolbar ? btn("", () => this.screenshot(), { cls: "sm icon", tip: "Screenshot (S)", icon: ICONS.camera }) : null,
      toolbar ? btn("", () => this.fullscreen(), { cls: "sm icon", tip: "Fullscreen (F)", icon: ICONS.full }) : null);
    this.el = h("div", { class: "stage" }, this.canvas, hud ? this.hud : null, tools, this.badge, this.loading);
    container.append(this.el);
    this.r = new PendulumRenderer(this.canvas);
    this.r.reducedMotion = document.documentElement.classList.contains("reduced-motion");
    this.r.setVisual(state.visual);
    this.draggable = draggable;
    Object.assign(this, { onGrab, onDrag, onRelease });
    this.hud.style.display = state.visual.hud && hud ? "" : "none";
    this.unsubs = [
      bus.on("visual", (v) => { this.r.setVisual(v); this.hud.style.display = v.hud && hud ? "" : "none"; }),
      bus.on("motion", (rm) => { this.r.reducedMotion = rm; }),
    ];
    this.bindPointer();
  }

  setLoading(on, msg = "Integrating…") {
    this.loading.classList.toggle("hidden", !on);
    this.loading.querySelector(".msg").textContent = msg;
  }

  bindPointer() {
    const c = this.canvas;
    let drag = null;
    const at = (e) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const grabbable = () => this.draggable && !state.visual.render3d;
    c.addEventListener("pointerdown", (e) => {
      const hit = grabbable() ? this.r.hitTest(...at(e), e.pointerType === "touch" ? 34 : 22) : null;
      c.setPointerCapture(e.pointerId);
      drag = { hit, x: e.clientX, y: e.clientY, pan: { ...this.r.pan }, yaw: this.r.yaw, pitch: this.r.pitch, samples: [] };
      if (hit) {
        const s = this.r.bodies[0].s, i = Math.floor(Math.max(0, Math.min(s.n - 1, (this.lastT || 0) / s.dt)));
        this.r.override = { th1: s.th1[i], th2: s.th2[i] };
        this.onGrab && this.onGrab();
        c.style.cursor = "grabbing";
      }
    });
    c.addEventListener("pointermove", (e) => {
      if (!drag) {
        if (grabbable()) c.style.cursor = this.r.hitTest(...at(e)) ? "grab" : "default";
        return;
      }
      if (drag.hit) {
        // Browsers merge fast moves into one event; the merged points carry the real timing.
        const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
        for (const q of evs.length ? evs : [e]) {
          this.r.override = reach(this.r.bodies[0].s.p, this.r.override, drag.hit, ...this.r.toWorld(...at(q)), e.shiftKey);
          drag.samples.push({ t: q.timeStamp, ...this.r.override });
        }
        if (drag.samples.length > 400) drag.samples.splice(0, 200);
        this.onDrag && this.onDrag(this.r.override, releaseVelocity(drag.samples, e.timeStamp, clock.speed));
      } else if (state.visual.render3d) {
        this.r.yaw = drag.yaw + (e.clientX - drag.x) * 0.008;
        this.r.pitch = Math.max(-0.2, Math.min(1.3, drag.pitch + (e.clientY - drag.y) * 0.006));
      } else {
        this.r.pan = { x: drag.pan.x + (e.clientX - drag.x), y: drag.pan.y + (e.clientY - drag.y) };
      }
      this.redraw && this.redraw();
    });
    const end = (e) => {
      if (drag && drag.hit && this.r.override) {
        if (e.type === "pointercancel") this.r.override = null;
        this.onRelease && this.onRelease(this.r.override, releaseVelocity(drag.samples, e.timeStamp, clock.speed), drag.samples.length > 0);
      }
      drag = null;
      c.style.cursor = "default";
    };
    c.addEventListener("pointerup", end);
    c.addEventListener("pointercancel", end);
    c.addEventListener("wheel", (e) => {
      e.preventDefault();
      const z = Math.max(0.2, Math.min(8, (state.visual.zoom || 1) * (e.deltaY > 0 ? 0.9 : 1.1)));
      state.visual.zoom = z;
      this.r.setVisual(state.visual);
      this.redraw && this.redraw();
    }, { passive: false });
    c.addEventListener("dblclick", () => { this.r.resetView(); state.visual.zoom = 1; this.r.setVisual(state.visual); this.redraw && this.redraw(); });
  }

  draw(t, dtWall) { this.lastT = t; this.r.draw(t, dtWall); }

  screenshot(name = "pendulum-sim") {
    this.canvas.toBlob((b) => { download(b, `${name}-${Date.now()}.png`); toast("Screenshot saved", "ok"); }, "image/png");
  }

  fullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else this.el.requestFullscreen?.().catch(() => toast("Fullscreen not available", "err"));
  }

  destroy() { this.unsubs.forEach((u) => u()); }
}
