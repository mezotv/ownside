import { readCookie } from "@ownside/core/cookies";
import type { Fields } from "@ownside/core/values";

import type { AnalyticsEntry } from "./analytics-queue.js";
import { pushEach } from "./queues.js";

/** What forms may know about their visitor, which consent for analytics decides. */
export interface FormVisitor {
  facts: () => Fields;
  isAllowed: () => boolean;
  /** Hear about new facts until the signal aborts. */
  onChange: (listener: () => void, signal: AbortSignal) => void;
  /** Pass a command to the tracker. */
  track: (command: AnalyticsEntry) => void;
}
interface VisitorHost {
  facts: () => Fields;
  queue: AnalyticsEntry[];
}

export const createFormVisitor = ({ facts, queue }: VisitorHost) => {
  let known: Fields = {};
  let isAllowed = false;
  const listeners = new Set<() => void>();
  const tellAll = () => {
    const all = [...listeners];
    for (const listener of all) {
      listener();
    }
  };
  const learn = (more: Fields) => {
    if (isAllowed) {
      known = { ...known, ...more };
      tellAll();
    }
  };
  const visitor: FormVisitor = {
    facts: () => known,
    isAllowed: () => isAllowed,
    onChange(listener, signal) {
      listeners.add(listener);
      signal.addEventListener("abort", () => listeners.delete(listener), {
        once: true,
      });
    },
    track(command) {
      if (isAllowed) {
        queue.push(command);
      }
    },
  };
  return {
    allow(allowed: boolean) {
      if (allowed === isAllowed) {
        return;
      }
      isAllowed = allowed;
      known = {};
      if (allowed) {
        learn({
          __hsfp: readCookie("__hsfp"),
          __hssc: readCookie("__hssc"),
          __hstc: readCookie("__hstc"),
          hutk: readCookie("hubspotutk"),
        });
        pushEach(queue, [
          // The tracker knows the visitor by the time that it runs this.
          () => {
            const {
              canonicalUrl,
              contentType,
              hutk,
              pageId,
              path,
              referrerPath,
            } = facts();
            learn(
              Object.fromEntries(
                Object.entries({
                  canonicalUrl,
                  contentType,
                  hutk,
                  pageId,
                  path,
                  referrerPath,
                }).filter(([, value]) => value)
              )
            );
          },
          [
            "addIdentityListener",
            (hstc, hssc, hsfp) =>
              learn({ __hsfp: hsfp, __hssc: hssc, __hstc: hstc }),
          ],
        ]);
      } else {
        // Forms that stay must not keep the visitor in their hidden fields.
        tellAll();
      }
    },
    visitor,
  };
};
