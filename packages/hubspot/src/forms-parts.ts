import { textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { names } from "./forms-fields.js";
import type { FormTexts } from "./forms-texts.js";
import type { View } from "./forms-view.js";

/** A link that forgets a visitor whom the account recognized. */
export const resetView = (texts: FormTexts, reset: () => void): View => ({
  attributes: { class: "cookie-reset-container" },
  children: [
    texts.text("notYou"),
    " ",
    {
      children: [texts.text("resetTheForm")],
      on: {
        click(event) {
          event.preventDefault();
          reset();
        },
      },
      tag: "a",
    },
  ],
  key: "reset",
  tag: "div",
});
/** The place of the answer to a captcha, which the server of HubSpot checks. */
export const captchaView = (token: string): View => ({
  attributes: { class: "hs_recaptcha hs-recaptcha field hs-form-field" },
  children: [
    { attributes: { class: "input" }, tag: "div" },
    {
      attributes: {
        id: "hs-recaptcha-response",
        name: "g-recaptcha-response",
        type: "hidden",
        value: token,
      },
      tag: "input",
    },
  ],
  key: "captcha",
  tag: "div",
});
/** A message about the whole form, above its button. */
export const rollupView = (
  options: Fields,
  text: string,
  isWarning: boolean
): View => ({
  attributes: { class: "hs_error_rollup" },
  children: [
    {
      attributes: {
        class: names(
          "no-list",
          textOf(options.errorMessageClass) ?? "hs-error-msgs inputs-list",
          isWarning && "hs-info-msg"
        ),
        style: "display: block;",
      },
      children: [
        {
          children: [
            {
              attributes: { class: "hs-main-font-element" },
              children: [text],
              tag: "label",
            },
          ],
          tag: "li",
        },
      ],
      tag: "ul",
    },
  ],
  key: "rollup",
  tag: "div",
});
export const submitView = (options: Fields, text: string): View => ({
  attributes: { class: "hs_submit hs-submit" },
  children: [
    {
      attributes: { class: "hs-field-desc", style: "display: none;" },
      tag: "div",
    },
    {
      attributes: { class: "actions" },
      children: [
        {
          attributes: {
            class:
              textOf(options.submitButtonClass) ?? "hs-button primary large",
            type: "submit",
            value: text,
          },
          on: {
            click({ target }) {
              // SAFETY: This listener only runs on the button.
              const button = target as HTMLInputElement;
              // Safari leaves the focus where it is.
              button.focus();
            },
          },
          tag: "input",
        },
      ],
      key: "actions",
      tag: "div",
    },
  ],
  key: "submit",
  tag: "div",
});
interface Virality {
  app: string;
  height: number;
  isSubmitted: boolean;
  locale: string;
  mounted: (frame: HTMLElement) => void;
  portalId: string;
}
/** The advertisement for HubSpot below the forms of free accounts. */
export const viralityView = ({
  app,
  height,
  isSubmitted,
  locale,
  mounted,
  portalId,
}: Virality): View => {
  const query = new URLSearchParams([
    ["lang", locale],
    ["portalId", portalId],
    ["hubs_id", `forms-branding-${isSubmitted ? "thankyou" : "control"}`],
    ["hubs_source", location.host],
    ["intent", "marketingFreeForms"],
  ]);
  return {
    attributes: { class: "hs-form__virality-link" },
    children: [
      {
        attributes: {
          "aria-label": "hubspot-forms-viral-iframe",
          "data-test-id": "viral-link-iframe",
          height,
          src: `${app}/embedded-viral-link/forms?${query}`,
          style: "border: none;",
          width: "100%",
        },
        mounted,
        tag: "iframe",
      },
    ],
    key: "virality",
    tag: "div",
  };
};
/** What a visitor reads after the answers have left. */
export const thanksView = (
  { formId, instanceId }: { formId: string; instanceId: string },
  html: string
): View => ({
  attributes: {
    class: `submitted-message hs-main-font-element hs-form-${formId} hs-form-${formId}_${instanceId}`,
    "data-instance-id": instanceId,
  },
  html,
  key: "thanks",
  tag: "div",
});
/** Answers of the server arrive in a hidden frame, which keeps the page. */
export const answerView = (name: string): View => ({
  attributes: { name, style: "display: none;" },
  key: "answer",
  tag: "iframe",
});
export const unpublishedView = (texts: FormTexts): View => ({
  attributes: {
    "aria-live": "polite",
    class: "unpublish-content",
    role: "alert",
  },
  children: [
    {
      children: [{ children: [texts.text("unpublishedMessage")], tag: "b" }],
      tag: "p",
    },
  ],
  key: "unpublished",
  tag: "div",
});
