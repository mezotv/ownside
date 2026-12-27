import { randomId } from "@ownside/core/crypto";
import { copyInput } from "@ownside/core/values";

import { withheld } from "./replay.js";
import type { ReplayOptions, Withheld } from "./replay.js";
import type {
  catalog,
  Choice,
  ConsentChoices,
  DataFor,
  HasCatalog,
  TrackArguments,
  TrackOptions,
} from "./types.js";
import type { Purpose } from "./vendor.js";

export type { Choice, ConsentChoices, TrackOptions } from "./types.js";
export type { Purpose } from "./vendor.js";

type Update = ConsentChoices | Partial<Record<Purpose, "granted" | "denied">>;

declare abstract class DeferredClient implements HasCatalog<object> {
  readonly [catalog]?: object;
  abstract consent(next: Update): void;
  abstract dispose(): void;
  abstract page(replay?: ReplayOptions): void;
  abstract track<Data>(
    name: string,
    data?: Data,
    options?: TrackOptions
  ): DeferredReceipt;
}
export type { DeferredClient };
type CatalogOf<Client> = Client extends { readonly [catalog]?: infer Events }
  ? NonNullable<Events>
  : never;

export interface DeferredOptions<Client extends DeferredClient> {
  consent: ConsentChoices;
  load: () => Promise<{ default: (consent: ConsentChoices) => Client }>;
  whilePending?: "queue" | "drop" | undefined;
  onError?: ((error: Error) => void) | undefined;
}

export interface DeferredReceipt {
  readonly id: string;
}

interface Mark {
  losses: Record<Purpose, number>;
  pending: Purpose[];
  refused: Purpose[];
}
interface Call {
  mark: Mark;
  run: (client: DeferredClient, held: Withheld) => void;
}

const maxWaiting = 100;
const purposes = ["marketing", "measurement"] as const;

const idleDelay = 200;
const idleTimeout = 2000;

const afterPaint = (run: () => void) => {
  const listeners = new AbortController();
  const { signal } = listeners;
  const finish = () => {
    if (!signal.aborted) {
      listeners.abort();
      run();
    }
  };
  const settle = () => {
    if ("requestIdleCallback" in window) {
      requestIdleCallback(finish, { timeout: idleTimeout });
    } else {
      setTimeout(finish, idleDelay);
    }
  };
  if (document.readyState === "complete") {
    settle();
  } else {
    window.addEventListener("load", settle, { signal });
  }
  for (const type of ["pointerdown", "keydown"]) {
    window.addEventListener(type, finish, {
      capture: true,
      passive: true,
      signal,
    });
  }
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "hidden") {
        finish();
      }
    },
    { signal }
  );
  return () => listeners.abort();
};

const snapshot = <Data>(data: Data): Data => {
  try {
    return structuredClone(data);
  } catch {
    return copyInput(data);
  }
};

export const createDeferredOwnside = <Client extends DeferredClient>({
  consent,
  load,
  onError = console.error,
  whilePending = "queue",
}: DeferredOptions<Client>) => {
  const inBrowser = typeof window !== "undefined";
  const choices: Record<Purpose, Choice> = { ...consent };
  const losses: Record<Purpose, number> = { marketing: 0, measurement: 0 };
  const owed = new Set<Purpose>();
  let waiting: Call[] = [];
  let client: Client | undefined;
  let disposed = false;
  let settled = false;
  let loading: Promise<void> | undefined;
  let cancel: (() => void) | undefined;

  const attempt = (run: () => void) => {
    try {
      run();
    } catch (error) {
      try {
        onError(error instanceof Error ? error : new Error("Ownside failed"));
      } catch {
        console.error(error);
      }
    }
  };

  const mark = (): Mark => {
    const pending = purposes.filter(
      (purpose) => choices[purpose] === "pending"
    );
    return {
      losses: { ...losses },
      pending,
      refused: purposes.filter(
        (purpose) =>
          choices[purpose] !== "granted" &&
          (whilePending === "drop" || !pending.includes(purpose))
      ),
    };
  };
  const heldFor = (begun: Mark): Withheld => ({
    pending: begun.pending,
    refused: purposes.filter(
      (purpose) =>
        begun.refused.includes(purpose) ||
        begun.losses[purpose] !== losses[purpose]
    ),
  });
  const canReach = (call: Call) =>
    heldFor(call.mark).refused.length < purposes.length;

  const drain = (handler: Client) => {
    while (waiting.length) {
      const call = waiting.shift();
      if (call) {
        attempt(() => call.run(handler, heldFor(call.mark)));
      }
    }
  };
  const build = (create: (given: ConsentChoices) => Client) => {
    const refusals = [...owed];
    const given = { ...choices };
    for (const purpose of refusals) {
      given[purpose] = "denied";
    }
    owed.clear();
    try {
      return { created: create({ ...given }), given };
    } catch (error) {
      for (const purpose of refusals) {
        owed.add(purpose);
      }
      throw error;
    }
  };
  const settle = (handler: Client, given: ConsentChoices) => {
    const told = { ...given };
    for (const purpose of owed) {
      owed.delete(purpose);
      told[purpose] = "denied";
      attempt(() => handler.consent({ [purpose]: "denied" }));
    }
    if (purposes.some((purpose) => choices[purpose] !== told[purpose])) {
      attempt(() => handler.consent({ ...choices }));
    }
  };
  const start = async () => {
    try {
      await Promise.resolve();
      if (disposed) {
        return;
      }
      const module = await load();
      if (disposed) {
        return;
      }
      const { created, given } = build(module.default);
      if (disposed) {
        created.dispose();
        return;
      }
      client = created;
      settle(created, given);
      drain(created);
    } catch (error) {
      attempt(() => {
        throw error;
      });
    } finally {
      loading = undefined;
    }
  };
  const request = () => {
    if (!client && !disposed) {
      loading ??= start();
    }
  };
  const requestIfNeeded = () => {
    if (
      settled &&
      (owed.size || purposes.some((purpose) => choices[purpose] !== "pending"))
    ) {
      request();
    }
  };
  const add = (call: Call) => {
    if (client && !waiting.length) {
      const handler = client;
      attempt(() => call.run(handler, heldFor(call.mark)));
      return;
    }
    if (canReach(call) && waiting.length < maxWaiting) {
      waiting.push(call);
    }
    requestIfNeeded();
  };

  const choose = (purpose: Purpose, choice: Choice) => {
    if (choice === "pending" && choices[purpose] !== "granted") {
      return;
    }
    choices[purpose] = choice;
    if (choice === "granted") {
      return;
    }
    losses[purpose] += 1;
    if (choice === "denied" && !client) {
      owed.add(purpose);
    }
  };

  if (inBrowser) {
    cancel = afterPaint(() => {
      settled = true;
      requestIfNeeded();
    });
  }

  return {
    consent(next: Update) {
      if (!inBrowser || disposed) {
        return;
      }
      for (const purpose of purposes) {
        const choice = next[purpose];
        if (choice !== undefined) {
          choose(purpose, choice);
        }
      }
      waiting = waiting.filter(canReach);
      if (client) {
        client.consent(next);
      } else {
        requestIfNeeded();
      }
    },
    dispose() {
      disposed = true;
      cancel?.();
      waiting = [];
      client?.dispose();
      client = undefined;
    },
    page() {
      if (inBrowser && !disposed) {
        add({
          mark: mark(),
          run: (handler, held) => handler.page({ [withheld]: held }),
        });
      }
    },
    async ready(): Promise<Client | undefined> {
      if (inBrowser) {
        request();
        await loading;
      }
      return client;
    },
    track<Name extends keyof CatalogOf<Client> & string>(
      name: Name,
      ...[data, settings]: TrackArguments<DataFor<CatalogOf<Client>, Name>>
    ): DeferredReceipt {
      if (disposed) {
        return { id: "" };
      }
      const begun = mark();
      let id = "";
      let copy = data;
      try {
        copy = snapshot(data);
        id = settings?.id ?? randomId();
      } catch {
        copy = undefined;
      }
      if (inBrowser) {
        add({
          mark: begun,
          run: (handler, held) =>
            handler.track(name, copy, { id, [withheld]: held }),
        });
      }
      return { id };
    },
  };
};
