import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, textOf } from "@ownside/core/values";

import type { Block } from "./data.js";

export type Channel = "sms" | "whatsapp";
/** Klaviyo's names for what a phone number agrees to. */
export type ConsentTypes = Partial<Record<Channel, string>>;
type Purpose = "marketing" | "transactional";
export type Agreement = Partial<Record<Purpose, { consent: string }>>;

/** The button that agrees to marketing after a phone number was sent. */
export const promotion = "SMS_PROMOTIONAL_OPT_IN";
const channels: readonly Channel[] = ["sms", "whatsapp"];

export const isPhone = ({ type }: Block) => type === "PHONE_NUMBER";

/** Read what the author of the form chose for its phone number. */
export const consentTypesOf = (block: Block | undefined): ConsentTypes => {
  const { channelSettings, smsConsentType } = block?.data ?? {};
  const settings = fieldsOf(channelSettings);
  const sms = textOf(
    channelSettings ? fieldsOf(settings.sms).consentType : smsConsentType
  );
  const whatsapp = textOf(fieldsOf(settings.whatsApp).consentType);
  if (sms === "PHONE_NUMBER_ONLY") {
    return {};
  }
  return { ...(sms && { sms }), ...(whatsapp && { whatsapp }) };
};
export const hasChannel = (types: ConsentTypes) =>
  channels.some((channel) => types[channel]);

const purposesOf = (
  type: string,
  answer: Value,
  isPromotion: boolean
): readonly Purpose[] => {
  switch (type) {
    case "PROMOTIONAL_ONLY": {
      return answer === "false" ? [] : ["marketing"];
    }
    case "TRANSACTIONAL_ONLY": {
      return ["transactional"];
    }
    case "SINGLE_STEP_TRANSACTIONAL_PROMOTIONAL": {
      return answer === "true"
        ? ["transactional", "marketing"]
        : ["transactional"];
    }
    case "MULTI_STEP_TRANSACTIONAL_PROMOTIONAL": {
      return isPromotion ? ["marketing"] : ["transactional"];
    }
    default: {
      return [];
    }
  }
};
export const agree = (purposes: readonly Purpose[]): Agreement =>
  Object.fromEntries(
    purposes.map((purpose) => [purpose, { consent: "SUBSCRIBED" }])
  );

/** The consents that a submission gives for a phone number. */
export const describePhoneConsents = (
  types: ConsentTypes,
  answers: Fields,
  isPromotion: boolean
) => {
  const consents: Partial<Record<Channel, Agreement>> = {};
  for (const channel of channels) {
    const purposes = purposesOf(
      types[channel] ?? "",
      answers[`opt_in_promotional_${channel}`],
      isPromotion
    );
    if (purposes.length > 0) {
      consents[channel] = agree(purposes);
    }
  }
  return consents;
};
