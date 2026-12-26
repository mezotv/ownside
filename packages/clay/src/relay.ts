import { every, exposeGlobal } from "@ownside/core/client";
import { fieldsOf, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

type Call = (...values: Value[]) => void;
interface Segment {
  off?: (name: string, listener: Call) => void;
  on: (name: string, listener: Call) => void;
  ready?: (task: () => void) => void;
  user?: () => { traits: () => Fields | undefined };
}
interface RudderStack {
  getUserTraits?: () => Fields | undefined;
  identify: Call;
  ready?: (task: () => void) => void;
  track: Call;
}
interface Host extends Window {
  analytics?: Segment;
  rudderanalytics?: RudderStack;
}
export interface RelayTarget {
  email: (address: string) => void;
  reset: () => void;
  track: (name: string, properties: Fields, source: string) => void;
}

const waitFor = (
  signal: AbortSignal,
  delay: number,
  attempts: number,
  isReady: () => boolean
) => {
  if (isReady()) {
    return;
  }
  let left = attempts - 1;
  const stop = every(signal, delay, () => {
    left -= 1;
    if (isReady() || left <= 0) {
      stop();
    }
  });
};

/** Follow the events that the page sends through Segment or RudderStack. */
export const relayEvents = (signal: AbortSignal, target: RelayTarget) => {
  const host: Host = window;
  const observe = (traits: Value) => {
    const { email } = fieldsOf(traits);
    if (isText(email)) {
      target.email(email);
    }
  };
  const connectSegment = (analytics: Segment) => {
    if (signal.aborted) {
      return;
    }
    observe(analytics.user?.().traits());
    const listeners: [string, Call][] = [
      [
        "track",
        (name, properties) =>
          target.track(String(name), fieldsOf(properties), "segment"),
      ],
      ["identify", (_id, traits) => observe(traits)],
      ["reset", target.reset],
    ];
    for (const [name, listener] of listeners) {
      const listen: Call = (...values) => {
        if (!signal.aborted) {
          listener(...values);
        }
      };
      analytics.on(name, listen);
      signal.addEventListener("abort", () => analytics.off?.(name, listen), {
        once: true,
      });
    }
  };
  const connectRudderStack = (analytics: RudderStack) => {
    if (signal.aborted) {
      return;
    }
    observe(analytics.getUserTraits?.());
    const { identify, track } = analytics;
    const restore = [
      exposeGlobal(analytics, "track", (...values) => {
        const [name, properties] = values;
        if (isText(name) && !signal.aborted) {
          target.track(name, fieldsOf(properties), "rudderstack");
        }
        track.apply(analytics, values);
      }),
      exposeGlobal(analytics, "identify", (...values) => {
        if (!signal.aborted) {
          observe(values[1]);
        }
        identify.apply(analytics, values);
      }),
    ];
    signal.addEventListener(
      "abort",
      () => {
        for (const undo of restore) {
          undo();
        }
      },
      { once: true }
    );
  };
  waitFor(signal, 100, 20, () => {
    const { analytics } = host;
    analytics?.ready?.(() => connectSegment(analytics));
    return Boolean(analytics?.ready);
  });
  waitFor(signal, 1000, 10, () => {
    const { rudderanalytics } = host;
    rudderanalytics?.ready?.(() => connectRudderStack(rudderanalytics));
    return Boolean(rudderanalytics?.ready);
  });
};
