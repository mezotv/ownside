import { compact, fieldsOf, listOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { App } from "./app.js";
import { services } from "./config.js";
import type { Call } from "./http.js";
import { keys } from "./storage.js";

const minimumTime = 1000;
const json = { "Content-Type": "application/json; charset=utf-8" };

export interface FlowStart {
  id: string;
  label: string;
  language: string;
  /** Run without counting it or creating a ticket. */
  preview: boolean;
}
export interface FlowAnswer {
  actions: Fields[];
  canGoBack: boolean;
  done: boolean;
}
interface Handlers {
  onAnswer: (answer: FlowAnswer) => void;
  /** The step failed. It can only run again when `retry` is true. */
  onFailed: (retry: boolean) => void;
}

/** Run one flow of the account on the service, step by step. */
export const createFlowClient = (
  app: App,
  flow: FlowStart,
  signal: AbortSignal,
  handlers: Handlers
) => {
  const { account, http, portal, storage } = app;
  let execution = "";
  let needsToken = false;
  let last: Call | undefined;

  const run = async (call: Call) => {
    last = call;
    const [answer] = await Promise.all([
      http.send({ ...call, retry: false }),
      http.pause(minimumTime),
    ]);
    if (signal.aborted) {
      return;
    }
    if (!answer.ok) {
      // The service already handled a step that conflicts with a newer one.
      if (answer.status !== 409) {
        handlers.onFailed(answer.status !== 400 && answer.status !== 404);
      }
      return;
    }
    const source = fieldsOf(answer.value);
    execution = textOf(source.execution_id) ?? execution;
    needsToken = source.needs_auth === true || needsToken;
    handlers.onAnswer({
      actions: listOf(source.channel_actions).map(fieldsOf),
      canGoBack: source.can_go_back === true,
      done: source.done === true,
    });
  };
  return {
    get execution() {
      return execution;
    },
    retry() {
      if (last) {
        void run(last);
      }
    },
    send(event: Fields) {
      const token = needsToken && storage.get(keys.flowsToken);
      void run({
        body: { event, execution_id: execution },
        headers: {
          ...json,
          ...(token && { Authorization: `Bearer ${token}` }),
        },
        method: "POST",
        url: `${services.flows}/executions/send`,
      });
    },
    setToken: (token: string) => storage.set(keys.flowsToken, token),
    start() {
      void run({
        body: compact({
          channel: "chat",
          channel_integration_id: account.integrationId,
          channel_language: flow.language || app.texts.language,
          configuration_id: flow.id,
          preview_mode: flow.preview || undefined,
          shop_integration_id: account.shopIntegrationId,
          shop_name: account.shopName,
          shop_type: account.shopType,
          time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          user_journey_id: portal.journey(),
        }),
        headers: json,
        method: "POST",
        url: `${services.flows}/executions/start`,
      });
    },
  };
};
export type FlowClient = ReturnType<typeof createFlowClient>;
