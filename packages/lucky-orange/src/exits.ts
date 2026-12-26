import { fieldsOf, numberOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Context } from "./context.js";
import type { Events } from "./events.js";
import type { Recorder } from "./recorder.js";
import type { Session } from "./session.js";

export interface ExitParts {
  events: Events;
  recorder: Recorder | undefined;
  session: Session;
}

/** Report how far a visitor came when the page goes into the background. */
export const watchExits = (
  { queue, settings, signal }: Context,
  { events, recorder, session }: ExitParts
) => {
  const hasInsights = Boolean(
    fieldsOf(settings.get("features"))["insights.core"]
  );
  const onExit = () => {
    // The browser may stop the page before the socket has sent what is waiting.
    queue.beacon();
    const depth = recorder?.getScrollDepth();
    const top = numberOf(depth?.scrollTop) ?? 0;
    const meta: Fields = { pagesPerSession: session.get("pageOrder") };
    if (depth && top > (numberOf(depth.threshold) ?? 0)) {
      meta.scrollDepth = depth;
    }
    events.track("Page Exited", meta);
    if (depth) {
      recorder?.setScrollDepth({ ...depth, threshold: top });
    }
    // Without an open socket, the exit itself needs the browser too.
    queue.beacon();
  };
  const reportForms = () => {
    for (const form of recorder?.getFormInteractions() ?? []) {
      if (!form.submitted) {
        events.signal("Form Abandoned", {
          f: form.f,
          formName: form.formName,
          url: form.url,
        });
      }
    }
  };
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "hidden") {
        onExit();
      }
      if (hasInsights) {
        reportForms();
      }
    },
    { signal }
  );
};
