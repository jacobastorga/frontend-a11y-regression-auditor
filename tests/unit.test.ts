import { compareBaseline, createBaseline, fingerprint, merge, parseBaseline } from "../src/baseline.js";
import { contrast, over, parseColor, suggest, toHex } from "../src/color.js";
import { parseConfig } from "../src/config.js";
import { escape, toHtml } from "../src/report/html.js";
import { checkValue } from "../src/rules/aria-spec.js";
import { checkContrast, isLarge, type TextSample } from "../src/rules/contrast.js";
import { findCycle } from "../src/rules/focus.js";
import { compareLayouts, crowded, largestBurst } from "../src/rules/layout.js";
import { isIgnored } from "../src/runner.js";
import type { Finding, PageResult } from "../src/types.js";

const color = (value: string) => parseColor(value)!;

describe("colour", () => {
  it("matches the known WCAG ratios", () => {
    expect(contrast(color("rgb(0, 0, 0)"), color("rgb(255, 255, 255)"))).toBeCloseTo(21);
    expect(contrast(color("rgb(119, 119, 119)"), color("rgb(255, 255, 255)"))).toBeCloseTo(4.478, 2);
  });

  it.each([
    ["rgba(255, 0, 0, 0.5)", "#ff0000", 0.5],
    ["rgb(100% 0% 0% / 50%)", "#ff0000", 0.5],
    ["color(srgb 0 0.5 1)", "#0080ff", 1],
    ["oklch(0.627955 0.257683 29.2339)", "#ff0000", 1],
    ["oklab(1 0 0)", "#ffffff", 1],
    ["oklch(0.623 0.214 259.815)", "#2b7fff", 1],
    ["oklch(0% none none)", "#000000", 1],
    ["transparent", "#000000", 0],
  ])("parses %s", (value, hex, alpha) => {
    expect(toHex(color(value))).toBe(hex);
    expect(color(value).a).toBeCloseTo(alpha);
  });

  it("does not guess at formats it does not know", () => {
    expect(parseColor("color(display-p3 1 0 0)")).toBeNull();
    expect(parseColor("rgb(1)")).toBeNull();
    expect(parseColor("inherit")).toBeNull();
  });

  it("composites translucent layers", () => {
    expect(toHex(over(color("rgba(0, 0, 0, 0.5)"), color("rgb(255, 255, 255)")))).toBe("#808080");
    expect(over(color("transparent"), color("transparent")).a).toBe(0);
  });

  it("suggests the nearest colour that passes", () => {
    const white = color("rgb(255, 255, 255)");
    const hex = suggest(color("rgb(153, 153, 153)"), white, 4.5)!;
    const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    expect(contrast(color(`rgb(${channels.join(",")})`), white)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(color(`rgb(${channels.join(",")})`), white)).toBeLessThan(4.8);
    expect(suggest(white, color("rgb(128, 128, 128)"), 7)).toBeNull();
  });
});

describe("contrast rule", () => {
  const sample = (extra: Partial<TextSample>): TextSample => ({
    selector: "p", text: "x", color: "rgb(119, 119, 119)", backgrounds: [{ color: "rgb(255, 255, 255)", opacity: 1 }],
    opacity: 1, overImage: false, fontSize: 16, fontWeight: 400, ...extra,
  });

  it("does not round a failure up to a pass", () => {
    const [finding] = checkContrast([sample({})], "AA").findings;
    expect(finding?.message).toContain("contrast 4.47, needs 4.5");
  });

  it("uses the limits for large text", () => {
    expect(isLarge({ fontSize: 18.6, fontWeight: 700 })).toBe(false);
    expect(isLarge({ fontSize: 18.67, fontWeight: 700 })).toBe(true);
    expect(checkContrast([sample({ fontSize: 24 })], "AA").findings).toEqual([]);
    expect(checkContrast([sample({ fontSize: 24 })], "AAA").findings).toHaveLength(1);
  });

  it("falls back to a white canvas", () => {
    const see = checkContrast([sample({ color: "rgb(255, 255, 255)", backgrounds: [{ color: "rgba(0, 0, 0, 0)", opacity: 1 }] })], "AA");
    expect(see.findings[0]?.message).toContain("contrast 1.00");
  });
});

describe("findCycle", () => {
  it.each([
    ["leaves the page each lap", [0, 1, 2, -1, 0, 1, 2, -1], 3, null],
    ["stuck on one control", [0, 1, 1, 1], 3, [1]],
    ["stuck between two", [0, 1, 2, 1, 2, 1], 4, [1, 2]],
    ["not repeated yet", [0, 1, 2, 1], 4, null],
    ["covers everything", [0, 1, 0, 1, 0], 2, null],
    ["a single press", [0], 3, null],
    ["empty", [], 0, null],
  ])("%s", (_, sequence, total, expected) => {
    expect(findCycle(sequence, total)).toEqual(expected);
  });
});

describe("layout", () => {
  const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

  it("sums shifts into sessions", () => {
    const at = (time: number, value: number) => ({ time, value });
    expect(largestBurst([at(0, 0.1), at(500, 0.1), at(3000, 0.15)])).toEqual({ score: 0.2, from: 0, to: 2 });
    const long = Array.from({ length: 12 }, (_, i) => at(i * 600, 0.1));
    expect(largestBurst(long).score).toBeCloseTo(0.9);
    expect(largestBurst([]).score).toBe(0);
  });

  it("applies the spacing exception for small targets", () => {
    expect(crowded(rect(0, 0, 14, 14), [rect(20, 0, 14, 14)])).toBe(true);
    expect(crowded(rect(0, 0, 14, 14), [rect(24, 0, 14, 14)])).toBe(false);
    expect(crowded(rect(0, 0, 14, 14), [rect(16, 0, 100, 40)])).toBe(true);
    expect(crowded(rect(0, 0, 14, 14), [])).toBe(false);
  });

  it("ignores movement inside the tolerance", () => {
    const before = { main: rect(0, 0, 100, 100) };
    expect(compareLayouts(before, { main: rect(8, 0, 100, 100), extra: rect(0, 0, 1, 1) }, 8)).toEqual([]);
    expect(compareLayouts(before, { main: rect(9, 0, 100, 100) }, 8)[0]?.message).toContain("x 0 to 9");
  });
});

describe("ARIA values", () => {
  it.each([
    ["aria-hidden", "true", true], ["aria-hidden", "1", false], ["aria-checked", "mixed", true],
    ["aria-selected", "mixed", false], ["aria-current", "page", true], ["aria-current", "yes", false],
    ["aria-level", "2.5", false], ["aria-valuenow", "2.5", true], ["aria-valuenow", "", false],
    ["aria-relevant", "additions text", true], ["aria-relevant", "additions words", false],
    ["aria-activedescendant", "a b", false], ["aria-label", "anything", true],
  ])("%s=%s", (attribute, value, valid) => {
    expect(checkValue(attribute, value) === null).toBe(valid);
  });
});

describe("baseline", () => {
  const finding = (extra: Partial<Finding> = {}): Finding => ({
    rule: "contrast", severity: "error", wcag: "1.4.3", selector: "#a", message: "4.1", ...extra,
  });
  const result = (viewports: string[], ...findings: Finding[]): PageResult => ({
    page: "home", url: "http://x/", layouts: {}, notes: [],
    violations: merge("home", viewports.map((viewport) => ({ viewport, findings }))),
  });

  it("merges viewports and ignores the message", () => {
    const [v, ...rest] = result(["mobile", "desktop"], finding()).violations;
    expect(rest).toEqual([]);
    expect(v?.viewports).toEqual(["mobile", "desktop"]);
    expect(fingerprint("home", finding({ message: "3.9" }))).toBe(v?.fingerprint);
    expect(fingerprint("home", finding({ key: "k" }))).not.toBe(v?.fingerprint);
  });

  it("separates new, known and fixed", () => {
    const old = createBaseline([result(["mobile"], finding(), finding({ selector: "#gone" }))]);
    const now = compareBaseline([result(["mobile"], finding(), finding({ selector: "#new" }))], old);
    expect(now.added.map((v) => v.selector)).toEqual(["#new"]);
    expect(now.known.map((v) => v.selector)).toEqual(["#a"]);
    expect(now.fixed.map((v) => v.selector)).toEqual(["#gone"]);
  });

  it("treats a known problem at a new size as new", () => {
    const old = createBaseline([result(["mobile"], finding())]);
    expect(compareBaseline([result(["mobile", "desktop"], finding())], old).added).toHaveLength(1);
  });

  it("does not call problems on skipped pages fixed", () => {
    const old = createBaseline([result(["mobile"], finding())]);
    expect(compareBaseline([], old).fixed).toEqual([]);
    expect(() => parseBaseline({ version: 2 })).toThrow("baseline");
  });

  it("applies ignore rules by prefix", () => {
    const inside = finding({ selector: "#chat > button" });
    const rule = { rule: "contrast", selector: "#chat", reason: "vendor" };
    expect(isIgnored(inside, "home", [rule])).toBe(true);
    expect(isIgnored(finding({ selector: "#chatbox" }), "home", [rule])).toBe(false);
    expect(isIgnored(inside, "home", [{ ...rule, page: "other" }])).toBe(false);
  });

  it("escapes page content in the report", () => {
    const r = result(["mobile"], finding({ message: '<img src=x onerror="alert(1)">' }));
    const html = toHtml([r], { added: r.violations, known: [], fixed: [] }, true, new Date(0));
    expect(html).not.toContain("<img");
    expect(html).toContain("1970-01-01 00:00 UTC. 1 errors");
    expect(escape("a'b")).toBe("a&#39;b");
  });
});

describe("config", () => {
  const page = { url: "https://example.com/a" };

  it("fills in defaults", () => {
    const config = parseConfig({ baseUrl: "https://example.com", pages: [{ url: "/orders" }] });
    expect(config.pages[0]).toEqual({ name: "/orders", url: "https://example.com/orders", actions: [] });
    expect(config.viewports).toHaveLength(3);
  });

  it.each([
    [[], "JSON object"],
    [{ pages: [] }, "pages is empty"],
    [{ pages: [{ url: "/a" }] }, "no baseUrl"],
    [{ pages: [{ url: "javascript:alert(1)" }] }, "http, https or file"],
    [{ pages: [page], viewport: [] }, 'unknown key "viewport"'],
    [{ pages: [page, page] }, "two pages"],
    [{ pages: [page], level: "A" }, "level"],
    [{ pages: [page], maxShift: "0.1" }, "maxShift"],
    [{ pages: [{ ...page, actions: [{ hover: "x" }] }] }, "one of click"],
    [{ pages: [page], viewports: [{ name: "x", width: 10, height: 800 }] }, "viewports[0].width"],
    [{ pages: [page], ignore: [{ rule: "contrast" }] }, "reason"],
  ])("rejects %j", (input, message) => {
    expect(() => parseConfig(input)).toThrow(message);
  });
});
