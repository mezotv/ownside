import { isFields, parseFields } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { dateAndTime } from "./clock.js";
import { EVENTS } from "./events.js";
import { NAMES } from "./names.js";
import type { Site } from "./site.js";

/** Insider sends times without a zone. They are in UTC. */
const timeOf = (value: Value) => {
  const time = new Date(`${String(value)} UTC`).getTime();
  return Number.isNaN(time) ? Date.now() : time;
};

/** Keep the segments that Insider predicts for the visitor. */
export const createPredictive = (site: Site) => {
  const { bus, network, rules, settings, store, visitor } = site;
  const { hashedPredictiveKeys: keys, optionalSegmentList: segments } =
    settings.predictive;
  const save = (data: Fields) =>
    store.set(NAMES.predictive, data, {
      expires: timeOf(data[String(keys.TTL)]),
    });
  return {
    /** Ask for the segments unless they are stored. */
    load(finished?: () => void, force = false) {
      if (site.flow.analyticsOnly) {
        return;
      }
      const stored = store.get(NAMES.predictive);
      const isComplete =
        isFields(stored) &&
        segments.every((segment) => stored[segment] !== undefined);
      if (isComplete && !force) {
        return;
      }
      network.get(
        `${site.hosts.segments}${visitor.id}?partnerid=${settings.partner.pId}&fields=${segments.join(",")}&`,
        ({ ok, text }) => {
          if (!ok) {
            return;
          }
          const data = parseFields(text);
          if (data) {
            save(data);
          } else {
            store.set(NAMES.predictive, "", { expires: Date.now() });
          }
          bus.dispatch(EVENTS.predictive, {
            callback: finished,
            predictiveData: data ?? "",
          });
          finished?.();
        }
      );
    },
    /** Add a purchase, so that rules know about it before the next request. */
    purchased() {
      const stored = store.get(NAMES.predictive);
      const history = isFields(stored)
        ? stored[String(keys.purchaseHistory)]
        : undefined;
      if (isFields(stored) && isFields(history)) {
        history[dateAndTime()] = rules("getTotalCartAmount");
        save(stored);
      }
    },
  };
};
export type Predictive = ReturnType<typeof createPredictive>;
