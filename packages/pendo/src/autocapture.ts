import { memberOf } from "@ownside/core/forms";

import type { Context } from "./context.js";
import { errorOf } from "./context.js";
import type { ElementFacts } from "./element-facts.js";
import { createElementFacts, targetOf } from "./element-facts.js";
import type { Frustration } from "./frustration.js";
import { interceptEvents } from "./intercepted-events.js";
import { second } from "./numbers.js";
import { watchPresses } from "./presses.js";
import { createTextRules } from "./text-rules.js";

/** False captures nothing, true the whole page, and a selector parts of it. */
export type AutocaptureScope = boolean | string;

const changeRest = 5 * second;
const buttons = ["", "left", "right", "middle"];
const keys = ["altKey", "ctrlKey", "metaKey", "shiftKey"] as const;
const captured = ["click", "focus", "submit"];

const flagsOf = (event: Event) => {
  const pressed =
    event instanceof MouseEvent ? buttons[event.which || event.button] : "";
  return [
    ...(event instanceof MouseEvent ? [pressed ?? null] : []),
    ...keys.filter((key) => event instanceof MouseEvent && event[key]),
  ];
};
export interface Autocapture {
  facts: ElementFacts;
}
/** Report clicks, focus, submits and changes with the elements they belong to. */
export const startAutocapture = (
  context: Context,
  scope: AutocaptureScope,
  frustration: Frustration
): Autocapture => {
  const { config, consent, events, hub, report, signal } = context;
  const facts = createElementFacts({
    address: context.address,
    config,
    rules: createTextRules(config, consent),
  });
  const counted = new WeakSet<Event>();
  const isInScope = (node: Node) => {
    if (scope === true || scope === false) {
      return scope;
    }
    const element = node instanceof Element ? node : node.parentElement;
    return (
      element !== null &&
      memberOf(element, "closest").call(element, scope) !== null
    );
  };
  const collect = (
    event: Event,
    { from, stopped }: { from?: string; stopped?: boolean } = {}
  ) => {
    if (signal.aborted || counted.has(event)) {
      return;
    }
    counted.add(event);
    const target = targetOf(event);
    if (!target || !isInScope(target)) {
      return;
    }
    try {
      const described = facts.describe(target);
      if (!described) {
        return;
      }
      if (event.type === "click" || from) {
        described.flags = flagsOf(event);
      }
      if (stopped) {
        described.stopped = true;
      }
      if (from) {
        described.from = from;
      }
      events.collect(
        from ? "click" : event.type,
        { target: described },
        { event }
      );
      hub.trigger("appUsage", { event, target: described });
    } catch (error) {
      report("Pendo could not read an event", errorOf(error));
    }
  };
  if (scope === false) {
    return { facts };
  }
  frustration.watchPage();
  const options = { capture: true, signal };
  const presses = watchPresses(context, (event, from) =>
    collect(event, { from })
  );
  for (const name of captured) {
    document.addEventListener(
      name,
      (event) => {
        if (!presses.replaces(event)) {
          collect(event);
        }
      },
      options
    );
  }
  let lastChange = -Infinity;
  document.addEventListener(
    "change",
    (event) => {
      const now = Date.now();
      if (now - lastChange >= changeRest) {
        collect(event);
      }
      lastChange = now;
    },
    options
  );
  interceptEvents(context, {
    onPrevented: (event) => collect(event, { from: event.type }),
    onStopped: (event) => collect(event, { stopped: true }),
    stopped: new Set([...captured, "change"]),
  });
  return { facts };
};
