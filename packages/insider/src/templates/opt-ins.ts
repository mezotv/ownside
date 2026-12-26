import { fieldsOf, parseValue } from "@ownside/core/values";

import { inDays } from "../clock.js";
import { EVENTS } from "../events.js";
import type { Carrier } from "./carrier.js";
import { isVisible, joinText, within } from "./dom.js";
import type { PhoneNumbers } from "./phone.js";
import { CHECKED, isChecked, valueOf } from "./questions.js";
import type { ShownTemplate, TemplateTools } from "./shown-template.js";
import { LEAD_FORM } from "./slides.js";
import type { Slides } from "./slides.js";
import type { Validation } from "./validation.js";
import { contactPairs, pairOf, sendWelcome } from "./welcome-message.js";

const banner = ".ins-responsive-banner-layout-container";

/** How a form asks for consent to messages. */
export const readDisclaimer = (wrapper: HTMLElement) => {
  const box = within(wrapper, banner).at(0);
  const type = box?.getAttribute("consent-type");
  return {
    /** The visitor agrees by sending the form. */
    byText:
      type === "disclaimer" && within(box, ".ins-disclaimer-text").length > 0,
    channels: box?.getAttribute("consent-channel") ?? "",
    /** The visitor checked the box of the disclaimer. */
    isChecked:
      type === "disclaimer-optins" &&
      within(box, `.ins-disclaimer-optin ${CHECKED}`).length > 0,
    tracksPixels: box?.getAttribute("pixel-tracking-consent") === "true",
  };
};

/** Tell Insider about phone numbers that may get messages. */
export const followOptIns = (
  { id, life, wrapper }: ShownTemplate,
  { parts, site }: TemplateTools,
  form: {
    carrier: Carrier;
    phone: PhoneNumbers;
    slides: Slides;
    validation: Validation;
  }
) => {
  const { bus, rules, settings, store, visitor } = site;
  const { carrier, phone, slides, validation } = form;

  const isChosen = (kind: string) => {
    const box = `div[inputtype="${kind}"]`;
    const isInGame =
      within(wrapper, ".ins-active-slide .ins-gamification-button").length > 0;
    return (
      within(wrapper, box).some(
        (element) =>
          isVisible(element) &&
          within(element, "input").some((input) => isChecked(input))
      ) ||
      (isInGame &&
        within(wrapper, `.ins-active-slide ${box} ${CHECKED}`).length > 0)
    );
  };
  const join = () => {
    const field = within(
      wrapper,
      'input[inputtype="phone-input"]:not([id^="ins-dynamic-input"])'
    ).at(0);
    const entered = valueOf(field)?.replaceAll(/[(),\-\s]/gu, "");
    if (
      !field ||
      !entered ||
      slides.productName() !== LEAD_FORM ||
      validation.hasErrors
    ) {
      return;
    }
    const code = joinText(
      within(wrapper, ".ins-dial-code").filter(
        (element) => !element.matches(".ins-phone-input-wrapper .ins-dial-code")
      )
    );
    const phoneNumber = phone.format(
      valueOf(field) ?? "",
      code,
      field.getAttribute("country-code") ?? ""
    );
    const language = rules("getLang") || "";
    const userId = String(parts.leadId() || visitor.id);
    const person = { language, phoneNumber, userId };
    const payload = [
      ...contactPairs(settings.partner.pName, person),
      pairOf("campaignId", id),
    ];
    const { byText, channels, isChecked: isAgreed } = readDisclaimer(wrapper);
    const covers = (channel: string) =>
      (byText || isAgreed) && channels.includes(channel);
    if (isChosen("sms-opt-in") || covers("sms")) {
      sendWelcome(site, carrier, person, () =>
        carrier.postTwice("v1/gonzales/user/opt-in", payload, ({ text }) =>
          store.set("ins-sms", {
            isOptedIn: true,
            phoneNumber: fieldsOf(parseValue(text)).phoneNumber,
          })
        )
      );
    }
    if (isChosen("whatsapp-opt-in") || covers("whatsapp")) {
      carrier.postTwice("v1/mercury/user/opt-in", payload, ({ text }) => {
        store.update(
          "ins-wa",
          {
            isOptedIn: true,
            language,
            phoneNumber: fieldsOf(parseValue(text)).phoneNumber,
            userId,
          },
          inDays(365)
        );
        store.update(`ins-wa-${id}`, { isMessageSent: false }, inDays(1));
      });
    }
  };
  bus.on<string>(life, EVENTS.unification, (campaign) => {
    if (campaign === id) {
      join();
    }
  });
};
