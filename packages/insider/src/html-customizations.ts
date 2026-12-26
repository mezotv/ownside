import type { AttributeChange, Customization } from "./campaign-settings.js";
import { debug, LEVEL } from "./debug.js";
import { findAll, removeElement } from "./elements.js";
import { cleanHtml, isUnsafe } from "./templates/clean-html.js";

/** One kind of change, and how to take it back. */
export interface Change {
  apply: () => void;
  undo: () => void;
}

const duplicateClass = "ins-custom-duplicated-element";
const flags = new Set(["checked", "disabled", "muted", "selected"]);

const removeAll = (selector: string) => {
  for (const element of findAll(selector)) {
    removeElement(element);
  }
};
const byClass = (name: string) => `.${CSS.escape(name)}`;
const copyOf = (element: Element) => document.importNode(element, true);

type Place = "after" | "append" | "before" | "prepend";
/** One new element moves from match to match. Several are copied for every match. */
const insert = (targets: Element[], added: Element[], place: Place) => {
  for (const target of targets) {
    const items = added.length === 1 ? added : added.map(copyOf);
    const isReversed = place === "prepend" || place === "after";
    // Each item goes directly next to the edge, so the last one ends up first.
    target[place](...(isReversed ? items.toReversed() : items));
  }
};
const optionPlaces = new Map<string | undefined, Place>([
  ["after", "append"],
  ["before", "prepend"],
  ["elementAfter", "after"],
  ["elementBefore", "before"],
]);
const placeOf = (option: string | undefined, added: Element[]) => {
  const isSingle = ["IMG", "INPUT"].includes(added[0]?.tagName ?? "");
  // Pictures and fields stay next to the element.
  return isSingle && (option === "after" || option === "before")
    ? option
    : optionPlaces.get(option);
};

const insertion = (
  { id, insertOption }: Customization,
  targets: Element[],
  create: () => Element[]
): Change => ({
  apply() {
    const added = create();
    for (const element of added) {
      element.classList.add(id);
    }
    const place = placeOf(insertOption, added);
    if (place) {
      insert(targets, added, place);
    }
  },
  undo: () => removeAll(byClass(id)),
});

const isPlace = (value: string | undefined): value is Place =>
  value === "after" ||
  value === "append" ||
  value === "before" ||
  value === "prepend";
const placement = (change: Customization, targets: Element[]): Change => ({
  apply() {
    const { html = "", id, placement: place, recordId } = change;
    const added = [...cleanHtml(html).children];
    const replaces = place === "none" || place === "html";
    for (const element of added) {
      element.classList.add(id);
      if (replaces) {
        element.classList.add(`${id}-${recordId}`);
      }
    }
    for (const target of targets) {
      const [first, ...others] = added.map(copyOf);
      if (isPlace(place) && first) {
        insert([target], [first, ...others], place);
      } else if (replaces && first) {
        target.replaceWith(first);
      }
    }
  },
  undo() {
    if (change.ib) {
      removeAll(".ins-custom-badge");
    } else if (isPlace(change.placement)) {
      removeAll('[id*="ins-custom-container-"]');
    }
  },
});

const duplication = ({ originalSelectorString = "" }: Customization) => ({
  apply() {
    const originals = findAll(originalSelectorString);
    const copies = originals.map(copyOf);
    for (const copy of copies) {
      copy.classList.add(duplicateClass);
    }
    insert(originals, copies, "after");
  },
  undo: () => removeAll(byClass(duplicateClass)),
});

/** Elements that can start code, also when only an attribute or their text changes. */
const active = new Set([
  "animate",
  "applet",
  "base",
  "embed",
  "object",
  "script",
  "set",
]);
const isActive = ({ localName }: Element) => active.has(localName);
/** Whether a new or missing value of this attribute could let the element run code. */
const guards = (element: Element, name: string) =>
  isActive(element) ||
  name.toLowerCase() === "sandbox" ||
  (element.localName === "meta" &&
    (name.toLowerCase() === "http-equiv" ||
      element.hasAttribute("http-equiv")));

const setAttribute = (element: Element, name: string, value: string) => {
  if (isUnsafe(element, name.toLowerCase(), value)) {
    return;
  }
  element.setAttribute(name, value);
  // A field that the visitor changed no longer follows its attribute.
  if (name === "value" && element instanceof HTMLInputElement) {
    element.value = value;
  } else if (flags.has(name)) {
    Object.assign(element, { [name]: value !== "" });
  }
};
const setAll = (elements: Element[], name: string, value: string | null) => {
  for (const element of elements) {
    if (guards(element, name)) {
      debug(
        "Left the %s attribute of a page element alone.",
        LEVEL.warning,
        name
      );
    } else if (value === null) {
      element.removeAttribute(name);
    } else {
      setAttribute(element, name, value);
    }
  }
};

/** Create the changes that put new content into the page. */
export const createHtmlCustomizations = () => {
  const parents = new WeakMap<Customization, string>();
  const oldValues = new WeakMap<AttributeChange, string>();

  const text = (change: Customization, targets: Element[]): Change => ({
    apply() {
      const { html = "", parentNodeSelector = "" } = change;
      const [parent] = findAll(parentNodeSelector);
      parents.set(change, parent?.innerHTML || parent?.outerHTML || "");
      const isEmpty = !targets[0]?.innerHTML;
      // Text in an empty script would run.
      for (const target of targets.filter((item) => !isActive(item))) {
        const content = cleanHtml(html);
        if (isEmpty) {
          target.replaceWith(content);
        } else {
          target.replaceChildren(content);
        }
      }
    },
    undo() {
      const before = parents.get(change);
      if (change.type !== "changedText" || before === undefined) {
        return;
      }
      const found = findAll(change.parentNodeSelector ?? "");
      for (const parent of found.filter((item) => !isActive(item))) {
        parent.replaceChildren(cleanHtml(before));
      }
    },
  });
  const attributes = (
    { attrs = [] }: Customization,
    elements: Element[]
  ): Change => ({
    apply() {
      for (const change of attrs) {
        const { key, type, val, value } = change;
        const before = elements[0]?.getAttribute(key);
        if (before) {
          oldValues.set(change, before);
        } else {
          oldValues.delete(change);
        }
        setAll(
          elements,
          key,
          type === "deleted" ? null : val || String(value ?? "")
        );
      }
    },
    undo() {
      for (const change of attrs) {
        setAll(
          elements,
          change.key,
          change.type === "added" ? null : (oldValues.get(change) ?? null)
        );
      }
    },
  });

  return {
    /** The change for a customization, if this kind of change exists. */
    create(change: Customization, elements: Element[]): Change | undefined {
      switch (change.type) {
        case "changedHTML":
        case "changedText": {
          return text(change, elements);
        }
        case "duplicateElement": {
          return duplication(change);
        }
        case "elementAttr": {
          return attributes(change, elements);
        }
        case "html": {
          return placement(change, elements);
        }
        case "insertImage": {
          return insertion(change, elements, () => {
            const image = document.createElement("img");
            setAttribute(image, "src", change.src ?? "");
            return [image];
          });
        }
        case "insertedHTML": {
          return insertion(change, elements, () => [
            ...cleanHtml(change.html ?? "").children,
          ]);
        }
        default: {
          return undefined;
        }
      }
    },
  };
};
