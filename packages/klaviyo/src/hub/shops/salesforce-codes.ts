import { exposeGlobal } from "@ownside/core/client";
import { readStorage, writeStorage } from "@ownside/core/storage";
import {
  isPresent,
  listOf,
  parseFields,
  parseValue,
  textOf,
} from "@ownside/core/values";

import { salesforceSite } from "../page.js";

const key = () => {
  const site = salesforceSite();
  return `kl-atlas-sfcc-applied-coupons${site ? `:${site}` : ""}`;
};

/** The codes in the cart, which the store does not name reliably. */
export const appliedCodes = {
  read: () =>
    listOf(parseValue(readStorage("sessionStorage", key())))
      .map(textOf)
      .filter(isPresent),
  write(codes: string[]) {
    writeStorage("sessionStorage", key(), JSON.stringify(codes));
  },
};

/** Whether the code is in the cart after this answer. */
const isApplied = (text: string) => {
  const reply = parseFields(text);
  if (!reply) {
    return false;
  }
  const problem = (textOf(reply.errorMessage) ?? "").toLowerCase();
  return (
    reply.error !== true ||
    (problem.includes("already") && /cart|basket/u.test(problem))
  );
};

const isKind = (address: string, name: "AddCoupon" | "RemoveCouponLineItem") =>
  address.includes(`Cart-${name}`);

const learn = (address: string, { responseText, status }: XMLHttpRequest) => {
  if (status < 200 || status >= 300) {
    return false;
  }
  const query = new URL(address, location.origin).searchParams;
  const removed = isKind(address, "RemoveCouponLineItem")
    ? query.get("code")
    : undefined;
  if (removed) {
    appliedCodes.write(appliedCodes.read().filter((code) => code !== removed));
    return true;
  }
  const added = isKind(address, "AddCoupon")
    ? query.get("couponCode")
    : undefined;
  if (added && isApplied(responseText)) {
    appliedCodes.write([...new Set([...appliedCodes.read(), added])]);
    return true;
  }
  return false;
};

/** Notice the coupons that the visitor enters or removes in the cart of the store. */
export const watchCoupons = (signal: AbortSignal, onChange: () => void) => {
  const { prototype } = XMLHttpRequest;
  const { open: before } = prototype;
  const restore = exposeGlobal(
    prototype,
    "open",
    function open(this: XMLHttpRequest, ...args: [string, string | URL]) {
      const address = String(args[1]);
      if (
        !signal.aborted &&
        (isKind(address, "AddCoupon") ||
          isKind(address, "RemoveCouponLineItem"))
      ) {
        this.addEventListener(
          "load",
          () => {
            if (learn(address, this)) {
              onChange();
            }
          },
          { once: true, signal }
        );
      }
      // oxlint-disable-next-line anti-slop/no-reflect-apply -- The method has overloads, and the page can add arguments.
      Reflect.apply(before, this, args);
    }
  );
  signal.addEventListener("abort", restore, { once: true });
};
