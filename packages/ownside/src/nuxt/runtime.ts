import type { Choice, ConsentChoices, Purpose } from "@ownside/events";

export type { ConsentChoices, Purpose } from "@ownside/events";

/** The lifecycle methods on the handler returned by createOwnside. */
export interface Handler {
  consent: (choices: ConsentChoices) => void;
  dispose: () => void;
}

export interface Runtime<Client extends Handler = Handler> {
  /** Connect once at the app root. Call the returned function on teardown. */
  mount: () => () => void;
  /** Replace both choices. Pending choices block collection without requesting erasure. */
  consent: (choices: ConsentChoices) => void;
  /** Resolve the current load, or return undefined when inactive. */
  ready: () => Promise<Client | undefined>;
}

export interface RuntimeOptions<Client extends Handler> {
  /** Load when any listed purpose is granted. Other purposes stay denied. */
  purposes: readonly [Purpose, ...Purpose[]];
  /** Dynamically import a module whose default export creates a fresh handler. */
  load: () => Promise<{ default: (choices: ConsentChoices) => Client }>;
  /** Clear first-party storage on explicit denial when no handler is active. */
  onDenied?: (purpose: Purpose) => void;
  onError?: (error: Error) => void;
}

const same = (a: ConsentChoices, b: ConsentChoices) =>
  a.marketing === b.marketing && a.measurement === b.measurement;

const deny = { marketing: "denied", measurement: "denied" } as const;
const noop = () => {
  // No browser resources to release on the server.
};

/**
 * Define once per application. Defining a runtime during SSR allocates no
 * browser resources and never retains a request's consent on the server.
 */
export const createOwnsideRuntime = <Client extends Handler>({
  load,
  purposes,
  onDenied,
  onError = console.error,
}: RuntimeOptions<Client>): Runtime<Client> => {
  let connections = 0;
  let choices: ConsentChoices = deny;
  let client: Client | undefined;
  let constructing: Record<Purpose, Choice> | undefined;
  let loading: Promise<void> | undefined;
  const allowed = () =>
    choices.marketing === "granted" || choices.measurement === "granted";

  const dispose = () => {
    const previous = client;
    client = undefined;
    previous?.dispose();
  };

  const notify = (handler: Client, next: ConsentChoices) => {
    let applied = false;
    try {
      handler.consent(next);
      applied = true;
    } finally {
      // A failed update can leave the handler collecting under an old grant.
      // A synchronous callback may already have released the last mount.
      if (client === handler && (!applied || !allowed())) {
        dispose();
      }
    }
  };

  const clearDenied = (refusals: ConsentChoices, previous?: ConsentChoices) => {
    const current = choices;
    for (const purpose of purposes) {
      if (
        refusals[purpose] === "denied" &&
        previous?.[purpose] !== "denied" &&
        current === choices
      ) {
        try {
          onDenied?.(purpose);
        } catch (error) {
          onError(
            error instanceof Error ? error : new Error("Ownside runtime failed")
          );
        }
      }
    }
  };

  const start = async () => {
    try {
      // Let a synchronous mount/cleanup cycle finish before importing.
      await Promise.resolve();
      let module;
      try {
        module = allowed() ? await load() : undefined;
      } finally {
        loading = undefined;
      }
      if (!module || !allowed()) {
        return;
      }
      // A factory can report issues synchronously. Keep withdrawals even
      // when the same purpose is granted again before the factory returns.
      const initial = choices;
      const retained = { ...initial };
      constructing = retained;
      let handler;
      try {
        handler = module.default(initial);
        if (constructing === retained) {
          client = handler;
        }
      } finally {
        constructing = undefined;
        // A thrown factory or a released mount leaves no owner for new refusals.
        if (!handler || handler !== client) {
          clearDenied(retained, initial);
        }
      }
      const released = client !== handler;
      try {
        if (!same(initial, retained)) {
          notify(handler, retained);
        }
      } finally {
        if (released) {
          handler.dispose();
        }
      }
      if (client === handler && !same(retained, choices)) {
        notify(handler, choices);
      }
    } catch (error) {
      onError(
        error instanceof Error ? error : new Error("Ownside runtime failed")
      );
    }
  };

  return {
    consent(next) {
      if (!connections) {
        return;
      }
      const current: Record<Purpose, Choice> = { ...deny };
      for (const purpose of purposes) {
        current[purpose] = next[purpose];
      }
      if (!same(current, choices)) {
        choices = current;
      } else if (
        client &&
        !purposes.some((purpose) => current[purpose] === "denied")
      ) {
        return;
      }
      if (constructing) {
        for (const purpose of purposes) {
          if (
            choices[purpose] !== "granted" &&
            constructing[purpose] !== "denied"
          ) {
            constructing[purpose] = choices[purpose];
          }
        }
      } else if (client) {
        notify(client, choices);
      } else {
        clearDenied(choices);
      }
      if (!client && !constructing && allowed()) {
        loading ??= start();
      }
    },
    mount() {
      if (typeof window === "undefined") {
        return noop;
      }
      connections += 1;
      let active = true;
      return () => {
        if (!active) {
          return;
        }
        active = false;
        connections -= 1;
        if (!connections) {
          choices = deny;
          constructing = undefined;
          dispose();
        }
      };
    },
    async ready() {
      if (!allowed()) {
        return;
      }
      const requested = choices;
      await loading;
      // Do not carry an event across a withdrawal and a subsequent grant.
      return requested === choices ? client : undefined;
    },
  };
};
