import type { Page } from "playwright";
import type { Finding } from "../types.js";
import { ABSTRACT_ROLES, ATTRIBUTES, checkValue, CONTEXT, NAMED, REQUIRED, ROLES } from "./aria-spec.js";

export interface AriaNode {
  selector: string;
  tag: string;
  /** Tokens of the role attribute, empty when there is none. */
  roles: string[];
  /** Role the element has without a role attribute, for the tags that matter here. */
  implicitRole: string | null;
  attributes: Record<string, string>;
  /** Ids mentioned in id reference attributes that match nothing. */
  dangling: { attribute: string; id: string }[];
  /** Roles of all ancestors, explicit or implicit. */
  ancestors: string[];
  name: string;
  visible: boolean;
  focusable: boolean;
  /** Hidden from assistive technology by itself or an ancestor. */
  hidden: boolean;
  /** Native state that satisfies aria-checked and the like. */
  native: boolean;
}

export async function collectAria(page: Page): Promise<AriaNode[]> {
  return page.evaluate(() => {
    const { selector, visible, name, parent, all, tabbable } = window.__audit;
    const REFERENCES = ["aria-activedescendant", "aria-controls", "aria-describedby", "aria-details", "aria-errormessage", "aria-flowto", "aria-labelledby", "aria-owns"];
    const inputs: Record<string, string> = {
      checkbox: "checkbox", radio: "radio", range: "slider", number: "spinbutton", search: "searchbox",
      submit: "button", reset: "button", button: "button", image: "button",
      text: "textbox", email: "textbox", tel: "textbox", url: "textbox", password: "textbox",
    };
    const simple: Record<string, string> = {
      button: "button", textarea: "textbox", dialog: "dialog", ul: "list", ol: "list", li: "listitem", tr: "row",
      nav: "navigation", main: "main", progress: "progressbar", meter: "meter", table: "table",
      h1: "heading", h2: "heading", h3: "heading", h4: "heading", h5: "heading", h6: "heading",
    };
    const implicit = (e: Element): string | null => {
      if (e instanceof HTMLInputElement) return inputs[e.type] ?? null;
      if (e.localName === "a" || e.localName === "area") return e.hasAttribute("href") ? "link" : null;
      if (e.localName === "img") return e.getAttribute("alt") === "" ? "presentation" : "img";
      if (e instanceof HTMLSelectElement) return e.multiple || e.size > 1 ? "listbox" : "combobox";
      return simple[e.localName] ?? null;
    };
    const roles = (e: Element) => (e.getAttribute("role") ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    const stops = new Set<Element>(tabbable());

    const nodes: AriaNode[] = [];
    for (const element of all()) {
      const attributes: Record<string, string> = {};
      for (const { name: key, value } of element.attributes) if (key.startsWith("aria-")) attributes[key] = value;
      const role = implicit(element);
      if (!element.hasAttribute("role") && Object.keys(attributes).length === 0 && !role && !stops.has(element)) continue;

      const root = element.getRootNode() as Document | ShadowRoot;
      const dangling = REFERENCES.flatMap((attribute) =>
        (attributes[attribute] ?? "")
          .split(/\s+/)
          .filter((id) => id && !root.getElementById(id))
          .map((id) => ({ attribute, id })),
      );
      const ancestors: string[] = [];
      let hidden = element.getAttribute("aria-hidden") === "true";
      for (let e = parent(element); e; e = parent(e)) {
        const own = roles(e)[0] ?? implicit(e);
        if (own) ancestors.push(own);
        if (e.getAttribute("aria-hidden") === "true") hidden = true;
      }
      // aria-owns can supply the container from elsewhere in the page.
      if (element.id) {
        for (const owner of root.querySelectorAll(`[aria-owns~="${CSS.escape(element.id)}"]`)) {
          const own = roles(owner)[0] ?? implicit(owner);
          if (own) ancestors.push(own);
        }
      }
      nodes.push({
        selector: selector(element),
        tag: element.localName,
        roles: roles(element),
        implicitRole: role,
        attributes,
        dangling,
        ancestors,
        name: name(element),
        visible: visible(element),
        focusable: stops.has(element),
        hidden,
        native: element instanceof HTMLInputElement || element instanceof HTMLSelectElement || /^h[1-6]$|^(meter|progress)$/.test(element.localName),
      });
    }
    return nodes;
  });
}

export function checkAria(nodes: readonly AriaNode[]): Finding[] {
  const findings: Finding[] = [];
  for (const node of nodes) {
    const report = (rule: string, wcag: string, message: string, key?: string, severity: Finding["severity"] = "error") =>
      findings.push({ rule, severity, wcag, selector: node.selector, message, ...(key ? { key } : {}) });

    // Several roles are a fallback list, and browsers use the first they know.
    const role = node.roles.find((r) => ROLES.has(r)) ?? (node.roles.length === 0 ? node.implicitRole : null);
    for (const r of node.roles) {
      if (ABSTRACT_ROLES.has(r)) report("aria-role", "4.1.2", `role "${r}" is abstract and has no effect.`, r);
      else if (!ROLES.has(r) && !/^(doc|graphics)-/.test(r)) report("aria-role", "4.1.2", `role "${r}" does not exist.`, r);
    }

    for (const [attribute, value] of Object.entries(node.attributes)) {
      if (!(attribute in ATTRIBUTES)) {
        report("aria-attribute", "4.1.2", `${attribute} is not an ARIA attribute.`, attribute);
        continue;
      }
      const problem = checkValue(attribute, value);
      if (problem) report("aria-value", "4.1.2", `${attribute}="${value}" ${problem}.`, attribute);
    }
    for (const { attribute, id } of node.dangling) {
      // aria-controls often names a panel that is only rendered while open.
      const lazy = attribute === "aria-controls" && node.attributes["aria-expanded"] !== "true" && node.attributes["aria-selected"] !== "true";
      if (!lazy) report("aria-reference", "1.3.1", `${attribute} points to "${id}", which is not on the page.`, `${attribute}:${id}`);
    }

    if (node.hidden) {
      if (node.focusable) report("aria-hidden-focus", "4.1.2", "Focusable, but hidden from screen readers by aria-hidden.");
      continue;
    }
    if (!node.visible || !role) continue;

    if (node.roles.length > 0 && !node.native) {
      for (const attribute of REQUIRED[role] ?? []) {
        if (!(attribute in node.attributes)) report("aria-required", "4.1.2", `role "${role}" needs ${attribute}.`, attribute);
      }
    }
    const context = CONTEXT[role];
    if (context && node.roles.length > 0 && !context.some((c) => node.ancestors.includes(c))) {
      report("aria-context", "1.3.1", `role "${role}" must be inside ${context.map((c) => `"${c}"`).join(" or ")}.`);
    }
    if (NAMED.has(role) && node.name === "") {
      const image = role === "img";
      report("name-missing", image ? "1.1.1" : "4.1.2", image ? "Image has no alternative text." : `This ${role} has no accessible name.`);
    }
  }
  return findings;
}
