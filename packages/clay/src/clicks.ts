import { compact } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

const period = 10_000;
const mostClicks = 10;
const mostElements = 100;
const files =
  /[^/]*\.(?:pdf|doc|docx|xls|xlsx|ppt|pptx|txt|csv|rtf|odt|ods|odp|pages|numbers|zip|rar|7z|tar|gz|dmg|exe|iso|mp4|mov|avi|mkv|wmv|mp3|wav|ogg|m4a|psd|ai|xd|sketch|fig|indd)$/u;
const clickable =
  'a, button, input[type="button"], input[type="submit"], [role="button"], [onclick], [data-track-event]';

const pathOf = (target: Element) => {
  const steps: string[] = [];
  let element: Element | null = target;
  while (element && element.tagName !== "HTML") {
    const [name] = (element.getAttribute("class") ?? "").split(" ");
    const suffix = name ? `.${name}` : "";
    steps.unshift(
      element.tagName.toLowerCase() + (element.id ? `#${element.id}` : suffix)
    );
    element = element.parentElement;
  }
  return steps.join(" > ");
};
export const isVisible = (element: HTMLElement) => {
  const view = element.ownerDocument.defaultView ?? window;
  const { display, opacity, visibility } = view.getComputedStyle(element);
  return (
    display !== "none" &&
    visibility !== "hidden" &&
    opacity !== "0" &&
    element.offsetWidth !== 0 &&
    element.offsetHeight !== 0
  );
};

const describe = (element: HTMLElement, event: MouseEvent): Fields => {
  const { trackEvent: _event, ...attributes } = element.dataset;
  const tag = element.tagName;
  const box = element.getBoundingClientRect();
  const parent = element.parentElement;
  return {
    attributes,
    classes: [...element.classList].join(" "),
    clickType: event.button,
    elementId: element.id,
    elementPath: pathOf(element),
    elementTag: tag,
    elementText: element.textContent.trim(),
    elementType:
      tag === "INPUT"
        ? `input[${element.getAttribute("type") ?? ""}]`
        : tag.toLowerCase(),
    href: element.getAttribute("href") ?? "",
    isVisible: isVisible(element),
    modifiers: {
      alt: event.altKey,
      ctrl: event.ctrlKey,
      meta: event.metaKey,
      shift: event.shiftKey,
    },
    parentInfo: parent
      ? compact({
          classes: parent.className || undefined,
          id: parent.id || undefined,
          tag: parent.tagName.toLowerCase(),
        })
      : {},
    position: {
      elementSize: { height: box.height, width: box.width },
      viewport: { x: box.left, y: box.top },
      x: box.left + window.scrollX,
      y: box.top + window.scrollY,
    },
  };
};

interface ClickOptions {
  clicked: (properties: Fields) => void;
  downloaded: (properties: Fields) => void;
  limited: () => void;
}
/** Report clicks on links, buttons and marked elements, and links to common file types. */
export const trackClicks = (
  signal: AbortSignal,
  { clicked, downloaded, limited }: ClickOptions
) => {
  const times = new Map<string, number[]>();
  const isAllowed = (path: string) => {
    const start = Date.now() - period;
    const recent = (times.get(path) ?? []).filter((time) => time > start);
    const allowed = recent.length < mostClicks;
    times.set(path, allowed ? [...recent, Date.now()] : recent);
    if (times.size > mostElements) {
      for (const [other, entries] of times) {
        if (entries.every((time) => time <= start)) {
          times.delete(other);
        }
      }
    }
    return allowed;
  };
  document.addEventListener(
    "click",
    (event) => {
      const { target } = event;
      const element =
        target instanceof Element ? target.closest(clickable) : null;
      if (!(element instanceof HTMLElement)) {
        return;
      }
      const properties = describe(element, event);
      if (!isAllowed(pathOf(element))) {
        limited();
        return;
      }
      const [fileName] = files.exec(element.getAttribute("href") ?? "") ?? [];
      if (fileName) {
        downloaded({ ...properties, fileName });
      }
      clicked(properties);
    },
    { capture: true, signal }
  );
};
