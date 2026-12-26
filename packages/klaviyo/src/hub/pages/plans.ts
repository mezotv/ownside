import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf, numberOf, textOf } from "@ownside/core/values";

import { idOf } from "../../forms/data.js";
import { buildCarousel } from "../carousel.js";
import type { Hub, PageContext } from "../context.js";
import type { TextName } from "../english.js";
import {
  box,
  card,
  cardBone,
  heading,
  paragraph,
  picture,
  inline,
} from "../parts.js";

const names = new Map<string, { each: TextName; one: TextName }>([
  [
    "day",
    {
      each: "customerHub.subscriptions.interval.days",
      one: "customerHub.subscriptions.card.daily",
    },
  ],
  [
    "month",
    {
      each: "customerHub.subscriptions.interval.months",
      one: "customerHub.subscriptions.card.monthly",
    },
  ],
  [
    "week",
    {
      each: "customerHub.subscriptions.interval.weeks",
      one: "customerHub.subscriptions.card.weekly",
    },
  ],
]);
export const intervalName = (interval: Value): TextName =>
  names.get(textOf(interval) ?? "")?.each ??
  "customerHub.subscriptions.interval.days";
const states = [
  "cancelled",
  "delayed",
  "expired",
  "failed",
  "paused",
  "skipped",
] as const;
export const planStatus = (status: Value): TextName =>
  `customerHub.subscriptions.status.${states.find((state) => state === status) ?? "active"}`;

export const plansOf = ({ store }: Hub) =>
  listOf(fieldsOf(store.profile.subscriptionInfo).subscriptions).map(fieldsOf);

const howOften = ({ say }: Hub, plan: Fields) => {
  const found = names.get(textOf(plan.billingPolicyInterval) ?? "");
  const count = numberOf(plan.billingPolicyIntervalCount) ?? 0;
  return found && count > 1
    ? say("customerHub.subscriptions.card.everyInterval", {
        count,
        interval: say(found.each),
      })
    : say(found?.one ?? "customerHub.subscriptions.card.generic");
};

/** One subscription. The page with the orders shows less of it. */
export const buildPlanCard = (
  hub: Hub,
  plan: Fields,
  {
    action,
    className,
    isSmall = false,
    place,
  }: {
    /** Stands in for a click on the card. */
    action?: HTMLElement;
    className?: string;
    isSmall?: boolean;
    place: string;
  }
) => {
  const { say } = hub;
  const lines = listOf(plan.subscriptionLines).map(fieldsOf);
  const [first] = lines;
  if (!first) {
    return;
  }
  const id = idOf(plan.subscriptionId);
  const count = say("customerHub.subscriptions.card.itemCount", {
    count: lines.length,
  });
  const isSingle = lines.length === 1;
  const image = textOf(first.imageSrc);
  const title = isSingle ? (textOf(first.productTitle) ?? "") : count;
  const badge = inline("tiny", say(planStatus(plan.status)), {
    className: "k-status",
  });
  const ships =
    plan.status === "active"
      ? heading(
          5,
          say("customerHub.subscriptions.card.shipsDate", {
            date: hub.formatDate(plan.nextBillingDate, {
              day: "numeric",
              month: "long",
            }),
          })
        )
      : undefined;
  const total = lines.reduce((sum, { price }) => sum + (Number(price) || 0), 0);
  const content = isSmall
    ? box(
        "k-pad k-row k-gap-12 k-start",
        image ? picture(image, "", "k-thumb") : undefined,
        box(
          "k-grow",
          box("k-row k-gap-12 k-apart", paragraph("normal", title), badge),
          ships
        )
      )
    : box(
        "k-pad",
        box(
          "k-row k-gap-12 k-apart k-plan-head",
          paragraph("normal", howOften(hub, plan), { className: "k-often" }),
          badge
        ),
        box(
          "k-row k-gap-12 k-start",
          image ? picture(image, "", "k-picture") : undefined,
          box(
            "k-grow",
            paragraph("small", title),
            paragraph("small", hub.formatMoney(total, first.currencyCode)),
            ships
          )
        )
      );
  if (action) {
    return card([content, box("k-pad", action)], { className });
  }
  return card([content], {
    className,
    onClick: () => {
      hub.reporter.track("Customer Hub Clicked View Subscription", {
        Subscription: plan,
        "Subscription ID": id,
        "View Source": place,
      });
      hub.go(`/subscriptions/${id}`);
    },
  });
};

export const inOrder = (first: Fields, second: Fields) =>
  (textOf(first.status) ?? "").localeCompare(textOf(second.status) ?? "") ||
  Date.parse(textOf(first.nextBillingDate) ?? "") -
    Date.parse(textOf(second.nextBillingDate) ?? "");

/** The subscriptions of the customer. */
export const buildPlans = ({ hub, live }: PageContext, place: string) => {
  const { say, store } = hub;
  const profile = store.get("profile");
  return live([profile], (signal) => {
    if (profile.status === "loading") {
      return [cardBone()];
    }
    const plans = plansOf(hub);
    const [first] = plans;
    const isSmall = place === "Orders";
    if (!first) {
      return [];
    }
    if (plans.length === 1 && !isSmall) {
      return [buildPlanCard(hub, first, { place })];
    }
    const { controls, track } = buildCarousel(
      say,
      signal,
      plans
        .toSorted(inOrder)
        .map((plan) =>
          buildPlanCard(hub, plan, { className: "k-order", isSmall, place })
        )
    );
    return [
      box(
        "k-stack k-gap-16 k-slider",
        box(
          "k-section-bar",
          heading(4, say("customerHub.subscriptions.mySubscriptions")),
          plans.length > 1 ? controls : undefined
        ),
        track
      ),
    ];
  });
};
