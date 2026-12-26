import { listOf, fieldsOf, isText } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import type { Child } from "@ownside/widget/dom";

import { textIn } from "./fields.js";
import { icon } from "./icons.js";
import { localized, textsOf } from "./labels.js";
import { linkFor } from "./parse.js";
import { action, status } from "./ui.js";
import type { Ui } from "./ui.js";

const spinner = (label: string) => [
  element("span", { "aria-hidden": "true", class: "spinner" }),
  status(label),
];

/** The account writes these texts once, or once for each language. */
const textFor = ({ engine }: Ui, value: Value) => {
  const { account, labels } = engine.context;
  return isText(value)
    ? value
    : (localized(textsOf(value), labels.language, account.language) ?? "");
};

const outage = (ui: Ui): Child[] => {
  const { engine, text } = ui;
  const { notice, protocols } = engine.context.account;
  const own = notice ? textFor(ui, notice.message).trim() : "";
  const links = own ? listOf(notice?.links) : [];
  return [
    own && notice?.image
      ? element("img", { alt: "", class: "notice-image", src: notice.image })
      : icon("warning"),
    element("p", { role: "alert" }, own || text("DEFAULT_OUTAGE_MESSAGE")),
    ...links.flatMap((item) => {
      const source = fieldsOf(item);
      const url = linkFor(textIn(source, "url") ?? "", protocols);
      const label = textFor(ui, source.label ?? source.text);
      if (!url || !label) {
        return [];
      }
      const link = element(
        "a",
        { class: "link", rel: "noopener noreferrer", target: "_blank" },
        label
      );
      link.setAttribute("href", url);
      return link;
    }),
    action(
      {
        className: "button primary",
        onClick: () => engine.open(),
      },
      text("RETRY_CONNECTION")
    ),
  ];
};

const signIn = ({ engine, text }: Ui, url: string): Child[] => {
  const { login, protocols } = engine.context.account;
  const address = linkFor(url, protocols);
  return [
    element("h2", {}, login.title ?? text("PLEASE_SIGN_IN")),
    element(
      "p",
      {},
      login.message ?? text("THIS_CHAT_APP_REQUIRES_YOU_TO_AUTHENTICATE")
    ),
    address
      ? undefined
      : element(
          "p",
          { class: "problem shown", role: "alert" },
          text("SOMETHING_WENT_WRONG")
        ),
    action(
      {
        className: "button primary",
        disabled: address === undefined,
        onClick: () => address && location.assign(address),
      },
      login.text ?? text("CONTINUE_TO_SIGN_IN")
    ),
  ];
};

/** What the window shows instead of the conversation, if anything. */
export const screenOf = (
  ui: Ui
): { build: () => Child[]; key: string } | undefined => {
  const { engine, text } = ui;
  const { context, state } = engine;
  const { account, transcript } = context;
  if (state.activating && transcript.all.length === 0) {
    return { build: () => spinner(text("LOADING")), key: "loading" };
  }
  const { login } = state;
  if (login) {
    return { build: () => signIn(ui, login), key: `login ${login}` };
  }
  if (!account.chatEnabled) {
    return {
      build: () => [element("p", {}, text("THIS_BOT_HAS_BEEN_DISABLED_"))],
      key: "disabled",
    };
  }
  const isDown = state.outage === "down" && transcript.all.length === 0;
  if (state.unavailable || isDown) {
    return { build: () => outage(ui), key: "outage" };
  }
};
