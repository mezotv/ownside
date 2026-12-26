import { randomId } from "@ownside/core/crypto";
import { observeRoutes } from "@ownside/core/page";
import { writeStorage } from "@ownside/core/storage";
import { fieldsOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { campaignNames, readCampaign } from "./campaign.js";
import { pageViewId, pageViewKey } from "./environment.js";
import { SpecialEventType } from "./events.js";
import type { AmplitudeEvent } from "./events.js";
import type { PageViewOptions } from "./options.js";
import type { EventPlugin } from "./plugin.js";
import { labeled, named, pageProperties } from "./properties.js";
import type { Settings } from "./settings.js";

const isCampaignEvent = ({ event_type, user_properties }: AmplitudeEvent) => {
  if (event_type !== SpecialEventType.IDENTIFY || !user_properties) {
    return false;
  }
  const changed = {
    ...fieldsOf(user_properties.$set),
    ...fieldsOf(user_properties.$unset),
  };
  return campaignNames.every((name) => name in changed);
};
const pathOf = (address: string) => {
  const { origin, pathname } = new URL(address);
  return origin + pathname;
};

/** Reports each page, also in single-page applications. */
export const pageViewsPlugin = (
  settings: Settings,
  { eventType, trackHistoryChanges, trackOn }: PageViewOptions = {}
): EventPlugin => {
  const type = eventType || named("Page Viewed");
  let controller = new AbortController();
  const isWanted = () =>
    trackOn === undefined || (trackOn !== "attribution" && trackOn());
  const describe = (id: string | undefined): Fields => ({
    ...readCampaign(),
    ...pageProperties(settings.loggerProvider),
    ...labeled({ "Page View ID": id }),
  });
  return {
    execute(event) {
      const enriched =
        trackOn === "attribution" && isCampaignEvent(event)
          ? {
              ...event,
              event_properties: {
                ...event.event_properties,
                ...describe(pageViewId()),
              },
              event_type: type,
            }
          : event;
      if (enriched.event_type !== type) {
        return enriched;
      }
      settings.pageCounter = (settings.pageCounter ?? 0) + 1;
      return {
        ...enriched,
        event_properties: {
          ...enriched.event_properties,
          ...labeled({ "Page Counter": settings.pageCounter }),
        },
      };
    },
    name: "@amplitude/plugin-page-view-tracking-browser",
    async setup(_settings, client) {
      let previous = location.href;
      const report = async () => {
        const id = randomId();
        writeStorage(
          "sessionStorage",
          pageViewKey,
          JSON.stringify({ pageViewId: id })
        );
        const properties = describe(id);
        await Promise.resolve();
        client.track(type, properties);
      };
      const check = async () => {
        const current = location.href;
        const hasChanged =
          trackHistoryChanges === "pathOnly"
            ? pathOf(current) !== pathOf(previous)
            : current !== previous;
        previous = current;
        if (hasChanged && isWanted()) {
          await report();
        }
      };
      controller = new AbortController();
      observeRoutes(controller.signal, ["push", "pop"], check);
      if (isWanted()) {
        await report();
      }
    },
    teardown: () => controller.abort(),
  };
};
