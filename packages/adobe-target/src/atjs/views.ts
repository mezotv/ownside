import type { SendEvent } from "./events.js";
import type { Log } from "./log.js";
import type { Notifications, ViewVisit } from "./notifications.js";
import type { Renderer } from "./render.js";
import type { OfferItem } from "./types.js";

/** Show views as the page announces them, once their offers are known. */
export const createViews = (
  renderer: Renderer,
  notifications: Notifications,
  sendEvent: SendEvent,
  log: Log
) => {
  const known = new Map<string, OfferItem>();
  const waiting: ViewVisit[] = [];
  let settled = false;
  const show = async (view: OfferItem) => {
    try {
      const execution = await renderer.renderView(view);
      sendEvent("CONTENT_RENDERING_SUCCEEDED", { execution });
    } catch (error) {
      log.warn("View rendering failed", String(error));
      sendEvent("CONTENT_RENDERING_FAILED", {
        error: error instanceof Error ? error : new Error(String(error)),
      });
    }
  };
  const process = () => {
    // Target starts with the view that the visitor sees now.
    for (const visit of waiting.splice(0).toReversed()) {
      const { impressionId, name, page } = visit;
      const view = known.get(name);
      if (view) {
        void show({ impressionId, page, ...view });
      } else if (page) {
        void notifications.viewVisited(visit);
      }
    }
  };
  return {
    remember(views: OfferItem[]) {
      for (const view of views) {
        known.set(view.name ?? "", view);
      }
    },
    /** The first answer is here, so views without offers can be told apart. */
    settle() {
      settled = true;
      process();
    },
    trigger(visit: ViewVisit) {
      waiting.push(visit);
      if (settled) {
        process();
      }
    },
  };
};
