import { isFields, isPresent } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

const marker = "data-web-dynamic-attribute";
const constant = /^(?:e_)?constant_event\./u;

/** Read a value such as "items.0.name". */
const valueAt = (data: Value | undefined, path: string) => {
  let value: Value | undefined = data;
  for (const name of path.split(".")) {
    if (Array.isArray(value)) {
      value = value[Number(name)];
    } else {
      value = isFields(value) ? value[name] : undefined;
    }
  }
  return isPresent(value) && !isFields(value) && !Array.isArray(value)
    ? String(value)
    : "";
};
const read = (text: string, constants: Value | undefined) => {
  const { fallback = "", key = "" } =
    /\{\{(?<key>[^|}]+)(?:\|default:'(?<fallback>[^']*)')?/u.exec(text)
      ?.groups ?? {};
  const name = key.trim();
  if (!name) {
    return { isMissing: false, value: undefined };
  }
  const isConstant = constant.test(name);
  const path = name
    .replace(constant, "")
    .replaceAll(/\[(?<index>-?\d+)\]/gu, ".$<index>");
  const value = (isConstant && valueAt(constants, path)) || fallback;
  return { isMissing: isConstant && value === "", value };
};

/** Fill in the values that a template takes from the campaign and the visitor. */
export const fillTemplate = (
  content: DocumentFragment,
  { constants, hdc }: Fields
) => {
  if (!hdc) {
    return true;
  }
  const values = [...content.querySelectorAll(`span[${marker}]`)].map(
    (element) => ({
      element,
      ...read(element.getAttribute(marker) ?? "", constants),
    })
  );
  // A template without its product or price would be wrong, so it does not show.
  if (values.some(({ isMissing }) => isMissing)) {
    return false;
  }
  for (const { element, value } of values) {
    if (value !== undefined) {
      element.replaceWith(value);
    }
  }
  return true;
};
