import { readStorage, writeStorage } from "@ownside/core/storage";
import {
  compact,
  fieldsOf,
  isText,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { unwrap } from "./fields.js";
import type { MetaFields, Persistence } from "./options.js";
import { passes, persist, sessionPlan } from "./retries.js";
import { requestTimeout } from "./wire.js";
import type { Answer, Call } from "./wire.js";

export interface Credentials {
  created: number;
  expiresAt?: number | undefined;
  id: string;
  /** The session came from an identity token, so it cannot be made again alone. */
  identity: boolean;
  language?: string | undefined;
  /** An agent has the chat, so the session does not end by itself. */
  live?: boolean | undefined;
  messagingToken?: string | undefined;
  messagingTokenExpiresAt?: number | undefined;
  refreshGeneration?: number | undefined;
  refreshToken?: string | undefined;
  sessionToken?: string | undefined;
  token: string;
  /** The conversations in which the visitor agreed to the use of their voice. */
  voiceConsents?: readonly string[] | undefined;
}

const mostConsents = 32;
const week = 7 * 24 * 60 * 60 * 1000;
const tokenLife = 1_800_000;
const areas = {
  normal: "localStorage",
  private: undefined,
  session: "sessionStorage",
} as const;

const claimsOf = (token: string | undefined) => {
  try {
    const part = token?.split(".")[1] ?? "";
    return parseFields(atob(part.replaceAll("-", "+").replaceAll("_", "/")));
  } catch {
    // The token is opaque, which is fine.
  }
};

const refusals = new Set([
  "chatter_not_found",
  "identity_token_already_used",
  "identity_token_state_unavailable",
  "invalid_identity_token",
  "missing_identity_token",
  "not_configured",
]);
const unknownRefusal = "identity_token_exchange_failed";

/** Why the service refused an identity token. */
const refusalOf = ({ body }: Answer, token: string) => {
  const source = fieldsOf(body);
  const text = [source.message, source.reason, source.error, body].find(
    (value) => isText(value)
  );
  const reason = textOf(text)?.trim() ?? "";
  if (!refusals.has(reason)) {
    return unknownRefusal;
  }
  const expiry = numberOf(claimsOf(token)?.exp) ?? Number.POSITIVE_INFINITY;
  return reason === "invalid_identity_token" && expiry * 1000 <= Date.now()
    ? "identity_token_expired"
    : reason;
};

/** A half answer would mix the known visitor with an unknown one. */
const isComplete = ({ body }: Answer) => {
  const source = unwrap(body);
  const claims = claimsOf(textOf(source.messaging_token));
  const token = textOf(source.token) ?? textOf(source.chatter_token);
  const session = textOf(source.session_token);
  return (
    token !== undefined &&
    session !== undefined &&
    claims?.sub === token &&
    claims.sid === session &&
    (textOf(source.id) ?? textOf(source._id) ?? textOf(source.chatter_id)) !==
      undefined &&
    (numberOf(source.messaging_token_expires_in) ?? 0) > 0 &&
    textOf(source.session_refresh_token) !== undefined &&
    (numberOf(source.refresh_generation) ?? 0) >= 1
  );
};

/** The answers that start a session name the same things in different ways. */
const readSession = (
  body: Answer["body"],
  identity: boolean
): Credentials | undefined => {
  const source = unwrap(body);
  const token = textOf(source.token) ?? textOf(source.chatter_token);
  if (!token) {
    return;
  }
  const messagingToken = textOf(source.messaging_token);
  const claims = claimsOf(messagingToken);
  const seconds = numberOf(source.messaging_token_expires_in);
  const now = Date.now();
  return {
    created: now,
    expiresAt: now + week,
    id:
      textOf(source.id) ??
      textOf(source._id) ??
      textOf(source.chatter_id) ??
      "",
    identity,
    messagingToken,
    messagingTokenExpiresAt: messagingToken
      ? now + (seconds === undefined ? tokenLife : seconds * 1000)
      : undefined,
    refreshGeneration: numberOf(source.refresh_generation),
    refreshToken: textOf(source.session_refresh_token),
    sessionToken: textOf(source.session_token) ?? textOf(claims?.sid),
    token,
  };
};

export interface SessionOptions {
  call: (path: string, call?: Call) => Promise<Answer>;
  handle: string;
  /** Milliseconds after which an idle session is forgotten. */
  lifetime?: number | undefined;
  onRenew: (token: string) => void;
  persistence: Persistence;
  /** Nothing is stored after it aborts. */
  signal: AbortSignal;
}

/** The visitor's session with the service, and its copy in the browser. */
export const createSession = (options: SessionOptions) => {
  const area = areas[options.persistence];
  const names = {
    read: `ada:${options.handle}:read`,
    session: `ada:${options.handle}:session`,
  };
  let current: Credentials | undefined;
  let renewal: Promise<boolean> | undefined;
  let visitor: Fields = {};
  let failure: string | undefined;
  let canPass = false;

  const save = () => {
    if (area && !options.signal.aborted) {
      const text = current && JSON.stringify({ version: 1, ...current });
      writeStorage(area, names.session, text ?? null);
    }
  };
  const load = () => {
    const stored = area && parseFields(readStorage(area, names.session));
    const token = textOf(stored?.token);
    const created = numberOf(stored?.created) ?? 0;
    const expiry = numberOf(stored?.expiresAt) ?? 0;
    if (!stored || !token || expiry <= Date.now()) {
      return;
    }
    const restored: Credentials = {
      created,
      expiresAt: expiry,
      id: textOf(stored.id) ?? "",
      identity: stored.identity === true,
      language: textOf(stored.language),
      live: stored.live === true ? true : undefined,
      messagingToken: textOf(stored.messagingToken),
      messagingTokenExpiresAt: numberOf(stored.messagingTokenExpiresAt),
      refreshGeneration: numberOf(stored.refreshGeneration),
      refreshToken: textOf(stored.refreshToken),
      sessionToken: textOf(stored.sessionToken),
      token,
      voiceConsents: Array.isArray(stored.voiceConsents)
        ? stored.voiceConsents.flatMap((item) => textOf(item) ?? [])
        : undefined,
    };
    return restored;
  };
  const accept = (answer: Answer, identity: boolean) => {
    const next = answer.ok ? readSession(answer.body, identity) : undefined;
    if (next) {
      current = next;
      visitor = unwrap(answer.body);
      save();
    }
    return next;
  };
  const clear = () => {
    current = undefined;
    visitor = {};
    save();
    if (area) {
      writeStorage(area, names.read, null);
    }
  };
  current = load();

  const refresh = async () => {
    const before = current;
    if (!before?.sessionToken && !before?.refreshToken) {
      return false;
    }
    const answer = await options.call("auth/tokens/refresh", {
      headers: before.refreshToken
        ? { "Session-Auth-Refresh": before.refreshToken }
        : {},
      json: compact({
        refresh_generation: before.refreshGeneration,
        trigger: "expired_before_send",
      }),
      method: "POST",
      withCookies: true,
    });
    const source = unwrap(answer.body);
    const messagingToken = textOf(source.messaging_token);
    // The page may have reset the session while the answer was on its way.
    if (!answer.ok || !messagingToken || current !== before) {
      return false;
    }
    const seconds = numberOf(source.expires_in) ?? tokenLife / 1000;
    current = {
      ...before,
      messagingToken,
      messagingTokenExpiresAt: Date.now() + seconds * 1000,
      refreshGeneration:
        numberOf(source.refresh_generation) ?? before.refreshGeneration,
      refreshToken: textOf(source.session_refresh_token) ?? before.refreshToken,
    };
    save();
    options.onRenew(messagingToken);
    return true;
  };

  return {
    /** Remember the consent to a call in this conversation. */
    agreeToVoice(conversation: string) {
      const agreed = current?.voiceConsents ?? [];
      if (current && !agreed.includes(conversation)) {
        current = {
          ...current,
          voiceConsents: [...agreed, conversation].slice(-mostConsents),
        };
        save();
      }
    },
    /** Whether the last session could not be created for a reason that can go away. */
    get canPass() {
      return canPass;
    },
    clear,
    async create(details: {
      fields: Fields;
      language?: string | undefined;
      sensitive: MetaFields;
      zendeskToken?: string | undefined;
    }) {
      const call: Call = {
        headers:
          options.persistence === "normal"
            ? { "X-Ada-Session-Cookie-Eligible": "true" }
            : {},
        json: compact({
          storage: {
            meta_variables: compact({
              ...details.fields,
              language: details.language,
            }),
            sensitive_meta_variables: details.sensitive,
          },
          zendesk_chatter_auth_token: details.zendeskToken,
        }),
        method: "POST",
        withCookies: true,
      };
      const answer = await persist(
        (remaining) =>
          options.call("chatters/", {
            ...call,
            timeout: Math.min(remaining, requestTimeout),
          }),
        { ...sessionPlan, signal: options.signal }
      );
      canPass = !answer.ok && passes(answer.status);
      return accept(answer, false);
    },
    get current() {
      return current;
    },
    /** Forget a session that was idle for too long. An agent keeps it. */
    expire() {
      const { lifetime = 0 } = options;
      if (
        current &&
        lifetime > 0 &&
        current.live !== true &&
        current.created + lifetime < Date.now()
      ) {
        clear();
      }
    },
    /** Why the last identity token was refused. */
    get failure() {
      return failure;
    },
    async identify(token: string) {
      const answer = await options.call("auth/tokens/identify", {
        json: { identity_token: token },
        method: "POST",
        withCookies: true,
      });
      if (!answer.ok) {
        failure = refusalOf(answer, token);
        return;
      }
      failure = isComplete(answer) ? undefined : unknownRefusal;
      return failure ? undefined : accept(answer, true);
    },
    /** Where the visitor stopped reading, by conversation. */
    lastRead(conversation: string) {
      const stored = area && parseFields(readStorage(area, names.read));
      return textOf(stored?.[conversation]);
    },
    markRead(conversation: string, cursor: string) {
      if (area && !options.signal.aborted) {
        const text = JSON.stringify({ [conversation]: cursor });
        writeStorage(area, names.read, text);
      }
    },
    renew() {
      const work =
        renewal ??
        (async () => {
          const done = await refresh();
          renewal = undefined;
          return done;
        })();
      renewal = work;
      return work;
    },
    update(change: Partial<Credentials>) {
      if (current) {
        current = { ...current, ...change };
        save();
      }
    },
    /** What the service said about the visitor when the session started. */
    get visitor() {
      return visitor;
    },
  };
};
export type Session = ReturnType<typeof createSession>;
