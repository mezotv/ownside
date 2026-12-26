import type { Store } from "./store.js";

const enabledName = "log-enabled";
const contextsName = "active-contexts";
const mostMessages = 100;
const longestMessage = 1000;
const place = { localOnly: true, plain: true };
const usualPrefix = "[Pendo Web SDK] ";

const write = (given: string, prefix = usualPrefix) => {
  // Page code can log anything.
  const message = String(given);
  const start = Math.max(0, message.length - longestMessage);
  console.log(`${prefix}${start > 0 ? "..." : ""}${message.slice(start)}`);
};
const toList = (contexts?: string | string[]) =>
  [contexts ?? []].flat().filter(Boolean);
const intersects = (first: string[], second: string[]) =>
  first.some((item) => second.includes(item));

/** `pendo.log` and what the page can do with its messages. */
export const createPageLog = (store: () => Store | undefined) => {
  const history: { contexts: string[]; message: string }[] = [];
  const isEnabled = () => store()?.read(enabledName, place) === "true";
  const activeContexts = () =>
    (store()?.read(contextsName, place) ?? "").split(",").filter(Boolean);
  const log = (message: string, contexts?: string | string[]) => {
    const own = toList(contexts);
    const active = activeContexts();
    if (active.length > 0 ? intersects(active, own) : isEnabled()) {
      write(message);
    }
    history.push({ contexts: own, message });
    if (history.length > mostMessages) {
      history.shift();
    }
  };
  return {
    disableLogging() {
      if (!isEnabled()) {
        return "logging already disabled";
      }
      store()?.write(enabledName, "false", place);
      return "logging disabled";
    },
    enableLogging() {
      if (isEnabled()) {
        return "logging already enabled";
      }
      store()?.write(enabledName, "true", place);
      return "logging enabled";
    },
    getLoggedContexts: () => [
      ...new Set(history.flatMap(({ contexts }) => contexts)),
    ],
    log,
    setActiveContexts(contexts?: string | string[]) {
      store()?.write(contextsName, toList(contexts).join(","), place);
    },
    showLogHistory(contexts?: string | string[]) {
      const wanted = toList(contexts);
      for (const item of history) {
        if (wanted.length === 0 || intersects(wanted, item.contexts)) {
          write(item.message, "[Pendo-History] ");
        }
      }
    },
  };
};
export type PageLog = ReturnType<typeof createPageLog>;
