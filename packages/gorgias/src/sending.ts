import type { Fields } from "@ownside/core/values";
import { textOf } from "@ownside/core/values";

import { paths } from "./app.js";
import type { App } from "./app.js";
import { promisesReply } from "./replies.js";
import { hasPending } from "./window-rules.js";

const requires = (app: App, enforcement: string) => {
  const { emailCapture, emailEnforcement } = app.account.preferences;
  return (
    emailCapture &&
    emailEnforcement === enforcement &&
    app.conversation.isEmpty &&
    app.availability.online &&
    !app.email
  );
};

/** The account may ask for an address before the assistant gets the first message. */
export const asksAtBeginning = ({ account, features }: App) =>
  features.assistant() && account.flag("chat-email-capture-at-beginning");
const holdsMessages = (app: App) =>
  asksAtBeginning(app) && requires(app, "required-at-beginning");

/** Home asks for an address instead of a message. The assistant asks at the handover. */
export const needsEmailFirst = (app: App) =>
  holdsMessages(app) ||
  (!app.features.assistant() &&
    (requires(app, "always-required") ||
      requires(app, "required-at-beginning")));

/** Questions on the start page look for a help article first, unless a conversation goes on. */
export const answersArticles = (app: App) => {
  const { account, features, settings } = app;
  return (
    account.article.enabled &&
    account.portal.enabled &&
    settings.self &&
    !features.assistant() &&
    !hasPending(app)
  );
};

/** The account points visitors to self-service and hides the ways to write to it. */
export const hidesWriting = ({ account, features }: App) =>
  account.preferences.controlTicketVolume &&
  account.portal.enabled &&
  !features.assistant();

interface Sending {
  /** A question on the start page, which a help article may answer. */
  fromHome?: boolean;
  /** It comes from beside the window, so no page leads back. */
  outside?: boolean;
  /** Leave the current page open. */
  stay?: boolean;
}

/** Send something the visitor wrote, through the page that has to handle it first. */
export const say = (app: App, content: Fields, how: Sending = {}) => {
  const move = how.outside ? app.replace : app.go;
  if (holdsMessages(app)) {
    move(paths.email, { content });
    return;
  }
  const query = textOf(content.text);
  if (how.fromHome && query && !content.attachments && answersArticles(app)) {
    move(paths.article, { query });
    return;
  }
  if (!how.stay && promisesReply(app)) {
    move(paths.chat, { first: content });
    return;
  }
  if (!app.isSheet) {
    app.portal.journey();
  }
  app.conversation.send(content);
  if (!how.stay && app.path !== paths.chat) {
    move(paths.chat);
  }
};

/** Open the page on which this visitor can write now. */
export const startMessage = (app: App) => {
  if (needsEmailFirst(app)) {
    app.go(paths.email);
  } else {
    app.go(app.availability.online ? paths.chat : paths.offline);
  }
};
