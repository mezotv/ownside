import { later } from "@ownside/core/client";
import { fieldsOf, isPresent, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { App } from "./app.js";
import { conversationTime, createAssistantState } from "./assistant-state.js";
import type { Place, Shopper } from "./assistant-state.js";
import { isAutomated, isSignal, markupContent, metadataOf } from "./content.js";
import type { StoredMessage } from "./content.js";
import { isMobile } from "./features.js";
import type { Leader } from "./leader.js";
import { loadWaitTime } from "./replies.js";
import { keys } from "./storage.js";

const timing = { answer: 55_123, step: 4000, sync: 2000, typing: 2000 };
const longWait = 15;
const bot: Fields = { helpdeskBot: "ai_agent_bot" };

/** Agents take over. The visitor may still have to choose or to give an address. */
const handingOver = new Set<Place>([
  "asksEmail",
  "asksEmailOnline",
  "asksWait",
  "emailAsked",
  "emailDone",
  "fallback",
  "handedOver",
]);
/** What each kind of answer means, in the words of the original. */
const outcomes = new Map([
  ["ai_agent_reset_timeout", "reset_timeout"],
  ["ai_ignore", "handover_silent"],
  ["authentication_survey", "authentication_survey"],
  ["close_ticket", "closed_silent"],
  ["error", "handover_fallback"],
  ["handover_to_agent", "handover"],
  ["intermediate_response", "reset_timeout"],
  ["request_customer_authentication", "authentication"],
  ["wait_for_customer_response", "snooze"],
]);
/** Origins of messages that a guided flow wrote for the visitor. */
const flows = new Set(["flow", "selfServiceFlow"]);

const phases = {
  analyzing: "aiAgentAnalyzing",
  final_resolution: "aiAgentAlmostThere",
  planning: "aiAgentThinking",
  processing: "aiAgentGatheringDetails",
} as const;
/** What the visitor reads one after the other while the service names nothing else. */
const steps = [
  "analyzing",
  "planning",
  "processing",
  "final_resolution",
] as const;
/** What the assistant does, by the sorted names of its tools. */
const reasons = {
  "DISCOUNTS-KNOWLEDGE-PRODUCT_ID": [
    "aiAgentReasoningSearchingProductsAndDiscounts",
    "aiAgentReasoningSearchingProductsAndDiscountsWithPreview",
  ],
  HANDOVER: ["aiAgentReasoningHandover", "aiAgentReasoningHandover"],
  KNOWLEDGE: ["aiAgentReasoningLookingUp", "aiAgentReasoningLookingUp"],
  "KNOWLEDGE-ORDERS": [
    "aiAgentReasoningOrderDetails",
    "aiAgentReasoningOrderDetails",
  ],
  "KNOWLEDGE-PRODUCT_ID": [
    "aiAgentReasoningSearchingProducts",
    "aiAgentReasoningSearchingProductsWithPreview",
  ],
  PRODUCT_DETAILS: [
    "aiAgentReasoningProductDetails",
    "aiAgentReasoningProductDetailsWithPreview",
  ],
} as const;
const isPhase = (value: string): value is keyof typeof phases =>
  value in phases;
const isReason = (value: string): value is keyof typeof reasons =>
  value in reasons;

export interface Choice {
  label: string;
  run: () => void;
  /** What follows once the visitor said this, here or in another tab. */
  follow?: () => void;
}

const outcomeOf = (message: StoredMessage) =>
  textOf(fieldsOf(message.content.helpdeskMetadata).ai_agent_message_type);

/** Follow a conversation with the automated agent until it ends or people take over. */
export const createAssistant = (
  current: () => App,
  { isLeader }: Leader,
  signal: AbortSignal
) => {
  const state = createAssistantState(current);
  let place: Place = "idle";
  let shopper: Shopper = {};
  let activity: string | undefined;
  let choices: Choice[] = [];
  let locked = false;
  let asksEmail: (() => void) | undefined;
  let idToken: string | undefined;
  let cancelTimeout: (() => void) | undefined;
  let cancelStep: (() => void) | undefined;
  /** What to do once the service has the pressed choice. */
  let pressed: { follow?: (() => void) | undefined; id: string } | undefined;

  const changed = () => current().refresh();
  const save = () => state.write(place, shopper, locked);
  const move = (next: Place) => {
    place = next;
    save();
  };
  const setChoices = (next: Choice[], lock = false) => {
    choices = next;
    locked = lock;
    changed();
  };
  /** Say something for the store. Only one open tab does so. */
  const speak = (content: Fields) => {
    if (isLeader()) {
      current().conversation.sendAsAgent(content, bot);
    }
  };
  const sendAsBot = (text: string, metadata: Fields = {}) =>
    speak({ ...markupContent(text), metadata });
  const showStep = (index: number) => {
    cancelStep?.();
    const { account, texts } = current();
    const step = steps[index];
    if (!step) {
      return;
    }
    activity = texts.portal(phases[step]);
    if (!account.flag("chat-reasoning-indicator-revamp-1-AIEXP-9584")) {
      cancelStep = later(signal, timing.step, () => {
        showStep(index + 1);
        changed();
      });
    }
  };
  const stopWaiting = () => {
    cancelStep?.();
    cancelTimeout?.();
    cancelTimeout = undefined;
    activity = undefined;
  };
  /** Appear to type for a moment, then continue. */
  const type = (task: () => void) => {
    const { account, conversation } = current();
    conversation.setTyping(account.name);
    later(signal, timing.typing, () => {
      conversation.setTyping();
      task();
    });
  };

  const startOver = () => {
    const { conversation, session, storage } = current();
    for (const name of [
      keys.accessToken,
      keys.lastMessage,
      keys.lastHuman,
      keys.lastSeen,
      keys.lastPending,
      keys.lastPendingLive,
      keys.lastReceived,
      keys.waitTime,
    ]) {
      storage.remove(name);
    }
    state.forget();
    shopper = {};
    choices = [];
    locked = false;
    move("idle");
    conversation.reset();
    session.reset();
  };
  const askEmail = (then: () => void) => {
    speak({
      fieldCaptureTitle: current().texts.portal("email"),
      fieldCaptureType: "email",
      text: "",
      type: "field-capture-form",
    });
    asksEmail = then;
  };
  /** Later answers go to the given address. */
  const switchToEmail = () =>
    current().session.send("switch-response-channel", { channel: "email" });
  const finish = () => {
    locked = false;
    move("handedOver");
    changed();
  };

  const offerReset = () =>
    setChoices(
      [{ label: current().texts.app("resetConversation"), run: startOver }],
      true
    );
  const confirmEmail = () => {
    switchToEmail();
    type(() => {
      sendAsBot(current().texts.app("aiAgentEmailHandoverConfirmationMessage"));
      move("emailDone");
      offerReset();
    });
  };
  const handOverByEmail = () => {
    locked = true;
    move("emailAsked");
    const { email } = current();
    const confirm = confirmEmail;
    type(() => {
      if (!email) {
        askEmail(confirm);
        return;
      }
      const { reportEmail, texts } = current();
      speak({
        capturedValue: email,
        fieldCaptureTitle: texts.portal("email"),
        fieldCaptureType: "email",
        text: "",
        type: "field-capture-form",
      });
      reportEmail(email);
      confirm();
    });
  };
  const finishByEmail = () => {
    // The original names the address once for the answer and once for the handover.
    const { email, reportEmail } = current();
    if (email) {
      reportEmail(email);
    }
    switchToEmail();
    finish();
  };
  const handOverOffline = () => {
    const { email, reportEmail } = current();
    if (email) {
      reportEmail(email);
      switchToEmail();
      finish();
      return;
    }
    locked = true;
    move("asksEmail");
    type(() => askEmail(finishByEmail));
  };
  const captureEmail = () => {
    const { account, email } = current();
    const { emailCapture, emailEnforcement } = account.preferences;
    if (!emailCapture || email) {
      finish();
      return;
    }
    const required = emailEnforcement.includes("required");
    type(() => {
      speak({ text: "", type: "self-service-email-capture-form" });
      locked = required;
      asksEmail = finish;
      move(required ? "asksEmailOnline" : "handedOver");
      changed();
    });
  };
  /** A choice that is also something the visitor says. */
  const answer = (label: string, follow: () => void): Choice => ({
    follow,
    label,
    run: () =>
      current().conversation.send({ messageSource: "live-chat", text: label }),
  });
  const askAboutWait = () => {
    move("asksWait");
    const { texts } = current();
    setChoices(
      [
        answer(texts.portal("stayInChat"), () => {
          locked = false;
          captureEmail();
        }),
        answer(texts.portal("receiveByEmail"), () => {
          locked = false;
          handOverOffline();
        }),
      ],
      true
    );
  };
  const handOverOnline = async () => {
    const app = current();
    const { enabled, reply } = app.account.preferences.autoResponder;
    if (!enabled || reply !== "reply-dynamic") {
      captureEmail();
      return;
    }
    const minutes = await loadWaitTime(app);
    if (signal.aborted) {
      return;
    }
    if (minutes < longWait) {
      captureEmail();
      return;
    }
    askAboutWait();
  };
  const handOver = () => {
    move("handedOver");
    stopWaiting();
    const app = current();
    if (
      app.account.flag(
        "ai-agent-on-chat-handover-to-email-with-conversation-reset"
      )
    ) {
      handOverByEmail();
    } else if (app.availability.online) {
      void handOverOnline();
    } else {
      handOverOffline();
    }
    changed();
  };
  const handOverWith = (text: string) => {
    move("fallback");
    stopWaiting();
    type(() => {
      sendAsBot(text);
      handOver();
    });
  };
  const fallbackText = () =>
    current().texts.app("aiAgentHandoverFallbackMessage");
  const errorText = () => {
    const { account, texts } = current();
    const own = fieldsOf(
      fieldsOf(account.translations[texts.language]).texts
    ).aiAgentHandoverFallbackMessage;
    return textOf(own)?.trim() || texts.app("aiAgentErrorHandoverMessage");
  };

  const giveUp = () => {
    const { conversation, session } = current();
    // A phone may have slept through the answer while another app was in front.
    if (!session.connected || (isMobile() && !document.hasFocus())) {
      cancelTimeout = later(signal, timing.sync, giveUp);
      return;
    }
    conversation.onConnected();
    cancelTimeout = later(signal, timing.sync, () => {
      speak({
        metadata: {
          ai_agent_message_type:
            "chat_handover_to_agent_timeout_ai_agent_response",
          type: "signal",
        },
      });
      handOverWith(fallbackText());
    });
  };
  const startTimeout = () => {
    cancelTimeout?.();
    cancelTimeout = undefined;
    const { account } = current();
    if (
      !account.flag("chat-ai-agent-timeout") ||
      account.flag("chat-ai-agent-timeout-backend")
    ) {
      return;
    }
    const given = account.flagNumber("chat-ai-agent-timeout-value") ?? 0;
    cancelTimeout = later(signal, given > 1000 ? given : timing.answer, giveUp);
  };
  const wait = () => {
    move("waiting");
    showStep(0);
    state.notePhase("analyzing");
    startTimeout();
  };

  const signIn = async () => {
    const app = current();
    const signedIn = await app.signIn("assistant");
    // Closing the sign-in leaves the question open.
    if (signal.aborted || !signedIn?.token) {
      return;
    }
    choices = [];
    wait();
    idToken = signedIn.token;
    if (signedIn.email) {
      app.setEmail(signedIn.email);
    }
    // The tab in which the visitor signed in always tells the result.
    app.conversation.sendAsAgent(
      {
        ...markupContent(app.texts.portal("aiAgentAuthenticationSuccess")),
        metadata: {
          ai_agent_message_type: "customer_authentication_success",
          idToken,
        },
      },
      bot
    );
    changed();
  };
  const askToSignIn = () => {
    move("asksSignIn");
    setChoices([
      {
        label: current().texts.portal("verifyOrderDetails"),
        run: () => {
          void signIn();
        },
      },
    ]);
  };
  const sayGoodbye = () => {
    move("closing");
    stopWaiting();
    type(() => {
      move("closed");
      sendAsBot(current().texts.portal("happyToHelp"));
    });
  };
  const offerSignIn = () => {
    const { texts } = current();
    move("asksHelpful");
    setChoices([
      answer(texts.portal("yesThanks"), sayGoodbye),
      {
        label: texts.portal("noContinueToSignIn"),
        run: () => {
          void signIn();
        },
      },
    ]);
  };
  const askWhetherItHelped = () => {
    sendAsBot(current().texts.portal("wasThatHelpful"));
    offerSignIn();
  };
  const enabled = () => current().features.assistant();
  const isRunning = () => place !== "idle" && !handingOver.has(place);

  const applyOutcome = (message: StoredMessage) => {
    switch (outcomeOf(message)) {
      case "handover_to_agent": {
        if (textOf(message.content.text)) {
          handOver();
        } else {
          handOverWith(fallbackText());
        }
        break;
      }
      case "error": {
        handOverWith(errorText());
        break;
      }
      case "ai_ignore": {
        if (isRunning()) {
          move("handedOver");
          stopWaiting();
        }
        break;
      }
      case "close_ticket": {
        move("closedSilently");
        stopWaiting();
        break;
      }
      case "request_customer_authentication": {
        stopWaiting();
        askToSignIn();
        break;
      }
      case "authentication_survey": {
        stopWaiting();
        askWhetherItHelped();
        break;
      }
      case "ai_agent_reset_timeout":
      case "intermediate_response": {
        if (place === "waiting") {
          startTimeout();
        }
        break;
      }
      case "smart_follow_ups": {
        // The conversation offers these questions below the answer they follow.
        break;
      }
      case "wait_for_customer_response": {
        move("answered");
        stopWaiting();
        break;
      }
      default:
    }
  };

  return {
    get activity() {
      return activity;
    },
    get choices(): readonly Choice[] {
      return choices;
    },
    get idToken() {
      return idToken;
    },
    /** People have this conversation, or will take it over. */
    get isHandedOver() {
      return enabled() && place === "handedOver";
    },
    /** An answer of the automated agent is part of this conversation. */
    get isRunning() {
      return isRunning();
    },
    /** An answer of the automated agent is on its way. */
    get isWaiting() {
      return activity !== undefined;
    },
    get locksInput() {
      return locked;
    },
    onAgent(message: StoredMessage) {
      if (!enabled() || isSignal(message)) {
        return;
      }
      if (!isAutomated(message)) {
        const isNew = place !== "handedOver";
        move("handedOver");
        stopWaiting();
        if (isNew) {
          state.noteOutcome("handover_silent");
        }
        return;
      }
      // Messages that this page sent as the agent come back from the service.
      if (
        message.sender.helpdeskBot === bot.helpdeskBot &&
        !outcomeOf(message)
      ) {
        return;
      }
      if (outcomeOf(message) !== "smart_follow_ups") {
        choices = [];
      }
      const outcome = outcomes.get(outcomeOf(message) ?? "");
      if (outcome && !(outcomeOf(message) === "ai_ignore" && !isRunning())) {
        state.noteOutcome(outcome);
      }
      applyOutcome(message);
    },
    /** The service has a message. A flow may give its conversation to the assistant with it. */
    onArrival(message: StoredMessage) {
      if (pressed?.id === message.id) {
        const { follow } = pressed;
        pressed = undefined;
        follow?.();
        return;
      }
      const {
        ai_agent_message_type: kind,
        origin,
        originRole,
      } = metadataOf(message);
      if (
        enabled() &&
        place === "idle" &&
        kind === "entry_customer_message" &&
        flows.has(textOf(origin) ?? "") &&
        originRole === "end"
      ) {
        wait();
        changed();
      }
    },
    onEmail() {
      const next = asksEmail;
      asksEmail = undefined;
      next?.();
    },
    /** The service tells what the automated agent is doing. */
    onExecution(data: Value) {
      if (!enabled()) {
        return;
      }
      const source = fieldsOf(data);
      const phase = textOf(source.executionPhase) ?? "";
      if (place !== "waiting" || !isPhase(phase)) {
        return;
      }
      const { texts } = current();
      const tools = listOf(source.reasoningToolAliases)
        .map(textOf)
        .filter(isPresent);
      const reason = [...new Set(tools)].toSorted().join("-");
      const preview = listOf(source.products).length > 0 ? 1 : 0;
      state.notePhase(phase);
      if (phase === "analyzing") {
        return;
      }
      cancelStep?.();
      activity = texts.portal(
        phase === "processing" && isReason(reason)
          ? reasons[reason][preview]
          : phases[phase]
      );
      startTimeout();
      changed();
    },
    onSent(message: StoredMessage) {
      if (!enabled() || message.fromAgent) {
        return;
      }
      const { origin } = metadataOf(message);
      const text = textOf(message.content.text);
      if (origin === "conversationStarter") {
        return;
      }
      shopper = { created: message.created, id: message.id, text };
      const chosen = choices.find(
        ({ follow, label }) => follow && label === text
      );
      if (chosen) {
        choices = [];
        pressed = { follow: chosen.follow, id: message.id };
        return;
      }
      if (choices.length > 0 && !locked) {
        choices = [];
      }
      // Guided pages have their own exchange, which must not start the assistant.
      if (!handingOver.has(place) && (place !== "idle" || !isPresent(origin))) {
        wait();
      } else {
        save();
      }
    },
    /** Continue an exchange after a page load, also one that the original began. */
    restore() {
      if (!enabled()) {
        state.write("off", {}, false);
        return;
      }
      const stored = state.read();
      place = stored?.place ?? "idle";
      shopper = stored?.shopper ?? {};
      switch (place) {
        case "asksEmail": {
          locked = true;
          asksEmail = finishByEmail;
          break;
        }
        case "asksEmailOnline": {
          locked = true;
          asksEmail = finish;
          break;
        }
        case "asksHelpful": {
          offerSignIn();
          break;
        }
        case "asksSignIn": {
          askToSignIn();
          break;
        }
        case "asksWait": {
          askAboutWait();
          break;
        }
        case "emailAsked": {
          locked = true;
          asksEmail = confirmEmail;
          break;
        }
        case "emailDone": {
          offerReset();
          break;
        }
        case "handedOver": {
          const written = Date.parse(shopper.created ?? "");
          if (Date.now() - written > conversationTime) {
            place = "idle";
          }
          break;
        }
        case "waiting": {
          const { phase } = state;
          if (isPhase(phase) && phase !== "analyzing") {
            activity = current().texts.portal(phases[phase]);
          } else {
            showStep(0);
          }
          startTimeout();
          break;
        }
        default:
        // Nothing else is due.
      }
      if (place === "off") {
        place = "idle";
      }
      save();
    },
  };
};
export type Assistant = ReturnType<typeof createAssistant>;
