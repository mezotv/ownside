import { memberOf } from "@ownside/core/forms";
import type { Fields } from "@ownside/core/values";

import { present } from "./encoding.js";
import type { Logger } from "./logger.js";
import type { AutocaptureOptions } from "./options.js";

/** Decide whether a class list opts an element out of reporting. */
const hidden = ["mp-no-track"];
const sensitive = [...hidden, "mp-sensitive"];
const included = "mp-include";

const tagOf = (element: Element) => element.tagName.toLowerCase();
const classText = (element: Element) => element.getAttribute("class") ?? "";
const hasClass = (element: Element, names: string[]) => {
  const classes = classText(element).split(" ");
  return names.some((name) => classes.includes(name));
};
const textOfNode = (element: Element) =>
  [...element.childNodes].flatMap((node) =>
    node.nodeType === Node.TEXT_NODE && node.textContent
      ? [node.textContent]
      : []
  );
/** The element and its ancestors, up to and including the body. */
const lineage = (element: Element) => {
  const line = [element];
  let current: Element | null = element;
  while (current && tagOf(current) !== "body") {
    current = memberOf(current, "parentElement");
    if (current) {
      line.push(current);
    }
  }
  return line;
};

const cardNumber =
  /^(?:4\d{12}(?:\d{3})?|5[1-5]\d{14}|6(?:011|5\d{2})\d{12}|3[47]\d{13}|3(?:0[0-5]|[68]\d)\d{11}|(?:2131|1800|35\d{3})\d{11})$/u;
const socialNumber = /^\d{3}-?\d{2}-?\d{4}$/u;
/** Whether a text is free of payment card and social security numbers. */
const isHarmless = (value: string | null) => {
  if (value === null) {
    return false;
  }
  const text = value.trim();
  return (
    !cardNumber.test(text.replaceAll(/[- ]/gu, "")) && !socialNumber.test(text)
  );
};
const privateName =
  /^cc|cardnum|ccnum|creditcard|csc|cvc|cvv|exp|pass|pwd|routing|seccode|securitycode|securitynum|socialsec|socsec|ssn/iu;
export const hasPrivateName = (element: Element) =>
  privateName.test(
    (
      element.getAttribute("name") ||
      element.getAttribute("id") ||
      ""
    ).replaceAll(/[^a-z0-9]/giu, "")
  );

const matchesAny = (element: Element, selectors: string[], logger: Logger) =>
  selectors.some((selector) => {
    try {
      return element.matches(selector);
    } catch (error) {
      logger.critical(`Invalid selector: ${selector}`, String(error));
      return false;
    }
  });
const isRelevant = (element: Element, event: Event) => {
  switch (tagOf(element)) {
    case "html": {
      return false;
    }
    case "form": {
      return event.type === "submit";
    }
    case "input": {
      const type = element.getAttribute("type") ?? "";
      const expected = ["button", "submit"].includes(type) ? "click" : "change";
      return event.type === expected;
    }
    case "select":
    case "textarea": {
      return event.type === "change";
    }
    default: {
      return event.type === "click";
    }
  }
};
const position = (element: Element) => {
  let child = 1;
  let sibling = 1;
  let previous = element.previousElementSibling;
  while (previous) {
    child += 1;
    if (previous.tagName === element.tagName) {
      sibling += 1;
    }
    previous = previous.previousElementSibling;
  }
  return { $nth_child: child, $nth_of_type: sibling };
};
/** The control that a click was meant for, when the target is inside one. */
const clickedControl = (event: Event, target: Element) => {
  for (const step of event.composedPath()) {
    if (
      step instanceof Element &&
      (["a", "button", "input", "select"].includes(tagOf(step)) ||
        step.getAttribute("role") === "button")
    ) {
      return step;
    }
    if (step === event.target) {
      break;
    }
  }
  return target;
};
const reported = [
  "aria-label",
  "aria-labelledby",
  "aria-describedby",
  "href",
  "name",
  "role",
  "title",
  "type",
];
const coordinates = [
  "clientX",
  "clientY",
  "offsetX",
  "offsetY",
  "pageX",
  "pageY",
  "screenX",
  "screenY",
  "x",
  "y",
] as const;

const pageFields = (): Fields => {
  const { body, documentElement: root } = document;
  return {
    $host: location.host,
    $pageHeight: body.offsetHeight || 0,
    $pageWidth: body.offsetWidth || 0,
    $pathname: location.pathname,
    $viewportHeight: Math.max(root.clientHeight, window.innerHeight || 0),
    $viewportWidth: Math.max(root.clientWidth, window.innerWidth || 0),
  };
};
const eventFields = (event: Event, forHeatmap: boolean) => {
  const fields: Fields = { $event_type: event.type };
  if (event.type !== "click") {
    return fields;
  }
  if (event instanceof MouseEvent) {
    for (const name of coordinates) {
      fields[`$${name}`] = event[name];
    }
  }
  if (forHeatmap) {
    fields.$captured_for_heatmap = true;
  }
  return fields;
};

/** Describe the element of an interaction, or return undefined when it must not be reported. */
export const describeInteraction = (
  event: Event,
  options: AutocaptureOptions,
  logger: Logger,
  forHeatmap: boolean
): Fields | undefined => {
  const extra = options.capture_extra_attrs ?? [];
  const blockedAttributes = new Set(options.block_attrs);
  const isAllowed = (element: Element) => {
    try {
      if (options.allow_element_callback?.(element, event) === false) {
        return false;
      }
    } catch (error) {
      logger.critical("allow_element_callback failed", String(error));
      return false;
    }
    const selectors = options.allow_selectors ?? [];
    return selectors.length === 0 || matchesAny(element, selectors, logger);
  };
  const isBlocked = (element: Element) => {
    try {
      if (options.block_element_callback?.(element, event)) {
        return true;
      }
    } catch (error) {
      logger.critical("block_element_callback failed", String(error));
      return true;
    }
    return (
      matchesAny(element, options.block_selectors ?? [], logger) ||
      hasClass(element, hidden)
    );
  };
  /** Whether the attributes and text of an element may be reported. */
  const isPublic = (element: Element) => {
    const guarded = lineage(element).filter((item) => tagOf(item) !== "body");
    if (
      !isAllowed(element) ||
      guarded.some((item) => hasClass(item, sensitive))
    ) {
      return false;
    }
    if (hasClass(element, [included])) {
      return true;
    }
    const type = (element.getAttribute("type") ?? "").toLowerCase();
    return !(
      ["input", "select", "textarea"].includes(tagOf(element)) ||
      element.getAttribute("contenteditable") === "true" ||
      ["hidden", "password"].includes(type) ||
      hasPrivateName(element)
    );
  };
  const attributes = (element: Element, names: string[], prefix: string) => {
    const values: Fields = {};
    for (const name of names) {
      const value = element.getAttribute(name);
      if (!blockedAttributes.has(name) && isHarmless(value)) {
        values[prefix + name] = value;
      }
    }
    return values;
  };
  const describe = (element: Element): Fields => ({
    $classes: classText(element).split(" "),
    $tag_name: tagOf(element),
    ...(memberOf(element, "id") && { $id: memberOf(element, "id") }),
    ...(isPublic(element) &&
      attributes(element, [...reported, ...extra], "$attr-")),
    ...position(element),
  });
  const linkFields = (line: Element[]): Fields => {
    const anchor = line.findLast((element) => tagOf(element) === "a");
    if (!anchor || blockedAttributes.has("href")) {
      return {};
    }
    const address = anchor.getAttribute("href");
    return {
      $el_attr__href: isPublic(anchor) && isHarmless(address) && address,
    };
  };
  const visibleText = (element: Element) =>
    options.capture_text_content && isPublic(element)
      ? textOfNode(element)
          .map((text) =>
            text
              .trim()
              .split(/(?<space>\s+)/u)
              .filter(isHarmless)
              .join("")
              .replaceAll(/[\r\n]/gu, " ")
              .replaceAll(/ +/gu, " ")
              .slice(0, 255)
          )
          .join("")
          .trim()
      : "";

  const origin =
    event.target instanceof Text ? event.target.parentElement : event.target;
  if (
    !(origin instanceof Element) ||
    !isRelevant(origin, event) ||
    !isAllowed(origin) ||
    isBlocked(origin)
  ) {
    return;
  }
  const line = lineage(origin);
  if (line.some(isBlocked)) {
    return;
  }
  const isClick = event.type === "click";
  const target = isClick ? clickedControl(event, origin) : origin;
  const properties: Fields = {
    $elements: line.map(describe),
    ...pageFields(),
    ...attributes(origin, extra, "$el_attr__"),
    ...linkFields(line),
    ...eventFields(event, forHeatmap),
  };
  const text = visibleText(target) || visibleText(origin);
  if (text) {
    properties.$el_text = text;
  }
  if (target !== origin && (!isAllowed(target) || isBlocked(target))) {
    return;
  }
  const described = describe(target);
  return {
    ...properties,
    $el_classes: described.$classes,
    $target: described,
    ...present({
      $el_id: described.$id,
      $el_tag_name: described.$tag_name,
    }),
  };
};
