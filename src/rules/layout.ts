import type { Page } from "playwright";
import type { Finding, LayoutSnapshot, Rect } from "../types.js";

interface Box {
  selector: string;
  rect: Rect;
}

export interface LayoutData {
  viewportWidth: number;
  scrollWidth: number;
  /** Elements that stick out to the right and are not clipped or scrolled by a container. */
  overflowing: Box[];
  controls: (Box & { inline: boolean })[];
  shift: { score: number; sources: string[] };
  blocks: LayoutSnapshot;
}

/** Must be added before navigation, or early shifts are lost with the first render. */
export function observeShifts(): void {
  const state = { entries: [] as { value: number; time: number; nodes: Element[] }[] };
  (window as unknown as { __shifts: typeof state }).__shifts = state;
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries() as unknown as {
      value: number;
      startTime: number;
      hadRecentInput: boolean;
      sources?: { node: Node | null }[];
    }[]) {
      if (entry.hadRecentInput) continue;
      state.entries.push({
        value: entry.value,
        time: entry.startTime,
        nodes: (entry.sources ?? []).map((s) => s.node).filter((n): n is Element => n instanceof Element),
      });
    }
  }).observe({ type: "layout-shift", buffered: true });
}

/**
 * Largest burst of shifts: entries less than 1 s apart, at most 5 s in total. This is
 * the definition used by Core Web Vitals.
 */
export function largestBurst(entries: readonly { value: number; time: number }[]): { score: number; from: number; to: number } {
  let best = { score: 0, from: 0, to: 0 };
  let start = 0;
  let score = 0;
  entries.forEach((entry, i) => {
    const previous = entries[i - 1];
    if (previous && (entry.time - previous.time >= 1000 || entry.time - entries[start]!.time >= 5000)) {
      start = i;
      score = 0;
    }
    score += entry.value;
    if (score > best.score) best = { score, from: start, to: i + 1 };
  });
  return best;
}

export async function collectLayout(page: Page): Promise<LayoutData> {
  const entries = await page.evaluate(() =>
    (window as unknown as { __shifts?: { entries: { value: number; time: number; nodes: Element[] }[] } }).__shifts?.entries.map((e) => ({
      value: e.value,
      time: e.time,
      nodes: e.nodes.filter((n) => n.isConnected).map((n) => window.__audit.selector(n)),
    })) ?? [],
  );
  const burst = largestBurst(entries);
  const sources = [...new Set(entries.slice(burst.from, burst.to).flatMap((e) => e.nodes))];

  const rest = await page.evaluate(() => {
    const { selector, visible, all, parent, tabbable } = window.__audit;
    const width = document.documentElement.clientWidth;
    const toRect = (e: Element) => {
      const r = e.getBoundingClientRect();
      const round = (v: number) => Math.round(v * 10) / 10;
      return { x: round(r.x + scrollX), y: round(r.y + scrollY), width: round(r.width), height: round(r.height) };
    };
    /** Clicking a label activates its control, so for these the label is part of the target. */
    const targetRect = (e: HTMLElement) => {
      const own = toRect(e);
      if (!(e instanceof HTMLInputElement) || !["checkbox", "radio"].includes(e.type)) return own;
      return [...(e.labels ?? [])].filter(visible).map(toRect).reduce((a, b) => {
        const x = Math.min(a.x, b.x);
        const y = Math.min(a.y, b.y);
        return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
      }, own);
    };
    const clipped = (e: Element): boolean => {
      for (let p = parent(e); p && p !== document.body && p !== document.documentElement; p = parent(p)) {
        if (getComputedStyle(p).overflowX !== "visible") return true;
      }
      return false;
    };
    const sticking = all().filter((e) => {
      if (e === document.documentElement || e === document.body || !visible(e)) return false;
      return e.getBoundingClientRect().right + scrollX > width + 1 && !clipped(e);
    });
    // Report the outermost culprit, not everything inside it.
    const set = new Set(sticking);
    const outer = sticking.filter((e) => {
      const p = parent(e);
      return !p || !set.has(p);
    });

    const blocks: Record<string, { x: number; y: number; width: number; height: number }> = {};
    for (const e of document.querySelectorAll("header, nav, main, aside, footer, section, form, h1, h2, [role=dialog], [data-testid]")) {
      if (visible(e)) blocks[selector(e)] = toRect(e);
    }
    return {
      viewportWidth: width,
      scrollWidth: document.documentElement.scrollWidth,
      overflowing: outer.slice(0, 10).map((e) => ({ selector: selector(e), rect: toRect(e) })),
      controls: tabbable().map((e) => {
        // The size rule exempts links in running text.
        const style = getComputedStyle(e);
        const siblingText = [...(e.parentElement?.childNodes ?? [])].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
        return { selector: selector(e), rect: targetRect(e), inline: style.display === "inline" && siblingText };
      }),
      blocks,
    };
  });
  return { ...rest, shift: { score: burst.score, sources } };
}

const intersection = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

const contains = (a: Rect, b: Rect) =>
  a.x <= b.x && a.y <= b.y && a.x + a.width >= b.x + b.width && a.y + a.height >= b.y + b.height;

const TARGET = 24;

/**
 * WCAG 2.5.8 allows small targets when a 24 px circle around their centre touches no
 * other target, and no circle of another small target.
 */
export function crowded(box: Rect, others: readonly Rect[]): boolean {
  const center = (r: Rect) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
  const small = (r: Rect) => r.width < TARGET || r.height < TARGET;
  const c = center(box);
  return others.some((o) => {
    if (small(o)) {
      const d = center(o);
      return Math.hypot(c.x - d.x, c.y - d.y) < TARGET;
    }
    const dx = Math.max(o.x - c.x, 0, c.x - (o.x + o.width));
    const dy = Math.max(o.y - c.y, 0, c.y - (o.y + o.height));
    return Math.hypot(dx, dy) < TARGET / 2;
  });
}

export function checkLayout(data: LayoutData, maxShift: number): Finding[] {
  const findings: Finding[] = [];
  if (data.scrollWidth > data.viewportWidth + 1) {
    const extra = data.scrollWidth - data.viewportWidth;
    if (data.overflowing.length === 0) {
      findings.push({ rule: "overflow", severity: "error", wcag: "1.4.10", selector: "body", message: `The page scrolls sideways by ${extra} px.` });
    }
    for (const box of data.overflowing) {
      const past = Math.round(box.rect.x + box.rect.width - data.viewportWidth);
      findings.push({
        rule: "overflow", severity: "error", wcag: "1.4.10", selector: box.selector,
        message: `Extends ${past} px past the right edge and makes the page scroll sideways.`,
      });
    }
  }
  if (data.shift.score > maxShift) {
    findings.push({
      rule: "layout-shift", severity: "warning", wcag: null, selector: data.shift.sources[0] ?? "body",
      message: `Content moved while loading, score ${data.shift.score.toFixed(3)} (limit ${maxShift}). Moved: ${data.shift.sources.slice(0, 3).join(", ") || "unknown"}.`,
    });
  }
  data.controls.forEach((control, i) => {
    // A focusable scroll area around the control is not a competing target.
    const others = data.controls.filter((o, j) => j !== i && !contains(o.rect, control.rect)).map((c) => c.rect);
    const { width, height } = control.rect;
    if (!control.inline && (width < TARGET || height < TARGET) && crowded(control.rect, others)) {
      findings.push({
        rule: "target-size", severity: "warning", wcag: "2.5.8", selector: control.selector,
        message: `Target is ${Math.round(width)} by ${Math.round(height)} px and too close to another one. Use at least 24 by 24 px or add space.`,
      });
    }
    for (const other of data.controls.slice(i + 1)) {
      const [a, b] = [control.rect, other.rect];
      const smaller = Math.min(a.width * a.height, b.width * b.height);
      // Full containment is usually on purpose, such as a clear button inside a field.
      if (smaller > 0 && intersection(a, b) / smaller > 0.25 && !contains(a, b) && !contains(b, a)) {
        findings.push({
          rule: "overlap", severity: "error", wcag: null, selector: control.selector, key: other.selector,
          message: `Overlaps ${other.selector}, so one of them is hard to click.`,
        });
      }
    }
  });
  return findings;
}

/** Blocks that moved, resized, vanished or appeared since the baseline. */
export function compareLayouts(before: LayoutSnapshot, after: LayoutSnapshot, tolerance: number): Finding[] {
  const findings: Finding[] = [];
  const add = (selector: string, message: string) =>
    findings.push({ rule: "layout-regression", severity: "warning", wcag: null, selector, message });
  for (const [selector, old] of Object.entries(before)) {
    const now = after[selector];
    if (!now) {
      add(selector, "Was visible in the baseline and is now missing or hidden.");
      continue;
    }
    const changes = (["x", "y", "width", "height"] as const)
      .filter((k) => Math.abs(now[k] - old[k]) > tolerance)
      .map((k) => `${k} ${Math.round(old[k])} to ${Math.round(now[k])}`);
    if (changes.length > 0) add(selector, `Changed since the baseline: ${changes.join(", ")}.`);
  }
  return findings;
}
