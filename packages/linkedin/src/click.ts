import { memberOf } from "@ownside/core/forms";

import { redact } from "./redact.js";
import { displayLink } from "./url.js";

const buttonClass = /button|btn/iu;
const wrappers = /wrapper|container|holder/iu;
const icons =
  /^fa$|^fa-\w+|fontawesome|^fs$|icon|glyph|brandico|fontelico|maki|zocial/iu;
const empty = /^['"]\s*['"]$|^$|^none$|^normal$/iu;
const quotes = /"/gu;
const content = (node: Element, pseudo: string) => {
  const style = getComputedStyle(node, pseudo);
  return !empty.test(style.content.trim());
};
const visibleText = (node: HTMLElement) => memberOf(node, "innerText");
const icon = (node: Element) =>
  !(node instanceof HTMLElement && visibleText(node)) &&
  ([...memberOf(node, "classList")].some((name) => icons.test(name)) ||
    content(node, ":before") ||
    content(node, ":after"));

const visible = (node: Element, min: number) => {
  if (
    memberOf(node, "childNodes").length >= min ||
    getComputedStyle(node).backgroundImage !== "none"
  ) {
    return true;
  }
  return [":before", ":after"].some((selector) => {
    const style = getComputedStyle(node, selector);
    return style.content !== "none" || style.backgroundImage !== "none";
  });
};

const semantic = (target: Element) => {
  let pointer: Element | undefined;
  let cursor: Element | null = target;
  for (let i = 0; cursor && i < 8 && cursor !== document.body; i += 1) {
    const node: Element = cursor;
    cursor = memberOf(node, "parentElement");
    if (
      memberOf(node, "matches").call(
        node,
        "input, select, option, textarea, label"
      )
    ) {
      return { node };
    }
    if (memberOf(node, "matches").call(node, "button, a[href]")) {
      if (visible(node, 1)) {
        return { node };
      }
      for (
        let ancestor = memberOf(node, "parentElement");
        ancestor && ancestor !== document.body;
        ancestor = memberOf(ancestor, "parentElement")
      ) {
        if (visible(ancestor, 2)) {
          return { node: ancestor, overlay: node };
        }
      }
      break;
    }
    if (
      !pointer &&
      getComputedStyle(node).cursor === "pointer" &&
      (!cursor ||
        cursor === document.body ||
        getComputedStyle(cursor).cursor !== "pointer")
    ) {
      pointer = node;
    }
  }
  return { node: pointer ?? target };
};

const attribute = (node: Element, { name, value }: Attr) => {
  if (name.startsWith("data-")) {
    return value.length < 4000;
  }
  if (name.includes("click") || name === "action" || name === "method") {
    return true;
  }
  switch (name) {
    case "name": {
      return memberOf(node, "matches").call(node, "input, form, a");
    }
    case "href": {
      return memberOf(node, "matches").call(node, "a");
    }
    case "type": {
      return memberOf(node, "matches").call(node, "input");
    }
    case "src": {
      return memberOf(node, "matches").call(node, "img");
    }
    default: {
      return false;
    }
  }
};
const masked = (value: string | null | undefined) =>
  value ? redact(value) : value;
const crumb = (node: Element, nthChild: number) => {
  const classes =
    node instanceof HTMLElement
      ? [...memberOf(node, "classList")].map(redact).toSorted()
      : [];
  const attributes = [...memberOf(node, "attributes")]
    .filter((item) => attribute(node, item))
    .map(({ name, value }) => {
      const safe = redact(value);
      return [name, safe.length > 500 ? `${safe.slice(0, 499)}…` : safe];
    });
  return {
    attributes: attributes.length ? Object.fromEntries(attributes) : undefined,
    classes: classes.length ? classes : undefined,
    id: masked(memberOf(node, "getAttribute").call(node, "id")) ?? undefined,
    nthChild,
    tagName: memberOf(node, "tagName").toLowerCase(),
  };
};
const ancestors = (node: Element, overlay?: Element) => {
  const path = overlay ? [crumb(overlay, 0)] : [];
  let item = node;
  let parent = memberOf(item, "parentElement");
  while (parent && item !== document.body) {
    const position = [...memberOf(parent, "children")].indexOf(item);
    path.unshift(crumb(item, position));
    item = parent;
    parent = memberOf(item, "parentElement");
  }
  return path;
};

const attributes = (
  node: Element,
  elementSemanticType: "IMAGE" | "ICON" | null | undefined
) => {
  const style = getComputedStyle(node);
  const form = memberOf(node, "closest").call(node, "form");
  const button =
    node instanceof HTMLInputElement &&
    ["submit", "button", "reset"].includes(node.type);
  const action = [...memberOf(node, "attributes")].findLast((attr) =>
    attr.name.includes("click")
  );
  const source = style.backgroundImage;
  return {
    backgroundImageSrc: masked(
      source.includes("url(")
        ? source
            .replace("url(", "")
            .replace(")", "")
            .replaceAll(quotes, "")
            .split(",")[0]
            ?.trim()
        : null
    ),
    cursor: style.cursor,
    elementSemanticType,
    elementTitle: masked(
      memberOf(node, "getAttribute").call(node, "title") ||
        memberOf(node, "getAttribute").call(node, "aria-label") ||
        (memberOf(node, "attributes").getNamedItem("data-tip")?.value ?? null)
    ),
    elementType: masked(memberOf(node, "getAttribute").call(node, "type")),
    elementValue: button ? redact(node.value) : null,
    formAction: masked(
      form ? memberOf(form, "getAttribute").call(form, "action") : undefined
    ),
    imageAlt: masked(memberOf(node, "getAttribute").call(node, "alt")),
    imageSrc: masked(memberOf(node, "getAttribute").call(node, "src")),
    innerText:
      node instanceof HTMLElement ? redact(visibleText(node)) : undefined,
    isFormSubmission: form
      ? Boolean(
          memberOf(form, "querySelector").call(
            form,
            "select, textarea, input:not([type=submit], [type=image])"
          )
        ) &&
        memberOf(node, "matches").call(
          node,
          ":is(input,button):is([type=submit],[type=image])"
        )
      : undefined,
    onClick: masked(action?.value),
    tagName: memberOf(node, "tagName"),
  };
};

const area = (node: Element) => {
  const rect = memberOf(node, "getBoundingClientRect").call(node);
  return rect.width * rect.height;
};
const children = (node: Element) => {
  const images = [...memberOf(node, "querySelectorAll").call(node, "img, svg")]
    .filter((item) => area(item) > 0)
    .toSorted((a, b) => area(b) - area(a));
  const symbols = [
    ...memberOf(node, "querySelectorAll").call(
      node,
      ":scope > *, :scope > * > *"
    ),
  ].filter((item) => !images.includes(item) && icon(item));
  const result = [
    ...images.map((item) => attributes(item, "IMAGE")),
    ...symbols.map((item) => attributes(item, "ICON")),
  ];
  return result.length ? result : null;
};

const interactive = (item: ReturnType<typeof crumb>) => {
  const classes = item.classes?.join(" ").toLowerCase() ?? "";
  return (
    ["input", "button", "textarea", "select", "option", "a"].includes(
      item.tagName
    ) ||
    Object.keys(item.attributes ?? {}).some((name) => name.includes("click")) ||
    classes.includes("checkbox") ||
    (buttonClass.test(classes) && !wrappers.test(classes))
  );
};

const meaningful = (
  attr: ReturnType<typeof attributes>,
  hasChildren: boolean
) => {
  if (
    attr.tagName === "IMG" ||
    (attr.tagName === "INPUT" && attr.elementType === "image")
  ) {
    return attr.imageAlt || attr.imageSrc || attr.elementTitle;
  }
  if (attr.tagName === "INPUT") {
    return attr.elementValue;
  }
  if (["TEXTAREA", "SELECT", "OPTION"].includes(attr.tagName)) {
    return false;
  }
  // oxlint-disable-next-line unicorn/prefer-dom-node-text-content -- This is the serialized event field.
  const { innerText } = attr;
  return innerText || attr.elementTitle || hasChildren;
};

export const clickFields = (target: EventTarget | null) => {
  if (
    !(target instanceof Element) ||
    target === document.body ||
    target === document.documentElement
  ) {
    return;
  }
  const { node, overlay } = semantic(target);
  const focused = overlay ?? node;
  const kind = icon(focused) ? "ICON" : null;
  const domAttributes = attributes(focused, overlay ? undefined : kind);
  const innerElements = children(node);
  const elementCrumbsTree = ancestors(node, overlay);
  if (
    domAttributes.cursor !== "pointer" &&
    (!meaningful(domAttributes, Boolean(innerElements)) ||
      !elementCrumbsTree.slice(-5).some(interactive))
  ) {
    return;
  }
  return {
    domAttributes,
    elementCrumbsTree,
    href: redact(
      displayLink(
        redact(memberOf(focused, "getAttribute").call(focused, "href") ?? "")
      )
    ),
    innerElements,
    isFilteredByClient: false,
    signalType: "CLICK",
  } as const;
};
