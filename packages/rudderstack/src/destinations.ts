import { pause } from "@ownside/analytics-js/timing";

import type { Consents } from "./consents.js";
import { integrationNames } from "./destination-names.js";
import { memoryEngine } from "./engines.js";
import { errorOf } from "./logger.js";
import type { LogMethods, Logger } from "./logger.js";
import { RetryQueue } from "./retry-queue.js";
import type { Destination, IsActive } from "./settings.js";
import { createTransformation } from "./transformation.js";
import type { TransformationSetup } from "./transformation.js";
import {
  copy,
  fieldsOf,
  isCallable,
  isFields,
  isFlag,
  isText,
  merge,
  sanitize,
  textOf,
  withoutEmpty,
} from "./values.js";
import type { Argument, Fields, Value } from "./values.js";

const context = "DeviceModeDestinationsPlugin";
const queueContext = "NativeDestinationQueuePlugin";

export interface IntegrationEvent {
  message: Fields;
}
type Method = (...values: Argument[]) => void;
/** What an integration can call on the client. */
export interface IntegrationAnalytics {
  alias: Method;
  getAnonymousId: () => string | undefined;
  getGroupId: () => string;
  getGroupTraits: () => Fields;
  getSessionId: () => number | null;
  getUserId: () => string;
  getUserTraits: () => Fields;
  group: Method;
  identify: Method;
  page: Method;
  track: Method;
}
export interface IntegrationDetails {
  destinationId: string;
  propagateEventsUntransformedOnError: boolean;
  shouldApplyDeviceModeTransformation: boolean;
}
export interface IntegrationClient extends IntegrationAnalytics {
  loadIntegration: Value;
  loadOnlyIntegrations: Value;
  logLevel: Value;
  vendorSdkVersionPolicy: Value;
}
/** Code that passes events on to another vendor in the browser. */
export interface Integration {
  alias?: (event: IntegrationEvent) => void;
  /** Entries for the "integrations" member of events to RudderStack. */
  getDataForIntegrationsObject?: () => Fields;
  /** Anything except "none" passes the strict vendor version policy. */
  getVendorSdkPinSupport?: () => string;
  group?: (event: IntegrationEvent) => void;
  identify?: (event: IntegrationEvent) => void;
  init?: () => void;
  isReady: () => boolean;
  page?: (event: IntegrationEvent) => void;
  track?: (event: IntegrationEvent) => void;
}
export type IntegrationClass = new (
  config: Fields,
  analytics: IntegrationClient,
  details: IntegrationDetails
) => Integration;

type CustomMethod = (
  analytics: IntegrationAnalytics,
  logger: LogMethods,
  event: IntegrationEvent
) => void;
/** An integration for a "Custom Device Mode" destination of the account. */
export interface CustomIntegration {
  alias?: CustomMethod;
  group?: CustomMethod;
  identify?: CustomMethod;
  init?: (
    config: Fields,
    analytics: IntegrationAnalytics,
    logger: LogMethods
  ) => void;
  isReady: (analytics: IntegrationAnalytics, logger: LogMethods) => boolean;
  page?: CustomMethod;
  track?: CustomMethod;
}
const eventMethods = ["alias", "group", "identify", "page", "track"] as const;

const adaptCustom = (
  custom: CustomIntegration,
  config: Fields,
  analytics: IntegrationAnalytics,
  logger: LogMethods
): Integration => {
  const adapted: Integration = {
    isReady: () => custom.isReady(analytics, logger),
  };
  if (custom.init) {
    adapted.init = () => custom.init?.(copy(config), analytics, logger);
  }
  for (const name of eventMethods) {
    if (custom[name]) {
      adapted[name] = (event) => custom[name]?.(analytics, logger, event);
    }
  }
  return adapted;
};
const isValidCustom = (value: CustomIntegration | undefined) =>
  value !== undefined &&
  value !== null &&
  isCallable(value.isReady) &&
  (["init", ...eventMethods] as const).every(
    (name) =>
      value[name] === undefined ||
      value[name] === null ||
      isCallable(value[name])
  );

/** Apply the "integrations" option of a load call, a consent call or an event. */
const permitted = <Item extends Destination>(
  integrations: Value,
  destinations: Item[]
) => {
  const choices = fieldsOf(integrations);
  const all = Boolean(choices.All ?? true);
  return destinations.filter(({ displayName }) => {
    const choice = choices[displayName];
    return choice === undefined ? all : Boolean(choice);
  });
};

const namesIn = (value: Value) =>
  Array.isArray(value)
    ? value.map((item) => String(fieldsOf(item).eventName).trim())
    : undefined;
/** The account can block single track events, or allow only some. */
const acceptsEvent = ({ type, event }: Fields, { config }: Destination) => {
  if (type !== "track") {
    return true;
  }
  const name = textOf(event)?.trim();
  if (config.eventFilteringOption === "blacklistedEvents") {
    return (
      !event ||
      name === undefined ||
      !namesIn(config.blacklistedEvents)?.includes(name)
    );
  }
  if (config.eventFilteringOption === "whitelistedEvents") {
    return Boolean(
      event &&
      name !== undefined &&
      namesIn(config.whitelistedEvents)?.includes(name)
    );
  }
  return true;
};

const isHybrid = ({ config }: Destination) =>
  config.connectionMode === "hybrid" || config.useNativeSDKToSend === true;
/** Everything else reaches its vendor through the servers of RudderStack. */
const usesDevice = ({ config }: Destination) =>
  config.connectionMode !== "cloud" ||
  config.useNativeSDKToSend === true ||
  config.useNativeSDK === true;

const override = (
  destination: Destination,
  change: Fields,
  copyNumber?: number
): Destination => {
  const { config, enabled } = change;
  const isEnabled = isFlag(enabled) ? enabled : destination.enabled;
  const changed: Destination = { ...destination, enabled: isEnabled };
  if (isFields(config) && isEnabled) {
    changed.config = withoutEmpty({ ...destination.config, ...config });
  }
  if (copyNumber !== undefined) {
    changed.id = `${destination.id}_${copyNumber}`;
    changed.originalId = destination.id;
    changed.userFriendlyId = `${destination.userFriendlyId}_${copyNumber}`;
  }
  return changed;
};
/** Change the destinations of the account, or run one of them several times. */
const applyOverrides = (
  destinations: Destination[],
  options: Value,
  logger: Logger
) => {
  const { destinations: listed } = fieldsOf(options);
  const changes = (Array.isArray(listed) ? listed : []).map((item) =>
    fieldsOf(item)
  );
  const unknown = new Set(
    changes
      .map(({ id }) => String(id))
      .filter((id) => destinations.every((item) => item.id !== id))
  );
  if (unknown.size > 0) {
    logger.warn(
      `${context}:: Source configuration override - Unable to identify the destinations with the following IDs: "${[...unknown].join(", ")}"`
    );
  }
  return destinations.flatMap((destination) => {
    const own = changes.filter(({ id }) => id === destination.id);
    const [only = {}] = own;
    return own.length > 1
      ? own.map((change, index) => override(destination, change, index + 1))
      : [override(destination, only)];
  });
};

/** A destination with the integration that serves it. */
export interface Active extends Destination {
  integration: Integration;
}
export interface DestinationsSetup extends Omit<
  TransformationSetup,
  "deliver" | "destinations"
> {
  analytics: IntegrationAnalytics;
  classes: Readonly<Record<string, IntegrationClass>>;
  consents: Consents;
  destinations: Destination[];
  isActive: IsActive;
  options: Fields;
}
type IntegrationPage = Window &
  Record<`${string}_RS`, Record<string, IntegrationClass> | undefined>;

const readyLimit = 11_000;

/** Runs the integrations that the account uses in the browser. */
export class Destinations {
  /** What hybrid integrations add to the events for RudderStack. */
  #contributions: Fields = {};
  readonly #custom = new Map<string, Integration>();
  readonly #queue: RetryQueue;
  readonly #ready: Active[] = [];
  readonly #setup: DestinationsSetup;
  readonly #transformation: ReturnType<typeof createTransformation>;
  readonly #usesDevice: boolean;

  constructor(setup: DestinationsSetup) {
    this.#setup = setup;
    this.#usesDevice = setup.destinations.some((item) => usesDevice(item));
    this.#transformation = createTransformation({
      ...setup,
      deliver: (event, destination) => {
        // The visitor can refuse while the transformation is under way.
        if (this.#isAllowed(destination)) {
          this.#deliver(event, destination);
        }
      },
      destinations: this.#ready,
    });
    this.#queue = new RetryQueue({
      engine: memoryEngine(),
      logger: setup.logger,
      name: `rudder_destinations_events_${setup.writeKey}`,
      options: merge(
        { maxItems: 100 },
        fieldsOf(setup.options.destinationsQueueOptions)
      ),
      process: (item, done) => {
        this.#dispatch(fieldsOf(item));
        done();
      },
      report: setup.report,
      signal: setup.signal,
    });
  }

  addCustom(id: string, custom: CustomIntegration) {
    const { analytics, destinations, isActive, logger } = this.#setup;
    if (!this.#usesDevice || !isActive("DeviceModeDestinations")) {
      return;
    }
    const destination = destinations.find(
      (item) => item.id === id && item.isCustomIntegration
    );
    if (!destination) {
      logger.error(
        `${context}:: The destination ID "${id}" does not correspond to a custom device mode destination.`
      );
    } else if (this.#custom.has(id)) {
      logger.error(
        `${context}:: A custom integration with destination ID "${id}" was already added.`
      );
    } else if (isValidCustom(custom)) {
      this.#custom.set(
        id,
        adaptCustom(
          custom,
          destination.config,
          analytics,
          logger.scoped(destination.displayName)
        )
      );
    } else {
      logger.error(
        `${context}:: The custom integration added for destination ID "${id}" does not match the expected implementation format.`
      );
    }
  }

  /** Create the integrations and wait until each one is ready or failed. */
  async start() {
    await Promise.all(this.#choose().map((item) => this.#initialize(item)));
    if (!this.#setup.signal.aborted) {
      this.#queue.start();
      this.#transformation.start();
    }
  }

  clear() {
    this.#queue.clear();
  }
  add(event: Fields) {
    if (this.#usesDevice && this.#setup.isActive("NativeDestinationQueue")) {
      this.#queue.add(event);
    }
  }
  /** Add the details of hybrid integrations to the "integrations" member. */
  contribute(integrations: Value): Fields {
    const kept = Object.entries(fieldsOf(integrations)).filter(
      ([name, value]) => value !== true || !this.#contributions[name]
    );
    return merge(this.#contributions, Object.fromEntries(kept));
  }

  #choose(): Destination[] {
    const { consents, destinations, isActive, logger, options, report } =
      this.#setup;
    if (!this.#usesDevice || !isActive("DeviceModeDestinations")) {
      return [];
    }
    const supported = destinations.filter((item) => {
      const { displayName, enabled, id } = item;
      if (item.isCustomIntegration) {
        const exists = this.#custom.has(id);
        if (!exists && enabled) {
          logger.warn(
            `${context}:: No valid custom integration was added for destination ID "${id}". Ignoring it.`
          );
        }
        return exists;
      }
      if (!integrationNames.has(displayName)) {
        report(
          context,
          "",
          new Error(
            `Integration for destination "${displayName}" is not supported.`
          ),
          "integrations"
        );
        return false;
      }
      return true;
    });
    const enabled = applyOverrides(
      supported,
      options.sourceConfigurationOverride,
      logger
    ).filter((item) => item.enabled);
    return permitted(
      consents.post.integrations ?? options.integrations,
      enabled
    );
  }

  #create(destination: Destination): Integration | undefined {
    const { analytics, classes, consents, logger, options } = this.#setup;
    const { config, displayName, id } = destination;
    if (destination.isCustomIntegration) {
      return this.#custom.get(destination.originalId ?? id);
    }
    const name = integrationNames.get(displayName) ?? "";
    const host: object = window;
    // SAFETY: Integration scripts of RudderStack publish their class by this name.
    const page = host as IntegrationPage;
    const Class = classes[displayName] ?? page[`${name}_RS`]?.[name];
    if (!Class) {
      logger.warn(
        `${context}:: Add an integration for "${displayName}" to the "deviceIntegrations" option. This package does not load it.`
      );
      return undefined;
    }
    return new Class(
      copy(config),
      {
        loadIntegration: options.loadIntegration,
        loadOnlyIntegrations:
          consents.post.integrations ?? options.integrations,
        logLevel: options.logLevel ?? "ERROR",
        vendorSdkVersionPolicy: options.vendorSdkVersionPolicy,
        ...analytics,
      },
      {
        destinationId: id,
        propagateEventsUntransformedOnError:
          destination.propagateEventsUntransformedOnError,
        shouldApplyDeviceModeTransformation:
          destination.shouldApplyDeviceModeTransformation,
      }
    );
  }

  async #initialize(destination: Destination) {
    const { logger, options, report, signal } = this.#setup;
    const { displayName, isCustomIntegration, userFriendlyId } = destination;
    let step = `Failed to initialize integration for destination "${userFriendlyId}".`;
    // An integration that started earlier can pass on a refusal.
    if (!this.#isAllowed(destination)) {
      return;
    }
    try {
      const integration = this.#create(destination);
      if (!integration) {
        return;
      }
      if (
        options.vendorSdkVersionPolicy === "strict" &&
        !isCustomIntegration &&
        (integration.getVendorSdkPinSupport?.() ?? "none") === "none"
      ) {
        logger.error(
          `Skipped ${displayName}: its vendor script cannot be pinned (strict mode).`
        );
        return;
      }
      if (signal.aborted) {
        return;
      }
      integration.init?.();
      step = `Failed to get the ready status from integration for destination "${userFriendlyId}"`;
      if (!(await this.#waitUntilReady(integration)) || signal.aborted) {
        return;
      }
      const active = { ...destination, integration };
      this.#collect(active);
      this.#ready.push(active);
    } catch (error) {
      report(context, step, errorOf(error), "integrations");
    }
  }
  async #waitUntilReady(integration: Integration) {
    const started = Date.now();
    while (!integration.isReady()) {
      if (Date.now() - started >= readyLimit) {
        throw new Error(`A timeout of ${readyLimit} ms occurred`);
      }
      // eslint-disable-next-line no-await-in-loop -- The state can change between checks only.
      if (!(await pause(this.#setup.signal, 100))) {
        return false;
      }
    }
    return true;
  }
  #collect(active: Active) {
    const { integration, userFriendlyId } = active;
    if (!isHybrid(active)) {
      return;
    }
    try {
      const data = integration.getDataForIntegrationsObject?.();
      this.#contributions = {
        ...this.#contributions,
        ...(data && sanitize(data)),
      };
    } catch (error) {
      this.#setup.report(
        context,
        `Failed to get integrations data for destination "${userFriendlyId}".`,
        errorOf(error),
        "integrations"
      );
    }
  }

  /** Later decisions of the visitor count too, not only the one at the start. */
  #isAllowed({ config }: Destination) {
    const { consents, report, signal } = this.#setup;
    return !signal.aborted && consents.allows(config, report);
  }
  #dispatch(event: Fields) {
    const { logger, report } = this.#setup;
    const transformed: Active[] = [];
    for (const destination of permitted(event.integrations, this.#ready)) {
      // The integration before this one can pass on a refusal.
      if (!this.#isAllowed(destination)) {
        continue;
      }
      try {
        if (!acceptsEvent(event, destination)) {
          logger.warn(
            `${queueContext}:: The "${String(event.event)}" track event has been filtered for the "${destination.userFriendlyId}" destination.`
          );
        } else if (destination.shouldApplyDeviceModeTransformation) {
          transformed.push(destination);
        } else {
          this.#deliver(event, destination);
        }
      } catch (error) {
        report(queueContext, "", errorOf(error), "integrations");
      }
    }
    if (
      transformed.length > 0 &&
      this.#setup.isActive("DeviceModeTransformation")
    ) {
      this.#transformation.add(event, transformed);
    }
  }
  #deliver(event: Fields, { integration, userFriendlyId }: Active) {
    const method = eventMethods.find((name) => name === event.type);
    try {
      if (method) {
        integration[method]?.({ message: copy(event) });
      }
    } catch (error) {
      const name =
        isText(event.event) && event.event ? `"${event.event}" ` : "";
      this.#setup.report(
        queueContext,
        `Failed to send "${String(method)}" event ${name}to integration for destination "${userFriendlyId}".`,
        errorOf(error),
        "integrations"
      );
    }
  }
}
