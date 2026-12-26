import { isCallable } from "@ownside/core/callable";
import type { Fields, Value } from "@ownside/core/values";
import { isFields, isNumber, isPresent, isText } from "@ownside/core/values";

import type {
  PendoOptions,
  Setting,
  SettingFunction,
  SettingRecord,
} from "./settings.js";
import { fallbackSources, ruleFor } from "./settings.js";

const isRecord = (value: Setting | undefined): value is SettingRecord =>
  Object.prototype.toString.call(value) === "[object Object]";
const lookup = (source: SettingRecord, path: string) => {
  let current: Setting | undefined = source;
  for (const name of path.split(".")) {
    current = isRecord(current) ? current[name] : undefined;
  }
  return current;
};
export const isData = (value: Setting | undefined): value is Value =>
  !isCallable(value) &&
  !(value instanceof Element) &&
  !(value instanceof RegExp) &&
  !(value instanceof URL);

/** The settings of an account, which Pendo builds into the script of that account. */
export type AccountSettings = Fields;

/** Read settings from the page, then the account, then `window.pendo`, then defaults. */
export const createConfig = (
  account: AccountSettings,
  global: () => SettingRecord = () => ({})
) => {
  let page: SettingRecord = {};
  const added = new Map<string, Value>();
  const sources = { account: () => account, global, page: () => page };
  const setting = (name: string, fallback?: Value): Setting | undefined => {
    const rule = ruleFor(name) ?? {};
    const value = fallback ?? rule.value ?? added.get(name);
    const found = (rule.from ?? fallbackSources)
      .map((source) =>
        [name, ...(rule.aliases ?? [])]
          .map((path) => lookup(sources[source](), path))
          .find((item) => isPresent(item))
      )
      .filter((item) => isPresent(item));
    const chosen = rule.any
      ? found.find((item) => item !== rule.value)
      : undefined;
    return chosen ?? found[0] ?? value;
  };
  const value = (name: string, fallback?: Value): Value => {
    const found = setting(name, fallback);
    return isData(found) ? found : undefined;
  };
  return {
    account,
    /** The function in a setting. It receives what the documentation of Pendo says. */
    callback(name: string) {
      const found = setting(name);
      if (!isCallable(found)) {
        return;
      }
      // SAFETY: The option types give each function the arguments of its caller.
      return found as (...values: Value[]) => ReturnType<SettingFunction>;
    },
    /** Give a setting of a plugin its default. */
    define(name: string, fallback: Value) {
      added.set(name, fallback);
    },
    flag: (name: string) => Boolean(setting(name)),
    list: (name: string): Value[] => {
      const found = value(name);
      return Array.isArray(found) ? found : [];
    },
    number(name: string, fallback: number) {
      const found = value(name);
      return isNumber(found) ? found : fallback;
    },
    page: () => page,
    /** The settings of the page that are data. */
    pageFields: (name: string): Fields => {
      const found = page[name];
      return isData(found) && isFields(found) ? found : {};
    },
    /** The records in a setting that is a list. They can hold functions. */
    records(name: string): SettingRecord[] {
      const found = setting(name);
      const items: (Setting | undefined)[] = Array.isArray(found) ? found : [];
      return items.filter((item) => isRecord(item));
    },
    setPage(options: PendoOptions) {
      const { settings: others, ...named } = options;
      // SAFETY: Every option is data, an element, a pattern or a function.
      page = { ...page, ...others, ...(named as SettingRecord) };
    },
    setPageField(name: string, field: Value) {
      page = { ...page, [name]: field };
    },
    setting,
    text(name: string) {
      const found = value(name);
      return isText(found) && found ? found : undefined;
    },
    value,
  };
};
export type Config = ReturnType<typeof createConfig>;
