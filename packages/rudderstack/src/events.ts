import type {
  AliasCall,
  GroupCall,
  IdentifyCall,
  PageCall,
  TrackCall,
} from "./arguments.js";
import type { Consents } from "./consents.js";
import { allowedContext } from "./custom-context.js";
import type { Environment } from "./environment.js";
import type { Logger } from "./logger.js";
import { contextPage, pageProperties, readCampaign } from "./page.js";
import {
  copy,
  fieldsOf,
  hasFields,
  isFields,
  isText,
  merge,
} from "./values.js";
import type { Fields, Value } from "./values.js";
import type { Visitor } from "./visitor.js";

type PageEvent = { type: "page" } & PageCall;
export type Call =
  | ({ type: "alias" } & AliasCall)
  | ({ type: "group" } & GroupCall)
  | ({ type: "identify" } & IdentifyCall)
  | PageEvent
  | ({ type: "track" } & TrackCall);

export interface EventSetup {
  consents: Consents;
  environment: Environment;
  logger: Logger;
  options: Fields;
  /** Set when automatic tracking is on. */
  pageView: { id: string | undefined } | undefined;
  visitor: Visitor;
}

const rootOptions = new Set([
  "anonymousId",
  "integrations",
  "originalTimestamp",
]);
const reservedNames = [
  "id",
  "anonymous_id",
  "user_id",
  "sent_at",
  "timestamp",
  "received_at",
  "original_timestamp",
  "event",
  "event_text",
  "channel",
  "context_ip",
  "context_request_ip",
  "context_passed_ip",
  "group_id",
  "previous_id",
];
const manager = "EventManager";

const warnReserved = (value: Value, parent: string, logger: Logger) => {
  for (const key of Object.keys(fieldsOf(value))) {
    if (reservedNames.includes(key.toLowerCase())) {
      logger.warn(
        `${manager}:: The "${key}" property defined under "${parent}" is a reserved keyword. Please choose a different property name to avoid conflicts with reserved keywords (${reservedNames.join(",")}).`
      );
    }
  }
};

/** Options without a place of their own become part of the context. */
const applyOptions = (event: Fields, options: Value, logger: Logger) => {
  if (!isFields(options)) {
    return event;
  }
  const { anonymousId, integrations, originalTimestamp } = options;
  let context = fieldsOf(event.context);
  const add = (value: Fields) => {
    const allowed = allowedContext(value, manager, logger);
    context = allowed ? merge(context, allowed) : context;
  };
  for (const [key, value] of Object.entries(options)) {
    if (key !== "context") {
      if (!rootOptions.has(key)) {
        add({ [key]: value });
      }
    } else if (isFields(value)) {
      add(value);
    } else {
      logger.warn(
        `${manager}:: Please make sure that the "context" property in the event API's "options" argument is a valid object literal with key-value pairs.`
      );
    }
  }
  return {
    ...event,
    context,
    ...(isText(anonymousId) && anonymousId && { anonymousId }),
    ...(hasFields(integrations) && { integrations }),
    ...(isText(originalTimestamp) &&
      originalTimestamp && { originalTimestamp }),
  };
};

/** The part of an event that comes from the call itself. */
const describe = (call: Exclude<Call, PageEvent>) => {
  if (call.type === "track") {
    const { name, properties, type } = call;
    return { event: name || undefined, properties, type };
  }
  if (call.type === "identify") {
    const { traits, type, userId } = call;
    return { context: { traits }, type, userId };
  }
  if (call.type === "alias") {
    return { previousId: call.from, type: call.type };
  }
  const { groupId, traits, type } = call;
  return { type, ...(groupId && { groupId }), ...(traits && { traits }) };
};

export class EventFactory {
  readonly #setup: EventSetup;

  constructor(setup: EventSetup) {
    this.#setup = setup;
  }

  create(call: Call, customContext: Fields): Fields {
    const { consents, logger, options } = this.#setup;
    const own =
      call.type === "page" ? this.#describePage(call) : describe(call);
    const common = this.#common(call.type, own);
    const event = applyOptions(
      merge(merge(own, common), { context: customContext }),
      call.options,
      logger
    );
    event.event ??= null;
    event.properties ??= null;
    warnReserved(event.properties, "properties", logger);
    warnReserved(event.traits, "traits", logger);
    warnReserved(fieldsOf(event.context).traits, "context.traits", logger);
    const integrations = options.useGlobalIntegrationsConfigInEvents
      ? (consents.post.integrations ?? options.integrations)
      : event.integrations || { All: true };
    event.integrations = copy(integrations);
    if (call.type === "alias") {
      event.userId = call.to ?? event.userId;
    }
    return event;
  }

  get #initial() {
    const { visitor } = this.#setup;
    return {
      domain: visitor.value("initialReferringDomain"),
      referrer: visitor.value("initialReferrer"),
    };
  }
  #describePage({ category, name, options, properties, type }: PageEvent) {
    return {
      category,
      name,
      properties: pageProperties(properties, fieldsOf(options), this.#initial),
      type,
    };
  }

  #common(type: Call["type"], own: Fields): Fields {
    const { consents, environment, pageView, visitor } = this.#setup;
    const { id, sessionStart } = visitor.value("sessionInfo");
    const groupId = own.groupId || visitor.value("groupId");
    const traits = own.traits || visitor.value("groupTraits");
    return {
      anonymousId: visitor.isStored("anonymousId")
        ? visitor.value("anonymousId")
        : crypto.randomUUID(),
      channel: "web",
      context: {
        sessionId: id || undefined,
        sessionStart: sessionStart || undefined,
        traits:
          type === "identify" && !visitor.isStored("userTraits")
            ? fieldsOf(own.context).traits
            : copy(visitor.value("userTraits")),
        ...(consents.enabled && { consentManagement: consents.details }),
        ...environment(),
        campaign: readCampaign(),
        page: contextPage(
          type === "page" ? fieldsOf(own.properties) : {},
          this.#initial
        ),
        ...(pageView && {
          autoTrack: pageView.id ? { page: { pageViewId: pageView.id } } : {},
        }),
        ...(visitor.isAnonymous && { trulyAnonymousTracking: true }),
      },
      messageId: crypto.randomUUID(),
      originalTimestamp: new Date().toISOString(),
      userId: own.userId || visitor.value("userId"),
      ...(type === "group" && {
        ...(groupId && { groupId }),
        traits: visitor.isStored("groupTraits")
          ? copy(visitor.value("groupTraits"))
          : traits,
      }),
    };
  }
}
