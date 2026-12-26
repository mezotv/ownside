import { later } from "@ownside/core/client";

import { read } from "./store.js";

const interval = 600;

/** The visitor's choice about advertising in CookieYes. Undefined if the page does not use it. */
const choice = (isPresent: boolean) => {
  const single = read("cookieyes-advertisement");
  if (single) {
    return single === "yes";
  }
  const all = read("cookieyes-consent");
  if (all) {
    const advertising = all
      .split(",")
      .map((entry) => entry.split(":").map((part) => part.trim()))
      .findLast(([name, value]) => name === "advertisement" && value)?.[1]
      ?.toLowerCase();
    return advertising === "yes" || advertising === "allow";
  }
  return isPresent ? false : undefined;
};

/** Run work once CookieYes permits advertising, or at once if the page does not use it. */
export const whenPermitted = (signal: AbortSignal, work: () => void) => {
  const isPresent = Boolean(
    document.querySelector('script[src*="cdn-cookieyes.com"]')
  );
  const check = () => {
    if (choice(isPresent) === false) {
      later(signal, interval, check);
    } else {
      work();
    }
  };
  check();
};

/** The caller checks the signal afterwards, because an abort also ends the wait. */
export const cookieYesGrant = (signal: AbortSignal) => {
  const { promise, resolve } = Promise.withResolvers<null>();
  signal.addEventListener("abort", () => resolve(null), { once: true });
  whenPermitted(signal, () => resolve(null));
  return promise;
};
