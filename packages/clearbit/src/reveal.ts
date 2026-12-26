import { isFields, parseFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

interface Host extends Window {
  revealCallback?: (company: Fields) => void;
}
/** Take the record out of `revealCallback({...})`, or read it as plain JSON. */
const parseReveal = (text: string) =>
  parseFields(text) ??
  parseFields(text.slice(text.indexOf("(") + 1, text.lastIndexOf(")")));

/** Look up the company behind the visitor's network. */
export const lookUpCompany = async (
  signal: AbortSignal,
  address: string,
  publishableKey: string,
  onReveal: ((company: Fields) => void) | undefined
) => {
  const url = new URL(address);
  url.searchParams.set("authorization", publishableKey);
  url.searchParams.set("callback", "revealCallback");
  let company: Fields | undefined;
  try {
    const response = await fetch(url, { credentials: "omit", signal });
    company = response.ok ? parseReveal(await response.text()) : undefined;
  } catch {
    // The page works without the company.
  }
  if (isFields(company) && !signal.aborted) {
    const host: Host = window;
    onReveal?.(company);
    host.revealCallback?.(company);
  }
};
