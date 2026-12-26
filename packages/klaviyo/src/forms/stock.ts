import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { textOf } from "@ownside/core/values";

import { jsonHeaders, origin } from "../api.js";
import type { ConsentTypes } from "./consents.js";
import { detectPlatform, readVariant } from "./product.js";
import type { Stock } from "./rules.js";

const pause = 50;

/** Follow whether the product of the page is sold out, also while the page changes. */
export const watchStock = (
  signal: AbortSignal,
  listener: (stock: Stock) => void
) => {
  if (detectPlatform() === "custom") {
    return;
  }
  const check = async () => {
    const variant = await readVariant(signal);
    if (!signal.aborted) {
      listener({
        isSoldOut: variant?.isSoldOut === true,
        tags: variant?.tags,
      });
    }
  };
  let cancel: (() => void) | undefined;
  const observer = new MutationObserver(() => {
    cancel?.();
    cancel = later(signal, pause, () => {
      void check();
    });
  });
  void check();
  observer.observe(document.body, { childList: true, subtree: true });
  signal.addEventListener("abort", () => observer.disconnect(), {
    once: true,
  });
};

/** Ask Klaviyo to write once the product is back. A page without a product sends nothing. */
export const subscribeToStock = async (
  signal: AbortSignal,
  company: string,
  answers: Fields,
  types: ConsentTypes
) => {
  const variant = await readVariant(signal);
  if (!variant || signal.aborted) {
    return;
  }
  const email = textOf(answers.$email);
  const phone = textOf(answers.$phone_number);
  const channels = [
    ...(email ? ["EMAIL"] : []),
    ...(phone && types.sms ? ["SMS"] : []),
    ...(phone && types.whatsapp ? ["WHATSAPP"] : []),
  ];
  try {
    await fetch(
      `${origin}client/back-in-stock-subscriptions/?company_id=${company}&revamp=true`,
      {
        body: JSON.stringify({
          data: {
            attributes: {
              channels,
              profile: {
                data: {
                  attributes: { email, phone_number: phone },
                  type: "profile",
                },
              },
            },
            relationships: {
              variant: {
                data: {
                  id: `$${detectPlatform()}:::$default:::${variant.id}`,
                  type: "catalog-variant",
                },
              },
            },
            type: "back-in-stock-subscription",
          },
        }),
        headers: {
          ...jsonHeaders("2025-04-15"),
          "Access-Control-Allow-Headers": "*",
        },
        keepalive: true,
        method: "POST",
        signal,
      }
    );
  } catch {
    // The original ignores a failure as well, because the form already continued.
  }
};
