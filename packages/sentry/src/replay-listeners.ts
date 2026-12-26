import type { Client } from "./client.js";
import { objectOf, inspect, member } from "./detail.js";
import type { EventHint, SentryEvent } from "./events.js";
import { watchDom } from "./instrument-dom.js";
import type { DomSignal } from "./instrument-dom.js";
import { watchHistory } from "./instrument-history.js";
import type { ReplayEngine } from "./replay-engine.js";
import { createBreadcrumb, fromScopeBreadcrumb } from "./replay-events.js";
import { watchReplayRequests } from "./replay-network.js";
import { interactiveParent } from "./replay-nodes.js";
import { unableToSend } from "./replay-send.js";
import type { TransportResponse } from "./transport.js";

const hydrationCodes =
  /(?:reactjs\.org\/docs\/error-decoder\.html\?invariant=|react\.dev\/errors\/)(?:418|419|422|423|425)/u;
const hydrationTexts =
  /does not match server-rendered HTML|Hydration failed because/iu;

const isTyping = (target: EventTarget) =>
  target instanceof HTMLInputElement ||
  target instanceof HTMLTextAreaElement ||
  (target instanceof HTMLElement && target.isContentEditable);

const pressed = (engine: ReplayEngine, event: KeyboardEvent) => {
  engine.keyPressed();
  const { altKey, ctrlKey, key, metaKey, shiftKey, target } = event;
  const modified = metaKey || ctrlKey || altKey;
  if (target && !isTyping(target) && key && (modified || key.length > 1)) {
    engine.addBreadcrumb(
      engine.describer.breadcrumb("ui.keyDown", target, {
        altKey,
        ctrlKey,
        key,
        metaKey,
        shiftKey,
      })
    );
  }
};
const interacted = (engine: ReplayEngine, { event, name }: DomSignal) => {
  if (!engine.enabled) {
    return;
  }
  const element = interactiveParent(event.target);
  const target = name === "click" && element ? element : event.target;
  const breadcrumb = engine.describer.breadcrumb(`ui.${name}`, target);
  if (
    event instanceof MouseEvent &&
    element &&
    !(event.altKey || event.metaKey || event.ctrlKey || event.shiftKey)
  ) {
    engine.clicks?.add(breadcrumb, element);
  }
  engine.addBreadcrumb(breadcrumb);
};

/** Listeners that only run while a replay is recorded. */
const watchPage = (client: Client, engine: ReplayEngine) => () => {
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, client.hub.signal]);
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "visible") {
        engine.returned();
      } else {
        engine.leave();
      }
    },
    { signal }
  );
  window.addEventListener(
    "blur",
    () => engine.leave(createBreadcrumb({ category: "ui.blur" })),
    { signal }
  );
  window.addEventListener(
    "focus",
    () => engine.returned(createBreadcrumb({ category: "ui.focus" })),
    { signal }
  );
  window.addEventListener("keydown", (event) => pressed(engine, event), {
    signal,
  });
  return () => {
    controller.abort();
    engine.clicks?.stop();
  };
};

const isRecorderError = (event: SentryEvent, hint: EventHint) =>
  Boolean(
    event.exception?.values?.length &&
    member(inspect(hint.originalException), "__rrweb__")
  );
/** Whether an error starts the upload of the last minute. */
const samplesBuffer = (engine: ReplayEngine, event: SentryEvent) =>
  engine.mode === "buffer" &&
  event.message !== unableToSend &&
  event.exception !== undefined &&
  !event.type &&
  Math.random() < engine.settings.errorSampleRate;

const linkFeedback = (engine: ReplayEngine, event: SentryEvent) => {
  const feedback = objectOf(event.contexts?.feedback);
  const { replay_id: chosen }: { replay_id?: string } = feedback;
  if (!chosen || chosen === engine.id) {
    void engine.flushSoon();
    feedback.replay_id = engine.id;
    engine.addFeedback(event.event_id, event.timestamp);
  }
  return event;
};
const process = (
  engine: ReplayEngine,
  event: SentryEvent,
  hint: EventHint
): SentryEvent | null => {
  if (engine.expired) {
    engine.linkTrace();
  }
  if (!engine.enabled || engine.paused) {
    return event;
  }
  if (event.type === "replay_event") {
    Reflect.deleteProperty(event, "breadcrumbs");
    return event;
  }
  if (event.type === "profile") {
    return event;
  }
  if (!engine.check()) {
    engine.linkTrace();
    return event;
  }
  if (event.type === "feedback") {
    return linkFeedback(engine, event);
  }
  if (
    !event.type &&
    isRecorderError(event, hint) &&
    !engine.settings._experiments.captureExceptions
  ) {
    return null;
  }
  const chosen = samplesBuffer(engine, event);
  if (chosen || engine.mode === "session") {
    event.tags = { ...event.tags, replayId: engine.id };
  }
  if (chosen) {
    engine.markDirty();
  }
  return event;
};

const sent = (
  engine: ReplayEngine,
  event: SentryEvent,
  { statusCode = 0 }: TransportResponse
) => {
  if (!engine.enabled || statusCode < 200 || statusCode >= 300) {
    return;
  }
  if (event.type === "transaction") {
    engine.addSegment(event.contexts?.trace?.trace_id, event.transaction);
    return;
  }
  if (event.type) {
    return;
  }
  engine.addErrorId(event.event_id);
  if (engine.mode !== "buffer" || !event.tags?.replayId) {
    return;
  }
  if (engine.settings.beforeErrorSampling?.(event) !== false) {
    setTimeout(() => {
      void engine.send();
    }, 0);
  }
};

const watchFeedback = (client: Client, engine: ReplayEngine) => {
  // The widget may stay open for long, so keep the replay from when it opened.
  let opened: string | undefined;
  const link = async (event: SentryEvent, include: boolean | undefined) => {
    if (!include || !event.contexts?.feedback) {
      return;
    }
    const feedback: { replay_id?: string; source?: string } = objectOf(
      event.contexts.feedback
    );
    if (feedback.source === "widget" && opened) {
      feedback.replay_id = opened;
      opened = undefined;
      return;
    }
    const { id } = engine;
    if (engine.enabled && id) {
      if (feedback.source === "api") {
        await engine.send();
      }
      feedback.replay_id = id;
    }
  };
  client.on("beforeSendFeedback", (event, hint) => {
    void link(event, hint.includeReplay);
  });
  client.on("openFeedbackWidget", async () => {
    opened = undefined;
    await engine.send();
    opened = engine.enabled ? engine.id : undefined;
  });
};

/** Connect a replay to the page, to the events of its client and to traces. */
export const connectReplay = (client: Client, engine: ReplayEngine) => {
  const { hub } = client;
  engine.listen = watchPage(client, engine);
  watchDom(hub, (signal) => interacted(engine, signal));
  watchHistory(hub, ({ from, to }) => {
    if (engine.enabled) {
      engine.navigated(from, to);
    }
  });
  client.on("beforeAddBreadcrumb", (breadcrumb) => {
    const entry = engine.enabled ? fromScopeBreadcrumb(breadcrumb) : undefined;
    if (entry) {
      engine.addBreadcrumb(entry);
    }
  });
  watchReplayRequests(client, engine.settings, (span) => {
    if (engine.enabled) {
      engine.addSpan(span);
    }
  });
  hub.isolationScope.addEventProcessor(
    Object.assign(
      (event: SentryEvent, hint: EventHint) => process(engine, event, hint),
      { id: "Replay" }
    )
  );
  client.on("beforeSendEvent", (event) => {
    const text = event.exception?.values?.[0]?.value ?? "";
    if (
      engine.enabled &&
      !event.type &&
      (hydrationCodes.test(text) || hydrationTexts.test(text))
    ) {
      engine.addBreadcrumb(
        createBreadcrumb({
          category: "replay.hydrate-error",
          data: { url: location.href },
        })
      );
    }
  });
  client.on("afterSendEvent", (event, response) =>
    sent(engine, event, response)
  );
  client.on("createDsc", (context) => {
    const { id } = engine;
    if (id && engine.enabled && engine.mode === "session" && engine.check()) {
      context.replay_id = id;
    }
  });
  client.on("processSegmentSpan", (span) => {
    if (engine.enabled) {
      engine.addSegment(span.trace_id, span.name);
    }
  });
  watchFeedback(client, engine);
};
