import {
  cookieDomains,
  cookieEntries,
  readCookie,
  writeCookie,
} from "@ownside/core/cookies";
import { readStorage, writeStorage } from "@ownside/core/storage";

import type { CrispOptions } from "./options.js";
import { localArea } from "./stamps.js";

export interface StoredSession {
  id: string;
  token?: string;
}

export interface ResolvedSession {
  merge?: StoredSession;
  session?: StoredSession;
}

const halfYear = 15_768_000;
const goLink =
  /^https:\/\/go\.crisp\.chat\/chat\/resume\/\?target_url=.+&session_id=(?<id>[^&]+)$/u;

const linkedId = /^session_[\w-]+$/u;

const parse = (value: string | null | undefined): StoredSession | undefined => {
  const [id, token] = value?.split(":") ?? [];
  if (!id?.startsWith("session_")) {
    return;
  }
  // Tokens are Base64. The cookie leaves out the padding.
  return token
    ? { id, token: token.padEnd(Math.ceil(token.length / 4) * 4, "=") }
    : { id };
};
const serialize = ({ id, token }: StoredSession) =>
  token ? `${id}:${token.replace(/[=]+$/u, "")}` : id;

const secure = () => location.protocol === "https:";

const writableDomain = (preferred: string | undefined) => {
  if (preferred) {
    return preferred;
  }
  const name = "crisp-client/domain-detect";
  const probe = encodeURIComponent(name);
  for (const domain of cookieDomains(location.hostname)) {
    const attributes = `path=/; domain=.${domain}; samesite=lax`;
    writeCookie(probe, "1", `${attributes}; max-age=10`);
    const accepted = readCookie(probe) === "1";
    writeCookie(probe, "", `${attributes}; max-age=0`);
    if (accepted) {
      return domain;
    }
  }
};

const read = (name: string) => {
  const stored = parse(readCookie(encodeURIComponent(name)));
  if (stored) {
    return stored;
  }
  const expiry = Number(readStorage(localArea, `${name}:e`));
  return expiry > Date.now() ? parse(readStorage(localArea, name)) : undefined;
};

/** The visitor's session, kept in a cookie with a local storage copy. */
export const createSessionCookie = (options: CrispOptions) => {
  const plain = `crisp-client/session/${options.websiteId}`;
  const names = options.tokenId
    ? [`${plain}/${options.tokenId}`, plain]
    : [plain];
  const domain = writableDomain(options.cookieDomain);
  const lifetime = options.cookieExpiry || halfYear;

  const write = (name: string, value: string, age: number) => {
    const isolated = options.crossOriginCookies && secure();
    const attributes = [
      `path=/; max-age=${age}; samesite=${isolated ? "none" : "lax"}`,
      domain && `domain=.${domain.replace(/^\./u, "")}`,
      secure() && "secure",
    ];
    writeCookie(
      encodeURIComponent(name),
      encodeURIComponent(value),
      attributes.filter(Boolean).join("; ")
    );
  };

  return {
    clear() {
      for (const name of names) {
        write(name, "", 0);
        writeStorage(localArea, name, null);
        writeStorage(localArea, `${name}:e`, null);
      }
    },
    /** Choose the session to resume and an anonymous one to move into it. */
    resolve(): ResolvedSession {
      const current = read(names[0] ?? plain);
      const linked =
        options.linkedSessions &&
        new URLSearchParams(location.search).get("crisp_sid");
      const referred =
        options.linkedSessions && goLink.exec(document.referrer)?.groups?.id;
      const forced = [referred, linked].find(
        (id) => id && linkedId.test(id) && id !== current?.id
      );
      if (forced) {
        return { session: { id: forced } };
      }
      const { sessionId, sessionMerge, sessionToken, tokenId } = options;
      if (sessionId) {
        const session = { id: sessionId };
        return {
          session: sessionToken ? { ...session, token: sessionToken } : session,
        };
      }
      const previous = tokenId && sessionMerge ? read(plain) : undefined;
      return {
        ...(current && { session: current }),
        ...(previous && previous.id !== current?.id && { merge: previous }),
      };
    },
    save(session: StoredSession) {
      const value = serialize(session);
      for (const name of names) {
        write(name, value, lifetime);
        writeStorage(localArea, name, value);
        writeStorage(
          localArea,
          `${name}:e`,
          String(Date.now() + lifetime * 1000)
        );
      }
    },
  };
};

/** Remove every Crisp cookie, whichever parent domain it was written for. */
export const clearCookies = (options: CrispOptions) => {
  const preferred = options.cookieDomain?.replace(/^\./u, "");
  const domains = new Set([
    ...(preferred ? [preferred] : []),
    ...cookieDomains(location.hostname),
  ]);
  const scopes = ["", ...[...domains].map((domain) => `; domain=.${domain}`)];
  const site = secure() ? "none; secure" : "lax";
  const names = cookieEntries()
    .map(([name]) => name)
    .filter((name) => name.startsWith(encodeURIComponent("crisp-client/")));
  for (const name of names) {
    for (const scope of scopes) {
      writeCookie(name, "", `path=/; max-age=0; samesite=${site}${scope}`);
    }
  }
};

/** Remember for a while whether this visitor needs the realtime connection. */
export const createSocketFlag = (websiteId: string) => {
  const name = encodeURIComponent(`crisp-client/socket/${websiteId}`);
  const write = (value: string, age: number) =>
    writeCookie(
      name,
      value,
      `path=/; max-age=${age}; samesite=lax${secure() ? "; secure" : ""}`
    );
  return {
    clear: () => write("", 0),
    get off() {
      return cookieEntries().some(
        ([key, value]) => key === name && value === "0"
      );
    },
    set: (needed: boolean) => (needed ? write("1", 172_800) : write("0", 600)),
  };
};
