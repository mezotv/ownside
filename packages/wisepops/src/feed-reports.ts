import { compact } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import type { Scope } from "@ownside/widget/scope";

import type { ActivityLog } from "./activity.js";
import { createDelay } from "./delay.js";
import type { FeedNotification, Product, Variant } from "./feed-model.js";
import { shortId } from "./feed-model.js";
import { reportToGoogle } from "./google.js";
import { formType } from "./network.js";
import type { Network } from "./network.js";
import { service } from "./site.js";
import type { WisepopsSite } from "./site.js";
import type { Visitors } from "./visitor.js";

const batchDelay = 1000;
const channel = "NOTIFICATION";
const inSeconds = () => Math.floor(Date.now() / 1000);

const identity = ({
  content,
  isControlGroup,
  oldestVariantId,
  variantId,
}: FeedNotification) => ({
  id: isControlGroup ? oldestVariantId : variantId,
  type: content.kind,
});
const campaignKey = ({ campaignId }: FeedNotification) => `wisp_${campaignId}`;
const announce = (event: string, data: Fields) =>
  document.dispatchEvent(
    new CustomEvent("wisp_event", { detail: { data, event } })
  );
const productFacts = (
  { handle, id, price, sticker, title }: Product,
  position: number
) => ({
  position,
  product: { handle, id, name: title, price: price.amount },
  sticker: sticker?.type ?? null,
});

interface Parts {
  activity: ActivityLog;
  network: Network;
  scope: Scope;
  site: WisepopsSite;
  visitor: Visitors;
}

/** Report what a visitor does in the notification feed. */
export const createFeedReports = ({
  activity,
  network,
  scope,
  site,
  visitor,
}: Parts) => {
  let queue: Fields[] = [];
  const delay = createDelay(scope);
  const send = async () => {
    delay.cancel();
    const events = queue;
    queue = [];
    if (!events.length) {
      return;
    }
    const { id } = await visitor.ready();
    const text = encodeURIComponent(JSON.stringify(events));
    try {
      await network.fetch(`${service}/events?h=${site.siteId}&vid=${id}`, {
        body: `events=${text.replaceAll("%20", "+")}`,
        headers: { ...formType, Accept: "application/json" },
        keepalive: true,
        method: "POST",
      });
      document.dispatchEvent(new CustomEvent("wisp_sync_events"));
    } catch {
      // The activity log reports the same event on its own.
    }
  };
  scope.listen(window, "beforeunload", send);
  const enqueue = (
    event: string,
    { campaignId, variantId }: FeedNotification,
    details: Fields,
    instant = false
  ) => {
    queue.push({
      campaign_id: campaignId,
      event,
      time: inSeconds(),
      variant_id: variantId,
      ...compact(details),
    });
    delay.cancel();
    if (instant) {
      send();
    } else {
      delay.set(send, batchDelay);
    }
  };
  /** A recommendation also completes the notification that shows it. */
  const completeWith = (
    notification: FeedNotification,
    position: number,
    { product, variant }: { product: string; variant?: number }
  ) => {
    activity.track("ENGAGEMENT", {
      campaignId: campaignKey(notification),
      channel,
      event: "complete_notification",
      notification: identity(notification),
      position,
      productId: product,
      variantId: variant,
    });
    enqueue(
      "complete_notification",
      notification,
      { position, product_id: product },
      true
    );
  };
  return {
    addToCart(
      notification: FeedNotification,
      index: number,
      {
        position,
        product,
        variant,
      }: {
        position: number;
        product: Product;
        variant: Variant;
      }
    ) {
      const variantId = Math.trunc(Number(shortId(variant.id)));
      activity.track("ENGAGEMENT", {
        channel: "RECO",
        event: "add_to_cart",
        notification: identity(notification),
        position,
        productId: product.id,
        sticker: product.sticker ?? null,
        variantId,
      });
      completeWith(notification, index, {
        product: product.id,
        variant: variantId,
      });
    },
    animated(unreadCount: number) {
      activity.track("EXPOSURE", {
        channel,
        event: "bell_animation",
        id: "v1",
        unreadCount,
      });
    },
    clicked(notification: FeedNotification, position: number) {
      enqueue("click_notification", notification, { position });
      announce("click_notification", {
        campaign_id: notification.variantId,
        position,
      });
      reportToGoogle("wisepops_click_notification", {
        label: notification.name,
      });
      activity.track("IMPRESSION", {
        campaignId: campaignKey(notification),
        channel,
        event: "click_notification",
        notification: identity(notification),
        position,
      });
    },
    completed(
      notification: FeedNotification,
      position: number,
      payload: Fields | null = null
    ) {
      enqueue(
        "complete_notification",
        notification,
        { payload, position },
        true
      );
      announce("complete_notification", {
        campaign_id: notification.variantId,
        payload,
        position,
      });
      reportToGoogle("wisepops_complete_notification", {
        label: notification.name,
      });
      activity.track("ENGAGEMENT", {
        campaignId: campaignKey(notification),
        channel,
        elements: payload?.email ? ["email"] : undefined,
        event: "complete_notification",
        notification: identity(notification),
        position,
      });
    },
    loaded(notifications: FeedNotification[]) {
      for (const [position, notification] of notifications.entries()) {
        activity.track("EXPOSURE", {
          campaignId: campaignKey(notification),
          channel,
          event: "load_notification",
          is_control_group: notification.isControlGroup,
          notification: identity(notification),
          position,
        });
      }
    },
    opened(count: number, unread: number) {
      const counts = {
        new_notification_count: unread,
        notification_count: count,
      };
      announce("open_feed", counts);
      reportToGoogle("wisepops_open_feed");
      activity.track("IMPRESSION", {
        channel,
        event: "open_feed",
        target: "feed",
        ...counts,
      });
    },
    openedProducts(notification: FeedNotification) {
      activity.track("IMPRESSION", {
        channel: "RECO",
        event: "open_feed",
        notification: identity(notification),
        productCount: notification.products.length,
      });
    },
    ready() {
      activity.track("EXPOSURE", { channel });
    },
    saw(notification: FeedNotification, position: number) {
      enqueue("see_notification", notification, { position });
      if (notification.seen) {
        return;
      }
      if (notification.variantId !== null) {
        announce("see_notification", {
          campaign_id: notification.variantId,
          position,
        });
        reportToGoogle("wisepops_see_notification", {
          label: notification.name,
        });
      }
      const facts = {
        event: "see_notification",
        is_control_group: notification.isControlGroup,
        notification: identity(notification),
      };
      activity.track("IMPRESSION", {
        ...facts,
        campaignId: campaignKey(notification),
        channel,
        position,
      });
      if (notification.content.kind === "ai_recommendations") {
        activity.track("EXPOSURE", { ...facts, channel: "RECO" });
      }
    },
    sawProduct(
      notification: FeedNotification,
      product: Product,
      position: number
    ) {
      activity.track("IMPRESSION", {
        channel: "RECO",
        event: "see_product",
        notification: identity(notification),
        ...productFacts(product, position),
      });
    },
    /** Send what is waiting for the next batch. */
    send,
    visitedProduct(
      notification: FeedNotification,
      index: number,
      { position, product }: { position: number; product: Product }
    ) {
      activity.track("ENGAGEMENT", {
        channel: "RECO",
        event: "open_reco",
        notification: identity(notification),
        ...productFacts(product, position),
      });
      completeWith(notification, index, { product: product.id });
    },
  };
};
export type FeedReports = ReturnType<typeof createFeedReports>;
