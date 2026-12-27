import type { Cart, Currency } from "@ownside/events";
import { openUnclaimed } from "@ownside/events/accounts";
import { defineVendor, expectConfig } from "@ownside/events/vendor";

import { createOpenAIPixel } from "./index.js";

interface Contents {
  type: "contents";
  amount: number;
  currency: string;
  contents: { id: string; quantity: number }[];
}
type Action =
  | { type: "customer_action" }
  | { type: "customer_action"; amount: number; currency: string };
type OpenAICommand =
  | {
      event: "items_added" | "checkout_started" | "order_created";
      payload: Contents;
    }
  | { event: "lead_created" | "registration_completed"; payload: Action };

/** Currencies whose minor unit is not a hundredth. */
const digits: Partial<Record<Currency, number>> = {
  BHD: 3,
  BIF: 0,
  CLP: 0,
  DJF: 0,
  GNF: 0,
  IQD: 3,
  ISK: 0,
  JOD: 3,
  JPY: 0,
  KMF: 0,
  KRW: 0,
  KWD: 3,
  LYD: 3,
  OMR: 3,
  PYG: 0,
  RWF: 0,
  TND: 3,
  UGX: 0,
  VND: 0,
  VUV: 0,
  XAF: 0,
  XOF: 0,
  XPF: 0,
};
/** Move the decimal point in the text, because a multiplication makes 1.005 smaller. */
export const minorUnits = (value: number, currency: Currency) => {
  const [number, exponent = "0"] = String(value).split("e");
  const places = Number(exponent) + (digits[currency] ?? 2);
  return Math.round(Number(`${number}e${places}`));
};

const contents = ({ currency, items, value }: Cart): Contents => ({
  amount: minorUnits(value, currency),
  contents: items.map(({ id, quantity = 1 }) => ({ id, quantity })),
  currency,
  type: "contents",
});

/** Send events to a ChatGPT Ads pixel. It takes no custom events. */
export const openai = ({ pixelId }: { pixelId: string }) => {
  // An explicit grant replaces a refusal that an earlier visit stored.
  const open = (consent: boolean) =>
    openUnclaimed(() => createOpenAIPixel({ consent, pixelId }));
  return defineVendor<OpenAICommand, "openai", "marketing">({
    account: `openai:${pixelId}`,
    forget() {
      const pixel = open(false);
      pixel.consent(false);
      pixel.dispose();
    },
    map: {
      add_to_cart: (data) => ({
        event: "items_added",
        payload: contents(data),
      }),
      begin_checkout: (data) => ({
        event: "checkout_started",
        payload: contents(data),
      }),
      generate_lead: ({ currency, value }) => ({
        event: "lead_created",
        payload:
          currency === undefined
            ? { type: "customer_action" }
            : {
                amount: minorUnits(value, currency),
                currency,
                type: "customer_action",
              },
      }),
      purchase: (data) => ({ event: "order_created", payload: contents(data) }),
      sign_up: () => ({
        event: "registration_completed",
        payload: { type: "customer_action" },
      }),
    },
    name: "openai",
    problem: expectConfig(
      pixelId?.trim().length > 0,
      "pixelId",
      "OpenAI needs a pixelId."
    ),
    purpose: "marketing",
    start() {
      const pixel = open(true);
      return {
        dispose: pixel.dispose,
        page(reason) {
          if (reason === "restore") {
            return false;
          }
          pixel.pageView();
          return true;
        },
        refuse: () => pixel.consent(false),
        send(command, id) {
          const options = { event_id: id };
          if (command.payload.type === "contents") {
            // SAFETY: Only the events with contents have this payload.
            const event = command.event as "order_created";
            pixel.measure(event, command.payload, options);
            return;
          }
          // SAFETY: Only the customer actions have this payload.
          const event = command.event as "lead_created";
          pixel.measure(event, command.payload, options);
        },
      };
    },
  });
};
