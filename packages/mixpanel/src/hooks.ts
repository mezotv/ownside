import { isCallable } from "@ownside/core/callable";
import type { Value } from "@ownside/core/values";

import type { Hook, HookName } from "./options.js";

export type HookOptions = Partial<Record<HookName, Hook | Hook[]>>;
export interface HookHost {
  /** Tell the page that a hook gave no result. */
  report: (message: string) => void;
  warn: (message: string) => void;
}

/** Functions of the page that can change or stop a call. */
export class Hooks {
  readonly #host: HookHost;
  #hooks = new Map<HookName, Hook[]>();

  constructor(host: HookHost) {
    this.#host = host;
  }

  replace(hooks: HookOptions) {
    this.#hooks = new Map();
    // SAFETY: The option type allows no other names.
    for (const name of Object.keys(hooks) as HookName[]) {
      const list = [hooks[name]].flat();
      for (const hook of list) {
        if (hook && isCallable(hook)) {
          this.add(name, hook);
        } else {
          this.#host.warn("Invalid hook added. Hook is not a function");
        }
      }
    }
  }

  add(name: HookName, hook: Hook) {
    this.#hooks.set(name, [...(this.#hooks.get(name) ?? []), hook]);
  }

  remove(name: HookName, hook: Hook) {
    const hooks = this.#hooks.get(name);
    if (hooks?.includes(hook)) {
      const position = hooks.indexOf(hook);
      this.#hooks.set(name, hooks.toSpliced(position, 1));
    }
  }

  /** Run the hooks in order. Each result replaces the first arguments. No result stops the call. */
  run(name: HookName, ...args: Value[]) {
    let current: Value[] = args;
    for (const hook of this.#hooks.get(name) ?? []) {
      const result = hook(...current);
      if (result === undefined) {
        this.#host.report(`${name} hook did not return a valid value`);
        return null;
      }
      const values = Array.isArray(result) ? result : [result];
      current = [...values, ...current.slice(values.length)];
    }
    return current;
  }
}
