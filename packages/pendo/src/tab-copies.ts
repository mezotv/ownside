import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { fieldsOf } from "@ownside/core/values";

import type { Context } from "./context.js";
import { second } from "./numbers.js";

const name = "pendo_cd";
const patience = 10 * second;

/**
 * A copied tab starts with the storage of its original. Both notice it over a channel,
 * and the copy takes an ID of its own.
 */
export const watchTabCopies = ({
  apiKey,
  hub,
  signal,
  tabStore,
  tracer,
}: Context) => {
  if (!("BroadcastChannel" in window)) {
    return;
  }
  // One mark for each visit of a page, also when Pendo starts again.
  const id = tracer.frameId();
  let tabId = tracer.tabId();
  let stopTimer: (() => void) | undefined;
  const channel = new BroadcastChannel(`pendo-clone-detection-${apiKey}`);
  const forgetSoon = () => {
    stopTimer?.();
    stopTimer = later(signal, patience, () => {
      tabStore.remove(name);
      stopTimer = undefined;
    });
  };
  channel.addEventListener("message", (event) => {
    // SAFETY: The channel carries records, and every field is compared before use.
    const message = fieldsOf(event.data as Fields);
    const other = String(message.id);
    if (message.tabId !== tabId) {
      return;
    }
    if (message.type === "pendo-clone-test" && other !== id) {
      forgetSoon();
      // A page that this tab showed before is known here and is not a copy.
      if (!tabStore.read(name)?.includes(other)) {
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- A channel only reaches this origin.
        channel.postMessage({ id: other, tabId, type: "pendo-change-tab-id" });
      }
    } else if (message.type === "pendo-change-tab-id" && other === id) {
      tracer.becomeCopy();
      tabId = tracer.tabId();
      hub.trigger("tabChanged", null);
    }
  });
  signal.addEventListener("abort", () => channel.close(), { once: true });
  const known = tabStore.read(name) ?? "";
  tabStore.write(name, known.includes(id) ? known : `${known}-${id}`);
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- A channel only reaches this origin.
  channel.postMessage({ id, tabId, type: "pendo-clone-test" });
  forgetSoon();
};
