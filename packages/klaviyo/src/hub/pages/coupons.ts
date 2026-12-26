import type { Fields } from "@ownside/core/values";
import { fieldsOf, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import { sanitizeHtml } from "@ownside/widget/rich-text";

import { actionCard, arrow, copyCard, pageLabel, ticket } from "../cards.js";
import { cartOf } from "../cart.js";
import type { Hub, PageContext } from "../context.js";
import {
  couponFacts,
  couponIcon,
  couponQueries,
  couponTitle,
  readCoupons,
} from "../coupons.js";
import { drawIcon } from "../icons.js";
import { live as liveIn } from "../live.js";
import {
  bone,
  box,
  button,
  heading,
  list,
  paragraph,
  picture,
} from "../parts.js";
import { quietly } from "../quietly.js";
import { usesCode } from "../shops/shopify.js";
import { holding } from "./kit.js";

/** Leads to the coupons when the visitor has some. */
export const buildCouponCard = ({ hub, live }: PageContext, icon?: string) =>
  live(couponQueries(hub), () => {
    const { reporter, say } = hub;
    const { active } = readCoupons(hub);
    return active.length === 0
      ? []
      : [
          actionCard({
            after: arrow(),
            before: icon
              ? picture(icon, "", "k-reward-large")
              : drawIcon("coupon", 40),
            className: "k-dashed",
            onClick: () => {
              reporter.track("Customer Hub Clicked Coupons", {});
              hub.go("/coupons");
            },
            text: say("customerHub.coupons.seeOffer"),
            title: say("customerHub.coupons.available_NhvfO", {
              count: active.length,
            }),
          }),
        ];
  });

const codeOf = ({ code }: Fields) => textOf(code) ?? "";
/** The store tells which codes work for the cart as it is. */
const checkOf = ({ shop, store }: Hub, codes: string[]) =>
  store.keyed(`codes ${codes.join(",")}`, async () => {
    const found =
      codes.length > 0
        ? await shop.checkCodes(codes)
        : new Map<string, boolean>();
    return Object.fromEntries(found);
  });
const answersOf = (query: ReturnType<typeof checkOf>) => fieldsOf(query.data);

const waiting = () =>
  box(
    "k-pad-page k-stack k-gap-16",
    bone(24, "50%"),
    ...Array.from({ length: 3 }, () => bone(48))
  );

const buildRows = (
  hub: Hub,
  title: string,
  coupons: Fields[],
  isAvailable: boolean
) => {
  const { reporter, say } = hub;
  if (coupons.length === 0) {
    return;
  }
  return box(
    "k-coupons",
    heading(4, title),
    list(
      coupons.map((coupon) => {
        const end = textOf(coupon.expiresAt);
        return element(
          "li",
          { class: "kl-hub-list-item k-plain-item" },
          couponIcon(coupon),
          box(
            "k-grow",
            paragraph("large", couponTitle(hub, coupon) ?? ""),
            isAvailable && end
              ? paragraph(
                  "small",
                  say("customerHub.coupons.willExpireAt", {
                    expiresAt: hub.formatDate(end, { dateStyle: "long" }),
                  })
                )
              : undefined
          ),
          isAvailable
            ? button(say("customerHub.coupons.view"), {
                onClick: () => {
                  reporter.track(
                    "Customer Hub Clicked Coupon",
                    couponFacts(coupon)
                  );
                  hub.go(`/coupons/${encodeURIComponent(codeOf(coupon))}`);
                },
                variant: "secondary",
              })
            : undefined
        );
      })
    )
  );
};

export const buildCoupons = ({ hub, live, setTitle }: PageContext) => {
  const { say } = hub;
  setTitle(say("customerHub.coupons.couponsTitle_zUQLq"));
  return live(couponQueries(hub), () => {
    const { active, isBroken, isLoading, used } = readCoupons(hub);
    if (isLoading) {
      return [waiting()];
    }
    const check = checkOf(hub, active.map(codeOf));
    return [
      live([check], () => {
        if (check.status === "loading") {
          return [waiting()];
        }
        if (isBroken) {
          return [pageLabel(say("customerHub.coupons.error_vs7Kp"))];
        }
        if (active.length === 0 && used.length === 0) {
          return [pageLabel(say("customerHub.coupons.empty_krnRY"))];
        }
        const answers = answersOf(check);
        const usable = active.filter((coupon) => codeOf(coupon) in answers);
        return [
          active.length > 0 && usable.length === 0
            ? box(
                "k-pad-page",
                heading(4, say("customerHub.coupons.activeCoupons_BujZ8")),
                paragraph(
                  "small",
                  say("customerHub.coupons.noApplicableCoupons_44MlZ")
                )
              )
            : undefined,
          buildRows(
            hub,
            say("customerHub.coupons.activeCoupons_BujZ8"),
            usable,
            true
          ),
          buildRows(hub, say("customerHub.coupons.recentlyUsed"), used, false),
        ];
      }),
    ];
  });
};

/** What became of a coupon that the store did not take. */
const findList = async (hub: Hub, code: string) => {
  await Promise.all(couponQueries(hub).map((query) => query.refresh()));
  const lists = readCoupons(hub);
  return (["expired", "used", "active"] as const).find((kind) =>
    lists[kind].some((coupon) => codeOf(coupon) === code)
  );
};

const describe = (hub: Hub, { description, purchaseMin }: Fields) => {
  const text = textOf(description);
  if (text) {
    const node = paragraph("tiny", "");
    node.append(sanitizeHtml(text));
    return node;
  }
  return purchaseMin
    ? paragraph(
        "tiny",
        hub.say("customerHub.coupons.purchaseMinMessage", {
          purchaseMin: hub.formatMoney(purchaseMin, hub.shop.currency),
        })
      )
    : undefined;
};

/** One coupon with its code, and a button that puts it into the cart. */
export const buildCouponTicket = (
  hub: Hub,
  signal: AbortSignal,
  coupon: Fields,
  {
    facts = {},
    isUsable,
    onUse,
  }: { facts?: Fields; isUsable: boolean; onUse?: (text: string) => void }
) => {
  const { reporter, say, shop } = hub;
  const code = codeOf(coupon);
  const cart = cartOf(hub);
  const work = async () => {
    const reply = await quietly(shop.applyCode(code));
    if (reply) {
      cart.set(reply);
    }
    const isApplied = reply && usesCode(reply, code);
    if (isApplied) {
      reporter.track("Customer Hub Coupon Applied", {
        ...couponFacts(coupon),
        "Coupon Description": coupon.description,
        ...facts,
        Coupon: coupon,
      });
      hub.toast(say("customerHub.coupons.toast.applicationSuccessful_xcg2n"), {
        icon: "good",
      });
      return;
    }
    const kind =
      isApplied === undefined ? undefined : await findList(hub, code);
    if (kind === "expired" || kind === "used") {
      hub.toast(
        say(
          kind === "used"
            ? "customerHub.coupons.toast.couponUsed_AKEUQ"
            : "customerHub.coupons.toast.couponExpired_I5Fdw"
        ),
        { icon: "bad" }
      );
      hub.go("/coupons");
      return;
    }
    hub.toast(say("customerHub.coupons.toast.applicationFailed_AuWBi"), {
      icon: "bad",
    });
  };
  const apply = button(say("customerHub.coupons.actions.applyCoupon_7bkXF"), {
    isFull: true,
    onClick: () => {
      onUse?.(textOf(coupon.name) ?? code);
      void holding(apply, signal, work);
    },
  });
  const words = apply.querySelector("span:not(.kl-hub-icon)");
  const showState = () => {
    if (cart.data && usesCode(cart.data, code)) {
      if (words) {
        words.textContent = say("customerHub.coupons.actions.applied");
      }
      apply.toggleAttribute("disabled", true);
    }
  };
  if (isUsable) {
    cart.use(signal, showState);
    showState();
  }
  const end = textOf(coupon.expiresAt);
  return ticket({
    action: isUsable ? apply : undefined,
    content: copyCard(
      code,
      say("customerHub.coupons.copyToClipboard"),
      () => {
        hub.toast(say("customerHub.coupons.toast.copiedToClipboard_ayEMo"));
        reporter.track("Customer Hub Coupon Copied", {
          ...couponFacts(coupon),
          ...facts,
        });
        onUse?.(code);
      },
      () => hub.toast(say("customerHub.coupons.toast.cannotCopy"))
    ),
    end: end
      ? say("customerHub.coupons.validUntil", {
          expiresAt: hub.formatDate(end, { dateStyle: "long" }),
        })
      : undefined,
    icon: couponIcon(coupon),
    name: couponTitle(hub, coupon),
    terms: describe(hub, coupon),
  });
};

/** A coupon that the chat offers. Only one that fits the cart has a button. */
export const buildChatCoupon = (
  hub: Hub,
  signal: AbortSignal,
  coupon: Fields,
  facts: Fields,
  onUse: (text: string) => void
) => {
  const code = codeOf(coupon);
  const check = checkOf(hub, [code]);
  void hub.store.get("coupons").load();
  return liveIn(signal, [check], (own) => [
    buildCouponTicket(hub, own, coupon, {
      facts,
      isUsable: answersOf(check)[code] === true,
      onUse,
    }),
  ]);
};

export const buildCoupon = ({ hub, live, parts: [code = ""] }: PageContext) => {
  const { say } = hub;
  const check = checkOf(hub, [code]);
  return live([...couponQueries(hub), check], (signal) => {
    const { active, expired, isBroken, isLoading, used } = readCoupons(hub);
    if (isLoading || check.status === "loading") {
      return [box("k-body", bone(280))];
    }
    if (isBroken) {
      return [pageLabel(say("customerHub.coupons.error_vs7Kp"))];
    }
    const coupon = [...active, ...used, ...expired].find(
      (item) => codeOf(item) === code
    );
    return coupon
      ? [
          box(
            "k-body",
            buildCouponTicket(hub, signal, coupon, {
              isUsable: answersOf(check)[code] === true,
            })
          ),
        ]
      : [pageLabel(say("customerHub.coupon.notFound_7YAxe"))];
  });
};
