import { fieldsOf, isPresent } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { actionCard, arrow, copyCard, ticket } from "../cards.js";
import type { PageContext } from "../context.js";
import type { Reward } from "../loyalty.js";
import {
  bone,
  box,
  button,
  card,
  chip,
  heading,
  inline,
  list,
  meter,
  paragraph,
  picture,
  plainButton,
} from "../parts.js";
import { buildCouponCard } from "./coupons.js";
import { whileBusy } from "./kit.js";

const waiting = () => bone(24, "75%");

const drawMeter = (
  { hub }: PageContext,
  points: number,
  target: number | undefined
) => {
  if (!target) {
    return;
  }
  const node = meter(
    points / target,
    hub.say("customerHub.loyalty.progressAriaLabel", {
      nextPoints: target,
      pointsBalance: points,
    })
  );
  node.classList.add("kl-hub-progress-bar", "kl-hub-loyalty-meter");
  return node;
};

/** The points of the customer, and how far the next reward is. */
export const buildLoyaltyCard = (context: PageContext) => {
  const { hub, live } = context;
  const { loyalty, reporter, say } = hub;
  return live(loyalty.queries, () => {
    const { customer } = loyalty;
    if (!customer?.isMember) {
      return [];
    }
    loyalty.report();
    const { points, tier } = customer;
    const { best, next } = loyalty.nearest;
    let text = "";
    if (points === 0) {
      text = say("customerHub.loyalty.startEarningRewards");
    } else if (best) {
      text = say("customerHub.loyalty.redeemPointsForReward_k4q8r", {
        points: best.points,
        reward: best.name,
      });
    } else if (next) {
      text = say("customerHub.loyalty.earnPointsForReward_m7n2p", {
        points: next.points - points,
        reward: next.name,
      });
    }
    const bar = drawMeter(context, points, best?.points || next?.points);
    return [
      plainButton(
        [
          box(
            "k-row",
            box(
              "k-row k-gap-4 k-grow",
              heading(
                4,
                say("customerHub.loyalty.meterPointsBalance_w3t9v", { points })
              ),
              arrow()
            ),
            tier ? chip(tier.name) : undefined
          ),
          text ? paragraph("small", text) : undefined,
          loyalty.isLoading ? waiting() : undefined,
          bar ? box("k-meter-row", bar) : undefined,
        ],
        () => {
          reporter.track("Customer Hub Clicked Loyalty Progress Bar", {
            "Best Tier": best?.data ?? {},
            "Best Tier ID": fieldsOf(best?.data.pointsProduct).id || "",
            "Best Tier Name": best?.name || "",
            "Next Tier": next?.data ?? {},
            "Next Tier ID": fieldsOf(next?.data.pointsProduct).id || "",
            "Next Tier Name": next?.name || "",
            "Points Balance": points,
          });
          hub.go("/rewards");
        },
        { className: "k-full k-loyalty" }
      ),
    ];
  });
};

/** The link that brings friends of the customer. */
export const buildReferral = (
  { hub, live }: PageContext,
  className: string
) => {
  const { loyalty, say } = hub;
  return live(loyalty.queries, () => {
    const link = loyalty.customer?.referral;
    return link && loyalty.hasReferrals
      ? [
          card(
            [
              box(
                "k-pad",
                heading(4, say("customerHub.loyalty.referYourFriends")),
                paragraph("small", say("customerHub.loyalty.referralLink"), {
                  className: "k-after",
                }),
                copyCard(
                  link,
                  say("customerHub.loyalty.referralLinkLabel"),
                  () =>
                    hub.toast(
                      say("customerHub.loyalty.toast.copiedToClipboard")
                    ),
                  () =>
                    hub.toast(say("customerHub.loyalty.toast.copyError"), {
                      icon: "bad",
                    })
                )
              ),
            ],
            { className: `kl-hub-referral-card ${className}` }
          ),
        ]
      : [];
  });
};

const drawNext = (context: PageContext, points: number) => {
  const { hub } = context;
  const { loyalty, say } = hub;
  const { next } = loyalty.nearest;
  if (!next) {
    return;
  }
  return card(
    [
      box(
        "k-pad",
        paragraph("small", say("customerHub.loyalty.nextReward")),
        heading(4, next.name),
        points === 0
          ? undefined
          : box(
              "k-next",
              paragraph(
                "small",
                say("customerHub.loyalty.pointsForNextReward", {
                  points,
                  target: next.points,
                })
              ),
              drawMeter(context, points, next.points)
            )
      ),
    ],
    {
      onClick: () => {
        if (loyalty.hasPanel) {
          hub.close();
          loyalty.openPanel(`points_product:${next.id}`);
        } else {
          hub.go(`/rewards/redeem/${next.id}`);
        }
      },
    }
  );
};

const drawRewards = ({ hub }: PageContext, points: number) => {
  const { loyalty, say } = hub;
  const rewards = loyalty.rewards.filter((reward) => reward.points <= points);
  return rewards.length === 0
    ? undefined
    : box(
        "k-coupons k-flat",
        heading(4, say("customerHub.loyalty.redeemYouPoints")),
        list(
          rewards.map((reward) =>
            element(
              "li",
              { class: "kl-hub-list-item k-plain-item" },
              reward.image
                ? picture(loyalty.picture(reward.image), "", "k-reward")
                : undefined,
              box(
                "k-grow",
                paragraph("large", reward.name),
                paragraph(
                  "small",
                  say("customerHub.loyalty.eligibleRewardPoints_b6c1d", {
                    points: reward.points,
                  })
                )
              ),
              button(say("customerHub.loyalty.viewReward"), {
                onClick: () => hub.go(`/rewards/redeem/${reward.id}`),
                variant: "secondary",
              })
            )
          )
        )
      );
};

export const buildRewards = (context: PageContext) => {
  const { hub, live, setTitle } = context;
  const { loyalty, say, session, settings } = hub;
  setTitle(say("customerHub.rewards.title"));
  if (!settings.isPersonal || !loyalty.isEnabled) {
    queueMicrotask(() =>
      settings.isPersonal ? hub.back() : hub.replace("/orders")
    );
    return box("k-contents");
  }
  if (session.standing !== "member") {
    return box("k-contents");
  }
  return live(loyalty.queries, () => {
    const { customer } = loyalty;
    if (loyalty.isLoading) {
      return [waiting()];
    }
    if (!customer) {
      return [];
    }
    const { points, rewards, tier } = customer;
    const isPage = URL.canParse(rewards);
    return [
      box(
        "k-rewards",
        box(
          "k-stack k-gap-20 k-first",
          box(
            "k-stack k-gap-4",
            tier ? box("", chip(tier.name)) : undefined,
            heading(2, say("customerHub.loyalty.pointsCount", { points }))
          ),
          drawNext(context, points),
          buildCouponCard(context, loyalty.couponPicture)
        ),
        box(
          "k-stack k-gap-20",
          drawRewards(context, points),
          loyalty.hasPanel || isPage
            ? actionCard({
                after: arrow(),
                href: rewards || undefined,
                onClick: () => {
                  hub.close();
                  if (!rewards) {
                    loyalty.openPanel("points_activity_rules");
                  }
                },
                title: say("customerHub.loyalty.waysToEarn"),
              })
            : undefined,
          buildReferral(context, "kl-hub-rewards-page__referral-card")
        )
      ),
    ];
  });
};

const drawRedeem = (
  { hub }: PageContext,
  signal: AbortSignal,
  reward: Reward,
  balance: number
) => {
  const { loyalty, say, shop } = hub;
  const { image, isVariable, range, title } = reward;
  let points = range?.least ?? reward.points;
  const label = chip("");
  const words = document.createTextNode("");
  label.replaceChildren(inline("small", [words]));
  const most =
    range && (range.most || Math.floor(balance / range.step) * range.step);
  const slider = range
    ? element("input", {
        class: "kl-hub-input-range",
        max: most,
        min: 0,
        step: range.step,
        type: "range",
        value: points,
      })
    : undefined;
  const redeem = button(say("customerHub.rewards.redeemButton"), {
    disabled: balance < reward.points,
    isFull: true,
  });
  redeem.addEventListener(
    "click",
    whileBusy(signal, async () => {
      try {
        await loyalty.redeem(reward, isVariable ? points : undefined);
      } catch {
        hub.toast(say("customerHub.loyalty.toast.errorPurchasingReward"), {
          icon: "bad",
        });
        return;
      }
      hub.toast(say("customerHub.loyalty.toast.purchasedReward"), {
        icon: "good",
      });
      hub.replace("/coupons/");
    })
  );
  const wording = () => {
    if (range) {
      return say("customerHub.loyalty.rangeLabelPointsForReward_p8x2m", {
        points,
        reward: hub.formatMoney(
          points * (range.worth / range.step),
          shop.currency
        ),
      });
    }
    return isVariable
      ? reward.words
      : say("customerHub.loyalty.redemptionPointsLabel_j5h4n", { points });
  };
  const update = () => {
    words.data = wording();
    redeem.toggleAttribute(
      "disabled",
      balance < reward.points || (range !== undefined && points < range.least)
    );
    slider?.style.setProperty(
      "--kl-local-progress",
      `${(points / (most || 1)) * 100}%`
    );
  };
  slider?.addEventListener("input", () => {
    points = Number(slider.value);
    update();
  });
  update();
  return ticket({
    action: redeem,
    content: slider,
    icon: image
      ? picture(loyalty.picture(image), title, "k-reward")
      : undefined,
    label,
    name: title,
    terms: reward.description
      ? paragraph("tiny", reward.description)
      : undefined,
  });
};

export const buildRedeem = (context: PageContext) => {
  const { hub, live, parts, setTitle } = context;
  const { loyalty, say } = hub;
  setTitle(say("customerHub.redeem.title"));
  return live(loyalty.queries, (signal) => {
    if (loyalty.isLoading) {
      return [box("k-body", bone(280))];
    }
    const { customer } = loyalty;
    const reward = loyalty.rewards.find(({ id }) => id === parts[0]);
    if (!customer || !reward) {
      queueMicrotask(() => hub.replace("/rewards"));
      return [];
    }
    return [
      box(
        "k-body k-gap-20",
        drawRedeem(context, signal, reward, customer.points),
        card([
          box(
            "k-pad k-center",
            paragraph(
              "small",
              say("customerHub.loyalty.availablePoints", {
                points: customer.points,
              })
            )
          ),
        ])
      ),
    ].filter(isPresent);
  });
};
