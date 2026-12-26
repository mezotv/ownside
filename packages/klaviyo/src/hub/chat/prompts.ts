import type { Fields } from "@ownside/core/values";
import { fieldsOf, listOf, textOf } from "@ownside/core/values";
import type { Child } from "@ownside/widget/dom";
import { element } from "@ownside/widget/dom";

import { idOf } from "../../forms/data.js";
import { nextNumber } from "../../forms/ids.js";
import type { PageContext } from "../context.js";
import { drawIcon } from "../icons.js";
import { createProblem, input } from "../pages/kit.js";
import { buildLogin } from "../pages/login.js";
import { box, button, card, heading, paragraph, picture } from "../parts.js";
import type { Conversation } from "./conversation.js";
import type { Message } from "./message.js";

const address = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

/** Small buttons that answer for the visitor. */
export const drawChoices = (
  texts: string[],
  onPick: (text: string, index: number) => void
) =>
  box(
    "k-answers",
    ...texts.map((text, index) =>
      button(text, {
        className: "kl-hub-chat-prompt-button k-choice",
        onClick: () => onPick(text, index),
        size: "small",
        variant: "secondary",
      })
    )
  );

/** A card of the conversation with a line of text. */
export const drawNotice = (
  text: string,
  { className, more }: { className?: string; more?: Child } = {}
) => card([box("k-notice", paragraph("normal", text), more)], { className });

export const drawLogin = (context: PageContext, state: string | undefined) => {
  const { say, session, store } = context.hub;
  void store.get("loyalty").load();
  if (session.standing === "guest") {
    void store.get("coupons").load();
  }
  return session.token
    ? undefined
    : card([
        box(
          "k-notice k-chat-login",
          heading(
            4,
            say(
              state === "identification"
                ? "customerHub.chat.authCollectionMessage.signInToContinue"
                : "customerHub.auth.signInChatGeneric"
            )
          ),
          buildLogin(context, {})
        ),
      ]);
};

export const drawGreeting = ({ hub }: PageContext) => {
  const { name } = hub.store;
  return drawNotice(
    name
      ? hub.say("customerHub.auth.WelcomeBackName", { firstName: name })
      : hub.say("customerHub.auth.WelcomeBack")
  );
};

export const drawKnownEmail = ({ hub }: PageContext, email: string) =>
  drawNotice(hub.say("customerHub.auth.gotYourEmail_Rt4Wn"), {
    className: "k-known-email",
    more: paragraph(
      "small",
      hub.say("customerHub.auth.emailOnlyForSupport_Kp8Zd", { email }),
      { className: "k-secondary" }
    ),
  });

/** Ask for the address where the store can answer. */
export const drawEmailForm = (
  { hub }: PageContext,
  conversation: Conversation,
  hidesLabel: boolean
) => {
  const { say } = hub;
  const id = `k-email-${nextNumber()}`;
  const email = input({
    autocomplete: "email",
    id,
    name: "email",
    placeholder: say("customerHub.chat.emailCollectionMessage.placeholder"),
    type: "email",
  });
  const problem = createProblem();
  const send = element(
    "button",
    {
      "aria-label": say("customerHub.aria.label.submitEmail"),
      class: "kl-hub-button kl-hub-button-primary k-email-send",
      type: "submit",
    },
    drawIcon("forward", 20)
  );
  const form = element(
    "form",
    { class: "k-row k-gap-12", novalidate: true },
    email,
    send
  );
  const work = async () => {
    email.toggleAttribute("disabled", true);
    send.toggleAttribute("disabled", true);
    await conversation.sendEmail(email.value);
    email.toggleAttribute("disabled", false);
    send.toggleAttribute("disabled", false);
  };
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const isValid = address.test(email.value);
    problem.write(
      isValid ? undefined : say("customerHub.chat.emailCollectionMessage.error")
    );
    if (isValid) {
      email.removeAttribute("aria-invalid");
      void work();
    } else {
      email.setAttribute("aria-invalid", "true");
    }
  });
  return box(
    "kl-hub-surface-content k-email-card",
    paragraph("small", say("customerHub.chat.emailCollectionMessage.title"), {
      className: "k-email-title",
    }),
    element(
      "label",
      {
        class: hidesLabel ? "k-hidden" : "kl-hub-text kl-hub-p-small",
        for: id,
      },
      say("customerHub.chat.emailCollectionMessage.helpText_Vb2Np")
    ),
    form,
    problem.node
  );
};

/** Buttons that answer a question of the service with yes or no. */
export const drawPrompt = (
  { hub }: PageContext,
  conversation: Conversation,
  kind: string
) => {
  const { say } = hub;
  const { state } = conversation;
  const pick = (text: string, index: number) => {
    void conversation.answer(index === 0, text);
  };
  if (kind === "soft_handoff_prompt") {
    return state === "prompt_to_handoff"
      ? drawChoices([say("customerHub.chat.prompt.talkToAgent")], pick)
      : undefined;
  }
  switch (state) {
    case "prompt_to_handoff": {
      return drawChoices(
        [
          say("customerHub.chat.prompt.yesHandoff"),
          say("customerHub.chat.prompt.noHandoff"),
        ],
        pick
      );
    }
    case "prompt_to_continue": {
      return drawChoices(
        [
          say("customerHub.chat.prompt.yesContinue"),
          say("customerHub.chat.prompt.noContinue"),
        ],
        pick
      );
    }
    default: {
      break;
    }
  }
};

/** What the visitor asked help for on the page of an order. */
export const drawHelp = ({ hub }: PageContext, { context }: Message) => {
  const order: Fields = fieldsOf(context.order);
  const lines = listOf(order.lineItems).map(fieldsOf);
  const [first] = lines;
  const number = idOf(order.orderId);
  return card(
    [
      box(
        "k-notice",
        heading(
          3,
          hub.say("customerHub.order.number", { orderNumber: number })
        ),
        box(
          "k-row k-gap-16 k-wrap k-top",
          ...lines.map((line) =>
            picture(
              textOf(line.imageUrl),
              textOf(line.name) ?? "",
              "k-help-picture"
            )
          ),
          first && lines.length === 1
            ? box(
                "k-grow",
                paragraph("normal", textOf(first.name) ?? "", {
                  className: "k-heavy",
                }),
                paragraph(
                  "small",
                  hub.formatMoney(first.price, first.currencyCode),
                  { className: "k-heavy" }
                )
              )
            : undefined
        )
      ),
    ],
    { className: "k-help-card" }
  );
};
