import { tryBeacon } from "@ownside/core/transport";
import type { Fields } from "@ownside/core/values";

import { isVariable, kindOf } from "./cta-config.js";
import type { CtaPlace } from "./cta-config.js";

export interface TrackingHost {
  configs: ReadonlyMap<number, Fields>;
  isLoaded: () => boolean;
  place: CtaPlace;
}
export type CtaCounter =
  | "config-loaded-failure"
  | "config-loaded-success"
  | "inline-interactive-render-success"
  | "interactive-closed"
  | "interactive-navigated"
  | "interactive-shown"
  | "mobile-exit-intent-converted"
  | "mobile-exit-intent-triggered";

const load = (address: string) => {
  const image = new Image();
  image.src = address;
};
/** Count what happens, without the visitor. */
export const countCta = (region: string, key: CtaCounter) =>
  load(
    `https://perf-${region}.hsforms.com/embed/v3/counters.gif?key=${key}&value=1`
  );

/** Report views, clicks and closings of calls to action. */
export const createCtaTracking = ({
  configs,
  isLoaded,
  place,
}: TrackingHost) => {
  const base = `${place.api}/web-interactives/public/v1/track`;
  const seen = new Set<number>();
  const waiting: number[] = [];
  const undecided = new Set<number>();
  const variants = new Map<number, string>();
  const started = new Map<number, number>();

  const addressOf = (kind: string, id: number) => {
    const url = new URL(`${base}/${kind}`);
    const query = url.searchParams;
    const config = configs.get(id);
    if (!config) {
      return url;
    }
    query.set(
      "webInteractiveContentId",
      (isVariable(config) && variants.get(id)) || String(id)
    );
    query.set("webInteractiveId", String(config.webInteractiveId));
    query.set("containerType", kindOf(config));
    query.set("portalId", place.portalId);
    query.set("audienceId", String(config.audienceId));
    if (config.campaignGuid) {
      query.set("campaignId", String(config.campaignGuid));
    }
    for (const [name, value] of Object.entries(place.analytics())) {
      if (value) {
        query.set(name, String(value));
      }
    }
    const start = started.get(id);
    if (start) {
      query.set("timeStarted", String(start));
      query.set("timeFinished", String(Date.now()));
    }
    return url;
  };
  const view = (id: number) => {
    if (!isLoaded()) {
      waiting.push(id);
    } else if (isVariable(configs.get(id)) && !variants.has(id)) {
      undecided.add(id);
    } else {
      load(addressOf("view", id).href);
      started.set(id, Date.now());
    }
  };
  return {
    clicked(id: number, isCertain = false) {
      const config = configs.get(id);
      // HubSpot's own redirect counts most clicks.
      if (config && (isCertain || config.shouldUseJsTracking)) {
        const url = addressOf("click", id);
        url.searchParams.set("beaconTrack", "true");
        if (!tryBeacon(url.href)) {
          void fetch(url, { keepalive: true, method: "POST" });
        }
      }
    },
    closed: (id: number) => load(addressOf("close", id).href),
    /** Report the views that waited for the settings of the account. */
    flush() {
      for (const id of waiting.splice(0)) {
        view(id);
      }
    },
    /** The frame shows this variant. */
    started(id: number, variant: string) {
      variants.set(id, variant);
      if (undecided.delete(id)) {
        view(id);
      }
    },
    viewed(id: number) {
      if (!seen.has(id)) {
        seen.add(id);
        view(id);
      }
    },
  };
};
