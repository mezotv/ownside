import { installations as createRegistry } from "@ownside/core/lifecycle";
import { copyInput } from "@ownside/core/values";

import { createTikTokPixel } from "./client.js";
import type { TikTokClient } from "./client.js";
import {
  clearIdentifiers,
  endsRefusingCookies,
  storeCookiePreference,
} from "./storage.js";
import type {
  Command,
  Options,
  EventOptions,
  Identity,
  Properties,
} from "./types.js";

export { createTikTokPixel } from "./client.js";
export type { TikTokClient } from "./client.js";
export type * from "./types.js";
type Commands = Command[] & {
  _i?: Record<string, Command[]>;
  _o?: Record<string, Options>;
};
interface Host {
  readonly location?: Location;
  ttq?: Commands | TikTokQueue;
}

const keepRefusal = (commands: Command[]) => {
  if (endsRefusingCookies(commands)) {
    storeCookiePreference(false);
  }
};

const install = (host: Host, options: Options, remove: () => void) => {
  const stub = host.ttq;
  if (stub && !Array.isArray(stub)) {
    throw new Error("TikTok Pixel already active");
  }
  const clients = new Map<string, TikTokClient>();
  const backlog: Command[] = [];
  let disposed = false;
  let { consent } = options;
  if (consent === "revoke") {
    clearIdentifiers();
  }
  const dispatch = (command: Command) => {
    if (disposed) {
      return;
    }
    if (command[0] === "ready") {
      command[1]();
      return;
    }
    switch (command[0]) {
      case "grantConsent": {
        consent = "grant";
        break;
      }
      case "holdConsent": {
        consent = "hold";
        break;
      }
      case "revokeConsent": {
        consent = "revoke";
        keepRefusal(backlog.splice(0));
        clearIdentifiers();
        break;
      }
      default: {
        break;
      }
    }
    if (!clients.size) {
      if (consent === "revoke") {
        keepRefusal([command]);
      } else {
        backlog.push(copyInput(command));
      }
    }
    for (const client of clients.values()) {
      client.dispatch(command);
    }
  };
  const load = (id: string, settings: Options = {}) => {
    if (disposed) {
      throw new Error("TikTok Pixel disposed");
    }
    const active = clients.get(id);
    if (active) {
      return active;
    }
    const client = createTikTokPixel({
      clicks: true,
      metadata: true,
      ...settings,
      ...options,
      consent: consent ?? settings.consent ?? "grant",
      pixelId: id,
    });
    clients.set(id, client);
    for (const command of backlog.splice(0)) {
      client.dispatch(command);
    }
    return client;
  };
  const api = {
    disableCookie: () => dispatch(["disableCookie"]),
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      for (const client of [...clients.values()].toReversed()) {
        client.dispose();
      }
      clients.clear();
      backlog.length = 0;
      if (host.ttq === api) {
        if (stub) {
          host.ttq = stub;
        } else {
          delete host.ttq;
        }
      }
      remove();
    },
    enableCookie: () => dispatch(["enableCookie"]),
    flush: () =>
      Promise.all([...clients.values()].map((client) => client.flush())),
    grantConsent: () => dispatch(["grantConsent"]),
    holdConsent: () => dispatch(["holdConsent"]),
    identify: (data: Identity) => dispatch(["identify", data]),
    instance: (id: string) => clients.get(id),
    instances: () => [...clients.values()],
    load,
    page: (data: Properties = {}) => dispatch(["page", data]),
    push: (...commands: Command[]) => {
      for (const command of commands) {
        dispatch(command);
      }
    },
    ready: (onReady: () => void) => dispatch(["ready", onReady]),
    revokeConsent: () => dispatch(["revokeConsent"]),
    track: (name: string, data: Properties = {}, extra: EventOptions = {}) =>
      dispatch(["track", name, data, extra]),
  };
  host.ttq = api;
  const entries = Object.entries(stub?._i ?? {});
  for (const [id] of entries) {
    load(id, stub?._o?.[id]);
  }
  for (const command of stub?.splice(0) ?? []) {
    dispatch(command);
  }
  // Apply global consent before reading buffered per-pixel events.
  for (const [id, queue] of entries) {
    const client = clients.get(id);
    for (const command of queue.splice(0)) {
      client?.dispatch(command);
    }
  }
  return api;
};
export type TikTokQueue = ReturnType<typeof install>;
const activeQueue = createRegistry<Host, TikTokQueue>();
export const installTikTokPixel = (options: Options = {}) => {
  const host: Host = window;
  const existing = activeQueue.get(host);
  if (existing) {
    return existing;
  }
  const api = install(host, options, () => activeQueue.release(host, api));
  activeQueue.set(host, api);
  return api;
};
