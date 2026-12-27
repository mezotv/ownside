import { consentGate, exposeGlobal, installOnce } from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import { accountClaims } from "@ownside/events/accounts";

import { parseCommand } from "./commands.js";
import type { Command } from "./commands.js";
import type { ConsentSignal, ConsentValue } from "./consent.js";
import { contactRecord } from "./contact-record.js";
import { findContacts } from "./contacts.js";
import type { AutomaticContacts } from "./contacts.js";
import { isKnownTag, splitNames, tagEngine } from "./engine.js";
import type { TagEngine, TagOptions } from "./engine.js";
import { isCommand, pageLayer } from "./page-layer.js";
import type { Entry, LayerHost } from "./page-layer.js";
import type { LayerReader } from "./user-fields.js";
import { plainFields } from "./values.js";
import type { GtagParameters, GtagValue } from "./values.js";

export type { AutomaticContacts } from "./contacts.js";
export type { ConsentSignal, ConsentValue } from "./consent.js";
export type { TagOptions } from "./engine.js";
export type { Redaction } from "./redaction.js";
export type { Condition, CreatedEvent, ModifiedEvent } from "./rules.js";
export type {
  AdvertisingSettings,
  AnalyticsSettings,
  DestinationSettings,
  EnhancedMeasurement,
  UserDataSettings,
} from "./settings.js";
export type { UserDataFields } from "./user-fields.js";
export type { GtagCallback, GtagParameters, GtagValue } from "./values.js";

/** The states of Google Consent Mode. Pages may also pass signals of other products. */
export type ConsentStates = Partial<Record<ConsentSignal, ConsentValue>> &
  Record<string, ConsentValue | undefined>;
export interface ConsentDefaultOptions {
  /** Regions such as "GB" or "US-CA". Applies everywhere when you leave it out. */
  region?: readonly string[];
  /** Milliseconds to hold events back until the consent banner answers. */
  waitForUpdate?: number;
}
export interface GtagOptions extends TagOptions {
  /**
   * Whether the tag may run at all. Without it, the tag sends nothing, sets no
   * cookies and drops events. Defaults to true.
   */
  consent?: boolean;
}

const createClient = (
  options: GtagOptions,
  route: string,
  { isGlobal = false, layer }: { isGlobal?: boolean; layer?: LayerReader } = {}
) => {
  let engine: TagEngine | undefined;
  let disposed = false;
  let container: string | undefined;
  const claims = accountClaims(route);
  const claim = (target: string) => {
    for (const tag of [target, ...(options.tags?.[target] ?? [])]) {
      // A listener of the claim before can dispose this client.
      if (!disposed && isKnownTag(tag)) {
        claims.add(`google:${tag.split("/")[0]}`);
      }
    }
  };
  // A new grant starts with the settings that the page has given so far.
  const remembered: Command[] = [];
  const gate = consentGate((signal) => {
    const current = tagEngine(options, signal, { container, isGlobal, layer });
    engine = current;
    signal.addEventListener(
      "abort",
      () => {
        engine = undefined;
      },
      { once: true }
    );
    for (const command of remembered) {
      current.execute(command);
    }
  });
  const run = (command?: Command) => {
    if (!command || disposed) {
      return;
    }
    // A container fires its own tags again after a new grant.
    const isManaged = "container" in command;
    if (command.type === "config") {
      claim(command.id);
    } else if (command.type === "event" && isManaged) {
      // The tags of a container need no config command.
      for (const target of splitNames(command.fields.send_to)) {
        claim(target);
      }
    }
    // A listener of a claim can dispose this client.
    if (disposed && command.type !== "event") {
      return;
    }
    if (!isManaged && command.type !== "event" && command.type !== "get") {
      remembered.push(command);
    }
    if (engine && !disposed) {
      engine.execute(command);
    } else if (command.type === "event" && command.callback) {
      // Pages may continue only after the callback, for example with a navigation.
      setTimeout(command.callback, 0);
    }
  };
  const execute = (values: readonly GtagValue[]) => run(parseCommand(values));
  gate.consent(options.consent ?? true);
  return {
    /** Configure a destination and measure a page view. */
    config: (id: string, parameters: GtagParameters = {}) =>
      execute(["config", id, parameters]),
    /** Allow or stop the whole tag. Consent Mode states work independently. */
    consent: (granted: boolean) => gate.consent(granted),
    /** Set the Consent Mode states that apply before the visitor chooses. */
    consentDefault: (
      states: ConsentStates,
      { region, waitForUpdate }: ConsentDefaultOptions = {}
    ) =>
      execute([
        "consent",
        "default",
        { ...states, region, wait_for_update: waitForUpdate },
      ]),
    /** Pass on what the visitor chose. */
    consentUpdate: (states: ConsentStates) =>
      execute(["consent", "update", states]),
    dispose() {
      disposed = true;
      claims.release();
      gate.dispose();
      remembered.length = 0;
    },
    event: (name: string, parameters: GtagParameters = {}) =>
      execute(["event", name, parameters]),
    execute,
    /** Send all waiting events now. */
    flush: async () => {
      await engine?.flush();
    },
    get: (
      id: string,
      name: string,
      receive: (value?: string | number) => void
    ) => execute(["get", id, name, receive]),
    /** Add parameters to all later events. */
    set: (parameters: GtagParameters) => execute(["set", parameters]),
    /**
     * Commands for the tags of a Google Tag Manager container, by its numeric ID.
     * They go to the destinations they name and join no group.
     */
    tagManager(id: string) {
      container ??= id;
      engine?.manage(container);
      const mark = (command?: Command) =>
        command?.type === "config" || command?.type === "event"
          ? { ...command, container: id }
          : command;
      return {
        config: (target: string, parameters: GtagParameters = {}) =>
          run(mark(parseCommand(["config", target, parameters]))),
        event: (
          target: string,
          name: string,
          parameters: GtagParameters = {},
          usage: readonly number[] = []
        ) => {
          const command = mark(
            parseCommand(["event", name, { ...parameters, send_to: target }])
          );
          run(command?.type === "event" ? { ...command, usage } : command);
        },
        /** Look for contact details on the page, in the form of `user_data`. */
        findContacts: (settings: AutomaticContacts): GtagParameters =>
          engine?.sharesContacts() ? contactRecord(findContacts(settings)) : {},
        /** Keep advertising clicks and pass them to other domains. */
        linkConversions: (parameters: GtagParameters = {}) =>
          run({
            container: id,
            fields: plainFields(parameters),
            type: "linker",
          }),
        /** Send contact details to an advertising account without a conversion. */
        sendContacts: (target: string, parameters: GtagParameters = {}) => {
          const command = mark(
            parseCommand([
              "event",
              "form_submit",
              { ...parameters, send_to: target },
            ])
          );
          run(
            command?.type === "event"
              ? { ...command, onlyContacts: true }
              : command
          );
        },
      };
    },
  };
};

/** Create an independent client that leaves the globals of the page alone. */
export const createGtag = (options: GtagOptions) => {
  const { execute: _execute, ...client } = createClient(
    options,
    "createGtag()"
  );
  return client;
};
export type GtagClient = ReturnType<typeof createGtag>;

export interface GtagHost extends LayerHost {
  dataLayer?: Entry[];
  gtag?: (...values: GtagValue[]) => void;
}
export interface InstallOptions extends GtagOptions {
  /** The name of the global queue. Defaults to "dataLayer". */
  dataLayer?: string;
}

const settingsOf = (command?: Command) =>
  command?.type === "set" ? command.fields : {};
/** The newest value of a key. Like the original, it does not look inside of values. */
const readLayer = (queue: readonly Entry[], key: string) => {
  for (const entry of queue.toReversed()) {
    const fields = isCommand(entry)
      ? settingsOf(parseCommand([...entry]))
      : plainFields(entry);
    if (fields[key] !== undefined) {
      return fields[key];
    }
  }
};

const install = (options: InstallOptions, host: GtagHost) => {
  const name = options.dataLayer ?? "dataLayer";
  // SAFETY: The page owns this queue. Every entry is checked before it is used.
  const queues = host as Record<string, Entry[] | undefined> & GtagHost;
  const queue = queues[name] ?? [];
  queues[name] = queue;
  const { execute, ...client } = createClient(options, "installGtag()", {
    isGlobal: true,
    layer: (key) => readLayer(queue, key),
  });
  const layer = pageLayer({ execute, host, name, queue });
  layer.register(options.id ?? "");
  if (host.gtag === undefined) {
    layer.lend(
      exposeGlobal(host, "gtag", function gtag() {
        // The queue tells commands from other entries by their type.
        // oxlint-disable-next-line prefer-rest-params
        queue.push(arguments);
      })
    );
  }
  layer.start();
  return {
    ...client,
    dispose() {
      client.dispose();
      layer.dispose();
    },
  };
};

const installed = createRegistry<object, ReturnType<typeof install>>();

/**
 * Take over the queue of an existing gtag snippet, run what it holds and answer
 * later calls. A second call returns the current handle.
 */
export const installGtag = (
  options: InstallOptions = {},
  host: GtagHost = window
) => installOnce(installed, host, () => install(options, host));
