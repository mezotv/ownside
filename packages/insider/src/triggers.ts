import { isPresent } from "@ownside/core/values";

import type { CampaignSettings } from "./campaign-settings.js";
import type { Campaigns } from "./campaigns.js";
import { SECOND } from "./clock.js";
import type { Site } from "./site.js";

/** Exit intent only counts in the upper edge of the window, in CSS pixels. */
const upperEdge = 18;
/** How fast a mobile visitor scrolls up before leaving, in pixels per millisecond. */
const leavingSpeed = 3;
/** Insider checks conditions that no event announces this many times. */
const checks = 26;
const orientationName = "ins-window-orientation";

const polled = [
  "cookieParameter",
  "localStorageParameter",
  "sessionStorageParameter",
  "customRule",
];
const scrolled = [
  "responsiveScroll",
  "responsiveByPercentage",
  "responsiveScrollDownAndUp",
  "responsiveScrollDownGoTop",
  "responsiveCertainElement",
];
const scrolledOnMobile = [
  "mobileBounceByPercentage",
  "mobileBounceByPixel",
  "mobileBounceByScrollDownAndUp",
  "mobileBounceCertainElement",
  "mobileBounceScrollDownGoTop",
];

/** Whether a campaign waits for something that the visitor does. */
export const isBehavioral = ({ cnn }: CampaignSettings) =>
  Boolean(cnn && (cnn.rt || cnn.bn || cnn.s || cnn.b));

const hasCondition = ({ cna }: CampaignSettings, names: string[]) =>
  names.some((name) => cna?.includes(name) ?? false);

const debounced = (signal: AbortSignal, delay: number, task: () => void) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  return () => {
    clearTimeout(timer);
    timer = setTimeout(task, delay);
  };
};
export { debounced };

/** Show campaigns when the visitor does what they wait for. */
export const createTriggers = (
  site: Site,
  campaigns: Campaigns,
  matches: (campaign: CampaignSettings) => boolean
) => {
  const { device, signal, store } = site;
  const waiting = new Map<string, () => void>();
  const active = new Set<string>();
  const conditions = new Set<string>();
  let isLeaving = false;

  /** A campaign that the visitor closed or clicked can show again after a while. */
  const canRepeat = (id: string) => {
    const stored = campaigns.storage(id);
    if (!stored) {
      return true;
    }
    const { closed, joined } = campaigns.status(id);
    return Boolean(stored.closed || stored.joined) && !closed && !joined;
  };
  const run = (onlyRealTime = false) => {
    for (const [id, show] of waiting) {
      const campaign = campaigns.get(id);
      const isSkipped =
        !campaign || campaign.ttt || (onlyRealTime && !campaign.cnn?.rt);
      const isMet =
        !isSkipped &&
        matches(campaign) &&
        !(isPresent(campaign.cna) && !canRepeat(id));
      if (isMet) {
        show();
        waiting.delete(id);
      }
    }
  };
  const leave = () => {
    isLeaving = true;
    run();
  };
  /** Start one kind of listener once, however many campaigns need it. */
  const once = (name: string, start: () => void) => {
    if (!active.has(name)) {
      active.add(name);
      start();
    }
  };

  const followScroll = () =>
    once("scroll", () =>
      document.addEventListener("scroll", debounced(signal, 200, run), {
        signal,
      })
    );
  const followVisibility = () =>
    once("visibility", () =>
      document.addEventListener(
        "visibilitychange",
        () => {
          for (const [id, show] of waiting) {
            const campaign = campaigns.get(id);
            if (campaign?.ttt && matches(campaign)) {
              show();
            }
          }
        },
        { signal }
      )
    );
  const edges = () => {
    const { l: left = 25, r: right = 25 } = site.settings.partner.bns ?? {};
    const width = document.documentElement.clientWidth;
    const first = (width * (left || -1)) / 100;
    const last = (width * (right || -1)) / 100;
    // The close button of the window is on the other side on these systems.
    return /Mac|Linux/u.test(navigator.userAgent) &&
      !/Win|Android|iPhone|iPad|iPod/u.test(navigator.userAgent)
      ? { left: last, right: width - first }
      : { left: first, right: width - last };
  };
  const followMouse = (id: string, task = run) => {
    const limits = edges();
    const stop = new AbortController();
    let previous = 0;
    document.addEventListener(
      "mousemove",
      ({ clientX, clientY }) => {
        if (
          isLeaving ||
          document.querySelector("#ins-coupon-assist") ||
          !canRepeat(id)
        ) {
          return;
        }
        const isOutside = clientX > limits.right || clientX < limits.left;
        if (isOutside && clientY < upperEdge && clientY < previous) {
          isLeaving = true;
          task();
          stop.abort();
        }
        previous = clientY;
      },
      { signal: AbortSignal.any([signal, stop.signal]) }
    );
  };
  const followFastScroll = (task = run) =>
    once("fast", () => {
      let place = document.documentElement.scrollTop + document.body.scrollTop;
      let time = Date.now();
      window.addEventListener(
        "scroll",
        ({ timeStamp }) => {
          const now =
            document.body.scrollTop ||
            (document.scrollingElement?.scrollTop ?? 0);
          const speed = (now - place) / (timeStamp - time);
          if (Number((-speed).toFixed(2)) >= leavingSpeed) {
            isLeaving = true;
            task();
          }
          time = timeStamp;
          place = now;
        },
        { capture: false, signal }
      );
    });
  const turn = () => {
    const { orientation } = window;
    store.set(orientationName, orientation);
  };
  /** The browser bar of a phone appears when its visitor is about to leave. */
  const followSize = (countsTurns: boolean) =>
    once(`size:${String(countsTurns)}`, () => {
      let height = 0;
      const compare = () => {
        const { orientation } = window;
        if (store.get(orientationName) !== orientation) {
          turn();
          if (countsTurns) {
            leave();
          }
          return;
        }
        if (window.innerHeight < height) {
          leave();
        } else {
          height = window.innerHeight;
        }
      };
      turn();
      window.addEventListener("resize", debounced(signal, 500, compare), {
        signal,
      });
    });
  const poll = (id: string, count = 0) => {
    const campaign = campaigns.get(id);
    if (!waiting.has(id) || !campaign || signal.aborted) {
      return;
    }
    if (count > 0 && matches(campaign)) {
      run(true);
    }
    if (count < checks) {
      const timer = setTimeout(
        () => poll(id, count + 1),
        Math.min(count + 1, 5) * SECOND
      );
      signal.addEventListener("abort", () => clearTimeout(timer), {
        once: true,
      });
    }
  };

  const followRealTime = (campaign: CampaignSettings) => {
    run(true);
    if (!campaign.ttt && hasCondition(campaign, polled)) {
      poll(campaign.id);
    }
  };
  const followLeaving = (campaign: CampaignSettings) => {
    const isDesktop = device.platform === "web";
    if (hasCondition(campaign, ["responsiveExitIntent"])) {
      if (isDesktop) {
        followMouse(campaign.id);
      } else {
        followFastScroll();
      }
      return true;
    }
    if (hasCondition(campaign, scrolled)) {
      followScroll();
    }
    if (hasCondition(campaign, ["responsiveScreenSizeOrOrientationChange"])) {
      followSize(true);
      return true;
    }
    if (hasCondition(campaign, ["mobileBounceFastScroll"])) {
      followFastScroll();
      return true;
    }
    if (isDesktop) {
      followMouse(campaign.id);
      return true;
    }
    if (hasCondition(campaign, scrolledOnMobile)) {
      followScroll();
    }
    if (hasCondition(campaign, ["mobileBounceScreenSizeChange"])) {
      followSize(false);
      return true;
    }
    return false;
  };

  return {
    /** True the first time that a rule asks for a name on this page. */
    checkCondition(name: string) {
      const isNew = !conditions.has(name);
      conditions.add(name);
      return isNew;
    },
    get isLeaving() {
      return isLeaving;
    },
    onExitIntent: (id: string, task: () => void) => followMouse(id, task),
    onFastScroll: (task: () => void) => followFastScroll(task),
    /** Check every campaign that still waits. */
    run,
    /** Show a campaign now, or when its condition is met. */
    show(campaign: CampaignSettings, show: () => void) {
      if (!isBehavioral(campaign)) {
        show();
        return;
      }
      waiting.set(campaign.id, show);
      const { b, bn, rt, s } = campaign.cnn ?? {};
      if (rt) {
        followRealTime(campaign);
      }
      if (bn && followLeaving(campaign)) {
        return;
      }
      if (s) {
        followScroll();
      }
      if (b) {
        followVisibility();
      }
    },
  };
};
export type Triggers = ReturnType<typeof createTriggers>;
