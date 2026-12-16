/**
 * @file Contrast audit: measures every visible word (4.5:1, or 3:1 when large)
 * and icon (3:1) against what is painted behind it, opacity included. With
 * ?audit=1 the harness keeps it running while the flows drive the page, so it
 * sees menus, dialogs and drawers too. Results in globalThis.__contrast.
 * shortcut: the background is read from ancestors only, so it misses text laid
 * over a sibling or an image; check those by eye.
 * @module test/contrast
 */

const ctx = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
const seen = new Map();
/** Any CSS colour as [r, g, b, a], alpha 0-1. */
function rgba(css) {
  if (!seen.has(css)) {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    seen.set(css, [d[0], d[1], d[2], d[3] / 255]);
  }
  return seen.get(css);
}
const over = (top, under, a) => under.map((u, i) => top[i] * a + u * (1 - a));
const lum = (c) => {
  const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** The contrast of `ink` drawn in `el`, compositing every ancestor's fill and opacity. */
function ratio(el, ink) {
  const chain = [];
  for (let e = el; e; e = e.parentElement) {
    chain.unshift(e);
    if (e.matches(":popover-open, dialog[open]")) break;
  }
  const paint = (i, behind) => {
    if (i === chain.length) return [over(ink, behind, ink[3]), behind];
    const s = getComputedStyle(chain[i]);
    const fill = rgba(s.backgroundColor);
    const inside = paint(i + 1, over(fill, behind, fill[3]));
    return inside.map((c) => over(c, behind, +s.opacity));
  };
  const [a, b] = paint(0, rgba(getComputedStyle(document.body).backgroundColor).slice(0, 3)).map(lum).sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}

/** WCAG contrast between two opaque computed CSS colors, including color-mix(). */
export function contrastRatio(first, second) {
  const a = lum(rgba(first));
  const b = lum(rgba(second));
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** Every failing word and icon on screen now. */
export function lowContrast() {
  const out = [];
  const check = (el, css, need, what) => {
    if (el.closest(":disabled, [aria-disabled='true'], #status, .is-dragging") || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return;
    const r = ratio(el, rgba(css));
    if (r < need) out.push({ where: `${el.parentElement?.className || el.parentElement?.id || ""} > ${el.className?.baseVal ?? (el.className || el.tagName)}`, what, ratio: +r.toFixed(2), need });
  };
  const surface = document.body;
  const walk = document.createTreeWalker(surface, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const text = walk.currentNode.data.trim(), el = walk.currentNode.parentElement;
    if (!text || text === "·" || el.closest("script, style, option")) continue;
    const s = getComputedStyle(el), px = parseFloat(s.fontSize);
    check(el, s.color, px >= 24 || (px >= 18.66 && s.fontWeight >= 700) ? 3 : 4.5, text.slice(0, 30));
  }
  surface.querySelectorAll("svg").forEach((svg) => {
    const s = getComputedStyle(svg);
    check(svg, s.stroke !== "none" ? s.stroke : s.fill, 3, "icon");
  });
  surface.querySelectorAll("input, textarea").forEach((el) => {
    if (el.value) check(el, getComputedStyle(el).color, 4.5, "field text");
    else if (el.placeholder) check(el, getComputedStyle(el, "::placeholder").color, 4.5, "placeholder");
  });
  return out;
}

/** Audit over and over. A failure counts once two scans in a row see it, so a fade in progress doesn't. */
export function watchContrast() {
  const found = (globalThis.__contrast = { scans: 0, low: {} });
  let last = new Set();
  return setInterval(() => {
    found.scans++;
    const now = new Set();
    for (const f of lowContrast()) {
      const key = `${f.where} | ${f.need}`;
      now.add(key);
      if (last.has(key) && !(found.low[key]?.ratio <= f.ratio)) found.low[key] = f;
    }
    last = now;
  }, 120);
}
