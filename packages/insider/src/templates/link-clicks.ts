import { RECOMMENDATION_PRODUCTS } from "../aliases.js";
import { ancestorOf, has } from "./dom.js";
import { isEmptyAddress } from "./links.js";
import type { ShownTemplate } from "./shown-template.js";

const form = "#ins-question-group-form";
const subtext = "span.ins-element-content-subtext";
const cart = ".ins-add-to-cart-wrapper,.ins-add-to-cart-button";
const dropdown = "ins-product-dropdown-container";

/** What a click on a link or a button of a template means. */
export interface LinkClick {
  address: string;
  /** The page counts the click before it opens the address. */
  collects: boolean;
  copies: boolean;
  element: HTMLElement;
  inForm: boolean;
  inNewTab: boolean;
  isAddToCart: boolean;
  /** The browser opens a new tab itself. */
  isNative: boolean;
  /** A page of a recommendation service draws the products itself. */
  isOwnPage: boolean;
  /** Whether the browser must not follow the link. */
  isPrevented: boolean;
  /** The element to which a button scrolls the page. */
  scrollsTo: string | null;
  /** The address of the link that the visitor touched. */
  touched: string;
}

const touchedAddress = (target: Element) => {
  const label = target.closest<HTMLElement>(subtext);
  const link = label ? label.parentElement : target;
  return link?.getAttribute("href") ?? "";
};
const sourceOf = (target: Element, matched: HTMLElement) => {
  const isOwn =
    target.tagName === "A" ||
    (target.parentElement?.id ?? "").includes("add-to-cart");
  return isOwn && target instanceof HTMLElement ? target : matched;
};
const addressOf = (element: HTMLElement) =>
  (
    element.dataset.redirectionUrl ||
    element.parentElement?.dataset.redirectionUrl ||
    element.getAttribute("href") ||
    ""
  ).trim();
const collectsClick = (element: HTMLElement, isInCart: boolean) => {
  const parent = element.parentElement;
  return (
    Boolean(element.getAttribute("event-collection")) ||
    Boolean(parent?.getAttribute("event-collection")) ||
    (isInCart && !has(parent, "ins-widget-element"))
  );
};

export const readLinkClick = (
  { target }: Event,
  matched: HTMLElement,
  isLogOnly: boolean
): LinkClick => {
  const touchedElement = target instanceof Element ? target : matched;
  const element = sourceOf(touchedElement, matched);
  const parent = element.parentElement;
  const isInCart = Boolean(ancestorOf(element, cart));
  const isAddToCart = isInCart || parent?.id.split("-")[0] === "add";
  const inNewTab = element.getAttribute("target") === "_blank";
  const address = addressOf(element);
  const scrollsTo =
    element.closest<HTMLElement>('div[id*="button"]')?.dataset.scrollElement ||
    null;
  const inForm = Boolean(element.closest<HTMLElement>(form));
  const collects = collectsClick(element, isInCart);
  const copies = has(element, "ins-element-copy-to-clipboard-button");
  const isOwnPage = has(matched, "ins-sr-api");
  const mustStay =
    isEmptyAddress(address) || scrollsTo !== null || inForm || collects;
  const mayFollow = (inForm && inNewTab) || copies || isOwnPage || isLogOnly;
  const isPrevented = mustStay && !mayFollow;
  const link = touchedElement.closest<HTMLElement>("a[href]");
  return {
    address,
    collects,
    copies,
    element,
    inForm,
    inNewTab,
    isAddToCart,
    isNative: !isPrevented && link?.getAttribute("target") === "_blank",
    isOwnPage,
    isPrevented,
    scrollsTo,
    touched: touchedAddress(touchedElement),
  };
};
/** Whether the visitor clicked the small text of a link instead of the link. */
export const isOnSubtext = ({ target }: Event) =>
  target instanceof Element && target.closest<HTMLElement>(subtext) !== null;

export interface CardClick {
  address: string;
  collects: boolean;
  inNewTab: boolean;
}
/** A click anywhere on a product card can open the product. */
export const readCardClick = (
  { target }: Event,
  { collects, element, inNewTab, isAddToCart }: LinkClick,
  { campaign }: ShownTemplate
): CardClick | undefined => {
  const isResponsive =
    RECOMMENDATION_PRODUCTS.includes(campaign.pa) && campaign.pl === "all";
  const box = ancestorOf(element, "#ins-responsive-banner");
  const isClickable = box?.dataset.productCardClickable === "true";
  if (!isResponsive || !isClickable || isAddToCart) {
    return;
  }
  const touched = target instanceof Element ? target : undefined;
  const isDropdown =
    has(touched, dropdown) ||
    (has(touched?.parentElement, dropdown) &&
      /firefox/iu.test(navigator.userAgent));
  if (has(touched, "ins-product-image-button-overlay") || isDropdown) {
    return;
  }
  const card = element.closest<HTMLElement>(
    ".ins-web-smart-recommender-box-item"
  );
  return {
    address: card?.dataset.itemUrl ?? "",
    collects: collects || card?.dataset.eventCollection === "true",
    inNewTab: inNewTab || card?.dataset.newTab === "_blank",
  };
};
