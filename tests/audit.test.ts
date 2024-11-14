import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Browser } from "playwright";
import { createBaseline, type Baseline } from "../src/baseline.js";
import { main } from "../src/cli.js";
import { parseConfig, type Action } from "../src/config.js";
import { launch } from "../src/launch.js";
import { auditPage } from "../src/runner.js";
import { serveFixtures } from "./server.js";

let browser: Browser;
let site: Awaited<ReturnType<typeof serveFixtures>>;

beforeAll(async () => {
  browser = await launch();
  site = await serveFixtures();
});
afterAll(async () => {
  await browser?.close();
  await site?.close();
});

const DESKTOP = [{ name: "desktop", width: 1280, height: 800 }];

function audit(file: string, options: { viewports?: unknown; actions?: Action[]; baseline?: Baseline } & Record<string, unknown> = {}) {
  const { actions, baseline, ...rest } = options;
  const config = parseConfig({ baseUrl: site.url, pages: [{ name: "page", url: file, actions }], viewports: DESKTOP, settleMs: 50, ...rest });
  return auditPage(browser, config.pages[0]!, config, baseline ?? null);
}

it("reports nothing on a clean page at any size", async () => {
  const result = await audit("/clean.html", { viewports: undefined });
  expect(result.violations).toEqual([]);
  expect(result.notes).toEqual([]);
});

describe("a broken page", () => {
  let found: Record<string, string[]>;
  let messages: Record<string, string>;
  let notes: string[];

  beforeAll(async () => {
    const result = await audit("/broken.html", { viewports: undefined });
    found = {};
    messages = {};
    for (const v of result.violations) {
      (found[v.rule] ??= []).push(v.selector);
      messages[`${v.rule} ${v.selector}`] = `${v.viewports.join(",")}: ${v.message}`;
    }
    notes = result.notes;
  });

  it.each([
    ["contrast", ["#faded", "#on-panel", "#pale", "#tailwind"]],
    ["focus-visible", ["#no-ring"]],
    ["name-missing", ["#nameless", "#no-alt"]],
    ["tabindex-positive", ["#first"]],
    ["aria-role", ["#abstract", "#bad-role"]],
    ["aria-attribute", ["#bad-attr"]],
    ["aria-value", ["#bad-value"]],
    ["aria-reference", ["#dangling"]],
    ["aria-required", ["#slider"]],
    ["aria-context", ["#lonely"]],
    ["aria-hidden-focus", ["#ghost"]],
    ["target-size", ["#tiny-1", "#tiny-2"]],
    ["overflow", ["#banner"]],
  ])("reports %s", (rule, selectors) => {
    expect(found[rule]).toEqual(selectors);
  });

  it("reports nothing else", () => {
    expect(Object.keys(found)).toHaveLength(13);
  });

  it("only reports the overflow where it happens", () => {
    expect(messages["overflow #banner"]).toMatch(/^mobile:/);
  });

  it("lists text that needs a person to look at it", () => {
    expect(notes).toEqual(["contrast not checked, #photo: text over an image or gradient"]);
  });
});

describe("focus traps", () => {
  const traps = async (mode: string) =>
    (await audit(`/trap.html?mode=${mode}`)).violations.filter((v) => v.rule === "focus-trap");

  it("reports a trap that nothing gets out of", async () => {
    const [trap, ...rest] = await traps("full");
    expect(rest).toEqual([]);
    expect(trap?.message).toContain("these 2 controls: #one, #two");
  });

  it("accepts a cycle that Shift+Tab or Escape leaves", async () => {
    expect(await traps("forward")).toEqual([]);
    expect(await traps("escape")).toEqual([]);
  });

  it("accepts a React dialog that closes with Escape and reports one that does not", async () => {
    const actions = [{ click: "#open" }];
    expect((await audit("/react.html", { actions })).violations).toEqual([]);
    const { violations } = await audit("/react.html?broken", { actions });
    expect(violations.map((v) => v.rule)).toEqual(["modal-escape"]);
  });
});

it("reports content that moves after it was painted", async () => {
  const { violations } = await audit("/shift.html", { settleMs: 500 });
  expect(violations).toMatchObject([{ rule: "layout-shift", selector: "#content" }]);
});

it("reports blocks that moved since the baseline", async () => {
  const before = createBaseline([await audit("/clean.html")]);
  expect((await audit("/clean.html", { baseline: before })).violations).toEqual([]);
  before.layouts.page!.desktop!["#gone"] = { x: 0, y: 0, width: 10, height: 10 };
  before.layouts.page!.desktop!["body > main"]!.y += 50;
  const { violations } = await audit("/clean.html", { baseline: before });
  expect(violations.map((v) => [v.rule, v.selector])).toEqual([
    ["layout-regression", "#gone"],
    ["layout-regression", "body > main"],
  ]);
});

describe("command line", () => {
  let dir: string;
  beforeEach(async () => (dir = await mkdtemp(path.join(tmpdir(), "audit-"))));
  afterEach(() => rm(dir, { recursive: true }));

  const run = async (pages: string[], ...args: string[]) => {
    const file = path.join(dir, "config.json");
    await writeFile(file, JSON.stringify({ baseUrl: site.url, settleMs: 0, viewports: DESKTOP, pages: pages.map((url) => ({ url })) }));
    const lines: string[] = [];
    const code = await main(["-c", file, "-o", path.join(dir, "out"), ...args], (line) => lines.push(line));
    return { code, output: lines.join("\n") };
  };

  it("fails on problems, then passes once they are in the baseline", async () => {
    const baseline = path.join(dir, "baseline.json");
    expect((await run(["/broken.html"])).code).toBe(1);
    expect((await run(["/broken.html"], "-b", baseline, "--update-baseline")).code).toBe(0);
    const again = await run(["/broken.html"], "-b", baseline);
    expect(again.code).toBe(0);
    expect(again.output).toMatch(/^0 new problems, \d+ known, 0 fixed/);
    const html = await readFile(path.join(dir, "out", "report.html"), "utf8");
    expect(html).toContain("Pale text");
  });

  it("does not call a missing page clean, and still audits the others", async () => {
    const { code, output } = await run(["/missing.html", "/clean.html"]);
    expect(code).toBe(2);
    expect(output).toContain("could not audit /missing.html");
    const report = JSON.parse(await readFile(path.join(dir, "out", "report.json"), "utf8"));
    expect(report.results.map((r: { page: string }) => r.page)).toEqual(["/clean.html"]);
  });

  it("prints help and rejects an update without a file", async () => {
    expect((await run([], "--help")).output).toContain("Usage");
    await expect(run(["/clean.html"], "--update-baseline")).rejects.toThrow("--baseline");
  });
});
