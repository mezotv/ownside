import { textOf } from "@ownside/core/values";

import { pageLabel } from "../cards.js";
import type { PageContext } from "../context.js";
import { box, button, cover, heading } from "../parts.js";
import { holding, input } from "./kit.js";
import {
  buildAnswerNote,
  buildSheet,
  consentBox,
  createPhone,
  labeled,
  phoneOf,
  smsTerms,
  watchAnswer,
} from "./marketing.js";

const buildForm = (
  context: PageContext,
  { onSent, leave }: { leave: () => void; onSent: () => void }
) => {
  const { hub, signal } = context;
  const { client, say, settings, sms, store } = hub;
  const { profile } = store;
  const general = settings.section("general");
  const email = consentBox(
    "consentToEmail",
    say("customerHub.profile.edit.label.emailConsent"),
    profile.emailConsent === true
  );
  const text = consentBox(
    "consentToSms",
    say("customerHub.profile.edit.label.textConsent"),
    profile.smsConsent === true
  );
  const phone = createPhone(context, phoneOf(profile));
  const asksEmail = general.shouldPromptEmailMarketing === true;
  const asksText = general.shouldPromptSmsMarketing === true;
  const send = button(say("customerHub.smsConsent.continue"), {
    isFull: true,
    type: "submit",
  });
  const submit = () => {
    const phoneNumber = phone.read();
    if (phoneNumber === undefined) {
      return;
    }
    const emailConsent = email.input.checked;
    const smsConsent = text.input.checked;
    if (!phoneNumber && smsConsent) {
      hub.toast(
        say("customerHub.profile.edit.error.phoneNumberRequired_k3p8a"),
        {
          icon: "bad",
        }
      );
      return;
    }
    void holding(send, signal, async () => {
      try {
        await client.askAsMember("profile/consent", {
          body: {
            consented_channels: [
              ...(emailConsent ? ["email"] : []),
              ...(smsConsent ? ["sms"] : []),
            ],
            email_consent: emailConsent,
            phone_number: phoneNumber,
            sms_consent: smsConsent,
          },
          method: "PATCH",
        });
      } catch {
        hub.toast(say("customerHub.profile.edit.failure"), { icon: "bad" });
        return;
      }
      void store.get("profile").refresh();
      if (phoneNumber && smsConsent) {
        sms.keep(false);
        onSent();
      } else {
        leave();
      }
    });
  };
  return buildSheet(
    [
      heading(2, say("customerHub.smsConsent.marketingHeading"), {
        className: "k-after-wide",
      }),
      asksEmail
        ? labeled(
            say("customerHub.profile.edit.label.email"),
            "emailAddress",
            input({
              disabled: true,
              id: "emailAddress",
              value: textOf(profile.email) ?? "",
            })
          )
        : undefined,
      asksEmail ? box("k-labeled", email.node) : undefined,
      asksText ? phone.node : undefined,
      asksText ? box("k-labeled", text.node) : undefined,
      asksText ? smsTerms(context) : undefined,
    ],
    [
      send,
      button(say("customerHub.smsConsent.skip"), {
        isFull: true,
        onClick: () => {
          leave();
          sms.keep(true);
        },
        variant: "secondary",
      }),
    ],
    { className: "kl-hub-sms-consent", onSubmit: submit }
  );
};

/** Asks customers for their consent to messages, once after the login. */
export const buildConsent = (context: PageContext) => {
  const { data, hub } = context;
  const { say, settings, sms } = hub;
  const general = settings.section("general");
  const root = box("k-contents");
  let hasSent = false;
  let shown = "";
  if (!settings.isPersonal) {
    queueMicrotask(() => hub.replace("/orders"));
    return root;
  }
  const leave = () => hub.resume(data);
  const draw = () => {
    const { status } = sms;
    const state = `${status} ${hasSent}`;
    if (state === shown || context.signal.aborted) {
      return;
    }
    const isAsking =
      shown.endsWith("false") && !hasSent && shown !== "LOADING false";
    shown = state;
    if (status === "COMPLETED" && hasSent) {
      hub.toast(say("customerHub.smsConsent.success_9r4m1"), { icon: "good" });
    }
    if (
      status === "COMPLETED" ||
      status === "SMS_NOT_ENABLED_FOR_STORE" ||
      !(
        general.shouldPromptEmailMarketing || general.shouldPromptSmsMarketing
      ) ||
      (hasSent && !general.shouldPromptSmsMarketing)
    ) {
      queueMicrotask(leave);
      return;
    }
    if (status === "LOADING") {
      root.replaceChildren(cover());
    } else if (status === "NO_PROFILE") {
      root.replaceChildren(
        pageLabel(say("customerHub.profile.edit.no-profile"))
      );
    } else if (status === "STARTED" && hasSent) {
      root.replaceChildren(buildAnswerNote(context, leave));
    } else if (!isAsking && !hasSent) {
      root.replaceChildren(
        buildForm(context, {
          leave,
          onSent: () => {
            hasSent = true;
            watchAnswer(context, draw);
            draw();
          },
        })
      );
    }
  };
  for (const query of sms.queries) {
    query.use(context.signal, draw);
  }
  draw();
  return root;
};
