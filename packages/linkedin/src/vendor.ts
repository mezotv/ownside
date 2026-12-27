import { isFields } from "@ownside/core/values";
import type { StandardName } from "@ownside/events";
import { openUnclaimed } from "@ownside/events/accounts";
import {
  defineVendor,
  expectConfig,
  isStandard,
  skip,
} from "@ownside/events/vendor";

import { createLinkedIn } from "./index.js";
import type { Conversion } from "./protocol.js";

export interface LinkedInVendorOptions {
  partnerId: string;
  /** The conversion ID of each standard event that LinkedIn should count. */
  conversions: Readonly<Partial<Record<StandardName, number | undefined>>>;
}
interface LinkedInCommand {
  event: "conversion";
  payload: Omit<Conversion, "eventId">;
}
interface Details {
  value?: number | undefined;
  currency?: string | undefined;
  order_id?: string;
}

const isConversion = (name: string, id: number | undefined) =>
  id === undefined ||
  (isStandard(name) && Number.isInteger(id) && Number(id) > 0);
const problemOf = ({ conversions, partnerId }: LinkedInVendorOptions) => {
  const wrong = isFields(conversions)
    ? Object.entries(conversions).find(([name, id]) => !isConversion(name, id))
    : undefined;
  return (
    expectConfig(
      /^\d+$/u.test(partnerId),
      "partnerId",
      "LinkedIn needs a numeric partnerId."
    ) ??
    expectConfig(
      isFields(conversions),
      "conversions",
      "LinkedIn needs conversions, for example { purchase: 42 }."
    ) ??
    expectConfig(
      !wrong,
      `conversions.${wrong?.[0]}`,
      "Expected a standard event with a positive conversion ID."
    )
  );
};

/**
 * Send conversions to LinkedIn. Its own automatic capture stays off. LinkedIn
 * takes no custom events.
 */
export const linkedin = (options: LinkedInVendorOptions) => {
  const { conversions, partnerId } = options;
  const open = (consent: boolean) =>
    openUnclaimed(() =>
      createLinkedIn({ consent, keepalive: true, partnerId })
    );
  const convert = (
    name: StandardName,
    { currency, order_id: orderId, value }: Details = {}
  ) => {
    const conversionId = conversions[name];
    if (conversionId === undefined) {
      return skip("not_configured");
    }
    return {
      event: "conversion" as const,
      payload: {
        conversionId,
        ...(currency !== undefined && { conversionCurrency: currency }),
        // The client leaves out a numeric zero, so pass text.
        ...(value !== undefined && { conversionValue: String(value) }),
        ...(orderId !== undefined && { orderId }),
      },
    };
  };
  return defineVendor<LinkedInCommand, "linkedin", "marketing">({
    account: `linkedin:${partnerId}`,
    forget() {
      const tag = open(false);
      tag.setConsent(false);
      tag.dispose();
    },
    map: {
      add_to_cart: (data) => convert("add_to_cart", data),
      begin_checkout: (data) => convert("begin_checkout", data),
      generate_lead: (data) => convert("generate_lead", data),
      purchase: (data) => convert("purchase", data),
      sign_up: () => convert("sign_up"),
    },
    name: "linkedin",
    problem: problemOf(options),
    purpose: "marketing",
    start() {
      const tag = open(true);
      return {
        dispose: tag.dispose,
        page(reason) {
          if (reason === "restore") {
            return false;
          }
          tag.pageView();
          return true;
        },
        refuse: () => tag.setConsent(false),
        send: ({ payload }, eventId) => tag.conversion({ ...payload, eventId }),
      };
    },
  });
};
