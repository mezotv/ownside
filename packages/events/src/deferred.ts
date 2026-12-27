import { randomId } from "@ownside/core/crypto";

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

export declare abstract class DeferredClient implements HasCatalog<object> {
  readonly [catalog]?: object;
  abstract consent(next: Update): void;
  abstract dispose(): void;
  abstract page(): void;
  abstract track<Data>(
    name: string,
    data?: Data,
    options?: TrackOptions
  ): DeferredReceipt;
}
type CatalogOf<Client> = Client extends { readonly [catalog]?: infer Events }
  ? NonNullable<Events>
  : never;

export interface DeferredOptions<Client extends DeferredClient> {
  consent: ConsentChoices;
  load: () => Promise<{ default: (consent: ConsentChoices) => Client }>;
  onError?: ((error: Error) => void) | undefined;
}

export interface DeferredReceipt {
  readonly id: string;
}

interface Replay {
  isEvent: boolean;
  run: (client: DeferredClient) => void;
  purpose?: Purpose;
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
    return data;
  }
};

export const createDeferredOwnside = <Client extends DeferredClient>({
  consent,
  load,
  onError = console.error,
}: DeferredOptions<Client>) => {
  const inBrowser = typeof window !== "undefined";
  const choices: Record<Purpose, Choice> = { ...consent };
  const initial: Record<Purpose, Choice> = { ...consent };
  let waiting: Replay[] = [];
  let client: Client | undefined;
  let building = false;
  let disposed = false;
  let settled = false;
  let loading: Promise<void> | undefined;
  let cancel: (() => void) | undefined;

  const drain = (handler: Client) => {
    while (waiting.length) {
      waiting.shift()?.run(handler);
    }
  };
  const start = async () => {
    try {
      const module = await load();
      if (disposed) {
        return;
      }
      building = true;
      const created = module.default({ ...initial });
      if (disposed) {
        created.dispose();
        return;
      }
      client = created;
      drain(created);
    } catch (error) {
      onError(error instanceof Error ? error : new Error("Ownside failed"));
    } finally {
      building = false;
      loading = undefined;
    }
  };
  const request = () => {
    if (!client && !disposed) {
      loading ??= start();
    }
  };
  const requestIfNeeded = () => {
    if (settled && purposes.some((purpose) => choices[purpose] !== "pending")) {
      request();
    }
  };
  const add = (replay: Replay) => {
    if (client && !waiting.length) {
      replay.run(client);
      return;
    }
    const isFull =
      waiting.filter(({ isEvent }) => isEvent).length >= maxWaiting;
    if (!(replay.isEvent && isFull)) {
      waiting.push(replay);
    }
    requestIfNeeded();
  };

  const choose = (purpose: Purpose, choice: Choice) => {
    const previous = choices[purpose];
    if (
      choice === previous ||
      (choice === "pending" && previous === "denied")
    ) {
      return;
    }
    choices[purpose] = choice;
    if (choice === "granted") {
      waiting.push({
        isEvent: false,
        purpose,
        run: (handler) => handler.consent({ [purpose]: "granted" }),
      });
      return;
    }
    waiting = waiting.filter((replay) => replay.purpose !== purpose);
    initial[purpose] = choice;
    if (choice === "pending") {
      waiting = waiting.filter(({ isEvent }) => !isEvent);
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
      if (client) {
        client.consent(next);
        return;
      }
      if (building) {
        waiting.unshift({
          isEvent: false,
          run: (handler) => handler.consent(next),
        });
        return;
      }
      for (const purpose of purposes) {
        const choice = next[purpose];
        if (choice !== undefined) {
          choose(purpose, choice);
        }
      }
      requestIfNeeded();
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
        add({ isEvent: true, run: (handler) => handler.page() });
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
      const options: TrackOptions = { id: settings?.id ?? randomId() };
      if (inBrowser) {
        const copy = client ? data : snapshot(data);
        add({
          isEvent: true,
          run: (handler) => handler.track(name, copy, options),
        });
      }
      return { id: options.id ?? "" };
    },
  };
};
