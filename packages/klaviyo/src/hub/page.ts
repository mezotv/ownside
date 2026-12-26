import { isCallable } from "@ownside/core/callable";
import type { Fields } from "@ownside/core/values";
import { fieldsOf, textOf } from "@ownside/core/values";

/** What the page and its Customer Hub tell each other. */
interface HubEvents extends EventTarget {
  dispatch: (event: Fields) => void;
}
type Host = Window & {
  Shopify?: Fields;
  customerHubApi?: { events?: HubEvents };
  klaviyoSFCCArchitecture?: string;
  klaviyoSFCCSiteID?: string;
};

const host = (): Host => window;

/** What a Shopify store says about itself. Empty on other pages. */
export const readShop = () => {
  const shop = fieldsOf(host().Shopify);
  return {
    country: textOf(shop.country) || undefined,
    currency: textOf(fieldsOf(shop.currency).active) || undefined,
    isDesign: shop.designMode === true,
    isShopify: Boolean(host().Shopify),
    locale: textOf(shop.locale) || undefined,
    root: textOf(fieldsOf(shop.routes).root) || undefined,
    shop: textOf(shop.shop) || undefined,
  };
};

/** The site of a Salesforce Commerce Cloud store. */
export const salesforceSite = () =>
  textOf(host().klaviyoSFCCSiteID)?.trim() || undefined;
export const isReferenceArchitecture = () =>
  host().klaviyoSFCCArchitecture === "sfra";

export const hubEvents = () => host().customerHubApi?.events;

/** Tell the Customer Hub and the shop what happened here. */
export const tellHub = (event: Fields) => {
  const events = hubEvents();
  if (isCallable(events?.dispatch)) {
    events.dispatch(event);
  }
};
