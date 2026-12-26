import { getCookie } from "../jar.js";
import { isFilled } from "./checks.js";

const queryOf = (address: string) =>
  URL.canParse(address) ? new URL(address).searchParams : new URLSearchParams();

export const queryValue = (name: string) => {
  const value = new URLSearchParams(location.search).get(name);
  return isFilled(value) ? value : undefined;
};
/** Switches such as `mboxDebug` work as a cookie or in the current or last address. */
export const isSwitchedOn = (name: string) =>
  isFilled(getCookie(name)) ||
  queryValue(name) !== undefined ||
  isFilled(queryOf(document.referrer).get(name));
