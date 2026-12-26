import { fieldsOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { idOf } from "../../forms/data.js";
import { nextNumber } from "../../forms/ids.js";
import { readProduct } from "../../recommendations/products.js";
import { actionCard, arrow } from "../cards.js";
import { newsSender, plainText } from "../chat/message.js";
import type { PageContext } from "../context.js";
import { buildGoods } from "../goods.js";
import { drawIcon } from "../icons.js";
import {
  bone,
  box,
  cover,
  heading,
  link,
  list,
  listItem,
  paragraph,
} from "../parts.js";
import { askInChat, listQuestions, noteQuestion } from "../questions.js";
import type { Question } from "../questions.js";
import { activeProduct } from "../shops/shop.js";

const toChat = { hideTabs: true };

/** Leads to the chat, or shows the message there that the visitor did not read. */
const buildInvitation = (
  hub: PageContext["hub"],
  signal: AbortSignal,
  chat: PageContext["hub"]["chat"]
) => {
  const node = box("k-contents");
  const open = () => hub.go("/chat", toChat);
  const draw = () => {
    const { newest } = chat;
    const sender = newest && newsSender(newest, chat.agent, hub.say);
    node.replaceChildren(
      chat.hasNews && newest
        ? actionCard({
            after: arrow(),
            before: box(
              "k-disc k-news-disc",
              drawIcon("chat", 24, true),
              element("span", { class: "k-news-dot" })
            ),
            className: "k-news-card",
            content: box(
              "k-contents",
              sender
                ? paragraph("small", sender, { className: "k-secondary" })
                : undefined,
              paragraph("normal", plainText(newest))
            ),
            onClick: open,
            title: sender ?? "",
          })
        : actionCard({
            after: drawIcon("plane", 24),
            onClick: open,
            title: hub.say("customerHub.faq.sendUsAMessage"),
          })
    );
  };
  chat.changes.listen(signal, draw);
  draw();
  return node;
};

const buildTop = ({ hub, signal, live }: PageContext) => {
  const { chat, say, session, settings, store } = hub;
  const product = activeProduct();
  return box(
    "k-faq-top",
    session.standing === "guest"
      ? undefined
      : live([store.get("profile")], () => [
          store.name
            ? heading(
                4,
                say("customerHub.faq.welcomeMessage", { name: store.name })
              )
            : undefined,
        ]),
    heading(2, say("customerHub.faq.header")),
    product.id
      ? box(
          "k-faq-part",
          buildGoods(hub, signal, readProduct(product), {
            isCard: true,
            layout: "horizontal",
            origin: { place: "FAQ" },
          })
        )
      : undefined,
    settings.showsChatTo(session.standing)
      ? box("k-faq-part", buildInvitation(hub, signal, chat))
      : undefined
  );
};

/** Questions that the chat answers. */
const buildRows = ({ hub }: PageContext, questions: Question[]) =>
  list(
    questions.map((item) =>
      listItem(
        [
          box("k-grow", paragraph("normal", item.question)),
          drawIcon("forward", 16),
        ],
        () => {
          noteQuestion(hub, item, "FAQ");
          void askInChat(hub, { ...item });
          hub.go("/chat", toChat);
        }
      )
    )
  );

/** Questions with their answers below them. One is open at a time. */
const buildAccordion = ({ data, hub }: PageContext, questions: Question[]) => {
  const chosen = idOf(fieldsOf(data.faq).id);
  const rows = questions.map((item) => {
    const id = `kl-hub-accordion-panel-${nextNumber()}`;
    const mark = drawIcon("down", 24);
    mark.classList.add("kl-hub-accordion__icon");
    const button = element(
      "button",
      {
        "aria-controls": id,
        class: "kl-hub-accordion__button kl-hub-list-item-button",
        type: "button",
      },
      box("k-grow", paragraph("normal", item.question)),
      mark
    );
    const panel = element(
      "div",
      { class: "kl-hub-accordion__panel", id },
      element(
        "div",
        { class: "kl-hub-accordion__content" },
        box(
          "k-answer",
          paragraph("normal", item.answer),
          item.url
            ? link(item.url, hub.say("customerHub.faq.learnMore"))
            : undefined
        )
      )
    );
    const node = element(
      "div",
      { class: "kl-hub-accordion" },
      element("h5", { class: "kl-hub-accordion__heading" }, button),
      panel
    );
    const toggle = (isOpen: boolean) => {
      node.classList.toggle("kl-hub-accordion--expanded", isOpen);
      mark.classList.toggle("kl-hub-accordion__icon--expanded", isOpen);
      button.setAttribute("aria-expanded", String(isOpen));
      panel.setAttribute("aria-hidden", String(!isOpen));
      panel.toggleAttribute("inert", !isOpen);
    };
    toggle(item.id === chosen);
    return {
      button,
      isOpen: () => button.getAttribute("aria-expanded") === "true",
      item,
      node: element(
        "li",
        { class: "kl-hub-list-item", id: `k-hub-faq-${item.id}` },
        node
      ),
      toggle,
    };
  });
  for (const row of rows) {
    row.button.addEventListener("click", () => {
      const opens = !row.isOpen();
      if (opens) {
        noteQuestion(hub, row.item, "FAQ");
      }
      for (const other of rows) {
        other.toggle(opens && other === row);
      }
    });
  }
  const start = rows.find(({ item }) => item.id === chosen);
  if (start) {
    requestAnimationFrame(() =>
      start.node.scrollIntoView({ behavior: "smooth" })
    );
  }
  return list(rows.map(({ node }) => node));
};

const bones = () =>
  list(
    Array.from({ length: 3 }, () =>
      element("li", { class: "kl-hub-list-item k-plain-item" }, bone(16, "90%"))
    )
  );

/** The questions that customers often ask. */
export const buildFaq = (context: PageContext) => {
  const { data, hub, live, signal } = context;
  const { chat, say, session, settings, store } = hub;
  const query = store.get("questions");
  void query.load();
  if (!settings.hasFaq) {
    queueMicrotask(() => {
      if (settings.isPersonal) {
        hub.back();
      } else {
        hub.replace("/orders");
      }
    });
    return box("");
  }
  const faq = fieldsOf(data.faq);
  const canAsk = settings.showsChatTo(session.standing) && chat.canChat;
  if (faq.id && canAsk) {
    const send = () => {
      if (!chat.isLoading && !signal.aborted) {
        void askInChat(hub, faq);
        hub.replace("/chat");
      }
    };
    chat.changes.listen(signal, send);
    void chat.readTicket();
    queueMicrotask(send);
    return cover();
  }
  return box(
    "k-faq",
    buildTop(context),
    box(
      "k-faq-list",
      box("k-pad16", heading(4, say("customerHub.tabs.faq"))),
      live([query], () => {
        if (query.status === "loading") {
          return [bones()];
        }
        const questions = listQuestions(settings, query.data);
        return query.data === undefined
          ? []
          : [
              canAsk
                ? buildRows(context, questions)
                : buildAccordion(context, questions),
            ];
      })
    )
  );
};
