import { memberOf } from "@ownside/core/forms";

import {
  classesOf,
  holdsInput,
  isExcluded,
  isInteractive,
  isReadable,
  labelText,
  pathOf,
  shortText,
  tagOf,
} from "./elements.js";
import { isSafeText } from "./sensitive-text.js";
import { parseUrl, withoutHash } from "./urls.js";
import { isMissing, isText, textOf } from "./values.js";
import type { Properties } from "./values.js";

export interface DescribeOptions {
  /** Leave out `$elements` and send only the compact chain. */
  chainOnly: boolean;
  dropHashes: boolean | undefined;
  ignoredAttributes: readonly string[] | undefined;
  maskAttributes: boolean;
  maskText: boolean;
}

const attributePrefix = "attr__";
const capturePrefix = "data-ph-capture-attribute-";
const frameworkAttribute = /^(?:_ngcontent|_nghost)/u;
/** Attributes that stay useful on a field without revealing what it holds. */
const fieldAttributes = new Set(["aria-label", "class", "id", "name"]);
const maxText = 1024;

const shorten = (text: string) =>
  text.length > maxText ? `${text.slice(0, maxText)}...` : text;
const textIn = (element: Element) =>
  ["a", "button"].includes(tagOf(element))
    ? labelText(element)
    : shortText(element);

const positionOf = (element: Element) => {
  const parent = memberOf(element, "parentNode");
  const siblings = [...(parent ? memberOf(parent, "children") : [element])];
  const before = siblings.slice(0, siblings.indexOf(element));
  return {
    nth_child: before.length + 1,
    nth_of_type:
      before.filter(({ tagName }) => tagName === element.tagName).length + 1,
  };
};
const attributesOf = (element: Element, options: DescribeOptions) => {
  const found: Properties = {};
  if (options.maskAttributes || isExcluded(element)) {
    return found;
  }
  const limited = holdsInput(element);
  for (const { name, value } of element.attributes) {
    const allowed =
      (!limited || fieldAttributes.has(name)) &&
      !options.ignoredAttributes?.includes(name) &&
      !frameworkAttribute.test(name) &&
      isSafeText(value);
    if (allowed) {
      let text = value;
      if (name === "class") {
        text = classesOf(element).join(" ");
      } else if (name === "href" && options.dropHashes) {
        text = withoutHash(value);
      }
      found[attributePrefix + name] = shorten(text);
    }
  }
  return found;
};
const describe = (element: Element, options: DescribeOptions): Properties => {
  const result: Properties = { tag_name: tagOf(element) };
  if (isInteractive(element) && !options.maskText) {
    result.$el_text = shorten(textIn(element));
  }
  const names = element.getAttribute("class");
  if (
    names !== null &&
    !options.maskAttributes &&
    !options.ignoredAttributes?.includes("class") &&
    isSafeText(names)
  ) {
    result.classes = classesOf(element).filter(Boolean);
  }
  return {
    ...result,
    ...attributesOf(element, options),
    ...positionOf(element),
  };
};

const escapeQuotes = (text: string) => text.replaceAll('"', String.raw`\"`);
/** Write one element in the form that PostHog's servers parse. */
const chainLink = (element: Properties) => {
  const { nth_child: child, nth_of_type: type } = element;
  const names = textOf(element.attr__class)?.split(/\s+/u).toSorted() ?? [];
  const fields: Properties = {
    "nth-child": child,
    "nth-of-type": type,
  };
  const text = textOf(element.$el_text)?.slice(0, 400);
  if (text) {
    fields.text = text;
  }
  const href = textOf(element.attr__href)?.slice(0, 2048);
  if (href) {
    fields.href = href;
  }
  if (element.attr__id) {
    fields.attr_id = element.attr__id;
  }
  for (const [name, value] of Object.entries(element)) {
    if (name.startsWith(attributePrefix)) {
      fields[name] = value;
    }
  }
  const selector = [textOf(element.tag_name), ...names]
    .map((name) => name?.replaceAll('"', ""))
    .join(".");
  const details = Object.entries(fields)
    .filter(([, value]) => !isMissing(value))
    .toSorted(([first], [second]) => (first < second ? -1 : 1))
    .map(
      ([name, value]) =>
        `${escapeQuotes(name)}="${escapeQuotes(String(value))}"`
    )
    .join("");
  return `${selector}:${details}`;
};

/** The nearest link or button, when a click landed on an icon inside it. */
const controlAround = (path: readonly Element[], event: Event) => {
  const [first] = path;
  return event.type === "click" &&
    first?.namespaceURI === "http://www.w3.org/2000/svg"
    ? Math.max(
        path.findIndex((element) => ["a", "button"].includes(tagOf(element))),
        0
      )
    : 0;
};
const hrefOf = (path: readonly Element[], options: DescribeOptions) => {
  if (options.maskAttributes || options.ignoredAttributes?.includes("href")) {
    return;
  }
  const link = path.findLast(
    (element) =>
      tagOf(element) === "a" && isReadable(element) && !holdsInput(element)
  );
  const href = link?.getAttribute("href");
  if (!href || !isSafeText(href)) {
    return;
  }
  return options.dropHashes ? withoutHash(href) : href;
};
/** Values that the page added with data-ph-capture-attribute-<name>. */
const pageValues = (path: readonly Element[]) => {
  const values: Properties = {};
  for (const element of path.filter(isReadable)) {
    for (const { name, value } of element.attributes) {
      const key = name.startsWith(capturePrefix)
        ? name.slice(capturePrefix.length)
        : "";
      if (key && value && !(key in values) && isSafeText(value)) {
        values[key] = value;
      }
    }
  }
  return values;
};

/** Describe an element for PostHog's autocapture. Excluded elements give undefined. */
export const describeElement = (
  element: Element,
  event: Event,
  given: DescribeOptions
) => {
  const { path } = pathOf(element);
  if (path.some(({ classList }) => classList.contains("ph-no-capture"))) {
    return;
  }
  const start = controlAround(path, event);
  const options = {
    ...given,
    maskText:
      given.maskText ||
      (start > 0 &&
        path
          .slice(0, start + 1)
          .some((item) => !isReadable(item) || holdsInput(item))),
  };
  const chain = path.slice(start).map((item) => describe(item, options));
  const target = path[start] ?? element;
  const first: Properties = { ...chain[0] };
  if (!options.maskText) {
    first.$el_text = textIn(target);
  }
  const href = hrefOf(path, options);
  if (href) {
    first.attr__href = href;
  }
  const elements = [first, ...chain.slice(1)];
  const properties: Properties = {
    $ce_version: 1,
    $elements_chain: elements.map(chainLink).join(";"),
    $event_type: event.type,
  };
  if (!options.chainOnly) {
    properties.$elements = elements;
  }
  if (isText(first.$el_text) && first.$el_text) {
    properties.$el_text = first.$el_text;
  }
  const host = href && parseUrl(href)?.host;
  if (host && host !== location.host && event.type === "click") {
    properties.$external_click_url = href;
  }
  return { properties: { ...properties, ...pageValues(path) }, target };
};
