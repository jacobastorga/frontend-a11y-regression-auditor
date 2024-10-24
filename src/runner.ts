import type { Browser, Page } from "playwright";
import { merge, type Baseline } from "./baseline.js";
import { installHelpers } from "./browser.js";
import type { Action, Config, Ignore, PageConfig } from "./config.js";
import { checkAria, collectAria } from "./rules/aria.js";
import { checkContrast, collectText } from "./rules/contrast.js";
import { checkFocus, walkFocus } from "./rules/focus.js";
import { checkLayout, collectLayout, compareLayouts, observeShifts } from "./rules/layout.js";
import type { Finding, LayoutSnapshot, PageResult, Viewport } from "./types.js";

async function perform(page: Page, action: Action): Promise<void> {
  if ("click" in action) await page.click(action.click);
  else if ("fill" in action) await page.fill(action.fill, action.value);
  else if ("press" in action) await page.keyboard.press(action.press);
  else await page.waitForSelector(action.waitFor);
}

export function isIgnored(finding: Finding, page: string, rules: readonly Ignore[]): boolean {
  return rules.some(
    (r) =>
      (r.rule === "*" || r.rule === finding.rule) &&
      (r.page === undefined || r.page === page) &&
      // Matching a prefix ignores everything inside a widget, for example an embed.
      (r.selector === undefined || finding.selector === r.selector || finding.selector.startsWith(`${r.selector} `)),
  );
}

async function auditViewport(
  browser: Browser, target: PageConfig, viewport: Viewport, config: Config,
): Promise<{ findings: Finding[]; layout: LayoutSnapshot; notes: string[] }> {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    // Freeze animation so that measurements are repeatable.
    reducedMotion: "reduce",
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    await page.addInitScript(observeShifts);
    const response = await page.goto(target.url, { waitUntil: "load" });
    // Auditing an error page would look like a clean run.
    if (response && !response.ok()) throw new Error(`${target.url} answered with status ${response.status()}`);
    await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => undefined);
    await page.waitForTimeout(config.settleMs);
    await page.evaluate(installHelpers);
    const loaded = await collectLayout(page);
    for (const action of target.actions) await perform(page, action);
    if (target.actions.length > 0) {
      await page.waitForTimeout(config.settleMs);
      // An action may have loaded a new document.
      await page.evaluate(installHelpers);
    }

    const layout = target.actions.length > 0 ? { ...(await collectLayout(page)), shift: loaded.shift } : loaded;
    const contrast = checkContrast(await collectText(page), config.level);
    const aria = checkAria(await collectAria(page));
    // Last, because it changes focus and may close dialogs.
    const walk = await walkFocus(page, config.maxTabs);
    const focus = checkFocus(walk, layout.controls.length);
    return {
      findings: [...contrast.findings, ...aria, ...focus, ...checkLayout(layout, config.maxShift)],
      layout: layout.blocks,
      notes: contrast.unresolved.map((n) => `contrast not checked, ${n}`),
    };
  } finally {
    await context.close();
  }
}

export async function auditPage(browser: Browser, target: PageConfig, config: Config, baseline: Baseline | null): Promise<PageResult> {
  const layouts: Record<string, LayoutSnapshot> = {};
  const notes = new Set<string>();
  const perViewport: { viewport: string; findings: Finding[] }[] = [];
  for (const viewport of config.viewports) {
    const { findings, layout, notes: more } = await auditViewport(browser, target, viewport, config);
    layouts[viewport.name] = layout;
    more.forEach((n) => notes.add(n));
    const old = baseline?.layouts[target.name]?.[viewport.name];
    if (old) findings.push(...compareLayouts(old, layout, config.layoutTolerance));
    perViewport.push({ viewport: viewport.name, findings: findings.filter((f) => !isIgnored(f, target.name, config.ignore)) });
  }
  return { page: target.name, url: target.url, violations: merge(target.name, perViewport), layouts, notes: [...notes] };
}
