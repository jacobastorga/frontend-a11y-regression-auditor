/** Colour parsing and WCAG contrast for the values getComputedStyle returns. */

/** sRGB, each channel from 0 to 1, gamma encoded. */
export interface Color {
  r: number;
  g: number;
  b: number;
  a: number;
}

const clamp = (v: number) => Math.min(1, Math.max(0, v));
const encode = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
const decode = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

function fromOklab(l: number, a: number, b: number, alpha: number): Color {
  const [x, y, z] = [
    (l + 0.3963377774 * a + 0.2158037573 * b) ** 3,
    (l - 0.1055613458 * a - 0.0638541728 * b) ** 3,
    (l - 0.0894841775 * a - 1.291485548 * b) ** 3,
  ];
  return {
    r: clamp(encode(4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z)),
    g: clamp(encode(-1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z)),
    b: clamp(encode(-0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z)),
    a: alpha,
  };
}

/** `one` is the value that 100% stands for. */
const component = (token: string, one: number) =>
  token === "none" ? 0 : token.endsWith("%") ? (parseFloat(token) / 100) * one : parseFloat(token);

/**
 * Chromium keeps oklch, oklab and color() as written instead of converting them to
 * rgb, and Tailwind 4 palettes are all oklch. Returns null for spaces that are not
 * handled, so callers can tell "unknown" from "black".
 */
export function parseColor(value: string): Color | null {
  const match = /^([a-z-]+)\((.*)\)$/i.exec(value.trim());
  if (!match) return value.trim() === "transparent" ? { r: 0, g: 0, b: 0, a: 0 } : null;
  const tokens = match[2]!.split(/[\s,/]+/).filter(Boolean);
  const name = match[1]!.toLowerCase();
  const alpha = (index: number) => (tokens[index] === undefined ? 1 : clamp(component(tokens[index]!, 1)));
  let color: Color | null = null;
  if (name === "rgb" || name === "rgba") {
    const [r, g, b] = tokens.slice(0, 3).map((t) => clamp(component(t, 255) / 255));
    color = { r: r!, g: g!, b: b!, a: alpha(3) };
  } else if (name === "color" && tokens[0] === "srgb") {
    const [r, g, b] = tokens.slice(1, 4).map((t) => clamp(component(t, 1)));
    color = { r: r!, g: g!, b: b!, a: alpha(4) };
  } else if (name === "oklab") {
    color = fromOklab(component(tokens[0]!, 1), component(tokens[1]!, 0.4), component(tokens[2]!, 0.4), alpha(3));
  } else if (name === "oklch") {
    const chroma = component(tokens[1]!, 0.4);
    const hue = (component(tokens[2]!, 360) * Math.PI) / 180;
    color = fromOklab(component(tokens[0]!, 1), chroma * Math.cos(hue), chroma * Math.sin(hue), alpha(3));
  }
  return color && [color.r, color.g, color.b, color.a].every(Number.isFinite) ? color : null;
}

/** Paint `top` over `bottom`. Browsers blend in gamma-encoded sRGB. */
export function over(top: Color, bottom: Color): Color {
  const a = top.a + bottom.a * (1 - top.a);
  if (a === 0) return { r: 0, g: 0, b: 0, a: 0 };
  const mix = (t: number, b: number) => (t * top.a + b * bottom.a * (1 - top.a)) / a;
  return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a };
}

export const luminance = (c: Color) => 0.2126 * decode(c.r) + 0.7152 * decode(c.g) + 0.0722 * decode(c.b);

export function contrast(a: Color, b: Color): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

export const toHex = (c: Color) =>
  `#${[c.r, c.g, c.b].map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")}`;

/**
 * The smallest shift of `color` towards black or white that reaches `ratio` on
 * `background`. Mixing keeps the hue recognisable. Null when neither end gets there.
 */
export function suggest(color: Color, background: Color, ratio: number): string | null {
  let best: { amount: number; hex: string } | null = null;
  for (const end of [0, 1]) {
    const at = (t: number): Color => ({
      r: color.r + (end - color.r) * t,
      g: color.g + (end - color.g) * t,
      b: color.b + (end - color.b) * t,
      a: 1,
    });
    for (let step = 1; step <= 100; step++) {
      const amount = step / 100;
      const hex = toHex(at(amount));
      // Test the rounded colour, since that is what will be pasted into the CSS.
      const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
      if (contrast({ r: channels[0]!, g: channels[1]!, b: channels[2]!, a: 1 }, background) >= ratio) {
        if (!best || amount < best.amount) best = { amount, hex };
        break;
      }
    }
  }
  return best?.hex ?? null;
}
