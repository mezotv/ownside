import type { EventProps } from "./types.js";

type Report = (name: string, props: EventProps) => void;

const eventAttribute = "data-statable-event";
const propertyAttribute = /^data-statable-?(?<key>.*)$/u;
const downloads =
  /\.(?:pdf|zip|rar|gz|tar|7z|doc|docx|xls|xlsx|ppt|pptx|csv|exe|dmg|iso|mp3|mp4|avi|mov)$/iu;

const withoutQuery = (address: string) => address.split(/[?#]/u, 1)[0] ?? "";

const readEvent = (element: Element) => {
  const props: EventProps = {};
  for (const { name, value } of element.attributes) {
    const key = propertyAttribute.exec(name)?.groups?.key;
    if (key !== undefined && name !== eventAttribute) {
      props[key.replaceAll(/-(?=[a-z])/gu, "")] = value;
    }
  }
  return { name: element.getAttribute(eventAttribute), props };
};

const closest = ({ target }: Event, selector: string) =>
  target instanceof Element ? target.closest(selector) : null;

const closestLink = (event: Event) => {
  const link = closest(event, "a");
  return link instanceof HTMLAnchorElement ? link : undefined;
};

const isDownload = (link: HTMLAnchorElement) => {
  const type = link.getAttribute("type");
  return (
    link.hasAttribute("download") ||
    Boolean(type && !type.startsWith("text/html")) ||
    downloads.test(withoutQuery(link.href))
  );
};

/** Report marked elements, links to other websites and downloads. */
export const observeElements = (signal: AbortSignal, report: Report) => {
  document.addEventListener(
    "click",
    (event) => {
      const element = closest(event, `[${eventAttribute}]`);
      const form = closest(event, "form");
      // A marked form reports when it is submitted instead.
      if (!element || (form && element.contains(form))) {
        return;
      }
      const { name, props } = readEvent(element);
      if (name) {
        const link = closestLink(event);
        if (link) {
          props.url = withoutQuery(link.href);
        }
        report(name, props);
      }
    },
    { capture: true, signal }
  );
  document.addEventListener(
    "submit",
    (event) => {
      const element = closest(event, `[${eventAttribute}]`);
      const { name, props } = element ? readEvent(element) : {};
      if (name && props) {
        report(name, props);
      }
    },
    { signal }
  );
  document.addEventListener(
    "click",
    (event) => {
      const link = closestLink(event);
      if (!link) {
        return;
      }
      const url = withoutQuery(link.href);
      if (link.host && link.host !== location.host) {
        report("Outbound Link Click", { url });
      }
      if (isDownload(link)) {
        report("File Download", { url });
      }
    },
    { signal }
  );
};
