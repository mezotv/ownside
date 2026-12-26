import { wrapMethod } from "@ownside/replay/patch";

import type { StackEntry } from "./encoder.js";
import {
  guarded,
  inspect,
  isBoolean,
  isFailure,
  isMethod,
  isNumeric,
  isPrimitive,
  isString,
  itemsOf,
  member,
  stringOf,
} from "./items.js";
import type { Item, Items } from "./items.js";
import type { Sink } from "./sink.js";
import { readCalls } from "./stack.js";

export interface FailureDetails {
  extra?: Readonly<Record<string, boolean | number | string>>;
  level?: string;
  logger?: string;
  tags?: Readonly<Record<string, boolean | number | string>>;
}
type Add = Sink["add"];

const messageFormat =
  /^(?:Uncaught (?:exception: )?)?(?<name>(?:Eval|Internal|Range|Reference|Syntax|Type|URI)Error): ?(?<text>.*)$/u;
const isPlainText = (value: Item) =>
  isBoolean(value) || isNumeric(value) || isString(value);
const readDetails = (given: Item): Items => {
  const details = itemsOf(given);
  const texts = (["level", "logger"] as const).flatMap((name) =>
    isPlainText(details[name]) ? [[name, String(details[name])]] : []
  );
  const records = (["tags", "extra"] as const).map((name) => [
    name,
    Object.fromEntries(
      Object.entries(itemsOf(details[name]))
        .filter(([, value]) => isPlainText(value))
        .map(([key, value]) => [key, String(value)])
    ),
  ]);
  return Object.fromEntries([...texts, ...records]);
};
const readStack = (error: Item): StackEntry[] | undefined => {
  const calls = readCalls(stringOf(member(error, "stack")) ?? "");
  return calls.length > 0 ? calls : undefined;
};

/** Report an error with its calls. */
export const addFailure = (
  add: Add,
  error: Item,
  details?: Item,
  exceptionType = "WINDOW"
) => {
  const { href } = location;
  add(
    "core.Exception",
    () => ({
      browserHref: href,
      errorType: member(error, "name"),
      exceptionType,
      message: member(error, "message"),
      ...(details !== undefined && readDetails(details)),
    }),
    { stack: readStack(error) }
  );
};
/** Report a message, either from the page or from `console.error`. */
export const addMessage = (
  add: Add,
  message: Item,
  messageArgs: Item[],
  { details, isConsole = false }: { details?: Item; isConsole?: boolean } = {}
) => {
  const { href } = location;
  add("core.Exception", () => ({
    browserHref: href,
    exceptionType: isConsole ? "CONSOLE" : "MESSAGE",
    message,
    messageArgs,
    ...readDetails(details),
  }));
};

/** Browsers report errors of other origins, and syntax errors, without an object. */
const addErrorEvent = (
  add: Add,
  { colno, error, filename, lineno, message }: ErrorEvent
) => {
  const thrown = inspect(error);
  if (isFailure(thrown) && readStack(thrown)) {
    addFailure(add, thrown);
    return;
  }
  const { name, text } = messageFormat.exec(message)?.groups ?? {};
  const { href } = location;
  add(
    "core.Exception",
    () => ({
      browserHref: href,
      errorType: stringOf(member(thrown, "name")) ?? name,
      exceptionType: "WINDOW",
      message:
        stringOf(thrown) ??
        stringOf(member(thrown, "message")) ??
        text ??
        message,
    }),
    {
      stack: [
        {
          columnNumber: colno,
          fileName: filename,
          functionName: "?",
          lineNumber: lineno,
        },
      ],
    }
  );
};

const targetNames = [
  "EventTarget",
  "Window",
  "Node",
  "AudioTrackList",
  "ChannelMergerNode",
  "EventSource",
  "FileReader",
  "HTMLUnknownElement",
  "IDBDatabase",
  "IDBRequest",
  "IDBTransaction",
  "MessagePort",
  "Notification",
  "Screen",
  "TextTrack",
  "TextTrackCue",
  "TextTrackList",
  "WebSocket",
  "Worker",
  "XMLHttpRequest",
  "XMLHttpRequestEventTarget",
  "XMLHttpRequestUpload",
];
const eventTargets = () =>
  targetNames.flatMap((name) => {
    const prototype = member(member(inspect(window), name), "prototype");
    if (
      isPrimitive(prototype) ||
      !Object.hasOwn(new Object(prototype), "addEventListener")
    ) {
      return [];
    }
    // SAFETY: Each name in the list belongs to a class of event targets.
    return [prototype as EventTarget];
  });

type Callback = (this: Item, ...args: Item[]) => Item;
interface JQueryPrototype {
  ready?: (this: Item, handler: Callback) => Item;
}
interface PageLibraries {
  $?: { fn?: JQueryPrototype };
  jQuery?: { fn?: JQueryPrototype };
}

/** Report errors that nothing on the page handles, until the signal aborts. */
export const observeFailures = (add: Add, signal: AbortSignal) => {
  const wrappers = new WeakMap<WeakKey, Callback>();
  // The browser reports an error again after a wrapper has passed it on.
  let ignored = 0;
  const wrap = (handler: Callback): Callback => {
    const known = wrappers.get(handler);
    if (known) {
      return known;
    }
    const wrapper: Callback = function wrapper(...args) {
      try {
        return handler.apply(this, args);
      } catch (error) {
        if (!signal.aborted) {
          ignored += 1;
          setTimeout(() => {
            ignored -= 1;
          }, 0);
          guarded(() => addFailure(add, inspect(error)));
        }
        throw error;
      }
    };
    wrappers.set(handler, wrapper);
    return wrapper;
  };
  const wrapItem = <Handler>(handler: Handler): Handler => {
    if (!isMethod(inspect(handler))) {
      return handler;
    }
    // SAFETY: The wrapper takes and returns what the function behind it does.
    return wrap(handler as Callback) as Handler;
  };
  const restores = [
    wrapMethod(
      window,
      "setTimeout",
      (original) =>
        // SAFETY: Only the first argument is replaced, by one of the same kind.
        ((handler: TimerHandler, ...rest: [number?, ...Item[]]) =>
          original(wrapItem(handler), ...rest)) as typeof original
    ),
    wrapMethod(
      window,
      "setInterval",
      (original) =>
        // SAFETY: Only the first argument is replaced, by one of the same kind.
        ((handler: TimerHandler, ...rest: [number?, ...Item[]]) =>
          original(wrapItem(handler), ...rest)) as typeof original
    ),
    wrapMethod(
      window,
      "requestAnimationFrame",
      (original) => (handler) => original(wrapItem(handler))
    ),
  ];
  for (const target of eventTargets()) {
    restores.push(
      wrapMethod(
        target,
        "addEventListener",
        (original) =>
          function addEventListener(this: EventTarget, type, handler, options) {
            original.call(this, type, wrapItem(handler), options);
          }
      ),
      wrapMethod(
        target,
        "removeEventListener",
        (original) =>
          function removeEventListener(
            this: EventTarget,
            type,
            handler,
            options
          ) {
            const wrapper = handler && wrappers.get(handler);
            if (wrapper) {
              original.call(this, type, wrapper, options);
            }
            original.call(this, type, handler, options);
          }
      )
    );
  }
  // SAFETY: jQuery is an optional global with this documented shape.
  const { $, jQuery } = window as Window & PageLibraries;
  const prototype = (jQuery ?? $)?.fn;
  if (prototype?.ready) {
    restores.push(
      wrapMethod(
        prototype,
        "ready",
        (original) =>
          function ready(this: Item, handler) {
            return original?.call(this, wrapItem(handler));
          }
      )
    );
  }
  signal.addEventListener(
    "abort",
    () => {
      for (const restore of restores.toReversed()) {
        restore();
      }
    },
    { once: true }
  );
  window.addEventListener(
    "error",
    (event) => {
      if (event.target === window && ignored === 0) {
        guarded(() => addErrorEvent(add, event));
      }
    },
    { signal }
  );
  window.addEventListener(
    "unhandledrejection",
    ({ reason }) => {
      const given = inspect(reason);
      if (isFailure(given)) {
        addFailure(add, given, undefined, "UNHANDLED_REJECTION");
      } else {
        add("core.Exception", () => ({
          exceptionType: "UNHANDLED_REJECTION",
          message: given || "Unhandled Promise rejection",
        }));
      }
    },
    { signal }
  );
};
