import { isSecret, memberOf } from "@ownside/core/forms";
import type { Fields, Value } from "@ownside/core/values";
import { compact, fieldsOf, isFields, isText } from "@ownside/core/values";

import type { Address } from "./address.js";
import type { Config } from "./config.js";
import { isData } from "./config.js";
import { inOrder } from "./field-order.js";
import type { Setting } from "./settings.js";
import type { TextRules } from "./text-rules.js";

const longestValue = 256;
const mostAttributes = 64;
/** The attributes that Pendo reads without being asked. */
const usualAttributes = new Map([
  ["a", ["href"]],
  ["button", ["value", "name"]],
  ["img", ["src", "alt"]],
  ["select", ["name", "type", "selectedIndex"]],
  ["textarea", ["name"]],
  ['input[type="submit"]', ["name", "type", "value"]],
  ['input[type="button"]', ["name", "type", "value"]],
  ['input[type="radio"]', ["name", "type"]],
  ['input[type="checkbox"]', ["name", "type"]],
  ['input[type="password"]', ["name", "type"]],
  ['input[type="text"]', ["name", "type"]],
]);
type Matcher = (name: string) => boolean;

const patternOf = (value: Value) => {
  const text = String(value);
  const flags = /\/(?<flags>[a-z]*)$/u.exec(text)?.groups?.flags ?? "";
  return new RegExp(
    text.replace(/^\//u, "").replace(/\/[a-z]*$/u, ""),
    // The original writes plain patterns, which the u flag could reject.
    flags
  );
};
/** Read a list of attribute names, a pattern, or a pattern written as text. */
const matcherOf = (rule: Setting | undefined): Matcher => {
  if (rule instanceof RegExp) {
    return (name) => new RegExp(rule.source, rule.flags).test(name);
  }
  if (!isData(rule)) {
    return () => false;
  }
  const patterns = (Array.isArray(rule) ? rule : [rule]).flatMap((item) => {
    const { regexp, value } = fieldsOf(item);
    if (regexp) {
      return [patternOf(value)];
    }
    return Array.isArray(rule) && isFields(item)
      ? [new RegExp(`^${String(value)}$`, "iu")]
      : [];
  });
  return (name) => patterns.some((pattern) => pattern.test(name));
};

/** The parent of a node. The host of a shadow root counts as its parent. */
export const parentOf = (node: Node): Node | null =>
  node instanceof ShadowRoot ? node.host : memberOf(node, "parentNode");
/** The first node that an event reached, also inside an open shadow root. */
export const targetOf = (event: Event) => {
  const [first] = event.composedPath();
  const target = first ?? event.target;
  if (!(target instanceof Node)) {
    return;
  }
  return memberOf(target, "nodeType") === Node.TEXT_NODE
    ? (target.parentNode ?? undefined)
    : target;
};

const isTop = (node: Node) =>
  node === document.body ||
  (memberOf(node, "parentNode") === null && !(node instanceof ShadowRoot));
const isElement = (node: Node): node is Element =>
  memberOf(node, "nodeType") === Node.ELEMENT_NODE;
/** Nobody can see these values, or they are secret. */
const hidesValue = (element: Element) =>
  element instanceof HTMLInputElement &&
  (element.type === "hidden" || isSecret(element));

interface ElementFactsOptions {
  address: Address;
  config: Config;
  rules: TextRules;
}
/** Describe an element and the elements around it, for clicks and feature rules. */
export const createElementFacts = ({
  address,
  config,
  rules,
}: ElementFactsOptions) => {
  const attributeOf = (element: Element, name: string) => {
    const raw = memberOf(element, "getAttribute").call(element, name);
    if (raw === null) {
      return null;
    }
    const isAddress = ["href", "src"].includes(name.toLowerCase());
    const text = isAddress ? address.attribute(raw) : raw;
    const isLink =
      (memberOf(element, "localName") === "a" && name === "href") ||
      (memberOf(element, "localName") === "img" && name === "src");
    if (isLink && address.customized()) {
      return address.sanitize(
        raw.startsWith("data:") ? raw.slice(0, raw.indexOf(",")) : raw
      );
    }
    return text.trim().slice(0, longestValue);
  };
  const namesOf = (element: Element, usual: readonly string[]) => {
    const wanted = matcherOf(config.setting("htmlAttributes"));
    const refused = matcherOf(config.setting("htmlAttributeBlacklist"));
    const found = [...memberOf(element, "attributes")].filter(
      ({ nodeName }) =>
        !(nodeName === "value" && hidesValue(element)) &&
        (wanted(nodeName) || usual.includes(nodeName)) &&
        !refused(nodeName)
    );
    if (found.length <= mostAttributes) {
      return found.map(({ nodeName }) => nodeName);
    }
    const rank = ({ nodeName, value }: Attr) => {
      if (usual.includes(nodeName)) {
        return 0;
      }
      return value.length > longestValue ? 2 : 1;
    };
    return found
      .toSorted(
        (first, second) =>
          rank(first) - rank(second) ||
          (first.nodeName < second.nodeName ? -1 : 1)
      )
      .slice(0, mostAttributes)
      .map(({ nodeName }) => nodeName);
  };
  const attributesOf = (node: Node): Fields => {
    if (!isElement(node)) {
      return {};
    }
    const tag = memberOf(node, "localName");
    const usual =
      usualAttributes.get(
        tag === "input" && node instanceof HTMLInputElement
          ? `input[type="${node.type}"]`
          : tag
      ) ?? [];
    return Object.fromEntries(
      namesOf(node, usual).map((name) => [
        name.toLowerCase(),
        attributeOf(node, name),
      ])
    );
  };
  const facts = (node: Node, source: Node): Fields => {
    const refused = matcherOf(config.setting("htmlAttributeBlacklist"));
    const parent = memberOf(node, "parentNode");
    const siblings: Node[] = parent ? [...memberOf(parent, "childNodes")] : [];
    const element = isElement(node) ? node : undefined;
    return compact(
      inOrder("tag id cls title attrs myIndex childIndex txt parentElem", {
        attrs: attributesOf(node),
        childIndex:
          siblings.length > 0
            ? siblings
                .filter((item): item is Node => isElement(item))
                .indexOf(node)
            : undefined,
        cls:
          (element &&
            memberOf(element, "getAttribute").call(element, "class")) ??
          "",
        id: (element && memberOf(element, "id")) ?? "",
        myIndex: siblings.length > 0 ? siblings.indexOf(node) : undefined,
        tag:
          node instanceof ShadowRoot
            ? "#shadow-root"
            : memberOf(node, "nodeName"),
        title: refused("title")
          ? undefined
          : (element && attributeOf(element, "title")) || null,
        txt: node === source ? rules.capture(node) : undefined,
      })
    );
  };
  /** Add the facts of the element before this one, when the page asks for them. */
  const withSibling = (described: Fields, node: Node): Fields => {
    const previous = isElement(node)
      ? memberOf(node, "previousElementSibling")
      : null;
    if (!config.flag("siblingSelectors") || !previous) {
      return described;
    }
    const names = new Map([
      ["cls", "class"],
      ["txt", "pendo_text"],
    ]);
    const attrs: Fields = { ...fieldsOf(described.attrs) };
    for (const [name, value] of Object.entries(facts(previous, previous))) {
      const key = `_pendo_sibling_${names.get(name) ?? name}`;
      if (isFields(value)) {
        for (const [inner, item] of Object.entries(value)) {
          if (item) {
            attrs[`${key}_${inner}`] = item;
          }
        }
      } else if (isText(value) && value) {
        attrs[key] = value;
      }
    }
    return { ...described, attrs };
  };
  return {
    /** Undefined when the page asks to leave this element out. */
    describe(source: Node): Fields | undefined {
      const chain: Fields[] = [];
      let ignored = false;
      for (
        let node: Node | null = source;
        node;
        node = isTop(node) ? null : parentOf(node)
      ) {
        const described = withSibling(facts(node, source), node);
        ignored ||= /pendo-(?:analytics-)?ignore/u.test(String(described.cls));
        chain.push(described);
      }
      if (ignored) {
        return;
      }
      let result: Fields | undefined;
      for (const item of chain.toReversed()) {
        if (result) {
          item.parentElem = result;
        }
        result = item;
      }
      return result;
    },
  };
};
export type ElementFacts = ReturnType<typeof createElementFacts>;
