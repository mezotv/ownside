import type { Fields } from "@ownside/core/values";
import { fieldsOf, numberOf } from "@ownside/core/values";

import type { HubEvents } from "./bus.js";
import type { HubSettings } from "./settings.js";
import { activeProduct } from "./shops/shop.js";

const usualShare = 30;

/** Tell the hub when the visitor scrolls past, or back to, the first part of a product page. */
export const watchScroll = (
  signal: AbortSignal,
  settings: HubSettings,
  events: HubEvents
) => {
  const product: Fields = activeProduct();
  if (
    Object.keys(product).length === 0 ||
    !settings.isPersonal ||
    !settings.sells ||
    !settings.sells
  ) {
    return;
  }
  const limit =
    numberOf(
      fieldsOf(settings.section("widget").addToCartPopoverSettings)
        .scrollThresholdPercentage
    ) ?? usualShare;
  let before = 0;
  let last: "scroll-down" | "scroll-up" | undefined;
  window.addEventListener(
    "scroll",
    () => {
      const height = document.documentElement.scrollHeight - window.innerHeight;
      const share = height <= 0 ? 0 : (window.scrollY / height) * 100;
      const isDown = share > before && share >= limit;
      const isUp = share < before && share <= limit;
      before = share;
      if (!isDown && !isUp) {
        return;
      }
      const type = isDown ? "scroll-down" : "scroll-up";
      if (type !== last) {
        last = type;
        events.send({ product, type });
      }
    },
    { passive: true, signal }
  );
};
