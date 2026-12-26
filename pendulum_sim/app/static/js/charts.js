// Canvas charts that read their colours and type from the design tokens.
//
// Each chart paints its data once into an offscreen layer; moving the time
// cursor or the pointer only copies that layer and draws the overlay, so charts
// stay cheap while a simulation plays.

import { DASHES, colormapLUT, nanRGB, token } from "./palettes.js";
import { fitCanvas, fmtSig, h } from "./ui.js";

const TAU = Math.PI * 2;
export const font = (size = 11, weight = "") => `${weight} ${size}px ${token("font")}`;
export const mono = (size = 10.5) => `${size}px ${token("mono")}`;

function niceTicks(lo, hi, n = 5) {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [];
  if (hi === lo) { hi = lo + 1; lo = lo - 1; }
  const span = hi - lo, step0 = span / n;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const err = step0 / mag;
  const step = (err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1) * mag;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

const SUP = { "-": "⁻", 0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹" };
const pow10 = (e) => `10${[...String(Math.round(e))].map((c) => SUP[c]).join("")}`;
function sci(v) {
  const e = Math.floor(Math.log10(Math.abs(v)) + 1e-9), m = Number((v / 10 ** e).toPrecision(2));
  return m === 1 ? pow10(e) : m === -1 ? `−${pow10(e)}` : `${m}×${pow10(e)}`.replace("-", "−");
}
function tickLabel(v, log, step) {
  if (log) return pow10(v);
  if (v === 0) return "0";
  const a = Math.abs(v);
  let s;
  if (step && a < 1e5 && step >= 1e-4) s = v.toFixed(Math.max(0, Math.min(6, Math.ceil(-Math.log10(step) - 1e-9))));
  else if (a < 1e-2 || a >= 1e4) return sci(v);
  else s = String(Number(v.toPrecision(4)));
  return s.replace("-", "−");
}
const stepOf = (t) => (t.length > 1 ? t[1] - t[0] : 0);

class Base {
  constructor(container, opts = {}) {
    this.opts = opts;
    this.el = h("div", { class: `chart ${opts.cls || ""}` });
    this.canvas = h("canvas", { role: "img", "aria-label": opts.title || opts.ylabel || "chart" });
    this.tip = h("div", { class: "tip" });
    this.stateBox = h("div", { class: "state", role: "status" });
    this.el.append(this.canvas, this.stateBox, this.tip);
    container.append(this.el);
    this.ctx = this.canvas.getContext("2d");
    this.layer = document.createElement("canvas");
    this.ro = new ResizeObserver(() => this.draw());
    this.ro.observe(this.el);
  }
  /** Size both canvases and point drawing at the cached layer. */
  begin() {
    const [w, hh, dpr] = fitCanvas(this.canvas, 2, this.exportScale);
    this.dpr = dpr;
    if (this.layer.width !== this.canvas.width || this.layer.height !== this.canvas.height) { this.layer.width = this.canvas.width; this.layer.height = this.canvas.height; }
    const ctx = this.layer.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, hh);
    ctx.globalAlpha = 1; ctx.setLineDash([]);
    this.w = w; this.h = hh;
    return [ctx, w, hh];
  }
  /** Copy the layer to the screen, then draw whatever moves. */
  present() {
    const c = this.ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.canvas.width, this.canvas.height);
    c.drawImage(this.layer, 0, 0);
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.overlay && this.overlay(c);
  }
  /** Message over an empty chart; null clears it. Never draws fake axes. */
  message(text) { this.note = text; this.draw(); }
  showState(empty) {
    const text = empty ? this.note || this.opts.empty || "No data yet" : "";
    if (this.stateBox.textContent !== text) this.stateBox.textContent = text;
    this.stateBox.style.display = text ? "" : "none";
  }
  title(ctx, x, y = 4) {
    if (!this.opts.title) return;
    ctx.fillStyle = token("text"); ctx.font = font(12, 600); ctx.textAlign = "left"; ctx.textBaseline = "top";
    ctx.fillText(this.opts.title, x, y);
  }
  axisLabels(ctx, L, T, pw, ph, bottom) {
    const o = this.opts;
    ctx.fillStyle = token("text-2"); ctx.font = font(11); ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
    if (o.xlabel) ctx.fillText(o.xlabel, L + pw / 2, bottom);
    if (o.ylabel) { ctx.save(); ctx.translate(12, T + ph / 2); ctx.rotate(-Math.PI / 2); ctx.fillText(o.ylabel, 0, 0); ctx.restore(); }
  }
  placeTip(x, y) {
    this.tip.style.display = "block";
    const tw = this.tip.offsetWidth, th = this.tip.offsetHeight;
    this.tip.style.left = `${x + 14 + tw > this.w ? Math.max(0, x - tw - 14) : x + 14}px`;
    this.tip.style.top = `${Math.max(0, Math.min(this.h - th, y - th / 2))}px`;
  }
  /** The chart as a separate canvas at `scale` pixels per CSS pixel, without cursors or hover. */
  snapshot(scale = 2) {
    this.exportScale = scale;
    this.draw();
    const c = document.createElement("canvas");
    c.width = this.layer.width; c.height = this.layer.height;
    c.getContext("2d").drawImage(this.layer, 0, 0);
    this.exportScale = 0;
    this.draw();
    return c;
  }
  hideTip() { this.tip.style.display = "none"; }
  destroy() { this.ro.disconnect(); this.el.remove(); }
}

const row = (color, dash, label, value) => h("div", { class: "tr" },
  h("span", { class: "key", style: { borderTopColor: color, borderTopStyle: dash && dash.length ? "dashed" : "solid" } }), h("span", {}, label), h("span", { class: "tv" }, value));

/** Line chart. series: [{x, y, color, width, dash, label, alpha, points}] */
export class LineChart extends Base {
  constructor(container, opts = {}) {
    super(container, opts);
    this.series = [];
    this.cursor = null;
    this.markers = [];
    this.hlines = [];
    this.hoverX = null;
    const c = this.canvas;
    c.addEventListener("pointermove", (e) => this.hover(e));
    c.addEventListener("pointerdown", (e) => this.hover(e));
    const leave = () => { this.hoverX = null; this.hideTip(); this.present(); };
    c.addEventListener("pointerleave", leave);
    c.addEventListener("pointercancel", leave);
    if (opts.onClick) c.style.cursor = "pointer";
    c.addEventListener("click", (e) => {
      if (!this.opts.onClick || !this.map) return;
      this.opts.onClick(this.map.invX(e.clientX - c.getBoundingClientRect().left));
    });
  }
  set(series, extra = {}) { this.series = series; this.note = null; Object.assign(this.opts, extra); this.draw(); }
  setCursor(x) { if (x === this.cursor) return; this.cursor = x; if (this.map) this.present(); }
  setMarkers(m) { this.markers = m; this.draw(); }
  setHLines(l) { this.hlines = l; this.draw(); }

  bounds() {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const s of this.series) {
      const n = s.y.length;
      for (let i = 0; i < n; i++) {
        const x = s.x[i], y = s.y[i];
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
    if (!Number.isFinite(x0)) return null;
    for (const l of this.hlines) { y0 = Math.min(y0, l.y); y1 = Math.max(y1, l.y); }
    if (this.opts.xrange) [x0, x1] = this.opts.xrange;
    if (this.opts.yrange) [y0, y1] = this.opts.yrange;
    if (this.opts.symmetric) { const m = Math.max(Math.abs(y0), Math.abs(y1)); y0 = -m; y1 = m; }
    if (y1 === y0) { y0 -= 1; y1 += 1; }
    const pad = (y1 - y0) * 0.06;
    return [x0, x1, this.opts.yrange ? y0 : y0 - pad, this.opts.yrange ? y1 : y1 + pad];
  }

  draw() {
    const [ctx, w, hh] = this.begin();
    const o = this.opts, b = this.bounds();
    this.showState(!b);
    this.title(ctx, 8);
    if (!b) { this.map = null; this.present(); return; }
    const [x0, x1, y0, y1] = b;

    let yt = niceTicks(y0, y1, hh < 190 ? 3 : 5);
    if (o.logY) { yt = []; const st = Math.max(1, Math.ceil((y1 - y0) / (hh < 190 ? 3 : 6))); for (let v = Math.ceil(y0); v <= y1; v += st) yt.push(v); }
    // One shared power of ten for tiny values keeps the axis readable (ΔE ~ 1e-10).
    // A nearly constant curve (total energy) is labelled as an offset from its middle tick.
    const off = !o.logY && y1 - y0 < 1e-3 * Math.abs(y0) && yt.length ? yt[yt.length >> 1] : 0;
    const ymax = Math.max(Math.abs(y0 - off), Math.abs(y1 - off));
    const ye = !o.logY && (ymax < 1e-2 || ymax >= 1e5) ? Math.floor(Math.log10(ymax)) : 0;
    const ys = stepOf(yt) / 10 ** ye;
    const ylabels = yt.map((v) => tickLabel((v - off) / 10 ** ye, o.logY, ys));
    ctx.font = mono();
    const L = Math.max(30, ...ylabels.map((s) => ctx.measureText(s).width + 12)) + (o.ylabel ? 18 : 0);
    const labeled = this.series.filter((s) => s.label);
    const legend = labeled.length > 1 || (labeled.length === 1 && o.legend !== false) ? this.layoutLegend(ctx, labeled, w) : [];
    const rows = legend.length ? legend[legend.length - 1].row + 1 : 0;
    const R = 12, T = (o.title ? 24 : 8) + rows * 16 + (ye ? 12 : 0), B = o.xlabel ? 36 : 22;
    const pw = w - L - R, ph = hh - T - B;
    const sx = (x) => L + ((x - x0) / (x1 - x0 || 1)) * pw, sy = (y) => hh - B - ((y - y0) / (y1 - y0 || 1)) * ph;
    this.map = { invX: (px) => x0 + ((px - L) / pw) * (x1 - x0), sx, sy, L, R, T, B, ye };

    ctx.strokeStyle = token("grid"); ctx.lineWidth = 1; ctx.fillStyle = token("text-3");
    ctx.font = mono(); ctx.textAlign = "right"; ctx.textBaseline = "middle";
    ctx.beginPath();
    yt.forEach((v, i) => { const y = Math.round(sy(v)) + 0.5; ctx.moveTo(L, y); ctx.lineTo(w - R, y); ctx.fillText(ylabels[i], L - 6, y); });
    ctx.stroke();
    if (ye) { ctx.textAlign = "left"; ctx.fillText(`×${pow10(ye)}${off ? `, relative to ${Number(off.toPrecision(7))}` : ""}`, 8, T - 9); }
    ctx.textAlign = "center"; ctx.textBaseline = "top";
    const xt = niceTicks(x0, x1, Math.max(2, Math.floor(pw / 80))), xs = stepOf(xt);
    for (const v of xt) ctx.fillText(tickLabel(v, false, xs), sx(v), hh - B + 6);
    ctx.strokeStyle = token("border-strong"); ctx.beginPath(); ctx.moveTo(L, hh - B + 0.5); ctx.lineTo(w - R, hh - B + 0.5); ctx.stroke();
    this.axisLabels(ctx, L, T, pw, ph, hh - 5);

    for (const l of this.hlines) {
      ctx.save(); ctx.setLineDash([5, 4]); ctx.strokeStyle = l.color || token("fg-3"); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(L, sy(l.y)); ctx.lineTo(w - R, sy(l.y)); ctx.stroke();
      if (l.label) { ctx.fillStyle = token("text-2"); ctx.textAlign = l.left ? "left" : "right"; ctx.textBaseline = l.left ? "top" : "bottom"; ctx.font = font(10.5); ctx.fillText(l.label, l.left ? L + 4 : w - R - 2, sy(l.y) + (l.left ? 4 : -3)); }
      ctx.restore();
    }

    ctx.save();
    ctx.beginPath(); ctx.rect(L, T - 2, pw, ph + 4); ctx.clip();
    ctx.lineJoin = "round"; ctx.lineCap = "butt";
    for (const s of this.series) this.stroke(ctx, s, sx, sy, Math.max(200, pw * 2));
    ctx.restore();
    ctx.globalAlpha = 1; ctx.setLineDash([]);

    for (const it of legend) {
      const y = (o.title ? 24 : 6) + it.row * 16 + 6;
      ctx.save(); ctx.strokeStyle = it.s.color; ctx.lineWidth = 2; ctx.setLineDash(this.dashOf(it.s).map((d) => d * 0.7));
      ctx.beginPath(); ctx.moveTo(it.x, y); ctx.lineTo(it.x + 16, y); ctx.stroke(); ctx.restore();
      ctx.fillStyle = token("text-2"); ctx.font = font(11); ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillText(it.s.label, it.x + 21, y + 0.5);
    }
    let lastX = -1e9;
    for (const m of this.markers) {
      const x = sx(m.x);
      if (x < L || x > w - R) continue;
      ctx.strokeStyle = m.color || token("fg-3"); ctx.setLineDash([3, 3]); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, T); ctx.lineTo(x, hh - B); ctx.stroke(); ctx.setLineDash([]);
      if (m.label && x - lastX > 60) {
        ctx.font = font(10.5); const right = x + ctx.measureText(m.label).width + 6 > w - R;
        ctx.fillStyle = token("text-2"); ctx.textAlign = right ? "right" : "left"; ctx.textBaseline = "top"; ctx.fillText(m.label, x + (right ? -4 : 4), T + 1); lastX = x;
      }
    }
    this.present();
  }

  dashOf(s) {
    if (s.dash) return s.dash;
    const lab = this.series.filter((x) => x.label);
    return lab.length > 1 && s.label ? DASHES[lab.indexOf(s) % DASHES.length] : [];
  }
  layoutLegend(ctx, labeled, w) {
    ctx.font = font(11);
    let x = 8, r = 0;
    return labeled.slice(0, 8).map((s) => {
      const tw = ctx.measureText(s.label).width + 21;
      if (x > 8 && x + tw > w - 8) { x = 8; r++; }
      const it = { s, x, row: r };
      x += tw + 16;
      return it;
    });
  }
  stroke(ctx, s, sx, sy, budget) {
    const n = s.y.length;
    if (!n) return;
    ctx.strokeStyle = s.color || token("accent");
    ctx.globalAlpha = s.alpha ?? 1;
    ctx.lineWidth = s.width || 1.75;
    ctx.setLineDash(this.dashOf(s));
    ctx.beginPath();
    const step = Math.max(1, Math.floor(n / budget));
    let pen = false;
    for (let i = 0; i < n; i += step) {
      if (step > 1 && !s.noMinMax) {
        // min/max decimation keeps spikes visible (important for energy errors)
        let lo = Infinity, hi = -Infinity;
        for (let j = i; j < Math.min(n, i + step); j++) { const v = s.y[j]; if (Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } }
        if (!Number.isFinite(lo)) { pen = false; continue; }
        const x = sx(s.x[i]);
        if (pen) ctx.lineTo(x, sy(lo)); else ctx.moveTo(x, sy(lo));
        ctx.lineTo(x, sy(hi)); pen = true;
      } else {
        const v = s.y[i];
        if (!Number.isFinite(v) || !Number.isFinite(s.x[i])) { pen = false; continue; }
        const x = sx(s.x[i]), y = sy(v);
        if (pen) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        pen = true;
      }
    }
    ctx.stroke();
    if (s.points) {
      ctx.fillStyle = ctx.strokeStyle; ctx.setLineDash([]);
      for (let i = 0; i < n; i++) if (Number.isFinite(s.y[i])) { ctx.beginPath(); ctx.arc(sx(s.x[i]), sy(s.y[i]), 3.5, 0, TAU); ctx.fill(); }
    }
  }

  overlay(ctx) {
    if (!this.map) return;
    const { sx, sy, L, R, T, B } = this.map;
    const line = (x, color, a) => { if (x < L - 1 || x > this.w - R + 1) return; ctx.globalAlpha = a; ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x, T); ctx.lineTo(x, this.h - B); ctx.stroke(); ctx.globalAlpha = 1; };
    if (this.cursor !== null && this.cursor !== undefined) line(sx(this.cursor), token("accent"), 0.9);
    if (this.hoverX === null) return;
    line(sx(this.hoverX), token("fg-3"), 1);
    for (const p of this.hits || []) {
      const y = sy(p.v);
      if (y < T - 2 || y > this.h - B + 2) continue;
      ctx.beginPath(); ctx.arc(sx(p.x), y, 4, 0, TAU); ctx.fillStyle = p.s.color || token("accent"); ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = token("panel"); ctx.stroke();
    }
  }

  hover(e) {
    if (!this.map) return;
    const r = this.canvas.getBoundingClientRect();
    const px = Math.max(this.map.L, Math.min(this.w - this.map.R, e.clientX - r.left));
    let xv = this.map.invX(px);
    this.hits = [];
    const lab = this.series.filter((s) => s.label);
    for (const s of (lab.length ? lab : this.series.slice(0, 1))) {
      if (!s.x.length) continue;
      let lo = 0, hi = s.x.length - 1;
      const up = s.x[hi] >= s.x[0];
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if ((s.x[m] < xv) === up) lo = m; else hi = m; }
      const k = Math.abs(s.x[lo] - xv) < Math.abs(s.x[hi] - xv) ? lo : hi;
      this.hits.push({ s, x: s.x[k], v: s.y[k] });
    }
    if (this.hits.length) xv = this.hits[0].x;
    this.hoverX = xv;
    this.present();
    this.tip.replaceChildren(h("div", {}, `${this.opts.xname || "t"} `, h("span", { class: "tv" }, fmtSig(xv, 4)), this.opts.xname ? "" : " s"),
      ...this.hits.slice(0, 8).map((p) => row(p.s.color, this.dashOf(p.s), p.s.label || this.opts.ylabel || "value", !Number.isFinite(p.v) ? "—" : this.opts.logY ? sci(10 ** p.v) : fmtSig(p.v, 4))));
    this.placeTip(px, e.clientY - r.top);
  }
}

/** Heatmap of a Float32Array (row-major ny x nx, row 0 = lowest y). */
export class Heatmap extends Base {
  constructor(container, opts = {}) {
    super(container, { ...opts, cls: `map ${opts.cls ?? "xl"}` });
    this.data = null;
    this.overlays = [];
    this.img = document.createElement("canvas");
    this.drag = null;
    const c = this.canvas;
    c.style.cursor = "crosshair";
    c.addEventListener("pointerdown", (e) => {
      if (!this.map) return;
      c.setPointerCapture(e.pointerId);
      this.drag = { x: e.offsetX, y: e.offsetY, x1: e.offsetX, y1: e.offsetY, box: e.shiftKey || this.opts.boxDefault, moved: false };
    });
    c.addEventListener("pointermove", (e) => {
      this.hover(e);
      if (!this.drag) return;
      this.drag.x1 = e.offsetX; this.drag.y1 = e.offsetY;
      if (Math.hypot(this.drag.x1 - this.drag.x, this.drag.y1 - this.drag.y) > 4) this.drag.moved = true;
      this.present();
    });
    c.addEventListener("pointercancel", () => { this.drag = null; this.present(); });
    c.addEventListener("pointerup", (e) => {
      const d = this.drag; this.drag = null;
      if (!d || !this.map) return;
      const a = this.map.inv(d.x, d.y), b = this.map.inv(e.offsetX, e.offsetY);
      if (!d.moved) { if (this.opts.onPick && this.inside(a)) this.opts.onPick(a[0], a[1], this.valueAt(a[0], a[1])); this.present(); return; }
      if (d.box) this.opts.onBox && this.opts.onBox([Math.min(a[0], b[0]), Math.max(a[0], b[0])], [Math.min(a[1], b[1]), Math.max(a[1], b[1])]);
      else this.opts.onPan && this.opts.onPan(a[0] - b[0], a[1] - b[1]);
      this.present();
    });
    c.addEventListener("wheel", (e) => {
      if (!this.opts.onZoom || !this.map) return;
      e.preventDefault();
      const [x, y] = this.map.inv(e.offsetX, e.offsetY);
      this.opts.onZoom(x, y, e.deltaY > 0 ? 1.25 : 0.8);
    }, { passive: false });
    c.addEventListener("pointerleave", () => this.hideTip());
  }
  inside([x, y]) { return x >= this.xr[0] && x <= this.xr[1] && y >= this.yr[0] && y <= this.yr[1]; }

  set(data, nx, ny, xr, yr, opts = {}) {
    Object.assign(this, { data, nx, ny, xr, yr, dx: xr, dy: yr });
    Object.assign(this.opts, opts);
    this.note = null;
    this.paint();
    this.draw();
  }

  /** Look at other axis ranges without new data: the picture moves and scales at once. */
  setView(xr, yr) { this.xr = xr; this.yr = yr; this.draw(); }

  valueAt(x, y) {
    if (!this.data) return NaN;
    const i = Math.floor(((x - this.dx[0]) / (this.dx[1] - this.dx[0])) * this.nx);
    const j = Math.floor(((y - this.dy[0]) / (this.dy[1] - this.dy[0])) * this.ny);
    if (i < 0 || j < 0 || i >= this.nx || j >= this.ny) return NaN;
    return this.data[j * this.nx + i];
  }

  range() {
    const o = this.opts;
    let lo = o.vmin, hi = o.vmax;
    if (lo === undefined || hi === undefined || lo === null || hi === null) {
      const vals = [];
      const st = Math.max(1, Math.floor(this.data.length / 20000));
      for (let i = 0; i < this.data.length; i += st) if (Number.isFinite(this.data[i])) vals.push(o.log ? Math.log10(Math.max(this.data[i], 1e-12)) : this.data[i]);
      vals.sort((a, b) => a - b);
      const q = (p) => vals[Math.min(vals.length - 1, Math.max(0, Math.floor(p * (vals.length - 1))))];
      const clip = o.clip ?? 0.01;
      lo = vals.length ? q(clip) : 0; hi = vals.length ? q(1 - clip) : 1;
      if (hi === lo) hi = lo + 1;
    } else if (o.log) { lo = Math.log10(Math.max(lo, 1e-12)); hi = Math.log10(Math.max(hi, 1e-12)); }
    return [lo, hi];
  }

  paint() {
    if (!this.data) return;
    const { nx, ny } = this;
    this.img.width = nx; this.img.height = ny;
    const ic = this.img.getContext("2d");
    const im = ic.createImageData(nx, ny);
    const L = colormapLUT(this.opts.cmap || "auto");
    const [lo, hi] = this.range();
    this.vr = [lo, hi];
    const nan = this.opts.nanColor || nanRGB();
    const inv = this.opts.invert;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        let v = this.data[j * nx + i];
        const o = ((ny - 1 - j) * nx + i) * 4; // flip: row 0 = lowest y at bottom
        im.data[o + 3] = 255;
        if (!Number.isFinite(v)) { im.data[o] = nan[0]; im.data[o + 1] = nan[1]; im.data[o + 2] = nan[2]; continue; }
        if (this.opts.log) v = Math.log10(Math.max(v, 1e-12));
        let u = (v - lo) / (hi - lo);
        u = Math.max(0, Math.min(1, inv ? 1 - u : u));
        const k = Math.round(u * 255) * 3;
        im.data[o] = L[k]; im.data[o + 1] = L[k + 1]; im.data[o + 2] = L[k + 2];
      }
    }
    ic.putImageData(im, 0, 0);
  }

  draw() {
    const [ctx, w, hh] = this.begin();
    this.showState(!this.data);
    if (!this.data) { this.map = null; this.present(); return; }
    const narrow = w < 480;
    const L = this.opts.ylabel ? 56 : 40, R = this.opts.unit ? 82 : 62, T = this.opts.title ? 28 : 10, B = this.opts.xlabel ? 40 : 24;
    this.title(ctx, 8);
    const pw = w - L - R, ph = hh - T - B;
    const side = this.opts.square ? Math.max(10, Math.min(pw, ph)) : null;
    const W = side || pw, H = side || ph;
    const ox = Math.round(L + (pw - W) / 2), oy = Math.round(T + (ph - H) / 2);
    const { xr, yr } = this;
    this.map = {
      ox, oy, W, H,
      inv: (px, py) => [xr[0] + ((px - ox) / W) * (xr[1] - xr[0]), yr[0] + ((oy + H - py) / H) * (yr[1] - yr[0])],
      fwd: (x, y) => [ox + ((x - xr[0]) / (xr[1] - xr[0])) * W, oy + H - ((y - yr[0]) / (yr[1] - yr[0])) * H],
    };
    ctx.imageSmoothingEnabled = false;
    ctx.save(); ctx.beginPath(); ctx.rect(ox, oy, W, H); ctx.clip();
    if (this.dx !== xr || this.dy !== yr) { ctx.fillStyle = token("stage"); ctx.fillRect(ox, oy, W, H); }
    const [ax, ay] = this.map.fwd(this.dx[0], this.dy[1]), [bx, by] = this.map.fwd(this.dx[1], this.dy[0]);
    ctx.drawImage(this.img, ax, ay, bx - ax, by - ay);
    ctx.restore();
    ctx.strokeStyle = token("border-strong"); ctx.lineWidth = 1; ctx.strokeRect(ox - 0.5, oy - 0.5, W + 1, H + 1);
    ctx.font = mono(); ctx.fillStyle = token("text-3");
    ctx.textAlign = "center"; ctx.textBaseline = "top";
    const xt = niceTicks(xr[0], xr[1], narrow ? 3 : 5), yt = niceTicks(yr[0], yr[1], 5);
    for (const v of xt) ctx.fillText(tickLabel(v, false, stepOf(xt)), this.map.fwd(v, yr[0])[0], oy + H + 6);
    ctx.textAlign = "right"; ctx.textBaseline = "middle";
    for (const v of yt) ctx.fillText(tickLabel(v, false, stepOf(yt)), ox - 6, this.map.fwd(xr[0], v)[1]);
    ctx.fillStyle = token("text-2"); ctx.font = font(11); ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
    if (this.opts.xlabel) ctx.fillText(this.opts.xlabel, ox + W / 2, oy + H + 32);
    if (this.opts.ylabel) { ctx.save(); ctx.translate(ox - 42, oy + H / 2); ctx.rotate(-Math.PI / 2); ctx.fillText(this.opts.ylabel, 0, 0); ctx.restore(); }
    this.colourbar(ctx, ox + W + 12, oy, 10, H);
    this.present();
  }

  colourbar(ctx, x, y, cw, H) {
    const Lut = colormapLUT(this.opts.cmap || "auto");
    for (let k = 0; k < H; k++) {
      let u = 1 - k / (H - 1);
      if (this.opts.invert) u = 1 - u;
      const i = Math.round(u * 255) * 3;
      ctx.fillStyle = `rgb(${Lut[i]},${Lut[i + 1]},${Lut[i + 2]})`;
      ctx.fillRect(x, y + k, cw, 1.5);
    }
    ctx.fillStyle = token("text-3"); ctx.font = mono(10); ctx.textAlign = "left"; ctx.textBaseline = "middle";
    const [lo, hi] = this.vr || [0, 1], t = niceTicks(lo, hi, 4);
    for (const v of t) {
      const yy = y + H - ((v - lo) / (hi - lo)) * H;
      if (yy < y - 1 || yy > y + H + 1) continue;
      ctx.fillText(this.opts.log ? fmtSig(10 ** v, 2) : tickLabel(v, false, stepOf(t)), x + cw + 5, yy);
    }
    if (this.opts.unit) { ctx.save(); ctx.translate(x + cw + 50, y + H / 2); ctx.rotate(-Math.PI / 2); ctx.textAlign = "center"; ctx.fillStyle = token("text-2"); ctx.font = font(11); ctx.fillText(this.opts.unit, 0, 0); ctx.restore(); }
  }

  overlay(ctx) {
    if (!this.map) return;
    const { ox, oy, W, H } = this.map;
    for (const ov of this.overlays) {
      ctx.save();
      ctx.beginPath(); ctx.rect(ox, oy, W, H); ctx.clip();
      const col = ov.color || token("fg");
      ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = ov.width || 1.5; ctx.globalAlpha = ov.alpha ?? 1;
      if (ov.type === "points") for (const [x, y, lab] of ov.pts) {
        const [a, b] = this.map.fwd(x, y);
        ctx.beginPath(); ctx.arc(a, b, ov.r || 4, 0, TAU); ctx.fill();
        if (lab) {
          const right = a > ox + W * 0.7;
          ctx.font = font(11, 600); ctx.textAlign = right ? "right" : "left";
          ctx.lineWidth = 3; ctx.strokeStyle = token("stage"); ctx.strokeText(lab, a + (right ? -8 : 8), b + (b < oy + 16 ? 14 : -7)); ctx.fillText(lab, a + (right ? -8 : 8), b + (b < oy + 16 ? 14 : -7));
        }
      }
      if (ov.type === "path") {
        ctx.beginPath(); let pen = false;
        for (const [x, y] of ov.pts) {
          if (!Number.isFinite(x)) { pen = false; continue; }
          const [a, b] = this.map.fwd(x, y);
          if (pen) ctx.lineTo(a, b); else ctx.moveTo(a, b);
          pen = true;
        }
        ctx.stroke();
      }
      if (ov.type === "cross") {
        const [a, b] = this.map.fwd(ov.x, ov.y);
        for (const [c, lw] of [[token("stage"), 5], [col, 2]]) {
          ctx.strokeStyle = c; ctx.lineWidth = lw;
          ctx.beginPath(); ctx.arc(a, b, 7, 0, TAU); ctx.moveTo(a - 13, b); ctx.lineTo(a - 7, b); ctx.moveTo(a + 7, b); ctx.lineTo(a + 13, b); ctx.moveTo(a, b - 13); ctx.lineTo(a, b - 7); ctx.moveTo(a, b + 7); ctx.lineTo(a, b + 13); ctx.stroke();
        }
      }
      ctx.restore();
    }
    const d = this.drag;
    if (d && d.moved) {
      ctx.save(); ctx.strokeStyle = token("fg"); ctx.lineWidth = 1.5;
      if (d.box) { ctx.setLineDash([4, 3]); ctx.strokeRect(d.x, d.y, d.x1 - d.x, d.y1 - d.y); }
      else { ctx.beginPath(); ctx.moveTo(d.x, d.y); ctx.lineTo(d.x1, d.y1); ctx.stroke(); }
      ctx.restore();
    }
  }

  hover(e) {
    if (!this.map || !this.data) return;
    const p = this.map.inv(e.offsetX, e.offsetY);
    if (!this.inside(p)) { this.hideTip(); return; }
    const v = this.valueAt(...p), o = this.opts;
    this.tip.replaceChildren(h("div", {}, `${o.xname || "x"} `, h("span", { class: "tv" }, fmtSig(p[0], 4)), `  ${o.yname || "y"} `, h("span", { class: "tv" }, fmtSig(p[1], 4))),
      h("div", {}, `${o.vname || "value"} `, h("span", { class: "tv" }, Number.isFinite(v) ? fmtSig(v, 4) : o.nanLabel || "—")));
    this.placeTip(e.offsetX, e.offsetY);
  }

  /** Raw map pixels (no axes) at native resolution, optionally upscaled. */
  toPNG(scale = 1) {
    const c = document.createElement("canvas");
    c.width = this.nx * scale; c.height = this.ny * scale;
    const x = c.getContext("2d");
    x.imageSmoothingEnabled = false;
    x.drawImage(this.img, 0, 0, c.width, c.height);
    return c;
  }
}

/** Scatter plot with wheel zoom and drag pan. groups: [{x, y, color, alpha, line}] */
export class Scatter extends Base {
  constructor(container, opts = {}) {
    super(container, { ...opts, cls: `map ${opts.cls ?? "xl"}` });
    this.groups = [];
    this.view = null;
    this.heads = [];
    const c = this.canvas;
    let drag = null;
    c.addEventListener("pointerdown", (e) => { c.setPointerCapture(e.pointerId); drag = [e.offsetX, e.offsetY]; });
    c.addEventListener("pointermove", (e) => {
      if (!this.map) return;
      const p = this.map.inv(e.offsetX, e.offsetY);
      if (!drag) {
        this.tip.replaceChildren(h("div", {}, `${this.opts.xname || "x"} `, h("span", { class: "tv" }, fmtSig(p[0], 3)), `  ${this.opts.yname || "y"} `, h("span", { class: "tv" }, fmtSig(p[1], 3))));
        this.placeTip(e.offsetX, e.offsetY);
        return;
      }
      const a = this.map.inv(drag[0], drag[1]), v = this.view;
      this.view = [v[0] - (p[0] - a[0]), v[1] - (p[0] - a[0]), v[2] - (p[1] - a[1]), v[3] - (p[1] - a[1])];
      drag = [e.offsetX, e.offsetY];
      this.draw();
    });
    let down = null;
    c.addEventListener("pointerdown", (e) => { down = [e.offsetX, e.offsetY]; });
    const end = (e) => {
      drag = null;
      if (e.type === "pointerup" && down && this.map && this.opts.onPick && Math.hypot(e.offsetX - down[0], e.offsetY - down[1]) < 5) this.opts.onPick(...this.map.inv(e.offsetX, e.offsetY));
      down = null;
    };
    c.addEventListener("pointerup", end); c.addEventListener("pointercancel", end);
    c.addEventListener("pointerleave", () => this.hideTip());
    c.addEventListener("wheel", (e) => {
      if (!this.map) return;
      e.preventDefault();
      const [x, y] = this.map.inv(e.offsetX, e.offsetY), f = e.deltaY > 0 ? 1.2 : 1 / 1.2, v = this.view;
      this.view = [x + (v[0] - x) * f, x + (v[1] - x) * f, y + (v[2] - y) * f, y + (v[3] - y) * f];
      this.draw();
    }, { passive: false });
    c.addEventListener("dblclick", () => { this.view = null; this.draw(); });
  }
  set(groups, opts = {}) { this.groups = groups; this.note = null; Object.assign(this.opts, opts); this.view = null; this.draw(); }
  /** Moving points drawn over the cached scatter: [{x, y, color}] */
  setHeads(heads) { this.heads = heads; if (this.map) this.present(); }
  autoView() {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const g of this.groups) for (let i = 0; i < g.x.length; i++) {
      const x = g.x[i], y = g.y[i]; if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    const o = this.opts;
    if (o.xrange) [x0, x1] = o.xrange;
    if (o.yrange) [y0, y1] = o.yrange;
    if (!Number.isFinite(x0) || !Number.isFinite(y0)) return null;
    const px = o.xrange ? 0 : (x1 - x0) * 0.05 || 1, py = o.yrange ? 0 : (y1 - y0) * 0.05 || 1;
    return [x0 - px, x1 + px, y0 - py, y1 + py];
  }
  draw() {
    const [ctx, w, hh] = this.begin();
    if (!this.view) this.view = this.autoView();
    this.showState(!this.view);
    this.title(ctx, 8);
    if (!this.view) { this.map = null; this.present(); return; }
    const [x0, x1, y0, y1] = this.view;
    const o = this.opts, L = o.ylabel ? 58 : 44, R = 12, T = o.title ? 28 : 10, B = o.xlabel ? 38 : 24;
    const pw = w - L - R, ph = hh - T - B;
    const sx = (x) => L + ((x - x0) / (x1 - x0)) * pw, sy = (y) => hh - B - ((y - y0) / (y1 - y0)) * ph;
    this.map = { sx, sy, L, R, T, B, inv: (px, py) => [x0 + ((px - L) / pw) * (x1 - x0), y0 + ((hh - B - py) / ph) * (y1 - y0)] };
    ctx.font = mono(); ctx.fillStyle = token("text-3"); ctx.strokeStyle = token("grid"); ctx.lineWidth = 1;
    ctx.textAlign = "right"; ctx.textBaseline = "middle";
    const yt = niceTicks(y0, y1, 5), xt = niceTicks(x0, x1, Math.max(2, Math.floor(pw / 80)));
    ctx.beginPath();
    for (const v of yt) { const y = Math.round(sy(v)) + 0.5; ctx.moveTo(L, y); ctx.lineTo(w - R, y); ctx.fillText(tickLabel(v, false, stepOf(yt)), L - 6, y); }
    ctx.textAlign = "center"; ctx.textBaseline = "top";
    for (const v of xt) { const x = Math.round(sx(v)) + 0.5; ctx.moveTo(x, T); ctx.lineTo(x, hh - B); ctx.fillText(tickLabel(v, false, stepOf(xt)), x, hh - B + 6); }
    ctx.stroke();
    this.axisLabels(ctx, L, T, pw, ph, hh - 6);
    ctx.save(); ctx.beginPath(); ctx.rect(L, T, pw, ph); ctx.clip();
    const r = o.pointSize || 1.6;
    for (const g of this.groups) {
      ctx.fillStyle = g.color; ctx.strokeStyle = g.color; ctx.globalAlpha = g.alpha ?? 0.85;
      if (g.line) {
        // Phase curves: break the pen where a wrapped angle jumps across the edge.
        const jump = o.xrange ? (o.xrange[1] - o.xrange[0]) / 2 : Infinity, jy = o.wrapY ? Math.PI : Infinity;
        ctx.lineWidth = g.width || 1.2; ctx.beginPath();
        for (let i = 0; i < g.x.length; i++) {
          const a = sx(g.x[i]), b = sy(g.y[i]);
          if (i && Math.abs(g.x[i] - g.x[i - 1]) < jump && Math.abs(g.y[i] - g.y[i - 1]) < jy) ctx.lineTo(a, b); else ctx.moveTo(a, b);
        }
        ctx.stroke();
        continue;
      }
      const s = g.size || r;
      for (let i = 0; i < g.x.length; i++) {
        if (!Number.isFinite(g.x[i]) || !Number.isFinite(g.y[i])) continue;
        ctx.fillRect(sx(g.x[i]) - s / 2, sy(g.y[i]) - s / 2, s, s);
      }
    }
    ctx.restore(); ctx.globalAlpha = 1;
    this.present();
  }
  overlay(ctx) {
    if (!this.map) return;
    for (const p of this.heads) {
      const x = this.map.sx(p.x), y = this.map.sy(p.y);
      if (x < this.map.L || x > this.w - this.map.R || y < this.map.T || y > this.h - this.map.B) continue;
      ctx.beginPath(); ctx.arc(x, y, 5, 0, TAU); ctx.fillStyle = p.color || token("fg"); ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = token("panel"); ctx.stroke();
    }
  }
}

/** Rotatable 3D line plot (projection of 4D state space onto three axes). */
export class Plot3D extends Base {
  constructor(container, opts = {}) {
    super(container, { ...opts, cls: `map ${opts.cls ?? "xl"}` });
    this.yaw = 0.7; this.pitch = 0.4; this.pts = null;
    let drag = null;
    const c = this.canvas;
    c.style.cursor = "grab";
    c.addEventListener("pointerdown", (e) => { c.setPointerCapture(e.pointerId); drag = [e.clientX, e.clientY]; });
    c.addEventListener("pointermove", (e) => {
      if (!drag) return;
      this.yaw += (e.clientX - drag[0]) * 0.01; this.pitch = Math.max(-1.5, Math.min(1.5, this.pitch + (e.clientY - drag[1]) * 0.01));
      drag = [e.clientX, e.clientY]; this.draw();
    });
    const end = () => { drag = null; };
    c.addEventListener("pointerup", end); c.addEventListener("pointercancel", end);
  }
  set(x, y, z, labels, colorFn, head = -1) { this.pts = { x, y, z }; this.labels = labels; this.colorFn = colorFn; this.head = head; this.norm(); this.draw(); }
  setHead(i) { this.head = i; if (this.pts) this.present(); }
  norm() {
    const n = (a) => { let lo = Infinity, hi = -Infinity; for (const v of a) { if (v < lo) lo = v; if (v > hi) hi = v; } return [lo, hi]; };
    this.rng = [n(this.pts.x), n(this.pts.y), n(this.pts.z)];
  }
  proj(x, y, z) {
    const c = (v, [lo, hi]) => ((v - lo) / (hi - lo || 1)) * 2 - 1;
    const X = c(x, this.rng[0]), Y = c(z, this.rng[2]), Z = c(y, this.rng[1]);
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw), cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const X1 = cy * X + sy * Z, Z1 = -sy * X + cy * Z;
    const Y1 = cp * Y - sp * Z1, Z2 = sp * Y + cp * Z1;
    const k = (Math.min(this.w, this.h) * 0.36) / (1 - Z2 * 0.22);
    return [this.w / 2 + X1 * k, this.h / 2 - Y1 * k];
  }
  draw() {
    const [ctx, w, hh] = this.begin();
    void w;
    this.showState(!this.pts);
    this.title(ctx, 8);
    if (!this.pts) { this.present(); return; }
    ctx.strokeStyle = token("border-strong"); ctx.lineWidth = 1;
    const lo = this.rng.map((r) => r[0]), hi = this.rng.map((r) => r[1]);
    const P = (a, b, c) => this.proj(a ? hi[0] : lo[0], b ? hi[1] : lo[1], c ? hi[2] : lo[2]);
    ctx.beginPath();
    for (const a of [0, 1]) for (const b of [0, 1]) for (const [p, q] of [[P(a, b, 0), P(a, b, 1)], [P(a, 0, b), P(a, 1, b)], [P(0, a, b), P(1, a, b)]]) { ctx.moveTo(...p); ctx.lineTo(...q); }
    ctx.stroke();
    ctx.fillStyle = token("text-2"); ctx.font = font(12, 600); ctx.textAlign = "center"; ctx.textBaseline = "middle";
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]].forEach((c, i) => { const [x, y] = P(...c); ctx.fillText(this.labels[i], x + 12, y - 8); });
    const { x, y, z } = this.pts, n = x.length, step = Math.max(1, Math.floor(n / 3000));
    ctx.lineWidth = 1.2;
    let prev = null, pi = -1;
    for (let i = 0; i < n; i += step) {
      const p = this.proj(x[i], y[i], z[i]);
      const jump = prev && this.rng.some((r, a) => Math.abs([x, y, z][a][i] - [x, y, z][a][pi]) > (r[1] - r[0]) / 2);
      if (prev && !jump) { ctx.strokeStyle = this.colorFn ? this.colorFn(i / n) : token("accent"); ctx.beginPath(); ctx.moveTo(...prev); ctx.lineTo(...p); ctx.stroke(); }
      prev = p; pi = i;
    }
    ctx.fillStyle = token("text-3"); ctx.font = font(11); ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
    ctx.fillText("A 3D projection of the 4D state space. Drag to rotate.", 8, hh - 8);
    this.present();
  }
  overlay(ctx) {
    if (!this.pts || this.head < 0 || this.head >= this.pts.x.length) return;
    const { x, y, z } = this.pts, i = this.head, p = this.proj(x[i], y[i], z[i]);
    ctx.fillStyle = token("fg"); ctx.beginPath(); ctx.arc(p[0], p[1], 5, 0, TAU); ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = token("panel"); ctx.stroke();
  }
}
