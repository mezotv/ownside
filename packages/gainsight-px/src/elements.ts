import { memberOf } from "@ownside/core/forms";
import type { Fields, Value } from "@ownside/core/values";

import type { Addresses } from "./addresses.js";
import { pathOf } from "./nodes.js";
import type { Settings } from "./settings.js";
import { isBlank, matchesName } from "./text.js";

const always = ["id", "class"];
const extra = new Map(
  Object.entries({
    a: ["href"],
    button: ["name", "value", "type"],
    img: ["src", "alt"],
    input: ["name", "type"],
    select: ["name"],
    textarea: ["name"],
  })
);
const longest = 255;

const tagOf = (element: Element) => memberOf(element, "tagName");
const positionOf = (element: Element) => {
  let all = 1;
  let same = 1;
  for (
    let previous = memberOf(element, "previousElementSibling");
    previous;
    previous = memberOf(previous, "previousElementSibling")
  ) {
    all += 1;
    same += tagOf(previous) === tagOf(element) ? 1 : 0;
  }
  return { all, same };
};

/** Describes elements by their names, positions and permitted attributes. */
export class Elements {
  readonly #addresses: Addresses;
  readonly #settings: Settings;
  constructor(settings: Settings, addresses: Addresses) {
    this.#settings = settings;
    this.#addresses = addresses;
  }
  #attribute({ name, value }: Attr) {
    const shown =
      (name === "href" || name === "src") &&
      !isBlank(value) &&
      !value.startsWith("data")
        ? this.#addresses.attribute(value)
        : value;
    const text = name === "class" ? shown.replaceAll(/\s\s+/gu, " ") : shown;
    return text.slice(0, longest);
  }
  #attributes(element: Element): Value {
    const kind = memberOf(element, "localName");
    const all = [...memberOf(element, "attributes")];
    const denied = this.#settings.denied(kind) ?? [];
    const wanted = this.#settings.list("elementAttributeWhitelist");
    const own = new Set([...always, ...(extra.get(kind) ?? [])]);
    const attributes = Object.fromEntries(
      all
        .filter(
          ({ name }) =>
            !denied.includes(name) &&
            (own.has(name) || matchesName(wanted, name))
        )
        .map((attribute) => [attribute.name, this.#attribute(attribute)])
    );
    if (element instanceof HTMLSelectElement) {
      const selected: Fields = { selectedIndex: element.selectedIndex };
      if (denied.length === 0) {
        selected.selectedValue = element.value;
      }
      return { ...attributes, ...selected };
    }
    return all.length > 0 ? attributes : null;
  }
  describe(element: Element): Fields {
    const { all, same } = positionOf(element);
    return Object.fromEntries([
      ["tagName", tagOf(element)],
      ["attributes", this.#attributes(element)],
      ["child_n", all],
      ["child_tag_n", same],
    ]);
  }
  tree(element: Element) {
    return pathOf(element).map((item) => this.describe(item));
  }
  /** What a button says, or what is chosen in a list. */
  value(element: Element) {
    const isAllowed = !this.#settings
      .denied(memberOf(element, "localName"))
      ?.includes("value");
    if (!isAllowed) {
      return;
    }
    if (element instanceof HTMLSelectElement) {
      return element.multiple
        ? [...element.selectedOptions].map(({ value }) => value).join(",")
        : element.value;
    }
    return element instanceof HTMLButtonElement
      ? (element.textContent ?? "")
      : undefined;
  }
}
