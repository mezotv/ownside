import { fieldsOf, numberOf, textOf } from "@ownside/core/values";

import { unwrap } from "./fields.js";
import type { Context } from "./state.js";
import type { Answer } from "./wire.js";

const timing = { answer: 15_000, longest: 30_000, margin: 60_000, retry: 1000 };
const longestTimer = 2_147_483_647;
const attempts = 5;

interface Reply {
  answered: boolean;
  token: string;
}

const expiryOf = ({ body }: Answer) => {
  const source = unwrap(body);
  const results = source.zendesk_chatter_auth_results;
  const found = results === undefined ? source : fieldsOf(results);
  return numberOf(found.expire_in) ?? 0;
};
const isTemporary = ({ status }: Answer) => status === 0 || status >= 500;

/** Prove to Zendesk who the visitor is, with tokens that the page makes. */
export const createZendeskAuth = (context: Context) => {
  const { account, options, scope, session, wire } = context;
  let stop: (() => boolean) | undefined;
  let failures = 0;

  const forChat = () => account.features.adaGlassZendeskChatterAuth === true;
  const isWanted = () =>
    options.zdChatterAuthCallback !== undefined &&
    (forChat() || context.service.zendeskMessagingAuth);

  const ask = async (): Promise<Reply> => {
    if (!scope.active) {
      return { answered: false, token: "" };
    }
    const { promise, resolve } = Promise.withResolvers<Reply>();
    const end = scope.timeout(
      () => resolve({ answered: false, token: "" }),
      timing.answer
    );
    try {
      options.zdChatterAuthCallback?.((token) =>
        resolve({ answered: true, token: textOf(token) ?? "" })
      );
    } catch (error) {
      globalThis.reportError?.(error);
      resolve({ answered: false, token: "" });
    }
    const reply = await promise;
    end();
    return reply;
  };
  const wait = (delay: number) => {
    stop?.();
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    stop = scope.timeout(() => submit(), delay);
  };
  const retry = () => {
    if (failures < attempts) {
      const delay = timing.retry * 2 ** failures;
      failures += 1;
      wait(Math.min(delay, timing.longest));
    }
  };
  /** Zendesk Messaging keeps the visitor, so only Zendesk Chat needs new tokens. */
  const plan = (lifetime: number) => {
    if (!forChat()) {
      return;
    }
    if (lifetime > 0) {
      failures = 0;
      const delay = Math.max(
        lifetime - timing.margin,
        Math.floor(lifetime / 2)
      );
      wait(Math.min(delay, longestTimer));
    }
  };
  const submit = async () => {
    const visitor = session.current?.token;
    if (!visitor) {
      return;
    }
    const { answered, token } = await ask();
    if (session.current?.token !== visitor) {
      return;
    }
    if (!token && !(answered && context.service.zendeskMessagingAuth)) {
      if (forChat() && !answered) {
        retry();
      }
      return;
    }
    const answer = await wire.call(
      `chatters/${encodeURIComponent(visitor)}/zendesk_chatter_auth/`,
      { json: { zendesk_chatter_auth_token: token }, method: "PATCH" }
    );
    if (session.current?.token !== visitor || !token) {
      return;
    }
    if (answer.ok) {
      plan(expiryOf(answer));
    } else if (forChat() && isTemporary(answer)) {
      retry();
    }
  };

  return {
    /** A returning visitor proves who they are before the chat goes on. */
    async authenticate() {
      if (isWanted()) {
        await submit();
      }
    },
    clear() {
      stop?.();
      failures = 0;
    },
    /** The service checked the token of a new visitor. */
    created(lifetime: number | undefined) {
      if (isWanted() && forChat()) {
        if (lifetime) {
          plan(lifetime);
        } else {
          retry();
        }
      }
    },
    async token() {
      if (!isWanted()) {
        return;
      }
      const { token } = await ask();
      return token || undefined;
    },
  };
};
