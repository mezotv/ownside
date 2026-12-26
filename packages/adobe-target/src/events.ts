import { DeclinedError } from "./consent.js";
import { createEvent } from "./event.js";
import type { SdkEvent } from "./event.js";
import type { Contribution, EventDraft, Responder, Undo } from "./extension.js";
import type { HookRunner } from "./hooks.js";
import { pageScope } from "./propositions.js";
import { createRequest } from "./requests.js";
import type { AnswerOptions, Runtime, SendOptions } from "./runtime.js";

const canceled =
  "Event was canceled because the onBeforeEventSend callback returned false.";

/** Prepare events with every feature and send them once consent allows it. */
export const createEvents = (
  {
    config,
    consent,
    edge,
    logger,
    signal,
  }: Omit<Runtime, "createEvent" | "decide" | "sendAnswer" | "sendEvent">,
  hooks: HookRunner
) => {
  const drafting = async (
    draft: Omit<EventDraft, "onFailure" | "onResponse">
  ) => {
    const onFailure: Undo[] = [];
    const onResponse: Responder[] = [];
    await hooks.run("event", (feature) =>
      feature.event?.({
        ...draft,
        onFailure: (undo) => onFailure.push(undo),
        onResponse: (responder) => onResponse.push(responder),
      })
    );
    return { onFailure, onResponse };
  };
  const undoAll = async (undo: Undo[]) => {
    await Promise.allSettled([
      ...undo.map(async (task) => await task()),
      hooks.run("failure", (feature) => feature.failure?.()),
    ]);
  };
  return {
    createEvent,
    async sendAnswer(event: SdkEvent, answer: AnswerOptions) {
      const { body, headers, personalization, renderDecisions } = answer;
      const { onResponse } = await drafting({
        decisionScopes: [pageScope],
        event,
        personalization,
        renderDecisions,
      });
      return await edge.accept(
        createRequest({ events: [event] }),
        body,
        (name) => {
          const value = headers[name];
          return value === undefined ? undefined : String(value);
        },
        { onResponse }
      );
    },
    async sendEvent(
      event: SdkEvent,
      { overrides, ...options }: SendOptions = {}
    ): Promise<Contribution> {
      const request = createRequest({
        events: [event],
        overrides: [config.edgeConfigOverrides, overrides],
      });
      const callbacks = await drafting({ ...options, event });
      await consent.granted();
      signal.throwIfAborted();
      let accepted: boolean;
      try {
        accepted = event.finalize(config.onBeforeEventSend);
      } catch (error) {
        await undoAll(callbacks.onFailure);
        throw error;
      }
      if (!accepted) {
        logger.info(canceled);
        await undoAll(callbacks.onFailure);
        return {};
      }
      return await edge.send(request, callbacks);
    },
  };
};

export const isDeclined = (error: Error | null | undefined) =>
  error instanceof DeclinedError;
