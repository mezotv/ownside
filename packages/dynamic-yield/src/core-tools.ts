import { isCallable } from "@ownside/core/callable";
import { every, later } from "@ownside/core/client";
import { copyValue, isFlag } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { readGlobal } from "./globals.js";
import type { Runtime } from "./runtime.js";
import { byteLength } from "./text-tools.js";

/** A function of an account's own code. */
type PageFunction = (...values: Value[]) => Value;
export type Curried = (...values: Value[]) => Curried | Value;
type Pending = Value | Promise<Value>;

const any = (items: Value[]) => items.some(Boolean);
const all = (items: Value[]) => items.every(Boolean);
const compose =
  (...steps: PageFunction[]): PageFunction =>
  (...values) => {
    const [first, ...rest] = steps.toReversed();
    let result = first?.(...values);
    for (const step of rest) {
      result = step(result);
    }
    return result;
  };
const curry = (task: PageFunction): Curried => {
  const collect: Curried = (...given) =>
    given.length >= task.length
      ? task(...given)
      : (...more) => collect(...given, ...more);
  return collect;
};
const runFuncOnce = (task: PageFunction): PageFunction => {
  let done = false;
  let result: Value;
  return (...values) => {
    if (!done) {
      done = true;
      result = task(...values);
    }
    return result;
  };
};
const runFuncWithParams = (task: PageFunction, values: Value[]) => {
  try {
    return { retVal: task(...values), success: true };
  } catch (error) {
    // SAFETY: The page gets back whatever its own code threw.
    return { retVal: error as Value, success: false };
  }
};
const getCurrentScriptLoc = () => [...document.scripts].at(-1);
const getElement = (target: Element | string | null, isSelector?: boolean) => {
  if (!target) {
    return null;
  }
  if (target instanceof Element) {
    return target;
  }
  return isSelector
    ? document.querySelector(target)
    : document.querySelector(`#${CSS.escape(target)}`);
};
/** Whether every part of a path is there, whatever the value of the last one. */
const isThere = (parts: string[]) =>
  parts.every((part, index) => {
    const parent = index ? readGlobal(parts.slice(0, index).join(".")) : window;
    return parent instanceof Object && Object.hasOwn(parent, part);
  });

/** The functions of `DYO.CoreUtils`, which variation templates use. */
export const createCoreTools = ({ hooks, signal }: Runtime) => ({
  async AsyncTouchPointPromiseRacePositive(lists: Promise<Value[]>[]) {
    const found = await Promise.all(lists);
    return found.find(all) ?? [false];
  },
  addToCommonStyleBlock() {
    // The block exists as soon as the tag runs, so the original adds nothing either.
  },
  addWindowEventListener: (type: string, listener: (event: Event) => void) =>
    window.addEventListener(type, listener, { signal }),
  all,
  andPromiseArray: async (items: Pending[]) => all(await Promise.all(items)),
  andReduceFunction: async (first: Pending, second: Pending) =>
    (await first) && (await second),
  any,
  arrayFilter: Array.prototype.filter,
  arrayFind: Array.prototype.find,
  arrayMap: Array.prototype.map,
  assign: Object.assign,
  clone: (item: Node | Value) =>
    item instanceof Node ? item.cloneNode(true) : copyValue(item),
  compose,
  composeOn(value: Value, steps: PageFunction[]) {
    let result = value;
    for (const step of steps) {
      result = step(result);
    }
    return result;
  },
  curry,
  deepClone: copyValue,
  every: <Item>(test: (item: Item) => boolean, items: Item[]) =>
    items.every((item) => test(item)),
  filter: <Item>(test: (item: Item, index: number) => boolean, items: Item[]) =>
    items.filter((item, index) => test(item, index)),
  find: <Item>(test: (item: Item, index: number) => boolean, items: Item[]) =>
    items.find((item, index) => test(item, index)),
  flatArray: (items: Value[]) => items.flat(),
  forEach<Item>(task: (item: Item, index: number) => void, items: Item[]) {
    for (const [index, item] of items.entries()) {
      task(item, index);
    }
  },
  getCurrentScriptLoc,
  getElement,
  getStringSizeInBytes: byteLength,
  indexOf: (item: Value, items: Value[], from?: number) =>
    items.indexOf(item, from),
  insertElement(
    element: Element,
    target: Element | string | null,
    script?: Element | null,
    isSelector?: boolean
  ) {
    const parent = getElement(target, isSelector);
    if (parent) {
      parent.replaceChildren(element);
    } else {
      (script ?? getCurrentScriptLoc())?.parentElement?.append(element);
    }
  },
  isBoolean: isFlag,
  isDefined: (value: Value) => value !== undefined && value !== null,
  isEmpty: (value: Fields | Value[] | string) => !Object.keys(value).length,
  isNotNull: (value: Value) => value !== null,
  keys: Object.keys,
  loadScriptWithUrl: (source: string) =>
    hooks.onCampaignScript?.({
      campaignId: 0,
      code: "",
      experienceId: 0,
      source,
    }),
  map: <Item, Result>(
    change: (item: Item, index: number) => Result,
    items: Item[]
  ) => items.map((item, index) => change(item, index)),
  onlyUnique: (item: Value, index: number, items: Value[]) =>
    items.indexOf(item) === index,
  orPromiseArray: async (items: Pending[]) => any(await Promise.all(items)),
  orReduceFunction: async (first: Pending, second: Pending) =>
    (await first) || (await second),
  reduce<Item, Result>(
    add: (result: Result, item: Item, index: number) => Result,
    start: Result,
    items: Item[]
  ) {
    let result = start;
    for (const [index, item] of items.entries()) {
      result = add(result, item, index);
    }
    return result;
  },
  async resolvePromiseArray(items?: Pending[]) {
    const results = await Promise.all(items ?? []);
    return results.length ? results : [true];
  },
  reverseCompose: (steps: PageFunction[]) => compose(...steps.toReversed()),
  runFunc1OnceAfterRunFunc2(
    first: PageFunction,
    then: PageFunction
  ): PageFunction {
    let done = false;
    return (...values) => {
      const task = done ? then : first;
      done = true;
      return task(...values);
    };
  },
  runFuncOnce,
  runFuncWithParams,
  /** Code runs only through the `evaluate` hook. */
  safeEval(code: string, failed?: (error: Value) => void) {
    try {
      return hooks.evaluate ? hooks.evaluate({ code }) : null;
    } catch (error) {
      // SAFETY: The page gets back whatever its own code threw.
      failed?.(error as Value);
      return null;
    }
  },
  /** The original also ignores its limit on the number of times. */
  setInterval(task: () => void, delay: number) {
    const run = () => {
      later(signal, delay, run);
      task();
    };
    later(signal, 0, run);
  },
  waitForVariable(path: string, delay: number, done?: () => void) {
    const parts = path.split(".");
    const { promise, resolve } = Promise.withResolvers<null>();
    const finish = () => {
      if (isCallable(done)) {
        done();
      }
      resolve(null);
    };
    if (isThere(parts)) {
      finish();
    } else {
      const stop = every(signal, delay, () => {
        if (isThere(parts)) {
          stop();
          finish();
        }
      });
    }
    return promise;
  },
  zip: ([first = [], ...rest]: Value[][]) =>
    first.map((item, index) => [item, ...rest.map((list) => list[index])]),
});
