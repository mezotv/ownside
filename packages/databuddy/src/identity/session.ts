import { fieldsOf, parseValue, textOf } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import { isPaused, whenVisible } from "./source.js";
import type {
  ApplyUser,
  IdentifiedUser,
  IdentityHost,
  IdentitySource,
} from "./source.js";

const checkInterval = 30_000;
const requestLimit = 10_000;
const addresses = {
  "better-auth": "/api/auth/get-session?disableRefresh=true",
  "next-auth": "/api/auth/session",
};
/** Requests that can change who is signed in. */
const changes =
  /^\/api\/auth\/(?:sign-?(?:in|out|up)|callback|revoke-(?:other-)?sessions?|magic-link\/verify|multi-session\/(?:set-active|revoke)|two-factor\/verify-(?:otp|totp|backup-code)|passkey\/verify-authentication|admin\/(?:impersonate-user|stop-impersonating))(?:\/|$)/u;

const clean = (value: Value) => textOf(value)?.trim() || undefined;
const changesSession = ({ name }: PerformanceEntry) => {
  const { origin, pathname } = new URL(name, location.href);
  return origin === location.origin && changes.test(pathname);
};

const readUser = (
  reply: Value,
  onMissingId: () => void
): IdentifiedUser | null | undefined => {
  if (reply === null) {
    return null;
  }
  const { expires, session: ownSession, user: ownUser } = fieldsOf(reply);
  const session = fieldsOf(ownSession);
  const user = fieldsOf(ownUser);
  if (reply === undefined) {
    return undefined;
  }
  if (
    !ownUser ||
    ownSession === null ||
    session.impersonatedBy ||
    user.isAnonymous === true
  ) {
    return null;
  }
  const id = clean(user.id);
  if (session.userId !== undefined && session.userId !== id) {
    return null;
  }
  const end = session.expiresAt ?? expires;
  const expiresAt =
    end === undefined ? undefined : Date.parse(clean(end) ?? "");
  if (expiresAt !== undefined && !(expiresAt > Date.now())) {
    return null;
  }
  if (!id) {
    onMissingId();
    return undefined;
  }
  return { email: clean(user.email), expiresAt, id, name: clean(user.name) };
};

/** Follow the session endpoint of Better Auth or Auth.js on this site. */
export const sessionIdentity = (
  signal: AbortSignal,
  host: IdentityHost,
  apply: ApplyUser,
  provider: keyof typeof addresses
): IdentitySource => {
  const address = new URL(addresses[provider], location.origin);
  let current: AbortController | undefined;
  let expiresAt: number | undefined;
  let hasWarned = false;
  let latest = Promise.resolve();
  let startedAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let observer: PerformanceObserver | undefined;

  const warnMissingId = () => {
    if (!hasWarned) {
      hasWarned = true;
      host.warn(
        "identifyFrom could not identify the signed-in user: the session has no user id. Add the user's id to the session, for Auth.js in its session callback."
      );
    }
  };
  const request = async (cancelled: AbortSignal) => {
    const response = await fetch(address, {
      cache: "no-store",
      credentials: "same-origin",
      headers: { accept: "application/json" },
      mode: "same-origin",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.any([cancelled, AbortSignal.timeout(requestLimit)]),
    });
    if (response.ok) {
      return readUser(parseValue(await response.text()), warnMissingId);
    }
    return response.status === 401 ? null : undefined;
  };
  const load = async () => {
    clearTimeout(timer);
    timer = undefined;
    if (signal.aborted || isPaused(host)) {
      return;
    }
    host.confirm();
    startedAt = Date.now();
    current?.abort();
    const controller = new AbortController();
    current = controller;
    let user: IdentifiedUser | null | undefined;
    try {
      user = await request(controller.signal);
    } catch {
      // The user stays unknown.
    }
    if (current !== controller) {
      return;
    }
    current = undefined;
    expiresAt = undefined;
    // oxlint-disable-next-line no-use-before-define
    if (!beforeUse()) {
      expiresAt = user?.expiresAt;
      apply(user);
    }
  };
  const reload = () => {
    if (!signal.aborted) {
      current?.abort();
      current = undefined;
      startedAt = 0;
      expiresAt = undefined;
      load();
    }
  };
  const beforeUse = () => {
    const isStale =
      observer?.takeRecords().some((entry) => changesSession(entry)) ||
      (expiresAt !== undefined && Date.now() >= expiresAt);
    if (isStale) {
      reload();
    }
    return Boolean(isStale);
  };
  const read = async () => {
    if (beforeUse() || timer !== undefined || isPaused(host)) {
      return;
    }
    const wait = startedAt + checkInterval - Date.now();
    if (wait <= 0) {
      await load();
    } else {
      timer = setTimeout(load, wait);
    }
  };

  if (PerformanceObserver.supportedEntryTypes?.includes("resource")) {
    observer = new PerformanceObserver((list) => {
      if (list.getEntries().some((entry) => changesSession(entry))) {
        reload();
      }
    });
    observer.observe({ type: "resource" });
  }
  whenVisible(signal, reload);
  signal.addEventListener("abort", () => {
    current?.abort();
    current = undefined;
    clearTimeout(timer);
    observer?.disconnect();
  });
  return {
    beforeUse,
    check() {
      latest = read();
    },
    settled: () => latest,
  };
};
