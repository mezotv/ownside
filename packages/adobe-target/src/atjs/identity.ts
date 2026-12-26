import { getCookie, removeCookie, setCookie } from "../jar.js";
import { createId, isFilled } from "./checks.js";
import type { OptIn } from "./opt-in.js";
import { queryValue } from "./presence.js";
import type { Config } from "./settings.js";

const jarName = "mbox";
const clusterName = "mboxEdgeCluster";
const checkName = "at_check";
export const qaCookie = "at_qa_mode";
export const previewCookie = "at_preview_mode";

interface Entry {
  /** Seconds since 1970. */
  expires: number;
  value: string;
}
const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};
/** The number becomes part of a host name, and anybody can write the cookie. */
const knownCluster = () => {
  const cluster = getCookie(clusterName) ?? "";
  return /^\d+$/u.test(cluster) ? cluster : "";
};
/** One cookie holds the session and the visitor, each with its own expiry. */
const readJar = () => {
  const now = Math.ceil(Date.now() / 1000);
  const entries = new Map<string, Entry>();
  for (const part of (getCookie(jarName) ?? "").split("|")) {
    const [name = "", value = "", moment = ""] = part.split("#");
    const expires = Number(moment);
    if (moment && now <= expires) {
      entries.set(decode(name), { expires, value: decode(value) });
    }
  }
  return entries;
};
export const cookieOptions = (config: Config, expires?: Date) => ({
  ...(config.cookieDomain && { domain: config.cookieDomain }),
  ...(expires && { expires }),
  ...(config.secureOnly && { sameSite: "None", secure: true }),
});

/** Test cookies by writing one, as Target needs them for its session. */
export const acceptsCookies = (config: Config) => {
  setCookie(checkName, "true", cookieOptions(config));
  const accepted = getCookie(checkName) === "true";
  // Without a domain this only deletes the cookie of the exact host, as in Target.
  removeCookie(checkName);
  return accepted;
};

/** The session, the visitor and the data center that knows the visitor. */
export const createIdentity = (
  settings: () => Config,
  optIn: OptIn,
  signal: AbortSignal
) => {
  const fallback = createId();
  const store = (name: string, value: string, lifetime: number) => {
    const config = settings();
    const entries = readJar();
    const expires = Math.ceil((lifetime + Date.now()) / 1000);
    entries.set(name, { expires, value });
    const last = Math.max(
      ...[...entries.values()].map((entry) => entry.expires)
    );
    const text = [...entries]
      .map(([key, entry]) =>
        [
          encodeURIComponent(key),
          encodeURIComponent(entry.value),
          entry.expires,
        ].join("#")
      )
      .join("|");
    setCookie(jarName, text, cookieOptions(config, new Date(last * 1000)));
  };
  return {
    cluster() {
      return settings().overrideMboxEdgeServer ? knownCluster() : "";
    },
    deviceId: () => readJar().get("PC")?.value ?? "",
    /** Keep the visitor ID of an answer, and the data center that it names. */
    remember(id: string | undefined) {
      if (signal.aborted) {
        return;
      }
      const config = settings();
      if (isFilled(id)) {
        store("PC", id, config.deviceIdLifetime);
      }
      if (!config.overrideMboxEdgeServer) {
        return;
      }
      const cluster =
        knownCluster() ||
        /\.(?<cluster>\d+)_\d+/u.exec(id ?? "")?.groups?.cluster;
      if (cluster) {
        const end = Date.now() + config.overrideMboxEdgeServerTimeout;
        setCookie(clusterName, cluster, cookieOptions(config, new Date(end)));
      }
    },
    sessionId() {
      if (signal.aborted || !optIn.allowsTarget()) {
        return fallback;
      }
      const stored = readJar().get("session")?.value;
      const chosen =
        queryValue("mboxSession") ?? (isFilled(stored) ? stored : fallback);
      store("session", chosen, settings().sessionIdLifetime);
      return readJar().get("session")?.value ?? "";
    },
  };
};
export type Identity = ReturnType<typeof createIdentity>;

export const cookieNames = [
  jarName,
  clusterName,
  checkName,
  qaCookie,
  previewCookie,
];
/** Delete every cookie of this library when the visitor withdraws consent. */
export const forgetCookies = ({
  cookieDomain,
}: Pick<Config, "cookieDomain">) => {
  for (const name of cookieNames) {
    removeCookie(name);
    if (cookieDomain) {
      removeCookie(name, cookieDomain);
    }
  }
};
