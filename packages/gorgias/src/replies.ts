import { fieldsOf, numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { App } from "./app.js";
import type { Dialogue, Line } from "./dialogue.js";
import { emailError, emailField } from "./email.js";
import { nextChange } from "./hours.js";
import { keys } from "./storage.js";

const longWait = 15;
const minimumWait = 1000;

/** Minutes until someone can answer, from the queue of this chat. */
export const loadWaitTime = async (app: App) => {
  const { account, http, storage } = app;
  const [answer] = await Promise.all([
    http.send({
      url: `${account.apiUrl}/applications/${account.appKey}/wait-time`,
    }),
    http.pause(minimumWait),
  ]);
  const seconds = numberOf(fieldsOf(answer.value).waitTime) ?? 0;
  if (answer.ok) {
    storage.set(keys.waitTime, String(seconds));
  }
  return Math.floor(seconds / 60);
};
export const knownWaitTime = (app: App) =>
  Math.floor(Number(app.storage.get(keys.waitTime) ?? 0) / 60) || 0;

/** The text that promises an answer, for a visitor who asked for more help. */
const sorryText = (app: App, minutes: number) => {
  const { texts } = app;
  const { reply } = app.account.preferences.autoResponder;
  if (reply === "reply-in-minutes") {
    return texts.portal("sorryToHearThatHandoverToLiveChatFewMinutes");
  }
  if (reply !== "reply-dynamic") {
    return texts.portal("sorryToHearThatHandoverToLiveChatFewHours");
  }
  if (minutes >= longWait) {
    return texts.app("waitTimeLongEmailCaptured");
  }
  return minutes > 1
    ? texts.app("waitTimeMediumSorryToHearThat", { waitTime: minutes })
    : texts.app("waitTimeShortSorryToHearThat");
};
const promises = (app: App) =>
  [
    app.texts.app("waitTimeLongEmailCaptured"),
    app.texts.app("waitTimeMediumEmailCaptured"),
    app.texts.app("waitTimeMediumSorryToHearThat"),
    app.texts.app("waitTimeShortEmailCaptured"),
    app.texts.app("waitTimeShortSorryToHearThat"),
    app.texts.portal("sorryToHearThatHandoverToLiveChatFewMinutes"),
    app.texts.portal("sorryToHearThatHandoverToLiveChatFewHours"),
  ].map((text) => text.replaceAll(/\d|\{waitTime\}/gu, ""));

/** Add the automatic answer to a history, unless its last line already is one. */
export const withPromise = (app: App, history: readonly Fields[]): Fields[] => {
  const { account } = app;
  const last = textOf(fieldsOf(history.at(-1)?.content).text) ?? "";
  if (
    app.features.assistant() ||
    !account.preferences.autoResponder.enabled ||
    promises(app).includes(last.replaceAll(/\d/gu, ""))
  ) {
    return [...history];
  }
  return [
    ...history,
    {
      content: { text: sorryText(app, knownWaitTime(app)), type: "text" },
      fromAgent: true,
    },
  ];
};

/** Whether the first message gets an automatic answer with the waiting time. */
export const promisesReply = (app: App) => {
  const { preferences } = app.account;
  return (
    !app.features.assistant() &&
    preferences.autoResponder.enabled &&
    preferences.autoResponder.reply === "reply-dynamic" &&
    app.conversation.isEmpty
  );
};

/** Whether an automated answer that did not help leads to a waiting time. */
export const promisesWait = (app: App) => {
  const { autoResponder, emailCapture, emailEnforcement } =
    app.account.preferences;
  return (
    !app.features.assistant() &&
    ((autoResponder.enabled && autoResponder.reply === "reply-dynamic") ||
      (emailCapture && emailEnforcement === "always-required" && !app.email))
  );
};

const backText = (app: App) => {
  const { availability, texts } = app;
  const opening = nextChange(availability.hours);
  if (availability.hours.isOpen() || opening === undefined) {
    return texts.app("emailCaptureTriggerTextBase");
  }
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(texts.language.replace("cz", "cs"), options).format(
      opening
    );
  const soon = opening - Date.now() < 24 * 60 * 60_000;
  return [
    texts.app("thanksForReachingOut"),
    soon
      ? texts.app("emailCaptureTriggerBackOnlineAt", {
          time: format({ hour: "numeric", minute: "2-digit" }),
        })
      : texts.app("emailCaptureTriggerBackOnlineOn", {
          weekday: format({ weekday: "long" }),
        }),
  ].join(" ");
};

export interface PromiseOptions {
  /** The visitor already tried an automated answer. */
  automated?: boolean;
  dialogue: Dialogue;
  /** Hand the exchange to the agents. */
  onReady: (history: Line[]) => void;
  onEmail: () => void;
}
export interface Promised {
  onAction: (id: string) => boolean;
  onField: (value: string) => boolean;
}

/** Tell the visitor how long an answer takes, and ask for an address when needed. */
export const promiseReply = (app: App, options: PromiseOptions): Promised => {
  const { dialogue, onEmail, onReady } = options;
  const { texts } = app;
  const { emailCapture, emailEnforcement } = app.account.preferences;
  const automated = options.automated ?? false;
  const mustAsk =
    emailCapture && emailEnforcement === "always-required" && !app.email;
  let field: string | undefined;
  let prompt: string | undefined;
  const finish = () => onReady(dialogue.history);
  const ask = (text: string) => {
    dialogue.agent(text);
    field = dialogue.agent(
      { type: "self-service-email-capture-form" },
      { field: emailField(app), local: true }
    );
    app.emailAsked();
  };
  const answer = (minutes: number) => {
    if (mustAsk) {
      ask(texts.portal("sorryToHearThatEmailRequired"));
      return;
    }
    if (minutes >= longWait) {
      dialogue.agent(texts.app("waitTimeLongEmailCaptured"));
    } else if (minutes > 1) {
      dialogue.agent(
        automated
          ? texts.app("waitTimeMediumSorryToHearThat", { waitTime: minutes })
          : texts.app("waitTimeMediumEmailCaptured", { waitTime: minutes })
      );
    } else {
      dialogue.agent(
        automated
          ? texts.app("waitTimeShortSorryToHearThat")
          : texts.app("waitTimeShortEmailCaptured")
      );
    }
    finish();
  };
  let waiting = 0;
  const begin = async () => {
    app.chat.messages.setTyping(app.account.name);
    waiting = await loadWaitTime(app);
    if (app.signal.aborted) {
      return;
    }
    app.chat.messages.setTyping(null);
    if (!app.availability.hours.isOpen()) {
      ask(backText(app));
      return;
    }
    if (waiting < longWait) {
      answer(waiting);
      return;
    }
    prompt = dialogue.agent(
      texts.app(
        automated
          ? "waitTimeAgentsAreBusySorryToHearThat"
          : "waitTimeAgentsAreBusy"
      ),
      {
        actions: [
          { id: "wait", label: texts.app("waitForAnAgent") },
          { id: "by-email", label: texts.app("getRepliesByEmail") },
        ],
      }
    );
  };
  void begin();
  return {
    onAction(id) {
      if (!prompt || (id !== "wait" && id !== "by-email")) {
        return false;
      }
      dialogue.update(prompt, {});
      prompt = undefined;
      if (id === "by-email") {
        onEmail();
        return true;
      }
      dialogue.shopper(texts.app("waitForAnAgent"));
      answer(waiting);
      return true;
    },
    onField(value) {
      if (!field) {
        return false;
      }
      const error = emailError(app, value);
      if (error) {
        dialogue.update(field, { field: emailField(app, value, error) });
        return true;
      }
      dialogue.remove(field);
      field = undefined;
      app.setEmail(value);
      app.emailTaken();
      dialogue.shopper(value);
      finish();
      return true;
    },
  };
};
