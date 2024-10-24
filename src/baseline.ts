import { createHash } from "node:crypto";
import type { Finding, LayoutSnapshot, PageResult, Violation } from "./types.js";

/**
 * Identity of a violation across runs. Messages are left out, since they hold
 * numbers that change with every small style edit.
 */
export function fingerprint(page: string, finding: Finding): string {
  return createHash("sha256")
    .update([page, finding.rule, finding.selector, finding.key ?? ""].join("\n"))
    .digest("hex")
    .slice(0, 16);
}

/** Join the same finding from several viewports into one entry. */
export function merge(page: string, perViewport: readonly { viewport: string; findings: readonly Finding[] }[]): Violation[] {
  const merged = new Map<string, Violation>();
  for (const { viewport, findings } of perViewport) {
    for (const finding of findings) {
      const id = fingerprint(page, finding);
      const known = merged.get(id);
      if (!known) merged.set(id, { ...finding, page, viewports: [viewport], fingerprint: id });
      else if (!known.viewports.includes(viewport)) known.viewports.push(viewport);
    }
  }
  return [...merged.values()].sort(
    (a, b) => a.severity.localeCompare(b.severity) || a.rule.localeCompare(b.rule) || a.selector.localeCompare(b.selector),
  );
}

export interface Baseline {
  version: 1;
  violations: { fingerprint: string; page: string; rule: string; selector: string; viewports: string[] }[];
  layouts: Record<string, Record<string, LayoutSnapshot>>;
}

export function createBaseline(results: readonly PageResult[]): Baseline {
  return {
    version: 1,
    violations: results.flatMap((r) =>
      r.violations
        // These compare against the baseline, so they cannot be part of one.
        .filter((v) => v.rule !== "layout-regression")
        .map(({ fingerprint: id, page, rule, selector, viewports }) => ({ fingerprint: id, page, rule, selector, viewports })),
    ),
    layouts: Object.fromEntries(results.map((r) => [r.page, r.layouts])),
  };
}

export function parseBaseline(input: unknown): Baseline {
  const baseline = input as Baseline | null;
  if (baseline?.version !== 1 || !Array.isArray(baseline.violations) || typeof baseline.layouts !== "object") {
    throw new Error("not a baseline file written by this version");
  }
  return baseline;
}

export interface Comparison {
  added: Violation[];
  known: Violation[];
  fixed: Baseline["violations"];
}

export function compareBaseline(results: readonly PageResult[], baseline: Baseline | null): Comparison {
  const before = new Map(baseline?.violations.map((v) => [v.fingerprint, v]));
  const current = results.flatMap((r) => r.violations);
  const now = new Set(current.map((v) => v.fingerprint));
  const audited = new Set(results.map((r) => r.page));
  // A known problem that spreads to another viewport is a regression as well.
  const isKnown = (v: Violation) => {
    const old = before.get(v.fingerprint);
    return old !== undefined && v.viewports.every((name) => old.viewports.includes(name));
  };
  return {
    added: current.filter((v) => !isKnown(v)),
    known: current.filter(isKnown),
    // Pages that were skipped in this run say nothing about what is fixed.
    fixed: (baseline?.violations ?? []).filter((v) => audited.has(v.page) && !now.has(v.fingerprint)),
  };
}
