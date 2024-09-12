import type { Viewport } from "./types.js";

export type Action =
  | { click: string }
  | { fill: string; value: string }
  | { press: string }
  | { waitFor: string };

export interface PageConfig {
  name: string;
  url: string;
  /** Run before the audit, for example to open a menu or a dialog. */
  actions: Action[];
}

export interface Ignore {
  rule: string;
  selector?: string;
  page?: string;
  reason: string;
}

export interface Config {
  pages: PageConfig[];
  viewports: Viewport[];
  level: "AA" | "AAA";
  maxTabs: number;
  /** Cumulative layout shift above this is reported. */
  maxShift: number;
  /** Pixels a block may move against the baseline. */
  layoutTolerance: number;
  /** Wait after load, so late content can shift the page. */
  settleMs: number;
  ignore: Ignore[];
}

export class ConfigError extends Error {}

export const DEFAULT_VIEWPORTS: Viewport[] = [
  { name: "mobile", width: 375, height: 812 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "desktop", width: 1280, height: 800 },
];

type Raw = Record<string, unknown>;

const isRecord = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);

function text(raw: Raw, key: string, where: string): string {
  const value = raw[key];
  if (typeof value !== "string" || value === "") throw new ConfigError(`${where}.${key} must be a non-empty string`);
  return value;
}

function number(raw: Raw, key: string, fallback: number, min: number, max: number, where = "config"): number {
  const value = raw[key] ?? fallback;
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new ConfigError(`${where}.${key} must be a number from ${min} to ${max}`);
  }
  return value;
}

function list(raw: Raw, key: string, where: string): Raw[] {
  const value = raw[key] ?? [];
  if (!Array.isArray(value) || !value.every(isRecord)) throw new ConfigError(`${where}.${key} must be a list of objects`);
  return value;
}

function onlyKeys(raw: Raw, allowed: readonly string[], where: string): void {
  // A misspelt key would otherwise be ignored without anyone noticing.
  for (const key of Object.keys(raw)) {
    if (!allowed.includes(key)) throw new ConfigError(`${where} has an unknown key "${key}"`);
  }
}

function unique(names: string[], what: string): void {
  const twice = names.find((n, i) => names.indexOf(n) !== i);
  if (twice !== undefined) throw new ConfigError(`two ${what} are named "${twice}"`);
}

function parseAction(raw: Raw, where: string): Action {
  if ("fill" in raw) {
    onlyKeys(raw, ["fill", "value"], where);
    return { fill: text(raw, "fill", where), value: String(raw.value ?? "") };
  }
  for (const kind of ["click", "press", "waitFor"] as const) {
    if (kind in raw) {
      onlyKeys(raw, [kind], where);
      return { [kind]: text(raw, kind, where) } as Action;
    }
  }
  throw new ConfigError(`${where} must have one of click, fill, press, waitFor`);
}

export function parseConfig(input: unknown): Config {
  if (!isRecord(input)) throw new ConfigError("config must be a JSON object");
  onlyKeys(
    input,
    ["baseUrl", "pages", "viewports", "level", "maxTabs", "maxShift", "layoutTolerance", "settleMs", "ignore"],
    "config",
  );
  const base = input.baseUrl === undefined ? undefined : text(input, "baseUrl", "config");
  const pages = list(input, "pages", "config").map((raw, i): PageConfig => {
    const where = `pages[${i}]`;
    onlyKeys(raw, ["name", "url", "actions"], where);
    const given = text(raw, "url", where);
    let url: URL;
    try {
      url = new URL(given, base);
    } catch {
      throw new ConfigError(`${where}.url "${given}" is not absolute and there is no baseUrl`);
    }
    if (!["http:", "https:", "file:"].includes(url.protocol)) throw new ConfigError(`${where}.url must use http, https or file`);
    return {
      name: raw.name === undefined ? url.pathname : text(raw, "name", where),
      url: url.href,
      actions: list(raw, "actions", where).map((a, k) => parseAction(a, `${where}.actions[${k}]`)),
    };
  });
  if (pages.length === 0) throw new ConfigError("config.pages is empty");
  unique(pages.map((p) => p.name), "pages");

  const viewports = list(input, "viewports", "config").map((raw, i): Viewport => {
    const where = `viewports[${i}]`;
    onlyKeys(raw, ["name", "width", "height"], where);
    return {
      name: text(raw, "name", where),
      width: number(raw, "width", 0, 200, 8000, where),
      height: number(raw, "height", 0, 200, 8000, where),
    };
  });
  unique(viewports.map((v) => v.name), "viewports");

  const level = input.level ?? "AA";
  if (level !== "AA" && level !== "AAA") throw new ConfigError('config.level must be "AA" or "AAA"');

  return {
    pages,
    viewports: viewports.length > 0 ? viewports : DEFAULT_VIEWPORTS,
    level,
    maxTabs: number(input, "maxTabs", 200, 1, 5000),
    maxShift: number(input, "maxShift", 0.1, 0, 10),
    layoutTolerance: number(input, "layoutTolerance", 8, 0, 10_000),
    settleMs: number(input, "settleMs", 300, 0, 60_000),
    ignore: list(input, "ignore", "config").map((raw, i) => {
      const where = `ignore[${i}]`;
      onlyKeys(raw, ["rule", "selector", "page", "reason"], where);
      return {
        rule: text(raw, "rule", where),
        reason: text(raw, "reason", where),
        ...(raw.selector === undefined ? {} : { selector: text(raw, "selector", where) }),
        ...(raw.page === undefined ? {} : { page: text(raw, "page", where) }),
      };
    }),
  };
}
