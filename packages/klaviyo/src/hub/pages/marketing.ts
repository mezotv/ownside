import type { Fields } from "@ownside/core/values";
import { textOf } from "@ownside/core/values";
import type { Child } from "@ownside/widget/dom";
import { element } from "@ownside/widget/dom";

import {
  callingCodes,
  formatPhone,
  listCountries,
} from "../../forms/countries.js";
import type { PageContext } from "../context.js";
import { box, button, checkbox, heading, link, paragraph } from "../parts.js";
import { createSelect } from "../select.js";
import { createProblem, input } from "./kit.js";

const pollTime = 1000;

/** A form whose buttons stay in view below it. */
export const buildSheet = (
  children: Child[],
  actions: Child[],
  {
    className = "",
    onSubmit,
  }: { className?: string; onSubmit?: () => void } = {}
) => {
  const node = element(
    onSubmit ? "form" : "div",
    { class: `k-sheet-form ${className}`.trim() },
    element("section", { class: "k-sheet-body" }, ...children),
    element(
      "section",
      { class: "k-sheet-actions kl-hub-surface-content" },
      ...actions
    )
  );
  node.setAttribute("novalidate", "");
  node.addEventListener("submit", (event) => {
    event.preventDefault();
    onSubmit?.();
  });
  return node;
};

export const labeled = (
  text: string,
  id: string,
  control: Child,
  ...more: Child[]
) =>
  box(
    "k-labeled",
    element("label", { class: "kl-hub-text kl-hub-label", for: id }, text),
    control,
    ...more
  );

/** The country of a complete number, with the longest code that fits. */
const countryOf = (phone: string) => {
  const digits = phone.replaceAll(/\D/gu, "");
  return [...callingCodes]
    .toSorted(([, first], [, second]) => second.length - first.length)
    .find(([, code]) => digits.startsWith(code))?.[0];
};

/** A phone number with the calling code of a country. */
export const createPhone = ({ hub, signal }: PageContext, phone: string) => {
  const { say } = hub;
  const problem = createProblem();
  let country = (phone && countryOf(phone)) || "US";
  const code = () => callingCodes.get(country) ?? "1";
  const number = input({
    "aria-label": say("customerHub.phoneInput.number.label"),
    autocomplete: "tel-national",
    id: "phoneNumber",
    type: "tel",
    value: phone.replaceAll(/\D/gu, "").slice(phone ? code().length : 0),
  });
  number.classList.add("k-grow");
  const countries = createSelect(signal, {
    label: say("customerHub.phoneInput.countryCode.label"),
    onChange: (value) => {
      country = value;
      number.value = "";
      problem.write();
    },
    options: listCountries().map(({ code: calling, country: value, name }) => ({
      short: `+${calling}`,
      text: `${name}, +${calling}`,
      value,
    })),
    value: country,
  });
  countries.classList.add("k-country");
  number.addEventListener("input", () => problem.write());
  return {
    node: labeled(
      say("customerHub.profile.edit.label.phoneNumber"),
      "phoneNumber",
      box("k-row k-phone", countries, number),
      problem.node
    ),
    /** The complete number, null without one, and undefined when it is wrong. */
    read() {
      const text = number.value.trim();
      const full = text ? formatPhone(text, country) : null;
      if (full === undefined) {
        problem.write(say("customerHub.profile.edit.error.phoneNumber"));
        number.focus();
      }
      return full;
    },
  };
};

export const consentBox = (id: string, text: string, isChecked: boolean) =>
  checkbox(id, text, isChecked);

/** What the customer agrees to with text messages. */
export const smsTerms = ({ hub }: PageContext) => {
  const { say, settings } = hub;
  const privacy = settings.text("general", "privacyPolicyLink");
  return paragraph("tiny", [
    say("customerHub.profile.edit.description.smsConsent_2", {
      company: settings.text("general", "storeDisplayName"),
    }),
    " ",
    privacy
      ? link(privacy, say("customerHub.profile.edit.label.privacyPolicy"))
      : undefined,
  ]);
};

/** Read the profile again and again until the customer answered the text message. */
export const watchAnswer = (
  { hub, signal }: PageContext,
  onChange: () => void
) => {
  const profile = hub.store.get("profile");
  profile.watch(signal, onChange);
  const timer = setInterval(() => {
    void profile.refresh();
  }, pollTime);
  signal.addEventListener("abort", () => clearInterval(timer), { once: true });
};

/** Asks the customer to answer the text message. */
export const buildAnswerNote = (
  { hub }: PageContext,
  onContinue: () => void
) => {
  const { say, settings } = hub;
  return buildSheet(
    [
      heading(2, say("customerHub.smsConsentConfirmation.heading"), {
        className: "k-after",
      }),
      paragraph("normal", say("customerHub.smsConsentConfirmation.body")),
      box(
        "k-consent",
        paragraph(
          "normal",
          say("customerHub.smsConsentConfirmation.consentText_5t7n3", {
            company: settings.text("general", "storeDisplayName"),
          })
        )
      ),
    ],
    [
      button(say("customerHub.smsConsentConfirmation.continue"), {
        onClick: onContinue,
        variant: "secondary",
      }),
    ]
  );
};

export const phoneOf = (profile: Fields) => textOf(profile.phoneNumber) ?? "";
