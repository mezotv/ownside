import { isCallable } from "@ownside/core/callable";
import { exposeGlobal, installOnce } from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import type { Fields } from "@ownside/core/values";

import type { LuckyOrangeApi } from "./api.js";
import { createClient } from "./client.js";
import type { LuckyOrangeOptions } from "./client.js";
import { installLegacyQueue } from "./legacy.js";
import type { LegacyGlobals } from "./legacy.js";
import { findSiteId } from "./site-id.js";
import type { SiteGlobals } from "./site-id.js";

export type { LuckyOrangeApi } from "./api.js";
export type { LuckyOrangeOptions } from "./client.js";
export type { LuckyOrangeHosts } from "./hosts.js";
export type { LuckyOrangeSettings } from "./settings.js";

/** Record visits, events and sessions for one Lucky Orange site. */
export const createLuckyOrange = ({
  consent = true,
  ...options
}: LuckyOrangeOptions) => {
  const client = createClient(options);
  client.consent(consent);
  return {
    closeMessenger: () =>
      client.perform((tag) => tag.runtime?.messenger?.close()),
    consent: client.consent,
    dispose: client.dispose,
    flush: client.flush,
    /** Describe the visitor. The user ID joins visits from several devices. */
    identify: (user: string | null, meta: Fields = {}) =>
      client.perform((tag) => tag.identify(user, meta)),
    /** Open the chat window, if the site has one. */
    openMessenger: () =>
      client.perform((tag) => tag.runtime?.messenger?.open()),
    /** Run a task with the LO object of Lucky Orange as soon as it is complete. */
    ready: client.ready,
    /** Start a new recording of the page. */
    startRecording: () =>
      client.perform((tag) => tag.runtime?.recorder?.start()),
    stopRecording: () => client.perform((tag) => tag.runtime?.recorder?.stop()),
    /** Report an event. A number in `meta.revenue` counts as revenue. */
    track: (name: string, meta?: Fields) =>
      client.perform((tag) => tag.track(name, meta)),
  };
};
export type LuckyOrange = ReturnType<typeof createLuckyOrange>;

type QueueEntry = readonly [name: string, task?: (api: LuckyOrangeApi) => void];
interface Globals extends LegacyGlobals, SiteGlobals {
  LO?: LuckyOrangeApi;
  LOQ?: QueueEntry[] | { push: (...entries: QueueEntry[]) => void };
}
export type InstallOptions = Partial<LuckyOrangeOptions>;

const installGlobal = (
  host: Globals,
  { consent = true, ...options }: InstallOptions
) => {
  if (host.LO) {
    throw new Error("Lucky Orange is already installed");
  }
  const client = createClient({
    ...options,
    siteId: options.siteId ?? findSiteId(host) ?? "",
  });
  let restoreApi: (() => void) | undefined;
  client.onReady((api) => {
    restoreApi?.();
    restoreApi = exposeGlobal(host, "LO", api);
  });
  client.consent(consent);
  const perform = ([name, task]: QueueEntry) => {
    if (name === "ready" && task && isCallable(task)) {
      client.ready(task);
    }
  };
  const early = Array.isArray(host.LOQ) ? [...host.LOQ] : [];
  const restoreQueue = exposeGlobal(host, "LOQ", {
    push(...entries) {
      for (const entry of entries) {
        perform(entry);
      }
    },
  });
  for (const entry of early) {
    perform(entry);
  }
  const restoreLegacy = installLegacyQueue(host, client);
  return {
    consent: client.consent,
    dispose() {
      client.dispose();
      restoreLegacy();
      restoreQueue();
      restoreApi?.();
    },
    flush: client.flush,
  };
};
const installations = createRegistry<
  Globals,
  ReturnType<typeof installGlobal>
>();

/** Replace the script of the Lucky Orange snippet, including its LOQ and _loq queues. */
export const installLuckyOrange = (options: InstallOptions = {}) => {
  const host: Globals = window;
  return installOnce(installations, host, () => installGlobal(host, options));
};
