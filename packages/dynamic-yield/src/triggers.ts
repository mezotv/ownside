import { later } from "@ownside/core/client";
import { fieldsOf, listOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { needsServer } from "./conditions.js";
import type { Round } from "./order.js";
import type { Runtime } from "./runtime.js";
import type { Campaign } from "./site.js";
import { findElements, whenDefined } from "./waiting.js";

const serverTimeout = 3000;
const leaveMargin = 20;
const leaveDelay = 10;
const repeating = new Set(["LeavePage", "ClickOnElement", "HoverOnElement"]);

/** Tell subscribers that the pointer left through the top of the window. */
const watchLeaving = ({ hub, signal }: Runtime) => {
  let cancel: (() => void) | undefined;
  document.addEventListener(
    "mouseout",
    (event) => {
      if (
        !event.relatedTarget &&
        event.clientY <= leaveMargin &&
        !(event.target instanceof HTMLSelectElement)
      ) {
        cancel?.();
        cancel = later(signal, leaveDelay, () =>
          hub.publish("dy-mouse-leave-doc")
        );
      }
    },
    { signal }
  );
  document.addEventListener("mousemove", () => cancel?.(), { signal });
};

const waitsForServer = (
  { isMultiTouch, rules }: Campaign,
  isNewSession: boolean
) =>
  rules.some(({ ruleDisjs, touchPointsDisjs }) =>
    [
      ...listOf(ruleDisjs),
      ...(isMultiTouch ? listOf(touchPointsDisjs) : []),
    ].some((group) =>
      needsServer(String(fieldsOf(group).condType), isNewSession)
    )
  );

/** Hold campaigns until their page events, server data and touch points allow them. */
export const createTriggers = (runtime: Runtime) => {
  const { hub, session, signal, storage } = runtime;
  const checks = new Map<string, () => void>();
  const expired = new Set<string>();
  let isServerReady = false;
  let round = new AbortController();

  const checkAll = () => {
    for (const check of checks.values()) {
      check();
    }
  };
  /** Follow one page event. Returns nothing: hits arrive through `hit`. */
  const follow = (condition: Fields, end: AbortSignal, hit: () => void) => {
    const wanted = String(condition.selectParameter ?? "");
    const subscribe = (topic: string) => {
      hub.on(topic, hit);
      end.addEventListener("abort", () => hub.off(topic, hit));
    };
    const listen = (type: "mousedown" | "mouseover") =>
      document.addEventListener(
        type,
        ({ target }) => {
          try {
            if (target instanceof Element && target.matches(wanted)) {
              hit();
            }
          } catch {
            // The account's selector is not valid.
          }
        },
        { signal: end }
      );
    switch (condition.selectMethod) {
      case "LeavePage": {
        subscribe("dy-mouse-leave-doc");
        break;
      }
      case "SiteEvent": {
        subscribe(`dy-event-${wanted.toLowerCase()}`);
        break;
      }
      case "TimeOnPage": {
        if (Number(wanted) === 0) {
          hit();
        } else {
          later(end, Number(wanted) * 1000, hit);
        }
        break;
      }
      case "WaitForElement": {
        void (async () => {
          const found = await findElements(wanted, {
            delay: 100,
            repeats: -1,
            signal: end,
          });
          if (found.length) {
            hit();
          }
        })();
        break;
      }
      case "WaitForExternalComponent": {
        whenDefined(wanted.split(","), end, hit);
        break;
      }
      case "ClickOnElement": {
        listen("mousedown");
        break;
      }
      case "HoverOnElement": {
        listen("mouseover");
        break;
      }
      default: {
        break;
      }
    }
  };

  return {
    checkAll,
    /** Start a new page view: earlier campaigns no longer wait. */
    restart() {
      round.abort();
      round = new AbortController();
      checks.clear();
    },
    /** Let campaigns go on that waited for the server. */
    serverReady() {
      isServerReady = true;
      checkAll();
    },
    start(ids: string[]) {
      watchLeaving(runtime);
      later(signal, serverTimeout, () => {
        for (const id of ids) {
          expired.add(id);
        }
        checkAll();
      });
    },
    wait(
      id: string,
      campaign: Campaign,
      {
        events,
        internal,
        page,
      }: { events: boolean; internal: boolean; page: Round },
      run: () => void
    ) {
      const end = AbortSignal.any([signal, round.signal]);
      const groups = events
        ? listOf(campaign.pageEventDisjs)
            .map((group) => fieldsOf(group))
            .filter(({ condType }) => condType === "_PageEvent")
        : [];
      const pending = new Set(groups);
      const isSticky =
        (campaign.containsSessionStickiness ||
          campaign.containsVersionStickiness) &&
        !internal &&
        !storage.read("_dyid");
      const usesServer =
        isSticky ||
        ((campaign.ttw ?? 0) > 0 && waitsForServer(campaign, session.isNew));
      const hasDependencies =
        !campaign.isMultiTouch &&
        !campaign.isTouchPoint &&
        Boolean(campaign.campaignDeps?.length);
      let executed = false;
      const check = () => {
        if (
          executed ||
          end.aborted ||
          pending.size ||
          (usesServer && !isServerReady && !expired.has(id)) ||
          (hasDependencies &&
            (!page.canRun(id) ||
              (campaign.subType === "tag" && page.yields(id))))
        ) {
          return;
        }
        executed = true;
        run();
      };
      checks.set(id, check);
      for (const group of groups) {
        for (const condition of listOf(group.conds).map((item) =>
          fieldsOf(item)
        )) {
          follow(condition, end, () => {
            pending.delete(group);
            check();
            if (repeating.has(String(condition.selectMethod))) {
              pending.add(group);
            }
          });
        }
      }
      check();
    },
  };
};
export type Triggers = ReturnType<typeof createTriggers>;
