import type { Fields } from "@ownside/core/values";

const nameAttribute = "data-umami-event";
const dataAttribute = /data-umami-event-(?<key>[\w-]+)/u;

type Hold = (ready: Promise<unknown>) => void;

const readData = (element: Element) => {
  const data: Fields = {};
  for (const attribute of element.getAttributeNames()) {
    const key = dataAttribute.exec(attribute)?.groups?.key;
    if (key) {
      data[key] = element.getAttribute(attribute);
    }
  }
  return data;
};

/** Keep the page open while an asynchronous handler edits the event of a link click. */
const holdLink =
  (event: MouseEvent, element: Element): Hold =>
  async (ready) => {
    if (!(element instanceof HTMLAnchorElement) || !element.href) {
      return;
    }
    const { href, target } = element;
    if (
      target === "_blank" ||
      event.ctrlKey ||
      event.shiftKey ||
      event.metaKey ||
      event.button === 1
    ) {
      return;
    }
    event.preventDefault();
    await Promise.allSettled([ready]);
    setTimeout(() => {
      const view = target === "_top" ? window.top : window;
      (view ?? window).location.href = href;
    }, 0);
  };

/** Report clicks on elements that carry a `data-umami-event` attribute. */
export const observeElements = (
  signal: AbortSignal,
  report: (name: string, data: Fields, hold: Hold) => void
) => {
  document.addEventListener(
    "click",
    (event) => {
      const { target } = event;
      const element =
        target instanceof Element
          ? target.closest(`[${nameAttribute}]`)
          : undefined;
      const name = element?.getAttribute(nameAttribute);
      if (element && name) {
        report(name, readData(element), holdLink(event, element));
      }
    },
    { capture: true, signal }
  );
};
