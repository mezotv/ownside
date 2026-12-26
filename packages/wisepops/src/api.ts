import type { Value } from "@ownside/core/values";

import type { ActivityLog } from "./activity.js";
import type { Callbacks } from "./callbacks.js";
import type { Campaigns } from "./campaigns.js";
import type { Exit } from "./exit.js";
import type { Logger } from "./logger.js";
import type { Network } from "./network.js";
import type { PageData } from "./page-data.js";
import { flatten } from "./properties.js";
import type { Push } from "./push.js";
import { referrerHost } from "./referrer.js";
import type { CampaignId } from "./session.js";
import { fetchCart } from "./shopify.js";
import type { State } from "./state.js";
import type { Tracking } from "./tracking.js";
import type { Triggers } from "./triggers.js";

export interface ApiParts {
  activity: ActivityLog;
  callbacks: Callbacks;
  campaigns: Campaigns;
  exit: Exit;
  logger: Logger;
  network: Network;
  pageData: PageData;
  push: Push;
  state: State;
  tracking: Tracking;
  triggers: Triggers;
}
interface ProductEvent {
  block: string;
  campaignId: CampaignId;
  event: "added_to_cart" | "displayed" | "visited";
  productId?: number | string;
  variantId?: number | string;
}

/** The members of the global that the code of a classic campaign calls. */
export const createCampaignApi = ({
  activity,
  callbacks,
  campaigns,
  exit,
  logger,
  network,
  pageData,
  push,
  state,
  tracking,
  triggers,
}: ApiParts) => {
  const { history, pause, properties, session } = state;
  const deviceIs = (kind: string) => {
    const device = pageData.device();
    if (device === null) {
      throw new Error("Device has not been detected yet");
    }
    return device.startsWith(`${kind}_`);
  };
  const reportProduct = ({
    block,
    campaignId,
    event,
    productId,
    variantId,
  }: ProductEvent) => {
    if (event === "displayed") {
      activity.track("IMPRESSION", {
        campaignId,
        channel: "RECO",
        event: "see_product",
        productId,
        variantId,
      });
      return;
    }
    activity.track("ENGAGEMENT", {
      campaign: { id: campaignId, type: "POPUP" },
      channel: "RECO",
      event: event === "visited" ? "open_reco" : "add_to_cart",
      model: pageData.recommendations(campaignId, block)?.model,
      productId,
      variantId,
    });
  };
  return {
    _disableStickyTab: session.disableTab,
    _enableStickyTab: session.enableTab,
    async _fetchShopifyCart() {
      try {
        const value = await fetchCart(network);
        return { isErr: () => false, isOk: () => true, value };
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Unknown error";
        return {
          error: { message, type: "SHOPIFY_CART_ERROR" },
          isErr: () => true,
          isOk: () => false,
        };
      }
    },
    _getActiveTriggerTypes: pageData.triggers,
    _getAiTriggerHandler: (id: CampaignId) =>
      triggers.signal(id) ??
      // oxlint-disable-next-line prefer-promise-reject-errors -- Campaigns get this text from the original script.
      Promise.reject("handler not initialized"),
    _getArrivalOnPage: pageData.arrival,
    _getCustomProperties: (flat?: boolean) =>
      flat ? flatten(properties.all()) : properties.all(),
    _getDevice: pageData.device,
    _getDoNotDisplay: pause.has,
    _getExitHandler: exit.wait,
    _getPageViewCount: () => session.data().pageviews,
    _getRecaptchaSiteKey: pageData.captchaKey,
    _getRecommendedProducts: (id: CampaignId, block: string) =>
      Promise.resolve(pageData.recommendations(id, block)?.products ?? []),
    _getSource: () => session.data().ref,
    _getSourceDomain: () => referrerHost(session.data().ref),
    _getStickyTabData: session.tabValue,
    _getStickyTabFormSession: (id: CampaignId) =>
      session.tabValue(id, "formSession"),
    _getStickyTabStep: (id: CampaignId) => session.tabValue(id, "step"),
    _getStickyTabUniqueCoupon: (id: CampaignId) =>
      session.tabValue(id, "uniqueCoupon"),
    _getTimerStartedAt: session.timer,
    _getTrafficChannel: pageData.channel,
    _getUTMParameters: () => session.data().utm,
    _getUserIp: pageData.ip,
    _getUserLocation: pageData.location,
    _hasFeature: () => true,
    _isConverted: history.isConverted,
    _isPhoneDevice: () => deviceIs("phone"),
    _isStickyTab: (id: CampaignId) => session.tab(id) !== undefined,
    _isTabletDevice: () => deviceIs("tablet"),
    _listen: callbacks.attach,
    _log: logger.log,
    _registerBackExitTrigger: (task: () => boolean) =>
      exit.onBack(task, session.data().pageviews),
    _registerBundle: campaigns.register,
    _requestPushSubscription: push.request,
    _resetExitHandler: exit.reset,
    _setClosed(id: CampaignId) {
      history.setClosed(id);
      session.setClosed(id);
      return true;
    },
    _setDoNotDisplay: pause.set,
    _setExitHandler: exit.set,
    _setResetExitHandler: exit.setRenew,
    _setStickyTabData: session.setTabLater,
    _setStickyTabFormSession: (id: CampaignId, value: Value) =>
      session.setTab(id, "formSession", value),
    _setStickyTabStep: (id: CampaignId, value: Value) =>
      session.setTab(id, "step", value),
    _setStickyTabUniqueCoupon: (id: CampaignId, value: Value) =>
      session.setTab(id, "uniqueCoupon", value),
    _setTimerStarted: session.startTimer,
    _trackClick: tracking.click,
    _trackDisplay: tracking.display,
    _trackPhone: tracking.phone,
    _trackRecommendedProduct: (
      campaignId: CampaignId,
      _type: string,
      block: string,
      ...[productId, variantId, event]: [
        productId: number | string | undefined,
        variantId: number | string | undefined,
        event: ProductEvent["event"],
      ]
    ) =>
      reportProduct({
        block,
        campaignId,
        event,
        ...(productId === undefined ? undefined : { productId }),
        ...(variantId === undefined ? undefined : { variantId }),
      }),
    _trackSignup: tracking.signup,
    _trackSurvey: tracking.survey,
  };
};
export type CampaignApi = ReturnType<typeof createCampaignApi>;

/** The older names of some members. */
export const createLegacyApi = (api: CampaignApi) => ({
  _api: {
    log: api._log,
    registerBackExitTrigger: api._registerBackExitTrigger,
    trackClick: api._trackClick,
    trackDisplay: api._trackDisplay,
    trackSignup: api._trackSignup,
  },
  _storage: {
    getArrivalOnPage: api._getArrivalOnPage,
    getDoNotDisplay: api._getDoNotDisplay,
    getPageViewCount: api._getPageViewCount,
    getSource: api._getSource,
    getSourceDomain: api._getSourceDomain,
    // The original has this typo, and campaigns rely on it.
    getTafficChannel: api._getTrafficChannel,
    getUTMParameters: api._getUTMParameters,
    getUserIp: api._getUserIp,
    getUserLocation: api._getUserLocation,
    isConverted: api._isConverted,
    isPhoneDevice: api._isPhoneDevice,
    isTabletDevice: api._isTabletDevice,
    setDoNotDisplay: api._setDoNotDisplay,
  },
});
