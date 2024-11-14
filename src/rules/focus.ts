import type { Page } from "playwright";
import type { Finding } from "../types.js";

export interface FocusTarget {
  selector: string;
  positiveTabindex: boolean;
  inModal: boolean;
}

export interface Walk {
  targets: FocusTarget[];
  /** Target index after each Tab press, -1 for the document itself. */
  forward: number[];
  /** Whether Shift+Tab got out of the final cycle. Undefined when there was none. */
  escapedBackwards?: boolean;
  /** Whether Escape got out of the final cycle. */
  escapedByKey?: boolean;
  /** Targets whose look does not change on focus. */
  invisible: number[];
}

/**
 * The set of targets that focus keeps repeating, or null when it moves freely.
 *
 * Going round the whole page passes through the document (-1) once per lap, so a
 * cycle without -1 means that focus cannot get out.
 */
export function findCycle(sequence: readonly number[], total: number): number[] | null {
  const last = sequence.at(-1);
  // One entry is never a cycle. It needs its own check, because lastIndexOf with a
  // negative start counts from the end and would find the entry itself.
  if (last === undefined || last === -1 || sequence.length < 2) return null;
  const previous = sequence.lastIndexOf(last, sequence.length - 2);
  if (previous === -1) return null;
  const lap = sequence.slice(previous + 1);
  if (lap.includes(-1)) return null;
  // Require the lap to repeat, since a page may move focus once by script.
  const before = sequence.slice(previous + 1 - lap.length, previous + 1);
  if (before.length !== lap.length || before.some((v, i) => v !== lap[i])) return null;
  const members = [...new Set(lap)].sort((a, b) => a - b);
  return members.length < total ? members : null;
}

export async function walkFocus(page: Page, maxTabs: number): Promise<Walk> {
  // Keep the element list in the page, so a node is recognised by identity.
  const targets = await page.evaluate(() => {
    const { tabbable, selector } = window.__audit;
    const elements = tabbable();
    (window as unknown as { __targets: HTMLElement[] }).__targets = elements;
    (document.activeElement as HTMLElement | null)?.blur();
    return elements.map((e) => ({
      selector: selector(e),
      positiveTabindex: e.tabIndex > 0,
      inModal: e.closest("dialog:modal, [aria-modal='true']") !== null,
    }));
  });

  const current = () =>
    page.evaluate(() => {
      const list = (window as unknown as { __targets: HTMLElement[] }).__targets;
      let active = document.activeElement;
      while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
      if (!active || active === document.body || active === document.documentElement) return { index: -1, invisible: false };
      let index = list.indexOf(active as HTMLElement);
      // Something focusable that was not there at the start, or is not in the tab order.
      if (index === -1) index = list.push(active as HTMLElement) - 1;

      const look = () => {
        // An indicator may be drawn on a wrapper, for example with :focus-within.
        const parts: string[] = [];
        for (let e: Element | null = active, i = 0; e && i < 3; e = window.__audit.parent(e), i++) {
          for (const pseudo of [null, "::before", "::after"]) {
            const s = getComputedStyle(e, pseudo);
            const outline = s.outlineStyle === "none" || parseFloat(s.outlineWidth) === 0 ? "" : `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`;
            parts.push(outline, s.boxShadow, s.borderColor, s.borderWidth, s.backgroundColor, s.color, s.textDecorationLine, s.opacity, s.transform);
          }
        }
        return parts.join("|");
      };
      const element = active as HTMLElement;
      const style = document.createElement("style");
      style.textContent = "*, *::before, *::after { transition: none !important; animation: none !important; }";
      document.head.append(style);
      const focused = look();
      element.blur();
      const rest = look();
      element.focus({ preventScroll: true });
      style.remove();
      return { index, invisible: focused === rest };
    });

  const forward: number[] = [];
  const invisible = new Set<number>();
  // Two full laps are enough to see a cycle repeat.
  const limit = Math.min(maxTabs, targets.length * 2 + 3);
  for (let i = 0; i < limit; i++) {
    await page.keyboard.press("Tab");
    const stop = await current();
    forward.push(stop.index);
    if (stop.invisible) invisible.add(stop.index);
    if (findCycle(forward, targets.length)) break;
    if (stop.index === -1 && i > 0 && new Set(forward).size > targets.length) break;
  }

  const added = await page.evaluate(
    (known) =>
      (window as unknown as { __targets: HTMLElement[] }).__targets.slice(known).map((e) => ({
        selector: window.__audit.selector(e),
        positiveTabindex: e.tabIndex > 0,
        inModal: e.closest("dialog:modal, [aria-modal='true']") !== null,
      })),
    targets.length,
  );
  const walk: Walk = { targets: [...targets, ...added], forward, invisible: [...invisible].sort((a, b) => a - b) };

  const cycle = findCycle(forward, targets.length);
  if (cycle) {
    walk.escapedBackwards = false;
    for (let i = 0; i <= cycle.length; i++) {
      await page.keyboard.press("Shift+Tab");
      if (!cycle.includes((await current()).index)) {
        walk.escapedBackwards = true;
        break;
      }
    }
    if (!walk.escapedBackwards) {
      await page.keyboard.press("Escape");
      const after = await current();
      let out = after.index === -1 || !cycle.includes(after.index);
      if (!out) {
        // Escape may only disarm the trap. See if Tab gets out now.
        for (let i = 0; i <= cycle.length && !out; i++) {
          await page.keyboard.press("Tab");
          out = !cycle.includes((await current()).index);
        }
      }
      walk.escapedByKey = out;
    }
  }
  return walk;
}

export function checkFocus(walk: Walk, tabbableCount: number): Finding[] {
  const findings: Finding[] = [];
  const cycle = findCycle(walk.forward, tabbableCount);
  const name = (i: number) => walk.targets[i]!.selector;

  if (cycle && !walk.escapedBackwards) {
    const modal = cycle.every((i) => walk.targets[i]!.inModal);
    if (!walk.escapedByKey) {
      findings.push({
        rule: modal ? "modal-escape" : "focus-trap",
        severity: "error",
        wcag: "2.1.2",
        selector: name(cycle[0]!),
        message: modal
          ? `Focus stays in the dialog and Escape does not close it (${cycle.length} controls).`
          : `Keyboard focus cannot leave ${cycle.length === 1 ? "this control" : `these ${cycle.length} controls`}: ${cycle.map(name).join(", ")}.`,
      });
    }
  } else {
    // Only meaningful when the walk was complete.
    const finished = walk.forward.includes(-1);
    const reached = new Set(walk.forward);
    if (finished) {
      for (let i = 0; i < tabbableCount; i++) {
        if (!reached.has(i)) {
          findings.push({
            rule: "focus-unreachable", severity: "error", wcag: "2.1.1", selector: name(i),
            message: "Tab never reaches this control, although it is focusable.",
          });
        }
      }
    }
  }
  walk.targets.forEach((target, i) => {
    if (target.positiveTabindex) {
      findings.push({
        rule: "tabindex-positive", severity: "warning", wcag: "2.4.3", selector: name(i),
        message: "A tabindex above 0 pulls this control out of the reading order.",
      });
    }
  });
  for (const i of walk.invisible) {
    findings.push({
      rule: "focus-visible", severity: "error", wcag: "2.4.7", selector: name(i),
      message: "Nothing changes visually when this control has keyboard focus.",
    });
  }
  return findings;
}
