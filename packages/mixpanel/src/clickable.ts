import { memberOf } from "@ownside/core/forms";

const controls = new Set([
  "button",
  "details",
  "dialog",
  "input",
  "select",
  "textarea",
]);
const roles = new Set([
  "button",
  "checkbox",
  "combobox",
  "grid",
  "link",
  "listbox",
  "menu",
  "menubar",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "navigation",
  "option",
  "radio",
  "radiogroup",
  "searchbox",
  "slider",
  "spinbutton",
  "switch",
  "tab",
  "tablist",
  "textbox",
  "tree",
  "treegrid",
  "treeitem",
]);
const handlers = [
  "onclick",
  "onmousedown",
  "onmouseup",
  "onpointerdown",
  "onpointerup",
  "ontouchend",
  "ontouchstart",
] as const;
const invisible = new Set([
  "base",
  "br",
  "head",
  "hr",
  "html",
  "link",
  "meta",
  "noscript",
  "picture",
  "script",
  "source",
  "style",
  "template",
  "title",
  "track",
  "wbr",
]);
const layout = new Set([
  "article",
  "div",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "section",
  "span",
]);

const isControl = (element: Element) => {
  const tag = element.localName;
  const [role = ""] = (element.getAttribute("role") ?? "").trim().split(/\s+/u);
  return (
    controls.has(tag) ||
    (element instanceof HTMLElement &&
      (element.isContentEditable ||
        Boolean(
          element.onclick || element.onmousedown || element.onmouseup
        ))) ||
    handlers.some((name) => element.hasAttribute(name)) ||
    roles.has(role.toLowerCase()) ||
    (tag === "a" && element.hasAttribute("href")) ||
    element.hasAttribute("tabindex")
  );
};

/** Whether nobody would expect a reaction to a click on this element. */
export const isInert = (element: Element) => {
  const tag = element.localName;
  if (invisible.has(tag)) {
    return true;
  }
  if (isControl(element)) {
    return false;
  }
  let parent = memberOf(element, "parentElement");
  for (let depth = 0; parent && depth < 5; depth += 1) {
    const root = parent.getRootNode();
    if (
      isControl(parent) ||
      (root instanceof ShadowRoot && isControl(root.host))
    ) {
      return false;
    }
    parent = memberOf(parent, "parentElement");
  }
  return layout.has(tag);
};
/** The innermost element of an event, including elements in open shadow roots. */
export const innermost = (event: Event) => {
  const target = event.composedPath()[0] ?? event.target;
  return target instanceof Element ? target : undefined;
};
