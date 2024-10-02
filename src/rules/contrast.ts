import type { Page } from "playwright";
import { contrast, over, parseColor, suggest, toHex, type Color } from "../color.js";
import type { Finding } from "../types.js";

export interface TextSample {
  selector: string;
  text: string;
  color: string;
  /** Backgrounds from the element outwards, up to the first opaque one. */
  backgrounds: { color: string; opacity: number }[];
  opacity: number;
  /** An image or gradient sits between the text and the first opaque colour. */
  overImage: boolean;
  fontSize: number;
  fontWeight: number;
}

export async function collectText(page: Page): Promise<TextSample[]> {
  return page.evaluate(() => {
    const { selector, visible, parent, all } = window.__audit;
    const samples: TextSample[] = [];
    for (const element of all()) {
      const text = [...element.childNodes]
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent ?? "")
        .join(" ")
        .trim();
      if (!text || ["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE"].includes(element.tagName) || !visible(element)) continue;
      // Exempt under 1.4.3: inactive controls, and their labels.
      if (element.closest(":disabled, [aria-disabled='true']")) continue;
      const label = element.closest("label");
      if (label?.control?.matches(":disabled")) continue;
      const box = element.getBoundingClientRect();
      // Visually hidden text, the usual clip pattern.
      if (box.width <= 1 || box.height <= 1) continue;

      const style = getComputedStyle(element);
      const backgrounds: { color: string; opacity: number }[] = [];
      let overImage = false;
      let opacity = 1;
      for (let e: Element | null = element; e; e = parent(e)) {
        const s = getComputedStyle(e);
        opacity *= Number(s.opacity);
        if (s.backgroundImage !== "none") overImage = true;
        backgrounds.push({ color: s.backgroundColor, opacity: 1 });
        // Text with opacity shows what is behind the element, so keep walking.
        if (overImage) break;
        if (/^rgb\(/.test(s.backgroundColor) && opacity === 1) break;
      }
      samples.push({
        selector: selector(element),
        text: text.slice(0, 60),
        color: style.webkitTextFillColor || style.color,
        backgrounds,
        opacity,
        overImage,
        fontSize: parseFloat(style.fontSize),
        fontWeight: Number(style.fontWeight),
      });
    }
    return samples;
  });
}

const WHITE: Color = { r: 1, g: 1, b: 1, a: 1 };

/** Large text is 18pt, or 14pt when bold. CSS pixels are 0.75pt. */
export const isLarge = (s: Pick<TextSample, "fontSize" | "fontWeight">) =>
  s.fontSize >= 24 || (s.fontSize >= 14 / 0.75 && s.fontWeight >= 700);

export function checkContrast(samples: TextSample[], level: "AA" | "AAA"): { findings: Finding[]; unresolved: string[] } {
  const findings: Finding[] = [];
  const unresolved: string[] = [];
  for (const sample of samples) {
    if (sample.overImage) {
      unresolved.push(`${sample.selector}: text over an image or gradient`);
      continue;
    }
    const text = parseColor(sample.color);
    const layers = sample.backgrounds.map((b) => parseColor(b.color));
    if (!text || layers.some((l) => l === null)) {
      unresolved.push(`${sample.selector}: colour format not supported`);
      continue;
    }
    // Paint from the outermost layer in. The canvas behind the page is white.
    const background = (layers as Color[]).reduceRight((below, layer) => over(layer, below), WHITE);
    const visible = over({ ...text, a: text.a * sample.opacity }, background);
    const ratio = contrast(visible, background);
    const large = isLarge(sample);
    const required = level === "AAA" ? (large ? 4.5 : 7) : large ? 3 : 4.5;
    if (ratio >= required) continue;
    // Never round up to the limit: 4.496 would read as "4.5, needs 4.5".
    const shown = (Math.floor(ratio * 100) / 100).toFixed(2);
    const fix = suggest(visible, background, required);
    findings.push({
      rule: "contrast",
      severity: "error",
      wcag: level === "AAA" ? "1.4.6" : "1.4.3",
      selector: sample.selector,
      message:
        `"${sample.text}" has contrast ${shown}, needs ${required} (${toHex(visible)} on ${toHex(background)}).` +
        (fix ? ` ${fix} would pass.` : ""),
    });
  }
  return { findings, unresolved };
}
