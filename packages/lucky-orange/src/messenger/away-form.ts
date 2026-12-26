import { later } from "@ownside/core/client";
import { fieldsOf, isFields, isFlag, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { FormKind } from "./away.js";
import type { Field } from "./field.js";
import { createField } from "./field.js";
import type { Kit, View } from "./kit.js";
import type { Model } from "./model.js";
import { officeLabel } from "./office-hours.js";
import { richText } from "./rich-text.js";

const failureTime = 3000;
const mailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

interface FieldSettings {
  isActive: boolean;
  label: string;
}
const readField = (
  value: Value,
  label: string,
  isActive: boolean
): FieldSettings => {
  if (isFlag(value)) {
    return { isActive: value, label };
  }
  return isFields(value)
    ? {
        isActive: isActive ? value.active !== false : Boolean(value.active),
        label: textOf(value.label) || label,
      }
    : { isActive, label };
};
/** The fields that the account asks for. Comments and an address are always there. */
const readFields = (kind: FormKind, texts: Fields) => {
  const { contact, name, phone, question } = fieldsOf(texts.preQualification);
  const isAway = kind === "away";
  return {
    email: readField(contact, "Your email", true).label,
    message: readField(question, "How can we help?", true).label,
    name: readField(name, "Your name", false),
    phone: readField(isAway ? phone : false, "Your phone number", isAway),
  };
};

const valueOf = (field: Field | undefined) => field?.input.value.trim() ?? "";

/** Ask for contact details, before a chat or because nobody is there. */
export const createAwayForm = (
  kit: Kit,
  model: Model,
  kind: FormKind,
  texts: Fields
): View => {
  const { button, make } = kit;
  const { away, chatSettings, conversations, settings, signal } = model;
  const labels = readFields(kind, texts);
  const name = labels.name.isActive
    ? createField(kit, {
        attributes: { autocomplete: "name", name: "name" },
        label: labels.name.label,
      })
    : undefined;
  const mail = createField(kit, {
    attributes: { autocomplete: "email", inputmode: "email", name: "email" },
    label: labels.email,
  });
  const phone = labels.phone.isActive
    ? createField(kit, {
        attributes: { autocomplete: "tel", name: "phone", type: "tel" },
        label: labels.phone.label,
      })
    : undefined;
  const message = createField(kit, {
    attributes: { name: "comments" },
    isMultiline: true,
    label: labels.message,
  });
  const status = make("p", { class: "status", role: "status" });
  const submitButton = button("", undefined, {
    class: "primary",
    type: "submit",
  });
  const fields = [name, mail, phone, message].filter(
    (field) => field !== undefined
  );

  const check = () => {
    const required = [name, mail, message].filter(
      (field) => field !== undefined
    );
    for (const field of required) {
      field.setError(valueOf(field) ? "" : "Please fill in this field.");
    }
    if (valueOf(mail) && !mailPattern.test(valueOf(mail))) {
      mail.setError("Please enter a valid email address.");
    }
    const wrong = required.find(({ input }) =>
      input.hasAttribute("aria-invalid")
    );
    wrong?.input.focus();
    return !wrong;
  };
  const form = make(
    "form",
    { novalidate: "" },
    richText(kit, textOf(texts.message) ?? ""),
    texts.displayOfficeHours
      ? make(
          "p",
          { class: "hours" },
          officeLabel(fieldsOf(fieldsOf(chatSettings.advanced).officeHours))
        )
      : undefined,
    ...fields.map(({ element }) => element),
    status,
    submitButton
  );
  const element = make("div", { class: "away" }, form);
  const label = () => {
    const introduction = settings.record("site.chat.messaging.introduction");
    return away.form?.isBackOnline
      ? (textOf(introduction.buttonLabel) ?? "Start Chatting")
      : (textOf(settings.get("site.chat.messaging.awayMessage.buttonLabel")) ??
          "Send Message");
  };
  const showThanks = () => {
    const thanks = make(
      "div",
      { class: "thanks" },
      kit.icon("check"),
      richText(kit, textOf(texts.thankYou) ?? ""),
      make(
        "div",
        { class: "row" },
        button("Back To Form", () => element.replaceChildren(form)),
        button(
          "Done",
          () => {
            element.replaceChildren(form);
            model.close();
          },
          { class: "primary" }
        )
      )
    );
    element.replaceChildren(thanks);
    form.reset();
  };
  const identify = () => {
    const about: Fields = Object.fromEntries(
      [
        ["name", valueOf(name)],
        ["email", valueOf(mail)],
        ["phone", valueOf(phone)],
      ].filter(([, value]) => value)
    );
    return model.visitor.identify(null, about);
  };
  const submit = async () => {
    const isChat = away.form?.isBackOnline;
    await identify();
    if (isChat && conversations.active) {
      await model.chat.say(conversations.active, valueOf(message));
      return;
    }
    const reply = await model.service.post("conversations/away-forms", {
      content: valueOf(message),
      email: valueOf(mail),
      name: valueOf(name),
      pageUrl: location.href,
      phone: valueOf(phone),
    });
    if (reply && reply !== "OK") {
      throw new Error("Lucky Orange did not accept the message");
    }
    showThanks();
  };
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (submitButton.disabled || !check()) {
      return;
    }
    submitButton.disabled = true;
    const run = async () => {
      try {
        await submit();
      } catch {
        status.textContent = "Your message was not sent. Please try again.";
        later(signal, failureTime, () => {
          status.textContent = "";
        });
      }
      submitButton.disabled = false;
    };
    void run();
  });
  return {
    element,
    update() {
      submitButton.textContent = label();
    },
  };
};
