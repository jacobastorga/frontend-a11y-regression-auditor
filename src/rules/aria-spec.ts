/** Tables from WAI-ARIA 1.2, limited to what authors may use. */

type ValueType =
  | { type: "boolean" | "optional-boolean" | "tristate" | "integer" | "number" | "string" | "id" | "ids" }
  | { type: "token" | "tokens"; values: readonly string[] };

const token = (...values: string[]): ValueType => ({ type: "token", values });

export const ATTRIBUTES: Readonly<Record<string, ValueType>> = {
  "aria-activedescendant": { type: "id" },
  "aria-atomic": { type: "boolean" },
  "aria-autocomplete": token("inline", "list", "both", "none"),
  "aria-braillelabel": { type: "string" },
  "aria-brailleroledescription": { type: "string" },
  "aria-busy": { type: "boolean" },
  "aria-checked": { type: "tristate" },
  "aria-colcount": { type: "integer" },
  "aria-colindex": { type: "integer" },
  "aria-colindextext": { type: "string" },
  "aria-colspan": { type: "integer" },
  "aria-controls": { type: "ids" },
  "aria-current": token("page", "step", "location", "date", "time", "true", "false"),
  "aria-describedby": { type: "ids" },
  "aria-description": { type: "string" },
  "aria-details": { type: "ids" },
  "aria-disabled": { type: "boolean" },
  "aria-dropeffect": { type: "tokens", values: ["copy", "execute", "link", "move", "none", "popup"] },
  "aria-errormessage": { type: "ids" },
  "aria-expanded": { type: "optional-boolean" },
  "aria-flowto": { type: "ids" },
  "aria-grabbed": { type: "optional-boolean" },
  "aria-haspopup": token("true", "false", "menu", "listbox", "tree", "grid", "dialog"),
  "aria-hidden": { type: "optional-boolean" },
  "aria-invalid": token("true", "false", "grammar", "spelling"),
  "aria-keyshortcuts": { type: "string" },
  "aria-label": { type: "string" },
  "aria-labelledby": { type: "ids" },
  "aria-level": { type: "integer" },
  "aria-live": token("assertive", "polite", "off"),
  "aria-modal": { type: "boolean" },
  "aria-multiline": { type: "boolean" },
  "aria-multiselectable": { type: "boolean" },
  "aria-orientation": token("horizontal", "vertical", "undefined"),
  "aria-owns": { type: "ids" },
  "aria-placeholder": { type: "string" },
  "aria-posinset": { type: "integer" },
  "aria-pressed": { type: "tristate" },
  "aria-readonly": { type: "boolean" },
  "aria-relevant": { type: "tokens", values: ["additions", "removals", "text", "all"] },
  "aria-required": { type: "boolean" },
  "aria-roledescription": { type: "string" },
  "aria-rowcount": { type: "integer" },
  "aria-rowindex": { type: "integer" },
  "aria-rowindextext": { type: "string" },
  "aria-rowspan": { type: "integer" },
  "aria-selected": { type: "optional-boolean" },
  "aria-setsize": { type: "integer" },
  "aria-sort": token("ascending", "descending", "none", "other"),
  "aria-valuemax": { type: "number" },
  "aria-valuemin": { type: "number" },
  "aria-valuenow": { type: "number" },
  "aria-valuetext": { type: "string" },
};

export const ROLES: ReadonlySet<string> = new Set(
  (
    "alert alertdialog application article banner blockquote button caption cell checkbox code columnheader combobox " +
    "complementary contentinfo definition deletion dialog directory document emphasis feed figure form generic grid " +
    "gridcell group heading img insertion link list listbox listitem log main marquee math menu menubar menuitem " +
    "menuitemcheckbox menuitemradio meter navigation none note option paragraph presentation progressbar radio " +
    "radiogroup region row rowgroup rowheader scrollbar search searchbox separator slider spinbutton status strong " +
    "subscript superscript switch tab table tablist tabpanel term textbox time timer toolbar tooltip tree treegrid treeitem"
  ).split(" "),
);

/** Roles meant only as base classes in the ontology. */
export const ABSTRACT_ROLES: ReadonlySet<string> = new Set(
  "command composite input landmark range roletype section sectionhead select structure widget window".split(" "),
);

export const REQUIRED: Readonly<Record<string, readonly string[]>> = {
  checkbox: ["aria-checked"],
  combobox: ["aria-expanded"],
  heading: ["aria-level"],
  menuitemcheckbox: ["aria-checked"],
  menuitemradio: ["aria-checked"],
  meter: ["aria-valuenow"],
  radio: ["aria-checked"],
  scrollbar: ["aria-controls", "aria-valuenow"],
  slider: ["aria-valuenow"],
  switch: ["aria-checked"],
};

/** Roles that need a container role somewhere above them. */
export const CONTEXT: Readonly<Record<string, readonly string[]>> = {
  gridcell: ["row"],
  menuitem: ["menu", "menubar"],
  menuitemcheckbox: ["menu", "menubar"],
  menuitemradio: ["menu", "menubar"],
  option: ["listbox"],
  tab: ["tablist"],
  treeitem: ["tree"],
};

/** Controls that are useless to a screen reader without a name. */
export const NAMED: ReadonlySet<string> = new Set(
  (
    "alertdialog button checkbox combobox dialog link listbox menuitem menuitemcheckbox menuitemradio meter progressbar " +
    "radio searchbox slider spinbutton switch tab textbox treeitem img"
  ).split(" "),
);

/** Returns a description of the problem, or null when the value is fine. */
export function checkValue(attribute: string, raw: string): string | null {
  const spec = ATTRIBUTES[attribute];
  if (!spec) return null;
  const value = raw.trim();
  switch (spec.type) {
    case "boolean":
      return ["true", "false", ""].includes(value) ? null : 'must be "true" or "false"';
    case "optional-boolean":
      return ["true", "false", "undefined", ""].includes(value) ? null : 'must be "true" or "false"';
    case "tristate":
      return ["true", "false", "mixed", "undefined", ""].includes(value) ? null : 'must be "true", "false" or "mixed"';
    case "integer":
      return /^-?\d+$/.test(value) ? null : "must be a whole number";
    case "number":
      return value !== "" && Number.isFinite(Number(value)) ? null : "must be a number";
    case "token":
      return value === "" || spec.values.includes(value) ? null : `must be one of ${spec.values.join(", ")}`;
    case "tokens":
      return value.split(/\s+/).every((v) => v === "" || spec.values.includes(v)) ? null : `may only contain ${spec.values.join(", ")}`;
    case "id":
      return /\s/.test(value) ? "must be a single id" : null;
    default:
      return null;
  }
}
