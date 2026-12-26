import { isFormToken } from "@ownside/core/forms";

/** Forms can come from frames, so classes of this window cannot identify them. */
const isElement = (node: EventTarget | null | undefined): node is Element =>
  node !== null &&
  node !== undefined &&
  "nodeType" in node &&
  node.nodeType === Node.ELEMENT_NODE;
const isNamed = (node: EventTarget | null | undefined, name: string) =>
  isElement(node) && node.localName === name;
export { isElement };
export const isInput = (
  node: EventTarget | null | undefined
): node is HTMLInputElement => isNamed(node, "input");
export const isSelect = (
  node: EventTarget | null | undefined
): node is HTMLSelectElement => isNamed(node, "select");
export const isArea = (
  node: EventTarget | null | undefined
): node is HTMLTextAreaElement => isNamed(node, "textarea");
export const isButton = (
  node: EventTarget | null | undefined
): node is HTMLButtonElement => isNamed(node, "button");
export const isForm = (
  node: EventTarget | null | undefined
): node is HTMLFormElement => isNamed(node, "form");
export const isFrame = (
  node: EventTarget | null | undefined
): node is HTMLIFrameElement => isNamed(node, "iframe");
export const isShadow = (node: Node | null | undefined): node is ShadowRoot =>
  node?.nodeType === Node.DOCUMENT_FRAGMENT_NODE && "host" in node;

export type Control =
  | HTMLInputElement
  | HTMLSelectElement
  | HTMLTextAreaElement;
export type Submitter = HTMLButtonElement | HTMLInputElement;
export const isControl = (
  node: EventTarget | null | undefined
): node is Control => isInput(node) || isSelect(node) || isArea(node);

const secrets = new WeakSet<Element>();
/** Remember a password field. A button that shows the password changes its type. */
export const markSecret = (element: Element) => {
  secrets.add(element);
};
/** Whether a field holds a password, also while the page shows it as text. */
export const isSecret = (element: Element): boolean => {
  if (isInput(element) && element.type === "password") {
    markSecret(element);
  }
  return (
    secrets.has(element) ||
    /\b(?:current|new)-password\b/iu.test(
      element.getAttribute("autocomplete") ?? ""
    )
  );
};
const isUnread = (element: Element) =>
  isSecret(element) || isFormToken(element);
/** The names under which a form submits what is never read. */
export const secretNames = (form: HTMLFormElement) =>
  new Set(
    [...form.elements]
      .filter(
        (element) =>
          isUnread(element) ||
          [...(element.shadowRoot?.querySelectorAll("input") ?? [])].some(
            isUnread
          )
      )
      .map((element) => element.getAttribute("name"))
  );

export const shadowOf = (node: Node) => {
  const root = node.getRootNode();
  return isShadow(root) ? root : undefined;
};
/** The frame of the page that shows an element's document. */
const frameOf = ({ ownerDocument }: Element) => {
  try {
    return ownerDocument.defaultView?.frameElement ?? null;
  } catch {
    return null;
  }
};
/** An element with everything around it, through shadow roots and frames. */
export const withAncestors = (element: Element) => {
  const found: Element[] = [];
  let current: Element | null = element;
  while (current) {
    found.push(current);
    current =
      current.parentElement ?? shadowOf(current)?.host ?? frameOf(current);
  }
  return found;
};
export const isIgnored = (element: Element) =>
  withAncestors(element).some((node) => node.matches("[data-default-ignore]"));
/** Whether an element belongs to the part of the page that may be read. */
export const isWithin = (scope: ParentNode, element: Element) =>
  scope === document ||
  withAncestors(element).some(
    (node) => node === scope || node.getRootNode() === scope
  );

/** A field named "id" or "action" hides the property, so read the attribute. */
export const idOf = (form: Element) => form.getAttribute("id") ?? "";
const actionOf = (form: HTMLFormElement) => {
  const base = form.ownerDocument.baseURI;
  const action = form.getAttribute("action")?.trim();
  if (!action) {
    return form.ownerDocument.URL;
  }
  return URL.canParse(action, base) ? new URL(action, base).href : action;
};
export const formDetails = (form: HTMLFormElement) => {
  const method = form.getAttribute("method")?.toLowerCase() ?? "";
  return {
    form_action: actionOf(form),
    form_class: form.getAttribute("class") || undefined,
    form_method: ["dialog", "post"].includes(method) ? method : "get",
  };
};

/** Fields can lie outside their form and name it by its ID. */
const owned = (form: HTMLFormElement, selector: string) => {
  const tree = form.isConnected ? (shadowOf(form) ?? form.ownerDocument) : form;
  return [...tree.querySelectorAll(selector)];
};
/** The inputs, lists and text areas of a form in page order. */
export const controlsOf = (form: HTMLFormElement): Control[] =>
  owned(form, "input,select,textarea")
    .filter(isControl)
    .filter(
      (control) =>
        control.form === form && !(isInput(control) && control.type === "image")
    );
export const isSubmitter = (
  node: EventTarget | null | undefined
): node is Submitter =>
  (isButton(node) && node.type === "submit") ||
  (isInput(node) && (node.type === "submit" || node.type === "image"));
export const submittersOf = (form: HTMLFormElement): Submitter[] =>
  owned(form, "button,input")
    .filter(isSubmitter)
    .filter((button) => button.form === form);
export const submitterOf = (
  form: HTMLFormElement,
  node: EventTarget | null | undefined
) => (isSubmitter(node) && node.form === form ? node : undefined);

const directForm = (node: Element) => {
  const form =
    isControl(node) || isButton(node) ? node.form : node.closest("form");
  return isForm(form) ? form : undefined;
};
export { directForm };
/** The form of a field. Custom elements can keep a form's field in a shadow root. */
export const formOf = (element: Element): HTMLFormElement | undefined => {
  const form = directForm(element);
  if (form) {
    return form;
  }
  const host = shadowOf(element)?.host;
  const outer = host && formOf(host);
  const isMember =
    host?.hasAttribute("name") ||
    [...(outer?.elements ?? [])].some((item) => item === host);
  return isMember ? outer : undefined;
};
/** The custom elements between a field and its form, from the field outwards. */
export const hostsBetween = (element: Element, form: HTMLFormElement) => {
  const hosts: Element[] = [];
  const end = form.getRootNode();
  let shadow = shadowOf(element);
  while (shadow && shadow !== end) {
    hosts.push(shadow.host);
    shadow = shadowOf(shadow.host);
  }
  return shadow === end ||
    element.ownerDocument === end ||
    hosts.at(-1)?.getRootNode() === end
    ? hosts
    : [];
};

const numbers = new WeakMap<HTMLFormElement, string>();
let count = 0;
/** Tell forms without any name apart. */
export const instanceOf = (form: HTMLFormElement) => {
  const known = numbers.get(form);
  if (known) {
    return known;
  }
  count += 1;
  const key = `inst:${count}`;
  numbers.set(form, key);
  return key;
};
export const wasShadowed = (form: HTMLFormElement) =>
  shadowOf(form) !== undefined;
