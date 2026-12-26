import type { Scope } from "@ownside/widget/scope";

import type { ActivityLog } from "./activity.js";
import { createClickQueue } from "./click-queue.js";
import type { Logger } from "./logger.js";
import { clickContext } from "./page.js";
import type { Pageview } from "./page.js";
import type { Goal, WisepopsSite } from "./site.js";
import type { Visitors } from "./visitor.js";

const ownIds = new Set(["wisepops-feed", "wisp_floating"]);
const isOwn = (node: EventTarget) =>
  node instanceof Element &&
  (ownIds.has(node.id) || node.id.startsWith("wisepops-popup-"));
/** Whether a link or form target opens another window. */
const opensWindow = (target: string | null | undefined) => {
  const name = target?.toLowerCase();
  if (!name || ["_self", "_top", "_parent"].includes(name)) {
    return false;
  }
  return name === "_blank" || target !== window.name;
};
const staysOnPage = (event: MouseEvent, node: Element) => {
  const link = node.closest("a[href], area[href]");
  const { altKey, button, ctrlKey, metaKey, shiftKey } = event;
  if (
    link &&
    (opensWindow(link.getAttribute("target")) ||
      button !== 0 ||
      altKey ||
      ctrlKey ||
      metaKey ||
      shiftKey)
  ) {
    return true;
  }
  const control = node.closest<HTMLButtonElement | HTMLInputElement>(
    "button, input"
  );
  if (!control || !["image", "submit"].includes(control.type)) {
    return false;
  }
  return opensWindow(
    control.getAttribute("formtarget") ?? control.form?.getAttribute("target")
  );
};

interface Parts {
  activity: ActivityLog;
  logger: Logger;
  pageview: Pageview;
  scope: Scope;
  site: WisepopsSite;
  visitor: Visitors;
}

/** Conversions that the account defined by address, by click or by name. */
export const createGoals = ({
  activity,
  logger,
  pageview,
  scope,
  site,
  visitor,
}: Parts) => {
  const goals = site.goals ?? [];
  const queue = createClickQueue(site.siteId);
  let sending: Promise<void> | undefined;

  const convert = (goal: Goal, revenueCents = goal.attributeRevenue) =>
    activity.track("CONVERSION", {
      goalId: goal.hash,
      revenueCents: revenueCents ?? undefined,
    });
  const convertClick = (goal: Goal, stays: boolean) => {
    const context = clickContext(pageview);
    const revenueCents = goal.attributeRevenue ?? undefined;
    const payload = { goalId: goal.hash, revenueCents };
    if (stays) {
      activity.track("CONVERSION", payload);
      return;
    }
    // The next page sends this click when the visitor is still unknown here.
    const kept =
      !visitor.current() &&
      queue.add({
        context,
        count: 1,
        goalHash: goal.hash,
        timestamp: Date.now(),
        ...(revenueCents === undefined ? undefined : { revenueCents }),
      });
    if (!kept) {
      activity.track("CONVERSION", payload, context);
    }
  };
  const matches = ({ hash, trackSelector, trackUrl }: Goal, node: Element) => {
    if (trackUrl && !location.href.includes(trackUrl)) {
      return false;
    }
    try {
      if (trackSelector?.trim()) {
        return node.closest(trackSelector) !== null;
      }
    } catch {
      // The account can save a selector that no browser accepts.
    }
    logger.log("warn", "Invalid click goal selector", { goalHash: hash });
    return false;
  };
  const clickGoals = goals.filter(({ type }) => type === "CLICK");
  if (clickGoals.length) {
    scope.listen(
      document,
      "click",
      (event) => {
        const path = event.composedPath();
        const node = path.find((entry) => entry instanceof Element);
        if (!event.isTrusted || !node || path.some(isOwn)) {
          return;
        }
        for (const goal of clickGoals) {
          if (matches(goal, node)) {
            convertClick(goal, staysOnPage(event, node));
          }
        }
      },
      { capture: true }
    );
  }
  const sendPending = async () => {
    const clicks = queue.peek();
    if (!clicks.length) {
      return;
    }
    try {
      await activity.sendAll(
        clicks.flatMap(({ context, count, goalHash, revenueCents }) =>
          Array.from({ length: count }, () => ({
            context,
            payload: { goalId: goalHash, revenueCents },
            type: "CONVERSION" as const,
          }))
        )
      );
      queue.remove(clicks);
    } catch {
      logger.log("warn", "Pending click conversions are kept for a retry");
    }
  };
  return {
    convert,
    find: (hash: string | null) => goals.find((goal) => goal.hash === hash),
    /** Convert the goals that name the current address. */
    matchAddress() {
      for (const goal of goals) {
        if (
          goal.type === "URL" &&
          location.href.includes(String(goal.trackUrl))
        ) {
          convert(goal);
        }
      }
    },
    /** Send the clicks of an earlier page. */
    async sendPending() {
      if (visitor.current()) {
        sending ??= sendPending();
        await sending;
        sending = undefined;
      }
    },
    subscribed() {
      const goal = goals.find(({ type }) => type === "WEB_PUSH_SUBSCRIPTION");
      if (goal) {
        activity.track("CONVERSION", { goalId: goal.hash });
      }
    },
  };
};
export type Goals = ReturnType<typeof createGoals>;
