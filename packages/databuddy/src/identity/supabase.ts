import {
  fieldsOf,
  isFields,
  isNumber,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { isPaused, whenVisible } from "./source.js";
import type {
  ApplyUser,
  IdentifiedUser,
  IdentityHost,
  IdentitySource,
} from "./source.js";

const sessionName = /^sb-[^.]+-auth-token$/u;
const partName = /^(?<name>sb-[^.]+-auth-token)\.(?<part>\d+)$/u;

interface Session {
  key: string;
  user?: IdentifiedUser;
}

const clean = (value: Value) => textOf(value)?.trim() || undefined;
const decodeBase64 = (text: string) => {
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  const bytes = Uint8Array.from(binary, (unit) => unit.codePointAt(0) ?? 0);
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
};
const decode = (stored: string): Fields | undefined => {
  try {
    let text = stored.trimStart();
    if (/^%|^base64-.*%/su.test(text)) {
      text = decodeURIComponent(text);
    }
    return parseFields(
      text.startsWith("base64-") ? decodeBase64(text.slice(7)) : text
    );
  } catch {
    return undefined;
  }
};

/** Read one stored session. A session that has expired has no user. */
const readSession = (
  key: string,
  stored: string,
  storage: Storage | undefined
): Session | undefined => {
  const session = decode(stored);
  const { access_token, expires_at, refresh_token, user: own } = session ?? {};
  const token = clean(access_token);
  if (!isNumber(expires_at) || !token || !clean(refresh_token)) {
    return;
  }
  if (expires_at <= Date.now() / 1000) {
    return { key };
  }
  let user = fieldsOf(own);
  if (own === undefined && storage) {
    // Newer clients keep the user apart from the token, so make sure that they match.
    user = fieldsOf(decode(storage.getItem(`${key}-user`) ?? "")?.user);
    const claims = decode(`base64-${token.split(".")[1] ?? ""}`);
    if (!claims || claims.sub !== user.id || claims.is_anonymous === true) {
      return;
    }
  }
  const id = clean(user.id);
  if (!id || user.is_anonymous === true) {
    return;
  }
  const profile = isFields(user.user_metadata) ? user.user_metadata : {};
  const name = clean(profile.full_name) ?? clean(profile.name);
  return { key, user: { email: clean(user.email), id, name } };
};

const openStorage = () => {
  try {
    return window.localStorage;
  } catch {
    // The browser blocks storage on this page.
  }
};
const fromStorage = (storage: Storage | undefined) => {
  let found: Session | undefined;
  for (const key of Object.keys(storage ?? {})) {
    if (sessionName.test(key)) {
      const session = readSession(key, storage?.getItem(key) ?? "", storage);
      if (session?.user && found?.user) {
        // Two signed-in projects leave no way to choose.
        return;
      }
      if (session && !found?.user) {
        found = session;
      }
    }
  }
  return found ?? null;
};
/** Read a session that was split over several cookies. Undefined means unclear. */
const fromCookies = (storage: Storage | undefined) => {
  let name: string | undefined;
  // An unsplit session has the index -1.
  const parts = new Map<number, string>();
  for (const pair of document.cookie.split(";")) {
    const [rawKey = ""] = pair.split("=", 1);
    const key = rawKey.trim();
    const { name: partOf, part } = partName.exec(key)?.groups ?? {};
    const session = sessionName.test(key) ? key : partOf;
    if (session && pair.includes("=")) {
      const index = part === undefined ? -1 : Number(part);
      const isMixed =
        parts.has(index) || parts.has(-1) || (index === -1 && parts.size > 0);
      if ((name && name !== session) || isMixed) {
        return null;
      }
      name = session;
      parts.set(index, pair.slice(rawKey.length + 1).trim());
    }
  }
  if (!name) {
    return;
  }
  const whole = parts.get(-1);
  const ordered = Array.from({ length: parts.size }, (_part, index) =>
    parts.get(index)
  );
  if (whole === undefined && ordered.includes(undefined)) {
    return null;
  }
  return readSession(name, whole ?? ordered.join(""), storage) ?? null;
};
const findSession = (): Session | null | undefined => {
  const storage = openStorage();
  const stored = fromStorage(storage);
  const cookie = fromCookies(storage);
  if (cookie === undefined) {
    return stored;
  }
  const agrees =
    !stored?.user ||
    !cookie?.user ||
    (stored.key === cookie.key && stored.user.id === cookie.user.id);
  return agrees ? cookie : undefined;
};

/** Follow the session that a Supabase client keeps in this browser. */
export const supabaseIdentity = (
  signal: AbortSignal,
  host: IdentityHost,
  apply: ApplyUser
): IdentitySource => {
  let channel: BroadcastChannel | undefined;
  let isApplying = false;
  const use = (session: Session | null | undefined) => {
    if (channel?.name !== session?.key) {
      channel?.close();
      channel = undefined;
      if (session) {
        channel = new BroadcastChannel(session.key);
        // oxlint-disable-next-line no-use-before-define
        channel.addEventListener("message", check, { signal });
      }
    }
    isApplying = true;
    try {
      apply(session === null ? null : session?.user);
    } finally {
      isApplying = false;
    }
  };
  const check = () => {
    if (!isPaused(host)) {
      use(findSession());
    }
  };
  window.addEventListener(
    "storage",
    ({ key }) => {
      if (key === null || key.startsWith("sb-")) {
        check();
      }
    },
    { signal }
  );
  whenVisible(signal, check);
  signal.addEventListener("abort", () => channel?.close());
  return {
    beforeUse() {
      if (isApplying || !host.profileId() || isPaused(host)) {
        return;
      }
      const session = findSession();
      if (session?.user?.id !== host.profileId()) {
        use(session);
      }
    },
    check,
  };
};
