import { isCallable } from "@ownside/core/callable";
import {
  fieldsOf,
  isFields,
  isPresent,
  listOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { wrapMethod } from "@ownside/replay/patch";

import type { IntegrationContext } from "./context.js";

const category = "Lucky Orange";
const namespace = "google-analytics";

type Command = (...command: Value[]) => void;
interface Queue {
  push: (...commands: Value[][]) => void;
}
interface Globals extends Window {
  _gaq?: Queue;
  ga?: Command;
  gtag?: Command;
}

/** The action of a Universal Analytics event that Lucky Orange did not send. */
const actionOf = ([name, first, second, action]: readonly Value[]) => {
  if (name !== "send") {
    return;
  }
  if (first === "event" && second !== category) {
    return action;
  }
  return isFields(first) && first.hitType === "event"
    ? first.eventAction
    : undefined;
};

/** Exchange events with the three generations of Google Analytics. */
export const linkGoogleAnalytics = ({
  about,
  bus,
  events,
  signal,
}: IntegrationContext) => {
  const host: Globals = window;
  const outgoing = fieldsOf(about.sendEvents);
  const names = listOf(outgoing.events);
  const intercepts = Boolean(about.interceptGAEvents);
  const track = (name: Value, meta: Fields = {}) => {
    if (isPresent(name)) {
      events.track(String(name), meta, { namespace });
    }
  };
  const forward = (send: (name: string, meta: Fields) => void) => {
    if (outgoing.active) {
      bus.on("Event Tracked", ({ meta, name }) => {
        if (names.includes(name)) {
          send(name, meta ?? {});
        }
      });
    }
  };
  const onEnd = (restore: () => void) =>
    signal.addEventListener("abort", restore, { once: true });

  if (host.ga && isCallable(host.ga)) {
    if (intercepts) {
      onEnd(
        wrapMethod(host, "ga", (original) =>
          Object.assign((...command: Value[]) => {
            track(actionOf(command));
            original?.(...command);
          }, original)
        )
      );
    }
    forward((name) => host.ga?.("send", "event", category, name));
  }
  const { _gaq: queue } = host;
  if (queue && isCallable(queue.push)) {
    if (intercepts) {
      onEnd(
        wrapMethod(queue, "push", (original) => (...commands) => {
          const [command = []] = commands;
          if (command[0] === "_trackEvent" && command[1] !== category) {
            track(command[2]);
          }
          return original.call(queue, ...commands);
        })
      );
    }
    forward((name) => host._gaq?.push(["_trackEvent", category, name]));
  }
  if (host.gtag && isCallable(host.gtag)) {
    let own: string | undefined;
    if (intercepts) {
      onEnd(
        wrapMethod(host, "gtag", (original) => (...command) => {
          const [name, action, parameters] = command;
          if (name === "event" && textOf(action) !== own) {
            track(action, fieldsOf(parameters));
          }
          own = undefined;
          original?.(...command);
        })
      );
    }
    forward((name, meta) => {
      own = name;
      host.gtag?.("event", name, meta);
    });
  }
};
