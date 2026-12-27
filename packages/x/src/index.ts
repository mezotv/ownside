import { randomId } from "@ownside/core/crypto";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import { copyInput } from "@ownside/core/values";

import { attribution, clearAttribution } from "./attribution.js";
import { automatic } from "./automatic.js";
import type { XSetting } from "./automatic.js";
import { browserInfo, image, locationFields, transport } from "./browser.js";
import { pastEntries } from "./layer.js";
import type { PastEntries } from "./layer.js";
import { matchContacts } from "./matching.js";
import { metadataReporter } from "./metadata.js";
import { accountId, eventFields, legacyFields, VERSION } from "./parameters.js";
import type { EmailMode, XPixelEvent } from "./parameters.js";

export type { XPixelEvent, XPixelContent } from "./parameters.js";
export type { XSetting } from "./automatic.js";

export interface XOptions {
  consent?: boolean;
  pageMetadata?: boolean;
  /** Where to look for contact fields. False turns automatic matching off. */
  matchingScope?: ParentNode | false;
  dataLayerTracking?: boolean;
  dontSetCookie?: boolean;
  integration?: string;
}

export interface XPixelOptions extends XOptions {
  pixelId: string;
  parameters?: XPixelEvent;
}

export type XCommand =
  | [command: "config" | "event" | "track", id: string, data?: XPixelEvent]
  | [command: "init", id: string]
  | [command: "set", data: XPixelEvent]
  | [command: "set", setting: XSetting, value: string, pixelId: string];

export interface Twq {
  (...args: XCommand): void;
  queue?: XCommand[];
  version?: string;
  exe?: (...args: XCommand) => void;
  integration?: string;
  dontSetCookie?: boolean;
}

interface XWindow extends Window {
  twq?: Twq;
  twttr?: { conversion?: ReturnType<typeof createClient>["conversion"] };
}

const restricts = (data: XPixelEvent) =>
  data.restricted_data_use?.toLowerCase() === "restrict_optimization";

/** The page address that a pixel's config allows, for events that the client sends itself. */
const pageFields = ({
  hide_page_location,
  page_location,
}: XPixelEvent = {}): XPixelEvent => ({
  ...(hide_page_location !== undefined && { hide_page_location }),
  ...(page_location !== undefined && { page_location }),
});

const untilVisible = (doc: Document, signal: AbortSignal) =>
  // oxlint-disable-next-line promise/avoid-new -- DOM event listeners expose callbacks on ES2022 browsers.
  new Promise<void>((resolve) => {
    const resume = () => {
      if (!doc.hidden || signal.aborted) {
        doc.removeEventListener("visibilitychange", resume);
        signal.removeEventListener("abort", resume);
        resolve();
      }
    };
    doc.addEventListener("visibilitychange", resume);
    signal.addEventListener("abort", resume, { once: true });
  });

const createClient = function createClient(
  win: Window,
  options: XOptions,
  emailMode: EmailMode = "normalize",
  past?: PastEntries
) {
  const controller = new AbortController();
  const { signal } = controller;
  const accounts = new Map<string, XPixelEvent>();
  const readAttribution = attribution(
    win.document,
    () => !options.dontSetCookie
  );

  const info = browserInfo(win);
  const globals: XPixelEvent = {
    integration: options.integration || "advertiser",
    p_id: "Twitter",
    p_user_id: "0",
    pl_id: randomId(),
    type: "javascript",
    version: VERSION,
  };
  let configured = false;
  let initialized = false;
  const baseCode = () => 2 + Number(initialized) + 2 * Number(configured);
  let current = "";
  const background = new Set<Promise<void>>();
  const auto = automatic(win, signal, options.dataLayerTracking === true, past);
  const allowsMetadata = (id: string) => {
    const data = { ...globals, ...accounts.get(id) };
    return (
      auto.canReport(id) &&
      !data.hide_page_location &&
      data.restricted_data_use?.toLowerCase() !== "restrict_optimization"
    );
  };
  const report = options.pageMetadata
    ? metadataReporter(win, signal, allowsMetadata)
    : undefined;
  const send = transport(win, signal, emailMode, report);
  const transmit = async function transmit(
    id: string,
    fields: XPixelEvent,
    eci: number,
    leave: boolean,
    defer: boolean
  ) {
    const event_id = randomId();
    if (defer) {
      await Promise.resolve();
    }
    if (signal.aborted) {
      return;
    }
    const account = eci === 3 || eci === 4 ? accounts.get(id) : undefined;
    const params = locationFields(win, {
      bci: baseCode(),
      ...globals,
      ...account,
      ...fields,
      eci,
      event_id,
      ...readAttribution(Boolean(id)),
      ...auto.engagement(id),
    });
    if (
      options.matchingScope &&
      auto.canMatch(id) &&
      params.restricted_data_use?.toLowerCase() !== "restrict_optimization"
    ) {
      matchContacts(options.matchingScope, params);
    }
    const device = await info(leave);
    if (signal.aborted) {
      return;
    }
    const force = leave || win.document.hidden;
    if (defer && win.document.hidden && !signal.aborted) {
      await untilVisible(win.document, signal);
      if (signal.aborted) {
        return;
      }
    }
    await send({ ...params, ...device }, eci !== 3 && eci !== 4, leave, force);
  };
  const settle = async (task: Promise<void>) => {
    try {
      await task;
    } catch {
      // Drop failed events rather than leaking a partially encoded request.
    } finally {
      background.delete(task);
    }
  };
  const schedule = function schedule(
    id: string,
    params: XPixelEvent,
    eci: number,
    leave = false,
    defer = eci === 3 || eci === 1
  ) {
    if (signal.aborted) {
      return;
    }
    const task = transmit(id, params, eci, leave, defer);
    background.add(task);
    settle(task);
  };
  auto.subscribe((id, name, data) => {
    schedule(
      id,
      {
        ...pageFields(accounts.get(id)),
        ...eventFields(data, name),
        txn_id: id,
      },
      2,
      name === "auto_page_leave",
      // The page view starts the session, so data layer events wait for it.
      name.startsWith("gtm_")
    );
  });
  const command = function command(...args: XCommand) {
    if (signal.aborted) {
      return;
    }
    if (args[0] === "set") {
      if (args.length === 2) {
        if (args[1] && args[1] instanceof Object) {
          Object.assign(globals, args[1]);
        }
      } else if (args[3]) {
        auto.configure(args[3], args[1], args[2]);
      }
      return;
    }
    const [action, id, data = {}] = args;
    if (!id || id !== String(id)) {
      return;
    }
    switch (action) {
      case "init": {
        current = id;
        initialized = true;
        auto.register(id);
        break;
      }
      case "config": {
        const fields = eventFields(data);
        if (restricts(data)) {
          auto.disable(id, "autoAdvancedMatching");
        }
        current = id;
        configured = true;
        accounts.set(id, { ...data, txn_id: id });
        schedule(id, { ...fields, txn_id: id }, 3);
        auto.register(id);
        break;
      }
      case "event": {
        schedule(accountId(id), { ...eventFields(data), txn_id: id }, 4);
        break;
      }
      case "track": {
        if (current) {
          schedule(
            current,
            {
              ...eventFields(data, id),
              ...legacyFields(data),
              txn_id: current,
            },
            2
          );
        }
        break;
      }
      default: {
        break;
      }
    }
  };
  const conversion = {
    buildPixel(url: string) {
      if (signal.aborted) {
        return;
      }
      const target = new URL(url, win.location.href);
      if (target.protocol !== "https:") {
        return;
      }
      target.searchParams.set("bci", String(baseCode()));
      target.searchParams.set("eci", "6");
      target.searchParams.sort();
      image(win.document, target.href, signal);
    },
    track(id: string, event: string, value?: number | string) {
      if (!id || !event) {
        throw new Error("Missing pixel ID or event");
      }
      const data: XPixelEvent = { events: event, merch_id: id };
      if (value) {
        data.value = value;
      }
      schedule(id, data, 5);
    },
    trackPid(id: string, data: XPixelEvent = {}) {
      if (!id) {
        throw new Error("Missing pixel ID");
      }
      schedule(id, { ...data, ...legacyFields(data), txn_id: id }, 1);
    },
  };
  return {
    command,
    conversion,
    dispose: () => controller.abort(),
    flush: async () => {
      await Promise.allSettled(background);
    },
  };
};

type Client = ReturnType<typeof createClient>;
/** Runs a client only while consent is granted, and repeats its setup after a grant. */
const createGate = (win: Window, options: XOptions, emailMode?: EmailMode) => {
  const setup = new Map<string, XCommand>();
  const globals: XPixelEvent = {};
  let active: Client | undefined;
  let disposed = false;
  let denied = options.consent === false;
  const remember = (args: XCommand) => {
    if (args[0] === "set") {
      if (args.length === 4) {
        // A "false" stays in force after a later "true", so keep one of each.
        if (args[2] === "false" || args[2] === "true") {
          setup.set(args.join(":"), args);
        }
      } else if (args[1] instanceof Object) {
        Object.assign(globals, args[1]);
      }
    } else if (args[0] === "config" || args[0] === "init") {
      const [action, id, data = {}] = args;
      if (action === "config") {
        try {
          eventFields(data);
          if (restricts(data)) {
            // An unrestricted config does not lift an earlier restriction.
            remember(["set", "autoAdvancedMatching", "false", id]);
          }
        } catch {
          // Keep the last valid config. An active client reports the error.
          return;
        }
      }
      const key = `${action}:${id}`;
      setup.delete(key);
      setup.set(key, args);
    }
  };
  const start = () => {
    // The data layer still holds events that were denied or already sent.
    const past = denied ? pastEntries(win) : undefined;
    denied = false;
    active = createClient(win, options, emailMode, past);
    active.command("set", globals);
    for (const args of setup.values()) {
      try {
        active.command(...args);
      } catch {
        // A malformed command must not discard the others.
      }
    }
  };
  const consent = (granted: boolean) => {
    if (disposed) {
      return;
    }
    if (granted) {
      if (!active) {
        start();
      }
      return;
    }
    const withdrawn = active;
    denied = true;
    active = undefined;
    clearAttribution(win.document);
    // Last, because an abort listener can grant consent again.
    withdrawn?.dispose();
  };
  const conversion: Client["conversion"] = {
    buildPixel: (url) => active?.conversion.buildPixel(url),
    track: (id, event, value) => active?.conversion.track(id, event, value),
    trackPid: (id, data) => active?.conversion.trackPid(id, copyInput(data)),
  };
  // A denied start only waits. Stored identifiers go on an explicit denial.
  if (options.consent !== false) {
    consent(true);
  }
  return {
    command(...input: XCommand) {
      if (disposed) {
        return;
      }
      // Commands run later and repeat after a grant, so keep what was passed.
      const args = copyInput(input);
      remember(args);
      active?.command(...args);
    },
    consent,
    conversion,
    dispose() {
      disposed = true;
      active?.dispose();
      active = undefined;
      setup.clear();
    },
    flush: async () => {
      await active?.flush();
    },
  };
};

export const createXPixel = function createXPixel(options: XPixelOptions) {
  const id = options.pixelId.trim();
  if (!id) {
    throw new Error("Missing X pixel ID");
  }
  const client = createGate(window, options);
  const pageView = function pageView(params = options.parameters ?? {}) {
    client.command("config", id, params);
  };
  pageView();
  return {
    ...client,
    event: (code: string, data: XPixelEvent = {}) =>
      client.command("event", code, data),
    pageView,
    set: (data: XPixelEvent) => client.command("set", data),
    track: (name: string, data: XPixelEvent = {}) =>
      client.command("track", name, data),
  };
};

// Keep a revoked stub inert. Calls made after disposal must not be replayed on a later installation.
const inactive = () => {
  /* Discard calls while the adapter is detached. */
};
const installed = createRegistry<Window, ReturnType<typeof createGate>>();
/**
 * Replaces an existing snippet. Form matching, page metadata and data layer
 * tracking are on unless you turn them off, as in the original.
 */
export const installXPixel = function installXPixel(options: XOptions = {}) {
  const win: XWindow = window;
  const existing = installed.get(win);
  if (existing) {
    return existing;
  }
  if (win.twttr?.conversion || (win.twq?.exe && win.twq.exe !== inactive)) {
    throw new Error("An X Pixel is already installed");
  }
  const stub: Twq = win.twq ?? ((...args: XCommand) => stub.exe?.(...args));
  stub.queue ??= [];
  stub.version ??= "1.1";
  if (options.integration !== undefined) {
    stub.integration = options.integration;
  }
  if (options.dontSetCookie !== undefined) {
    stub.dontSetCookie = options.dontSetCookie;
  }
  const client = createGate(
    win,
    {
      dataLayerTracking: true,
      matchingScope: win.document,
      pageMetadata: true,
      ...options,
      get dontSetCookie() {
        return stub.dontSetCookie ?? false;
      },
      integration: stub.integration || "advertiser",
    },
    "verbatim"
  );
  win.twq = stub;
  stub.exe = client.command;
  const createdTwttr = !win.twttr;
  win.twttr ??= {};
  win.twttr.conversion = client.conversion;
  const handle = {
    ...client,
    dispose() {
      if (!installed.release(win, handle)) {
        return;
      }
      client.dispose();
      if (stub.exe === client.command) {
        stub.exe = inactive;
      }
      if (win.twttr?.conversion === client.conversion) {
        delete win.twttr.conversion;
        if (createdTwttr && !Object.keys(win.twttr).length) {
          delete win.twttr;
        }
      }
    },
  };
  installed.set(win, handle);
  for (const args of stub.queue.splice(0)) {
    try {
      client.command(...args);
    } catch (error) {
      queueMicrotask(() => {
        if (win.reportError) {
          win.reportError(error);
        } else {
          console.warn("X Pixel skipped an invalid queued command");
        }
      });
    }
  }
  return handle;
};
