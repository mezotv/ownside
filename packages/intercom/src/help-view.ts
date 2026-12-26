import { later } from "@ownside/core/client";
import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import { sanitizeHtml } from "@ownside/widget/rich-text";
import { safeLink } from "@ownside/widget/urls";

import { articleContact } from "./article-contact.js";
import { idOf, reactionsOf, rowsOf } from "./data.js";
import { frameOrigin, frameSource, sheetMessage } from "./frames.js";
import { pathOf } from "./paths.js";
import type { Route, Services } from "./services.js";
import { siteUrl } from "./settings.js";
import { heading, reactions, row } from "./ui.js";

const plainText = (html: string) => sanitizeHtml(html).textContent ?? "";

const articleRow = ({ navigate }: Services, article: Fields) =>
  row(
    plainText(textOf(article.title) ?? ""),
    plainText(textOf(article.summary) ?? ""),
    () => navigate({ browse: true, id: idOf(article.id), view: "article" })
  );

const collectionRow = ({ navigate }: Services, collection: Fields) =>
  row(textOf(collection.name) ?? "", textOf(collection.description), () =>
    navigate({ id: idOf(collection.id), view: "collection" })
  );

const first = (value: Fields[string]) =>
  Array.isArray(value) ? textOf(value[0]) : undefined;
/** Text of a search hit. The service marks the match in one of three fields. */
const foundArticle = (article: Fields): Fields => {
  const marks = fieldsOf(article.highlight);
  return {
    id: article.id,
    summary: first(marks.summary) ?? first(marks.body),
    title: first(marks.title) ?? article.title,
  };
};

export const drawHelp = (services: Services) => {
  const { data, labels, session, signal } = services;
  const input = element("input", {
    "aria-label": labels.search,
    class: "search",
    placeholder: labels.search,
    type: "search",
  });
  const results = element("div", { "aria-live": "polite" });
  const overview = () => {
    results.replaceChildren(
      ...rowsOf(data.help.article_suggestions).map((article) =>
        articleRow(services, article)
      ),
      ...rowsOf(data.help.collections).map((collection) =>
        collectionRow(services, collection)
      )
    );
  };
  let cancel: (() => void) | undefined;
  const search = async (phrase: string) => {
    if (!phrase) {
      overview();
      return;
    }
    const answer = await session.read("/articles/search", { phrase });
    if (input.value.trim() === phrase) {
      const found = rowsOf(answer?.articles).map((article) =>
        articleRow(services, foundArticle(article))
      );
      results.replaceChildren(
        ...(found.length ? found : [element("p", {}, labels.empty)])
      );
    }
  };
  input.addEventListener("input", () => {
    cancel?.();
    cancel = later(signal, 400, () => {
      void search(input.value.trim());
    });
  });
  overview();
  return [input, results];
};

const findCollection = (
  items: readonly Fields[],
  id: string
): Fields | undefined => {
  for (const item of items) {
    const found =
      idOf(item.id) === id ? item : findCollection(rowsOf(item.children), id);
    if (found) {
      return found;
    }
  }
};

export const drawCollection = (services: Services, id: string) => {
  const collection = findCollection(rowsOf(services.data.help.collections), id);
  if (!collection) {
    return [element("p", {}, services.labels.empty)];
  }
  return [
    heading(textOf(collection.name) ?? ""),
    element("p", {}, textOf(collection.description)),
    ...rowsOf(collection.articles).map((article) =>
      articleRow(services, article)
    ),
    ...rowsOf(collection.sections).flatMap((section) => [
      heading(textOf(section.name) ?? ""),
      ...rowsOf(section.articles).map((article) =>
        articleRow(services, article)
      ),
    ]),
    ...rowsOf(collection.children).map((child) =>
      collectionRow(services, child)
    ),
  ];
};

/** What the visitor came from, as Intercom's help center counts it. */
export const sourceOf = (
  previous: Route | undefined,
  suggested: boolean
): string => {
  const path = previous ? pathOf(previous) : "";
  if (suggested) {
    return "suggested_article";
  }
  if (path === "/home") {
    return "home_screen";
  }
  if (path.startsWith("/messages/conversation")) {
    return "conversation";
  }
  return path.startsWith("/tasks/checklists") ? "checklist" : "search_browse";
};

/** Show the public article in Intercom's sheet page, isolated from this page. */
export const articleFrame = (
  services: Services,
  title: string,
  url: string,
  source: string
) => {
  const { data, openLink, session, signal } = services;
  // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
  const query = new URLSearchParams({
    iframe: "true",
    user: textOf(data.help.help_center_session) ?? "",
    // Intercom's script never has a color here.
    color_override: "undefined",
    current_url: (session.state.hidesPage
      ? (siteUrl(window.location.href) ?? "")
      : window.location.href
    ).toLowerCase(),
    cross_origin_isolated: String(window.crossOriginIsolated),
    theme: textOf(data.launcher.theme_mode) ?? "light",
    ...(session.state.settings.messenger_style_id
      ? {
          messenger_style_id: String(session.state.settings.messenger_style_id),
        }
      : null),
    utm_source: "intercom-messenger",
    utm_content: source,
  });
  const frame = element("iframe", {
    allow: "autoplay *; encrypted-media *; fullscreen *; picture-in-picture *",
    class: "article",
    sandbox:
      "allow-scripts allow-forms allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-downloads",
    src: frameSource(),
    title,
  });
  const point = "set-iframe-src";
  frame.addEventListener("load", () =>
    frame.contentWindow?.postMessage(
      {
        intercomSheet: {
          meta: { proxy: point },
          payload: `${url}?${query}`,
          type: point,
        },
      },
      frameOrigin
    )
  );
  const listening = new AbortController();
  window.addEventListener(
    "message",
    (event: MessageEvent) => {
      if (!frame.isConnected) {
        listening.abort();
        return;
      }
      if (
        event.source !== frame.contentWindow ||
        event.origin !== frameOrigin
      ) {
        return;
      }
      const { payload, type } = sheetMessage(event.data);
      const height = Number(payload.height);
      if (type === "height-change" && height > 0) {
        frame.style.height = `${height + 20}px`;
      } else if (type === "link-clicked") {
        openLink(textOf(payload.url) ?? "");
      } else if (type === "scroll-to") {
        frame.parentElement?.scrollTo({ top: Number(payload.offsetTop) || 0 });
      }
    },
    { signal: AbortSignal.any([signal, listening.signal]) }
  );
  return frame;
};

export const drawArticle = (
  services: Services,
  article: Fields,
  source: string
) => {
  const { labels, metrics, options, session } = services;
  const id = idOf(article.id);
  const title = textOf(article.title) ?? "";
  const url = safeLink(textOf(article.url) ?? "");
  const open = safeLink(textOf(article.public_url) ?? "") ?? url;
  const { choices, selected } = reactionsOf(article.reactions_reply);
  const contact = articleContact(services, article);
  contact.show(selected);
  const react = (index: number) => {
    contact.show(index);
    metrics.add(["clicked", "reaction", "search_browse", "messenger"], {
      reaction_index: index,
    });
    metrics.add(
      ["sent", "reaction", "in_app", "on_article"],
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      {
        owner: "educate",
        article_id: id,
        conversation_id: null,
      },
      "educate_event"
    );
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    void session.read(`/articles/${id}/react`, {
      reaction_index: index,
      allow_auto_responses: false,
      article_content_id: article.content_id,
      article_channel: "messenger",
      article_source: "search_browse",
      help_center_id: article.help_center_id,
    });
  };
  return [
    heading(title),
    url && options.articleFrame
      ? articleFrame(services, title, url, source)
      : element("p", {}, textOf(article.description)),
    ...(open
      ? [
          element(
            "p",
            {},
            element(
              "a",
              { href: open, rel: "noopener noreferrer", target: "_blank" },
              labels.articleOpen
            )
          ),
        ]
      : []),
    ...(choices.length
      ? [
          element("p", {}, labels.helpful),
          reactions(choices, selected, ({ index }) => react(index)),
          contact.node,
        ]
      : []),
  ];
};
