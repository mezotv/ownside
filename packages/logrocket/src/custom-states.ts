import { wrapMethod } from "@ownside/replay/patch";

const mostWaiting = 200;

export interface StateChange {
  element: Element;
  states: string[];
  time: number;
}
type Listener = (change: StateChange) => void;

/** Follow the custom states that web components set for the CSS `:state()` selector. */
export const observeCustomStates = (signal: AbortSignal) => {
  const known = new WeakMap<Element, CustomStateSet>();
  let listener: Listener | undefined;
  let waiting: StateChange[] = [];
  const note = (element: Element, states: string[]) => {
    const change = { element, states, time: Date.now() };
    if (listener) {
      listener(change);
    } else {
      waiting = [...waiting, change].slice(-mostWaiting);
    }
  };
  const follow = (element: Element, states: CustomStateSet) => {
    known.set(element, states);
    const report = () => {
      if (!signal.aborted) {
        note(element, [...states]);
      }
    };
    for (const name of ["add", "delete", "clear"] as const) {
      const original = states[name].bind(states);
      const replacement = (value: string) => {
        const result = original(value);
        report();
        return result;
      };
      Object.defineProperty(states, name, {
        configurable: true,
        value: replacement,
        writable: true,
      });
      signal.addEventListener(
        "abort",
        () => {
          if (
            Object.getOwnPropertyDescriptor(states, name)?.value === replacement
          ) {
            Reflect.deleteProperty(states, name);
          }
        },
        { once: true }
      );
    }
  };
  if ("attachInternals" in HTMLElement.prototype) {
    const restore = wrapMethod(
      HTMLElement.prototype,
      "attachInternals",
      (original) =>
        function attachInternals(this: HTMLElement) {
          const internals = original.call(this);
          const { states }: { states?: CustomStateSet } = internals;
          if (states) {
            follow(this, states);
          }
          return internals;
        }
    );
    signal.addEventListener("abort", restore, { once: true });
  }
  return {
    ignore() {
      listener = undefined;
    },
    listen(next: Listener) {
      listener = next;
      const changes = waiting;
      waiting = [];
      for (const change of changes) {
        listener?.(change);
      }
    },
    of: (element: Element) => [...(known.get(element) ?? [])],
  };
};
export type CustomStates = ReturnType<typeof observeCustomStates>;
