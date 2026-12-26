import { accountMarkup } from "@ownside/widget/markup";

export type ViewChild = View | string | false | null | undefined;
type Listen = (event: Event) => void;
/** An element as it should be now. `update` changes the page to match. */
export interface View {
  attributes?: Record<string, boolean | number | string | null | undefined>;
  checked?: boolean;
  children?: readonly ViewChild[];
  /** HTML of the account, in place of children. */
  html?: string | undefined;
  /** Another script builds the content. */
  isForeign?: boolean;
  /** Tells elements of one kind apart. */
  key?: string;
  /** Runs once, when the element is new. */
  mounted?: (element: HTMLElement) => void;
  on?: Record<string, Listen | undefined>;
  tag: string;
  value?: string;
}
interface Drawn {
  html?: string | undefined;
  name: string;
  view: View;
}

const drawn = new WeakMap<Node, Drawn>();
const nameOf = ({ key, tag }: View) => `${tag}#${key ?? ""}`;

const setAttributes = (element: Element, { attributes = {} }: View) => {
  const wanted = new Map(
    Object.entries(attributes).flatMap(([name, value]) =>
      value === undefined || value === null || value === false
        ? []
        : [[name, value === true ? "" : String(value)] as const]
    )
  );
  const before = Object.keys(drawn.get(element)?.view.attributes ?? {});
  for (const name of before) {
    if (!wanted.has(name)) {
      element.removeAttribute(name);
    }
  }
  for (const [name, value] of wanted) {
    if (element.getAttribute(name) !== value) {
      element.setAttribute(name, value);
    }
  }
};
/** Listeners stay for as long as the element. They look up what to do now. */
const listen = (element: Element, { on = {} }: View) => {
  for (const type of Object.keys(on)) {
    element.addEventListener(type, (event) =>
      drawn.get(element)?.view.on?.[type]?.(event)
    );
  }
};
/** What a visitor changes lives in properties, which attributes do not follow. */
const setState = (element: Element, { checked, value }: View) => {
  // SAFETY: Only views of form controls carry a value or a check mark.
  const control = element as HTMLInputElement;
  if (value !== undefined && control.value !== value) {
    control.value = value;
  }
  if (checked !== undefined && control.checked !== checked) {
    control.checked = checked;
  }
};

const isView = (child: ViewChild): child is View => Object(child) === child;
/** An unchanged text stays, so that a selection in it does too. */
const textNode = (parent: Element, index: number, text: string) => {
  const before = parent.childNodes[index];
  return before?.nodeType === Node.TEXT_NODE && before.nodeValue === text
    ? before
    : parent.ownerDocument.createTextNode(text);
};
const place = (parent: Element, nodes: readonly Node[]) => {
  const kept = new Set(nodes);
  // Removing first keeps the others in place, so frames do not load again.
  const stale = [...parent.childNodes].filter((child) => !kept.has(child));
  for (const child of stale) {
    child.remove();
  }
  for (const [index, child] of nodes.entries()) {
    const current = parent.childNodes[index];
    if (!current) {
      parent.append(child);
    } else if (current !== child) {
      current.before(child);
    }
  }
};

const drawings = "http://www.w3.org/2000/svg";
const createChild = (parent: Element, tag: string) =>
  tag === "svg" || parent.namespaceURI === drawings
    ? parent.ownerDocument.createElementNS(drawings, tag)
    : parent.ownerDocument.createElement(tag);

/** Change the content of an element, and keep what is there already. */
export const update = (parent: Element, children: readonly ViewChild[]) => {
  const free = new Map<string, Element>();
  for (const child of parent.children) {
    const before = drawn.get(child);
    if (before) {
      free.set(before.name, child);
    }
  }
  const nodes = children
    .filter((child) => child !== undefined && child !== null && child !== false)
    .map((child, index) => {
      if (!isView(child)) {
        return textNode(parent, index, child);
      }
      const name = nameOf(child);
      const known = free.get(name);
      free.delete(name);
      const element = known ?? createChild(parent, child.tag);
      const before = drawn.get(element);
      setAttributes(element, child);
      drawn.set(element, { html: child.html, name, view: child });
      if (child.html !== undefined) {
        if (child.html !== before?.html) {
          element.replaceChildren(accountMarkup(child.html));
        }
      } else if (!child.isForeign) {
        update(element, child.children ?? []);
      }
      setState(element, child);
      if (!known) {
        listen(element, child);
        // SAFETY: Only the views of HTML elements ask for this.
        child.mounted?.(element as HTMLElement);
      }
      return element;
    });
  place(parent, nodes);
};
/** Take everything out that `update` put in. */
export const clear = (parent: Element) => parent.replaceChildren();

const nothing = (): readonly ViewChild[] => [];
/** A place whose content follows from a function, which every drawing runs again. */
export const createCanvas = (target: Element, signal: AbortSignal) => {
  let content = nothing;
  let isShown = false;
  let isDrawing = false;
  let isStale = false;
  const draw = () => {
    isStale = true;
    // Taking a field away may move the focus, which calls for another drawing.
    if (isDrawing || !isShown) {
      return;
    }
    isDrawing = true;
    try {
      while (isStale && !signal.aborted) {
        isStale = false;
        update(target, content());
      }
    } finally {
      isDrawing = false;
    }
  };
  signal.addEventListener("abort", () => clear(target), { once: true });
  return {
    draw,
    /** Set the function, and draw for the first time. */
    show(next: () => readonly ViewChild[]) {
      content = next;
      isShown = true;
      draw();
    },
  };
};
