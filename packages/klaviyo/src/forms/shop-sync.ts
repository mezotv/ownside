import type { Fields } from "@ownside/core/values";
import { fieldsOf, textOf } from "@ownside/core/values";

interface Shop {
  analytics?: {
    visitor?: (
      contact: { email?: string; phone?: string },
      source: { appId: string }
    ) => void;
  };
}
/** Which contacts the account passes on to its Shopify store. */
export interface ShopSync {
  email: boolean;
  phone: boolean;
}

/** Klaviyo reads the settings under these exact names. */
export const readShopSync = (settings: Fields): ShopSync => {
  const { syncEmailConsent, syncSMSConsent } = fieldsOf(
    settings.shopifyVisitorApi
  );
  return { email: Boolean(syncEmailConsent), phone: Boolean(syncSMSConsent) };
};

/** Tell a Shopify store who signed up. */
export const syncShop = (sync: ShopSync, answers: Fields) => {
  const host: Window & { Shopify?: Shop } = window;
  const email = sync.email ? textOf(answers.$email) : undefined;
  const phone = sync.phone ? textOf(answers.$phone_number) : undefined;
  if (email || phone) {
    host.Shopify?.analytics?.visitor?.(
      { ...(email && { email }), ...(phone && { phone }) },
      { appId: "123074" }
    );
  }
};
