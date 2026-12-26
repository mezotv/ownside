import { isFields, parseFields, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { accountMarkup } from "@ownside/widget/markup";

import { webAddress } from "./addresses.js";
import { isPress, node } from "./nodes.js";

const twemoji = "//twemoji.maxcdn.com/2/svg/";
const twemojiCopy =
  "https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/svg/";
const styles = /<style[^>]*>(?<rules>[\s\S]*?)<\/style>/giu;
const showCall =
  /(?:window\.)?parent\.Appcues\.show\(\s*['"](?<id>[^'"]+)['"]/u;
const kept = ["allow", "class", "height", "id", "title", "width"];

const embedded = (source: Element) => {
  const address = webAddress(source.getAttribute("src") ?? "");
  if (address?.protocol !== "https:") {
    return;
  }
  const attributes = kept.map((name): [string, string | null] => [
    name,
    source.getAttribute(name),
  ]);
  const frame = node("iframe", {
    ...Object.fromEntries(attributes),
    allowfullscreen: true,
    frameborder: "0",
    src: address.href,
  });
  frame.style.cssText = source.getAttribute("style") ?? "";
  return frame;
};

/**
 * Read the HTML that an account wrote. Scripts and handlers are removed. Embedded
 * https pages, such as videos, and links that open other content are kept.
 */
export const readMarkup = (html: string) => {
  const inert = document.implementation.createHTMLDocument("");
  const source = inert.createElement("template");
  source.innerHTML = html.replaceAll('src="//', 'src="https://');
  const frames: (HTMLElement | undefined)[] = [];
  for (const item of source.content.querySelectorAll("iframe")) {
    const mark = inert.createElement("span");
    mark.dataset.appcuesFrame = String(frames.push(embedded(item)) - 1);
    item.replaceWith(mark);
  }
  for (const item of source.content.querySelectorAll<HTMLElement>(
    "[onclick]"
  )) {
    const id = showCall.exec(item.getAttribute("onclick") ?? "")?.groups?.id;
    if (id) {
      item.dataset.appcuesShow = id;
    }
  }
  const rules = [...source.innerHTML.matchAll(styles)].map(
    ({ groups }) => groups?.rules ?? ""
  );
  for (const item of source.content.querySelectorAll("style")) {
    item.remove();
  }
  const content = accountMarkup(source.innerHTML);
  for (const mark of content.querySelectorAll<HTMLElement>(
    "[data-appcues-frame]"
  )) {
    const frame = frames[Number(mark.dataset.appcuesFrame)];
    if (frame) {
      mark.replaceWith(frame);
    } else {
      mark.remove();
    }
  }
  for (const image of content.querySelectorAll("img")) {
    const address = image.getAttribute("src") ?? "";
    image.crossOrigin = "anonymous";
    if (address.includes(twemoji)) {
      image.src = `${twemojiCopy}${address.split(twemoji)[1]}`;
    }
    if (!image.alt) {
      image.alt = "";
      image.setAttribute("role", "presentation");
    }
  }

  return { content, rules: rules.join(" ") };
};

/** What a link or button in the content can do. */
export interface LinkActions {
  link: (event: Event, address: string) => void;
  nextContent: (id: string) => void;
  /** Go to a page by its number, or `next`, `prev`, `end`, `skip` and so on. */
  move: (event: Event, step: string) => void;
  profile: (event: Event, properties: Fields, step: string) => void;
  show: (id: string) => void;
  track: (event: Event, name: string, properties: Fields, step: string) => void;
}

const parsed = (link: HTMLElement, name: string) => {
  const value = parseFields(link.getAttribute(name));
  return value && Object.keys(value).length > 0 ? value : undefined;
};
const follow = (link: HTMLElement, address: string) => {
  const target = link.getAttribute("target");
  const view = target === "_top" ? window.top : window;
  if (webAddress(address) || /^(?:mailto|tel):/iu.test(address)) {
    (view ?? window).location.href = address;
  }
};

/** Give the links of account content their behaviour. */
export const wireLinks = (root: ParentNode, actions: LinkActions) => {
  for (const link of root.querySelectorAll("a")) {
    const step = link.dataset.step ?? "";
    const address = link.getAttribute("href") ? link.href : undefined;
    const profile = parsed(link, "data-attrs-profile-update");
    const custom = parsed(link, "data-attrs-event");
    const { appcuesShow, nextContentId } = link.dataset;
    if (address) {
      if (link.target !== "_blank") {
        link.target = "_parent";
      }
    } else {
      link.setAttribute("role", "button");
      link.tabIndex = 0;
    }
    if (link.classList.contains("appcues-button")) {
      link.tabIndex = 0;
    }
    const run = (event: Event) => {
      if (nextContentId) {
        actions.nextContent(nextContentId);
      }
      if (address) {
        actions.link(event, address);
      }
      if (profile) {
        actions.profile(event, profile, step);
      }
      if (custom) {
        const { properties } = custom;
        actions.track(
          event,
          textOf(custom.event) ?? "",
          isFields(properties) ? properties : {},
          step
        );
      }
      if (step) {
        actions.move(event, step);
      }
      if (appcuesShow) {
        actions.show(appcuesShow);
      }
    };
    link.addEventListener("click", (event) => {
      run(event);
      if (address && link.target !== "_blank") {
        event.preventDefault();
        setTimeout(follow, 210, link, address);
      }
    });
    link.addEventListener("keyup", (event) => {
      // A link that opens a page already turns Enter into a click.
      if (isPress(event) && !(address && event.key === "Enter")) {
        run(event);
        if (address) {
          setTimeout(follow, 210, link, address);
        }
      }
    });
  }
};

/** Name the content after its first heading, which can also take focus. */
export const markHeading = (root: ParentNode) => {
  const heading = root.querySelector<HTMLElement>("h1, h2, h3, h4, h5, h6");
  if (heading) {
    heading.id = "pattern-title";
    heading.tabIndex = 0;
    heading.addEventListener("blur", () =>
      setTimeout(() => heading.removeAttribute("tabindex"), 400)
    );
  }
  return heading ?? undefined;
};
