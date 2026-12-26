import { isCallable } from "@ownside/core/callable";

import { Batcher } from "../batcher.js";
import { afterCall } from "../hooks.js";
import type { Scope } from "../scope.js";

const interval = 50;

/** Tell the recording which property of a declaration was set. */
const observed = (
  style: CSSStyleDeclaration,
  onSet: (name: string) => void
): CSSStyleDeclaration => {
  const proxy: CSSStyleDeclaration = new Proxy(style, {
    deleteProperty: (target, name) => Reflect.deleteProperty(target, name),
    get(target, name) {
      // oxlint-disable-next-line anti-slop/no-reflect-get -- A declaration has hundreds of properties, and the proxy only passes them on.
      const value = Reflect.get(target, name);
      if (!isCallable(value)) {
        return value;
      }
      // Methods of the browser do not accept the proxy.
      return function method(this: CSSStyleDeclaration, ...args: string[]) {
        // oxlint-disable-next-line anti-slop/no-reflect-apply -- A declaration has hundreds of properties, and the proxy only passes them on.
        return Reflect.apply(value, this === proxy ? target : this, args);
      };
    },
    set(target, name, value) {
      // oxlint-disable-next-line anti-slop/no-reflect-get -- A declaration has hundreds of properties, and the proxy only passes them on.
      const isMethod = isCallable(Reflect.get(target, name));
      Reflect.set(target, name, value);
      if (!isMethod) {
        onSet(String(name));
      }
      return true;
    },
  });
  return proxy;
};

/** Watch changes of the declarations in style sheets, which the browser does not report. */
export const watchRuleStyles = (
  scope: Scope,
  report: (rule: CSSStyleRule, values: Record<string, string>) => void
) => {
  const { cleanup, guard, signal, view } = scope;
  const { CSSStyleDeclaration, CSSStyleRule } = view;
  const proxies = new WeakMap<CSSStyleDeclaration, CSSStyleDeclaration>();
  const batch = new Batcher<[rule: CSSStyleRule, name: string]>(
    signal,
    interval,
    (changes) => {
      const rules = new Map<CSSStyleRule, Record<string, string>>();
      for (const [rule, name] of changes) {
        const values = rules.get(rule) ?? {};
        rules.set(rule, values);
        // oxlint-disable-next-line anti-slop/no-reflect-get -- The page chose the name.
        const value = String(Reflect.get(rule.style, name) ?? "");
        values[name] = value || rule.style.getPropertyValue(name);
      }
      for (const [rule, values] of rules) {
        guard(() => report(rule, values));
      }
    }
  );
  const onSet = (style: CSSStyleDeclaration, name: string) => {
    const { parentRule } = style;
    if (parentRule?.parentStyleSheet && "selectorText" in parentRule) {
      // SAFETY: Only style rules have a selector and a declaration.
      batch.add([parentRule as CSSStyleRule, name]);
    }
  };
  afterCall(
    scope,
    CSSStyleDeclaration.prototype,
    "setProperty",
    (style, [name]) => onSet(style, name)
  );
  const descriptor = Object.getOwnPropertyDescriptor(
    CSSStyleRule.prototype,
    "style"
  );
  const { get } = descriptor ?? {};
  if (!descriptor?.configurable || !get) {
    return;
  }
  const style = function style(this: CSSStyleRule) {
    const native: CSSStyleDeclaration = get.call(this);
    const known = proxies.get(native);
    if (known) {
      return known;
    }
    const proxy = observed(native, (name) => onSet(native, name));
    proxies.set(native, proxy);
    return proxy;
  };
  Object.defineProperty(CSSStyleRule.prototype, "style", {
    ...descriptor,
    get: style,
  });
  cleanup(() => {
    const current = Object.getOwnPropertyDescriptor(
      CSSStyleRule.prototype,
      "style"
    );
    if (current?.get === style) {
      Object.defineProperty(CSSStyleRule.prototype, "style", descriptor);
    }
  });
};
