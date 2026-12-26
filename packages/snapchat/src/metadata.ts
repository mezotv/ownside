import { fieldsOf, listOf, parseValue } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { flatten, redact } from "./payload.js";
import { append } from "./properties.js";

const attribute = (element: Element, name: string) =>
  element.getAttribute(name) || undefined;
const contentOf = (element: Element) =>
  attribute(element, "content") ||
  element.textContent ||
  attribute(element, "src");

const linkedData = (page: Document) =>
  [...page.querySelectorAll('script[type="application/ld+json"]')].flatMap(
    ({ textContent }) => {
      const value = parseValue(textContent);
      return Array.isArray(value) ? listOf(value) : [value];
    }
  );

const members = (
  scope: Element,
  read: (element: Element) => Value = contentOf
) => {
  const result: Record<string, Value> = {};
  for (const element of scope.querySelectorAll("[itemprop]")) {
    const name = attribute(element, "itemprop");
    const value = read(element);
    if (name && value) {
      result[name] = append(result[name], value);
    }
  }
  return result;
};
/** Microdata, where a property can hold another item. */
const items = (page: Document): Fields[] =>
  [...page.querySelectorAll("[itemscope]")].flatMap((element) => {
    const type = attribute(element, "itemtype");
    if (!type) {
      return [];
    }
    const properties = members(element, (member) => {
      const value = contentOf(member);
      const nested = member.matches("[itemscope]")
        ? attribute(member, "itemtype")
        : undefined;
      return value && nested
        ? { properties: members(member), type: nested }
        : value;
    });
    return [{ properties, type }];
  });

const named = (page: Document, selector: string, name: string, prefix = "") =>
  [...page.querySelectorAll(selector)].flatMap((element) => {
    const key = attribute(element, name);
    const content = attribute(element, "content");
    return key && content ? [{ [`${prefix}${key}`]: content }] : [];
  });

/** Collect the structured data that describes this page to search engines and social networks. */
export const pageMetadata = (page: Document) => {
  const title = page.querySelector("title")?.textContent;
  const canonical = [...page.querySelectorAll('link[rel="canonical"]')]
    .map((link) => attribute(link, "href"))
    .filter((address) => address !== undefined);
  const groups: [protocol: number, tags: Value[]][] = [
    [1, items(page)],
    [
      3,
      [
        ...named(page, '[property^="og:"]', "property"),
        ...named(page, '[property^="product:"]', "property"),
      ],
    ],
    [4, linkedData(page)],
    [
      5,
      [
        ...named(page, "meta[name]", "name", "meta:"),
        ...(title ? [{ title }] : []),
      ],
    ],
    [6, canonical.map((canonicalUrl) => ({ canonicalUrl }))],
  ];
  return groups.flatMap(([tagProtocol, tags]) =>
    tags.map((tag) => ({
      tagData: flatten(fieldsOf(redact({ tag }).tag)),
      tagProtocol,
    }))
  );
};
