import { later } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf } from "@ownside/core/values";

import type { Context } from "./context.js";
import { inOrder } from "./field-order.js";
import { isEmbedded, pollTypes } from "./guide-model.js";
import type { Guide, Step } from "./guide-types.js";
import { second } from "./numbers.js";
import type { TrackedEvent } from "./topics.js";

const flushDelay = second / 2;
const order =
  "guide_id guide_step_id seen_reason reason language duration destination_step_id dismiss_count snooze_duration ui_element_id ui_element_type ui_element_actions";
export interface PollAnswer {
  pollId: string;
  value: Value;
}
const bySource = [
  (event: Fields) => event.visitor_id,
  (event: Fields) => fieldsOf(event.props).source,
];

/** What the server and this browser said about a step before it showed. */
type SeenStates = (guideId: string, stepId: string) => Fields | undefined;
interface SendOptions {
  /** The visitor never saw the step, so it took no time. */
  isInstant?: boolean;
  text?: Value;
}
const startReason = ({ steps }: Guide) => steps[0]?.progress.seenReason;
/** Report what a visitor sees of guides and what they do with them. */
export const createGuideEvents = ({
  config,
  consent,
  events,
  hub,
  signal,
}: Context) => {
  const queue = events.addQueue("guide", bySource);
  const polls = events.addQueue("poll", bySource);
  let cancel: (() => void) | undefined;
  let seenStates: SeenStates | undefined;
  let labelOf: ((id: Value) => Value) | undefined;
  const create = (type: string, step: Step, props: Fields): TrackedEvent => {
    const { language } = step.guide;
    return inOrder(
      "type visitor_id account_id browser_time",
      events.create(
        type,
        inOrder(order, {
          guide_id: step.guide.id,
          guide_step_id: step.id,
          ...(language !== undefined && { language }),
          ...props,
        })
      )
    );
  };
  const flushSoon = () => {
    cancel?.();
    cancel = later(signal, flushDelay, () => queue.flush());
  };
  const send = (
    type: string,
    step: Step,
    props: Fields,
    { isInstant = false, text }: SendOptions = {}
  ) => {
    const event = create(type, step, props);
    const seenAt = step.progress.lastSeenAt;
    event.props.duration ??= isInstant || !seenAt ? 0 : Date.now() - seenAt;
    if (text !== undefined) {
      event.props.ui_element_text = text;
    }
    if (
      consent.allowsGuideEvent(type) &&
      hub.trigger("eventCaptured", { tracked: event })
    ) {
      events.number(event);
      queue.push(event);
      flushSoon();
    }
    hub.trigger("guideEvent", event);
  };
  return {
    activity: (step: Step, props: Fields) =>
      send("guideActivity", step, props, {
        text: labelOf?.(props.ui_element_id),
      }),
    advanced(
      step: Step,
      {
        destination,
        dismissals,
        reason = startReason(step.guide),
        skipped = false,
      }: {
        destination?: string | undefined;
        dismissals?: number | undefined;
        reason?: string | undefined;
        /** The visitor never saw this step. */
        skipped?: boolean;
      }
    ) {
      send(
        "guideAdvanced",
        step,
        {
          seen_reason: reason,
          ...(destination && { destination_step_id: destination }),
          ...(dismissals !== undefined && { dismiss_count: dismissals }),
        },
        { isInstant: skipped }
      );
    },
    announced(step: Step) {
      send("guideSeen", step, {
        duration: 0,
        last_updated_at: step.data.lastUpdatedAt,
        reason: "whatsnew",
      });
      send("guideAdvanced", step, { seen_reason: "advanced" });
    },
    /** Answers go out at once, because the step closes right after them. */
    answered(
      step: Step,
      answers: PollAnswer[],
      shownAt: number,
      more?: Fields
    ) {
      for (const { pollId, value } of answers) {
        const { type } = fieldsOf(
          step.guide.polls.find(({ id }) => id === pollId)?.attributes
        );
        const event = create("pollResponse", step, {});
        Object.assign(
          event.props,
          { poll_id: pollId, poll_response: value },
          {
            duration:
              Date.now() - (shownAt || Number(step.progress.lastSeenAt)),
          },
          more,
          type ? { poll_type: type } : undefined
        );
        if (
          consent.allowsGuideEvent("pollResponse") &&
          hub.trigger("eventCaptured", { tracked: event })
        ) {
          events.number(event);
          polls.push(event);
        }
        hub.trigger("guideEvent", event);
      }
      polls.flush();
    },
    dismissed: (step: Step, dismissals: number) =>
      send("guideDismissed", step, {
        dismiss_count: dismissals,
        seen_reason: startReason(step.guide),
      }),
    notSeen(step: Step, reason: string) {
      const types = pollTypes(step);
      send("guideNotSeen", step, {
        reason,
        ...(types && { step_poll_types: types }),
      });
    },
    seen(step: Step, reason: string) {
      const types = pollTypes(step);
      // A guide inside the page shows again on every page that has its place.
      const isRepeat =
        isEmbedded(step.guide) &&
        Boolean(step.progress.lastSeenAt) &&
        !config.flag("enableAllEmbeddedGuideEvents");
      if (isRepeat) {
        return;
      }
      send("guideSeen", step, {
        color_mode: step.isDark ? "dark" : "default",
        duration: 0,
        last_updated_at: step.data.lastUpdatedAt,
        reason,
        ...(types && { step_poll_types: types }),
        ...(["auto", "continue"].includes(reason) &&
          seenStates?.(step.guide.id, step.id)),
      });
    },
    snoozeCanceled: (step: Step, reason: string) =>
      send(
        "guideSnoozeCanceled",
        step,
        { seen_reason: reason },
        {
          isInstant: true,
        }
      ),
    snoozed: (step: Step, duration: Value) =>
      send("guideSnoozed", step, {
        seen_reason: startReason(step.guide),
        snooze_duration: duration,
      }),
    timedOut: (step: Step, reason: string, limit: number) =>
      send("guideTimeout", step, {
        guideSeenTimeoutLength: limit,
        seen_reason: reason,
      }),
    useLabels(read: typeof labelOf) {
      labelOf = read;
    },
    useSeenStates(read: SeenStates) {
      seenStates = read;
    },
  };
};
export type GuideEvents = ReturnType<typeof createGuideEvents>;
