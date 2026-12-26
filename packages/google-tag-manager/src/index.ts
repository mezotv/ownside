import { exposeGlobal } from "@ownside/core/client";
import { consentRecord } from "@ownside/core/consent-record";
import type { ConsentRecordHost } from "@ownside/core/consent-record";

import type { ConsentStates } from "./consent.js";
import { versionOf } from "./container.js";
import type { ContainerExport, ContainerVersion } from "./container.js";
import { createEngine, createNumbering } from "./engine.js";
import type { EngineOptions, Entry, Numbering } from "./engine.js";
import { googleTags } from "./google-tags.js";
import { needsHook } from "./tags.js";
import { callSafely, ownOf } from "./values.js";
import type { LayerRecord, LayerValue } from "./values.js";
import { lacksReader } from "./variables.js";

export type { ConsentStates, ConsentValue } from "./consent.js";
export type { ContainerExport, ContainerVersion } from "./container.js";
export type { Entry } from "./engine.js";
export type { GoogleClient } from "./google.js";
export type { ContactSearch, ContainerCommands } from "./google-tags.js";
export type { ReadVariable } from "./parameters.js";
export type { TagContext, TagHook, TagReport } from "./tags.js";
export type {
  GoogleParameters,
  GoogleValue,
  LayerCallback,
  LayerRecord,
  LayerValue,
} from "./values.js";
export type { VariableHook } from "./variables.js";

export interface TagManagerOptions extends EngineOptions {
  /** Consent Mode states that apply before the visitor chooses. */
  consentDefaults?: ConsentStates;
  /** The export of your container, from Admin > Export Container. */
  container: ContainerExport | ContainerVersion;
  /** The public ID, such as "GTM-ABC123". Defaults to the ID in the export. */
  id?: string;
  /** The event that follows a consent update. Defaults to "consent-update". */
  updateEventName?: string;
}
export interface Unsupported {
  name: string;
  type: string;
}

const publicIdOf = ({ container, id }: TagManagerOptions) =>
  id ?? versionOf(container).container?.publicId ?? "";
const describe = ({
  name = "",
  type = "",
}: {
  name?: string | undefined;
  type?: string | undefined;
}): Unsupported => ({ name, type });
/** Tags and variables that do nothing until the options bring their code. */
const listUnsupported = (options: TagManagerOptions) => {
  const { tag = [], variable = [] } = versionOf(options.container);
  const { google, tags = {}, variables = {} } = options;
  const lacksTag = tag.filter(
    (entry) =>
      !ownOf(tags, entry.name ?? "") &&
      (needsHook(entry) || (!google && googleTags.has(entry.type ?? "")))
  );
  const lacksVariable = variable.filter(
    (entry) =>
      !ownOf(variables, entry.name ?? "") &&
      lacksReader(entry, google !== undefined)
  );
  return {
    tags: lacksTag.map(describe),
    variables: lacksVariable.map(describe),
  };
};

/** Commands reach the queue in the form that `gtag()` gives them. */
const commandOf: (...values: LayerValue[]) => Entry = function commandOf() {
  // The queue tells commands from lists by their type.
  // oxlint-disable-next-line prefer-rest-params
  return arguments;
};

const mostEntries = 1000;
/**
 * Globals that an Ownside package made for the page. They stay until the last tag
 * leaves the queue. The key is shared, because each package can have its own bundle.
 */
const globalsKey = Symbol.for("@ownside/layer-globals");
interface LayerState {
  [globalsKey]?: (() => void)[];
  gtmDom?: boolean;
  gtmLoad?: boolean;
  subscribers?: number;
}
/** Run a container on a queue, which belongs to the page or to a client alone. */
const attach = (
  queue: Entry[],
  options: TagManagerOptions,
  {
    host,
    numbering = createNumbering(),
    state = {},
  }: { host?: TagManagerHost; numbering?: Numbering; state?: LayerState } = {}
) => {
  const { consentDefaults, updateEventName = "consent-update" } = options;
  const stopped = new AbortController();
  const { signal } = stopped;
  // SAFETY: Tag Manager lets the method answer whether tags ran.
  const pushes = queue as { push: (...entries: Entry[]) => boolean | number };
  const previous = pushes.push;
  // Scripts may wrap the method of the queue to see every message.
  const add = (...entries: Entry[]) => pushes.push(...entries) !== false;
  const engine = createEngine({
    numbering,
    options,
    publicId: publicIdOf(options),
    push: add,
    queue,
    ...(host && { recorder: consentRecord(signal, host) }),
    subscribers: () => state.subscribers ?? 1,
    version: versionOf(options.container),
  });
  const push = (...entries: Entry[]) => {
    if (signal.aborted) {
      // Another script or container still holds on to this function.
      return previous.apply(queue, entries);
    }
    // A tag of another container can push more. This one has to know of these first.
    engine.enqueue(entries);
    const answer = previous.apply(queue, entries);
    queue.splice(0, Math.max(0, queue.length - mostEntries));
    // Another container on the same queue may have run tags as well.
    const hasRun = !signal.aborted && engine.drain();
    return !hasRun && answer !== false;
  };
  engine.enqueue([
    ...(consentDefaults
      ? [commandOf("consent", "default", consentDefaults)]
      : []),
    ...queue,
  ]);
  state.subscribers = (state.subscribers ?? 0) + 1;
  const restore = exposeGlobal(pushes, "push", push);
  /** Tell every container on the queue once how far the page is. */
  const announce = (key: "gtmDom" | "gtmLoad", event: string) => {
    if (!state[key]) {
      state[key] = true;
      add({ event });
    }
  };
  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      () => announce("gtmDom", "gtm.dom"),
      { once: true, signal }
    );
  } else {
    announce("gtmDom", "gtm.dom");
  }
  if (document.readyState === "complete") {
    announce("gtmLoad", "gtm.load");
  } else {
    window.addEventListener("load", () => announce("gtmLoad", "gtm.load"), {
      once: true,
      signal,
    });
  }
  engine.consent(options.consent ?? true);
  setTimeout(() => engine.open(), 0);

  const command = (...values: LayerValue[]) => {
    add(commandOf(...values));
  };
  return {
    client: {
      /** Allow or stop the whole container. Consent Mode states work independently. */
      consent: (granted: boolean) => engine.consent(granted),
      /** Pass on what the visitor chose, followed by the update event. */
      consentUpdate(states: ConsentStates) {
        command("consent", "update", states);
        command("event", updateEventName);
      },
      dispose() {
        if (signal.aborted) {
          return;
        }
        stopped.abort();
        engine.dispose();
        restore();
        state.subscribers = (state.subscribers ?? 1) - 1;
      },
      /** Send all waiting events of Google's tags now. */
      flush: async () => {
        // Commands can still wait for the container to open.
        engine.open();
        await options.google?.flush?.();
      },
      /** Read a value of the data layer by its path. */
      get: (path: string) => engine.layer.get(path),
      /** Run a `gtag()` command. */
      gtag: command,
      /** Add messages to the data layer. It answers false when a tag has fired. */
      push: (...entries: Entry[]) => add(...entries),
      /** Tags and variables that need a hook or a Google client to work. */
      unsupported: listUnsupported(options),
    },
    layer: engine.layer,
  };
};

const startEvent = () => ({ event: "gtm.js", "gtm.start": Date.now() });

/** Run a container on a data layer of its own, apart from the globals of the page. */
export const createGoogleTagManager = (options: TagManagerOptions) => {
  const queue: Entry[] = [startEvent()];
  return attach(queue, options).client;
};
export type TagManagerClient = ReturnType<typeof createGoogleTagManager>;

export interface InstallOptions extends TagManagerOptions {
  /** The name of the global queue. Defaults to "dataLayer". */
  dataLayer?: string;
  /**
   * Add the "gtm.js" event that starts a container. Leave it out when your snippet
   * pushes the event. Defaults to false.
   */
  start?: boolean;
}
type ContainerGlobal = LayerRecord;
export interface TagManagerHost extends ConsentRecordHost {
  google_tag_manager?: Record<string, ContainerGlobal | LayerState>;
}

interface Hiding {
  [id: string]: LayerValue;
  end?: LayerValue;
}
/** Show a page that waits for its containers. */
const reveal = (queue: Entry[], id: string) => {
  // SAFETY: The anti-flicker snippet keeps its state on the queue.
  const { hide } = queue as Entry[] & { hide?: Hiding };
  if (!hide?.end || hide[id] === undefined) {
    return;
  }
  hide[id] = false;
  if (!Object.values(hide).includes(true)) {
    callSafely(hide.end);
    hide.end = null;
  }
};

/** All containers of a page count its events together. */
const numberings = new WeakMap<TagManagerHost, Numbering>();
const install = (options: InstallOptions, host: TagManagerHost) => {
  const { dataLayer: name = "dataLayer", start } = options;
  const id = publicIdOf(options);
  // SAFETY: The page owns this queue. Every entry is checked before it is used.
  const queues = host as Record<string, Entry[] | undefined> & TagManagerHost;
  const queue = queues[name] ?? [];
  queues[name] = queue;
  if (start) {
    queue.push(startEvent());
  }
  const registry = host.google_tag_manager ?? {};
  host.google_tag_manager = registry;
  // SAFETY: Tag Manager keeps the state of a queue under the name of the queue.
  const state = (registry[name] ?? {}) as LayerState;
  registry[name] = state;
  const numbering = numberings.get(host) ?? createNumbering();
  numberings.set(host, numbering);
  const { client, layer } = attach(queue, options, { host, numbering, state });
  const global: ContainerGlobal = {
    bootstrap: Date.now(),
    callback() {
      // Containers that load by themselves call this. Nothing waits here.
    },
    dataLayer: { ...layer, name },
    onHtmlFailure() {
      // Tags with code use hooks, which report by their result.
    },
    onHtmlSuccess() {
      // Tags with code use hooks, which report by their result.
    },
  };
  registry[id] = global;
  // SAFETY: The command is a global function under a name of its own.
  const commands = host as Record<string, typeof client.gtag | undefined> &
    TagManagerHost;
  const command = name === "dataLayer" ? "gtag" : `${name}Gtag`;
  if (commands[command] === undefined) {
    state[globalsKey] = [
      ...(state[globalsKey] ?? []),
      exposeGlobal(commands, command, client.gtag),
    ];
  }
  const reveals = setTimeout(() => reveal(queue, id), 0);
  return {
    ...client,
    dispose() {
      clearTimeout(reveals);
      client.dispose();
      if (registry[id] === global) {
        Reflect.deleteProperty(registry, id);
      }
      if (!state.subscribers && registry[name] === state) {
        Reflect.deleteProperty(registry, name);
        for (const remove of state[globalsKey] ?? []) {
          remove();
        }
      }
    },
  };
};

const installed = new WeakMap<
  object,
  Map<string, ReturnType<typeof install>>
>();

/**
 * Run a container on the data layer of the page. It works through the messages that
 * wait there and answers later ones. A page can have several containers. A second
 * call for the same container returns the current handle.
 */
export const installGoogleTagManager = (
  options: InstallOptions,
  host: TagManagerHost = window
) => {
  const id = publicIdOf(options);
  const handles =
    installed.get(host) ?? new Map<string, ReturnType<typeof install>>();
  installed.set(host, handles);
  const current = handles.get(id);
  if (current) {
    return current;
  }
  const handle = install(options, host);
  const { dispose } = handle;
  handle.dispose = () => {
    dispose();
    if (handles.get(id) === handle) {
      handles.delete(id);
    }
  };
  handles.set(id, handle);
  return handle;
};
