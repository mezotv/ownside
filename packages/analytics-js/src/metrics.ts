import { quietly } from "@ownside/core/async";
import { every } from "@ownside/core/client";

import type { Meter } from "./context.js";

export interface MetricsOptions {
  flushTimer?: number | undefined;
  host: string;
  maxQueueSize?: number | undefined;
  protocol?: string | undefined;
  sampleRate?: number | undefined;
}
interface Counter {
  metric: string;
  tags: Record<string, string | undefined>;
  type: "Counter";
  value: number;
}

/** Report counters about the client itself, as the vendor samples them. */
export const remoteMetrics = (
  {
    flushTimer = 30_000,
    host,
    maxQueueSize = 20,
    protocol = "https",
    sampleRate = 1,
  }: MetricsOptions,
  library: Record<string, string>,
  signal: AbortSignal
): Meter => {
  let queue: Counter[] = [];
  let enabled = sampleRate > 0;
  const send = async () => {
    const series = queue;
    queue = [];
    await fetch(`${protocol}://${host}/m`, {
      body: JSON.stringify({ series }),
      headers: { "Content-Type": "text/plain" },
      method: "POST",
      signal,
    });
  };
  const flush = async () => {
    if (queue.length) {
      await quietly(send(), () => {
        enabled = false;
      });
    }
  };
  if (enabled) {
    every(signal, flushTimer, flush);
  }
  return (metric, tags) => {
    if (
      !enabled ||
      signal.aborted ||
      !metric.includes("analytics_js.") ||
      !tags.length ||
      Math.random() > sampleRate ||
      queue.length >= maxQueueSize
    ) {
      return;
    }
    const own = Object.fromEntries(tags.map((tag) => tag.split(":")));
    queue.push({
      metric,
      tags: { ...own, ...library },
      type: "Counter",
      value: 1,
    });
    if (metric.includes("error")) {
      flush();
    }
  };
};
