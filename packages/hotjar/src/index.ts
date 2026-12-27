import { exposeGlobal, installOnce } from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import type { Fields } from "@ownside/core/values";

import type { Tracker } from "./analytics.js";
import { createClient } from "./client.js";
import type { HotjarOptions } from "./client.js";
import type { HotjarCommand } from "./tag.js";

export type { HotjarOptions } from "./client.js";
export { extractSettings } from "./settings.js";
export type { HotjarSettings, ListenMode, TargetingRule } from "./settings.js";
export type { LabelOptions, SurveyLabels } from "./surveys/labels.js";
export type { HotjarCommand, HotjarHosts } from "./tag.js";

/** Record sessions and show the surveys of one Hotjar site. */
export const createHotjar = (options: HotjarOptions) => {
  const client = createClient(options);
  return {
    consent: client.consent,
    dispose: client.dispose,
    /** Tag the recording and start everything that waits for this event. */
    event: (name: string) => client.perform(["event", name]),
    flush: client.flush,
    /** Describe the visitor. Values can be texts, numbers, booleans or dates. */
    identify: (user: string | null, attributes: Fields = {}) =>
      client.perform(["identify", user, attributes]),
    /** Whether this session belongs to the recorded sample. */
    get inSample() {
      return client.inSample;
    },
    /** Send the visitor ID through this Google Analytics tracker. */
    setTracker: (tracker: Tracker) => client.perform(["gaSetTracker", tracker]),
    /** Report a page view. Sites with automatic detection do not need it. */
    stateChange: (url?: string) => client.perform(["stateChange", url]),
    tag: (tags: readonly string[]) =>
      client.perform(["tagRecording", [...tags]]),
    /** Start everything that waits for this event, without tagging the recording. */
    trigger: (name: string) => client.perform(["trigger", name]),
  };
};
export type Hotjar = ReturnType<typeof createHotjar>;

type QueuedCommand = ArrayLike<HotjarCommand[number]> &
  Iterable<HotjarCommand[number]>;
type HotjarFunction = ((...command: HotjarCommand) => void) & {
  isIncludedInSample?: () => boolean | undefined;
  q?: QueuedCommand[];
  scriptLoaded?: boolean;
  settings?: Fields;
};
interface Globals extends Window {
  _hjSettings?: { hjid?: number | string; hjsv?: number | string };
  hj?: HotjarFunction;
  hjBootstrapCalled?: (number | string)[];
  hjSiteSettings?: Fields;
}
export type InstallOptions = Partial<HotjarOptions>;

const longestQueue = 100;
// SAFETY: perform ignores unknown names, and each command checks its values.
const readCommand = (entry: QueuedCommand) => [...entry] as HotjarCommand;

const installGlobal = (host: Globals, options: InstallOptions) => {
  if (host.hj?.scriptLoaded) {
    throw new Error("Hotjar is already installed");
  }
  const { hjid, hjsv } = host._hjSettings ?? {};
  const queue = [...(host.hj?.q ?? [])];
  const client = createClient({
    ...options,
    consent: false,
    others: (host.hjBootstrapCalled ?? []).map(Number),
    pageSettings: host.hjSiteSettings,
    siteId: options.siteId ?? Number(hjid),
    version: options.version ?? (Number(hjsv) || 6),
  });
  const add = (...entries: QueuedCommand[]) => {
    for (const entry of entries) {
      queue[queue.length] = entry;
      client.perform(readCommand(entry));
    }
    queue.splice(0, queue.length - longestQueue);
    return queue.length;
  };
  const call: HotjarFunction = (...command) => {
    add(command);
  };
  const early = [...queue];
  queue.push = add;
  call.q = queue;
  call.scriptLoaded = true;
  call.settings = host.hjSiteSettings ?? {};
  const restore = exposeGlobal(host, "hj", call);
  client.onReady(() => {
    call.isIncludedInSample = () => client.inSample;
  });
  client.consent(options.consent ?? true);
  for (const entry of early) {
    client.perform(readCommand(entry));
  }
  return {
    consent: client.consent,
    dispose() {
      client.dispose();
      restore();
    },
    flush: client.flush,
  };
};
const installations = createRegistry<
  Globals,
  ReturnType<typeof installGlobal>
>();

/** Replace the hj queue of the Hotjar snippet, whose settings it reads. */
export const installHotjar = (options: InstallOptions = {}) => {
  const host: Globals = window;
  return installOnce(installations, host, () => installGlobal(host, options));
};
