import type { Detail } from "./detail.js";
import {
  objectOf,
  constructorName,
  isDomError,
  isErrorEvent,
  isError,
  isEvent,
  isFinite,
  isPlain,
  isString,
  member,
  textMember,
} from "./detail.js";
import type {
  EventHint,
  Exception,
  Mechanism,
  SentryEvent,
  Severity,
} from "./events.js";
import { expand, isTemplate, normalizeToSize } from "./normalize.js";
import type { Template } from "./normalize.js";
import type { StackParser } from "./stack.js";

export interface ExceptionOptions {
  stackParser: StackParser;
  attachStacktrace?: boolean | undefined;
  normalizeDepth?: number | undefined;
}

export const framesOf = (parser: StackParser, thrown: Detail) => {
  const stack =
    textMember(thrown, "stacktrace") || textMember(thrown, "stack") || "";
  const skipLines = /Minified React error #\d+;/iu.test(
    String(member(thrown, "message"))
  )
    ? 1
    : 0;
  const pop = member(thrown, "framesToPop");
  try {
    return parser(stack, skipLines, isFinite(pop) ? pop : 0);
  } catch {
    // An event without frames is better than no event.
    return [];
  }
};

const isWasm = (thrown: Detail) =>
  "WebAssembly" in globalThis &&
  "Exception" in WebAssembly &&
  Object.prototype.toString.call(thrown) === "[object WebAssembly.Exception]";

const wasmParts = (thrown: Detail) => {
  const message = member(thrown, "message");
  return Array.isArray(message) && message.length === 2 ? message : undefined;
};

const readType = (thrown: Detail) => {
  const name = textMember(thrown, "name");
  return !name && isWasm(thrown)
    ? String(wasmParts(thrown)?.[0] ?? "WebAssembly.Exception")
    : name;
};

const describe = (thrown: Detail) => {
  const message = member(thrown, "message");
  const host = textMember(thrown, "__sentry_fetch_url_host__");
  const text = isString(message) ? message : String(message);
  return host ? `${text} (${host})` : text;
};

const readValue = (thrown: Detail) => {
  if (isWasm(thrown)) {
    return String(wasmParts(thrown)?.[1] ?? "wasm exception");
  }
  const message = member(thrown, "message");
  if (!message) {
    return "No error message";
  }
  const inner = member(message, "error");
  return textMember(inner, "message") === undefined
    ? describe(thrown)
    : describe(inner);
};

export const exceptionFromError = (
  parser: StackParser,
  thrown: Detail
): Exception => {
  const frames = framesOf(parser, thrown);
  const exception: Exception = {
    type: readType(thrown),
    value: readValue(thrown),
  };
  if (frames.length > 0) {
    exception.stacktrace = { frames };
  }
  return exception;
};

const firstException = (event: SentryEvent) => {
  event.exception ??= {};
  event.exception.values ??= [];
  const [first = {}] = event.exception.values;
  event.exception.values[0] = first;
  return first;
};
export const nameException = (event: SentryEvent, value = "") => {
  const first = firstException(event);
  first.type ||= "Error";
  first.value ||= value;
};
export const markMechanism = (event: SentryEvent, mechanism?: Mechanism) => {
  const first = event.exception?.values?.[0];
  if (first) {
    const { data, ...rest } = mechanism ?? {};
    first.mechanism = {
      handled: true,
      type: "generic",
      ...first.mechanism,
      ...rest,
    };
    if (data) {
      first.mechanism.data = { ...first.mechanism.data, ...data };
    }
  }
};

const attachFrames = (
  exception: Exception,
  options: ExceptionOptions,
  synthetic: Error | undefined
) => {
  const frames = synthetic ? framesOf(options.stackParser, synthetic) : [];
  if (frames.length > 0) {
    exception.stacktrace = { frames };
  }
  return frames.length > 0;
};

export const eventFromText = (
  options: ExceptionOptions,
  message: string | Template,
  synthetic?: Error
): SentryEvent => {
  const event: SentryEvent = {};
  if (options.attachStacktrace && synthetic) {
    const exception: Exception = { value: String(message) };
    if (attachFrames(exception, options, synthetic)) {
      event.exception = { values: [exception] };
    }
    markMechanism(event, { synthetic: true });
  }
  if (isTemplate(message)) {
    event.logentry = {
      message: message.__sentry_template_string__,
      params: message.__sentry_template_values__,
    };
  } else {
    event.message = String(message);
  }
  return event;
};

const describeObject = (thrown: Detail, action: string) => {
  if (isErrorEvent(thrown)) {
    return `Event \`ErrorEvent\` captured as ${action} with message \`${thrown.message}\``;
  }
  if (isEvent(thrown)) {
    return `Event \`${constructorName(thrown)}\` (type=${thrown.type}) captured as ${action}`;
  }
  const keys = Object.keys(expand(thrown)).toSorted();
  return `Object captured as ${action} with keys: ${keys[0] ? keys.join(", ") : "[object has no keys]"}`;
};

const eventFromObject = (
  options: ExceptionOptions,
  thrown: Detail,
  synthetic: Error | undefined,
  rejection: boolean
): SentryEvent => {
  const extra = {
    __serialized__: normalizeToSize(thrown, options.normalizeDepth),
  };
  const nested = Object.values<Detail>(objectOf(thrown)).find(isError);
  if (nested) {
    const values = [exceptionFromError(options.stackParser, nested)];
    return { exception: { values }, extra };
  }
  const plainType = rejection ? "UnhandledRejection" : "Error";
  const exception: Exception = {
    type: isEvent(thrown) ? constructorName(thrown) : plainType,
    value: describeObject(
      thrown,
      rejection ? "promise rejection" : "exception"
    ),
  };
  attachFrames(exception, options, synthetic);
  return { exception: { values: [exception] }, extra };
};

const eventFromDomError = (
  options: ExceptionOptions,
  thrown: Error,
  synthetic: Error | undefined
) => {
  if (!("stack" in thrown)) {
    const { message, name } = objectOf(thrown);
    const text = message ? `${String(name)}: ${String(message)}` : String(name);
    const event = eventFromText(options, text, synthetic);
    nameException(event, text);
    return event;
  }
  const exception = exceptionFromError(options.stackParser, thrown);
  const event: SentryEvent = { exception: { values: [exception] } };
  if (
    options.attachStacktrace &&
    !exception.stacktrace &&
    attachFrames(exception, options, synthetic)
  ) {
    markMechanism(event, { synthetic: true });
  }
  return event;
};

/** Turn anything that code can throw into an event. */
export const eventFromThrown = (
  options: ExceptionOptions,
  thrown: Detail,
  synthetic?: Error,
  rejection = false
): SentryEvent => {
  const inner = isErrorEvent(thrown) ? member(thrown, "error") : undefined;
  if (inner) {
    const values = [exceptionFromError(options.stackParser, inner)];
    return { exception: { values } };
  }
  if (isDomError(thrown)) {
    return eventFromDomError(options, thrown, synthetic);
  }
  if (isError(thrown)) {
    const values = [exceptionFromError(options.stackParser, thrown)];
    return { exception: { values } };
  }
  if (isPlain(thrown) || isEvent(thrown)) {
    const event = eventFromObject(options, thrown, synthetic, rejection);
    markMechanism(event, { synthetic: true });
    return event;
  }
  const text = String(thrown);
  const event = eventFromText(options, text, synthetic);
  nameException(event, text);
  markMechanism(event, { synthetic: true });
  return event;
};

export const eventFromException = (
  options: ExceptionOptions,
  thrown: Detail,
  hint?: EventHint
) => {
  const event = eventFromThrown(options, thrown, hint?.syntheticException);
  markMechanism(event);
  event.level = "error";
  if (hint?.event_id) {
    event.event_id = hint.event_id;
  }
  return event;
};

export const eventFromMessage = (
  options: ExceptionOptions,
  message: string | Template,
  level: Severity = "info",
  hint?: EventHint
) => {
  const event = eventFromText(options, message, hint?.syntheticException);
  event.level = level;
  if (hint?.event_id) {
    event.event_id = hint.event_id;
  }
  return event;
};

/** The most useful line of text about an event, for breadcrumbs and logs. */
export const describeEvent = (event: SentryEvent) => {
  if (event.message) {
    return event.message;
  }
  const first = event.exception?.values?.[0];
  if (first) {
    return first.type && first.value
      ? `${first.type}: ${first.value}`
      : first.type || first.value || event.event_id || "<unknown>";
  }
  return event.event_id || "<unknown>";
};
