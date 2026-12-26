import { observeRoutes } from "@ownside/core/page";
import { readStorage, writeStorage } from "@ownside/core/storage";
import { parseFields, textOf } from "@ownside/core/values";

import { readable } from "./environment.js";
import { SpecialEventType } from "./events.js";
import type { EventPlugin } from "./plugin.js";
import { labeled, pageProperties } from "./properties.js";

export const pageUrlKey = "AMP_URL_INFO";
const excluded = new Set<string>(Object.values(SpecialEventType));

const read = () => {
  const stored = parseFields(readStorage("sessionStorage", pageUrlKey));
  return {
    current: textOf(stored?.AMP_CURRENT_PAGE) ?? "",
    previous: textOf(stored?.AMP_PREVIOUS_PAGE) ?? "",
  };
};
const write = (current: string, previous: string) => {
  const entry = { AMP_CURRENT_PAGE: current, AMP_PREVIOUS_PAGE: previous };
  writeStorage("sessionStorage", pageUrlKey, JSON.stringify(entry));
};
const hostOf = (address: string) => {
  try {
    return new URL(readable(address)).hostname;
  } catch {
    return "";
  }
};
const typeOf = (previous: string) => {
  const host = previous && hostOf(previous);
  if (!host) {
    return "direct";
  }
  return host === location.hostname ? "internal" : "external";
};
/** Several navigations in one task count as one, so the page before them stays the previous one. */
const advance = async (signal: AbortSignal) => {
  const { current, previous } = read();
  await Promise.resolve();
  if (signal.aborted) {
    return;
  }
  const address = readable(location.href);
  write(address, address === current ? previous : current || document.referrer);
};

/** Adds the current and the previous page to every event. */
export const pageUrlsPlugin = (): EventPlugin => {
  let controller = new AbortController();
  return {
    execute(event) {
      if (excluded.has(event.event_type)) {
        return event;
      }
      const { previous } = read();
      const properties = event.event_properties ?? {};
      const known = Object.fromEntries(
        Object.entries(properties).filter(([, value]) => value !== undefined)
      );
      return {
        ...event,
        event_properties: {
          ...pageProperties(),
          ...known,
          ...labeled({
            "Previous Page Location": previous,
            "Previous Page Type": typeOf(previous),
          }),
        },
      };
    },
    name: "@amplitude/plugin-page-url-enrichment-browser",
    async setup({ signal }) {
      const { referrer } = document;
      const host = referrer && hostOf(referrer);
      const address = readable(location.href);
      if (host && host !== location.hostname && read().current !== address) {
        write(address, referrer);
      } else {
        await advance(signal);
      }
      controller = new AbortController();
      observeRoutes(controller.signal, ["push", "replace", "pop"], () =>
        advance(signal)
      );
    },
    teardown() {
      controller.abort();
      // Withdrawal has already deleted the entry.
      if (readStorage("sessionStorage", pageUrlKey) !== null) {
        writeStorage("sessionStorage", pageUrlKey, "{}");
      }
    },
  };
};
