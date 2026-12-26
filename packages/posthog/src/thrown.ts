import { chunkIds, readFrames } from "./stack-frames.js";
import type { StackFrame } from "./stack-frames.js";
import { isError, isMissing, isRecord, isText, textOf } from "./values.js";
import type { Loose, Properties, Value } from "./values.js";

/** Anything that code can throw, or an event that reports it. */
export type Thrown = Loose;

export interface Mechanism extends Properties {
  type: string;
  handled?: boolean;
  source?: "cause" | "member";
  synthetic?: boolean | undefined;
  exception_id: number;
  parent_id?: number;
}
export interface ExceptionItem extends Properties {
  type: string;
  value: string;
  mechanism: Mechanism;
  stacktrace?: { type: "raw"; frames: StackFrame[] };
}
export interface ExceptionProperties extends Properties {
  $exception_list: ExceptionItem[];
  $exception_level?: string | undefined;
}

interface Described {
  type: string;
  value: string;
  stack?: string | undefined;
  /** The stack shows where the value was reported, not where it was thrown. */
  synthetic: boolean;
  cause?: Described | undefined;
  members?: Described[];
}
interface Context {
  /** A stack for values that have none. */
  stack: string | undefined;
  depth: number;
  seen: Set<Thrown>;
  /** Describe a value inside another one. */
  describe: (value: Thrown, context: Context) => Described;
}

const deepestCause = 4;
const mostItems = 50;

const tag = (value: Thrown) =>
  Object.prototype.toString.call(value).slice(8, -1);
const isObject = (value: Thrown): value is Properties =>
  value === Object(value);
const nameOf = (value: Thrown) => {
  if (!isObject(value)) {
    return;
  }
  const prototype: { constructor?: { name?: string } } | null =
    Object.getPrototypeOf(value);
  return prototype?.constructor?.name;
};
const keysOf = (value: Properties) => {
  const names = Object.keys(value).toSorted();
  let shown = "";
  for (const name of names) {
    const longer = shown ? `${shown}, ${name}` : name;
    if (longer.length > 40) {
      break;
    }
    shown = longer;
  }
  return names.length > 0 ? shown : "[object has no keys]";
};

const unknown = (context: Context): Described => ({
  stack: context.stack,
  synthetic: true,
  type: "Error",
  value: "Unknown error",
});
/** Read a stack without letting an unusual getter interrupt the report. */
const stackOf = (value: Properties) => {
  try {
    return textOf(value.stacktrace) || textOf(value.stack) || undefined;
  } catch {
    // A stack that cannot be read is treated as missing.
  }
};

const textError =
  /^(?:uncaught (?:exception: )?)?(?:(?<type>(?:eval|internal|range|reference|syntax|type|uri|)error): )?(?<value>.*)$/iu;
const describeText = (text: string, { stack }: Context): Described => {
  const { type = "Error", value = text } = textError.exec(text)?.groups ?? {};
  return { stack, synthetic: true, type, value };
};
const describePrimitive = (value: Thrown, { stack }: Context): Described => ({
  stack,
  synthetic: true,
  type: "Error",
  value: `Primitive value captured as exception: ${String(value)}`,
});

const describeNested = (
  value: Thrown,
  context: Context
): Described | undefined => {
  const next = { ...context, depth: context.depth + 1, stack: undefined };
  if (next.depth > deepestCause) {
    return unknown(next);
  }
  return isObject(value) && context.seen.has(value)
    ? undefined
    : context.describe(value, next);
};
const membersOf = (error: Properties, context: Context) => {
  if (!(error instanceof AggregateError)) {
    return;
  }
  const members: Described[] = [];
  for (const member of error.errors) {
    if (context.seen.size >= mostItems) {
      break;
    }
    const described = describeNested(member, context);
    if (described) {
      members.push(described);
    }
  }
  return members;
};
const describeError = (error: Properties, context: Context): Described => {
  const own = stackOf(error);
  // An error that wraps another one can hold it in place of its message.
  const { message } = error;
  const wrapped = isRecord(message) ? message.error : undefined;
  const text = isRecord(wrapped) ? textOf(wrapped.message) : undefined;
  const described: Described = {
    cause: error.cause ? describeNested(error.cause, context) : undefined,
    stack: own ?? context.stack,
    synthetic: own === undefined && context.stack !== undefined,
    type: textOf(error.name) || nameOf(error) || "Error",
    value: text ?? String(message),
  };
  const members = membersOf(error, context);
  return members ? { ...described, members } : described;
};
const describeDomError = (
  error: Properties,
  kind: string,
  context: Context
): Described => {
  const name = textOf(error.name) || kind;
  return {
    cause: error.cause ? describeNested(error.cause, context) : undefined,
    stack: textOf(error.stack),
    synthetic: false,
    type: kind,
    value: error.message ? `${name}: ${String(error.message)}` : name,
  };
};

const reasonOf = (event: Properties): Value => {
  if ("reason" in event) {
    return event.reason;
  }
  const { detail } = event;
  return isObject(detail) && "reason" in detail ? detail.reason : event;
};
const describeRejection = (event: Properties, context: Context): Described => {
  const reason = reasonOf(event);
  return isObject(reason)
    ? context.describe(reason, context)
    : {
        stack: context.stack,
        synthetic: true,
        type: "UnhandledRejection",
        value: `Non-Error promise rejection captured with value: ${String(reason)}`,
      };
};
const describeErrorEvent = (event: ErrorEvent, context: Context): Described => {
  // SAFETY: Browsers type the thrown value as any. Only its own checks follow.
  const thrown = event.error as Thrown;
  if (!isMissing(thrown)) {
    return context.describe(thrown, context);
  }
  const { colno, filename, lineno, message } = event;
  const described = context.describe(message, context);
  const place =
    filename && lineno
      ? `Error\n    at ${filename}:${lineno}:${colno}`
      : described.stack;
  return { ...described, stack: place, synthetic: true };
};

const describeRecord = (value: Properties, context: Context): Described => {
  const nested = Object.values(value).find((item) => isError(item));
  if (nested) {
    return context.describe(nested, context);
  }
  const name = textOf(value.name);
  const message = textOf(value.message);
  const kind = nameOf(value);
  const shown = kind && kind !== "Object" ? `'${kind}'` : "Object";
  let text = message;
  if (name !== undefined) {
    text = `'${name}' captured as exception`;
    text += message === undefined ? "" : ` with message: '${message}'`;
  }
  return {
    stack: stackOf(value) ?? context.stack,
    synthetic: true,
    type: name || "Error",
    value: text ?? `${shown} captured as exception with keys: ${keysOf(value)}`,
  };
};

const isRejection = (value: Properties) => {
  if (tag(value) === "PromiseRejectionEvent") {
    return true;
  }
  return (
    value instanceof CustomEvent &&
    isObject(value.detail) &&
    "reason" in value.detail
  );
};
const describeObject = (value: Properties, context: Context): Described => {
  const kind = tag(value);
  if (kind === "DOMException" || kind === "DOMError") {
    return describeDomError(value, kind, context);
  }
  if (isRejection(value)) {
    return describeRejection(value, context);
  }
  if (value instanceof ErrorEvent && (value.error || value.message)) {
    return describeErrorEvent(value, context);
  }
  if (isError(value)) {
    return describeError(value, context);
  }
  if (value instanceof Event) {
    const type = nameOf(value) ?? "Event";
    return {
      stack: context.stack,
      synthetic: true,
      type,
      value: `${type} captured as exception with keys: ${keysOf(value)}`,
    };
  }
  return describeRecord(value, context);
};
const describe = (value: Thrown, context: Context): Described => {
  if (isObject(value)) {
    context.seen.add(value);
    return describeObject(value, context);
  }
  return isText(value)
    ? describeText(value, context)
    : describePrimitive(value, context);
};

const framesOf = (
  { stack, synthetic, type, value }: Described,
  skip: number,
  chunks: ReadonlyMap<string, string>
) => {
  if (!stack) {
    return;
  }
  // A message with several lines could be mistaken for calls.
  const heading = `${type}: ${value}`;
  const text =
    !synthetic && value.includes("\n") && stack.startsWith(heading)
      ? stack.slice(heading.length)
      : stack;
  return readFrames(text, synthetic ? skip : 0).map((frame) => {
    const id = chunks.get(frame.filename ?? "");
    return id ? { ...frame, chunk_id: id } : frame;
  });
};

export interface ThrownOptions {
  handled: boolean;
  /** How the error was noticed. */
  type?: string;
  /** Created where the value was reported. */
  reported?: Error;
  /** Lines of the reported stack that belong to this package. */
  skip?: number;
}
/** Describe a thrown value, its causes and its members as PostHog expects. */
export const describeThrown = (
  thrown: Thrown,
  { handled, reported, skip = 1, type = "generic" }: ThrownOptions
): ExceptionProperties => {
  const context: Context = {
    depth: 0,
    describe,
    seen: new Set(),
    stack: reported?.stack,
  };
  const chunks = chunkIds();
  const list: ExceptionItem[] = [];
  const add = (
    described: Described,
    parent?: { id: number; source: "cause" | "member" }
  ) => {
    const id = list.length;
    const { synthetic } = described;
    const mechanism: Mechanism = parent
      ? {
          exception_id: id,
          parent_id: parent.id,
          source: parent.source,
          synthetic,
          type: "chained",
        }
      : { exception_id: id, handled, synthetic, type };
    const item: ExceptionItem = {
      mechanism,
      type: described.type,
      value: described.value,
    };
    const frames = framesOf(described, skip, chunks);
    if (frames) {
      item.stacktrace = { frames, type: "raw" };
    }
    list.push(item);
    if (described.cause) {
      add(described.cause, { id, source: "cause" });
    }
    for (const member of described.members ?? []) {
      add(member, { id, source: "member" });
    }
  };
  let described: Described;
  try {
    described = describe(thrown, context);
  } catch {
    // Values such as proxies can refuse every access.
    described = unknown(context);
  }
  add(described);
  return { $exception_level: "error", $exception_list: list };
};
