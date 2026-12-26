import { memberOf } from "@ownside/core/forms";

import { updateTags } from "./pages.js";
import type { EventDefinition } from "./project.js";
import type { Runtime } from "./runtime.js";
import { trackClick } from "./tracking.js";

const selectorOf = ({ config, eventFilter }: EventDefinition) =>
  config?.selector || eventFilter?.selector || "";
const nodeOf = (target: EventTarget | null) =>
  target instanceof Node ? target : null;

const isMatch = (
  runtime: Runtime,
  target: EventTarget | null,
  event: EventDefinition
) => {
  const selector = selectorOf(event);
  const node = nodeOf(target);
  const element = node instanceof Element ? node : node?.parentElement;
  try {
    return Boolean(
      element && memberOf(element, "closest").call(element, selector)
    );
  } catch (error) {
    const failure = new Error("Unable to evaluate match for element");
    failure.name = "ClickDelegateError";
    runtime.events.fail(failure, {
      errorMessage: String(error),
      eventId: event.id,
      selector,
    });
    return false;
  }
};

/** Report clicks on the elements that the events of active pages select. */
export const observeClickEvents = (runtime: Runtime) => {
  document.addEventListener(
    "click",
    ({ target }) => {
      for (const event of runtime.clicks) {
        if (isMatch(runtime, target, event)) {
          updateTags(runtime);
          trackClick(runtime, event);
        }
      }
    },
    { capture: true, signal: runtime.signal }
  );
};
