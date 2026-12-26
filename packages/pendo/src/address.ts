import { isCallable } from "@ownside/core/callable";
import { every, later } from "@ownside/core/client";
import { observeHistory } from "@ownside/core/navigation";
import type { Value } from "@ownside/core/values";
import { fieldsOf, isFields } from "@ownside/core/values";

import type { Config } from "./config.js";
import type { LocationOptions, UrlTransform } from "./settings.js";
import {
  addParameters,
  applyTransforms,
  checkTransform,
  filterQuery,
  targetsOf,
} from "./url-transforms.js";

const pollDelay = 500;
type AddressSource = () => string | URL;
interface AddressOptions {
  config: Config;
  report: (message: string, error?: Error) => void;
  signal: AbortSignal;
}

/** The address that Pendo reports, after every change that the page asks for. */
export const createAddress = ({ config, report, signal }: AddressOptions) => {
  let custom: AddressSource | undefined;
  let transforms: UrlTransform[] = [];
  let internal: UrlTransform[] = [];
  let attributes: UrlTransform[] = [];
  const watchers = new Set<() => void>();
  let polling: (() => void) | undefined;
  const notify = () => {
    for (const watcher of watchers) {
      watcher();
    }
  };
  const startPolling = () => {
    polling ??= every(signal, pollDelay, () => {
      if (document.visibilityState !== "hidden") {
        notify();
      }
    });
  };
  const stopPolling = () => {
    if (!custom) {
      polling?.();
      polling = undefined;
    }
  };
  const annotate = (address: string) => {
    if (!config.setting("annotateUrl")) {
      return address;
    }
    try {
      const found = config.callback("annotateUrl")?.();
      // SAFETY: The option returns parameters to add and names to leave out.
      const notes = found as Value;
      if (!isFields(notes) && !Array.isArray(notes)) {
        return address;
      }
      const { exclude, fragment, include } = fieldsOf(notes);
      if (!Array.isArray(exclude) && !include) {
        const { fragment: _, ...parameters } = fieldsOf(notes);
        return addParameters(
          address,
          Array.isArray(notes) ? notes : parameters,
          fragment
        );
      }
      const base = Array.isArray(exclude)
        ? filterQuery(address, exclude.map(String), true)
        : address;
      return addParameters(base, include ?? {}, fragment);
    } catch (error) {
      report(
        "customer-provided `annotateUrl` function threw an exception",
        error instanceof Error ? error : undefined
      );
      return address;
    }
  };
  const customized = () =>
    [
      "annotateUrl",
      "ignoreHashRouting",
      "queryStringWhitelist",
      "sanitizeUrl",
      "xhrWhitelist",
    ].some((name) => config.flag(name));
  const browserAddress = () => {
    if (!customized()) {
      return location.href;
    }
    return config.setting("ignoreHashRouting") === true
      ? location.href.replace(/#.*$/u, "")
      : location.href;
  };
  /** The address without a hash route, when the page ignores those. */
  const current = () => {
    try {
      const source = custom?.();
      if (!source && customized()) {
        return annotate(browserAddress());
      }
      return applyTransforms(new URL(source ?? location.href), [
        ...transforms,
        ...internal,
      ]).href;
    } catch (error) {
      report(
        "The address could not be customized",
        error instanceof Error ? error : undefined
      );
      return location.href;
    }
  };
  const sanitize = (address: string) => {
    // SAFETY: The option returns the address that it cleaned.
    const cleaned = config.callback("sanitizeUrl")?.(address) as
      | string
      | undefined;
    return cleaned ?? address;
  };
  const allowedNames = () => {
    const names = config.callback("queryStringWhitelist")?.();
    // SAFETY: The option returns a list of parameter names, or is that list.
    const found = (names ?? config.value("queryStringWhitelist")) as Value;
    return Array.isArray(found) ? found.map(String) : undefined;
  };
  const externalize = (
    address = current(),
    query?: string,
    allowed = allowedNames()
  ) => sanitize(filterQuery(address, allowed, false, query));
  return {
    addInternal(added: UrlTransform[]) {
      internal.push(...added);
      startPolling();
      return () => {
        internal = internal.filter((item) => !added.includes(item));
        stopPolling();
      };
    },
    addTransforms(added: UrlTransform[]) {
      for (const transform of added.map((item) => checkTransform(item))) {
        const names = targetsOf(transform);
        if (names.some((name) => ["all", "both", "location"].includes(name))) {
          transforms.push(transform);
        }
        if (names.some((name) => ["all", "attribute", "both"].includes(name))) {
          attributes.push(transform);
        }
      }
      notify();
    },
    /** Change an address in an attribute the way the page asks for. */
    attribute(address: string) {
      const parsed =
        attributes.length > 0 ? URL.parse(address, location.href) : null;
      return parsed ? applyTransforms(parsed, attributes).href : address;
    },
    clearTransforms() {
      transforms = [];
      attributes = [];
      notify();
    },
    configure({ setUrl, transforms: added = [] }: LocationOptions) {
      for (const transform of added) {
        checkTransform(transform);
      }
      transforms = [];
      attributes = [];
      custom = undefined;
      this.addTransforms(added);
      if (setUrl) {
        this.setUrl(setUrl);
      }
    },
    current,
    customized,
    externalize,
    /** The address with its parameters in order. Guide rules are matched against it. */
    normalized() {
      const address = externalize();
      const parsed = URL.parse(address);
      if (!parsed) {
        return address;
      }
      parsed.search = parsed.search.slice(1).split("&").toSorted().join("&");
      return parsed.href;
    },
    sanitize,
    setUrl(source: string | URL | AddressSource) {
      custom = isCallable(source) ? source : () => new URL(source);
      startPolling();
      notify();
    },
    useBrowserUrl() {
      custom = undefined;
      stopPolling();
      notify();
    },
    /** Call a listener whenever the address may have changed. */
    watch(listener: () => void) {
      if (signal.aborted) {
        return;
      }
      let last = current();
      const check = () => {
        const address = current();
        if (last !== address) {
          last = address;
          listener();
        }
      };
      if (config.flag("location.pushState")) {
        const stop = observeHistory(history, () => later(signal, 0, check));
        signal.addEventListener("abort", stop, { once: true });
        addEventListener("popstate", check, { signal });
        addEventListener("hashchange", check, { signal });
      } else {
        addEventListener("hashchange", check, { signal });
        every(signal, pollDelay, check);
      }
      watchers.add(check);
      signal.addEventListener("abort", () => watchers.delete(check), {
        once: true,
      });
    },
  };
};
export type Address = ReturnType<typeof createAddress>;
