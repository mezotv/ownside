import { later } from "@ownside/core/client";
import { fieldsOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { isForm } from "./form-page.js";
import { addressIn } from "./identity.js";
import type { IdentityAttributes } from "./types.js";

/** Send the address in a form that the visitor submits. */
export const observeSubmittedEmails = (
  signal: AbortSignal,
  scope: Element,
  send: (email: string) => void
) => {
  scope.addEventListener(
    "submit",
    ({ target }) => {
      if (!isForm(target)) {
        return;
      }
      for (const field of target.querySelectorAll("input")) {
        const email = addressIn(field);
        if (email) {
          send(email);
        }
      }
    },
    { capture: true, signal }
  );
};

export interface ShopHost {
  BOLD?: Fields;
  Shopify?: Fields;
  adroll_accepts_marketing?: Value;
  adroll_email?: string;
  adroll_user_id?: number | string;
}
const names = [
  "BOLD",
  "Shopify",
  "adroll_accepts_marketing",
  "adroll_email",
  "adroll_user_id",
] as const;
const paths = {
  email: [
    "adroll_email",
    "Shopify.checkout.email",
    "Shopify.Checkout.customer.email",
    "BOLD.order.customer.email",
  ],
  marketing: [
    "adroll_accepts_marketing",
    "Shopify.checkout.buyer_accepts_marketing",
  ],
  user: [
    "adroll_user_id",
    "Shopify.checkout.customer_id",
    "Shopify.Checkout.customer.customer_id",
  ],
};
/** Find the first path that exists, even if its value is empty. */
const lookup = (host: Fields, options: string[]): Value => {
  for (const path of options) {
    const parts = path.split(".");
    const last = parts.pop() ?? "";
    let parent = host;
    for (const name of parts) {
      parent = fieldsOf(parent[name]);
    }
    if (Object.hasOwn(parent, last)) {
      return parent[last];
    }
  }
  return undefined;
};

/** Identify the customer of a Shopify checkout, which shares the address with the page. */
export const identifyShopper = (
  signal: AbortSignal,
  host: ShopHost,
  identify: (attributes: IdentityAttributes, source: string) => void
) =>
  later(signal, 500, () => {
    if (!host.Shopify) {
      return;
    }
    const values: Fields = Object.fromEntries(
      names
        .filter((name) => Object.hasOwn(host, name))
        .map((name) => [name, host[name]])
    );
    const email = lookup(values, paths.email);
    const marketing = lookup(values, paths.marketing);
    const user = lookup(values, paths.user);
    if (email && marketing !== undefined) {
      identify(
        {
          source: "shopify",
          ...(user !== undefined && { userId: String(user) }),
          accepts_marketing: marketing,
          email: String(email),
        },
        "sendrolling-shopify"
      );
    }
  });
