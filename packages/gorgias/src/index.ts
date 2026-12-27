import { exposeGlobal, installOnce } from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import { compact } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { createEngine } from "./client.js";
import type { GorgiasApi } from "./commands.js";
import type { GorgiasOptions } from "./options.js";

export { createGorgias } from "./client.js";
export type {
  GorgiasApi,
  GorgiasHours,
  GorgiasPage,
  GorgiasPosition,
} from "./commands.js";
export type { GorgiasEvent, GorgiasHandler } from "./events.js";
export type { ConvertBridge, GorgiasOptions } from "./options.js";

type PageApi = GorgiasApi & { init: () => Promise<PageApi> };
type Bridge = NonNullable<GorgiasOptions["convert"]>;
type Globals = Window & {
  GORGIASCHAT_DISABLE_AUTO_OPEN?: boolean;
  GORGIASCHAT_DISABLE_CONTRAST_COLOR?: boolean;
  GORGIASCHAT_DISABLE_GOOGLE_FONTS?: boolean;
  GORGIASCHAT_LANGUAGE?: string;
  GORGIAS_CHAT_CUSTOMER_EMAIL?: string;
  GorgiasBridge?: {
    revealDiscountOffer?: (
      accountId: number,
      campaignId: string
    ) => Promise<Value> | Value;
  };
  GorgiasChat?: PageApi;
  HIDE_WIDGET_OUTSIDE_BUSINESS_HOURS?: boolean;
  RevenueAddon?: {
    getProductRecommendations?: (request: Fields) => Promise<Value> | Value;
    submitContactCaptureForm?: Bridge["submitContactForm"];
  };
  SHOPIFY_PERMANENT_DOMAIN?: string;
  grecaptcha?: { execute?: () => Promise<string | null> };
  gorgiasChat?: { init: () => Promise<PageApi> };
  gorgiasChatConfiguration?: Fields;
};
export type InstallGorgiasOptions = GorgiasOptions;

const legacyWarning =
  "You are using the legacy `gorgiasChat.init()` function, please use `GorgiasChat.init()` instead.";

/** Functions of Gorgias Convert's page bundle, looked up when a campaign needs them. */
const pageBridge = (host: Globals): Bridge => ({
  getProductRecommendations: (_campaignId, request) =>
    host.RevenueAddon?.getProductRecommendations?.(request),
  revealDiscountOffer: (accountId, campaignId) =>
    host.GorgiasBridge?.revealDiscountOffer?.(
      accountId ? Number(accountId) : Number.NaN,
      campaignId
    ),
  submitContactForm: (values, campaignId, variantId) =>
    host.RevenueAddon?.submitContactCaptureForm?.(
      values,
      campaignId,
      variantId
    ),
});

/** Read the settings that a page gives the published script. */
const pageOptions = (host: Globals): GorgiasOptions => {
  const values = compact({
    accountFont: host.GORGIASCHAT_DISABLE_GOOGLE_FONTS ? false : undefined,
    autoOpen: host.GORGIASCHAT_DISABLE_AUTO_OPEN ? false : undefined,
    config: host.gorgiasChatConfiguration,
    contrastColor: host.GORGIASCHAT_DISABLE_CONTRAST_COLOR ? false : undefined,
    customerEmail: host.GORGIAS_CHAT_CUSTOMER_EMAIL,
    hideOutsideHours: host.HIDE_WIDGET_OUTSIDE_BUSINESS_HOURS
      ? true
      : undefined,
    language: host.GORGIASCHAT_LANGUAGE,
    shopifyDomain: host.SHOPIFY_PERMANENT_DOMAIN,
  });
  // SAFETY: Every value has the type of the option with the same name.
  const options = values as GorgiasOptions;
  // The page may load reCAPTCHA after this script.
  options.convert = pageBridge(host);
  options.recaptcha = async () => (await host.grecaptcha?.execute?.()) ?? null;
  return options;
};

const createInstallation = (host: Globals, given: GorgiasOptions) => {
  let announced = false;
  const engine = createEngine({ ...pageOptions(host), ...given }, () => {
    if (!announced) {
      announced = true;
      host.dispatchEvent(new Event("gorgias-widget-loaded"));
    }
  });
  const api: PageApi = {
    ...engine.api,
    async init() {
      await engine.ready;
      return api;
    },
  };
  const restore = [
    exposeGlobal(host, "GorgiasChat", api),
    exposeGlobal(host, "gorgiasChat", {
      init() {
        console.warn(legacyWarning);
        return api.init();
      },
    }),
  ];
  return {
    chat: api,
    consent: engine.consent,
    dispose() {
      engine.dispose();
      for (const undo of restore) {
        undo();
      }
    },
    flush: engine.flush,
  };
};
export type GorgiasInstallation = ReturnType<typeof createInstallation>;
const installations = createRegistry<Globals, GorgiasInstallation>();

/** Replace the Gorgias chat script. Options win over the globals of the page. */
export const installGorgias = (options: GorgiasOptions = {}) => {
  const host: Globals = window;
  return installOnce(installations, host, () =>
    createInstallation(host, options)
  );
};
