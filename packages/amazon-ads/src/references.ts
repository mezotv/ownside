import { cookieText, dropCookie, hasCookie, putCookie } from "./cookies.js";

const cookie = "amznAref";
const parameter = "aref";
const lifetime = 30 * 86_400_000;
const limit = 147;
/** Regions where ad references may be kept in a cookie. */
const storing = new Set(["NA", "FE"]);

/** The start of the page view, which dates an ad reference. */
const pageStart = () =>
  performance.timeOrigin ? Math.ceil(performance.timeOrigin) : Date.now();

type Entry = readonly [token: string, time: number];
const parse = (text: string | undefined): Entry[] =>
  text
    ? text.split("|").map((pair) => {
        const [token = "", time] = pair.split(".");
        return [token, Number(time)] as const;
      })
    : [];
const format = (entries: Entry[]) =>
  entries.map((entry) => entry.join(".")).join("|");
const fresh = (entries: Entry[]) => {
  const oldest = pageStart() - lifetime;
  return entries.filter(([, time]) => time > oldest);
};
const current = () =>
  new URLSearchParams(window.location.search).get(parameter);

/** Ad references from the landing page address, kept for 30 days outside Europe. */
export class AdReferences {
  private saved = false;

  constructor(signal: AbortSignal) {
    window.addEventListener(
      "load",
      () => {
        this.saved = false;
      },
      { signal }
    );
  }
  save(region: string, consentKnown: boolean) {
    const token = current();
    if (consentKnown || this.saved || !token || !storing.has(region)) {
      return;
    }
    const earlier = parse(cookieText(cookie));
    if (earlier.length >= limit) {
      earlier.pop();
    }
    const now = pageStart();
    putCookie(cookie, format([[token, now], ...earlier]), now + lifetime);
    this.saved = true;
  }
  removeExpired() {
    const text = cookieText(cookie);
    if (!text) {
      return;
    }
    const entries = fresh(parse(text));
    const [newest] = entries;
    if (newest) {
      putCookie(cookie, format(entries), newest[1] + lifetime);
    } else {
      dropCookie(cookie);
      this.saved = false;
    }
  }
}

/** The references that an event reports, and where they came from. */
export const reportedReferences = (region: string, addressOnly: boolean) => {
  const token = current();
  const visit: Entry[] = token ? [[token, pageStart()]] : [];
  if (addressOnly || region === "EU") {
    return token ? { source: "url", text: format(visit) } : undefined;
  }
  if (!storing.has(region)) {
    return;
  }
  const kept = fresh(parse(cookieText(cookie)));
  const others = kept.filter(([entry]) => entry !== token);
  if (token) {
    return {
      source: others.length > 0 ? "urlAndCookie" : "url",
      text: format([...visit, ...others]),
    };
  }
  return kept.length > 0 ? { source: "cookie", text: format(kept) } : undefined;
};

export const forgetReferences = () => {
  if (hasCookie(cookie)) {
    dropCookie(cookie);
  }
};
