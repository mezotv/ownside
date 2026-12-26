import type { Runtime } from "./runtime.js";

/**
 * Add a member that is worked out when a page reads it. Each read counts in the
 * performance report, which is how Optimizely learns which members are in use.
 */
export const lazily = <
  Target extends object,
  Key extends keyof Target & string,
>(
  runtime: Runtime,
  target: Target,
  key: Key,
  place: { group: string; name?: string },
  read: () => Target[Key]
) => {
  Object.defineProperty(target, key, {
    configurable: true,
    enumerable: true,
    get() {
      runtime.usage.call(`prop.${place.group}.${place.name ?? key}`);
      return read();
    },
  });
  return target;
};
