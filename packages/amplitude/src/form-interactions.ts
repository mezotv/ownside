import { memberOf } from "@ownside/core/forms";
import type { Fields } from "@ownside/core/values";

import { watchElements } from "./dom-watch.js";
import { attributeOf } from "./dom.js";
import type { Logger } from "./logger.js";
import type { FormOptions } from "./options.js";
import type { EventPlugin } from "./plugin.js";
import { labeled, named } from "./properties.js";

/** A field named "id" or "name" hides the property of the form. */
const own = (value: string | Element) =>
  value instanceof Element ? undefined : value;

const destination = (form: HTMLFormElement) => {
  const action = attributeOf(form, "action");
  try {
    return new URL(encodeURI(action ?? ""), location.href).href;
  } catch {
    return action;
  }
};
const describe = (form: HTMLFormElement): Fields =>
  labeled({
    "Form Destination": destination(form),
    "Form ID": own(form.id),
    "Form Name": own(form.name),
  });
const isAccepted = (
  event: SubmitEvent,
  logger: Logger,
  { shouldTrackSubmit }: FormOptions
) => {
  try {
    return shouldTrackSubmit?.(event) ?? true;
  } catch {
    logger.warn(
      "shouldTrackSubmit callback threw an error, proceeding with tracking."
    );
    return true;
  }
};

/** Reports the first change and the submission of each form. Field values are not read. */
export const formsPlugin = (options: FormOptions = {}): EventPlugin => {
  let controller = new AbortController();
  return {
    name: "@amplitude/plugin-form-interaction-tracking-browser",
    setup({ loggerProvider }, client) {
      controller = new AbortController();
      const { signal } = controller;
      const known = new WeakSet<HTMLFormElement>();
      watchElements("form", signal, (form) => {
        if (known.has(form)) {
          return;
        }
        known.add(form);
        let isStarted = false;
        const start = () => {
          if (!isStarted) {
            client.track(named("Form Started"), describe(form));
          }
          isStarted = true;
        };
        const listen = memberOf(form, "addEventListener").bind(form);
        listen("change", start, { signal });
        listen(
          "submit",
          (event) => {
            start();
            if (isAccepted(event, loggerProvider, options)) {
              client.track(named("Form Submitted"), describe(form));
              isStarted = false;
            }
          },
          { signal }
        );
      });
    },
    teardown: () => controller.abort(),
  };
};
