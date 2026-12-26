import { memberOf } from "@ownside/core/forms";

/**
 * Find elements with the selectors of Pendo. Besides CSS they know `:contains("text")`,
 * `:eq(1)`, `:first`, `:last` and `::shadow`, which leads into an open shadow root.
 */
const special =
  /^:{1,2}(?<name>contains|eq|first|last|shadow)(?![\w-])(?:\((?<value>"[^"]*"|'[^']*'|[^)]*)\))?/u;

const splitList = (selector: string) => {
  const parts: string[] = [];
  let depth = 0;
  let quote = "";
  let start = 0;
  for (const [index, character] of [...selector].entries()) {
    if (quote) {
      quote = character === quote ? "" : quote;
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === "(" || character === "[") {
      depth += 1;
    } else if (character === ")" || character === "]") {
      depth -= 1;
    } else if (character === "," && depth === 0) {
      parts.push([...selector].slice(start, index).join(""));
      start = index + 1;
    }
  }
  return [...parts, [...selector].slice(start).join("")]
    .map((part) => part.trim())
    .filter(Boolean);
};
interface Cut {
  after: string;
  before: string;
  name: string;
  value: string;
}
const cutAtSpecial = (selector: string): Cut | undefined => {
  let quote = "";
  let depth = 0;
  for (let index = 0; index < selector.length; index += 1) {
    const character = selector[index] ?? "";
    if (quote) {
      quote = character === quote ? "" : quote;
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === "[" || character === "(") {
      depth += 1;
    } else if (character === "]" || character === ")") {
      depth -= 1;
    } else if (character === ":" && depth === 0) {
      const match = special.exec(selector.slice(index));
      if (match?.groups) {
        return {
          after: selector.slice(index + match[0].length),
          before: selector.slice(0, index),
          name: match.groups.name ?? "",
          value: (match.groups.value ?? "").replaceAll(/^["']|["']$/gu, ""),
        };
      }
    }
  }
};
const query = (roots: ParentNode[], selector: string, scoped: boolean) =>
  roots.flatMap((root) => [
    ...memberOf(root, "querySelectorAll").call(
      root,
      scoped && root instanceof Element ? `:scope ${selector}` : selector
    ),
  ]);
const pick = (found: Element[], { name, value }: Cut): ParentNode[] => {
  switch (name) {
    case "contains": {
      return found.filter((element) =>
        (memberOf(element, "textContent") ?? "").includes(value)
      );
    }
    case "eq": {
      return found.slice(Number(value)).slice(0, 1);
    }
    case "first": {
      return found.slice(0, 1);
    }
    case "last": {
      return found.slice(-1);
    }
    default: {
      return found.flatMap((element) => memberOf(element, "shadowRoot") ?? []);
    }
  }
};
const isElement = (node: ParentNode): node is Element =>
  node instanceof Element;
const findPart = (
  roots: ParentNode[],
  selector: string,
  scoped = false
): Element[] => {
  const cut = cutAtSpecial(selector);
  if (!cut) {
    return query(roots, selector, scoped);
  }
  const before = cut.before.trim();
  const bare = before === "" || /[\s>+~]$/u.test(cut.before);
  const found = query(roots, bare ? `${before} *` : before, scoped);
  let chosen = pick(found, cut);
  // What follows without a space still belongs to the same element.
  let rest = cut.after;
  for (
    let attached = /^[^\s>+~]/u.test(rest);
    attached;
    attached = /^[^\s>+~]/u.test(rest)
  ) {
    const next = cutAtSpecial(rest);
    const joined = rest.startsWith(":") && next?.before === "";
    if (next && joined) {
      chosen = pick(
        chosen.filter((node) => isElement(node)),
        next
      );
      rest = next.after;
    } else {
      const own = /^[^\s>+~]+/u.exec(rest)?.[0] ?? "";
      chosen = chosen.filter(
        (node) => isElement(node) && memberOf(node, "matches").call(node, own)
      );
      rest = rest.slice(own.length);
    }
  }
  return rest.trim()
    ? findPart(chosen, rest.trim(), true)
    : chosen.filter((node) => isElement(node));
};
/** Open shadow roots that selectors also look in, while a client asks for it. */
let observedRoots: WeakRef<ShadowRoot>[] = [];
let knownRoots = new WeakSet<ShadowRoot>();
let observers = 0;
const addRoot = (root: ShadowRoot) => {
  if (!knownRoots.has(root)) {
    knownRoots.add(root);
    observedRoots.push(new WeakRef(root));
  }
};
const addRoots = (parent: ParentNode) => {
  for (const element of parent.querySelectorAll("*")) {
    const shadowRoot = memberOf(element, "shadowRoot");
    if (shadowRoot) {
      addRoot(shadowRoot);
      addRoots(shadowRoot);
    }
  }
};
/** Let selectors match inside open shadow roots without `::shadow`. */
export const observeShadowRoots = (signal: AbortSignal) => {
  const { prototype } = Element;
  const original = prototype.attachShadow;
  const attachShadow = function attachShadow(
    this: Element,
    init: ShadowRootInit
  ) {
    const root = original.call(this, init);
    if (root.mode === "open" && !signal.aborted) {
      addRoot(root);
    }
    return root;
  };
  prototype.attachShadow = attachShadow;
  observers += 1;
  addRoots(document);
  signal.addEventListener(
    "abort",
    () => {
      if (prototype.attachShadow === attachShadow) {
        prototype.attachShadow = original;
      }
      observers -= 1;
      if (observers === 0) {
        observedRoots = [];
        knownRoots = new WeakSet();
      }
    },
    { once: true }
  );
};
const isWithin = (node: Node, holder: Node): boolean => {
  if (memberOf(holder, "contains").call(holder, node)) {
    return true;
  }
  const root = memberOf(node, "getRootNode").call(node);
  return root instanceof ShadowRoot && isWithin(root.host, holder);
};
const rootsWithin = (root: ParentNode): ParentNode[] => {
  const known = observedRoots.map((reference) => reference.deref());
  if (known.includes(undefined)) {
    observedRoots = observedRoots.filter((reference) => reference.deref());
  }
  return [
    root,
    ...known.filter(
      (shadowRoot) =>
        shadowRoot !== undefined && isWithin(shadowRoot.host, root)
    ),
  ].filter((item) => item !== undefined);
};
/** A selector that the browser rejects finds nothing. */
export const findAll = (
  selector: string | undefined,
  root: ParentNode = document
): Element[] => {
  if (!selector) {
    return [];
  }
  const roots = selector.includes("::shadow") ? [root] : rootsWithin(root);
  try {
    const parts = splitList(selector);
    return [
      ...new Set(
        roots.flatMap((item) => parts.flatMap((part) => findPart([item], part)))
      ),
    ];
  } catch {
    return [];
  }
};
export const findOne = (selector: string | undefined, root?: ParentNode) =>
  findAll(selector, root)[0];
export const matchesSelector = (element: Element, selector: string) =>
  findAll(selector, memberOf(element, "ownerDocument")).includes(element) ||
  (memberOf(element, "getRootNode").call(element) instanceof ShadowRoot &&
    findAll(selector).includes(element));
