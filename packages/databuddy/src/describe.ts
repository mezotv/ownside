import { memberOf } from "@ownside/core/forms";

import { maskPath } from "./addresses.js";

export const fieldSelector = "input,select,textarea";
const landmarks =
  'nav,header,footer,aside,main,form,dialog,table,[role="dialog"],[role="navigation"],[role="menu"],[role="tablist"],[role="toolbar"]';
/** Names that frameworks generate change with every build or render. */
const generated =
  /^[:_-]|\d{3,}|[\da-f]{8,}|:r[\da-z]+:|«r[\da-z]+»|_r_[\da-z]+_|(?:^|-)v-\d+(?:-\d+)*$/iu;
/** Country domains that sell names below a second level, such as example.co.uk. */
const secondLevel =
  /^(?:ac|co|com|edu|go|gob|gov|ltd|ne|net|nic|or|org|plc)\.(?!(?:ai|fm|gg|io|me|sh|so|to|tv)$)[a-z]{2}$/u;

const simplify = (text: string | null | undefined) =>
  (text ?? "")
    .replaceAll(/\s+/gu, " ")
    .trim()
    .toLowerCase()
    .replaceAll(/\S+@\S+/gu, "#")
    .replaceAll(/\d+/gu, "#");
const labelAttribute = "data-track";
const readAttribute = (element: Element, name: string) =>
  element.getAttribute(name);
const stableAttribute = (element: Element, name: string) => {
  const value = element.getAttribute(name);
  return value && !generated.test(value) ? value : undefined;
};

const describeLink = (
  link: HTMLAnchorElement,
  patterns: readonly string[] | undefined
) => {
  if (!link.protocol.startsWith("http")) {
    return link.protocol.slice(0, -1);
  }
  if (link.host !== location.host) {
    const labels = link.hostname.split(".");
    const isLong =
      labels.length > 2 && secondLevel.test(labels.slice(-2).join("."));
    return labels.slice(isLong ? -3 : -2).join(".");
  }
  const isFragment = link.hash || link.href.endsWith("#");
  if (link.pathname === location.pathname && isFragment) {
    return;
  }
  const [first, ...rest] = maskPath(link.pathname, patterns)
    .split("/")
    .filter(Boolean);
  if (!first) {
    return "/";
  }
  const isGenerated =
    generated.test(first) ||
    first.includes("%") ||
    (first.length > 20 && !first.includes("-"));
  return `/${isGenerated ? "*" : first}${rest.length ? "/*" : ""}`;
};

const labelOf = (element: Element, patterns: readonly string[] | undefined) => {
  const name =
    readAttribute(element, labelAttribute) ||
    element.getAttribute("aria-label") ||
    stableAttribute(element, "data-testid") ||
    stableAttribute(element, "name") ||
    stableAttribute(element, "id");
  if (name) {
    return name;
  }
  if (element.matches(fieldSelector)) {
    const { labels = null }: { labels?: NodeListOf<Element> | null } =
      element instanceof HTMLInputElement ||
      element instanceof HTMLSelectElement ||
      element instanceof HTMLTextAreaElement
        ? element
        : {};
    return labels?.[0]?.textContent || element.getAttribute("placeholder");
  }
  return element instanceof HTMLAnchorElement && element.href
    ? describeLink(element, patterns)
    : undefined;
};

/** Say in which part of the page an unnamed element is. */
const describeRegion = (element: Element) => {
  let region = memberOf(element, "parentElement");
  while (region && region !== document.body) {
    const name = simplify(
      readAttribute(region, labelAttribute) ||
        stableAttribute(region, "data-testid") ||
        stableAttribute(region, "id") ||
        (region.matches('nav,[role="navigation"]')
          ? region.getAttribute("aria-label")
          : "")
    );
    const isNamed = name && memberOf(region, "parentElement") !== document.body;
    if (isNamed || region.matches(landmarks)) {
      const role = region.getAttribute("role") ?? region.localName;
      return ` in ${role}${name ? `:${name}` : ""}`;
    }
    region = memberOf(region, "parentElement");
  }
  return "";
};

/** Describe an element by its kind and name, without numbers and email addresses. */
export const describeElement = (
  element: Element,
  patterns: readonly string[] | undefined
) => {
  const tag = element.tagName.toLowerCase();
  const type =
    tag === "input" ? (element.getAttribute("type") ?? "text") : undefined;
  const role = element.getAttribute("role") ?? type;
  const kind = role ? `${tag}:${role}` : tag;
  const label = simplify(labelOf(element, patterns));
  return label
    ? `${kind}:${label}`
    : `${kind}:unnamed${describeRegion(element)}`;
};
