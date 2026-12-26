import { fieldsOf, isFields, isText, parseFields } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { find, has, within } from "./dom.js";
import type { ShownTemplate } from "./shown-template.js";

/** An element with its own looks for each state. */
interface Styled {
  settings: Fields;
  type: string | undefined;
  uid: string | undefined;
}
type Sheet = Map<string, Fields>;

const container = ".ins-dropdown-menu-container";
const selectBox = ".ins-select-box-container";
const marker = "ins-multiple-settings-style";
const states = new Set([
  "button_default",
  "checked",
  "clicked",
  "default",
  "error",
  "filled",
  "hover",
  "isLeadCollectionDropdown",
  "menu",
]);

/** Selectors for the default and error looks depend on the type of the element. */
const selectorsOf = (id: string, { type = "", uid }: Styled) => {
  const own = `#${uid}`;
  const inside = `.ins-preview-wrapper-${id} ${own}`;
  const isDropdown = within(find(own), container).length > 0;
  const wrong = `${inside} [class*="error"]`;
  const usual = isDropdown
    ? new Map([
        ["button", `${own} [id*="link-"]`],
        ["checkbox", `${own} ${selectBox} ~ label:after`],
        ["text", `${own} ${selectBox}`],
      ])
    : new Map([
        ["button", `${inside} [id*="link-"]`],
        ["checkbox", `${inside} input:not(:checked) ~ label:after`],
        ["text", `${inside} input`],
      ]);
  const failed = isDropdown
    ? new Map([
        ["checkbox", `${wrong} ~ ${selectBox}`],
        ["text", `${wrong} ~ ${selectBox}`],
      ])
    : new Map([
        ["checkbox", `${wrong}:not(:checked) ~ label:after`],
        ["text", `${wrong} ~ input`],
      ]);
  // Insider writes rules for unknown types too. They match nothing.
  return new Map([
    ["button_default", String(usual.get(type))],
    ["checked", `${inside} input:checked ~ label:after`],
    ["clicked", `${inside} [id*="link-"]:active`],
    ["default", String(usual.get(type))],
    ["error", String(failed.get(type))],
    [
      "filled",
      isDropdown
        ? `${own} .ins-filled-option`
        : `${inside} input:not(:placeholder-shown)`,
    ],
    ["hover", `${inside} [id*="link-"]:hover`],
    ["isLeadCollectionDropdown", ""],
  ]);
};
const menuSelector = (uid: string | undefined, part: string) => {
  const box = `#${uid} .ins-custom-options`;
  const parts = new Map([
    ["default", box],
    ["hover", `${box} .ins-custom-option:hover`],
    ["selected", `${box} .ins-dropdown-selected-option`],
  ]);
  return String(parts.get(part));
};
const errorSelector = (id: string, uid: string | undefined) => {
  const selector = `.ins-preview-wrapper-${id} #${uid}`;
  const element = find(selector);
  return has(element, "ins-choice-options")
    ? `#${element?.closest(".ins-choice-container")?.id} [class*="error"]:last-child`
    : `${selector} [class*="error"]:first-child`;
};

const rulesOf = (value: Value) =>
  Object.fromEntries(
    Object.entries(fieldsOf(value)).filter(
      ([, rule]) => !(isFields(rule) || Array.isArray(rule) || rule === null)
    )
  );
const textRules = (value: Value): Fields => {
  const { "font-style": style, ...others } = fieldsOf(value);
  const { bold, italic, strike, underline } = fieldsOf(style);
  return Object.fromEntries([
    ...Object.entries(others),
    ["font-style", italic ? "italic" : "normal"],
    [
      "text-decoration",
      `${underline ? "underline" : ""} ${strike ? "line-through" : ""}`,
    ],
    ["font-weight", bold ? "700" : "normal"],
  ]);
};

const addState = (
  sheet: Sheet,
  id: string,
  element: Styled,
  [state, value]: [string, Value]
) => {
  const { uid } = element;
  const selector = selectorsOf(id, element).get(state) ?? "";
  const { "error-message": message, placeholder } = fieldsOf(value);
  if (state === "menu") {
    for (const [part, rules] of Object.entries(fieldsOf(value))) {
      sheet.set(menuSelector(uid, part), rulesOf(rules));
    }
  } else {
    sheet.set(selector, rulesOf(value));
  }
  if (placeholder) {
    const target = selector.includes(selectBox)
      ? `${selector} .ins-custom-select-text`
      : `${selector}::placeholder`;
    sheet.set(target, textRules(placeholder));
  }
  if (message) {
    sheet.set(errorSelector(id, uid), textRules(message));
  }
};

/** Add the looks that the account chose for the states of fields and buttons. */
export const addMultipleSettings = (
  { id, life, wrapper }: ShownTemplate,
  questions: readonly Fields[]
) => {
  const listed: Styled[] = questions.map(({ settings, type, uid }) => ({
    settings: fieldsOf(settings),
    type: isText(type) ? type : undefined,
    uid: isText(uid) ? uid : undefined,
  }));
  const marked = within(wrapper, "[data-multiple-settings]").map(
    (element): Styled => ({
      settings: parseFields(element.dataset.multipleSettings) ?? {},
      type: /input|option|button/u.exec(element.id)?.[0],
      uid: element.id,
    })
  );
  const sheet: Sheet = new Map();
  for (const element of [...listed, ...marked]) {
    for (const [state, value] of Object.entries(element.settings)) {
      if (states.has(state)) {
        addState(sheet, id, element, [state, value]);
      }
    }
  }
  const style = document.createElement("style");
  style.className = `${marker}-${id} ${marker}`;
  style.textContent = [...sheet]
    .map(([selector, rules]) => {
      const lines = Object.entries(rules).map(
        ([name, value]) => `${name}:${String(value)}!important;`
      );
      return `${selector} {${lines.join("")}}`;
    })
    .join("");
  for (const old of document.querySelectorAll(`.${marker}-${id}.${marker}`)) {
    old.remove();
  }
  document.head.append(style);
  life.addEventListener("abort", () => style.remove(), { once: true });
};
