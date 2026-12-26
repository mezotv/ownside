import { later } from "@ownside/core/client";
import { fieldsOf, numberOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Context } from "../context.js";
import type { People } from "./people.js";

const defaultTimeout = 45_000;

export type FormKind = "away" | "introduction";
export interface AwayParts {
  onChange: () => void;
  people: People;
}

/** Decide when a form replaces the conversation. */
export const createAway = (
  { settings, signal }: Context,
  { onChange, people }: AwayParts
) => {
  const messaging = settings.record("site.chat.messaging");
  const awayMessage = fieldsOf(messaging.awayMessage);
  const introduction = fieldsOf(messaging.introduction);
  let kind: FormKind = "away";
  let isShown = false;
  let isBackOnline = false;
  let status = "";
  let stopTimer: (() => void) | undefined;
  let wasAway = false;
  let wasReady = false;

  const canLeaveNote = () =>
    awayMessage.deliveryMode === "external" && people.available().length === 0;
  const canQualify = () =>
    introduction.active === true &&
    fieldsOf(introduction.preQualification).active === true &&
    people.available().length > 0;
  const show = (next?: FormKind, isOnline = false) => {
    kind = next ?? kind;
    isShown = next !== undefined;
    isBackOnline = isOnline;
    onChange();
  };
  const wait = () => {
    show();
    stopTimer = later(
      signal,
      numberOf(awayMessage.showAfterUnacceptedTimeout) ?? defaultTimeout,
      () => show("away")
    );
  };
  const decide = (next: string, previous?: string) => {
    if (next === "new" && canLeaveNote()) {
      show("away");
    } else if (next === "unaccepted" && previous === "new") {
      wait();
    } else if (next === "new" && canQualify()) {
      show("introduction", true);
    } else if (next === "unaccepted" && stopTimer) {
      show(kind, isBackOnline);
    } else {
      if (previous === "unaccepted") {
        stopTimer?.();
        stopTimer = undefined;
      }
      show();
    }
  };
  return {
    /** The form to show instead of the conversation. */
    get form():
      | { isBackOnline: boolean; kind: FormKind; texts: Fields }
      | undefined {
      return isShown
        ? {
            isBackOnline,
            kind,
            texts: kind === "away" ? awayMessage : introduction,
          }
        : undefined;
    },
    /** The window has opened. */
    reopen: () => decide(status),
    /** Look at the operators and at the status of the open conversation. */
    update(next: string) {
      const isAway = canLeaveNote();
      const isReady = canQualify();
      const isOnline = people.available().length > 0;
      if (next !== status) {
        const previous = status;
        status = next;
        decide(next, previous);
      } else if (isAway !== wasAway) {
        isBackOnline = !isAway && isOnline;
        onChange();
      } else if (isReady !== wasReady) {
        isBackOnline = isReady && isOnline;
        onChange();
      }
      wasAway = isAway;
      wasReady = isReady;
    },
  };
};
export type Away = ReturnType<typeof createAway>;
