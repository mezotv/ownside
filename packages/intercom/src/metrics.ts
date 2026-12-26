import { quietly } from "@ownside/core/async";
import { every } from "@ownside/core/client";
import { fieldsOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { build } from "./build.js";
import { allowsMetrics } from "./cookies.js";
import type { Session } from "./session.js";
import { redactUrl } from "./settings.js";

const batchSize = 100;
const interval = 30_000;
const attempts = 5;

/** Action, object, place and context of a metric. */
export type MetricName = readonly [
  action: string,
  object: string,
  place?: string,
  context?: Fields | string | null,
];

/** Reports about sales name the visitor, so that the service can credit them. */
const isSale = (metric: Fields) => {
  const facts = fieldsOf(metric.metadata);
  return (
    facts.action === "clicked" &&
    Boolean(facts.conversation_id) &&
    (facts.object === "carousel_card" ||
      facts.object === "carousel_card_cta" ||
      (facts.object === "link" && facts.is_checkout_link === true))
  );
};

/** Collect how the messenger is used, and send it in batches. */
export const createMetrics = (
  session: Session,
  signal: AbortSignal,
  user: () => Fields,
  layout: () => string | undefined
) => {
  let queue: Fields[] = [];
  let failures = 0;
  const add = (
    [action, object, place = "messenger", context = ""]: MetricName,
    extra: Fields = {},
    name = "m4_metric"
  ) => {
    const person = user();
    if (!allowsMetrics(person)) {
      return;
    }
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    queue.push({
      id: crypto.randomUUID(),
      name,
      created_at: Math.round(Date.now() / 1000),
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      metadata: {
        user_id: person.id ?? null,
        action,
        object,
        place,
        context,
        messenger_layout: layout(),
        ...extra,
        version: build,
      },
    });
  };
  const take = () => {
    const batch = queue.slice(0, batchSize);
    queue = queue.slice(batchSize);
    const requestId = crypto.randomUUID();
    return {
      batch,
      params: {
        hc_metrics: "[]",
        logs: "[]",
        metrics: JSON.stringify(
          batch.map((metric) => ({
            ...metric,
            metadata: {
              ...fieldsOf(metric.metadata),
              http_request_id: requestId,
            },
          }))
        ),
        op_metrics: "[]",
      },
    };
  };
  const flush = async (keepalive = false) => {
    while (queue.length && failures < attempts) {
      const { batch, params } = take();
      // oxlint-disable-next-line no-await-in-loop -- Each step waits for the one before.
      const answer = await quietly(
        session.send("/metrics", params, {
          keepalive,
          withoutUser: !batch.some(isSale),
        })
      );
      if (!answer?.ok) {
        failures += 1;
        queue = [...batch, ...queue];
        return;
      }
      failures = 0;
    }
  };
  every(signal, interval, () => {
    void flush();
  });
  window.addEventListener(
    "beforeunload",
    () => {
      while (queue.length) {
        const { batch, params } = take();
        session.beacon("/metrics", params, {
          withoutUser: !batch.some(isSale),
        });
      }
    },
    { signal }
  );
  return {
    add,
    /** Whether the messenger only shows the bot. */
    get finOnly() {
      return String(layout() === "spotlight");
    },
    flush,
    /** Address of the page for a report, unless the workspace hides it. */
    pageUrl: () => (session.state.hidesPage ? undefined : window.location.href),
    /** The same address without secrets. */
    safeUrl: () =>
      session.state.hidesPage ? undefined : redactUrl(window.location.href),
  };
};

export type Metrics = ReturnType<typeof createMetrics>;
