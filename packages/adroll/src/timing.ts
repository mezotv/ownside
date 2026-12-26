import { later } from "@ownside/core/client";

import { mayTrack } from "./consent.js";
import type { Network } from "./network.js";
import type { PageState } from "./page.js";

const sessionLimit = 1_800_000;
const step = 500;

export interface TimingOptions {
  advertiserId: string;
  network: Network;
  /** Run the task after each consent platform event. False if there is no platform yet. */
  onPlatformEvent: (task: () => void) => boolean;
  pixelId: string;
  signal: AbortSignal;
  /**
   * Start of the first measurement. Like the original, the caller passes 0 when the page
   * has its own consent platform, which reports a new session with its first event.
   */
  since: number;
  state: PageState;
}
/** Whether AdRoll samples page timing for this account. */
export const isTimed = (advertiserId: string) => /^[A-G]/u.test(advertiserId);

/** Report how long the visitor was on the page before and after consent. */
export const observeTiming = ({
  advertiserId,
  network,
  onPlatformEvent,
  pixelId,
  signal,
  since,
  state: { globals },
}: TimingOptions) => {
  let started = Date.now();
  let session = 0;
  const sent = new Set<string>();
  let subscribed = false;
  const allowed = () => mayTrack(globals.__adroll_consent);

  const report = (elapsed: number, phase?: "preconsent" | "prepixel") => {
    const expired = session > sessionLimit;
    if (expired) {
      sent.clear();
    }
    const type = expired ? "newsession" : phase;
    if (type && type !== "newsession") {
      if (sent.has(type)) {
        return;
      }
      sent.add(type);
    }
    if (expired) {
      started = Date.now();
      session = 0;
    }
    const values = [`f=${expired ? 0 : elapsed}`];
    if (type) {
      values.push(`ft=${type}`);
    }
    if (globals.adct && globals.adct !== "undefined") {
      values.push(`adct=${escape(globals.adct)}`);
    }
    network.signal(
      network.address(
        `/onp/${advertiserId}/${pixelId}?ev=${encodeURIComponent(values.join("&"))}`
      )
    );
    return expired;
  };

  /** One check of the consent state. Its start time is the base for later measurements. */
  const check = (previous: number) => {
    const now = Date.now();
    let base = previous;
    const measure = () => {
      session += Date.now() - base;
    };
    const send = (elapsed: number, phase?: "preconsent" | "prepixel") => {
      if (report(elapsed, phase)) {
        base = Date.now();
      }
    };
    if (!subscribed) {
      subscribed = onPlatformEvent(() =>
        later(signal, step * Math.random(), () => {
          if (allowed()) {
            measure();
            send(session, "preconsent");
            send(started - performance.timing.domInteractive, "prepixel");
          }
        })
      );
    }
    if (!allowed()) {
      later(signal, step, () => check(now));
      return;
    }
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "hidden") {
          measure();
          if (allowed()) {
            send(session);
          }
        }
      },
      { signal }
    );
  };
  check(since);
};

export type ReportStatus = (
  event: string,
  status: string,
  value?: string,
  extra?: Record<string, number | string>
) => void;

/** Report once that the page was visible for ten seconds after it was ready. */
export const observeAttention = (signal: AbortSignal, report: ReportStatus) => {
  const start = performance.timing.domContentLoadedEventStart || Date.now();
  const finished = new AbortController();
  let remaining = start + 10_000 - Date.now();
  let cancel: (() => void) | undefined;
  let since = 0;
  const follow = () => {
    if (document.visibilityState === "hidden") {
      if (cancel) {
        cancel();
        cancel = undefined;
        remaining -= Date.now() - since;
      }
    } else if (!cancel) {
      since = Date.now();
      cancel = later(signal, remaining, () => {
        finished.abort();
        report("ttl", "elapsed", "v20260522", { t0: start, to: Date.now() });
      });
    }
  };
  document.addEventListener("visibilitychange", follow, {
    signal: AbortSignal.any([signal, finished.signal]),
  });
  follow();
};
