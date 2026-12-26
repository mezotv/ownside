import { later } from "@ownside/core/client";
import { isFields } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { inDays, nowSeconds } from "../clock.js";
import { CAMPAIGN_PREFIX } from "../names.js";
import { createCarrier } from "./carrier.js";
import { followCopyButtons } from "./copying.js";
import { listOfCoupons, showsCoupon } from "./coupons.js";
import type { CouponReply } from "./coupons.js";
import { delegate, has, setStyle, within } from "./dom.js";
import { isOnSubtext, readCardClick, readLinkClick } from "./link-clicks.js";
import type { CardClick, LinkClick } from "./link-clicks.js";
import { isEmptyAddress, openAddress, scrollToElement } from "./links.js";
import { OVERLAY } from "./overlay.js";
import { followPolls } from "./polls.js";
import { createRecommendations } from "./recommendations.js";
import { countOnce } from "./shown-template.js";
import type { ShownTemplate, TemplateTools } from "./shown-template.js";

const surveys = new Set(["web-survey-questionnaire", "survey-questionnaire"]);
const link = [
  ".ins-element-link",
  ".ins-slider-arrow-element",
  ".ins-slider-arrow-wrapper",
  ".ins-web-smart-recommender-box-item",
];

/** Whether the visitor may get a coupon on the page that comes next. */
const mayGetCoupon = (
  { wrapper }: ShownTemplate,
  hasGift: () => boolean
): boolean => {
  if (within(wrapper, ".ins-responsive-pick-a-gift__gift").length > 0) {
    return hasGift();
  }
  const pages = within(wrapper, ".ins-slider-container").at(0);
  if (!pages?.style.getPropertyValue("--child-count")) {
    return true;
  }
  return (
    within(
      wrapper,
      ".ins-active-slide + .ins-slider-page :is(.ins-coupon-container,.element-coupon)"
    ).length > 0
  );
};

const leadsSomewhere = ({ address, inForm, scrollsTo, touched }: LinkClick) =>
  !(isEmptyAddress(touched) && isEmptyAddress(address)) &&
  !inForm &&
  scrollsTo === null;

/** React to clicks on links and buttons, and close the template. */
export const followNotification = (
  shown: ShownTemplate,
  tools: TemplateTools
) => {
  const { campaign, id, life, settings, wrapper } = shown;
  const { button, coupons, logs, parts, remove, site } = tools;
  const { campaigns } = parts;
  const { bus, signal, store } = site;
  const base = `.ins-preview-wrapper-${id}`;
  const all = link.map((selector) => `${base} ${selector}`).join(",");
  const recommendations = createRecommendations(shown, tools);
  const usesAssistant = settings.noteType === 2;
  let isCloseCounted = false;
  let isClosed = false;

  const storeClose = (isAnnounced: boolean) => {
    const { ccl = 0, sbcl, sbre } = campaign;
    const stored = campaigns.storage(id);
    const time = Number(stored?.clDa) || nowSeconds();
    const isRecent = sbcl
      ? nowSeconds() < Number(stored?.clDa)
      : time + ccl * 3600 >= nowSeconds();
    if (!stored?.closed || !isRecent) {
      logs.close(id, isAnnounced);
    } else if (sbcl && !sbre) {
      campaigns.record(id, "closed", isAnnounced);
    }
  };
  const close = (byVisitor: boolean) => {
    bus.dispatch(`send:closed:campaign:event:log:${id}`);
    const wasCounted = isCloseCounted;
    isCloseCounted = false;
    if (!wasCounted) {
      if (byVisitor) {
        countOnce(tools, id, "closed", () => storeClose(true));
      } else if (!isClosed) {
        storeClose(false);
      }
    }
    isClosed = true;
    const effect = isFields(settings.effectConfig)
      ? settings.effectConfig.close
      : undefined;
    if (effect) {
      bus.dispatch(`info:campaign:closed:${id}`);
    } else {
      remove(id);
    }
  };
  const closeByVisitor = () => close(true);
  const closeSoon = () => later(signal, 0, closeByVisitor);

  const join = (click: LinkClick, closes: boolean) => {
    const { element } = click;
    const task = () => {
      if (!campaign.hbie && campaigns.storage(id)?.joined) {
        return;
      }
      const before = element.previousSibling;
      const action = element.closest<HTMLElement>(".ins-element-content")
        ?.dataset.gaJoinText;
      const details: Fields = {
        extra: { eventAction: action ?? "" },
        otherProperties: {
          clickedOnImageWithRedirect: before instanceof HTMLImageElement,
          id: element.id || undefined,
          text: element.textContent.trim(),
        },
      };
      logs.join(campaign, details, !closes);
    };
    if (closes) {
      task();
    } else {
      countOnce(tools, id, "joined", task);
    }
  };
  const report = (click: LinkClick, address: string, inNewTab: boolean) =>
    recommendations.click({ ...click, address, inNewTab });

  const followCard = (event: Event, click: LinkClick, card: CardClick) => {
    if (card.collects) {
      if (card.inNewTab && !click.isNative && card.address) {
        event.preventDefault();
      }
      report(click, card.address, card.inNewTab);
    } else if (click.isPrevented || isOnSubtext(event)) {
      openAddress(card.address, card.inNewTab);
    }
  };
  /** Open the address if the browser does not do it. */
  const followLink = (event: Event, click: LinkClick, address: string) => {
    if (click.collects) {
      if (click.inNewTab && !click.isNative && address) {
        event.preventDefault();
      }
      report(click, address, click.inNewTab);
    } else if (isOnSubtext(event)) {
      openAddress(address, click.inNewTab);
    }
  };
  const follow = (event: Event, click: LinkClick, isLogOnly: boolean) => {
    const card = isLogOnly ? undefined : readCardClick(event, click, shown);
    if (card) {
      followCard(event, click, card);
    } else if (isLogOnly) {
      followLink(event, click, "");
    } else if (click.isOwnPage || leadsSomewhere(click)) {
      const address = click.address || click.touched;
      followLink(event, click, click.isAddToCart ? "" : address);
    }
  };
  const handle = (event: Event, matched: HTMLElement, isLogOnly = false) => {
    const click = readLinkClick(event, matched, isLogOnly);
    if (click.isPrevented) {
      event.preventDefault();
    }
    const closes = has(click.element, "ins-close-on-click") && !click.copies;
    join(click, closes);
    if (
      usesAssistant &&
      has(click.element, "ins-show-assistant") &&
      !isLogOnly
    ) {
      coupons.request({ id });
      closeSoon();
      return;
    }
    if (!click.inForm) {
      scrollToElement(click.scrollsTo);
    }
    if (closes) {
      countOnce(tools, id, "closed", () => logs.close(id));
      isCloseCounted = true;
      closeSoon();
    }
    follow(event, click, isLogOnly);
  };

  const minimize = () => {
    store.update(
      CAMPAIGN_PREFIX + id,
      { triggerHide: 0 },
      campaign.ct ? inDays(campaign.ct) : undefined
    );
    setStyle(wrapper, { display: "none", visibility: "hidden" });
    button.minimize(id);
    document.querySelector(`#${OVERLAY}[data-camp-id="${id}"]`)?.remove();
  };

  const isThanks = (element: HTMLElement) =>
    surveys.has(campaign.pa) &&
    element.parentElement?.id.split("-")[0] === "thanks" &&
    !usesAssistant;
  delegate(life, "click", all, (event, element) => {
    const { target } = event;
    const isInClose =
      target instanceof Element &&
      (target.className === "ins-close-button" ||
        target.closest(".ins-element-close-button") !== null);
    if (!isThanks(element) && !isInClose) {
      handle(event, element);
    }
  });
  delegate(life, "contextmenu", `${base} .ins-element-link`, (event, element) =>
    handle(event, element, true)
  );
  delegate(life, "auxclick", `${base} .ins-element-link`, (event, element) => {
    if (event instanceof MouseEvent && event.button === 1) {
      handle(event, element, true);
    }
  });
  delegate(
    life,
    "click",
    `${base} div.ins-element-minimize-button:not(.ins-element-link)`,
    minimize
  );
  delegate(life, "click", `${base} .ins-element-close-button`, closeByVisitor);
  delegate(
    life,
    "click",
    `#${OVERLAY}[data-camp-id="${id}"]:not([close-on-click="false"])`,
    closeByVisitor
  );
  delegate(
    life,
    "click",
    `${base} .ins-layout-wrapper.ins-close-on-click`,
    closeSoon
  );

  bus.on<string>(life, `setCopyButton${id}`, (selector) =>
    followCopyButtons(life, `${base} ${selector}`, closeByVisitor)
  );
  bus.on(life, `closeCampaign-${id}`, () => close(false));
  bus.on(life, `info:campaign:shown:${id}`, () => {
    isClosed = false;
  });
  bus.on<((coupon: CouponReply) => void) | undefined>(
    life,
    `getCoupon${id}`,
    (receive) => {
      const hasGift = () =>
        coupons.has(id) ||
        within(wrapper, ".ins-responsive-pick-a-gift__gift.selected").length >
          0;
      const isPlanned = Boolean(settings.hasCoupon) || showsCoupon(id);
      if (isPlanned && mayGetCoupon(shown, hasGift)) {
        coupons.request({ id, listId: listOfCoupons(id) ?? 0, receive });
      }
    }
  );
  bus.on<Event>(life, `click:interaction:end:${id}`, (event) => {
    if (event.currentTarget instanceof HTMLElement) {
      handle(event, event.currentTarget);
    }
  });
  bus.on<string>(life, `recommendationViewEventCollection${id}`, (products) =>
    recommendations.view(products)
  );
  bus.on<Value>(life, `sr:send:addAllToCart:click:${id}`, (product) =>
    recommendations.clickAll(product)
  );
  followPolls(shown, tools, createCarrier(site));
};
