import { forgetCookie } from "@ownside/analytics-js/forget";
import {
  cookieDomains,
  cookieEntries,
  writeCookie,
} from "@ownside/core/cookies";

const lifetime = 7_776_000_000;
const longestClick = 500;
/** The marks that identify which Meta library wrote a cookie. */
const libraryMarks = new Set(["AQ", "Ag", "Aw", "BA", "BQ", "Bg"]);
type Origin = "changed" | "created" | "kept";
const origins = { changed: 3, created: 2, kept: 0 } satisfies Record<
  Origin,
  number
>;
/** Version 1.2.2 of the parameter builder, and how the cookie came about. */
const markOf = (origin: Origin) =>
  btoa(String.fromCodePoint(1, 6, origins[origin], 1, 2, 2))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

interface Identifier {
  created: number;
  domainIndex: number | undefined;
  mark: string | undefined;
  payload: string;
}

/** The raw value. An encoded payload stays encoded, as in the original. */
export const readIdentifier = (name: string) =>
  cookieEntries().find(([key]) => key === name)?.[1] ?? "";

const leadingNumber = (text: string) =>
  Number(/^\d+/u.exec(text)?.at(0) ?? Number.NaN);
const parseIdentifier = (value: string): Identifier | undefined => {
  const parts = value.split(".");
  const [product, index = "", time = "", payload, mark] = parts;
  const domainIndex = leadingNumber(index);
  const created = leadingNumber(time);
  if (
    parts.length < 4 ||
    parts.length > 5 ||
    product !== "fb" ||
    Number.isNaN(domainIndex) ||
    Number.isNaN(created) ||
    !payload ||
    (mark !== undefined && !libraryMarks.has(mark) && mark.length !== 8)
  ) {
    return undefined;
  }
  return { created, domainIndex, mark, payload };
};

interface ChromeWindow extends Window {
  chrome?: object;
  opr?: object;
}
const isChrome = () => {
  const { chrome, navigator, opr }: ChromeWindow = window;
  const { userAgent, vendor } = navigator;
  return (
    Boolean(chrome) &&
    vendor === "Google Inc." &&
    opr === undefined &&
    !userAgent.includes("Edg") &&
    !userAgent.includes("CriOS")
  );
};

const write = (
  name: string,
  { created, domainIndex, payload }: Identifier,
  domain: string,
  mark: string
) => {
  const value = ["fb", domainIndex, created, payload, mark].join(".");
  const expires = new Date(Date.now() + lifetime).toUTCString();
  const sameSite = isChrome() ? "SameSite=Lax; " : "";
  writeCookie(
    name,
    encodeURIComponent(value),
    `expires=${expires}; domain=.${domain}; ${sameSite}path=/`
  );
};

/** Store a new identifier under the widest domain that accepts it. */
const create = (name: string, payload: string) => {
  for (const [index, domain] of cookieDomains(location.hostname, 1).entries()) {
    const identifier: Identifier = {
      created: Date.now(),
      domainIndex: index,
      mark: undefined,
      payload,
    };
    write(name, identifier, domain, markOf("created"));
    if (readIdentifier(name)) {
      return;
    }
  }
};

/** Extend the lifetime of an identifier, or give it another payload. */
const renew = (name: string, identifier: Identifier, origin: Origin) => {
  const domain = cookieDomains(location.hostname, 1)[
    identifier.domainIndex ?? 0
  ];
  if (domain) {
    write(name, identifier, domain, identifier.mark || markOf(origin));
  }
};

const readClick = () => {
  for (const address of [location.href, document.referrer]) {
    const value = /[#&?]fbclid=(?<click>[^#&]*)/u.exec(address)?.groups?.click;
    if (value) {
      return decodeURIComponent(value.replaceAll("+", " "));
    }
  }
};

const collectClick = () => {
  const click = readClick();
  if (click && click.length > longestClick) {
    return;
  }
  const current = parseIdentifier(readIdentifier("_fbc"));
  if (!click) {
    if (current) {
      renew("_fbc", current, "kept");
    }
  } else if (!current) {
    create("_fbc", click);
  } else if (current.payload === click) {
    renew("_fbc", current, "kept");
  } else {
    const { domainIndex } = current;
    const changed = {
      created: Date.now(),
      domainIndex,
      mark: undefined,
      payload: click,
    };
    renew("_fbc", changed, "changed");
  }
};

const randomPart = () => Math.floor(Math.random() * 999_999_999);
const collectBrowser = () => {
  const current = parseIdentifier(readIdentifier("_fbp"));
  if (current) {
    renew("_fbp", current, "kept");
  } else {
    create("_fbp", `${randomPart()}${randomPart()}`);
  }
};

interface AppWindow extends Window {
  webkit?: {
    messageHandlers?: {
      browserProperties?: {
        postMessage: (name: string) => Promise<string | null | undefined>;
      };
    };
  };
}
/** Meta's apps answer this address on Android from these versions on. */
const answersOnAndroid = () => {
  const { userAgent } = navigator;
  if (!userAgent.includes("Android")) {
    return false;
  }
  const version = Number(
    /(?:FBAV|Instagram)[/\s](?<version>\d+)/u.exec(userAgent)?.groups
      ?.version ?? 0
  );
  return userAgent.includes("FB_IAB")
    ? version >= 397
    : userAgent.includes("Instagram") && version >= 264;
};
const askAndroid = async () => {
  const { promise, reject, resolve } = Promise.withResolvers<string>();
  const request = new XMLHttpRequest();
  request.open("GET", "properties://browser/clickID");
  request.addEventListener("load", () => {
    const { responseText, status } = request;
    if (status >= 200 && status < 300 && responseText) {
      resolve(responseText);
    }
  });
  request.addEventListener("error", () => {
    reject(new Error("The app did not answer"));
  });
  request.send();
  return await promise;
};
/** The browser inside Meta's apps knows the click when the address does not. */
const askApp = async () => {
  const { webkit }: AppWindow = window;
  const properties = webkit?.messageHandlers?.browserProperties;
  try {
    if (properties) {
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- This native handler takes only a message.
      return await properties.postMessage("clickID");
    }
    return answersOnAndroid() ? await askAndroid() : undefined;
  } catch {
    // Without an answer there is no click identifier.
  }
};

/** Delete both identifiers, on every domain that can hold them. */
export const forgetIdentifiers = () => {
  for (const name of ["_fbc", "_fbp"]) {
    forgetCookie(name);
  }
};

/** Create or extend the cookies that Meta matches advertisements with. */
export const collectIdentifiers = async (signal: AbortSignal) => {
  collectClick();
  collectBrowser();
  if (!readIdentifier("_fbc")) {
    const click = await askApp();
    if (click && !signal.aborted) {
      create("_fbc", click);
    }
  }
};
