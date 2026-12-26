import { later } from "@ownside/core/client";
import {
  fieldsOf,
  isFields,
  listOf,
  parseValue,
  textOf,
} from "@ownside/core/values";

import type { CampaignSettings } from "../campaign-settings.js";
import type { Campaigns } from "../campaigns.js";
import { inDays, inFuture, MINUTE } from "../clock.js";
import type { Site } from "../site.js";
import { decodeText } from "../text.js";
import { createCarrier } from "./carrier.js";
import { find, setStyle, show, within, wrapperOf } from "./dom.js";
import type { TemplateLogs } from "./template-logs.js";

export interface CouponReply {
  campId?: string;
  value: string;
}
interface CouponRequest {
  id: string;
  /** The list that the code comes from. */
  listId?: number | undefined;
  receive?: ((coupon: CouponReply) => void) | undefined;
}

const PLACE = "@COUPONCODE";
const NONE = "No coupons left for now";
const thanks = '[id*="thanks-button"]';
const mostRetries = 3;

const holding = (elements: HTMLElement[], texts: string[]) =>
  elements.filter(({ textContent }) =>
    texts.some((text) => textContent.includes(text))
  );
const hideThanks = () => {
  const button = find(thanks);
  if (button) {
    setStyle(button, { display: "none" }, "important");
  }
};
const labelsOf = (id: string) =>
  holding(within(wrapperOf(id), "span,a"), [PLACE, NONE]);
const boxesOf = (id: string) =>
  holding(within(wrapperOf(id), "div"), [PLACE, PLACE.toLowerCase(), NONE]);

/** Whether a template has a place for a coupon code. */
export const showsCoupon = (id: string) =>
  labelsOf(id).length > 0 || boxesOf(id).length > 0;
/** The list that a template's coupons come from. */
export const listOfCoupons = (id: string) => {
  const list = within(
    wrapperOf(id),
    ".ins-element-copy-to-clipboard-button"
  ).at(0)?.dataset.insCLI;
  return list ? Number(list) : undefined;
};
const place = (id: string, text: string) => {
  const labels = labelsOf(id);
  const box = boxesOf(id).at(-1);
  if (labels.length > 0) {
    for (const label of labels) {
      label.textContent = text;
    }
    return true;
  }
  if (box && holding(within(document.body, "span"), [text]).length === 0) {
    box.textContent = text;
    return true;
  }
  return false;
};

const nameOf = (id: string) => `sp-info-c-${id}`;

const expiryOf = (campaign: CampaignSettings | undefined) =>
  campaign?.sbre ? inFuture(30 * MINUTE) : inDays(campaign?.ct || 1);

/** Ask Insider for coupon codes and show them in templates. */
export const createCoupons = (
  site: Site,
  { campaigns, logs }: { campaigns: Campaigns; logs: TemplateLogs }
) => {
  const { settings: account, signal, store, visitor } = site;
  const partner = account.partner.pName;
  const carrier = createCarrier(site);
  let retries = 0;

  const accept = ({ id, receive }: CouponRequest, value: string) => {
    if (value === "LIMIT REACHED") {
      hideThanks();
    } else if (value === "") {
      if (place(id, NONE)) {
        hideThanks();
      }
      return;
    } else {
      place(id, value);
      const button = find(thanks);
      if (button) {
        show(button);
      }
    }
    logs.coupon(id, value);
    store.set(nameOf(id), value, { expires: expiryOf(campaigns.get(id)) });
    receive?.({ campId: id, value });
  };
  const load = (
    coupon: CouponRequest,
    expires: number,
    key: string | undefined
  ) => {
    carrier.post(
      "v2/coupon/info",
      {
        campaign_id: coupon.id,
        et: expires,
        list_id: coupon.listId,
        partner,
        user_id: visitor.id,
      },
      ({ ok, text }) => {
        if (ok) {
          retries = 0;
          accept(coupon, textOf(fieldsOf(parseValue(text)).value) ?? "");
          return;
        }
        if (retries < mostRetries) {
          later(signal, 100, () => load(coupon, expires, key));
        }
        retries += 1;
      },
      { "x-ins-auth-key": String(key) }
    );
  };
  const authorize = (coupon: CouponRequest) => {
    const expires = expiryOf(campaigns.get(coupon.id));
    const known = listOf(
      parseValue(decodeText(textOf(store.get("ins-z")) ?? ""))
    )
      .filter((entry) => isFields(entry))
      .find((entry) => entry.c === coupon.id);
    if (known?.t) {
      load(coupon, Number(known.et), String(known.t));
      return;
    }
    carrier.post(
      "y/v2/z",
      {
        campaigns: [{ et: expires, id: coupon.id }],
        partner,
        user_id: visitor.id,
      },
      ({ ok, text }) => {
        if (ok) {
          const [first] = listOf(parseValue(text));
          load(coupon, expires, textOf(fieldsOf(first).t));
        }
      }
    );
  };
  return {
    /** Whether the campaign already gave the visitor a code. */
    has: (id: string) => Boolean(store.get(nameOf(id))),
    /** Get a new code, or the one that the visitor already has. */
    request(coupon: CouponRequest) {
      const known = textOf(store.get(nameOf(coupon.id)));
      if (known) {
        coupon.receive?.({ value: known });
      } else {
        authorize(coupon);
      }
      return known;
    },
    stored: (id: string) => textOf(store.get(nameOf(id))),
  };
};
export type Coupons = ReturnType<typeof createCoupons>;
