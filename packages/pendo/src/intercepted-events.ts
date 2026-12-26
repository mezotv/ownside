import type { Context } from "./context.js";

type Method = "preventDefault" | "stopImmediatePropagation" | "stopPropagation";
interface Interception {
  /** A touch that the page handled itself, so no click will follow. */
  onPrevented: (event: Event) => void;
  /** An event that the page kept from the document. */
  onStopped: (event: Event) => void;
  stopped: ReadonlySet<string>;
}
const wrap = (
  method: Method,
  signal: AbortSignal,
  notify: (event: Event) => void
) => {
  const { prototype } = Event;
  const original = prototype[method];
  const wrapped = function wrapped(this: Event) {
    original.call(this);
    if (!signal.aborted) {
      notify(this);
    }
  };
  prototype[method] = wrapped;
  signal.addEventListener(
    "abort",
    () => {
      if (prototype[method] === wrapped) {
        prototype[method] = original;
      }
    },
    { once: true }
  );
};
/** Pages can keep events from the listeners of the document. Notice those too. */
export const interceptEvents = (
  { config, signal }: Context,
  { onPrevented, onStopped, stopped }: Interception
) => {
  if (config.flag("interceptStopPropagation")) {
    for (const method of [
      "stopPropagation",
      "stopImmediatePropagation",
    ] as const) {
      wrap(method, signal, (event) => {
        if (stopped.has(event.type)) {
          onStopped(event);
        }
      });
    }
  }
  if (config.flag("interceptPreventDefault")) {
    wrap("preventDefault", signal, (event) => {
      if (event.type === "touchend") {
        onPrevented(event);
      }
    });
  }
};
