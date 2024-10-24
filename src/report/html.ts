import type { Comparison } from "../baseline.js";
import type { PageResult, Violation } from "../types.js";

/** Page content ends up in the report, so everything has to be escaped. */
export const escape = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function criterion(wcag: string | null): string {
  return wcag ? `WCAG ${wcag}` : "Not a WCAG rule";
}

function row(v: Violation, isNew: boolean): string {
  return `<tr data-severity="${v.severity}">
<td>${v.severity === "error" ? "Error" : "Warning"}${isNew ? ' <strong class="new">new</strong>' : ""}</td>
<td>${escape(v.rule)}<br><small>${escape(criterion(v.wcag))}</small></td>
<td>${escape(v.message)}<br><code>${escape(v.selector)}</code></td>
<td>${escape(v.viewports.join(", "))}</td>
</tr>`;
}

export function toHtml(results: readonly PageResult[], comparison: Comparison, hasBaseline: boolean, date: Date): string {
  const added = new Set(comparison.added);
  const sections = results.map((result) => {
    const rows = result.violations.map((v) => row(v, hasBaseline && added.has(v))).join("\n");
    const notes = result.notes.length
      ? `<details><summary>${result.notes.length} not checked automatically</summary><ul>${result.notes.map((n) => `<li>${escape(n)}</li>`).join("")}</ul></details>`
      : "";
    const table = result.violations.length
      ? `<div class="scroll" tabindex="0" role="region" aria-label="Problems on ${escape(result.page)}"><table>
<thead><tr><th scope="col">Severity</th><th scope="col">Rule</th><th scope="col">Problem</th><th scope="col">Viewports</th></tr></thead>
<tbody>${rows}</tbody></table></div>`
      : "<p>No problems found.</p>";
    return `<section><h2>${escape(result.page)}</h2><p><a href="${escape(result.url)}">${escape(result.url)}</a></p>${table}${notes}</section>`;
  });
  const all = results.flatMap((r) => r.violations);
  const errors = all.filter((v) => v.severity === "error").length;
  const fixed = comparison.fixed.length
    ? `<section><h2>Fixed since the baseline</h2><ul>${comparison.fixed
        .map((v) => `<li>${escape(v.page)}: ${escape(v.rule)} on <code>${escape(v.selector)}</code></li>`)
        .join("")}</ul></section>`
    : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Accessibility report</title>
<style>
:root { color-scheme: light dark; --line: light-dark(#d0d4d9, #3b4046); --muted: light-dark(#555b62, #a9afb6); --new: light-dark(#a3210f, #ff9d8f); }
body { font: 15px/1.5 system-ui, sans-serif; max-width: 70rem; margin: 2rem auto; padding: 0 1rem; }
h1 { font-size: 1.5rem; } h2 { font-size: 1.15rem; margin-top: 2.5rem; }
.scroll { overflow-x: auto; }
table { border-collapse: collapse; width: 100%; }
th, td { text-align: left; vertical-align: top; padding: .5rem .75rem .5rem 0; border-top: 1px solid var(--line); }
th { border-top: 0; font-weight: 600; }
code { font-size: .85em; overflow-wrap: anywhere; } small { color: var(--muted); }
.new { color: var(--new); }
</style>
</head>
<body>
<h1>Accessibility report</h1>
<p>${escape(date.toISOString().slice(0, 16).replace("T", " "))} UTC. ${errors} errors and ${all.length - errors} warnings on ${results.length} pages.${
    hasBaseline ? ` ${comparison.added.length} are new, ${comparison.fixed.length} were fixed.` : ""
  }</p>
${sections.join("\n")}
${fixed}
</body>
</html>
`;
}
