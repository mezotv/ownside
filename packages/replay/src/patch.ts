import { noop } from "./observer.js";

/**
 * How to remove wrappers that were stopped while a later one still called them. The
 * Object constructor returns a function as it is, which makes any method a valid key.
 */
const retired = new WeakMap<WeakKey, () => void>();

/** Replace a method and return a function that restores it if it is still ours. */
export const wrapMethod = <Host extends object, Key extends keyof Host>(
  host: Host,
  key: Key,
  replace: (original: Host[Key]) => Host[Key]
) => {
  const original = host[key];
  const inherited = !Object.hasOwn(host, key);
  const replacement = replace(original);
  host[key] = replacement;
  const restore = () => {
    // A later wrapper may still call this one, so leave its chain intact.
    if (host[key] !== replacement) {
      retired.set(new Object(replacement), restore);
      return;
    }
    if (inherited) {
      Reflect.deleteProperty(host, key);
    } else {
      host[key] = original;
      retired.get(new Object(original))?.();
    }
  };
  return restore;
};

/** Observe assignments to an accessor without changing its behavior. */
export const observeSetter = <Host extends object, Key extends keyof Host>(
  host: Host,
  key: Key,
  onSet: (target: Host, value: Host[Key]) => void
) => {
  const descriptor = Object.getOwnPropertyDescriptor(host, key);
  const { get, set } = descriptor ?? {};
  if (!descriptor?.configurable || !get || !set) {
    return noop;
  }
  const replacement = function replacement(this: Host, value: Host[Key]) {
    set.call(this, value);
    onSet(this, value);
  };
  Object.defineProperty(host, key, { ...descriptor, get, set: replacement });
  const restore = () => {
    if (Object.getOwnPropertyDescriptor(host, key)?.set === replacement) {
      Object.defineProperty(host, key, descriptor);
      retired.get(set)?.();
    } else {
      retired.set(replacement, restore);
    }
  };
  return restore;
};

/** Run at most once per interval and always deliver the final call. */
export const throttle = <Args extends readonly Event[]>(
  run: (...args: Args) => void,
  interval: number
) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let latest: Args | undefined;
  const fire = () => {
    timer = undefined;
    const args = latest;
    latest = undefined;
    if (args) {
      run(...args);
      timer = setTimeout(fire, interval);
    }
  };
  const call = (...args: Args) => {
    if (timer === undefined) {
      run(...args);
      timer = setTimeout(fire, interval);
    } else {
      latest = args;
    }
  };
  const cancel = () => {
    clearTimeout(timer);
    timer = undefined;
    latest = undefined;
  };
  return { call, cancel };
};
