import { fieldsOf, parseValue } from "@ownside/core/values";

import { NAMES } from "../names.js";
import type { Site } from "../site.js";
import type { Carrier } from "./carrier.js";

const mobileMessaging = 76;
const welcome = 3;

interface Contact {
  language: string;
  phoneNumber: string;
  userId: string;
}
export const pairOf = (name: string, value: string): [string, string] => [
  name,
  value,
];
/** Describe a visitor with a phone number to the messaging service. */
export const contactPairs = (
  partner: string,
  { language, phoneNumber, userId }: Contact
) => [
  pairOf("partnerName", partner),
  pairOf("userId", userId),
  pairOf("phoneNumber", phoneNumber),
  pairOf("language", language),
];

/** Ask Insider to send the account's welcome messages to a new phone number. */
export const sendWelcome = (
  { settings, store }: Site,
  carrier: Carrier,
  person: Contact,
  finished: () => void
) => {
  const contact = contactPairs(settings.partner.pName, person);
  const isCandidate = (id: string) =>
    Object.values(fieldsOf(store.get("ins-variationCandidate")))
      .map(String)
      .includes(id);
  const attributes = () => ({
    ...fieldsOf(store.get(NAMES.defaultAttributes)),
    ...Object.fromEntries(
      Object.entries(fieldsOf(store.get(NAMES.customAttributes))).map(
        ([name, value]) => [name.startsWith("c_") ? name : `c_${name}`, value]
      )
    ),
  });
  carrier.post(
    "v1/gonzales/user/check-sms-opt-in-status",
    contact,
    ({ ok, text }) => {
      if (!ok) {
        return;
      }
      if (!fieldsOf(fieldsOf(parseValue(text)).data).isOptedIn) {
        const messages = settings.campaigns.messagingSuite.filter(
          ({ campaignTypeId, id, it, lang, pt }) =>
            pt === mobileMessaging &&
            campaignTypeId === welcome &&
            (lang.includes("all_ALL") || lang.includes(person.language)) &&
            (!it || isCandidate(id))
        );
        for (const { id } of messages) {
          carrier.post("v1/gonzales/mobile-messaging/welcome/message/set", [
            ...contact,
            pairOf("campaignId", id),
            pairOf("userAttributes", JSON.stringify(attributes())),
          ]);
        }
      }
      finished();
    }
  );
};
