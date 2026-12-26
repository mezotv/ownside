import type { AnalyticsClient } from "./client.js";
import type { AnalyticsEvent, EventContext } from "./context.js";
import { copy, fieldsOf, isPresent, isText } from "./values.js";
import type { Fields, Value } from "./values.js";

const textsIn = (value: Value) =>
  Array.isArray(value) ? value.filter(isText) : [];

/** Which integrations run in the browser and which on the vendor's servers. */
const describeBundles = (account: Fields, settings: Fields, own: string) => {
  const named = (status: string) =>
    Object.entries(account).flatMap(([name, integration]) =>
      fieldsOf(integration).bundlingStatus === status ? [name] : []
    );
  const bundled = [
    ...(own in account ? [own] : []),
    ...named("bundled"),
  ].toSorted();
  const configured = fieldsOf(settings.maybeBundledConfigIds);
  return {
    bundled,
    bundledIds: bundled.flatMap((name) => textsIn(configured[name])),
    unbundled: [
      ...new Set([
        ...named("unbundled"),
        ...textsIn(settings.unbundledIntegrations),
      ]),
    ].toSorted(),
  };
};

/** Fill the identifiers of an alias from the stored user. */
const completeAlias = (event: AnalyticsEvent, client: AnalyticsClient) => {
  const { from, to, ...rest } = event;
  const user = client.user();
  return {
    ...rest,
    previousId: rest.previousId ?? from ?? user.id() ?? user.anonymousId(),
    userId: rest.userId ?? to,
  };
};

/** The body of one event as the collection endpoints expect it. */
export const createPayload = (
  client: AnalyticsClient,
  context: EventContext,
  own: string,
  settings: Fields,
  countRetries = true
): Fields => {
  const { event } = context;
  const copied = copy(event);
  const payload: Fields = {
    ...(event.type === "alias" ? completeAlias(copied, client) : copied),
  };
  Reflect.deleteProperty(payload, "options");
  if (event.type === "track") {
    Reflect.deleteProperty(payload, "traits");
  }
  const user = client.user();
  payload.writeKey = settings.apiKey;
  payload.userId ||= user.id();
  payload.anonymousId ||= user.anonymousId();
  payload.sentAt = new Date();
  const metadata: Fields = {};
  const { failedInitializations } = client.queue;
  if (failedInitializations.length) {
    metadata.failedInitializations = failedInitializations;
  }
  if (countRetries && context.attempts > 1) {
    metadata.retryCount = context.attempts;
  }
  if (countRetries) {
    context.attempts += 1;
  }
  if (settings.addBundledMetadata !== false) {
    const account = fieldsOf(client.settings.cdnSettings.integrations);
    Object.assign(metadata, describeBundles(account, settings, own));
  }
  if (Object.values(metadata).some(isPresent)) {
    payload._metadata = metadata;
  }
  return payload;
};
