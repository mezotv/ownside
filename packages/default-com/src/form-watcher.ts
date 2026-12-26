import {
  directForm,
  formOf,
  isElement,
  isForm,
  isFrame,
  isShadow,
  markSecret,
} from "./form-dom.js";
import type { TreeTracker } from "./trees.js";

const parts = "input,textarea,select,option,label,legend";
const labelled = "[aria-labelledby]";
/** Containers of whole applications. Naming a field with one means nothing. */
const appIds = new Set(["__next", "__nuxt", "app", "application", "root"]);
/** Changes of these can show or hide a form's fields. */
const visual = new Set([
  "class",
  "disabled",
  "hidden",
  "id",
  "open",
  "slot",
  "style",
]);
const filter = [
  ...visual,
  "aria-label",
  "aria-labelledby",
  "for",
  "media",
  "name",
  "placeholder",
  "required",
  "type",
  "value",
];
const isStyles = (element: Element) =>
  element.localName === "style" || element.matches('link[rel~="stylesheet" i]');
const holds = (element: Element, selector: string) =>
  element.matches(selector) || element.querySelector(selector) !== null;
const rootOf = (element: Element, place: Node = element) => {
  const root = place.getRootNode();
  if (isShadow(root)) {
    return root;
  }
  return element.isConnected || place.isConnected
    ? element.ownerDocument
    : element;
};
const idsIn = (element: Element) =>
  [element, ...element.querySelectorAll("[id]")]
    .map(({ id }) => id)
    .filter((id) => id && !appIds.has(id));

export interface WatcherEvents {
  /** The labels or fields of a form changed. */
  changed: (form: HTMLFormElement) => void;
  /** New documents may need listeners. */
  opened: () => void;
  /** The page's forms or their fields may be different now. */
  scan: () => void;
  /** Something changed how the page looks. */
  styled: () => void;
  /** Runs after every group of changes. */
  updated: () => void;
}
interface Findings {
  /** IDs of elements that can serve as labels, by the tree they belong to. */
  names: Map<ParentNode, Set<string>>;
  changed: Set<HTMLFormElement>;
  hasForms: boolean;
  hasFrames: boolean;
  isStyled: boolean;
}

const nameChanged = (
  { names }: Findings,
  tree: ParentNode,
  ids: (string | null)[]
) => {
  const known = names.get(tree) ?? new Set();
  for (const id of ids) {
    if (id && !appIds.has(id)) {
      known.add(id);
    }
  }
  names.set(tree, known);
};
/** Forms whose fields name a changed element as their label. */
const labelledForms = ({ names }: Findings) =>
  [...names].flatMap(([tree, ids]) =>
    ids.size === 0
      ? []
      : [...tree.querySelectorAll(labelled)]
          .filter((element) =>
            element
              .getAttribute("aria-labelledby")
              ?.split(/\s+/u)
              .some((id) => ids.has(id))
          )
          .map((element) => (isForm(element) ? element : formOf(element)))
          .filter((form) => form !== undefined)
  );
const textChanged = (findings: Findings, element: Element) => {
  findings.isStyled ||= element.localName === "style";
  const part = element.closest("label,option,legend");
  const form = part ? (directForm(part) ?? formOf(part)) : undefined;
  const { control } = part instanceof HTMLLabelElement ? part : {};
  const owner = form ?? (control ? formOf(control) : undefined);
  if (owner) {
    findings.changed.add(owner);
  }
  const named = element.closest("[id]");
  const isBlock =
    named &&
    named !== element.ownerDocument.body &&
    named !== element.ownerDocument.documentElement &&
    !named.querySelector("form");
  if (isBlock) {
    nameChanged(findings, rootOf(named), [named.id]);
  }
};
const attributeChanged = (
  findings: Findings,
  { attributeName, oldValue, target }: MutationRecord
) => {
  if (!isElement(target) || !attributeName) {
    return;
  }
  if (attributeName === "media") {
    findings.isStyled ||= isStyles(target);
    return;
  }
  if (attributeName === "type" && oldValue?.toLowerCase() === "password") {
    markSecret(target);
  }
  if (
    visual.has(attributeName) ||
    (attributeName === "name" && target.localName === "slot")
  ) {
    findings.isStyled = true;
  }
  if (attributeName === "id") {
    nameChanged(findings, rootOf(target), [oldValue, target.id]);
  }
  const isPart =
    attributeName === "value"
      ? target.localName === "option"
      : !visual.has(attributeName) &&
        target.matches("input,textarea,select,label,option");
  if (!isPart || oldValue === target.getAttribute(attributeName)) {
    return;
  }
  const label = target.closest("label");
  const form = formOf(target) ?? (label?.control && formOf(label.control));
  if (form) {
    findings.changed.add(form);
  }
};
const nodeChanged = (findings: Findings, node: Node, place: Node) => {
  if (!isElement(node)) {
    return;
  }
  findings.isStyled ||= node.localName === "slot" || isStyles(node);
  findings.hasForms ||= holds(node, "form");
  if (isElement(place) && holds(node, parts)) {
    findings.hasForms ||= Boolean(formOf(place) ?? formOf(node));
  }
  nameChanged(findings, rootOf(node, place), idsIn(node));
};

/** Watch the page for forms and fields that appear, change or go away. */
export const formWatcher = (
  trees: TreeTracker,
  signal: AbortSignal,
  events: WatcherEvents
) => {
  const observed = new WeakSet<Node>();
  const followed = new WeakSet<HTMLIFrameElement>();

  const childrenChanged = (
    findings: Findings,
    { addedNodes, removedNodes, target }: MutationRecord
  ) => {
    if (isElement(target)) {
      textChanged(findings, target);
    }
    for (const node of addedNodes) {
      nodeChanged(findings, node, target);
      if (isElement(node)) {
        trees.search(node);
        findings.hasFrames ||= holds(node, "iframe");
        findings.hasForms ||= [...node.querySelectorAll("*"), node].some(
          ({ shadowRoot }) => shadowRoot?.querySelector("form")
        );
      }
    }
    for (const node of removedNodes) {
      nodeChanged(findings, node, target);
    }
  };
  const onChange = (records: MutationRecord[]) => {
    const findings: Findings = {
      changed: new Set(),
      hasForms: false,
      hasFrames: false,
      isStyled: false,
      names: new Map(),
    };
    for (const record of records) {
      if (record.type === "attributes") {
        attributeChanged(findings, record);
      } else if (record.type === "childList") {
        childrenChanged(findings, record);
      } else if (record.target.parentElement) {
        textChanged(findings, record.target.parentElement);
      }
    }
    const changed = new Set([...findings.changed, ...labelledForms(findings)]);
    for (const form of changed) {
      events.changed(form);
    }
    if (findings.hasFrames) {
      events.opened();
    }
    if (findings.hasForms || findings.hasFrames || changed.size > 0) {
      events.scan();
    } else if (findings.isStyled) {
      events.styled();
    }
    events.updated();
  };

  const observer = new MutationObserver(onChange);
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });
  const observe = (tree: Document | ShadowRoot) => {
    if (observed.has(tree)) {
      return false;
    }
    observed.add(tree);
    observer.observe(tree, {
      attributeFilter: filter,
      attributeOldValue: true,
      attributes: true,
      characterData: true,
      childList: true,
      subtree: true,
    });
    tree.addEventListener(
      "load",
      ({ target }) => {
        if (isElement(target) && isStyles(target)) {
          events.styled();
        }
      },
      { capture: true, signal }
    );
    return true;
  };
  trees.listen(observe);
  /** Observe frames whose documents appeared since the last call. */
  const refresh = () => {
    let hasNew = false;
    for (const document of trees.documents()) {
      hasNew = observe(document) || hasNew;
      trees.treesOf(document);
    }
    for (const frame of trees.frames()) {
      if (isFrame(frame) && !followed.has(frame)) {
        followed.add(frame);
        frame.addEventListener(
          "load",
          () => {
            events.opened();
            events.scan();
          },
          { signal }
        );
      }
    }
    return hasNew;
  };
  return { refresh };
};
export type FormWatcher = ReturnType<typeof formWatcher>;
