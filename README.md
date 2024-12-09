# frontend-a11y-regression-auditor

Command line tool that opens pages in Chromium at several sizes and checks contrast, keyboard focus, ARIA and layout. Results can be compared with a baseline, so a build only fails on new problems.

## Setup

Needs Node 20 or later.

    npm install
    npx playwright install chromium
    npm run build

To use a Chrome that is already installed, set `CHROME_PATH` to its executable.

## Usage

One page:

    node dist/main.js --url http://localhost:3000

Several pages, with a config file:

    cp a11y.config.example.json a11y.config.json
    node dist/main.js

This prints the problems and writes `report.json` and `report.html` to `a11y-report/`.

For an existing site with known problems, record them once and commit the file:

    node dist/main.js --baseline a11y-baseline.json --update-baseline
    node dist/main.js --baseline a11y-baseline.json

The second command fails only on problems that are not in the baseline, or that now show up at a size where they did not before. Problems are recognized by page, rule and selector, not by message.

Exit codes: 0 for no failures, 1 for problems, 2 when a page could not be audited. Warnings fail the run only with `--warnings`.

## Config

| Key | Default | |
|---|---|---|
| `baseUrl` | none | Needed when page URLs are relative |
| `pages` | required | `url`, optional `name`, optional `actions` to run first: `click`, `fill` with `value`, `press`, `waitFor` |
| `viewports` | 375, 768 and 1280 px wide | `name`, `width`, `height` |
| `level` | `AA` | `AA` or `AAA`, for contrast |
| `maxTabs` | 200 | Limit for the keyboard walk. Raise it on pages with more controls |
| `maxShift` | 0.1 | Cumulative layout shift allowed while loading |
| `layoutTolerance` | 8 | Pixels a block may move against the baseline |
| `settleMs` | 300 | Wait after load and after actions |
| `ignore` | none | `rule` (or `*`), `reason`, optional `selector` and `page`. A selector also covers what is inside it |

## Rules

| Rule | WCAG | Reports |
|---|---|---|
| `contrast` | 1.4.3, 1.4.6 | Text below the required ratio, with a color that would pass |
| `focus-trap`, `modal-escape` | 2.1.2 | Focus that neither Tab, Shift+Tab nor Escape gets out of |
| `focus-unreachable` | 2.1.1 | Focusable controls that Tab skips |
| `focus-visible` | 2.4.7 | Controls that look the same with focus |
| `tabindex-positive` | 2.4.3 | tabindex above 0 (warning) |
| `aria-role`, `aria-attribute`, `aria-value`, `aria-required`, `aria-hidden-focus` | 4.1.2 | Invalid roles, attributes and values, missing required attributes, hidden controls that take focus |
| `aria-reference`, `aria-context` | 1.3.1 | References to missing ids, roles outside their container |
| `name-missing` | 4.1.2, 1.1.1 | Controls and images without a name |
| `overflow` | 1.4.10 | Elements that make the page scroll sideways |
| `target-size` | 2.5.8 | Targets under 24 px without enough space (warning) |
| `overlap` | none | Controls that cover each other |
| `layout-shift` | none | Content that moves during load (warning) |
| `layout-regression` | none | Page blocks that moved since the baseline (warning) |

## How it works

- Focus is tested by pressing Tab, not by reading the markup. A trap is a group of controls that repeats without focus ever returning to the document.
- Contrast is computed from computed styles, with translucent backgrounds and opacity blended. It understands `rgb`, `color(srgb)`, `oklab` and `oklch`.
- Selectors skip ids that look generated, such as `:r1:`, because they change between builds and would make old problems look new.

## Limits

- Text over images and gradients is listed as "not checked" and needs a person to look at it.
- Only open shadow roots are searched, and iframes are not.
- Accessible names cover the common cases, not the whole specification.
- Automated checks find only part of all accessibility problems. An empty report does not mean that a page conforms.

## Tests

    npm test

The tests start Chromium against local fixtures, including a React dialog.
