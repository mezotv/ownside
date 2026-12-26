import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isPresent,
  isText,
  listOf,
  parseValue,
  textOf,
} from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { formatPhone, listCountries } from "./countries.js";
import type { Block } from "./data.js";
import { nextNumber } from "./ids.js";
import { paint, paintText, size } from "./theme.js";
import { dateHint, explainProblem, parseDate } from "./validation.js";

/** One question of a step. */
export interface Field {
  block: Block;
  /** Show or hide what is wrong. Returns whether the answer can be sent. */
  check: () => boolean;
  /** Mark an answer that only the server can refuse. */
  fail: () => void;
  name: string;
  node: HTMLElement;
  read: () => Value;
}

const autocomplete = new Map([
  ["$address1", "address-line1"],
  ["$address2", "address-line2"],
  ["$city", "address-level2"],
  ["$country", "country-name"],
  ["$email", "email"],
  ["$first_name", "given-name"],
  ["$last_name", "family-name"],
  ["$organization", "organization"],
  ["$phone_number", "tel"],
  ["$region", "address-level1"],
  ["$title", "organization-title"],
  ["$zip", "postal-code"],
]);
const hooks = new Map([
  ["AGE_GATE", "klaviyo-agegate"],
  ["BIS_PROMOTIONAL_EMAIL_CHECKBOX", "klaviyo-checkboxes"],
  ["DATE", "klaviyo-dateinput"],
  ["DROPDOWN", "klaviyo-dropdown"],
  ["EMAIL", "klaviyo-emailinput"],
  ["MULTI_CHECKBOX", "klaviyo-checkboxes"],
  ["OPT_IN_CODE_INPUT", "klaviyo-optincodeinput"],
  ["PHONE_NUMBER", "klaviyo-phonenumberinput"],
  ["PROMOTIONAL_SMS_CHECKBOX", "klaviyo-checkboxes"],
  ["RADIO_BUTTONS", "klaviyo-radiobuttons"],
  ["TEXT_INPUT", "klaviyo-textinput"],
]);
export const isField = ({ type }: Block) => hooks.has(type);

const inputId = ({ data, id }: Block) =>
  `${(textOf(data.fieldId) ?? "").replaceAll(" ", "_").replaceAll("$", "")}_${id}`;
const hookOf = ({ data, type }: Block) =>
  textOf(data.classname) || hooks.get(type) || "";
const labelOf = ({ data }: Block) =>
  data.showLabel === false ? undefined : textOf(data.label);

export const paintField = (node: HTMLElement, theme: Fields) => {
  const text = fieldsOf(theme.textStyles);
  const border = fieldsOf(theme.border);
  paint(node, {
    "--kl-active": border.activeColor,
    "--kl-back": theme.inputBackgroundColor,
    "--kl-error": border.errorColor,
    "--kl-height": size(text.height),
    "--kl-label-weight": text.labelFontWeight,
    "--kl-line": border.defaultColor,
    "--kl-placeholder": text.placeholderColor,
    "--kl-radius": size(theme.borderRadius),
  });
  paintText(node, { ...text, lineHeight: undefined });
};

/** The message next to an input. It appears once the visitor leaves the input. */
const createProblem = (node: HTMLElement, inputs: readonly HTMLElement[]) => {
  const message = element("span", { role: "alert" });
  return (text?: string) => {
    for (const input of inputs) {
      input.setAttribute("aria-invalid", String(text !== undefined));
      if (text) {
        message.id ||= `klaviyo_ariaid_${nextNumber()}`;
        input.setAttribute("aria-describedby", message.id);
      } else {
        input.removeAttribute("aria-describedby");
      }
    }
    if (text) {
      message.textContent = text;
      node.append(message);
    } else {
      message.remove();
    }
  };
};

interface Answer {
  isWellFormed: boolean;
  value: Value;
}
const plain = (text: string): Answer => ({ isWellFormed: true, value: text });

export const createField = (
  block: Block,
  node: HTMLElement,
  inputs: readonly HTMLElement[],
  read: () => Answer
): Field => {
  const show = createProblem(node, inputs);
  let isChanged = false;
  let isRefused = false;
  const explain = () => {
    if (isRefused) {
      return (
        textOf(block.data.invalidErrorMessage) || "This code does not match"
      );
    }
    const { isWellFormed, value } = read();
    return explainProblem(block, value, isWellFormed);
  };
  const render = () => show(isChanged ? undefined : explain());
  node.addEventListener("input", () => {
    isChanged = true;
    isRefused = false;
    show();
  });
  const settle = () => {
    if (isChanged) {
      isChanged = false;
      render();
    }
  };
  node.addEventListener("focusout", settle);
  node.addEventListener("keydown", ({ key }) => {
    if (key === "Enter") {
      settle();
    }
  });
  return {
    block,
    check: () => {
      render();
      return explain() === undefined;
    },
    fail: () => {
      isRefused = true;
      render();
    },
    name: textOf(block.data.fieldId) ?? "",
    node,
    read: () => read().value,
  };
};

const createText = (block: Block, node: HTMLElement) => {
  const { data, type } = block;
  const isDate = type === "DATE" || type === "AGE_GATE";
  const id = inputId(block);
  const label = textOf(data.label);
  const shown = labelOf(block);
  const placeholder =
    textOf(data.placeholder) || (isDate ? dateHint(data) : undefined);
  const input = element("input", {
    "aria-label": shown ? undefined : label || placeholder,
    "aria-required": data.required === true ? "true" : "false",
    autocomplete:
      type === "OPT_IN_CODE_INPUT"
        ? "one-time-code"
        : autocomplete.get(textOf(data.fieldId) ?? ""),
    id,
    inputmode: isDate || type === "OPT_IN_CODE_INPUT" ? "numeric" : undefined,
    name: type === "EMAIL" ? "email" : undefined,
    placeholder,
    type: { EMAIL: "email", PHONE_NUMBER: "tel" }[type] ?? "text",
  });
  if (shown) {
    node.append(element("label", { for: id, id: `label-${id}` }, shown));
  }
  return input;
};

const readText = (block: Block, input: HTMLInputElement) => (): Answer => {
  const text = input.value.trim();
  if (text && (block.type === "DATE" || block.type === "AGE_GATE")) {
    const date = parseDate(text, block.data);
    return { isWellFormed: date !== undefined, value: date ?? text };
  }
  return plain(text);
};

const createPhone = (block: Block, node: HTMLElement) => {
  const input = createText(block, node);
  const country = element("select", {
    "aria-label": "Country code",
    autocomplete: "tel-country-code",
  });
  const chosen = textOf(block.data.selectedCountryCode) || "US";
  for (const { code, country: value, name } of listCountries()) {
    const option = element("option", { value }, `+${code} ${name}`);
    option.selected = value === chosen;
    country.append(option);
  }
  node.append(element("div", { class: "phone" }, country, input));
  return createField(block, node, [input], () => {
    const text = input.value.trim();
    const number = text ? formatPhone(text, country.value) : undefined;
    return { isWellFormed: number !== undefined, value: number ?? text };
  });
};

const optionsOf = ({ data }: Block) =>
  listOf(data.options)
    .map(fieldsOf)
    .map(({ label, value }) => ({
      label: String(label ?? value ?? ""),
      value: String(value ?? label ?? ""),
    }));

const createSelect = (block: Block, node: HTMLElement) => {
  const id = inputId(block);
  const shown = labelOf(block);
  const input = element("select", {
    "aria-label": shown ? undefined : textOf(block.data.label) || "Options",
    "aria-required": block.data.required === true ? "true" : "false",
    id,
  });
  input.append(
    element(
      "option",
      { value: "" },
      textOf(block.data.placeholder) || "Select..."
    ),
    ...optionsOf(block).map(({ label, value }) =>
      element("option", { value }, label)
    )
  );
  if (shown) {
    node.append(element("label", { for: id, id: `label-${id}` }, shown));
  }
  node.append(input);
  return createField(block, node, [input], () => plain(input.value));
};

const createChoices = (block: Block, node: HTMLElement) => {
  const isMultiple = block.type === "MULTI_CHECKBOX";
  const id = inputId(block);
  const shown = labelOf(block);
  const inputs = optionsOf(block).map(({ value }, index) =>
    element("input", {
      id: `${id}_${index}`,
      name: id,
      type: isMultiple ? "checkbox" : "radio",
      value,
    })
  );
  const group = element("fieldset", {
    "aria-label": shown ? undefined : textOf(block.data.label),
    class: block.styling.arrangement === "horizontal" ? "row" : undefined,
  });
  if (shown) {
    group.append(element("legend", {}, shown));
  }
  for (const [index, { label }] of optionsOf(block).entries()) {
    group.append(element("label", { class: "choice" }, inputs[index], label));
  }
  node.append(group);
  return createField(block, node, inputs, () => {
    const values = inputs
      .filter(({ checked }) => checked)
      .map(({ value }) => value);
    return {
      isWellFormed: true,
      value: isMultiple ? values : (values[0] ?? ""),
    };
  });
};

/** A box that agrees to messages. It always has an answer. */
const createConsent = (block: Block, node: HTMLElement) => {
  const text =
    textOf(fieldsOf(block.data.content).html) ??
    textOf(block.data.checkboxText) ??
    textOf(block.data.label) ??
    "";
  const words =
    new DOMParser().parseFromString(text, "text/html").body.textContent ?? "";
  const input = element("input", { id: inputId(block), type: "checkbox" });
  node.append(element("label", { class: "choice" }, input, words));
  return createField(block, node, [input], () =>
    plain(input.checked ? "true" : "false")
  );
};

/** Build the input of a block and connect its validation. */
export const buildField = (
  block: Block,
  theme: Fields,
  known: Fields | null
): Field => {
  const node = element("div", { class: `entry ${hookOf(block)}` });
  paintField(node, theme);
  switch (block.type) {
    case "DROPDOWN": {
      return createSelect(block, node);
    }
    case "MULTI_CHECKBOX":
    case "RADIO_BUTTONS": {
      return createChoices(block, node);
    }
    case "PHONE_NUMBER": {
      return createPhone(block, node);
    }
    case "BIS_PROMOTIONAL_EMAIL_CHECKBOX":
    case "PROMOTIONAL_SMS_CHECKBOX": {
      return createConsent(block, node);
    }
    default: {
      const input = createText(block, node);
      const email = textOf(known?.$email);
      if (block.type === "EMAIL" && block.data.prefill && email) {
        input.value = email;
      }
      node.append(input);
      return createField(block, node, [input], readText(block, input));
    }
  }
};

const isEmpty = (value: Value) =>
  !isPresent(value) ||
  value === "" ||
  (Array.isArray(value) && value.length === 0);
export const trackingConsent = "MARKETING_TRACKING_CONSENT_CHECKBOX";
/** Hidden values can hold a list as text. */
const unfold = (value: Value) => {
  const list = isText(value) ? parseValue(value) : undefined;
  return Array.isArray(list) ? list : value;
};

/** Collect the answers, and the hidden values of the step and its button. */
export const collect = (
  fields: readonly Field[],
  view: Value,
  button?: Value
): Fields => {
  const hidden = listOf(button)
    .map(fieldsOf)
    .filter(({ value }) => !isEmpty(value))
    .map(({ fieldId, value }) => [textOf(fieldId) ?? "", value] as const);
  // The choices about tracking go into the consent, never into the answers.
  const own = fields
    .filter(({ block }) => block.type !== trackingConsent)
    .map((field) => [field.name, field.read()] as const)
    .filter(([, value]) => !isEmpty(value));
  return Object.fromEntries(
    [...Object.entries(fieldsOf(view)), ...hidden, ...own]
      .map(([name, value]) => [name, unfold(value)] as const)
      .filter(([name, value]) => name && !isEmpty(value))
  );
};
