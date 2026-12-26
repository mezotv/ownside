import { nestedController } from "../../forms/scope.js";

/**
 * Fills an element of the page. What it adds and follows ends with the signal. An element
 * that returns a function follows its own attributes with it. Others are filled again.
 */
export type Fill = (
  node: HTMLElement,
  signal: AbortSignal
) => (() => void) | undefined;

interface Kind {
  fill: Fill | undefined;
  /** Whether an element keeps its content while it is not in the page. */
  keeps: (node: HTMLElement) => boolean;
  /** The elements in the page, with what runs in each of them. */
  nodes: Map<HTMLElement, Content | undefined>;
}
interface Content {
  controller: AbortController;
  update: (() => void) | undefined;
}
const keepsNothing = (_node: HTMLElement) => false;
/** A page can define an element only once, so its content comes from here. */
const kinds = new Map<string, Kind>();

const empty = (kind: Kind, node: HTMLElement) => {
  kind.nodes.get(node)?.controller.abort();
  kind.nodes.set(node, undefined);
  node.replaceChildren();
};
const fillAgain = (kind: Kind, node: HTMLElement) => {
  empty(kind, node);
  if (kind.fill) {
    const controller = new AbortController();
    kind.nodes.set(node, {
      controller,
      update: kind.fill(node, controller.signal),
    });
  }
};

const define = (name: string, attributes: readonly string[]) => {
  const kind: Kind = {
    fill: undefined,
    keeps: keepsNothing,
    nodes: new Map(),
  };
  // The class exists only in browsers.
  class HubElement extends HTMLElement {
    static get observedAttributes() {
      return attributes;
    }
    connectedCallback() {
      if (!kind.nodes.get(this)) {
        fillAgain(kind, this);
      }
    }
    disconnectedCallback() {
      if (!kind.keeps(this)) {
        empty(kind, this);
        kind.nodes.delete(this);
      }
    }
    attributeChangedCallback() {
      const content = kind.nodes.get(this);
      if (content?.update) {
        content.update();
      } else if (this.isConnected) {
        fillAgain(kind, this);
      }
    }
  }
  kinds.set(name, kind);
  customElements.define(name, HubElement);
  return kind;
};

/** Fill every element with a name, also those that the page adds later. */
export const fillElements = (
  signal: AbortSignal,
  name: string,
  attributes: readonly string[],
  fill: Fill,
  keeps = keepsNothing
) => {
  if (!kinds.has(name) && customElements.get(name)) {
    // Another copy of Klaviyo fills them.
    return;
  }
  const kind = kinds.get(name) ?? define(name, attributes);
  const update = (next: Fill | undefined) => {
    kind.fill = next;
    kind.keeps = keeps;
    for (const node of kind.nodes.keys()) {
      fillAgain(kind, node);
    }
  };
  update(fill);
  // oxlint-disable-next-line unicorn/no-useless-undefined -- The places become empty.
  signal.addEventListener("abort", () => update(undefined), { once: true });
};

/**
 * Fill the places that a theme marked. The key tells what a place shows. One that
 * changes its key is filled again, and one without a key stays as it is.
 */
export const fillSlots = (
  signal: AbortSignal,
  find: () => Iterable<HTMLElement>,
  keyOf: (node: HTMLElement) => string | undefined,
  fill: Fill
) => {
  const filled = new Map<
    HTMLElement,
    { controller: AbortController; key: string }
  >();
  const look = () => {
    for (const [node, { controller }] of filled) {
      if (!node.isConnected) {
        controller.abort();
        filled.delete(node);
      }
    }
    for (const node of find()) {
      const key = keyOf(node);
      const before = filled.get(node);
      if (key !== undefined && before?.key !== key) {
        before?.controller.abort();
        node.replaceChildren();
        const controller = nestedController(signal);
        filled.set(node, { controller, key });
        fill(node, controller.signal);
      }
    }
  };
  const observer = new MutationObserver(look);
  observer.observe(document.body, { childList: true, subtree: true });
  look();
  signal.addEventListener(
    "abort",
    () => {
      observer.disconnect();
      for (const node of filled.keys()) {
        node.replaceChildren();
      }
    },
    { once: true }
  );
};
