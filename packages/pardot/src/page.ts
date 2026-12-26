import { readCookie, writeCookie } from "@ownside/core/cookies";

const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/**
 * Read a parameter from anywhere in the address, as Pardot does. The name also
 * matches the end of a longer parameter name.
 */
export const readParameter = (name: string, address = location.href) => {
  const start = address.indexOf(`${name}=`);
  return start === -1
    ? null
    : decode(address.slice(start + name.length + 1).split("&", 1)[0] ?? "");
};

/** Store a cookie. Without a number of days, it lasts for the browser session. */
export const storeCookie = (name: string, value: string, days?: number) => {
  let attributes = "";
  if (days !== undefined) {
    const expires = new Date();
    expires.setDate(expires.getDate() + days);
    attributes = `expires=${expires.toUTCString()}; path=/`;
  }
  writeCookie(name, encodeURIComponent(value), attributes);
};

export const deleteCookies = (names: string[]) => {
  for (const name of names) {
    writeCookie(
      name,
      "",
      "expires=Thu, 01 Jan 1970 00:00:00 GMT; max-age=0; path=/"
    );
  }
};

/** Pardot numbers its cookies with the account ID minus this offset. */
export const cookieNames = (accountId: number) => {
  const suffix = accountId - 1000;
  return {
    hash: `visitor_id${suffix}-hash`,
    optIn: `pi_opt_in${suffix}`,
    visitor: `visitor_id${suffix}`,
  };
};

/** Delete the cookies of an account. A stored opt-out stays, because it is the visitor's choice. */
export const forgetAccount = (accountId: number) => {
  const { hash, optIn, visitor } = cookieNames(accountId);
  deleteCookies([hash, visitor]);
  if (readCookie(optIn) !== "false") {
    deleteCookies([optIn]);
  }
};

export type Fields = Record<
  string,
  string | number | boolean | null | undefined
>;

export const buildAddress = (base: string, fields: Fields) => {
  const parameters = new URLSearchParams();
  for (const [name, value] of Object.entries(fields)) {
    if (value !== null && value !== undefined) {
      parameters.set(name, String(value));
    }
  }
  return `${base}?${parameters}`;
};

/** Send a request whose reply is not needed. */
export const report = async (address: string, signal: AbortSignal) => {
  try {
    const response = await fetch(address, { credentials: "include", signal });
    return response.ok ? await response.text() : undefined;
  } catch {
    // The request still reaches Pardot when CORS hides its reply.
  }
};
