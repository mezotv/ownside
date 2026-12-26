import { isCallable } from "@ownside/core/callable";
import { observeSetter, wrapMethod } from "@ownside/replay/patch";

import type { Scope } from "./scope.js";

type Hooks = Pick<Scope, "cleanup" | "guard">;
type ParametersOf<Method> = Method extends (
  ...args: infer Args
) => infer _Result
  ? Args
  : never;
type ResultOf<Method> = Method extends (...args: infer _Args) => infer Result
  ? Result
  : never;

const wrapCall = <Host extends object, Key extends keyof Host>(
  { cleanup }: Hooks,
  host: Host,
  key: Key,
  apply: (
    target: Host,
    args: ParametersOf<Host[Key]>,
    call: () => ResultOf<Host[Key]>
  ) => ResultOf<Host[Key]>
) => {
  if (!isCallable(host[key])) {
    return;
  }
  cleanup(
    wrapMethod(host, key, (original) => {
      if (!isCallable(original)) {
        return original;
      }
      // A proxy keeps the name, the length and the text of the native method.
      return new Proxy(original, {
        apply: (method, target, args) =>
          // SAFETY: The page calls the method on its host and with its arguments.
          apply(target, args as ParametersOf<Host[Key]>, () =>
            // oxlint-disable-next-line anti-slop/no-reflect-apply -- The proxy passes the call on as it is.
            Reflect.apply(method, target, args)
          ),
      });
    })
  );
};

/** Watch calls of a method without changing what the page sees. */
export const afterCall = <Host extends object, Key extends keyof Host>(
  scope: Hooks,
  host: Host,
  key: Key,
  listener: (
    target: Host,
    args: ParametersOf<Host[Key]>,
    result: ResultOf<Host[Key]>
  ) => void
) => {
  wrapCall(scope, host, key, (target, args, call) => {
    const result = call();
    scope.guard(() => listener(target, args, result));
    return result;
  });
};

/** Like `afterCall`, with a listener that also runs before the method. */
export const aroundCall = <Host extends object, Key extends keyof Host>(
  scope: Hooks,
  host: Host,
  key: Key,
  before: (target: Host, args: ParametersOf<Host[Key]>) => void,
  after?: (
    target: Host,
    args: ParametersOf<Host[Key]>,
    result: ResultOf<Host[Key]>
  ) => void
) => {
  wrapCall(scope, host, key, (target, args, call) => {
    scope.guard(() => before(target, args));
    const result = call();
    if (after) {
      scope.guard(() => after(target, args, result));
    }
    return result;
  });
};

/** Watch assignments to a property that the prototype defines with a setter. */
export const afterSet = <Host extends object, Key extends keyof Host>(
  { cleanup, guard }: Hooks,
  host: Host,
  key: Key,
  listener: (target: Host, value: Host[Key]) => void
) => {
  cleanup(
    observeSetter(host, key, (target, value) =>
      guard(() => listener(target, value))
    )
  );
};
