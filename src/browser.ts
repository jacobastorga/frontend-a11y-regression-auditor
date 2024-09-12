/**
 * Helpers installed on `window` in the audited page.
 *
 * Playwright serialises the function, so it must not use anything from outside its
 * own body.
 */

export interface AuditHelpers {
  selector(element: Element): string;
  visible(element: Element): boolean;
  name(element: Element): string;
  parent(element: Element): Element | null;
  all(): Element[];
  tabbable(): HTMLElement[];
}

declare global {
  interface Window {
    __audit: AuditHelpers;
  }
}

export function installHelpers(): void {
  const parent = (element: Element): Element | null => {
    if (element.assignedSlot) return element.assignedSlot;
    if (element.parentElement) return element.parentElement;
    const root = element.getRootNode();
    return root instanceof ShadowRoot ? root.host : null;
  };

  /** Every element, including those in open shadow roots. */
  const all = (): Element[] => {
    const found: Element[] = [];
    const walk = (root: Document | ShadowRoot) => {
      for (const element of root.querySelectorAll("*")) {
        found.push(element);
        if (element.shadowRoot) walk(element.shadowRoot);
      }
    };
    walk(document);
    return found;
  };

  // Ids such as ":r1:", "radix-12" or "input-8f3a9c" change between builds, and a
  // baseline keyed on them would report every finding as new.
  const generated = (id: string) => /[:]|\d{2,}|^(radix|headlessui|mui|react-aria)|_r_/i.test(id);

  const selector = (element: Element): string => {
    const parts: string[] = [];
    let current: Element | null = element;
    while (current && current !== document.documentElement) {
      const root = current.getRootNode() as Document | ShadowRoot;
      const testId = current.getAttribute("data-testid");
      const anchor =
        current.id && !generated(current.id)
          ? `#${CSS.escape(current.id)}`
          : testId
            ? `[data-testid="${CSS.escape(testId)}"]`
            : null;
      if (anchor && root.querySelectorAll(anchor).length === 1) {
        parts.unshift(anchor);
        if (!(root instanceof ShadowRoot)) break;
        current = root.host;
        parts.unshift(">>>");
        continue;
      }
      const tag = current.localName;
      const siblings: Element[] = current.parentElement
        ? [...current.parentElement.children].filter((e) => e.localName === tag)
        : [current];
      parts.unshift(siblings.length > 1 ? `${tag}:nth-of-type(${siblings.indexOf(current) + 1})` : tag);
      if (tag === "body") break;
      if (!current.parentElement && root instanceof ShadowRoot) {
        current = root.host;
        parts.unshift(">>>");
      } else {
        current = current.parentElement;
      }
    }
    return parts.join(" > ").replace(/ > >>> > /g, " >>> ") || element.localName;
  };

  const visible = (element: Element): boolean =>
    element.checkVisibility({ visibilityProperty: true, opacityProperty: true, contentVisibilityAuto: true }) &&
    element.getClientRects().length > 0;

  /** The parts of the accessible name computation that matter in practice. */
  const name = (element: Element, seen = new Set<Element>()): string => {
    if (seen.has(element)) return "";
    seen.add(element);
    const root = element.getRootNode() as Document | ShadowRoot;
    const references = (element.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean);
    const labelled = references
      .map((id) => root.getElementById(id))
      .map((target) => (target ? name(target, seen) || (target.textContent ?? "") : ""))
      .join(" ")
      .trim();
    if (labelled) return labelled;
    const label = element.getAttribute("aria-label")?.trim();
    if (label) return label;
    if (element instanceof HTMLInputElement && ["submit", "reset", "button"].includes(element.type)) {
      const fallback = { submit: "Submit", reset: "Reset", button: "" }[element.type as "submit" | "reset" | "button"];
      return element.value || element.title || fallback;
    }
    if (element instanceof HTMLImageElement || (element instanceof HTMLInputElement && element.type === "image")) {
      return element.alt.trim() || element.title.trim();
    }
    if (element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement) {
      const labels = [...(element.labels ?? [])].map((l) => l.textContent?.trim() ?? "").join(" ").trim();
      return labels || element.title.trim() || element.getAttribute("placeholder")?.trim() || "";
    }
    if (element.localName === "svg") return element.querySelector(":scope > title")?.textContent?.trim() ?? "";
    let content = "";
    for (const node of (element.shadowRoot ?? element).childNodes) {
      if (node.nodeType === Node.TEXT_NODE) content += node.textContent ?? "";
      else if (node instanceof Element && node.getAttribute("aria-hidden") !== "true" && node.checkVisibility()) {
        content += ` ${name(node, seen)} `;
      }
    }
    return content.replace(/\s+/g, " ").trim() || element.getAttribute("title")?.trim() || "";
  };

  /** Elements the Tab key should reach, in document order. */
  const tabbable = (): HTMLElement[] => {
    const candidates = all().filter((e): e is HTMLElement => {
      if (!(e instanceof HTMLElement) || e.tabIndex < 0 || e.shadowRoot?.delegatesFocus) return false;
      if (e.matches(":disabled") || e.closest("[inert]") || !visible(e)) return false;
      const open = document.querySelector("dialog:modal");
      return !open || open.contains(e);
    });
    // A radio group is a single tab stop.
    const groups = new Map<string, HTMLElement>();
    for (const e of candidates) {
      if (!(e instanceof HTMLInputElement) || e.type !== "radio" || !e.name) continue;
      const key = `${e.form ? selector(e.form) : ""}|${e.name}`;
      if (!groups.has(key) || e.checked) groups.set(key, e);
    }
    const stops = new Set(groups.values());
    return candidates.filter((e) => !(e instanceof HTMLInputElement && e.type === "radio" && e.name) || stops.has(e));
  };

  window.__audit = { selector, visible, name: (e) => name(e), parent, all, tabbable };
}
