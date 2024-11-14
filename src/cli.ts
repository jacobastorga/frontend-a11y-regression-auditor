import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { compareBaseline, createBaseline, parseBaseline, type Baseline } from "./baseline.js";
import { ConfigError, parseConfig } from "./config.js";
import { toHtml } from "./report/html.js";
import { launch } from "./launch.js";
import { auditPage } from "./runner.js";
import type { PageResult } from "./types.js";

const USAGE = `Usage: a11y-audit [options]

  -c, --config <file>     default a11y.config.json
  -u, --url <url>         audit one page without a config file
  -o, --out <dir>         report directory, default a11y-report
  -b, --baseline <file>   fail only on problems that are not in this file
      --update-baseline   write the current problems to the baseline file
      --warnings          fail on warnings too
  -h, --help

Exit codes: 0 no failures, 1 problems found, 2 the audit could not run.`;

async function readJson(file: string): Promise<unknown> {
  const content = await readFile(file, "utf8");
  try {
    return JSON.parse(content) as unknown;
  } catch (error) {
    throw new ConfigError(`${file} is not valid JSON: ${(error as Error).message}`);
  }
}

export async function main(argv: string[], print: (line: string) => void = console.log): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      config: { type: "string", short: "c", default: "a11y.config.json" },
      url: { type: "string", short: "u" },
      out: { type: "string", short: "o", default: "a11y-report" },
      baseline: { type: "string", short: "b" },
      "update-baseline": { type: "boolean", default: false },
      warnings: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) {
    print(USAGE);
    return 0;
  }
  if (values["update-baseline"] && !values.baseline) throw new ConfigError("--update-baseline needs --baseline <file>");
  const config = parseConfig(values.url ? { pages: [{ url: values.url }] } : await readJson(values.config));

  let baseline: Baseline | null = null;
  if (values.baseline && !values["update-baseline"]) baseline = parseBaseline(await readJson(values.baseline));

  const browser = await launch();
  const results: PageResult[] = [];
  const failures: string[] = [];
  try {
    for (const page of config.pages) {
      try {
        results.push(await auditPage(browser, page, config, baseline));
      } catch (error) {
        // Carry on, so one broken page does not hide the results of the others.
        failures.push(`${page.name}: ${(error as Error).message.split("\n")[0]}`);
      }
    }
  } finally {
    await browser.close();
  }

  const comparison = compareBaseline(results, baseline);
  await mkdir(values.out, { recursive: true });
  await writeFile(
    path.join(values.out, "report.json"),
    JSON.stringify({ results, added: comparison.added.map((v) => v.fingerprint), fixed: comparison.fixed, failures }, null, 2),
  );
  await writeFile(path.join(values.out, "report.html"), toHtml(results, comparison, baseline !== null, new Date()));

  for (const v of comparison.added) {
    print(`${v.severity}  ${v.page}  ${v.rule}  ${v.selector}  [${v.viewports.join(", ")}]\n    ${v.message}`);
  }
  print(
    `${comparison.added.length} ${baseline ? "new " : ""}${comparison.added.length === 1 ? "problem" : "problems"}` +
      (baseline ? `, ${comparison.known.length} known, ${comparison.fixed.length} fixed` : "") +
      `. Report: ${path.join(values.out, "report.html")}`,
  );
  for (const failure of failures) print(`could not audit ${failure}`);

  if (failures.length > 0) return 2;
  if (values["update-baseline"] && values.baseline) {
    await writeFile(values.baseline, `${JSON.stringify(createBaseline(results), null, 2)}\n`);
    print(`Baseline written to ${values.baseline}`);
    return 0;
  }
  return comparison.added.some((v) => v.severity === "error" || values.warnings) ? 1 : 0;
}
