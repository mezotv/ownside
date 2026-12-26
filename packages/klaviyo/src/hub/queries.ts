import type { Value } from "@ownside/core/values";

import { HubError } from "./hub-error.js";

/** Data that is this fresh is not read again when another part of the hub needs it. */
const fresh = 2000;

/** Data that a part of the hub shows. */
export interface Source {
  readonly data: object | Value;
  readonly error: HubError | undefined;
  readonly status: "error" | "loading" | "ready";
  use: (signal: AbortSignal, listener: () => void) => void;
}

/** Data of the visitor that several parts of the hub show. */
export class Query<Data extends object | Value = Value> implements Source {
  data: Data | undefined;
  error: HubError | undefined;
  status: "error" | "loading" | "ready" = "loading";
  private readonly listeners = new Set<() => void>();
  private pending: Promise<void> | undefined;
  private readonly read: () => Promise<Data>;
  private readonly watchers = new Set<() => void>();
  private time = -Infinity;
  /** Answers to an earlier question do not count any more. */
  private turn = 0;

  constructor(read: () => Promise<Data>) {
    this.read = read;
  }

  /** Tell the listener about changes, without asking for the data. */
  watch(signal: AbortSignal, listener: () => void) {
    this.watchers.add(listener);
    signal.addEventListener("abort", () => this.watchers.delete(listener), {
      once: true,
    });
  }

  /** Read the data unless it is fresh. */
  load() {
    return performance.now() - this.time > fresh ? this.refresh() : undefined;
  }

  /** Tell the listener about changes, and read the data unless it is fresh. */
  use(signal: AbortSignal, listener: () => void) {
    this.listeners.add(listener);
    signal.addEventListener("abort", () => this.listeners.delete(listener), {
      once: true,
    });
    void this.load();
  }

  get isUsed() {
    return this.listeners.size > 0;
  }

  private tell() {
    for (const listener of [...this.watchers, ...this.listeners]) {
      listener();
    }
  }

  private async ask() {
    this.turn += 1;
    const { turn } = this;
    try {
      const data = await this.read();
      if (turn !== this.turn) {
        return;
      }
      this.data = data;
      this.error = undefined;
      this.status = "ready";
    } catch (error) {
      if (turn !== this.turn) {
        return;
      }
      this.error =
        error instanceof HubError ? error : new HubError(0, String(error));
      this.status = "error";
    }
    this.time = performance.now();
    this.pending = undefined;
    this.tell();
  }

  refresh() {
    this.pending ??= this.ask();
    return this.pending;
  }

  /** Show other data before the service has it. */
  set(data: Data) {
    this.data = data;
    this.status = "ready";
    this.tell();
  }

  /** Forget what belonged to somebody else. */
  reset() {
    this.data = undefined;
    this.pending = undefined;
    this.status = "loading";
    this.turn += 1;
    this.time = -Infinity;
    if (this.isUsed) {
      void this.refresh();
    }
  }
}
