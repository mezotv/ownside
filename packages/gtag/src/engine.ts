import { later } from "@ownside/core/client";
import { consentRecord } from "@ownside/core/consent-record";
import { listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { ads } from "./ads.js";
import { analytics } from "./analytics.js";
import { mergeFields } from "./commands.js";
import type { Command } from "./commands.js";
import { consentMode, consentSignals } from "./consent.js";
import type { Context, Destination } from "./context.js";
import { conversionLinker } from "./conversion-linker.js";
import { environment as describeEnvironment } from "./environment.js";
import { pageState } from "./event.js";
import type { TagEvent } from "./event.js";
import { floodlight } from "./floodlight.js";
import { linker } from "./linker.js";
import { privacySignals } from "./privacy.js";
import type { Place } from "./regions.js";
import type { DestinationSettings } from "./settings.js";
import { transport } from "./transport.js";
import type { LayerReader } from "./user-fields.js";
import { isTrue, textOfValue } from "./values.js";
import { visitQueue } from "./visit-queue.js";

export interface TagOptions extends Place {
  /**
   * Internal. Shortens the addresses of an Analytics hit when it leaves. The hit
   * then also reports the consent of that moment.
   */
  cleanAddress?: ((address: string) => string) | undefined;
  /**
   * Internal. Called during the command when the rate limit drops its Analytics
   * event. Events then count when they happen, also those that wait.
   */
  onDrop?: (() => void) | undefined;
  /** Account settings by destination ID, such as "G-XXXXXXXXXX" or "AW-123456789". */
  destinations?: Record<string, DestinationSettings>;
  /** The first tag of the page. Hits of the others refer to its container. */
  id?: string;
  /**
   * Destinations behind a Google tag. A config or send_to for "GT-XXXXXXX" reaches
   * all of them, as the account settings do in the original.
   */
  tags?: Record<string, readonly string[]>;
}

const defaultGroup = "default";
const redactionSetting = "ads_data_redaction";
const callbackTimeout = 2000;
const patterns = {
  ads: /^AW-\d+$/u,
  analytics: /^(?:G|MC)-[\w-]+$/u,
  floodlight: /^DC-\d+$/u,
};

/** Split "AW-123/label" into the destination and the rest. */
const destinationOf = (target: string) => target.split("/")[0] ?? target;
export const splitNames = (value: Value) =>
  (Array.isArray(value) ? listOf(value) : [value])
    .flatMap((item) => textOfValue(item).replaceAll(/\s/gu, "").split(","))
    .filter(Boolean);

const createDestination = (
  id: string,
  context: Context,
  settings: DestinationSettings
): Destination | undefined => {
  if (patterns.analytics.test(id)) {
    return analytics(context, { ...settings, property: id });
  }
  if (patterns.ads.test(id)) {
    return ads(context, { ...settings, account: id });
  }
  return patterns.floodlight.test(id)
    ? floodlight(context, { ...settings, account: id })
    : undefined;
};

type ConfigCommand = Extract<Command, { type: "config" }>;
type EventCommand = Extract<Command, { type: "event" }>;

/** Run the callback of an event once per destination, or when time is up. */
const completion = (
  signal: AbortSignal,
  { callback: notify, timeout = callbackTimeout }: EventCommand
) => {
  const call = (id?: string) => {
    if (notify) {
      try {
        // SAFETY: The page chose the parameters of its own callback.
        (notify as (destination?: string) => void)(id);
      } catch (error) {
        globalThis.reportError?.(error);
      }
    }
  };
  return {
    call,
    /** Expect an answer from a destination. */
    expect(id: string) {
      let waiting = notify !== undefined;
      const finish = () => {
        if (waiting) {
          waiting = false;
          signal.removeEventListener("abort", finish);
          call(id);
        }
      };
      if (waiting) {
        later(signal, timeout, finish);
        // A withdrawal cancels the event, and the page may still wait for it.
        signal.addEventListener("abort", finish, { once: true });
      }
      return finish;
    },
  };
};

export interface EngineHost {
  /** The Tag Manager container that runs tags on this page. */
  container?: string | undefined;
  /** Whether the tag may show its state in globals of the page. */
  isGlobal?: boolean;
  /** Read a value that the page has put in its data layer. */
  layer?: LayerReader | undefined;
}

const noFields: Fields = {};
const emptyLayer: LayerReader = (name) => noFields[name];

/** Run the commands of one page for as long as the signal is active. */
export const tagEngine = (
  options: TagOptions,
  signal: AbortSignal,
  { container, isGlobal = false, layer = emptyLayer }: EngineHost = {}
) => {
  const place: Place = {
    country: options.country ?? options.region?.split("-")[0] ?? "",
    region: options.region ?? "",
  };
  const consent = consentMode(
    place,
    isGlobal ? consentRecord(signal) : undefined
  );
  const environment = describeEnvironment(signal);
  const deliveries = transport(signal);
  consent.subscribe((before) => {
    const isWithdrawn = consentSignals.some(
      (name) => before[name] !== false && consent.stateOf(name) === false
    );
    if (isWithdrawn) {
      deliveries.withdraw();
    }
  });
  const destinations = new Map<string, Destination>();
  const configs = new Map<string, Fields>();
  const groups = new Map<string, Set<string>>();
  /** Destinations that a Google tag of a container has set up. */
  const managed = new Set<string>();
  let shared: Fields = {};

  const deliver = (
    id: string,
    event: Pick<TagEvent, "fields" | "granted" | "name" | "origin"> &
      Partial<
        Pick<
          TagEvent,
          "container" | "onlyContacts" | "receiveNumber" | "targets" | "usage"
        >
      >,
    done: () => void
  ) => {
    // The page may change before the event can be sent, so remember it as it is now.
    const ownContainer = options.destinations?.[id]?.containerId;
    const complete: TagEvent = {
      targets: [],
      ...event,
      ...(ownContainer && { ownContainer }),
      at: Date.now(),
      config: configs.get(id) ?? {},
      managed: managed.has(id),
      page: pageState(),
      shared,
    };
    const admit = destinations.get(id)?.admit;
    if (options.onDrop && admit && event.name !== "gtag.config") {
      const limits = admit();
      if (!limits) {
        options.onDrop();
        done();
        return;
      }
      complete.limits = limits;
    }
    environment.ready(() =>
      consent.whenKnown(consentSignals, () => {
        if (!signal.aborted && /^https?:$/u.test(location.protocol)) {
          // This setting applies to events that still wait as well.
          const redaction = shared[redactionSetting];
          destinations.get(id)?.handle(
            redaction === undefined
              ? complete
              : {
                  ...complete,
                  shared: mergeFields(complete.shared, {
                    [redactionSetting]: redaction,
                  }),
                },
            done
          );
        } else {
          done();
        }
      })
    );
  };
  const context: Context = {
    cleanAddress: options.cleanAddress,
    consent,
    dispatch: (id, event) =>
      deliver(id, event, () => {
        // The tag itself does not wait for its events.
      }),
    environment,
    layer,
    linker: linker(signal),
    place,
    privacy: privacySignals(signal, consent, place),
    scriptOf: (id) =>
      Object.entries(options.tags ?? {}).find(([, members]) =>
        members.includes(id)
      )?.[0] ?? id,
    signal,
    transport: deliveries,
  };
  const first = options.destinations?.[options.id ?? ""]?.containerId;
  if (first) {
    context.firstContainer = first;
  }
  const manage = (id: string) => {
    context.firstContainer = id;
    context.tagManager = true;
  };
  if (container) {
    manage(container);
  }
  let link: ReturnType<typeof conversionLinker> | undefined;

  const expand = (id: string) => options.tags?.[id] ?? [id];
  const group = (id: string, names: readonly string[]) => {
    for (const members of groups.values()) {
      members.delete(id);
    }
    for (const name of names) {
      const members = groups.get(name) ?? new Set<string>();
      groups.set(name, members.add(id));
    }
  };

  /** Configure "AW-123" or, with a default for its events, "AW-123/label". */
  const configure = (
    target: string,
    { container: owner, fields: input, receiveNumber }: ConfigCommand
  ) => {
    const { groups: names, update, ...fields } = input;
    const id = destinationOf(target);
    const known = destinations.get(id);
    if (known && isTrue(update)) {
      configs.set(id, mergeFields(configs.get(id) ?? {}, fields));
      return;
    }
    // A property is configured once. Advertising accounts report each config command.
    if (known && patterns.analytics.test(id)) {
      return;
    }
    const destination =
      known ?? createDestination(id, context, options.destinations?.[id] ?? {});
    if (!destination) {
      return;
    }
    destinations.set(id, destination);
    configs.set(id, fields);
    if (owner === undefined) {
      const wanted = splitNames(names);
      group(target, wanted.length > 0 ? wanted : [defaultGroup]);
    } else {
      // Events of the page reach these destinations only by name.
      managed.add(id);
    }
    const event = {
      fields: {},
      name: "gtag.config",
      origin: "config",
    } as const;
    deliver(
      id,
      {
        ...event,
        targets: [target],
        ...(receiveNumber && { receiveNumber }),
      },
      () => {
        // Nobody waits for a config command.
      }
    );
  };

  /** The tags of a container need no config command. */
  const prepare = (id: string) => {
    const destination = destinations.has(id)
      ? undefined
      : createDestination(id, context, options.destinations?.[id] ?? {});
    if (destination) {
      destinations.set(id, destination);
      if (patterns.analytics.test(id)) {
        managed.add(id);
      }
    }
  };
  /** Find the destinations of an event, each with the targets that chose it. */
  const route = ({ container: owner, fields }: EventCommand) => {
    const wanted = splitNames(fields.send_to ?? shared.send_to);
    const routes = new Map<string, Set<string>>();
    if (owner !== undefined) {
      for (const target of wanted) {
        prepare(destinationOf(target));
      }
    }
    const add = (id: string, target: string) => {
      if (destinations.has(id)) {
        routes.set(id, (routes.get(id) ?? new Set<string>()).add(target));
      }
    };
    for (const target of wanted.length > 0 ? wanted : [defaultGroup]) {
      const members = groups.get(target);
      for (const member of members ?? expand(destinationOf(target))) {
        add(destinationOf(member), members ? member : target);
      }
    }
    return routes;
  };
  const report = (command: EventCommand) => {
    const { call, expect } = completion(signal, command);
    const { container: owner, fields, name, onlyContacts, usage } = command;
    const hidden = owner === undefined && name === "";
    const routes =
      hidden || name.startsWith("_") || name === "gtag.config"
        ? new Map<string, Set<string>>()
        : route(command);
    if (routes.size === 0) {
      setTimeout(call, 0);
    }
    for (const [id, targets] of routes) {
      deliver(
        id,
        {
          fields,
          name,
          origin: "page",
          targets: [...targets],
          ...(owner !== undefined && { container: owner }),
          ...(onlyContacts && { onlyContacts }),
          ...(usage && { usage }),
        },
        expect(id)
      );
    }
  };

  const read = (id: string, name: string): Value => {
    const [known = id] = expand(destinationOf(id));
    return (
      destinations.get(known)?.read(name) ??
      configs.get(known)?.[name] ??
      shared[name]
    );
  };

  const leave = () => {
    environment.settle();
    visitQueue(context).flush();
    deliveries.close(true);
    for (const destination of destinations.values()) {
      destination.leave();
      destination.flush();
    }
  };
  window.addEventListener("pagehide", leave, { signal });
  window.addEventListener(
    "pageshow",
    ({ persisted }) => {
      deliveries.close(false);
      if (persisted) {
        for (const destination of destinations.values()) {
          destination.restore();
        }
      }
    },
    { signal }
  );
  signal.addEventListener("abort", () => consent.dispose(), { once: true });

  return {
    execute(command: Command) {
      switch (command.type) {
        case "config": {
          for (const id of expand(command.id)) {
            configure(id, command);
          }
          break;
        }
        case "default": {
          consent.default(command.settings);
          break;
        }
        case "update": {
          consent.update(command.settings.settings);
          break;
        }
        case "event": {
          report(command);
          break;
        }
        case "get": {
          const { callback, id, name } = command;
          // The answer may depend on events that wait for consent.
          environment.ready(() =>
            consent.whenKnown(consentSignals, () => {
              const value = read(id, name);
              // SAFETY: The page chose the parameters of its own callback.
              setTimeout(callback as (value?: Value) => void, 0, value);
            })
          );
          break;
        }
        case "linker": {
          const { container: owner, fields } = command;
          const known = shared;
          environment.ready(() =>
            consent.whenKnown(consentSignals, () => {
              link ??= conversionLinker(context);
              link({ container: owner, fields, shared: known });
            })
          );
          break;
        }
        case "set": {
          shared = mergeFields(shared, command.fields);
          break;
        }
        default: {
          break;
        }
      }
    },
    /** Send all waiting events now. */
    async flush() {
      if (!environment.isReady) {
        await environment.answered;
      }
      for (const destination of destinations.values()) {
        destination.flush();
      }
      visitQueue(context).flush();
      await deliveries.settled();
    },
    /** Name the Tag Manager container that runs tags on this page. */
    manage,
    /** Whether the visitor lets contact details be used. */
    sharesContacts: () => consent.allowed("ad_user_data"),
  };
};
export type TagEngine = ReturnType<typeof tagEngine>;
export const isKnownTag = (id: string) =>
  Object.values(patterns).some((pattern) => pattern.test(destinationOf(id)));
