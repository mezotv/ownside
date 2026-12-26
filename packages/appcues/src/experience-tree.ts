import {
  fieldsOf,
  isFields,
  isPresent,
  isText,
  listOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { isPassiveAttribute } from "@ownside/widget/markup";

import { containerId, contentAttribute } from "./experience-find.js";
import { readMarkup } from "./markup.js";

const svgNamespace = "http://www.w3.org/2000/svg";
/** Elements that could load or run code of their own. */
const skipped = new Set(["base", "embed", "link", "meta", "object", "script"]);
/** Tell whether an element could load or run code, also under a name with a prefix. */
const isActive = ({ localName }: Element, props: Fields) =>
  skipped.has(localName.toLowerCase()) ||
  // An animation can rewrite a checked address later.
  (/^(?:animate|animateMotion|animateTransform|set)$/iu.test(localName) &&
    Object.entries(props).some(
      ([name, value]) =>
        /^attributename$/iu.test(name) && /href$/iu.test(String(value).trim())
    ));
/** Members that are not attributes. */
const members = new Set([
  "behaviors",
  "children",
  "htmlCode",
  "is",
  "localized",
  "style",
]);

const entities = new Map([
  ["&#39;", "'"],
  ["&amp;", "&"],
  ["&gt;", ">"],
  ["&lt;", "<"],
  ["&quot;", '"'],
]);
const decode = (text: string) =>
  text.replaceAll(
    /&(?:#39|amp|gt|lt|quot);/gu,
    (entity) => entities.get(entity) ?? entity
  );
const hyphened = (name: string) =>
  name.startsWith("--")
    ? name
    : name.replaceAll(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`);

/** Set styles by their script or CSS names. Null removes one. */
export const applyStyles = (target: Element | undefined, styles: Fields) => {
  if (!target || !("style" in target)) {
    return;
  }
  // SAFETY: Elements with a `style` member have the CSS object model.
  const { style } = target as HTMLElement;
  for (const [name, value] of Object.entries(styles)) {
    const text = isPresent(value) ? String(value) : "";
    const important = /\s*!important$/u;
    style.setProperty(
      hyphened(name),
      text.replace(important, ""),
      important.test(text) ? "important" : ""
    );
  }
};

const stateRules = (props: Fields, state: Fields) => {
  const interaction = props["data-interaction-style"];
  const owner = interaction
    ? `[data-interaction-style="${CSS.escape(String(interaction))}"]`
    : `#${CSS.escape(String(props.id))}`;
  return Object.entries(state)
    .map(([name, styles]) => {
      const rules = Object.entries(fieldsOf(styles)).map(
        ([property, value]) =>
          `${hyphened(property)}:${decode(String(value))} !important;`
      );
      return `${owner}:${name} { ${rules.join("")} }`;
    })
    .join(" ");
};

const setAttributes = (target: Element, props: Fields) => {
  for (const [name, value] of Object.entries(props)) {
    if (members.has(name) || value === false || !isPresent(value)) {
      continue;
    }
    const text = value === true ? "" : String(value);
    if (!isPassiveAttribute(name, text)) {
      continue;
    }
    try {
      target.setAttribute(name, text);
    } catch {
      // The data has a member that cannot be the name of an attribute.
    }
  }
};

const drawNode = (entry: Value, inSvg: boolean): Node[] => {
  if (isText(entry)) {
    return [document.createTextNode(decode(entry))];
  }
  if (!isFields(entry)) {
    return [];
  }
  const props = fieldsOf(entry.props);
  const tag = isText(props.is) ? props.is : "div";
  const asSvg = inSvg || tag === "svg";
  const created = asSvg
    ? document.createElementNS(svgNamespace, tag)
    : document.createElement(tag);
  if (isActive(created, props)) {
    return [];
  }
  setAttributes(created, props);
  const { state, ...styles } = fieldsOf(props.style);
  applyStyles(created, styles);
  created.append(
    ...listOf(props.children).flatMap((child) =>
      drawNode(child, asSvg && tag !== "foreignObject")
    )
  );
  if (!state) {
    return [created];
  }
  const sheet = document.createElement("style");
  sheet.textContent = stateRules(props, fieldsOf(state));
  return [sheet, created];
};

/** Content that Appcues' older builder saved as HTML with a place for each part. */
const drawMarkup = (content: Value) => {
  const { container, nodes } = fieldsOf(content);
  const parts = listOf(nodes).map(String);
  const html = String(container ?? "").replaceAll(
    "<% node %>",
    () => parts.shift() ?? ""
  );
  const { content: drawn, rules } = readMarkup(html);
  const sheet = document.createElement("style");
  sheet.textContent = rules;
  return rules ? [sheet, drawn] : [drawn];
};

/** Turn the content of a step into elements. Scripts in it are left out. */
export const drawContent = (
  stepId: string,
  content: Value,
  isMarkup: boolean
) => {
  const holder = document.createElement("div");
  holder.setAttribute(contentAttribute, containerId(stepId));
  applyStyles(holder, { display: "contents", width: "100%" });
  holder.append(...(isMarkup ? drawMarkup(content) : drawNode(content, false)));
  return holder;
};
