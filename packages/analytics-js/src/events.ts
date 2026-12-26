import type { AnalyticsEvent, EventType, Integrations } from "./context.js";
import type { Id } from "./identity.js";
import { pageContext } from "./page.js";
import type { PageContext } from "./page.js";
import { fieldsOf, isText, textOf, writePath } from "./values.js";
import type { Fields } from "./values.js";

export interface EventIdentity {
  anonymousId: (id?: Id) => Id;
  id: () => Id;
}
export interface EventRules {
  createMessageId: (event: Fields) => string;
  /** Let the stored identity replace identifiers from the event options. */
  identityWins?: boolean;
  /** Describe the page when the call happens. Otherwise a plugin does it later. */
  page?: boolean;
  /** Options that belong to the event itself and not to its context. */
  topLevel: readonly string[];
}
export interface EventDraft {
  fields: Fields;
  options: Fields;
  page?: PageContext | undefined;
  type: EventType;
}

const identityOf = (user: EventIdentity) => {
  const identity: Fields = {};
  const userId = user.id();
  if (userId) {
    identity.userId = userId;
  }
  const anonymousId = user.anonymousId();
  if (anonymousId) {
    identity.anonymousId = anonymousId;
  }
  return identity;
};

const pick = (source: Fields, keys: readonly string[]) =>
  Object.fromEntries(
    Object.entries(source).filter(([key]) => keys.includes(key))
  );

/** Add the page to the context. A page call also carries it as properties. */
const describePage = (event: AnalyticsEvent, page: PageContext) => {
  let own: Fields = {};
  if (event.type === "page") {
    own = pick(fieldsOf(event.properties), Object.keys(page));
    event.properties = { ...page, ...event.properties };
    if (event.name) {
      event.properties.name = event.name;
    }
  }
  event.context.page = { ...page, ...own, ...fieldsOf(event.context.page) };
};

const splitOptions = (options: Fields, topLevel: readonly string[]) => {
  const context: Fields = { ...fieldsOf(options.context) };
  const overrides: Fields = {};
  for (const [key, value] of Object.entries(options)) {
    if (key === "context" || key === "integrations" || value === undefined) {
      continue;
    }
    writePath(topLevel.includes(key) ? overrides : context, key, value);
  }
  return { context, overrides };
};

/** Combine a parsed call with the identity, the options and the page. */
export const createEvent = (
  { fields, options, page = pageContext(), type }: EventDraft,
  user: EventIdentity,
  integrations: Integrations,
  rules: EventRules
): AnalyticsEvent => {
  const { anonymousId } = options;
  if (isText(anonymousId) && anonymousId) {
    user.anonymousId(anonymousId);
  }
  // Events carry only whether an integration is on, not its settings.
  const enabled = Object.entries(integrations).map(([name, value]) => [
    name,
    Boolean(value),
  ]);
  const { context, overrides } = splitOptions(options, rules.topLevel);
  const identity = identityOf(user);
  const body: Fields = {
    timestamp: new Date(),
    ...identity,
    ...fields,
    context,
    integrations: {
      ...Object.fromEntries(enabled),
      ...fieldsOf(options.integrations),
    },
    type,
    ...overrides,
  };
  if (rules.identityWins) {
    Object.assign(body, identity);
  }
  body.messageId = overrides.messageId ?? rules.createMessageId(body);
  if (!isText(body.messageId)) {
    throw new Error(".messageId is not a string");
  }
  // SAFETY: Every required field was set just now.
  const event = body as AnalyticsEvent;
  if (rules.page) {
    describePage(event, page);
  }
  return event;
};

/** The fields that a page or screen call contributes. */
export const pageFields = (
  type: "page" | "screen",
  category: string | null,
  name: string | null,
  properties: Fields
) => {
  const fields: Fields = { properties: { ...properties } };
  if (category !== null) {
    fields.category = category;
    if (type === "page") {
      fields.properties = { ...properties, category };
    }
  }
  if (name !== null) {
    fields.name = name;
  }
  return fields;
};

export const aliasFields = (to: string | undefined, from: string | null) => {
  const fields: Fields = {};
  if (to !== undefined) {
    fields.userId = to;
  }
  if (from !== null) {
    fields.previousId = from;
  }
  return fields;
};

/** Reject events that a collection endpoint would refuse. */
export const validateEvent = (event: AnalyticsEvent) => {
  if (event.type === "track" && !textOf(event.event)) {
    throw new Error(".event is not a string");
  }
  if (
    event.type !== "alias" &&
    Object.prototype.toString.call(event.properties ?? event.traits) !==
      "[object Object]"
  ) {
    throw new Error(".properties is not an object");
  }
  const { anonymousId, groupId, previousId, userId } = event;
  if (!(userId ?? anonymousId ?? previousId ?? groupId)) {
    throw new Error(".userId/anonymousId/previousId/groupId is nil or empty");
  }
};
