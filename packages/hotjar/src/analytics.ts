import { later } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf } from "@ownside/core/values";
import { wrapMethod } from "@ownside/replay/patch";

import type { Signals } from "./signals.js";
import { waitUntil } from "./wait.js";

type Entry = (ArrayLike<Value> & Iterable<Value>) | Fields;
interface HitModel {
  get: (name: string) => string;
}
type HitTask = (model: HitModel) => void;
export interface Tracker {
  get: (name: "sendHitTask") => HitTask;
  send: (...values: Value[]) => void;
  set: (name: "sendHitTask", task: HitTask) => void;
}
type Analytics = (ready: (tracker: Tracker) => void) => void;
interface AnalyticsHost extends Window {
  dataLayer?: Entry[];
  gtag?: (...values: Value[]) => void;
}

const analytics = () => {
  const host: Window & { GoogleAnalyticsObject?: string } = window;
  // SAFETY: Google Analytics stores its command queue under the name in GoogleAnalyticsObject.
  const names = host as Window & Record<string, Analytics | undefined>;
  return names[host.GoogleAnalyticsObject ?? "ga"];
};

export interface AnalyticsHooks {
  event: (name: string) => void;
  signals: Signals;
}

interface Hit {
  action: Value;
  category: Value;
  label: Value;
  value: Value;
}

const readEntry = (entry: Entry): Hit | undefined => {
  if (!(Symbol.iterator in entry)) {
    return;
  }
  const [name, action, details] = entry;
  if (name !== "event") {
    return;
  }
  const fields = fieldsOf(details);
  return {
    action,
    category: fields.event_category || "",
    label: fields.event_label || "",
    value: fields.value || "",
  };
};
const readHit = (payload: string): Hit | undefined => {
  const fields = new URLSearchParams(payload);
  return fields.get("t") === "event"
    ? {
        action: fields.get("ea") ?? "",
        category: fields.get("ec") ?? "",
        label: fields.get("el") ?? "",
        value: fields.get("ev") ?? "",
      }
    : undefined;
};

/** Turn the events that the page sends to Google Analytics into Hotjar events. */
export const forwardAnalytics = (
  signal: AbortSignal,
  { event, signals }: AnalyticsHooks
) => {
  const report = (hit: Hit | undefined) => {
    // Hotjar sends this one itself.
    if (!hit || (hit.action === "detect_user" && hit.category === "Hotjar")) {
      return;
    }
    const full = `GA_${[hit.action, hit.category, hit.label, hit.value]
      .filter((part) => part === 0 || Boolean(part))
      .join("-")}`;
    const short = `GA_${String(hit.action)}`;
    event(full);
    if (full !== short) {
      event(short);
    }
    signals.signal("int.ga", { ...hit });
  };
  const host: AnalyticsHost = window;
  const undo = (stop: () => void) =>
    signal.addEventListener("abort", stop, { once: true });

  const classic = analytics();
  waitUntil(
    signal,
    () => host.dataLayer !== undefined,
    3000,
    5,
    (found) => {
      if (found && host.dataLayer) {
        const layer = host.dataLayer;
        for (const entry of layer) {
          report(readEntry(entry));
        }
        undo(
          wrapMethod(layer, "push", (original) => (...entries) => {
            const length = original.apply(layer, entries);
            const [entry] = entries;
            if (entry) {
              report(readEntry(entry));
            }
            return length;
          })
        );
      } else if (host.gtag) {
        undo(
          wrapMethod(host, "gtag", (original) => (...values) => {
            original?.(...values);
            report(readEntry(values));
          })
        );
      }
    }
  );
  classic?.((tracker) => {
    const send = tracker.get("sendHitTask");
    tracker.set("sendHitTask", (model) => {
      send(model);
      if (!signal.aborted) {
        report(readHit(model.get("hitPayload")));
      }
    });
    undo(() => tracker.set("sendHitTask", send));
  });
};

/** Tell Google Analytics the first part of the visitor ID. */
export const shareVisitor = (signal: AbortSignal, visitorId: string) => {
  const short = visitorId.slice(0, 8);
  let tracker: Tracker | undefined;
  const use = (next: Tracker) => {
    if (next !== tracker && !signal.aborted) {
      tracker = next;
      next.send("event", "Hotjar", "detect_user", short, {
        nonInteraction: 1,
      });
    }
  };
  let attempts = 60;
  const find = () => {
    const classic = analytics();
    if (tracker) {
      return;
    }
    if (classic) {
      classic((found) => {
        if (!tracker) {
          use(found);
        }
      });
    } else if (attempts > 0) {
      attempts -= 1;
      later(signal, 500, find);
    }
  };
  find();

  const { dataLayer }: AnalyticsHost = window;
  // Google reads only argument lists from the data layer, not arrays.
  const push = function push(..._values: Value[]) {
    // oxlint-disable-next-line prefer-rest-params
    dataLayer?.push(arguments);
  };
  push("set", "user_properties", { hjuid: short });
  push("event", "detect_user", {
    event_category: "Hotjar",
    event_label: short,
    non_interaction: true,
  });
  return use;
};
