import { fieldsOf, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { inDays } from "./clock.js";
import { debug, LEVEL } from "./debug.js";
import { EVENTS } from "./events.js";
import { NAMES } from "./names.js";
import type { Site } from "./site.js";
import { hashText } from "./text.js";
import {
  birthdayOf,
  isRightType,
  isUsable,
  isValidAttribute,
  readAttribute,
} from "./user-data.js";

const asList = (value: Value) => (Array.isArray(value) ? value : [value]);
/** The profile fields in the order in which Insider sends them. */
const profile = (user: Fields): [string, Value][] => [
  ["name", user.name],
  ["surname", user.surname],
  ["age", user.age],
  ["birthday", birthdayOf(user.birthday)],
  ["email", user.email],
  ["email_optin", user.email_optin],
  ["email_pixel_tracking_optin", user.email_pixel_tracking_optin],
  ["email_sha256", user.email_sha256],
  ["gdpr_optin", user.gdpr_optin],
  ["gender", user.gender],
  ["city", user.city],
  ["language", user.language],
  ["country", user.country],
  ["phone_number", user.phone_number],
  ["sms_optin", user.sms_optin],
  ["customer_id", user.user_id],
  ["username", user.username],
  ["facebook_id", user.facebook_id],
  ["list_id", asList(user.list_id)],
  ["custom_segment_id", asList(user.static_segment_id)],
  ["whatsapp_optin", user.whatsapp_optin],
  [
    "ephemeral",
    {
      action_category: "internal",
      action_origin: "io",
      action_owner: "user-based",
    },
  ],
  ["uuid", user.uuid],
  ["transaction_count", user.transaction_count],
  ["has_transacted", user.has_transacted],
  ["returning", user.returning],
  ["object_attributes", user.object_attributes],
];

/** Drop placeholder texts, which shops often send by accident. */
const usable = (values: Fields): Fields =>
  Object.fromEntries(
    Object.entries(values).filter(([name, value]) => {
      const kept = name.replaceAll(/\s/gu, "") !== "" && isUsable(value);
      if (!kept) {
        debug(
          "Hit Api - user event: Wrong match for %s.  No addition to payload done.",
          LEVEL.debug,
          `${name}-${String(value)}`
        );
      }
      return kept;
    })
  );

/** Read the attributes that the account defines. Only changes are sent. */
const changedAttributes = ({
  bus,
  reporter,
  settings,
  shop,
  store,
}: Site): Fields => {
  const definitions = settings.predictive.customUserAttributes;
  if (definitions.length === 0) {
    return {};
  }
  const known = shop.customAttributes;
  const changed: Fields = {};
  for (const definition of definitions) {
    const { attributeName, attributeType } = definition;
    const name = attributeName.toLowerCase();
    const type = attributeType.toLowerCase();
    const value = readAttribute(definition, reporter.report);
    if (!isRightType(type, value)) {
      debug(
        'Wrong attribute type for "%s" in Custom User Attribute.',
        LEVEL.debug,
        name
      );
    } else if (
      hashText(encodeURIComponent(String(known[name]))) !==
        hashText(encodeURIComponent(String(value))) &&
      isUsable(value) &&
      isValidAttribute(type, value)
    ) {
      bus.dispatch("hit:customAttributes:beforeAssign", {
        name,
        newValue: value,
        oldValue: known[name],
      });
      known[name] = value;
      changed[name] = value;
    }
  }
  store.set(NAMES.customAttributes, known, { expires: inDays(365) });
  bus.dispatch("hit:customAttributes:update");
  return changed;
};

/** Describe the visitor. The key order is part of the duplicate check. */
export const describeUser = (
  site: Site,
  user: Fields,
  ids: { lead: Value; user: string },
  legacy?: Fields
): Fields => {
  const hasUser = Object.keys(user).length > 0;
  const custom: Fields = {
    ...site.memory.additionalAttributes,
    ...(hasUser &&
      legacy &&
      site.data.current()?.user && { spApiUserData: legacy }),
    ...(hasUser && fieldsOf(user.custom)),
    ...changedAttributes(site),
  };
  const event = usable(
    Object.fromEntries([
      ["version", "1.0"],
      ["partner_name", site.settings.partner.pName],
      ["user_id", hasUser ? ids.user : ids.lead || ids.user],
      ["event", "user"],
      ["custom_attributes", usable(custom)],
      ["locale", site.rules("getLocale")],
      ...(hasUser ? profile(user) : []),
    ])
  );
  site.bus.dispatch(EVENTS.userEvent);
  return event;
};

/** Whether Insider can reach this visitor through any channel. */
export const isContact = (event: Fields, pushToken: Value, unifiedBy: Value) =>
  isText(event.email) ||
  [
    event.sms_optin,
    event.email_optin,
    event.gdpr_optin,
    event.whatsapp_optin,
    pushToken,
  ].some(Boolean) ||
  (Array.isArray(unifiedBy) && unifiedBy.length > 0);
