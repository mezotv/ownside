import { fieldsOf, textOf } from "@ownside/core/values";
import type { ChatMessage } from "@ownside/widget/chat";

import type { CrispLabels } from "./labels.js";
import type { State } from "./state.js";
import { childField, sessionOf } from "./wire.js";
import type { Wire } from "./wire.js";

const prefix = "prompt/";
const names = [
  "channels",
  "suggest",
  "identity",
  "quick",
  "start",
  "game",
  "feedback",
  "code",
] as const;
type PromptName = (typeof names)[number];
type Prompt = Omit<ChatMessage, "author" | "id">;

export interface PromptHost {
  /** The contact details that the website asks for. */
  asks: { email: boolean; phone: boolean };
  current: () => string | undefined;
  draw: (message: ChatMessage) => void;
  labels: CrispLabels;
  onEmail: (email: string) => boolean;
  onGame: () => void;
  onPhone: (phone: string) => boolean;
  onReply: (text: string) => void;
  onStart: () => void;
  remove: (id: string) => void;
}

const plain = (value: string) => ({ type: "text", value }) as const;

/** Questions the chat asks by itself, drawn below the conversation. */
export const createPrompts = (wire: Wire, state: State, host: PromptHost) => {
  const { labels } = host;
  const temporary = new Map<string, Map<PromptName, Prompt>>();
  const stars = new Map<string, number>();
  const extras = (session: string) => {
    const known = temporary.get(session) ?? new Map<PromptName, Prompt>();
    temporary.set(session, known);
    return known;
  };

  const identityPrompt = (kind: string): Prompt | undefined => {
    if (kind === "default") {
      // The visitor closed the question and can still pick a way to be reached.
      const kinds = [
        ...(host.asks.email
          ? [{ id: "email", label: labels.askEmailLabel }]
          : []),
        ...(host.asks.phone
          ? [{ id: "phone", label: labels.askPhoneLabel }]
          : []),
      ];
      return kinds.length
        ? { actions: kinds, content: plain(labels.askEmail) }
        : undefined;
    }
    const phone = kind === "phone";
    return {
      actions: [{ id: "skip", label: labels.skip }],
      content: plain(phone ? labels.askPhone : labels.askEmail),
      field: {
        placeholder: phone ? labels.askPhoneLabel : labels.askEmailLabel,
        submitLabel: labels.submit,
      },
    };
  };
  const feedbackPrompt = (
    session: string,
    stage: string
  ): Prompt | undefined => {
    if (stage === "default" || stage === "rate") {
      const chosen = stars.get(session);
      return {
        actions: [
          ...[1, 2, 3, 4, 5].map((count) => ({
            id: String(count),
            label: "★".repeat(count),
            selected: count === chosen,
          })),
          { id: "skip", label: labels.skip },
        ],
        content: plain(labels.feedbackPrompt),
        ...(chosen && {
          field: {
            placeholder: labels.feedbackComment,
            submitLabel: labels.submit,
          },
        }),
      };
    }
    return stage === "submitted"
      ? { content: plain(labels.feedbackThanks) }
      : undefined;
  };
  const wanted = (session: string) => {
    const intent = fieldsOf(state.get("intent", session));
    const found = new Map(extras(session));
    const identity = textOf(intent.identity);
    const question = identity ? identityPrompt(identity) : undefined;
    if (question) {
      found.set("identity", question);
    }
    const feedback = feedbackPrompt(session, textOf(intent.feedback) ?? "");
    if (feedback) {
      found.set("feedback", feedback);
    }
    const recipient = textOf(intent.authenticate)?.split("/")[2];
    if (recipient) {
      found.set("code", {
        content: plain(`${labels.codePrompt} ${recipient}`),
        field: {
          length: 6,
          placeholder: labels.code,
          submitLabel: labels.submit,
        },
      });
    }
    if (intent.game === true) {
      found.set("game", {
        actions: [{ id: "play", label: labels.gameOffer }],
      });
    }
    return found;
  };
  const refresh = () => {
    const session = host.current();
    const found = session ? wanted(session) : new Map<PromptName, Prompt>();
    for (const name of names) {
      const prompt = found.get(name);
      if (prompt) {
        host.draw({ ...prompt, author: "system", id: prefix + name });
      } else {
        host.remove(prefix + name);
      }
    }
  };
  const set = (session: string, name: PromptName, prompt?: Prompt) => {
    if (prompt) {
      extras(session).set(name, prompt);
    } else {
      extras(session).delete(name);
    }
    refresh();
  };
  const markInvalid = (session: string, name: PromptName, error: string) => {
    const prompt = wanted(session).get(name);
    if (prompt?.field) {
      host.draw({
        ...prompt,
        author: "system",
        field: { ...prompt.field, error },
        id: prefix + name,
      });
    }
  };

  const rate = (session: string, comment?: string) => {
    wire.socket.emit("session:feedback:rate", {
      ...childField(wire, session),
      rating: {
        stars: stars.get(session) ?? 0,
        ...(comment && { comment }),
      },
    });
  };
  wire.socket.on("session:request:feedback", (data) =>
    state.intent("feedback", "default", sessionOf(wire, data), true)
  );
  // The request is kept with the session so that a reload shows it again.
  wire.socket.on("session:request:identity", (data) => {
    if (data.method === "link") {
      const parts = [
        data.method,
        data.identity,
        data.annotation,
        data.expire_at,
      ];
      state.intent(
        "authenticate",
        parts.map((part) => String(part ?? "")).join("/"),
        sessionOf(wire, data)
      );
    }
  });
  const requested = (session: string) => {
    const intent = fieldsOf(state.get("intent", session));
    const [method, identity, recipient] =
      textOf(intent.authenticate)?.split("/") ?? [];
    return method && identity && recipient
      ? { identity, method, recipient }
      : undefined;
  };
  wire.socket.on("session:identity:verified", (data) => {
    const session = sessionOf(wire, data);
    const request = requested(session);
    const verified = fieldsOf(data.verification);
    if (
      request?.identity !== verified.identity ||
      request?.method !== verified.method ||
      request?.recipient !== verified.annotation
    ) {
      return;
    }
    if (data.error) {
      markInvalid(session, "code", labels.codeInvalid);
    } else {
      state.intent("authenticate", false, session);
    }
  });
  const verify = (session: string, token: string) => {
    const request = requested(session);
    if (!request || token.length !== 6) {
      markInvalid(session, "code", labels.codeInvalid);
      return;
    }
    const { identity, method, recipient } = request;
    wire.socket.emit("session:identity:verify", {
      ...childField(wire, session),
      [method]: { identity, recipient, token },
    });
  };

  const act = (session: string, name: string, action: string) => {
    if (name === "feedback" && action === "skip") {
      state.intent("feedback", "later", session, true);
    } else if (name === "feedback") {
      stars.set(session, Number(action));
      refresh();
    } else if (name === "identity") {
      state.intent("identity", action === "skip" ? "default" : action, session);
    } else if (name === "game") {
      host.onGame();
    } else if (name === "quick") {
      host.onReply(action);
    } else if (name === "start") {
      set(session, "start");
      host.onStart();
    } else if (name === "suggest") {
      set(session, "suggest");
      if (action !== "skip") {
        host.onEmail(action);
      }
    }
  };

  return {
    /** Handle an action. Returns false when it belongs to a real message. */
    action(id: string, action: string) {
      const session = host.current();
      if (!id.startsWith(prefix) || !session) {
        return false;
      }
      act(session, id.slice(prefix.length), action);
      return true;
    },
    field(id: string, value: string) {
      const session = host.current();
      if (!id.startsWith(prefix) || !session) {
        return false;
      }
      if (id === `${prefix}feedback`) {
        rate(session, value);
        state.intent("feedback", "submitted", session, true);
      } else if (id === `${prefix}code`) {
        verify(session, value.replaceAll(/\s/gu, ""));
      } else {
        const kind = fieldsOf(state.get("intent", session)).identity;
        const accepted =
          kind === "phone" ? host.onPhone(value) : host.onEmail(value);
        if (!accepted) {
          markInvalid(session, "identity", labels.invalid);
        }
      }
      return true;
    },
    refresh,
    set,
  };
};

export type Prompts = ReturnType<typeof createPrompts>;
