import { textOf } from "@ownside/core/values";

import { pageLabel } from "../cards.js";
import type { PageContext } from "../context.js";
import { drawIcon } from "../icons.js";
import { box, button, cover, inline, paragraph } from "../parts.js";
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

const field = (id: string, value: string, isFixed = false) =>
  input({ disabled: isFixed, id, value });

const buildForm = (context: PageContext, onSent: () => void) => {
  const { hub, signal } = context;
  const { client, say, settings, sms, store } = hub;
  const { profile } = store;
  const general = settings.section("general");
  const asksEmail = general.shouldPromptEmailMarketing === true;
  const asksText = general.shouldPromptSmsMarketing === true;
  const first = field("firstName", textOf(profile.firstName) ?? "");
  const last = field("lastName", textOf(profile.lastName) ?? "");
  const phone = createPhone(context, phoneOf(profile));
  const email = consentBox(
    "consentToEmail",
    say("customerHub.profile.edit.marketingCommunications.email"),
    profile.emailConsent === true
  );
  const text = consentBox(
    "consentToSms",
    say("customerHub.profile.edit.marketingCommunications.text"),
    profile.smsConsent === true
  );
  if (["EXPIRED", "STARTED"].includes(sms.status)) {
    phone.node.append(
      box(
        "k-notice",
        box(
          "kl-hub-toast k-inline",
          drawIcon("close", 20),
          inline(
            "small",
            say("customerHub.profile.edit.label.incomplete_4p9w1")
          )
        )
      )
    );
  }
  const save = button(say("customerHub.profile.edit.button.save"), {
    isFull: true,
    type: "submit",
  });
  const submit = () => {
    const phoneNumber = asksText ? phone.read() : phoneOf(profile) || null;
    if (phoneNumber === undefined) {
      return;
    }
    const smsConsent = text.input.checked;
    void holding(save, signal, async () => {
      try {
        await client.askAsMember("profile", {
          body: {
            email_consent: email.input.checked,
            first_name: first.value,
            last_name: last.value,
            phone_number: phoneNumber,
            sms_consent: smsConsent,
          },
          method: "PATCH",
        });
      } catch {
        hub.toast(say("customerHub.profile.edit.failure"), { icon: "bad" });
        return;
      }
      if (smsConsent && phoneNumber) {
        sms.keep(false);
        onSent();
      } else {
        sms.keep(true);
        hub.toast(say("customerHub.profile.edit.success"), { icon: "good" });
      }
      await store.get("profile").refresh();
    });
  };
  return buildSheet(
    [
      labeled(
        say("customerHub.profile.edit.label.firstName"),
        "firstName",
        first
      ),
      labeled(say("customerHub.profile.edit.label.lastName"), "lastName", last),
      labeled(
        say("customerHub.profile.edit.label.email"),
        "emailAddress",
        field("emailAddress", textOf(profile.email) ?? "", true)
      ),
      asksText ? phone.node : undefined,
      asksEmail || asksText
        ? paragraph(
            "small",
            say("customerHub.profile.edit.marketingCommunications"),
            { className: "k-after" }
          )
        : undefined,
      asksEmail ? box("k-labeled", email.node) : undefined,
      asksText ? box("k-labeled", text.node, smsTerms(context)) : undefined,
    ],
    [save],
    { className: "k-wide-fields", onSubmit: submit }
  );
};

export const buildEdit = (context: PageContext) => {
  const { hub, setTitle, signal } = context;
  const { say, session, sms } = hub;
  const root = box("k-contents");
  if (!session.token) {
    queueMicrotask(() => hub.replace("/profile"));
    return root;
  }
  setTitle(say("customerHub.profile.edit"));
  let hasSent = false;
  let shown = "";
  const showForm = () => {
    hasSent = false;
    shown = "form";
    root.replaceChildren(
      buildForm(context, () => {
        hasSent = true;
        // oxlint-disable-next-line no-use-before-define -- The two call each other.
        watchAnswer(context, draw);
        // oxlint-disable-next-line no-use-before-define -- The two call each other.
        draw();
      })
    );
  };
  const draw = () => {
    const { status } = sms;
    if (hasSent && status === "COMPLETED") {
      hub.toast(say("customerHub.smsConsent.success_9r4m1"), { icon: "good" });
      hasSent = false;
      if (shown !== "form") {
        showForm();
      }
    } else if (hasSent && status === "STARTED") {
      if (shown !== "note") {
        shown = "note";
        root.replaceChildren(buildAnswerNote(context, showForm));
      }
    } else if (status === "LOADING") {
      root.replaceChildren(cover());
    } else if (status === "NO_PROFILE") {
      root.replaceChildren(
        pageLabel(say("customerHub.profile.edit.no-profile"))
      );
    } else if (!shown) {
      showForm();
    }
  };
  for (const query of sms.queries) {
    query.use(signal, draw);
  }
  draw();
  return root;
};
