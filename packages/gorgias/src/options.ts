import type { Fields, Value } from "@ownside/core/values";

import type { GorgiasHandler, GorgiasEvent } from "./events.js";

/** Functions that Gorgias Convert's own page bundle normally provides. */
export interface ConvertBridge {
  /** Campaign settings of the account. They switch Convert on without its page bundle. */
  campaigns?: readonly Fields[];
  /** Return products for a recommendation in a campaign. */
  getProductRecommendations?: (
    campaignId: string,
    settings: Fields
  ) => Promise<Value> | Value;
  /** Return a unique discount code. */
  revealDiscountOffer?: (
    accountId: string,
    campaignId: string
  ) => Promise<Value> | Value;
  /** Store the answers of a campaign form. */
  submitContactForm?: (
    values: Fields,
    campaignId: string,
    variantId?: string
  ) => Promise<Value> | Value;
}

export interface GorgiasOptions {
  /** Use the font of the account, which the page has to load. Defaults to true. */
  accountFont?: boolean;
  /** Load the settings of this chat. Not needed with `config`. */
  appKey?: string;
  /** Open again for visitors who left the chat open. Defaults to true. */
  autoOpen?: boolean;
  /** Settings in the shape of `window.gorgiasChatConfiguration`. */
  config?: Fields;
  /** Send and store nothing until consent is granted. Defaults to true. */
  consent?: boolean;
  /** Choose black or white text for the accent color. Defaults to true. */
  contrastColor?: boolean;
  /** Campaigns and the functions behind them. */
  convert?: ConvertBridge;
  /** Address of the signed-in customer. The installer reads GORGIAS_CHAT_CUSTOMER_EMAIL. */
  customerEmail?: string;
  /** Show no launcher outside the opening hours, whatever the account says. */
  hideOutsideHours?: boolean;
  /** Preferred language, such as fr-FR. Defaults to the browser languages. */
  language?: string;
  /** Called with each event of the chat. */
  onEvent?: (
    name: GorgiasEvent,
    ...details: Parameters<GorgiasHandler>
  ) => void;
  /** Return a reCAPTCHA token, which Gorgias asks for before a visitor uploads a file. */
  recaptcha?: () => Promise<string | null>;
  /** Read the cart of a Shopify storefront and attach it to the conversation. */
  shareCart?: boolean;
  /** Permanent .myshopify.com domain, when the page has no Shopify object. */
  shopifyDomain?: string;
}
