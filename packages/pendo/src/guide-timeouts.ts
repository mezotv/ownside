import { later } from "@ownside/core/client";

import type { Context } from "./context.js";
import type { GuideDeck } from "./guide-deck.js";
import type { GuideEvents } from "./guide-events.js";
import { isControlled } from "./guide-timing.js";
import type { Step } from "./guide-types.js";
import { isGuideShown } from "./guide-types.js";
import { second } from "./numbers.js";

const asked = new Set(["api", "badge", "dom", "launcher"]);
/** Report guides that should show but do not, when the account asks for it. */
export const createGuideTimeouts = ({
  context: { config, signal },
  deck,
  events,
}: {
  context: Context;
  deck: () => GuideDeck;
  events: GuideEvents;
}) => {
  const over = new WeakSet<Step>();
  let waiting: { cancel: () => void; step: Step } | undefined;
  const stop = () => {
    waiting?.cancel();
    waiting = undefined;
  };
  return {
    start(step: Step, reason: string) {
      const waits =
        config.flag("enableGuideTimeout") &&
        step.progress.seenState !== "active" &&
        !isControlled(step) &&
        !over.has(step) &&
        (step.index === 0 || asked.has(reason)) &&
        waiting?.step !== step &&
        deck().canTime(step);
      if (!waits) {
        return;
      }
      stop();
      const limit = config.number("guideSeenTimeoutLength", 10 * second);
      waiting = {
        cancel: later(signal, limit, () => {
          waiting = undefined;
          if (!isGuideShown(step.guide)) {
            const cause = deck().hasPlace(step) ? "other" : "element";
            events.timedOut(
              step,
              deck().showsOnPage(step) ? cause : "page",
              limit
            );
            over.add(step);
          }
        }),
        step,
      };
    },
    stop,
  };
};
export type GuideTimeouts = ReturnType<typeof createGuideTimeouts>;
