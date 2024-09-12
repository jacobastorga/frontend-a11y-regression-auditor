export type Severity = "error" | "warning";

/** What a rule reports. The runner adds where it was found. */
export interface Finding {
  rule: string;
  severity: Severity;
  /** WCAG 2.2 success criterion, or null for checks that go beyond it. */
  wcag: string | null;
  selector: string;
  message: string;
  /** Distinguishes several findings of one rule on one element. Part of the fingerprint. */
  key?: string;
}

export interface Violation extends Finding {
  page: string;
  viewports: string[];
  fingerprint: string;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Viewport {
  name: string;
  width: number;
  height: number;
}

/** Positions of the main page blocks, kept in the baseline. */
export type LayoutSnapshot = Record<string, Rect>;

export interface PageResult {
  page: string;
  url: string;
  violations: Violation[];
  layouts: Record<string, LayoutSnapshot>;
  /** Things that could not be checked, for example text over an image. */
  notes: string[];
}
