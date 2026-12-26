import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, numberOf, textOf } from "@ownside/core/values";

import { isReferenceArchitecture } from "./page.js";

export type Visibility =
  | "ALL"
  | "HIDE_ALL"
  | "LOGGED_IN"
  | "LOGGED_IN_OR_IDENTIFIED"
  | "LOGGED_OUT";
/** How well Klaviyo knows the visitor. */
export type Standing = "guest" | "member" | "recognized";

const isVisibleTo = (rule: Value, standing: Standing) => {
  switch (rule) {
    case "ALL": {
      return true;
    }
    case "LOGGED_IN": {
      return standing === "member";
    }
    case "LOGGED_IN_OR_IDENTIFIED": {
      return standing !== "guest";
    }
    case "LOGGED_OUT": {
      return standing !== "member";
    }
    default: {
      return false;
    }
  }
};

const shopify = ["shopify", "shopify_headless"];
const usual = [...shopify, "woocommerce", "sfcc"];
/** The stores that have each part of the hub. */
const features = {
  cart: shopify,
  favorites: usual,
  guestHistory: [...shopify, "woocommerce"],
  history: usual,
  orderHelp: [...shopify, "woocommerce"],
  orders: usual,
  profileEdit: usual,
  recommendations: usual,
  rewards: [...shopify, "sfcc"],
  subscriptions: shopify,
};
type Feature = keyof typeof features;

/** The settings that a merchant chose for the Customer Hub. */
export class HubSettings {
  readonly data: Fields;
  /** Whether the hub shows more than orders, chat and the profile. */
  readonly isPersonal: boolean;
  /** What the merchant wrote in the language of the visitor. */
  readonly localized: Fields;
  private readonly words: Fields;

  constructor(data: Fields, localized: Fields, isPersonal = true) {
    this.data = data;
    this.isPersonal = isPersonal;
    this.localized = localized;
    this.words = fieldsOf(localized.customText);
  }

  section(name: string) {
    return fieldsOf(this.data[name]);
  }

  text(section: string, name: string) {
    return textOf(this.section(section)[name]) || undefined;
  }

  /** A text that the merchant wrote instead of the usual one. */
  custom(name: string) {
    return (
      textOf(this.words[name])?.trim() ||
      this.text("customText", name)?.trim() ||
      undefined
    );
  }

  get couponName() {
    return this.custom("couponName") ?? "coupon";
  }

  get store() {
    return this.text("general", "storeType") ?? "custom";
  }

  /** Where the public API of a Shopify store answers. */
  get storeDomain() {
    const name = textOf(this.data.storeUrlDomain);
    return name ? `${name}.myshopify.com` : undefined;
  }

  get isShopify() {
    return this.store === "shopify" || this.store === "shopify_headless";
  }

  get isOnboarded() {
    return this.section("general").customerHubOnboarded !== false;
  }

  get replacesLinks() {
    return this.section("general").replaceAccountLinks === true;
  }

  get usesCodes() {
    return this.section("authentication").isOtpEnabled !== false;
  }

  get usesRecognition() {
    return this.section("general").isIdentifiedStateEnabled !== false;
  }

  get hasFaq() {
    return this.isPersonal && this.section("faq").enabled === true;
  }

  get hasCart() {
    return this.section("cart").enabled === true && this.isShopify;
  }

  /** Where the page with the cart belongs. */
  hasCartIn(place: "drawer" | "hub") {
    return (
      this.hasCart &&
      this.isPersonal &&
      this.section("cart").placement === place
    );
  }

  get hasAgent() {
    return this.section("aiAgentSettings").enabled === true;
  }

  can(feature: Feature) {
    return features[feature].includes(this.store);
  }

  /** A Salesforce store takes products only with its reference architecture. */
  get sells() {
    return (
      this.isShopify || (this.store === "sfcc" && isReferenceArchitecture())
    );
  }

  /** Whether a rule of the merchant includes the visitor. */
  // oxlint-disable-next-line class-methods-use-this -- It reads like the other questions about the settings.
  isFor(rule: Value, standing: Standing) {
    return isVisibleTo(rule, standing);
  }

  showsLauncherTo(standing: Standing) {
    return isVisibleTo(this.section("widget").visibility, standing);
  }

  /** The chat does not count a visitor as known before a login. */
  private allowsChat(standing: Standing) {
    return isVisibleTo(
      this.section("webChat").visibility,
      standing === "member" ? standing : "guest"
    );
  }

  /** Guests see a chat for customers too. It asks them to log in. */
  showsChatTo(standing: Standing) {
    return (
      this.section("webChat").visibility === "LOGGED_IN" ||
      this.allowsChat(standing)
    );
  }

  /** Whether the merchant uses nothing but the chat. */
  isChatOnly(standing: Standing) {
    const general = this.section("general");
    return (
      (general.customerHubOnboarded === false &&
        general.webChatOnboarded === true) ||
      (this.showsChatTo(standing) && !this.replacesLinks)
    );
  }

  /** Whether the visitor can write, not only read. */
  canChat(standing: Standing) {
    const chat = this.section("webChat");
    return (
      this.allowsChat(standing) &&
      (standing === "member" ||
        this.hasAgent ||
        chat.liveHandoffWithEmailEnabled === true ||
        chat.requireAuthenticationForHandoff === false)
    );
  }

  get chatIsHidden() {
    const { visibility } = this.section("webChat");
    return !visibility || visibility === "HIDE_ALL";
  }

  size(section: string, name: string) {
    return numberOf(this.section(section)[name]);
  }
}
