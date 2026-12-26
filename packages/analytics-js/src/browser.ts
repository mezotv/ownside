import { consentGate, exposeGlobal, installOnce } from "@ownside/core/client";
import type { installations } from "@ownside/core/lifecycle";

import type {
  AliasArguments,
  Argument,
  IdentityArguments,
  PageArguments,
  TrackArguments,
} from "./arguments.js";
import { CallBuffer, runCall } from "./buffer.js";
import type { BufferedCall, StubCall } from "./buffer.js";
import type { AnalyticsClient, ClientEvents } from "./client.js";
import type { EventContext, EventType } from "./context.js";
import type { Id } from "./identity.js";
import type { DestinationMiddleware, SourceMiddleware } from "./middleware.js";
import type { Plugin } from "./plugin.js";
import { queueKeys } from "./retry-queue.js";
import { pause, untilAborted } from "./timing.js";

export interface Loading<Client extends AnalyticsClient> {
  buffer: CallBuffer<Client>;
  /** Publish the client. Calls go to it directly from here on. */
  ready: (client: Client) => void;
  signal: AbortSignal;
}
export interface BrowserSetup<Client extends AnalyticsClient> {
  /** Consent. It defaults to granted. */
  consent?: boolean | undefined;
  /** Runs after the client is ready and returns how to undo it. */
  expose?: ((client: Client) => () => void) | undefined;
  /**
   * Deletes what this vendor keeps, on every refusal. It runs without a client,
   * because the visitor can refuse before the client is ready or ever started.
   */
  forget?: (() => void) | undefined;
  /** Load the settings and register the plugins. */
  load: (loading: Loading<Client>) => Promise<void>;
  /** Start of the names of persisted queues. It defaults to the write key. */
  queuePrefix?: string | undefined;
  /** Methods that drop the waiting calls of another method. */
  replaces?: Record<string, string> | undefined;
  /** The calls that a snippet queued on the page. */
  stub?: (() => StubCall[]) | undefined;
  /** Names of the persisted queues to delete when consent is withdrawn. */
  writeKey: string;
}

/** Delete the events that wait in local storage for one client. */
const forgetQueues = (prefix: string) => {
  try {
    const names = [`${prefix}event-queue`, `${prefix}dest-`].map(
      (name) => queueKeys(name).base
    );
    for (const key of Object.keys(localStorage)) {
      if (names.some((name) => key.startsWith(name))) {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // The browser can deny storage.
  }
};

/** Withdrawal must finish, whatever the code of the page does. */
const safely = (task: (() => void) | undefined) => {
  try {
    task?.();
  } catch (error) {
    console.error(error);
  }
};

/**
 * A handle that works at once. It buffers calls until the client is ready, and it
 * drops events while consent is denied.
 */
export const createBrowserClient = <Client extends AnalyticsClient>({
  consent = true,
  expose,
  forget,
  load,
  queuePrefix,
  replaces,
  stub,
  writeKey,
}: BrowserSetup<Client>) => {
  let buffer = new CallBuffer<Client>(stub, replaces);
  let client: Client | undefined;
  /** Nothing will read the buffer, because loading failed or the handle is disposed. */
  let closed = false;
  let loading: Promise<void> | undefined;
  let withdrawing = false;
  let hide: (() => void) | undefined;
  let waiting = new Set<() => void>();
  /** Listeners and plugins, which a later grant of consent adds again. */
  let setup: BufferedCall<Client>[] = [];
  const registrations: Plugin<AnalyticsClient>[][] = [];

  const settleWaiting = () => {
    const abandoned = [...waiting];
    waiting = new Set();
    for (const cancel of abandoned) {
      cancel();
    }
  };
  const start = async (signal: AbortSignal) => {
    try {
      await load({
        buffer,
        ready(created) {
          if (!signal.aborted) {
            client = created;
            hide = expose?.(created);
          }
        },
        signal,
      });
    } catch (error) {
      if (!signal.aborted) {
        console.error(error);
        if (!client) {
          closed = true;
          buffer.discardEvents();
          settleWaiting();
        }
      }
    }
  };
  const gate = consentGate((signal) => {
    closed = false;
    loading = start(signal);
  });
  const stop = () => {
    safely(hide);
    hide = undefined;
    client = undefined;
    const kept = new Set([...setup, ...buffer.takeAll()]);
    buffer.detach();
    buffer = new CallBuffer(stub, replaces);
    for (const registration of kept) {
      buffer.add(registration);
    }
    settleWaiting();
  };

  /** Describe a call that settles its result when it runs or when it is dropped. */
  const prepare = <Result>(
    method: string,
    args: Argument[],
    run: (target: Client, values: Argument[]) => Promise<Result> | Result
  ) => {
    const { promise, reject, resolve } = Promise.withResolvers<{
      value?: Result;
    }>();
    let settled = false;
    const cancel = () => {
      settled = true;
      waiting.delete(cancel);
      resolve({});
    };
    const call: BufferedCall<Client> = {
      args,
      cancel,
      method,
      async run(target, values) {
        try {
          resolve({ value: await run(target, values) });
        } catch (error) {
          // A repeated call has nobody left to tell, so the buffer logs it.
          if (settled) {
            throw error;
          }
          reject(error);
        }
        waiting.delete(cancel);
        settled = true;
      },
    };
    return { call, result: promise };
  };
  /** Run a call now, or keep it until the client is ready. */
  const submit = async <Result>({
    call,
    result,
  }: {
    call: BufferedCall<Client>;
    result: Promise<{ value?: Result }>;
  }) => {
    if (call.cancel) {
      waiting.add(call.cancel);
    }
    if (client) {
      // A withdrawal settles the result, also when a hook never returns.
      runCall(client, call);
    } else if (closed) {
      call.cancel?.();
    } else {
      buffer.add(call);
    }
    const { value } = await result;
    return value;
  };
  const call = <Result>(
    method: string,
    args: Argument[],
    run: (target: Client, values: Argument[]) => Promise<Result> | Result
  ) => submit(prepare(method, args, run));
  /** Run a call now and again after every later grant. */
  const remember = (method: string, run: (target: Client) => object) => {
    const prepared = prepare(method, [], run);
    setup.push(prepared.call);
    return { entry: prepared.call, result: submit(prepared) };
  };

  const send = async (
    type: EventType,
    values: Argument[]
  ): Promise<EventContext | undefined> => {
    if (!gate.active) {
      return undefined;
    }
    return await call(type, values, (target, args) => target.send(type, args));
  };

  const handle = {
    addDestinationMiddleware: async (
      name: string,
      ...middleware: DestinationMiddleware[]
    ) => {
      await remember("addDestinationMiddleware", (target) =>
        target.addDestinationMiddleware(name, ...middleware)
      ).result;
    },
    addSourceMiddleware: async (middleware: SourceMiddleware) => {
      await remember("addSourceMiddleware", (target) =>
        target.addSourceMiddleware(middleware)
      ).result;
    },
    alias: (...values: AliasArguments) => send("alias", values),
    /** The full client, once it is ready. */
    get client() {
      return client;
    },
    consent(granted: boolean) {
      if (withdrawing) {
        return;
      }
      const wasActive = gate.active;
      if (!granted && wasActive) {
        // A listener can refuse again while this one is under way.
        withdrawing = true;
        safely(client?.reset);
        withdrawing = false;
      }
      if (granted !== wasActive) {
        buffer.discardEvents();
      }
      gate.consent(granted);
      if (!granted) {
        stop();
        forgetQueues(queuePrefix ?? `${writeKey}:`);
        forget?.();
      }
    },
    deregister: async (...names: string[]) => {
      for (const plugins of registrations) {
        const kept = plugins.filter(({ name }) => !names.includes(name));
        plugins.splice(0, plugins.length, ...kept);
      }
      await call("deregister", [], (target) => target.deregister(...names));
    },
    dispose() {
      gate.dispose();
      setup = [];
      stop();
      buffer.takeAll();
      closed = true;
    },
    /** Wait until the client is loaded and has sent everything that is due. */
    async flush() {
      if (!gate.active) {
        return;
      }
      const ended = new AbortController();
      const cancel = () => ended.abort();
      const run = async () => {
        await loading;
        const target = client;
        if (
          target &&
          !ended.signal.aborted &&
          (await pause(target.signal, 0))
        ) {
          await target.flush();
        }
      };
      waiting.add(cancel);
      try {
        await untilAborted(ended.signal, run());
      } finally {
        waiting.delete(cancel);
      }
    },
    group: (...values: IdentityArguments) => send("group", values),
    identify: (...values: IdentityArguments) => send("identify", values),
    /** Call a method that only one vendor has, now or once the client is ready. */
    invoke: async (name: string, ...values: Argument[]) => {
      await call(name, values, (target, args) => target.invoke(name, args));
    },
    on: <Name extends keyof ClientEvents>(
      name: Name,
      listener: (...values: ClientEvents[Name]) => void
    ) => {
      let active = true;
      let listening: Client | undefined;
      const { entry } = remember("on", (target) => {
        if (active) {
          listening = target;
          target.on(name, listener);
        }
        return target;
      });
      return () => {
        active = false;
        setup = setup.filter((other) => other !== entry);
        listening?.off(name, listener);
      };
    },
    page: (...values: PageArguments) => send("page", values),
    ready: async () => {
      await call("ready", [], (target) => target.ready());
    },
    register: async (...plugins: Plugin<AnalyticsClient>[]) => {
      const own = [...plugins];
      registrations.push(own);
      await remember("register", (target) => target.register(...own)).result;
    },
    reset: async () => {
      await call("reset", [], (target) => target.reset());
    },
    screen: (...values: PageArguments) => send("screen", values),
    setAnonymousId: async (id: Id) =>
      await call("setAnonymousId", [], (target) => target.setAnonymousId(id)),
    track: (...values: TrackArguments) => send("track", values),
  };
  if (consent) {
    gate.consent(true);
  }
  return handle;
};
export type BrowserClient<Client extends AnalyticsClient = AnalyticsClient> =
  ReturnType<typeof createBrowserClient<Client>>;

/** The queue that a snippet leaves on the page until the client replaces it. */
export type Stub = StubCall[] & {
  _cdn?: string;
  _loadOptions?: object;
  _writeKey?: string;
  initialize?: boolean;
  invoked?: boolean;
};
export type HostPage = Window & Record<string, Stub | AnalyticsClient>;

const stubMethods = [
  "addDestinationMiddleware",
  "addIntegrationMiddleware",
  "addSourceMiddleware",
  "alias",
  "debug",
  "deregister",
  "group",
  "identify",
  "off",
  "on",
  "once",
  "page",
  "pageview",
  "ready",
  "register",
  "reset",
  "screen",
  "setAnonymousId",
  "track",
  "trackClick",
  "trackForm",
  "trackLink",
  "trackSubmit",
];
/** Create the queue of a snippet for pages that have none. */
const createStub = (methods: readonly string[]): Stub => {
  const calls: StubCall[] = [];
  return Object.assign(
    calls,
    Object.fromEntries(
      methods.map((name) => [
        name,
        (...values: Argument[]) => {
          calls.push([name, ...values]);
          return calls;
        },
      ])
    )
  );
};

/** Read the queue of a snippet, unless a client took its place. */
export const readStub = (key: string): Stub | undefined => {
  const host: object = window;
  // SAFETY: The name belongs to the vendor, and the list check follows.
  const value = (host as HostPage)[key];
  return Array.isArray(value) ? value : undefined;
};

/** Serve a page global: drain its queue, then replace it with the client. */
export const installBrowserClient = <Client extends AnalyticsClient>(
  registry: ReturnType<typeof installations<Window, BrowserClient<Client>>>,
  key: string,
  setup: Omit<BrowserSetup<Client>, "expose" | "stub">,
  extraMethods: readonly string[] = []
) =>
  installOnce(registry, window, () => {
    const page: object = window;
    // SAFETY: The name belongs to the vendor and holds its queue or client.
    const host = page as HostPage;
    const stub = readStub(key);
    const own = stub ?? createStub([...stubMethods, ...extraMethods]);
    const restore = stub ? undefined : exposeGlobal(host, key, own);
    const handle = createBrowserClient<Client>({
      ...setup,
      expose(client) {
        const hide = exposeGlobal<HostPage, string>(host, key, client);
        client.restoreGlobal = hide;
        return hide;
      },
      stub: () => own,
    });
    const { dispose } = handle;
    handle.dispose = () => {
      dispose();
      restore?.();
    };
    return handle;
  });
