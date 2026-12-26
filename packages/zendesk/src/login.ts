import { parseFields, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Core } from "./core.js";
import { ServiceError } from "./service-error.js";
import type { Visitor } from "./visitor.js";

const loginLimit = 4000;
const refetchLimit = 10_000;

/** Called with a function that takes the token. */
export type TokenSource = (deliver: (token: string) => void) => void;
export type LoginDone = (error: LoginFailedError | null) => void;

/** The error that a page receives when the visitor could not sign in. */
export class LoginFailedError extends Error {
  readonly type = "LoginFailedError";
  readonly reason: string;
  // oxlint-disable-next-line unicorn/custom-error-definition -- Page code finds only the type and the reason, as with Zendesk.
  constructor(reason: string) {
    super("Authentication failed");
    this.reason = reason;
  }
}

const externalIdOf = (jwt: string) => {
  const [, body = ""] = jwt.split(".");
  try {
    const bytes = Uint8Array.from(
      atob(body.replaceAll("-", "+").replaceAll("_", "/")),
      (letter) => letter.codePointAt(0) ?? 0
    );
    const claims = parseFields(new TextDecoder().decode(bytes));
    return textOf(claims?.external_id);
  } catch {
    // A token that cannot be read has no known owner.
  }
};
const reasonOf = (error: Error) => {
  if (error instanceof LoginFailedError) {
    return error.reason;
  }
  if (!(error instanceof ServiceError)) {
    return "Unknown error";
  }
  return error.status === 401 || error.status === 403
    ? "Unknown error"
    : error.reason;
};

/** Sign visitors in with a token of the page or the session of its server. */
export const createLogin = (core: Core, visitor: Visitor) => {
  const { identity, rest, state } = core;
  let source: TokenSource | undefined;
  let running: Promise<void> | undefined;
  /** The session of the page cannot be combined with tokens. */
  let viaPage = false;

  const fetchToken = async (from: TokenSource, limit: number) => {
    const { promise, reject, resolve } = Promise.withResolvers<string>();
    const timer = setTimeout(
      () => reject(new LoginFailedError("JWT token callback timed out")),
      limit
    );
    try {
      from(resolve);
      const token = await promise;
      if (!textOf(token)) {
        throw new LoginFailedError("Error occurred reading from jwt");
      }
      return token;
    } finally {
      clearTimeout(timer);
    }
  };
  const signIn = async (body: Fields) => {
    const { data } = await rest.send({
      body: { client: identity.describe(), ...body },
      method: "POST",
      path: "/login",
    });
    visitor.adopt(data);
    visitor.adoptConversations(data);
  };
  const logout = async () => {
    const { jwt, userId } = state.credentials;
    if (userId && jwt) {
      try {
        await rest.send(
          {
            body: { client: identity.describe() },
            method: "POST",
            path: `/appusers/${userId}/logout`,
          },
          false
        );
      } catch {
        // The visitor leaves this browser even when the service is away.
      }
    }
    visitor.end(true);
    core.changed();
  };

  const withToken = async (from: TokenSource) => {
    const jwt = await fetchToken(from, loginLimit);
    const externalId = externalIdOf(jwt);
    if (!externalId) {
      throw new LoginFailedError("Error occurred reading from jwt");
    }
    if (
      state.credentials.externalId &&
      state.credentials.externalId !== externalId
    ) {
      await logout();
    }
    source = from;
    const { sessionToken, userId } = state.credentials;
    state.credentials = { ...state.credentials, externalId, jwt };
    await signIn({
      userId: externalId,
      ...(userId && sessionToken && { appUserId: userId, sessionToken }),
    });
    state.credentials.sessionToken = undefined;
    core.store.forgetVisitor("sessionToken");
  };
  /** Wait for a sign-in, and forget it when no other one followed. */
  const finish = async (work: Promise<void>) => {
    try {
      await work;
    } finally {
      if (running === work) {
        running = undefined;
      }
    }
  };
  /** Sign-ins run one after another. */
  const enqueue = (task: () => Promise<void>) => {
    const last = running;
    const work = (async () => {
      await last;
      await task();
    })();
    running = work;
    return finish(work);
  };
  const report = async (task: () => Promise<void>, done?: LoginDone) => {
    try {
      await task();
      visitor.connect();
      core.changed();
      done?.(null);
    } catch (error) {
      if (core.signal.aborted) {
        return;
      }
      state.credentials = {};
      core.changed();
      done?.(
        new LoginFailedError(
          reasonOf(error instanceof Error ? error : new Error(String(error)))
        )
      );
    }
  };

  return {
    /** The sign-in or sign-out that is under way. */
    get busy() {
      return running;
    },
    loginUser(from: TokenSource, done?: LoginDone) {
      if (viaPage) {
        done?.(new LoginFailedError("sessionAuthInUse"));
        return;
      }
      void enqueue(() => report(() => withToken(from), done));
    },
    logoutUser: () => enqueue(logout),
    /** What the visitor's requests can do when the service refuses them. */
    recovery: () => ({
      logout() {
        if (state.credentials.jwt || state.credentials.viaPage) {
          visitor.end(true);
          core.changed();
        }
      },
      ...(source && {
        refresh: async () => {
          if (source) {
            state.credentials.jwt = await fetchToken(source, refetchLimit);
          }
        },
      }),
    }),
    async refresh() {
      if (!source) {
        throw new Error("No token source");
      }
      state.credentials.jwt = await fetchToken(source, refetchLimit);
    },
    useSessionAuth(done?: LoginDone) {
      if (source) {
        done?.(new LoginFailedError("sessionAuthInUse"));
        return;
      }
      viaPage = true;
      void enqueue(() =>
        report(async () => {
          state.credentials = { viaPage: true };
          await signIn({});
          await visitor.renewSocketToken();
        }, done)
      );
    },
  };
};
export type Login = ReturnType<typeof createLogin>;
