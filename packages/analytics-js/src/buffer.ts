import { splitPage } from "./arguments.js";
import type { Argument } from "./arguments.js";
import type { AnalyticsClient } from "./client.js";
import { readQueuedPage } from "./page.js";

/** A call that a snippet recorded: the name of the method and its arguments. */
export type StubCall = [method: string, ...values: Argument[]];
export interface BufferedCall<Client extends AnalyticsClient> {
  args: Argument[];
  /** Settle the call without running it. */
  cancel?: () => void;
  method: string;
  /** Run the call. The default calls the method by name. */
  run?: (client: Client, args: Argument[]) => Promise<void> | void;
}

const events = new Set([
  "alias",
  "group",
  "identify",
  "page",
  "screen",
  "track",
]);

const withPage = (args: Argument[]) =>
  splitPage(args).page ? args : [...args, readQueuedPage()];

/** Calls that arrive before the client exists, in order for each method. */
export class CallBuffer<Client extends AnalyticsClient> {
  #calls = new Map<string, BufferedCall<Client>[]>();
  readonly #replaces: Record<string, string>;
  #stub: () => StubCall[];

  /**
   * The stub collects calls on its own, so every read empties it first. A method
   * in the second record drops the waiting calls of the method it names.
   */
  constructor(
    stub: () => StubCall[] = () => [],
    replaces: Record<string, string> = {}
  ) {
    this.#stub = stub;
    this.#replaces = replaces;
  }

  add(call: BufferedCall<Client>) {
    const { args, method } = call;
    const replaced = this.#replaces[method];
    if (replaced) {
      for (const { cancel } of this.#calls.get(replaced) ?? []) {
        cancel?.();
      }
      this.#calls.delete(replaced);
    }
    const own = events.has(method) ? { ...call, args: withPage(args) } : call;
    this.#calls.set(method, [...(this.#calls.get(method) ?? []), own]);
  }

  has(method: string) {
    this.#drain();
    return Boolean(this.#calls.get(method)?.length);
  }

  take(method: string) {
    this.#drain();
    const calls = this.#calls.get(method) ?? [];
    this.#calls.set(method, []);
    return calls;
  }

  takeAll() {
    this.#drain();
    return [...this.#calls.keys()].flatMap((method) => this.take(method));
  }

  /** Forget the events and what a reset drops, and keep listeners, plugins and middleware. */
  discardEvents() {
    this.#drain();
    for (const method of [...events, ...Object.values(this.#replaces)]) {
      for (const { cancel } of this.#calls.get(method) ?? []) {
        cancel?.();
      }
      this.#calls.set(method, []);
    }
  }

  /** Leave the stub to the next buffer. A load that was cut short keeps this one. */
  detach() {
    this.#stub = () => [];
  }

  #drain() {
    for (const [method, ...args] of this.#stub().splice(0)) {
      this.add({ args, method });
    }
  }
}

/** Run one buffered call. An error goes to the console, as in Analytics.js. */
export const runCall = async <Client extends AnalyticsClient>(
  client: Client,
  { args, method, run }: BufferedCall<Client>
) => {
  // Whoever made the call has its answer, and nothing may start after a refusal.
  if (client.signal.aborted) {
    return;
  }
  try {
    await (run ? run(client, args) : client.invoke(method, args));
  } catch (error) {
    console.error(error);
  }
};

export const runAll = async <Client extends AnalyticsClient>(
  client: Client,
  calls: readonly BufferedCall<Client>[]
) => {
  for (const call of calls) {
    // oxlint-disable-next-line no-await-in-loop -- Later calls build on earlier ones.
    await runCall(client, call);
  }
};
