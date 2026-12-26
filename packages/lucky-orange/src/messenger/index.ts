import { quietly } from "@ownside/core/async";

import type { Context } from "../context.js";
import { createModel } from "./model.js";
import type { MessengerParts } from "./model.js";
import { startView } from "./view.js";

/** Chat, announcements, surveys and invites of a site. */
export const startMessenger = (context: Context, parts: MessengerParts) => {
  const model = createModel(context, parts);
  const start = async () => {
    await model.start();
    if (!context.signal.aborted) {
      startView(model);
    }
  };
  const ready = quietly(start());
  return {
    close: model.close,
    async open() {
      await ready;
      if (!context.signal.aborted) {
        model.open();
      }
    },
  };
};
export type Messenger = ReturnType<typeof startMessenger>;
