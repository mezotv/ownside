import { memberOf } from "@ownside/core/forms";

/** Target's visual editor adds `:eq(n)` and `:shadow` to CSS selectors. */
const position = /:eq\((?<index>\d+)\)/gu;
const identifier = /(?<mark>[#.])(?<name>-?\w+)/gu;

const query = (context: ParentNode, selector: string) => {
  const scope = context instanceof ShadowRoot ? ":host" : ":scope";
  const relative = /^\s*>/u.test(selector);
  return [
    ...context.querySelectorAll(relative ? `${scope} ${selector}` : selector),
  ];
};
const queryDeep = (context: ParentNode, selector: string): Element[] => {
  const [first = "", ...rest] = selector.split(":shadow");
  if (rest.length === 0) {
    return query(context, selector);
  }
  let parent = context;
  let found: Element[] = [];
  for (const part of [first, ...rest].map((text) => text.trim())) {
    if (!part) {
      parent =
        parent instanceof Element ? (parent.shadowRoot ?? parent) : parent;
      continue;
    }
    found = query(parent, part);
    const root = found[0]?.shadowRoot;
    if (!root) {
      return found;
    }
    parent = root;
  }
  return found;
};

export const selectAll = (selector: string): Element[] => {
  if (!selector.includes(":eq(")) {
    return queryDeep(document, selector);
  }
  const escaped = selector
    .trim()
    .replaceAll(
      identifier,
      (_match, mark: string, name: string) => mark + CSS.escape(name)
    );
  // Splitting on the captured number gives selectors and positions in turn.
  const parts = escaped.split(position).filter(Boolean);
  let context: ParentNode = document;
  let found: Element[] = [];
  for (let index = 0; index < parts.length; index += 2) {
    const nodes = queryDeep(context, parts[index] ?? "");
    const place = parts[index + 1];
    found =
      place === undefined
        ? nodes
        : nodes.slice(Number(place), Number(place) + 1);
    const [next] = found;
    if (!next) {
      return [];
    }
    context = next;
  }
  return found;
};
export const matches = (selector: string, element: Element) =>
  selector.includes(":eq(")
    ? selectAll(selector).includes(element)
    : memberOf(element, "matches").call(element, selector);

const patience = 5000;
/** Wait until a selector finds something, because offers can arrive first. */
export const whenSelected = async (selector: string, signal: AbortSignal) => {
  const present = selectAll(selector);
  if (present.length > 0) {
    return present;
  }
  const { promise, reject, resolve } = Promise.withResolvers<Element[]>();
  const settled = new AbortController();
  const observer = new MutationObserver(() => {
    const found = selectAll(selector);
    if (found.length > 0) {
      settled.abort();
      resolve(found);
    }
  });
  observer.observe(document, { childList: true, subtree: true });
  const giveUp = () => {
    settled.abort();
    reject(new Error(`Could not find: ${selector}`));
  };
  const timer = setTimeout(giveUp, patience);
  settled.signal.addEventListener("abort", () => {
    observer.disconnect();
    clearTimeout(timer);
  });
  signal.addEventListener("abort", giveUp, { signal: settled.signal });
  return await promise;
};
