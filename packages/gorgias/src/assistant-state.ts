import { compact, fieldsOf, isFields, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { App } from "./app.js";
import { keys } from "./storage.js";

/** A stored exchange is ignored once the conversation is older than this. */
export const conversationTime = 72 * 60 * 60_000;

const ongoing = "ongoingAiAgentConversation";
const online = ["activated", "handover", "online"];
/** Where the original stands in its state machine at each point of an exchange. */
const places = {
  answered: ["activated", ongoing, `${ongoing}_waitingResponse`],
  asksEmail: ["activated", "handover", "offline", "emailCapture"],
  asksEmailOnline: [
    ...online,
    "emailCapture",
    "requiredEmailCapture",
    "waitEmail",
  ],
  asksHelpful: ["activated", "authentication", "wasItHelpfulSurvey"],
  asksSignIn: ["activated", "authentication", "continueToSignInSurvey"],
  asksWait: [
    ...online,
    "dynamicWaitTimeFlow",
    "longWaitTime",
    "longHandoverSurvey",
  ],
  closed: ["activated", "closedSuccess", "closedSuccess_message"],
  closedSilently: ["activated", "closeSilent"],
  closing: ["activated", "closedSuccess", "closedSuccess_typingMessage"],
  emailAsked: ["activated", "handover", "emailChannel", "emailCapture"],
  emailDone: ["activated", "handover", "emailChannel", "awaitingReset"],
  fallback: ["activated", "handover", "fallback"],
  handedOver: ["activated", "handover", "handoverSuccess"],
  idle: ["activated", "idle"],
  off: ["deactivated"],
  waiting: ["activated", ongoing, `${ongoing}_waitingAiAgentResponse`],
} as const;
export type Place = keyof typeof places;

/** Turn a path into the nested form, in which the last name is a text. */
const nest = ([first = "", ...rest]: readonly string[]): Value =>
  rest.length === 0 ? first : { [first]: nest(rest) };
const pathOf = (value: Value): string[] => {
  const name = textOf(value);
  if (name !== undefined) {
    return [name];
  }
  const [entry] = Object.entries(fieldsOf(value));
  return entry ? [entry[0], ...pathOf(entry[1])] : [];
};
/** The point that belongs to a path, or the nearest one from which to continue. */
const placeOf = (path: readonly string[]): Place | undefined => {
  const isPlace = (name: string): name is Place => name in places;
  const joined = path.join(".");
  const exact = Object.entries(places).find(
    ([, names]) => names.join(".") === joined
  )?.[0];
  if (exact !== undefined && isPlace(exact)) {
    return exact;
  }
  const [, area, channel] = path;
  switch (area) {
    case ongoing: {
      return "waiting";
    }
    case "handover": {
      if (channel === "emailChannel") {
        return "emailDone";
      }
      return joined.includes("requiredEmailCapture")
        ? "asksEmailOnline"
        : "handedOver";
    }
    default: {
      return undefined;
    }
  }
};

export interface Shopper {
  created?: string | undefined;
  id?: string | undefined;
  text?: string | undefined;
}

/**
 * Keep the point of an exchange under the name and in the form of the original, so a
 * running exchange survives a change between the two in either direction.
 */
export const createAssistantState = (current: () => App) => ({
  forget() {
    const { storage } = current();
    storage.remove(keys.assistantPhase);
    storage.remove(keys.assistantOutcome);
    storage.remove(keys.assistantState);
  },
  noteOutcome(outcome: string) {
    current().storage.set(
      keys.assistantOutcome,
      JSON.stringify({ outcome, timestamp: Date.now() })
    );
  },
  notePhase(phase: string) {
    current().storage.set(keys.assistantPhase, phase);
  },
  get phase() {
    return current().storage.get(keys.assistantPhase) ?? "";
  },
  read(): { place: Place; shopper: Shopper } | undefined {
    const { storage } = current();
    const stored = storage.getValue(keys.assistantState);
    const time = Date.parse(
      storage.get(keys.lastMessage) ?? storage.get(keys.lastPending) ?? ""
    );
    if (!isFields(stored) || Date.now() - time > conversationTime) {
      return undefined;
    }
    const place = placeOf(pathOf(stored.value));
    const context = fieldsOf(stored.context);
    return (
      place && {
        place,
        shopper: {
          created: textOf(context.lastShopperMessageCreatedAt),
          id: textOf(context.lastProcessedMessageId),
          text: textOf(context.lastShopperMessage),
        },
      }
    );
  },
  write(place: Place, shopper: Shopper, isInputDisabled: boolean) {
    const { account, availability, email, session, storage } = current();
    const { autoResponder, emailCapture, emailEnforcement } =
      account.preferences;
    const context: Fields = compact({
      aiAgentEnabled: place !== "off",
      autoResponderConfig: {
        isEnabled: autoResponder.enabled,
        replyType: autoResponder.reply,
      },
      backendTimeoutEnabled: account.flag("chat-ai-agent-timeout-backend"),
      capturedEmail: account.flag("chat-shopper-data-backend-storage")
        ? undefined
        : email,
      chatTitle: account.name,
      conversationId: session.conversation || undefined,
      emailCaptureEnabled: emailCapture,
      emailCaptureEnforcement: emailEnforcement,
      isChatOnline: availability.online,
      isConnected: session.connected,
      isInputDisabled,
      lastProcessedMessageId: shopper.id,
      lastShopperMessageCreatedAt: shopper.created,
      shouldHandoverToEmail: account.flag(
        "ai-agent-on-chat-handover-to-email-with-conversation-reset"
      ),
      statesHistory: [],
      timeoutEnabled: account.flag("chat-ai-agent-timeout"),
    });
    storage.setValue(keys.assistantState, {
      children: {},
      context: {
        ...context,
        lastShopperMessage: shopper.text ?? null,
        waitTime: null,
      },
      historyValue: {},
      status: "active",
      value: nest(places[place]),
    });
  },
});
