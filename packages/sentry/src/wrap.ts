import { isCallable } from "@ownside/core/callable";

import {
  objectOf,
  functionName,
  hide,
  inspect,
  isPrimitive,
  member,
} from "./detail.js";
import type { Callback, Detail } from "./detail.js";
import type { Mechanism } from "./events.js";
import { markMechanism, nameException } from "./exceptions.js";
import type { Hub } from "./hub.js";
import type { Integration } from "./options.js";
import { asMethod, markWrapped, originalOf, patch } from "./patch.js";

/** Keep one wrapper per callback, so that the page can remove its listeners. */
class Wrapper {
  readonly #hub: Hub;
  readonly #mechanism = new WeakMap<Callback, Callback>();
  constructor(hub: Hub) {
    this.#hub = hub;
  }
  existing(listener: Detail) {
    return isCallable(listener) ? this.#mechanism.get(listener) : undefined;
  }
  wrap<Item>(item: Item, mechanism: Mechanism): Item {
    const callback = inspect(item);
    if (!isCallable(callback) || originalOf(callback)) {
      return item;
    }
    const known = this.#mechanism.get(callback);
    if (known) {
      // SAFETY: The wrapper takes the same arguments as the callback.
      return known as Item;
    }
    const wrapped = this.#create(callback, mechanism);
    this.#mechanism.set(callback, wrapped);
    // SAFETY: The wrapper takes the same arguments as the callback.
    return wrapped as Item;
  }
  #create(callback: Callback, mechanism: Mechanism): Callback {
    const report = (error: Detail, args: Detail[]) =>
      this.#report(error, args, mechanism);
    const inner = (args: Detail[]) =>
      args.map((argument) => this.wrap(argument, mechanism));
    const run = asMethod(callback);
    const sentryWrapped: typeof run = function sentryWrapped(...args) {
      try {
        return run.apply(this, inner(args));
      } catch (error) {
        report(inspect(error), args);
        throw error;
      }
    };
    const result: Callback = objectOf(sentryWrapped);
    Object.assign(result, callback);
    markWrapped(result, callback);
    hide(result, "name", callback.name);
    return result;
  }
  #report(error: Detail, args: Detail[], mechanism: Mechanism) {
    const hub = this.#hub;
    // The rethrown error also reaches window.onerror, where it must not count again.
    hub.ignoreErrors += 1;
    setTimeout(() => {
      hub.ignoreErrors -= 1;
    }, 0);
    hub.withScope((scope) => {
      scope.addEventProcessor((event) => {
        nameException(event);
        markMechanism(event, mechanism);
        event.extra = { ...event.extra, arguments: args };
        return event;
      });
      scope.captureException(error);
    });
  }
}

export interface ApiErrorOptions {
  XMLHttpRequest?: boolean;
  eventTarget?: boolean | string[];
  requestAnimationFrame?: boolean;
  setInterval?: boolean;
  setTimeout?: boolean;
  unregisterOriginalCallbacks?: boolean;
}

const kind = "auto.browser.browserapierrors";
const xhrHandlers = [
  "onload",
  "onerror",
  "onprogress",
  "onreadystatechange",
] as const;

const patchTimers = (hub: Hub, wrapper: Wrapper, options: ApiErrorOptions) => {
  for (const name of ["setTimeout", "setInterval"] as const) {
    if (options[name] ?? true) {
      const mechanism = { handled: false, type: `${kind}.${name}` };
      patch(hub, globalThis, name, (original) => {
        const run = asMethod(original);
        const timer: typeof run = function timer(task, ...rest) {
          return run.call(this, wrapper.wrap(task, mechanism), ...rest);
        };
        return objectOf(timer);
      });
    }
  }
  if (options.requestAnimationFrame ?? true) {
    patch(
      hub,
      globalThis,
      "requestAnimationFrame",
      (original) => (task) =>
        original.call(
          globalThis,
          wrapper.wrap(task, {
            data: { handler: "requestAnimationFrame" },
            handled: false,
            type: `${kind}.requestAnimationFrame`,
          })
        )
    );
  }
};

const patchXhr = (hub: Hub, wrapper: Wrapper) =>
  patch(
    hub,
    XMLHttpRequest.prototype,
    "send",
    (original) =>
      function send(this: XMLHttpRequest, ...args) {
        for (const name of xhrHandlers) {
          const handler = this[name];
          if (handler) {
            const named = originalOf(inspect(handler)) ?? handler;
            Object.assign(this, {
              [name]: wrapper.wrap(handler, {
                data: { handler: functionName(inspect(named)) },
                handled: false,
                type: `${kind}.xhr.${name}`,
              }),
            });
          }
        }
        original.apply(this, args);
      }
  );

const patchTarget = (
  hub: Hub,
  wrapper: Wrapper,
  name: string,
  unregister: boolean
) => {
  const prototype = member(member(inspect(globalThis), name), "prototype");
  if (
    isPrimitive(prototype) ||
    !Object.hasOwn(objectOf(prototype), "addEventListener")
  ) {
    return;
  }
  const host: EventTarget = objectOf(prototype);
  const describe = (listener: Detail, method: string): Mechanism => ({
    data: { handler: functionName(listener), target: name },
    handled: false,
    type: `${kind}.${method}`,
  });
  patch(
    hub,
    host,
    "addEventListener",
    (original) =>
      function addEventListener(this: EventTarget, type, listener, options) {
        if (hub.signal.aborted) {
          original.call(this, type, listener, options);
          return;
        }
        const detail = inspect(listener);
        if (listener && "handleEvent" in listener) {
          try {
            listener.handleEvent = wrapper.wrap(
              listener.handleEvent,
              describe(detail, "handleEvent")
            );
          } catch {
            // A frozen listener object keeps its own method.
          }
        }
        if (unregister) {
          this.removeEventListener(type, listener);
        }
        original.call(
          this,
          type,
          wrapper.wrap(listener, describe(detail, "addEventListener")),
          options
        );
      }
  );
  patch(
    hub,
    host,
    "removeEventListener",
    (original) =>
      function removeEventListener(this: EventTarget, type, listener, options) {
        const wrapped = wrapper.existing(inspect(listener));
        if (wrapped) {
          original.call(this, type, objectOf(wrapped), options);
        }
        original.call(this, type, listener, options);
      }
  );
};

/** Catch errors in callbacks at their source, where the stack is complete. */
export const browserApiErrorsIntegration = (
  options: ApiErrorOptions = {}
): Integration => ({
  name: "BrowserApiErrors",
  setup({ hub }) {
    hub.topics.once("browser-api-errors", () => {
      const wrapper = new Wrapper(hub);
      patchTimers(hub, wrapper, options);
      if (options.XMLHttpRequest ?? true) {
        patchXhr(hub, wrapper);
      }
      const { eventTarget = true, unregisterOriginalCallbacks = false } =
        options;
      // Current browsers define these methods on EventTarget only.
      const targets = eventTarget === true ? ["EventTarget"] : eventTarget;
      for (const name of targets || []) {
        patchTarget(hub, wrapper, name, unregisterOriginalCallbacks);
      }
    });
  },
});
