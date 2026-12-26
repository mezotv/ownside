import { isCallable } from "@ownside/core/callable";
import { later } from "@ownside/core/client";
import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { partsOf, secondsOf } from "./data.js";
import type { Services } from "./services.js";

const freshness = 30_000;
const scriptDelay = 100;

/** Receives a conversation that a bot hands over to the page. */
export type HandoffHandler = (handoff: Fields) => void;
interface PageSettings {
  handoff_with_javascript?: HandoffHandler;
}

/** An address that the workspace may send the visitor to. */
const destination = (address: string | undefined) => {
  if (!address || !URL.canParse(address)) {
    return;
  }
  const url = new URL(address);
  return url.protocol === "https:" && !url.username && !url.password
    ? url.href
    : undefined;
};

/** A bot asks the page to open another address. */
export const followAction = (
  { data, session }: Pick<Services, "data" | "session">,
  event: Fields
) => {
  const target = textOf(event.targetSessionId);
  const url = destination(textOf(fieldsOf(event.arguments).url));
  if (
    data.features.client_side_actions === true &&
    event.functionName === "intercom:navigateToUrl" &&
    (!target || target === session.id) &&
    url &&
    url !== window.location.href
  ) {
    window.location.assign(url);
  }
};

/** Pass a conversation to another support tool when the bot just decided so. */
export const createHandoff =
  ({ session, signal }: Services, hide: () => void) =>
  (conversation: Fields) => {
    const part = partsOf(conversation).at(-1) ?? {};
    const time = secondsOf(part.created_at) ?? 0;
    if (
      part.part_type !== "generic_handoff" ||
      fieldsOf(part.author).is_bot !== true ||
      Date.now() - time > freshness
    ) {
      return;
    }
    const event = fieldsOf(part.event_data);
    if (event.handoffType === "url") {
      const url = destination(textOf(event.handoffUrl));
      if (url) {
        window.location.assign(url);
      }
      return;
    }
    // oxlint-disable-next-line prefer-object-spread -- The settings of the page can hold functions, which `Fields` does not describe.
    const { handoff_with_javascript: handler } = Object.assign<
      PageSettings,
      Fields
    >({}, session.state.settings);
    if (event.handoffType !== "javascript" || !isCallable(handler)) {
      return;
    }
    hide();
    later(signal, scriptDelay, () => {
      try {
        // oxlint-disable-next-line sort-keys -- The page receives the fields in this order.
        handler({
          transcript: event.transcript,
          conversationId: event.conversationId,
        });
      } catch (error) {
        globalThis.reportError?.(error);
      }
    });
  };
