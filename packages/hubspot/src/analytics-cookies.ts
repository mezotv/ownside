import { cookieEntries, writeCookie } from "@ownside/core/cookies";

/** HubSpot names cookie domains by the hash that Google Analytics made popular. */
export const domainHash = (text: string) => {
  let hash = 0;
  for (const character of [...text].toReversed()) {
    const code = character.codePointAt(0) ?? 0;
    // oxlint-disable-next-line no-bitwise -- the hash is defined on bits
    hash = ((hash << 6) & 0xf_ff_ff_ff) + code + (code << 14);
    // oxlint-disable-next-line no-bitwise -- the hash is defined on bits
    const high = hash & 0xf_e0_00_00;
    if (high !== 0) {
      // oxlint-disable-next-line no-bitwise -- the hash is defined on bits
      hash ^= high >> 21;
    }
  }
  return hash;
};

/** Find the part of a host name whose hash is on the list. */
export const knownDomain = (
  host: string,
  hashes: readonly string[],
  isLoose = false
) => {
  const labels = host.split(".");
  for (let index = 0; index < labels.length - 1; index += 1) {
    const name = labels.slice(index).join(".");
    if (hashes.includes(String(domainHash(`.${name}`)))) {
      return `.${name}`;
    }
    // Names without a dot only count for the host, and once for its parent.
    if (
      (index === 0 || (index === 1 && isLoose)) &&
      hashes.includes(String(domainHash(name)))
    ) {
      return name;
    }
  }
  return "";
};

const parentOf = (host: string) => {
  const labels = host.split(".");
  return `.${(labels.length > 2 ? labels.slice(1) : labels).join(".")}`;
};
const minute = 60_000;
export const day = 1440 * minute;

const get = (name: string) => {
  const raw = cookieEntries().find(([key]) => key === name)?.[1] ?? "";
  const text = raw.replaceAll("+", " ");
  try {
    return decodeURI(text);
  } catch {
    return text;
  }
};
/** The cookies of the visitor and of the visit. */
export const analyticsCookies = () => {
  const hashes: string[] = [];
  let domain = "";
  let isHostOnly = false;
  let isSecure = false;
  const set = (name: string, value: string, lifetime?: number) => {
    const text = encodeURI(value);
    const expires =
      lifetime === undefined
        ? ""
        : `Expires=${new Date(Date.now() + lifetime).toUTCString()}; `;
    const rest = `SameSite=Lax${isSecure ? "; Secure" : ""}`;
    const place = !isHostOnly && domain ? `Domain=${domain}; ` : "";
    writeCookie(name, text, `${expires}Path=/; ${place}${rest}`);
    if (place && get(name) !== value) {
      writeCookie(name, text, `${expires}Path=/; ${rest}`);
    }
  };
  return {
    /** Accept a domain, or its hash. Cookies go to the shortest one that covers the page. */
    addDomain(value: string) {
      const hash = value.includes(".") ? String(domainHash(value)) : value;
      const found = knownDomain(location.hostname, [hash], true);
      if (found && (!domain || found.length < domain.length)) {
        domain = found;
      }
      hashes.push(hash);
    },
    get domain() {
      return domain;
    },
    get,
    get hash() {
      return String(domainHash(domain || parentOf(location.hostname)));
    },
    hashes,
    remove(name: string) {
      const place = !isHostOnly && domain ? `; Domain=${domain}` : "";
      writeCookie(name, "", `Max-Age=0; Path=/${place}; SameSite=Lax`);
    },
    set,
    setHostOnly(value: boolean) {
      isHostOnly = value;
    },
    setSecure() {
      isSecure = true;
    },
  };
};
export type AnalyticsCookies = ReturnType<typeof analyticsCookies>;
export const minutes = (count: number) => count * minute;
