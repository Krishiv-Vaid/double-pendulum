// Colour access for canvases, charts and maps.
//
// There are no colour literals here: every value is read from, or mixed out of,
// the design tokens in css/app.css, so drawings follow the theme and the accent.

const hex = (h) => {
  const n = parseInt(h.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const toHex = (c) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

/** Linear mix of two #rrggbb colours: 0 gives a, 1 gives b. */
export function mix(a, b, f) {
  const x = hex(a), y = hex(b);
  return toHex(x.map((v, i) => v + (y[i] - v) * f));
}

// ---------- tokens ----------
// getComputedStyle is too slow to call for every token on every frame, so values
// are cached until the theme or accent changes (theme.js calls resetTokens).
let cache = new Map();
let probe = null;
export function resetTokens() { cache = new Map(); luts.clear(); }

/** Value of a token in a given theme ("dark" | "light"), whichever is active. */
export function tokenIn(theme, name) {
  const key = `${theme}/${name}`;
  let v = cache.get(key);
  if (v !== undefined) return v;
  const root = document.documentElement;
  let el = root;
  if (root.dataset.theme !== theme) {
    if (!probe) { probe = document.createElement("div"); probe.hidden = true; document.body.append(probe); }
    probe.dataset.theme = theme;
    probe.dataset.accent = root.dataset.accent;
    el = probe;
  }
  v = getComputedStyle(el).getPropertyValue(`--${name}`).trim();
  cache.set(key, v);
  return v;
}

export function isLight() { return document.documentElement.dataset.theme === "light"; }
const themeOf = (light) => (light ? "light" : "dark");
export function token(name) { return tokenIn(themeOf(isLight()), name); }
export function tokenRGB(name, light = isLight()) { return hex(tokenIn(themeOf(light), name)); }

// ---------- trail palettes ----------
// Keys are stored in share links and saved experiments, so they never change;
// "black" is an old name for the ink ramp and is kept out of the picker.
export const PALETTES = {
  auto: { label: "Accent" },
  white: { label: "Ink" },
  silver: { label: "Soft ink" },
  gray: { label: "Full range" },
  black: { label: "Ink", hidden: true },
};

/** Colour stops (old → new, slow → fast, ...) that stay legible on the given background. */
export function paletteStops(name, _custom, light = isLight()) {
  const T = (n) => tokenIn(themeOf(light), n);
  const stage = T("stage"), fg = T("fg"), accent = T("accent");
  switch (name) {
    case "white": case "black": return [mix(stage, fg, 0.25), fg];
    case "silver": return [mix(stage, fg, 0.15), mix(stage, fg, 0.72)];
    case "gray": return [mix(stage, fg, 0.06), fg];
    default: return [mix(stage, accent, 0.4), accent, mix(accent, fg, light ? 0.45 : 0.55)];
  }
}

// ---------- scientific maps: one-hue sequential ramps ----------
/** Stops for a map ramp. The first stop is kept clear of the stage colour so
 *  that NaN pixels ("no event"), painted in the stage colour, stay distinct. */
export function colormapStops(name, light = isLight()) {
  const T = (n) => tokenIn(themeOf(light), n);
  const stage = T("stage"), fg = T("fg"), accent = T("accent");
  const neutral = [mix(stage, fg, 0.16), fg];
  if (name === "gray" || name === "gray-full") return neutral;
  if (name === "gray-light") return [...neutral].reverse();
  // The light accent is dark enough for text, so on paper the ramp's middle is a tint of it.
  return [mix(stage, accent, light ? 0.16 : 0.2), light ? mix(stage, accent, 0.62) : accent, mix(accent, fg, light ? 0.6 : 0.8)];
}
export function colormapLUT(name, light = isLight()) { return lut(colormapStops(name, light)); }

/** Colour for NaN map pixels: the stage background. */
export function nanRGB(light = isLight()) { return tokenRGB("stage", light); }

const luts = new Map();
function lut(stops, n = 256) {
  const key = stops.join(",");
  if (luts.has(key)) return luts.get(key);
  const rgb = stops.map(hex);
  const out = new Uint8ClampedArray(n * 3);
  for (let i = 0; i < n; i++) {
    const u = (i / (n - 1)) * (rgb.length - 1);
    const k = Math.min(rgb.length - 2, Math.floor(u));
    const f = u - k;
    for (let c = 0; c < 3; c++) out[i * 3 + c] = rgb[k][c] + (rgb[k + 1][c] - rgb[k][c]) * f;
  }
  luts.set(key, out);
  return out;
}

export function sampler(stops) {
  const L = lut(stops);
  return (u) => {
    const i = Math.max(0, Math.min(255, Math.round((Number.isFinite(u) ? u : 0) * 255))) * 3;
    return [L[i], L[i + 1], L[i + 2]];
  };
}

/** n distinguishable tones for ensembles: the accent first, fading to grey. */
export function distinct(n, light = isLight()) {
  const T = (x) => tokenIn(themeOf(light), x);
  const s = sampler([T("accent"), T("fg-3")]);
  return Array.from({ length: n }, (_, k) => s(n === 1 ? 0 : k / (n - 1)));
}

export function cssGradient(stops) {
  return `linear-gradient(90deg, ${stops.map((s, i) => `${s} ${(i / (stops.length - 1)) * 100}%`).join(", ")})`;
}

export function rgba([r, g, b], a = 1) {
  return `rgba(${r | 0},${g | 0},${b | 0},${a})`;
}

/** Dash patterns: series are never told apart by colour alone. */
export const DASHES = [[], [7, 4], [2, 3], [11, 3, 2, 3], [1, 3], [15, 4]];

/** Style for series i: the accent leads, the rest are neutral inks with dashes. */
export function seriesStyle(i) {
  return { color: token(["accent", "fg", "fg-2", "fg-3", "accent", "fg-2"][i % 6]), dash: DASHES[i % DASHES.length] };
}
