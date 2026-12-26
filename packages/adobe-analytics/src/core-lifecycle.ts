import type { Items } from "./items.js";
import type { Page } from "./page.js";
import type { Satellite, Trigger } from "./satellite-types.js";

type Stage = "bottom" | "loaded" | "ready";
const order: Stage[] = ["bottom", "ready", "loaded"];

/** Run rules at the stages of a page load. A late stage also runs the earlier ones. */
export const createLifecycle = (
  { host, later, signal }: Page,
  satellite: Satellite
) => {
  const waiting = new Map<Stage, Trigger[]>(order.map((stage) => [stage, []]));
  const describe = (stage: Stage, event: Event | undefined): Items | null => {
    if (stage === "bottom") {
      return null;
    }
    const target = stage === "ready" ? document : host;
    return { element: target, nativeEvent: event, target };
  };
  const reach = (stage: Stage, event?: Event) => {
    for (const passed of order.slice(0, order.indexOf(stage) + 1)) {
      const triggers = waiting.get(passed) ?? [];
      waiting.set(passed, []);
      for (const trigger of triggers) {
        trigger(describe(passed, event));
      }
    }
  };
  satellite.pageBottom = () => reach("bottom");
  document.addEventListener(
    "DOMContentLoaded",
    (event) => reach("ready", event),
    {
      capture: true,
      signal,
    }
  );
  host.addEventListener("load", (event) => reach("loaded", event), {
    capture: true,
    signal,
  });
  later(0, () => {
    if (document.readyState !== "loading") {
      reach(document.readyState === "complete" ? "loaded" : "ready");
    }
  });
  return {
    at: (stage: Stage, trigger: Trigger) => waiting.get(stage)?.push(trigger),
  };
};
