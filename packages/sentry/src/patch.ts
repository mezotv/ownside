import { isCallable } from "@ownside/core/callable";
import { wrapMethod } from "@ownside/replay/patch";

import { objectOf, hide, inspect, member } from "./detail.js";
import type { Callback, Detail } from "./detail.js";
import type { Hub } from "./hub.js";

/** Any page function, called with the receiver and arguments the page chose. */
export type Method = (this: Detail, ...args: Detail[]) => Detail;
export const asMethod = (run: Callback): Method => objectOf(run);

/** Remember which function a wrapper stands for. */
export const markWrapped = (wrapper: Callback, original: Callback) => {
  try {
    const prototype = original.prototype ?? {};
    wrapper.prototype = prototype;
    original.prototype = prototype;
  } catch {
    // Arrow functions and native methods can have a fixed prototype.
  }
  hide(wrapper, "__sentry_original__", original);
};
export const originalOf = (wrapper: Detail): Callback | undefined => {
  const original = member(wrapper, "__sentry_original__");
  return isCallable(original) ? original : undefined;
};

/** Replace a method until the hub is disposed. */
export const patch = <Host extends object, Key extends keyof Host>(
  hub: Hub,
  host: Host,
  key: Key,
  replace: (original: Host[Key]) => Host[Key]
) => {
  if (!isCallable(host[key])) {
    return;
  }
  hub.onDispose(
    wrapMethod(host, key, (original) => {
      const wrapper = replace(original);
      const [inner, outer] = [inspect(original), inspect(wrapper)];
      if (isCallable(inner) && isCallable(outer)) {
        markWrapped(outer, inner);
      }
      return wrapper;
    })
  );
};

/** Warn the developer without recording the message as a breadcrumb. */
export const warn = (text: string) => {
  const native = originalOf(inspect(console.warn)) ?? console.warn;
  asMethod(native).call(inspect(console), text);
};
