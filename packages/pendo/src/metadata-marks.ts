import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isFields, isText, listOf } from "@ownside/core/values";

import type { Mark } from "./guide-marks.js";
import { guideContainer, holdsText, select } from "./guide-marks.js";

/** `{visitor.name | friend/}`: a field of the metadata, and a text for when it is missing. */
const mark =
  /\{\s?(?<group>[^.\s]?visitor|account|parentAccount)\.(?<field>[^|\s/]*)(?:\s?\|\s?(?<other>[^}]+|[/s]+))?\s?\/\s?\}/u;
const code = /^\s*(?:data|javascript|vbscript):/iu;
const lookup = (metadata: Fields, group: string, field: string): Value => {
  const fields = fieldsOf(metadata[group]);
  if (Object.hasOwn(fields, field) && fields[field] !== undefined) {
    return fields[field];
  }
  const name = Object.keys(fields).find(
    (item) => item.toLowerCase() === field.toLowerCase()
  );
  return name === undefined ? undefined : fields[name];
};
/** Put a value where it cannot change what kind of address this is. */
const encode = (value: string, before: string) => {
  if (/[?#]/u.test(before)) {
    return encodeURIComponent(value);
  }
  return !before.includes(":") && code.test(value) ? "" : encodeURI(value);
};
const plain = (value: string) => value;
/** Replace every mark once. A value is never searched for marks again. */
export const fillMarks = (
  text: string,
  metadata: Fields,
  convert: (value: string, before: string) => string = plain
) => {
  let done = "";
  let rest = text;
  for (let match = mark.exec(rest); match; match = mark.exec(rest)) {
    const { field = "", group = "", other = "" } = match.groups ?? {};
    const found = lookup(metadata, group, field) ?? other;
    done += rest.slice(0, match.index);
    done += convert(isFields(found) ? "[object Object]" : String(found), done);
    rest = rest.slice(match.index + match[0].length);
  }
  return done + rest;
};
const fillAddress = (address: string, metadata: Fields) => {
  const text = decodeURI(address);
  if (!mark.test(text)) {
    return address;
  }
  const filled = fillMarks(text, metadata, encode);
  return code.test(filled) && !code.test(text) ? "" : filled;
};
/** The addresses that the actions of a step open. */
const fillNodes = (node: Fields, metadata: Fields) => {
  if (
    (node.name === "url" || node.name === "href") &&
    isText(node.value) &&
    mark.test(node.value)
  ) {
    node.value = fillAddress(node.value, metadata);
  }
  for (const name of [
    ...(node.id === "href_link_block" ? ["properties"] : []),
    "views",
    "parameters",
    "actions",
    "children",
  ]) {
    for (const item of listOf(node[name])) {
      if (isFields(item)) {
        fillNodes(item, metadata);
      }
    }
  }
};
/** Fill in what the page told Pendo about the visitor and the account. */
export const createMetadataMarks = (metadata: () => Fields): Mark => ({
  accepts: () => true,
  run({ content, view }) {
    const known = metadata();
    if (content) {
      fillNodes(content, known);
    }
    let hasChanged = false;
    for (const element of select(
      view?.base,
      `${guideContainer} *:not(.pendo-inline-ui)`
    )) {
      const isLink = element.localName === "a";
      const address = element.getAttribute("href");
      if (isLink && address && mark.test(decodeURI(address))) {
        element.setAttribute("href", fillAddress(address, known));
        hasChanged = true;
      }
      const text = element.textContent ?? "";
      const canHoldMarks =
        element.localName === "button" ||
        (!["a", "div", "label"].includes(element.localName) &&
          element.children.length === 0 &&
          holdsText(element)) ||
        (isLink && element.classList.contains("_pendo-text-link"));
      if (canHoldMarks && mark.test(text)) {
        element.textContent = fillMarks(text, known);
        hasChanged = true;
      }
    }
    if (hasChanged) {
      view?.fit();
    }
  },
});
