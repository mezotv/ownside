import { matchesAny } from "./detail.js";
import type { Pattern } from "./detail.js";
import type { SentryEvent } from "./events.js";
import type { ClientOptions, Integration } from "./options.js";

export interface FilterOptions {
  allowUrls?: Pattern[];
  denyUrls?: Pattern[];
  ignoreErrors?: Pattern[];
  ignoreTransactions?: Pattern[];
  disableErrorDefaults?: boolean;
}

/** Errors that extensions, embedded browsers and other scripts cause. */
const knownNoise = [
  /^Script error\.?$/u,
  /^Javascript error: Script error\.? on line 0$/u,
  /^ResizeObserver loop completed with undelivered notifications.$/u,
  /^Cannot redefine property: googletag$/u,
  /^Can't find variable: gmo$/u,
  /^undefined is not an object \(evaluating 'a\.[A-Z]'\)$/u,
  /can't redefine non-configurable property "solana"/u,
  /vv\(\)\.getRestrictions is not a function/u,
  /Can't find variable: _AutofillCallbackHandler/u,
  /Object Not Found Matching Id:\d+, MethodName:simulateEvent/u,
  /Java exception was raised during method invocation$/u,
  /Java object is gone$/u,
];

/** The texts that ignoreErrors is compared with. */
const messagesOf = (event: SentryEvent) => {
  const texts = event.message ? [event.message] : [];
  const last = event.exception?.values?.at(-1);
  if (last?.value) {
    texts.push(last.value);
    if (last.type) {
      texts.push(`${last.type}: ${last.value}`);
    }
  }
  return texts;
};
const urlOf = (event: SentryEvent) =>
  event.exception?.values
    ?.findLast(
      ({ mechanism, stacktrace }) =>
        mechanism?.parent_id === undefined && stacktrace?.frames?.length
    )
    ?.stacktrace?.frames?.findLast(
      ({ filename }) =>
        filename !== "<anonymous>" && filename !== "[native code]"
    )?.filename;
const saysNothing = (event: SentryEvent) =>
  Boolean(event.exception?.values?.length) &&
  !event.message &&
  !event.exception?.values?.some(
    ({ stacktrace, type, value }) =>
      stacktrace || (type && type !== "Error") || value
  );

const isUnwanted = (
  event: SentryEvent,
  own: FilterOptions,
  shared: ClientOptions
) => {
  if (event.type === "transaction") {
    const ignored = [own.ignoreTransactions, shared.ignoreTransactions].flatMap(
      (list) => list ?? []
    );
    return Boolean(event.transaction && matchesAny(event.transaction, ignored));
  }
  if (event.type) {
    return false;
  }
  const errors = [
    ...(own.ignoreErrors ?? []),
    ...(shared.ignoreErrors ?? []),
    ...(own.disableErrorDefaults ? [] : knownNoise),
  ];
  if (
    messagesOf(event).some((text) => matchesAny(text, errors)) ||
    saysNothing(event)
  ) {
    return true;
  }
  const url = urlOf(event);
  const denied = [...(own.denyUrls ?? []), ...(shared.denyUrls ?? [])];
  const allowed = [...(own.allowUrls ?? []), ...(shared.allowUrls ?? [])];
  return Boolean(
    url &&
    (matchesAny(url, denied) ||
      (allowed.length > 0 && !matchesAny(url, allowed)))
  );
};

/** Drop events that the options exclude and errors that nobody can act on. */
export const eventFiltersIntegration = (
  options: FilterOptions = {}
): Integration => ({
  name: "EventFilters",
  processEvent: (event, _hint, client) =>
    isUnwanted(event, options, client.getOptions()) ? null : event,
});

const sameFrames = (first: SentryEvent, second: SentryEvent) => {
  const [mine, theirs] = [first, second].map(
    (event) => event.exception?.values?.[0]?.stacktrace?.frames
  );
  if (!mine || !theirs) {
    return !mine && !theirs;
  }
  return (
    mine.length === theirs.length &&
    mine.every((frame, index) => {
      const other = theirs[index];
      return (
        frame.filename === other?.filename &&
        frame.lineno === other?.lineno &&
        frame.colno === other?.colno &&
        frame.function === other?.function
      );
    })
  );
};
const sameContent = (first: SentryEvent, second: SentryEvent) => {
  if (first.message && first.message === second.message) {
    return true;
  }
  const [mine, theirs] = [first, second].map(
    (event) => event.exception?.values?.[0]
  );
  return Boolean(
    mine && theirs && mine.type === theirs.type && mine.value === theirs.value
  );
};
const isRepeat = (first: SentryEvent, second: SentryEvent) =>
  sameContent(first, second) &&
  first.fingerprint?.join("") === second.fingerprint?.join("") &&
  sameFrames(first, second);

/** Drop an error that is the same as the one before it. */
export const dedupeIntegration = (): Integration => {
  let previous: SentryEvent | undefined;
  return {
    name: "Dedupe",
    processEvent(event) {
      if (event.type) {
        return event;
      }
      if (previous && isRepeat(event, previous)) {
        return null;
      }
      previous = event;
      return event;
    },
  };
};
