import type { Fields } from "@ownside/core/values";

import { formType, isAssistant, isAutomated } from "./content.js";
import type { StoredMessage } from "./content.js";
import type { Track } from "./tracking.js";

const settleTime = 500;
/** Parts that become visible this close to each other appeared together. */
const frame = 50;
const share = 0.5;

interface Step {
  event: string;
  metadata: Fields;
}

/** Which kind of answer a message on screen counts as. Simple bots count as none. */
export const describeSight = (message: StoredMessage): Step | undefined => {
  if (!message.fromAgent || formType(message) || message.number === undefined) {
    return undefined;
  }
  if (isAssistant(message)) {
    return {
      event: "ai-agent-message-seen",
      metadata: { messages: [{ id: String(message.number) }] },
    };
  }
  return isAutomated(message)
    ? undefined
    : { event: "human-agent-message-seen", metadata: { messages: [] } };
};

interface Options {
  /** The list that holds one element for each message. */
  list: () => Element;
  isOn: boolean;
  signal: AbortSignal;
  track: Track;
}

interface Watched {
  observer: IntersectionObserver;
  sight: {
    node: Element;
    /** When the part became visible. */
    since: number | undefined;
    timer: ReturnType<typeof setTimeout> | undefined;
  };
  step: Step;
}

/** Report parts of the conversation that stay half visible for a moment, once each. */
export const createSight = ({ isOn, list, signal, track }: Options) => {
  const done = new Set<string>();
  const waiting = new Map<string, Watched>();
  /** The last answer with follow-up questions, which often has no text itself. */
  let asked: { id: string; place: string; step: Step } | undefined;
  const works = isOn && "IntersectionObserver" in window;
  const once = (key: string, { event, metadata }: Step) => {
    if (!done.has(key)) {
      done.add(key);
      track(event, { metadata });
    }
  };

  const stop = ({ observer, sight }: Watched) => {
    clearTimeout(sight.timer);
    observer.disconnect();
  };
  /** Parts that appeared together count in the order of the conversation. */
  const settle = (last: Watched["sight"]) => {
    for (const [key, watched] of waiting) {
      const { sight, step } = watched;
      const isLast = sight === last;
      if (isLast || (sight.since ?? Infinity) - (last.since ?? 0) < frame) {
        stop(watched);
        waiting.delete(key);
        once(key, step);
      }
      if (isLast) {
        return;
      }
    }
  };
  const watch = (node: Element, key: string, step: Step) => {
    const known = waiting.get(key);
    if (!works || done.has(key) || known?.sight.node === node) {
      return;
    }
    if (known) {
      // A redrawn part was visible before, so its time goes on.
      known.observer.unobserve(known.sight.node);
      known.sight.node = node;
      known.observer.observe(node);
      return;
    }
    const sight: Watched["sight"] = {
      node,
      since: undefined,
      timer: undefined,
    };
    const observer = new IntersectionObserver(
      (entries) => {
        const last = entries.findLast(({ target }) => target === sight.node);
        if (last?.isIntersecting && sight.since === undefined) {
          sight.since = last.time;
          sight.timer = setTimeout(() => settle(sight), settleTime);
        } else if (last && !last.isIntersecting) {
          clearTimeout(sight.timer);
          sight.since = undefined;
        }
      },
      { root: list().parentElement, threshold: share }
    );
    waiting.set(key, { observer, sight, step });
    observer.observe(node);
  };
  signal.addEventListener(
    "abort",
    () => {
      for (const watched of waiting.values()) {
        stop(watched);
      }
    },
    { once: true }
  );
  const nodeOf = (id: string) =>
    list().querySelector(`[data-id="${CSS.escape(id)}"]`);

  return {
    /** Look at every answer that is drawn now. */
    check(messages: readonly StoredMessage[]) {
      if (!works) {
        return;
      }
      for (const message of messages) {
        const step = describeSight(message);
        const isAsking = asked?.id === String(message.number);
        const node = nodeOf(isAsking && asked ? asked.place : message.id);
        if (asked && isAsking && node) {
          watch(node, `smart-follow-ups-seen-${asked.id}`, asked.step);
        }
        if (step && node) {
          watch(node, `${step.event}-${message.id}`, step);
        }
      }
    },
    /** Follow-up questions count once when they appear, and once when seen. */
    followUps(id: string, texts: readonly string[], place: string) {
      if (!isOn) {
        return;
      }
      const metadata: Fields = {
        messages: [{ id }],
        smartFollowUps: texts.map((name) => ({ name })),
      };
      const appeared = "smart-follow-ups-impression";
      once(`${appeared}-${id}`, { event: appeared, metadata });
      asked = {
        id,
        place,
        step: { event: "smart-follow-ups-seen", metadata },
      };
    },
    /** Products of one message count once when they are seen. */
    products(messageId: string, event: string, ids: readonly string[]) {
      const node = nodeOf(messageId);
      if (node) {
        watch(node, `${event}-${messageId}`, {
          event,
          metadata: { products: ids.map((id) => ({ id })) },
        });
      }
    },
  };
};
export type Sight = ReturnType<typeof createSight>;
