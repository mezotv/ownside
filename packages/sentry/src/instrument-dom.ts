import { objectOf } from "./detail.js";
import type { Hub } from "./hub.js";
import { patch } from "./patch.js";

export interface DomSignal {
  event: Event;
  /** True when the listener on the document reported the event. */
  global: boolean;
  name: string;
}
interface Watch {
  capture: boolean;
  listeners: Record<"bubble" | "capture", WeakSet<object>>;
  count: number;
  handler: (event: Event) => void;
  /** A once or signal listener can leave without a call that we would see. */
  sticky: boolean;
}

const types = new Set(["click", "keypress"]);
const debounce = 1000;

const acceptsText = (target: EventTarget | null) =>
  target instanceof HTMLInputElement ||
  target instanceof HTMLTextAreaElement ||
  (target instanceof HTMLElement && target.isContentEditable);
const phaseOf = (options: boolean | EventListenerOptions | undefined) =>
  (objectOf(options) === options ? objectOf(options).capture : options)
    ? "capture"
    : "bubble";

/** Report clicks and key presses, also those whose propagation the page stops. */
export const watchDom = (hub: Hub, handler: (signal: DomSignal) => void) => {
  hub.topics.subscribe("dom", handler);
  hub.topics.once("dom", () => {
    const seen = new WeakSet<Event>();
    let last: { target: EventTarget | null; type: string } | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const report = (global: boolean) => (event: Event) => {
      const { target, type } = event;
      if (seen.has(event) || (type === "keypress" && !acceptsText(target))) {
        return;
      }
      seen.add(event);
      if (!last || last.type !== type || last.target !== target) {
        hub.topics.publish("dom", {
          event,
          global,
          name: type === "keypress" ? "input" : type,
        });
        last = { target, type };
      }
      clearTimeout(timer);
      timer = setTimeout(() => {
        last = undefined;
      }, debounce);
    };
    hub.onDispose(() => clearTimeout(timer));
    const { signal } = hub;
    for (const type of types) {
      document.addEventListener(type, report(true), { signal });
    }

    const watched = new WeakMap<EventTarget, Map<string, Watch>>();
    const host = EventTarget.prototype;
    patch(
      hub,
      host,
      "addEventListener",
      (original) =>
        function addEventListener(this: EventTarget, type, listener, options) {
          if (types.has(type) && listener && !signal.aborted) {
            const target = this ?? globalThis;
            const phase = phaseOf(options);
            const watches = watched.get(target) ?? new Map<string, Watch>();
            watched.set(target, watches);
            let watch = watches.get(type);
            if (!watch) {
              watch = {
                capture: phase === "capture",
                count: 0,
                handler: report(false),
                listeners: { bubble: new WeakSet(), capture: new WeakSet() },
                sticky: false,
              };
              watches.set(type, watch);
              const { capture } = watch;
              original.call(this, type, watch.handler, { capture, signal });
            }
            const { once = false, signal: own }: AddEventListenerOptions =
              objectOf(options);
            if (once || own) {
              watch.sticky = true;
            } else if (!watch.listeners[phase].has(listener)) {
              watch.listeners[phase].add(listener);
              watch.count += 1;
            }
          }
          original.call(this, type, listener, options);
        }
    );
    patch(
      hub,
      host,
      "removeEventListener",
      (original) =>
        function removeEventListener(
          this: EventTarget,
          type,
          listener,
          options
        ) {
          const watches = watched.get(this ?? globalThis);
          const watch = types.has(type) ? watches?.get(type) : undefined;
          if (watch && listener) {
            if (watch.listeners[phaseOf(options)].delete(listener)) {
              watch.count -= 1;
            }
            if (watch.count === 0 && !watch.sticky) {
              original.call(this, type, watch.handler, {
                capture: watch.capture,
              });
              watches?.delete(type);
            }
          }
          original.call(this, type, listener, options);
        }
    );
  });
};
