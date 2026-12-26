import { isDetachedPage, isElement, isTag, surroundingElement } from "./dom.js";

export type InputKind =
  | "color"
  | "date"
  | "datetime-local"
  | "email"
  | "hidden"
  | "month"
  | "number"
  | "password"
  | "range"
  | "search"
  | "select"
  | "tel"
  | "text"
  | "textarea"
  | "time"
  | "url"
  | "week";

export interface PrivacyOptions {
  /** Replace matching elements with an empty box of the same size. */
  blockClass?: string | RegExp;
  blockSelector?: string | null;
  /** Exempt elements from blockClass and blockSelector. */
  unblockSelector?: string | null;
  /** Never report input events from matching controls. */
  ignoreClass?: string | RegExp;
  ignoreSelector?: string | null;
  /** Mask the text of matching elements and their descendants. */
  maskTextClass?: string | RegExp;
  maskTextSelector?: string | null;
  maskAllText?: boolean;
  /** Exempt matching elements from text masking. The nearest rule wins. */
  unmaskTextSelector?: string | null;
  /** Keep matching elements and everything in them masked, also in frames. No unmask rule applies there. */
  keepMaskedSelector?: string | null;
  maskAllInputs?: boolean;
  /** Mask the listed control types. Passwords are masked unless set to false. */
  maskInputOptions?: Partial<Record<InputKind, boolean>>;
  maskInputSelector?: string | null;
  unmaskInputSelector?: string | null;
  /** Decide for each select element. A failing function leaves it masked. */
  maskSelectFn?: (element: HTMLSelectElement) => boolean;
  maskInputFn?: (value: string, element: Element) => string;
  maskTextFn?: (value: string, element: Element | null) => string;
  maskAttributeFn?: (name: string, value: string, element: Element) => string;
}

export type Control =
  | HTMLInputElement
  | HTMLTextAreaElement
  | HTMLSelectElement;

const stars = (value: string) => "*".repeat(value.length);
const hideText = (value: string) => value.replaceAll(/\S/gu, "*");
// These controls keep a label or a fixed token in value, not visitor input.
const plainKinds = new Set([
  "button",
  "checkbox",
  "file",
  "image",
  "radio",
  "reset",
  "submit",
]);

type Matcher = (element: Element) => boolean;
const matcher = (
  classRule: string | RegExp | undefined,
  selector: string | null | undefined
): Matcher | undefined => {
  const selectors: string[] = [];
  if (selector) {
    selectors.push(selector);
  }
  const pattern = classRule instanceof RegExp ? classRule : undefined;
  if (classRule && !(classRule instanceof RegExp)) {
    selectors.push(`.${CSS.escape(classRule)}`);
  }
  if (!selectors.length && !pattern) {
    return;
  }
  const joined = selectors.join(",");
  if (joined) {
    // Fail at setup. A rule that silently never matches would expose content.
    document.createDocumentFragment().querySelector(joined);
  }
  return (element) =>
    (joined !== "" && element.matches(joined)) ||
    (pattern !== undefined &&
      [...element.classList].some((name) => name.search(pattern) !== -1));
};

export const controlKind = (element: Control) =>
  element.localName === "input" ? element.type : element.localName;

/** Compile privacy settings into the checks used by every observer. */
export const createPrivacy = (options: PrivacyOptions = {}) => {
  const block = matcher(
    options.blockClass ?? "rr-block",
    options.blockSelector
  );
  const unblock = matcher(undefined, options.unblockSelector);
  const ignore = matcher(
    options.ignoreClass ?? "rr-ignore",
    options.ignoreSelector
  );
  const mask = matcher(
    options.maskTextClass ?? "rr-mask",
    options.maskTextSelector
  );
  const unmaskRule = matcher(undefined, options.unmaskTextSelector);
  const keepMasked = matcher(undefined, options.keepMaskedSelector);
  const maskInput = matcher(undefined, options.maskInputSelector);
  const unmaskInput = matcher(undefined, options.unmaskInputSelector);
  const kinds = new Map(Object.entries(options.maskInputOptions ?? {}));
  const passwords = new WeakSet<Element>();

  const staysMasked = (start: Element) => {
    let element: Element | null = keepMasked ? start : null;
    while (element) {
      if (keepMasked?.(element)) {
        return true;
      }
      element = surroundingElement(element);
    }
    return false;
  };
  const unmask = (element: Element) =>
    Boolean(unmaskRule?.(element)) && !staysMasked(element);

  const blocked = (element: Element) =>
    Boolean(block?.(element)) && !unblock?.(element);

  /**
   * Whether the node or anything containing it is blocked, also outside its frame.
   * What is left of a removed frame counts as blocked.
   */
  const blockedTree = (node: Node) => {
    let element = isElement(node) ? node : surroundingElement(node);
    let top: Node = node;
    while (element) {
      if (blocked(element)) {
        return true;
      }
      top = element;
      element = surroundingElement(element);
    }
    return isDetachedPage(top.getRootNode({ composed: true }));
  };

  /** Resolve one element against the state inherited from its parent. */
  const maskedText = (element: Element, inherited: boolean) => {
    if (unmask(element)) {
      return false;
    }
    return inherited || Boolean(mask?.(element) || keepMasked?.(element));
  };

  const maskedTextTree = (node: Node) => {
    let element = isElement(node) ? node : surroundingElement(node);
    while (element) {
      if (unmask(element)) {
        return false;
      }
      if (mask?.(element) || keepMasked?.(element)) {
        return true;
      }
      element = surroundingElement(element);
    }
    return options.maskAllText ?? false;
  };

  const maskedInput = (element: Control) => {
    const kind = controlKind(element);
    if (kind === "password") {
      passwords.add(element);
    }
    // A "show password" toggle changes the type but not the sensitivity.
    if (passwords.has(element)) {
      return kinds.get("password") ?? true;
    }
    if (options.maskSelectFn && isTag(element, "select")) {
      try {
        return options.maskSelectFn(element);
      } catch {
        return true;
      }
    }
    if (unmaskInput?.(element)) {
      return false;
    }
    if (maskInput?.(element)) {
      return true;
    }
    if (plainKinds.has(kind)) {
      return false;
    }
    return kinds.get(kind) ?? options.maskAllInputs ?? false;
  };

  const attribute = (name: string, value: string, element: Element) =>
    options.maskAttributeFn?.(name, value, element) ?? value;

  return {
    attribute,
    blocked,
    blockedTree,
    ignored: (element: Element) => Boolean(ignore?.(element)),
    input(value: string, element: Control) {
      const isMasked = maskedInput(element);
      if (!value) {
        return value;
      }
      return attribute(
        "value",
        isMasked ? (options.maskInputFn ?? stars)(value, element) : value,
        element
      );
    },
    maskedInput,
    maskedText,
    maskedTextTree,
    text: (value: string, element: Element | null) =>
      (options.maskTextFn ?? hideText)(value, element),
  };
};
export type Privacy = ReturnType<typeof createPrivacy>;

export const isControl = (node: Node): node is Control =>
  isTag(node, "input") || isTag(node, "textarea") || isTag(node, "select");
