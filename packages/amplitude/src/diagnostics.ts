import { quietly } from "@ownside/core/async";
import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";

import { DiagnosticsStore } from "./diagnostics-store.js";
import type { DiagnosticEvent, Saved, Totals } from "./diagnostics-store.js";

const flushInterval = 300_000;
const saveDelay = 1000;
const maximumEvents = 10;
const servers = {
  EU: "https://diagnostics.prod.eu-central-1.amplitude.com/v1/capture",
  US: "https://diagnostics.prod.us-west-2.amplitude.com/v1/capture",
};

export interface DiagnosticsOptions {
  apiKey: string;
  enabled: boolean;
  /** The share of pages, from 0 to 1, that count what the SDK does. */
  sampleRate: number;
  signal: AbortSignal;
  zone: "EU" | "US";
}

const createBuffer = () => {
  const events: DiagnosticEvent[] = [];
  return {
    counters: new Map<string, number>(),
    events,
    histograms: new Map<string, Totals>(),
    tags: new Map<string, string>(),
  };
};
const average = ({ count, sum }: Totals) =>
  Math.round((sum / count) * 100) / 100;

/** Counters about this SDK for Amplitude. Nothing is stored unless the page is sampled. */
export class Diagnostics {
  readonly #options: DiagnosticsOptions;
  readonly #store: DiagnosticsStore | undefined;
  #buffer = createBuffer();
  #isScheduled = false;

  constructor(options: DiagnosticsOptions) {
    this.#options = options;
    if (
      options.enabled &&
      !options.signal.aborted &&
      Math.random() < options.sampleRate
    ) {
      this.#store = new DiagnosticsStore(options.apiKey);
      quietly(this.#start(this.#store));
      this.increment("sdk.diagnostics.sampled.in.and.enabled");
    }
  }

  setTag(name: string, value: string) {
    this.#change(({ tags }) => tags.set(name, value));
  }
  increment(name: string, size = 1) {
    this.#change(({ counters }) =>
      counters.set(name, (counters.get(name) ?? 0) + size)
    );
  }
  recordHistogram(name: string, value: number) {
    this.#change(({ histograms }) => {
      const known = histograms.get(name);
      histograms.set(name, {
        count: (known?.count ?? 0) + 1,
        max: Math.max(known?.max ?? value, value),
        min: Math.min(known?.min ?? value, value),
        sum: (known?.sum ?? 0) + value,
      });
    });
  }
  record(name: string, properties: Fields) {
    this.#change(({ events }) => {
      if (events.length < maximumEvents) {
        events.push({
          event_name: name,
          event_properties: properties,
          time: Date.now(),
        });
      }
    });
  }

  #change(update: (buffer: ReturnType<typeof createBuffer>) => void) {
    const store = this.#store;
    if (!store) {
      return;
    }
    update(this.#buffer);
    if (!this.#isScheduled) {
      this.#isScheduled = true;
      later(this.#options.signal, saveDelay, () => {
        this.#isScheduled = false;
        quietly(this.#save(store));
      });
    }
  }
  async #save(store: DiagnosticsStore) {
    const { counters, events, histograms, tags } = this.#buffer;
    this.#buffer = createBuffer();
    await store.save({
      counters: Object.fromEntries(counters),
      events,
      histograms: Object.fromEntries(histograms),
      tags: Object.fromEntries(tags),
    });
  }

  async #start(store: DiagnosticsStore) {
    const last = await store.lastFlush();
    const now = Date.now();
    if (last === undefined) {
      await store.setLastFlush(now);
    }
    const remaining = (last ?? now) + flushInterval - now;
    if (remaining > 0) {
      later(this.#options.signal, remaining, () => this.#flush(store));
    } else {
      await this.#flush(store);
    }
  }
  /** Send what earlier pages and this page saved. */
  async #flush(store: DiagnosticsStore) {
    const { signal } = this.#options;
    await quietly(this.#save(store));
    const saved = await quietly(store.take());
    if (!saved || signal.aborted) {
      return;
    }
    quietly(store.setLastFlush(Date.now()));
    later(signal, flushInterval, () => this.#flush(store));
    await quietly(this.#send(saved));
  }
  async #send({ counters, events, histograms, tags }: Saved) {
    const totals = Object.entries(histograms);
    if (Object.keys(counters).length + totals.length + events.length === 0) {
      return;
    }
    const { apiKey, signal, zone } = this.#options;
    await fetch(servers[zone], {
      body: JSON.stringify({
        counters,
        events: events.map(({ event_name, event_properties, time }) => ({
          event_name,
          event_properties,
          time,
        })),
        histogram: Object.fromEntries(
          totals.map(([name, total]) => [
            name,
            {
              avg: average(total),
              count: total.count,
              max: total.max,
              min: total.min,
            },
          ])
        ),
        tags,
      }),
      headers: { "Content-Type": "application/json", "X-ApiKey": apiKey },
      method: "POST",
      signal,
    });
  }
  /** Delete the database, also when only an earlier page used it. */
  async forget() {
    const store = this.#store ?? new DiagnosticsStore(this.#options.apiKey);
    await quietly(store.delete());
  }
}
