import { isNumber, parseFields } from "@ownside/core/values";

/** A token this close to its end is no longer used. */
export const leeway = 30_000;

export interface Lifetime {
  end: number;
  start: number;
}

/** Read when a JSON Web Token begins and ends. The signature is Klaviyo's to check. */
export const readLifetime = (token: string): Lifetime | undefined => {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts.every((part) => /^[\w-]+$/u.test(part))) {
    return;
  }
  const text = (parts[1] ?? "").replaceAll("-", "+").replaceAll("_", "/");
  let claims;
  try {
    claims = parseFields(atob(text));
  } catch {
    return;
  }
  const { exp, iat } = claims ?? {};
  return isNumber(exp) && isNumber(iat)
    ? { end: exp * 1000, start: iat * 1000 }
    : undefined;
};
