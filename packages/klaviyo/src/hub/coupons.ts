import type { Fields } from "@ownside/core/values";
import { fieldsOf, listOf, textOf } from "@ownside/core/values";

import type { Hub } from "./context.js";
import { drawIcon } from "./icons.js";
import type { Coupons } from "./loyalty.js";
import { picture } from "./parts.js";

const kinds = ["active", "expired", "used"] as const;

/** The coupons of the visitor, with the ones that they bought with points. */
export const couponQueries = ({ loyalty, store }: Hub) => [
  ...new Set([store.get("coupons"), ...loyalty.couponQueries]),
];
export const readCoupons = ({ loyalty, session, settings, store }: Hub) => {
  const query = store.get("coupons");
  const reply = fieldsOf(query.data);
  const texts = fieldsOf(settings.localized.staticCoupon);
  const bought = loyalty.coupons;
  const lists: Coupons = { active: [], expired: [], used: [] };
  for (const kind of kinds) {
    const known = session.standing === "guest" ? [] : listOf(reply[kind]);
    lists[kind] = [
      ...known.map(fieldsOf).map((coupon) => ({
        ...coupon,
        description:
          textOf(fieldsOf(texts[textOf(coupon.code) ?? ""]).description) ??
          coupon.description,
      })),
      ...bought[kind],
    ];
  }
  return {
    ...lists,
    isBroken: query.status === "error",
    isLoading:
      session.standing !== "guest" &&
      (query.status === "loading" || loyalty.couponsAreLoading),
  };
};

export const couponFacts = ({ code, id, name }: Fields) => ({
  "Coupon Code": code,
  "Coupon ID": id,
  "Coupon Name": name,
});

export const couponTitle = (
  { formatMoney, say, shop }: Hub,
  { discountAmount, discountType, name }: Fields
) => {
  if (textOf(name)) {
    return textOf(name);
  }
  switch (discountType) {
    case "FREE_SHIPPING": {
      return say("customerHub.coupons.type.freeShipping");
    }
    case "PERCENT_OFF": {
      return say("customerHub.coupons.type.percentOff_rpgDR", {
        percent: discountAmount,
      });
    }
    case "VALUE_OFF": {
      return say("customerHub.coupons.type.valueOff_jR764", {
        value: formatMoney(discountAmount, shop.currency),
      });
    }
    case "BXGY": {
      return say("customerHub.coupons.type.bxgy_K2mWd");
    }
    default: {
      break;
    }
  }
};

const icons = new Map([
  ["FREE_SHIPPING", "truck"],
  ["PERCENT_OFF", "coupon"],
] as const);
export const couponIcon = ({ discountType, imgUrl }: Fields) => {
  const image = textOf(imgUrl);
  const [, name = "gift"] =
    [...icons].find(([kind]) => kind === discountType) ?? [];
  return image ? picture(image, "", "k-icon-image") : drawIcon(name, 24);
};
