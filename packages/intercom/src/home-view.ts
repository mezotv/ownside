import { fieldsOf, numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { blocksText, renderBlocks } from "./blocks.js";
import type { Cards } from "./cards.js";
import {
  authorName,
  idOf,
  orderedConversations,
  partsOf,
  rowsOf,
} from "./data.js";
import type { Services } from "./services.js";
import { button, card, heading, row } from "./ui.js";

const articlesOf = (home: Fields) =>
  rowsOf(home.cards).flatMap((item) =>
    item.type === "help_center" ? rowsOf(item.suggested_articles) : []
  );

/** Report the cards that the visitor can see. */
export const logHomeCards = ({ data, metrics }: Services) => {
  const home = data.home ?? {};
  const cards = rowsOf(home.cards);
  const shown = articlesOf(home).map((article) => idOf(article.id));
  const position = cards.findIndex((item) => item.type === "help_center");
  for (const [index, item] of cards.entries()) {
    if (item.type === "messenger_app") {
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      metrics.add(["viewed", "messenger_app_card", "messenger", "/home"], {
        messenger_card_uri: item.uri ?? item.fallback_url,
        home_screen_index: index,
        conversation_id: null,
      });
    }
  }
  const facts = { articles_count: shown.length, articles_shown: shown };
  if (position !== -1) {
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    metrics.add(["viewed", "help_center_card", "messenger", "home"], {
      home_screen_index: position,
      article_suggestions: { loaded: true, ...facts },
    });
    if (shown.length) {
      metrics.add(
        ["viewed", "article_suggestions", "home", "help_center_suggestions"],
        facts
      );
    }
  }
  const [latest] = data.news;
  if (latest && cards.some((item) => item.type === "news_items")) {
    metrics.add(["viewed", "news", "messenger", "home_screen"], {
      news_item_id: latest.id,
    });
  }
};

const drawConversation = (services: Services, conversation: Fields) => {
  const id = idOf(conversation.id);
  const last = partsOf(conversation).at(-1) ?? {};
  return row(
    authorName(fieldsOf(last.author)) || services.labels.conversation,
    blocksText(last.blocks),
    () =>
      services.navigate({
        id,
        origin: "Recent Conversation Card Click",
        view: "conversation",
      })
  );
};

type CardDrawer = (services: Services, item: Fields) => Node | null;
const drawers = new Map<string, CardDrawer>([
  [
    "recent_conversation",
    (services, item) => {
      const limit = numberOf(item.limit) ?? 1;
      const known = orderedConversations(services.data);
      const shown = known.length ? known : rowsOf(item.conversations);
      return shown.length
        ? card(
            ...shown
              .slice(0, limit)
              .map((conversation) => drawConversation(services, conversation))
          )
        : null;
    },
  ],
  [
    "new_conversation",
    (services, item) => {
      const action = fieldsOf(item.action);
      return card(
        row(
          textOf(action.label) ?? services.labels.newConversation,
          textOf(action.subtitle),
          () => services.navigate({ view: "conversation" })
        )
      );
    },
  ],
  [
    "help_center",
    (services, item) =>
      card(
        button(services.labels.search, () =>
          services.navigate({ inner: true, view: "help" })
        ),
        ...rowsOf(item.suggested_articles).map((article) =>
          row(textOf(article.title) ?? "", undefined, () =>
            services.navigate({
              browse: true,
              id: idOf(article.id),
              suggested: true,
              view: "article",
            })
          )
        )
      ),
  ],
  [
    "news_items",
    ({ data, navigate }) =>
      data.news.length
        ? card(
            ...data.news.slice(0, 1).map((item) =>
              row(textOf(item.title) ?? "", textOf(item.description), () =>
                navigate({
                  id: idOf(item.id),
                  listed: true,
                  view: "news-item",
                })
              )
            )
          )
        : null,
  ],
  [
    "recent_tickets",
    ({ navigate }, item) =>
      card(
        heading(textOf(item.card_title) ?? ""),
        ...rowsOf(item.tickets).map((ticket) =>
          row(
            textOf(ticket.title) ?? "",
            textOf(fieldsOf(ticket.current_status).title),
            () => navigate({ id: idOf(ticket.id), view: "ticket" })
          )
        )
      ),
  ],
  [
    "ticket_links",
    ({ navigate }, item) =>
      card(
        heading(textOf(item.card_title) ?? ""),
        ...rowsOf(item.links).map((link) =>
          row(textOf(link.ticket_type_name) ?? "", undefined, () =>
            navigate({ id: idOf(link.ticket_type_id), view: "ticket-form" })
          )
        )
      ),
  ],
  [
    "external_links",
    ({ openLink }, item) =>
      card(
        ...rowsOf(item.links).map((link) =>
          row(textOf(link.label) ?? "", undefined, () =>
            openLink(textOf(link.href) ?? "")
          )
        )
      ),
  ],
]);

const greeting = ({ data }: Services) => {
  const { customization, home } = fieldsOf(data.ping.modules);
  const header = fieldsOf(fieldsOf(home).header);
  const content = fieldsOf(header.content);
  const lines = [content.greeting, content.introduction].flatMap((line) => {
    const { blocks, text } = fieldsOf(line);
    const node = element("p", {}, textOf(text));
    node.append(renderBlocks(blocks));
    return node.childNodes.length ? [node] : [];
  });
  const plain = textOf(fieldsOf(customization).header);
  return element(
    "div",
    { class: "greeting" },
    ...lines,
    lines.length ? null : plain
  );
};

export const drawHome = (services: Services, cards: Cards) => {
  const { data } = services;
  const nodes = rowsOf(data.home?.cards).flatMap((item, index) => {
    if (item.type === "messenger_app") {
      return [card(cards.home(item, index))];
    }
    const node = drawers.get(textOf(item.type) ?? "")?.(services, item);
    return node ? [node] : [];
  });
  return [greeting(services), ...nodes];
};
