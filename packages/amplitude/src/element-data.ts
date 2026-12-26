import { memberOf } from "@ownside/core/forms";
import type { Fields } from "@ownside/core/values";

import type { Diagnostics } from "./diagnostics.js";
import {
  attributeOf,
  childrenOf,
  closestOf,
  findIn,
  matchesSelector,
  parentOf,
  tagOf,
} from "./dom.js";
import {
  projectPattern,
  readable,
  withoutEmpty,
  withoutQuery,
} from "./environment.js";
import {
  maskAttribute,
  maskedText,
  maskPersonal,
  pageTitle,
} from "./masking.js";
import type { ActionType, DataSource, PatternRule } from "./options.js";
import { labeled, pageViewProperty } from "./properties.js";
import { ElementSelector } from "./selector.js";

export const defaultPrefix = "data-amp-track-";
const maskedAttributes = "data-amp-mask-attributes";
/** What a visitor writes in an editable element is as private as a field. */
const hiddenText = `[${maskAttribute}], [contenteditable]:not([contenteditable="false" i])`;
const maximumText = 255;
const maximumAttribute = 128;
const maximumPatterns = 25;
const skippedAttributes = new Set([
  "id",
  "class",
  "style",
  "value",
  "onclick",
  "onchange",
  "oninput",
  "onblur",
  "onsubmit",
  "onfocus",
  "onkeydown",
  "onkeyup",
  "onkeypress",
  "data-reactid",
  "data-react-checksum",
  "data-reactroot",
  maskedAttributes,
  maskAttribute,
]);
const fieldTags = new Set(["input", "select", "textarea"]);
const artworkTags = new Set(["svg", "path", "g"]);
const secretTypes = new Set(["hidden", "password"]);

const isEditable = (element: Element) =>
  element instanceof HTMLElement &&
  attributeOf(element, "contenteditable")?.toLowerCase() === "true";
/** What the visitor types may be in the attributes of these. */
const isSensitive = (element: Element) =>
  fieldTags.has(tagOf(element)) || isEditable(element);

const readPatterns = (rules: readonly PatternRule[]) =>
  rules
    .flatMap((rule) => {
      if (rule instanceof RegExp) {
        return [rule];
      }
      try {
        return [projectPattern(rule.pattern, "i")];
      } catch {
        return [];
      }
    })
    .slice(0, maximumPatterns);

const withAncestors = (target: Element) => {
  const found = [target];
  for (
    let element = parentOf(target);
    element && tagOf(element) !== "html";
    element = parentOf(element)
  ) {
    found.push(element);
  }
  return found;
};
const maskedNames = (element: Element) =>
  (attributeOf(element, maskedAttributes) ?? "")
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name && name !== "id" && name !== "class");

/** One attribute for the project. What the visitor typed and hidden values stay out. */
const readAttribute = (element: Element, name: string) => {
  const key = name.toLowerCase();
  const type = attributeOf(element, "type")?.toLowerCase() ?? "";
  if (key === "value" && (secretTypes.has(type) || isSensitive(element))) {
    return;
  }
  const isHidden =
    closestOf(element, `[${maskAttribute}]`) !== null ||
    withAncestors(element).flatMap(maskedNames).includes(key);
  return isHidden ? maskedText : attributeOf(element, name);
};

/** Describes elements the way Amplitude's autocapture does, with personal data masked. */
export class ElementData {
  readonly selector = new ElementSelector();
  readonly #diagnostics: Diagnostics | undefined;
  readonly #patterns: readonly RegExp[];
  readonly #prefix: string;

  constructor(
    patterns: readonly PatternRule[] = [],
    prefix = defaultPrefix,
    diagnostics?: Diagnostics
  ) {
    this.#patterns = readPatterns(patterns);
    this.#prefix = prefix;
    this.#diagnostics = diagnostics;
  }

  readonly #mask = (text: string) => maskPersonal(text, this.#patterns);

  #attributes(element: Element, hidden: ReadonlySet<string>) {
    if (
      secretTypes.has(attributeOf(element, "type")?.toLowerCase() ?? "") ||
      artworkTags.has(tagOf(element))
    ) {
      return {};
    }
    const visible = [...memberOf(element, "attributes")].filter(
      ({ name }) =>
        !skippedAttributes.has(name) &&
        (name === "type" || !isSensitive(element))
    );
    return Object.fromEntries(
      visible.map(({ name, value }) => [
        name,
        hidden.has(name)
          ? maskedText
          : this.#mask(value.slice(0, maximumAttribute)),
      ])
    );
  }
  #describe(element: Element, hidden: ReadonlySet<string>): Fields {
    const siblings = childrenOf(parentOf(element));
    const twins = siblings.filter((item) => tagOf(item) === tagOf(element));
    const attributes = this.#attributes(element, hidden);
    const id = attributeOf(element, "id");
    const classes = [...memberOf(element, "classList")];
    const previous = memberOf(element, "previousElementSibling");
    return {
      tag: tagOf(element),
      ...(siblings.length > 0 && {
        index: siblings.indexOf(element),
        indexOfType: twins.indexOf(element),
      }),
      ...(previous && { prevSib: tagOf(previous) }),
      ...(id && { id }),
      ...(classes.length > 0 && { classes }),
      ...(Object.keys(attributes).length > 0 && { attrs: attributes }),
    };
  }
  #hierarchy(target: Element) {
    const start = performance.now();
    const chain = withAncestors(target);
    const hidden = chain.map(
      (_, depth) => new Set(chain.slice(depth).flatMap(maskedNames))
    );
    const described = chain.map((element, depth) =>
      this.#describe(element, hidden[depth] ?? new Set())
    );
    this.#diagnostics?.recordHistogram(
      "autocapturePlugin.getHierarchy",
      performance.now() - start
    );
    return described;
  }

  path(element: Element) {
    const start = performance.now();
    const path = this.selector.path(element);
    this.#diagnostics?.recordHistogram(
      "autocapturePlugin.getElementPath",
      performance.now() - start
    );
    return path;
  }
  #visibleText(element: Element): string {
    const masked = `[${maskAttribute}], [contenteditable]`;
    if (!findIn(element, masked)) {
      // Hidden text must not be included, and options need a space.
      return element instanceof HTMLElement
        ? memberOf(element, "innerText")
        : "";
    }
    return [...memberOf(element, "childNodes")]
      .map((node) => {
        if (node instanceof Element) {
          return matchesSelector(node, masked)
            ? maskedText
            : this.#visibleText(node);
        }
        return node.nodeType === Node.TEXT_NODE ? (node.textContent ?? "") : "";
      })
      .join("");
  }
  text(element: Element) {
    if (closestOf(element, hiddenText)) {
      return maskedText;
    }
    const text = this.#visibleText(element).slice(0, maximumText);
    return this.#mask(text).replaceAll(/\s+/gu, " ").trim();
  }
  #label(element: Element): string {
    const parent = parentOf(element);
    if (!parent) {
      return "";
    }
    const label = findIn(parent, ":scope>span,h1,h2,h3,h4,h5,h6");
    return label ? this.text(label) : this.#label(parent);
  }

  /** The value that a page action of the project asks for. */
  extract(source: DataSource, element: Element) {
    if (source.sourceType !== "DOM_ELEMENT") {
      return;
    }
    const root = source.scope
      ? closestOf(element, source.scope)
      : document.documentElement;
    const found =
      root && source.selector ? findIn(root, source.selector) : root;
    if (found && source.elementExtractType === "TEXT") {
      return this.text(found);
    }
    return found &&
      source.elementExtractType === "ATTRIBUTE" &&
      source.attribute
      ? readAttribute(found, source.attribute)
      : undefined;
  }

  properties(action: ActionType, element: Element): Fields {
    const { left, top } = memberOf(element, "getBoundingClientRect").call(
      element
    );
    const hierarchy = this.#hierarchy(element);
    const attributes = this.#attributes(
      element,
      new Set(withAncestors(element).flatMap(maskedNames))
    );
    const marked = Object.entries(attributes).filter(
      ([name]) => name.startsWith(this.#prefix) && name !== this.#prefix
    );
    const isLink = action === "click" && element instanceof HTMLAnchorElement;
    return withoutEmpty({
      ...labeled({
        "Element Aria Label": attributes["aria-label"],
        "Element Attributes": Object.fromEntries(
          marked.map(([name, value]) => [
            name.slice(this.#prefix.length),
            value,
          ])
        ),
        "Element Class": attributeOf(element, "class"),
        "Element Hierarchy": hierarchy,
        "Element Href": isLink
          ? this.#mask(element.href.slice(0, maximumAttribute))
          : undefined,
        "Element ID": attributeOf(element, "id"),
        "Element Parent Label": this.#label(element),
        "Element Path": this.path(element),
        "Element Position Left": Math.round(left),
        "Element Position Top": Math.round(top),
        "Element Tag": tagOf(element),
        "Element Text": this.text(element),
        "Page Title": pageTitle(this.#mask),
        "Page URL": readable(withoutQuery(location.href)),
        "Viewport Height": innerHeight,
        "Viewport Width": innerWidth,
      }),
      ...pageViewProperty(),
    });
  }
}
