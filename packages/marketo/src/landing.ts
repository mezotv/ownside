import { readStorage, writeStorage } from "@ownside/core/storage";

const refreshInterval = 828e5;
const safariVersion = / version\/(?<version>\d+\.\d+)/u;

/** Safari 12.1 and later cap script cookies, so Marketo renews them over HTTP. */
const capsCookies = () => {
  const agent = navigator.userAgent.toLowerCase();
  const version = safariVersion.exec(agent)?.groups?.version;
  return (
    agent.includes("safari") && version !== undefined && Number(version) >= 12.1
  );
};

const readDomain = async (url: string, signal: AbortSignal) => {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    return;
  }
  const reply: { domain?: string | null; isSecure?: boolean } | null =
    await response.json();
  return reply?.domain && reply.domain === String(reply.domain)
    ? { domain: reply.domain, secure: reply.isSecure === true }
    : undefined;
};

/** Ask your Marketo landing page domain to set the visitor cookie with an HTTP response. */
export const renewCookie = async (
  account: string,
  domain: string,
  forced: boolean,
  signal: AbortSignal
) => {
  const suffix = `${account}_${domain}`;
  const domainKey = `_mktoLpDomain_${suffix}`;
  const secureKey = `_mktoSecureLp_${account}`;
  const renewedKey = `_mktoGetCookie_${suffix}`;
  const query = `_mchId=${account}&_mchTd=${domain}`;
  let landing = readStorage("localStorage", domainKey);
  let secure = readStorage("localStorage", secureKey) === "true";
  const renewed = Number(readStorage("localStorage", renewedKey) ?? 0);
  if (
    landing !== null &&
    document.cookie.includes("_mkto_trk=") &&
    renewed &&
    Date.now() - renewed < refreshInterval
  ) {
    return;
  }
  if (!forced && !capsCookies()) {
    return;
  }
  try {
    if (landing === null) {
      const found = await readDomain(
        `${location.protocol}//${account}.mktoutil.com/mktoutil/lpDomain?${query}`,
        signal
      );
      if (!found) {
        return;
      }
      landing = found.domain;
      ({ secure } = found);
      writeStorage("localStorage", domainKey, landing);
      writeStorage("localStorage", secureKey, String(secure));
    }
  } catch {
    return;
  }
  if (!secure) {
    return;
  }
  try {
    const response = await fetch(`https://${landing}/getCookie?${query}`, {
      credentials: "include",
      signal,
    });
    if (response.ok) {
      writeStorage("localStorage", renewedKey, String(Date.now()));
      return;
    }
  } catch {
    // Forget the landing page below so the next page can look it up again.
  }
  for (const key of [domainKey, secureKey, renewedKey]) {
    writeStorage("localStorage", key, null);
  }
};

export const needsRenewal = (forced: boolean) => forced || capsCookies();
