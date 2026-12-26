import { randomText } from "./random.js";
import type { TabStore } from "./store.js";

const idLength = 16;
/** Name this tab and this document, so that the server can tell windows apart. */
export const createFrameId = () => randomText(idLength);
export const createTracer = (store: TabStore, frameId: string) => {
  let parentTabId: string | null | undefined;
  let tabId: string | null | undefined;
  const tab = () => {
    tabId ??= store.read("pendo_tabId");
    if (!tabId) {
      tabId = randomText(idLength);
      store.write("pendo_tabId", tabId);
    }
    return tabId;
  };
  return {
    /** Another tab was opened as a copy of this one and shares its storage. */
    becomeCopy() {
      parentTabId = tab();
      store.clear();
      store.write("pendo_parentTabId", parentTabId);
      tabId = randomText(idLength);
      store.write("pendo_tabId", tabId);
    },
    frameId: () => frameId,
    ids() {
      parentTabId ??= store.read("pendo_parentTabId");
      return { frameId, parentTabId, tabId: tab() };
    },
    tabId: tab,
  };
};
export type Tracer = ReturnType<typeof createTracer>;
