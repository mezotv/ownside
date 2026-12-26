import { fieldsOf, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { parseUrl } from "./protocol.js";
import { schedulerParts } from "./scheduler-links.js";
import { whenVisible } from "./visibility.js";

const events = [
  "availability_changed",
  "closed",
  "displayed",
  "meeting_booked",
  "meeting_cancelled",
  "meeting_timeout",
  "slots_ready",
] as const;
export type SchedulerEvent = (typeof events)[number];
export type SchedulerHandler = (payload: Fields) => void;
interface Message {
  mountId: string | undefined;
  payload: Fields;
  type: SchedulerEvent;
}
/** These messages come from any scheduler in the frame, so they must name it. */
const descriptive = new Set<SchedulerEvent>([
  "availability_changed",
  "displayed",
  "slots_ready",
]);

const parseMessage = (data: Value): Message | undefined => {
  const { mountId, payload, source, type } = fieldsOf(data);
  const known = events.find((event) => event === type);
  return source === "dft-scheduler" && known
    ? {
        mountId: isText(mountId) ? mountId : undefined,
        payload: fieldsOf(payload),
        type: known,
      }
    : undefined;
};
export interface FrameFacts {
  executionId?: string | undefined;
  /** The frame showed another page before. */
  isReused: boolean;
}
interface Listener {
  frame: HTMLIFrameElement | undefined;
  handler: SchedulerHandler;
  /** Report available times before the visitor can see them. */
  isEager: boolean;
  signal: AbortSignal;
  src: string | undefined;
  type: SchedulerEvent;
}
interface ListenOptions {
  frame?: HTMLIFrameElement;
  isEager?: boolean;
  signal: AbortSignal;
}

const execution = (
  { executionId, isReused }: FrameFacts,
  { mountId, payload, type }: Message,
  named: string | null | undefined
) => {
  const expected = named ?? executionId;
  if (isReused && !expected && !mountId) {
    return "missing_execution_id";
  }
  const mustMatch =
    type === "slots_ready" ||
    isReused ||
    payload.workflowExecutionId !== undefined;
  return expected && mustMatch && payload.workflowExecutionId !== expected
    ? "execution_mismatch"
    : undefined;
};
/** Say why a message does not belong to the scheduler that the frame should show. */
const mismatch = (
  frame: HTMLIFrameElement,
  message: Message,
  known: FrameFacts
) => {
  const { mountId, payload, type } = message;
  const query = parseUrl(frame.src)?.searchParams;
  const expected = query?.get("pixelMountId");
  if (mountId && expected && mountId !== expected) {
    return "mount_mismatch";
  }
  if (!descriptive.has(type)) {
    return expected && known.isReused && !mountId
      ? "missing_mount_id"
      : undefined;
  }
  const parts = schedulerParts(frame.src);
  if (
    parts &&
    (payload.orgSlug !== parts.orgSlug ||
      payload.bookingParam !== parts.bookingParam)
  ) {
    return "scheduler_mismatch";
  }
  return execution(known, message, query?.get("workflowExecutionId"));
};

/** Pass messages from scheduler frames to their listeners. */
export const schedulerBus = (
  lifetime: AbortSignal,
  reject: (reason: string) => void
) => {
  let origins = new Set<string>();
  const listeners = new Set<Listener>();
  const pinned = new Map<HTMLIFrameElement, { isReported: boolean }>();
  const facts = new WeakMap<HTMLIFrameElement, FrameFacts>();
  const refusals = new WeakMap<HTMLIFrameElement, Record<string, number>>();

  const accepts = (frame: HTMLIFrameElement, message: Message) => {
    const known = facts.get(frame) ?? { isReused: false };
    const reason = mismatch(frame, message, known);
    if (reason) {
      const counts = refusals.get(frame) ?? {};
      counts[reason] = Math.min(100, (counts[reason] ?? 0) + 1);
      refusals.set(frame, counts);
    }
    return !reason;
  };
  /** While a scheduler of this client is open, other frames are ignored. */
  const isForeign = (source: MessageEventSource | null) => {
    const open = [...pinned].filter(([frame]) => frame.isConnected);
    if (
      open.length === 0 ||
      open.some(([frame]) => source && frame.contentWindow === source)
    ) {
      return false;
    }
    const unreported = open.find(([, pin]) => !pin.isReported)?.[1];
    if (unreported) {
      unreported.isReported = true;
      reject("scheduler_message_rejected");
    }
    return true;
  };
  const deliver = (
    frame: HTMLIFrameElement | undefined,
    { payload, type }: Message
  ) => {
    for (const listener of listeners) {
      const { handler, isEager, signal, src } = listener;
      const isAddressed =
        listener.type === type &&
        (!listener.frame || (listener.frame === frame && frame.src === src));
      const run = () => {
        try {
          if (!signal.aborted) {
            handler(payload);
          }
        } catch (error) {
          reportError(error);
        }
      };
      if (isAddressed && frame && type === "slots_ready" && !isEager) {
        whenVisible(signal, frame, run);
      } else if (isAddressed) {
        run();
      }
    }
  };
  window.addEventListener(
    "message",
    ({ data, origin, source }: MessageEvent<Value>) => {
      if (!origins.has(origin)) {
        return;
      }
      const message = parseMessage(data);
      if (!message || isForeign(source)) {
        return;
      }
      const frame = [...document.querySelectorAll("iframe"), ...pinned.keys()]
        .filter(({ contentWindow }) => contentWindow)
        .find(({ contentWindow }) => contentWindow === source);
      const isTrusted =
        !frame ||
        ((!frame.src || parseUrl(frame.src)?.origin === origin) &&
          accepts(frame, message));
      if (isTrusted) {
        deliver(frame, message);
      }
    },
    { signal: lifetime }
  );
  return {
    /** Check a message that closes a scheduler, which comes in another format. */
    acceptsClose: (frame: HTMLIFrameElement, mountId: string | undefined) =>
      accepts(frame, { mountId, payload: {}, type: "closed" }),
    allow: (origin: string) => {
      origins.add(origin);
    },
    /** Tell which workflow run the scheduler in a frame belongs to. */
    describe(frame: HTMLIFrameElement, more: Partial<FrameFacts>) {
      facts.set(frame, {
        isReused: false,
        ...facts.get(frame),
        ...more,
      });
    },
    listen(
      type: SchedulerEvent,
      handler: SchedulerHandler,
      { frame, isEager = false, signal }: ListenOptions
    ) {
      const listener: Listener = {
        frame,
        handler,
        isEager,
        signal,
        src: frame?.src,
        type,
      };
      if (!signal.aborted) {
        listeners.add(listener);
        signal.addEventListener("abort", () => listeners.delete(listener), {
          once: true,
        });
      }
    },
    pin(frame: HTMLIFrameElement, isReused: boolean, signal: AbortSignal) {
      pinned.set(frame, { isReported: false });
      facts.set(frame, { isReused });
      refusals.delete(frame);
      signal.addEventListener("abort", () => pinned.delete(frame), {
        once: true,
      });
    },
    refusals: (frame: HTMLIFrameElement) => refusals.get(frame) ?? {},
    setOrigins(next: string[]) {
      origins = new Set(next.filter(Boolean));
    },
  };
};
export type SchedulerBus = ReturnType<typeof schedulerBus>;
