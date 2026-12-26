import { memberOf } from "@ownside/core/forms";

/** Whether an element shows another document. */
export const isFrame = (
  element: Element
): element is HTMLFrameElement | HTMLIFrameElement =>
  element.localName === "iframe" || element.localName === "frame";
/** The element that an event started on, also inside open shadow roots. */
export const targetOf = (event: Event, usesShadowDom: boolean) => {
  const target = usesShadowDom ? event.composedPath()[0] : event.target;
  return target instanceof Element ? target : undefined;
};
/** The parent of a node. A shadow root leads to the element that holds it. */
export const parentOf = (node: Node): Element | undefined => {
  const parent = memberOf(node, "parentNode");
  if (parent instanceof ShadowRoot) {
    return parent.host;
  }
  return parent instanceof Element ? parent : undefined;
};
const ancestorsOf = (element: Element) => {
  const path: Element[] = [];
  for (
    let node: Element | undefined = element;
    node && memberOf(node, "localName") !== "html";
    node = parentOf(node)
  ) {
    path.push(node);
  }
  return path;
};
/** An element and its ancestors below `html`, outermost first. */
export const pathOf = (element: Element) => ancestorsOf(element).toReversed();

/** Parts of the page that PX itself shows, or that the page keeps out. */
export const isOffLimits = (element: Element) =>
  ancestorsOf(element).some((node) => {
    const classes = memberOf(node, "classList");
    const read = memberOf(node, "getAttribute");
    return (
      classes.contains("apt-guide-popup") ||
      classes.contains("apt-badge") ||
      read.call(node, "id") === "apt-widget" ||
      read.call(node, "data-apt-disable-selector") === "true"
    );
  });

/** Every open shadow root below a node. */
export const shadowRootsIn = (root: ParentNode) => {
  const found: ShadowRoot[] = [];
  const waiting: ParentNode[] = [root];
  for (let next = waiting.pop(); next; next = waiting.pop()) {
    for (const element of next.querySelectorAll("*")) {
      const inner = memberOf(element, "shadowRoot");
      if (inner) {
        found.push(inner);
        waiting.push(inner);
      }
    }
  }
  return found;
};
