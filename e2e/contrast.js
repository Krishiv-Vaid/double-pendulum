// Rendered text against its effective background (WCAG relative luminance).
() => {
  const parse = (c) => (c.match(/[\d.]+/g) || []).map(Number);
  const srgb = (c) => c.startsWith('color(srgb') ? (([r, g, b, a = 1]) => [r * 255, g * 255, b * 255, a])(parse(c.slice(10))) : parse(c);
  const lum = (c) => { const f = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
  const bg = (el) => { const layers = []; for (let e = el; e; e = e.parentElement) { const c = srgb(getComputedStyle(e).backgroundColor), a = c[3] ?? 1; if (a > 0) { layers.push([c, a]); if (a === 1) break; } }
    let out = [255, 255, 255]; for (const [c, a] of layers.reverse()) out = out.map((v, i) => v * (1 - a) + c[i] * a); return out; };
  const bad = [];
  for (const el of document.querySelectorAll('body *')) {
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || el.closest(':disabled, [hidden], .tooltip, option, script, noscript')) continue;
    const r = el.getBoundingClientRect(); if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight) continue;
    const s = getComputedStyle(el); if (s.visibility === 'hidden' || el.classList.contains('sr-only')) continue;
    const a = lum(srgb(s.color)), b = lum(bg(el)), k = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    if (k < 4.5) bad.push(`${el.tagName}.${el.className} ${el.textContent.trim().slice(0, 30)} ${k.toFixed(2)}`);
  }
  return bad;
}
