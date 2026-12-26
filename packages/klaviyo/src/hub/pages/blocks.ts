import { readStorage, writeStorage } from "@ownside/core/storage";
import type { Fields } from "@ownside/core/values";
import {
  fieldsOf,
  listOf,
  numberOf,
  parseValue,
  textOf,
} from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import { accountMarkup } from "@ownside/widget/markup";

import { actionCard, arrow } from "../cards.js";
import type { Hub, PageContext } from "../context.js";
import type { HubReporter } from "../reporter.js";

const viewKey = "kl-hub-viewed-events";
const viewTime = 3000;

const readViews = () =>
  new Set(listOf(parseValue(readStorage("sessionStorage", viewKey))));

/** Report once per tab that the visitor saw a part of the hub for a while. */
export const noteView = (
  { reporter, signal }: { reporter: HubReporter; signal: AbortSignal },
  node: HTMLElement,
  event: string,
  details: Fields,
  report = () => reporter.track(event, details)
) => {
  const key = JSON.stringify({ event, eventDetails: details });
  if (readViews().has(key)) {
    return;
  }
  const own = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const note = () => {
    own.abort();
    const views = readViews();
    if (!views.has(key)) {
      report();
      writeStorage("sessionStorage", viewKey, JSON.stringify([...views, key]));
    }
  };
  const observer = new IntersectionObserver(
    ([entry]) => {
      clearTimeout(timer);
      if (entry?.isIntersecting) {
        timer = setTimeout(note, viewTime);
      }
    },
    { threshold: 0.5 }
  );
  observer.observe(node);
  // A click can remove the node, so note it before the node hears about it.
  node.addEventListener("click", note, { capture: true, signal: own.signal });
  own.signal.addEventListener("abort", () => {
    clearTimeout(timer);
    observer.disconnect();
  });
  signal.addEventListener("abort", () => own.abort(), {
    once: true,
    signal: own.signal,
  });
};

const translated = ["content", "description", "imageUrl", "url"] as const;

/** What the merchant wrote for the hub. Guests read it in their own language. */
export const readBlocks = ({ session, settings, store }: Hub) => {
  const { data } = store.get("contentBlocks");
  const own = fieldsOf(settings.localized.contentBlock);
  return listOf(Array.isArray(data) ? data : fieldsOf(data).contentBlocks)
    .map(fieldsOf)
    .map((block): Fields => {
      const words = fieldsOf(own[textOf(block.name) ?? ""]);
      return session.standing === "guest"
        ? {
            ...block,
            ...Object.fromEntries(
              translated.flatMap((name) =>
                words[name] ? [[name, words[name]]] : []
              )
            ),
          }
        : block;
    });
};
export const blocksInOrder = (hub: Hub) =>
  readBlocks(hub).toSorted(
    (first, second) =>
      (numberOf(first.order) ?? 0) - (numberOf(second.order) ?? 0)
  );

const escapeText = (text: string) =>
  text.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);

/** Whether a list of paths, with "*" for any text, has the page. */
const names = (paths: string[], page: string) => {
  const path = page.length > 1 ? page.replace(/\/$/u, "") : page;
  return paths.some((pattern) =>
    new RegExp(`^${pattern.split("*").map(escapeText).join(".*")}$`, "u").test(
      path
    )
  );
};
const textsOf = (value: Fields[string]) =>
  listOf(value).map((item) => textOf(item) ?? "");
const isOnPage = ({ urlsToHide, urlsToShow }: Fields) => {
  const shown = textsOf(urlsToShow);
  return (
    !names(textsOf(urlsToHide), location.pathname) &&
    (shown.length === 0 || names(shown, location.pathname))
  );
};

/** Keep the styles of an account inside one element. */
export const scopedStyle = (selector: string, css: string) =>
  element("style", {}, `@scope (${selector}) {\n${css}\n}`);

export const blockClass = (name: string) =>
  `kl-hub-content-block-${name.trim().toLowerCase().replaceAll(/\s/gu, "-")}`;

/** What a merchant wrote for the hub, as HTML or as a card. */
export const drawBlock = (
  block: Fields,
  {
    className,
    onClick,
    selector,
  }: { className: string; onClick: () => void; selector: string }
) => {
  const html = textOf(block.customHtml);
  if (html && (block.blockType === undefined || block.blockType === "HTML")) {
    const css = textOf(block.customCss);
    const content = element("div");
    content.append(accountMarkup(html));
    const node = element(
      "div",
      { class: className },
      css ? scopedStyle(selector, css) : undefined,
      content
    );
    node.addEventListener("click", onClick);
    return node;
  }
  const { url } = block;
  const isPlain = url === null || url === "";
  return actionCard({
    after: isPlain ? undefined : arrow(),
    className,
    href: isPlain ? undefined : textOf(url),
    image: textOf(block.imageUrl),
    imageIsBelow: block.imagePosition === "BOTTOM",
    onClick: isPlain ? undefined : onClick,
    target: textOf(block.target),
    text: textOf(block.description),
    title: textOf(block.content) ?? "",
  });
};

export const buildBlock = ({ hub, live }: PageContext, name: string) => {
  const { reporter, session, settings, store } = hub;
  return live([store.get("contentBlocks")], (signal) => {
    const block = readBlocks(hub).find((item) => item.name === name);
    if (
      !block ||
      !settings.isFor(block.visibility, session.standing) ||
      !isOnPage(block)
    ) {
      return [];
    }
    const own = blockClass(name);
    const details = { "Content Block": name };
    const node = drawBlock(block, {
      className: `kl-hub-content-block ${own}`,
      onClick: () =>
        reporter.track("Customer Hub Clicked Content Block", details),
      selector: `.${CSS.escape(own)}`,
    });
    noteView(
      { reporter, signal },
      node,
      "Customer Hub Viewed Content Block",
      details
    );
    return [node];
  });
};
