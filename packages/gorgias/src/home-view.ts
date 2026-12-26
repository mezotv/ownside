import { element } from "@ownside/widget/dom";

import type { App, OpenView, View } from "./app.js";
import { paths } from "./app.js";
import { suggest, suggestions } from "./chat-view.js";
import type { Entrypoint } from "./config.js";
import { textContent } from "./content.js";
import { button } from "./controls.js";
import {
  answersArticles,
  hidesWriting,
  needsEmailFirst,
  say,
  startMessage,
} from "./sending.js";

/** Whether this account lets customers look up their orders. */
export const offersOrders = ({ account, settings }: App) => {
  const { cancel, enabled, report, returns, track } = account.portal;
  return (
    settings.self &&
    enabled &&
    account.shopType === "shopify" &&
    (cancel || report || returns || track)
  );
};

/** Leave a message, through the page that asks for an address first when needed. */
const startFlow = (app: App, { id, label, language }: Entrypoint) => {
  app.track("flows-clicked", {
    metadata: { flows: [{ flowName: label, id }] },
  });
  app.go(paths.flow, { id, label, language });
};

const entry = (label: string, onPress: () => void) =>
  button(label, "entry", onPress);

/** The first page: a greeting, an input and the ways to help oneself. */
export const openHomeView: OpenView = (app, _state, signal): View => {
  const { account, availability, chat, conversation, features, texts } = app;
  const place = element("div", { class: "home" });
  const takesText = () =>
    answersArticles(app) ||
    features.assistant() ||
    (!needsEmailFirst(app) && availability.online && !hidesWriting(app));
  const draw = () => {
    const { headerPicture, introduction, offlineIntroduction } =
      account.decoration;
    const greeting = availability.online
      ? introduction
      : offlineIntroduction || introduction;
    const flows =
      account.portal.enabled && app.settings.self
        ? account.portal.entrypoints.filter(
            ({ language }) => language === texts.language
          )
        : [];
    const returns = app.session.returning || !conversation.isEmpty;
    const leaves =
      !features.assistant() &&
      !hidesWriting(app) &&
      (availability.online
        ? needsEmailFirst(app) && !returns
        : app.settings.startButton);
    place.replaceChildren(
      ...(headerPicture
        ? [
            element("img", {
              alt: `${account.name} logo`,
              class: "logo",
              src: headerPicture,
            }),
          ]
        : []),
      element(
        "p",
        { class: "greeting" },
        features.assistant() ? undefined : greeting
      ),
      ...(leaves
        ? [entry(texts.portal("sendUsAMessage"), () => startMessage(app))]
        : []),
      ...(returns && (availability.online || features.assistant())
        ? [entry(texts.portal("seeLastConversation"), () => app.go(paths.chat))]
        : []),
      ...flows.map((flow) => entry(flow.label, () => startFlow(app, flow))),
      ...suggestions(app).map((text) => entry(text, () => suggest(app, text)))
    );
  };
  chat.showMessages();
  chat.messages.clear();
  chat.messages.element.before(place);
  signal.addEventListener("abort", () => place.remove(), { once: true });
  draw();
  return {
    get attachments() {
      return !answersArticles(app);
    },
    look: "home",
    onAttachments: (attachments) => say(app, { attachments, text: "" }),
    onText: (text) => say(app, textContent(text), { fromHome: true }),
    get placeholder() {
      if (!takesText()) {
        return;
      }
      return texts.app(
        features.assistant() || answersArticles(app)
          ? "inputInitialPlaceholder"
          : "chatWithUs"
      );
    },
    refresh: draw,
    title: texts.has("chatTitle") ? texts.named("chatTitle") : account.name,
  };
};
