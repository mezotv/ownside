import { cookieEntries } from "@ownside/core/cookies";
import { compact } from "@ownside/core/values";

const decode = (value: string) => {
  try {
    return decodeURIComponent(value).trim();
  } catch {
    return value;
  }
};
const cookies = (name: RegExp) =>
  cookieEntries()
    .filter(([key]) => name.test(key))
    .map(([, value]) => decode(value))
    .filter((value) => value && value !== "undefined" && value !== "null");

/** Visitor IDs that other vendors on the page keep in cookies. */
export const partnerVisitor = () => {
  const analytics = cookies(/^_ga$/u)[0]?.split(".") ?? [];
  return compact({
    fbc: cookies(/^_fbc$/u)[0],
    fbp: cookies(/^_fbp$/u)[0],
    ga4ClientId:
      analytics.length < 4 ? undefined : analytics.slice(-2).join("."),
    hubspotUtk: cookies(/^hubspotutk$/u)[0],
    intercomVisitorId: cookies(/^intercom-id-[\da-z]+$/iu)[0],
  });
};
export const partnerSession = () =>
  compact({
    ga4SessionId: cookies(/^_ga_[\dA-Z]+$/u)
      .map((value) => value.split(".")[2])
      .find((value) => value && /^\d+$/u.test(value)),
    hubspotSessionId: cookies(/^__hssc$/u)[0]?.split(".")[1],
    intercomSessionId: cookies(/^intercom-session-[\da-z]+$/iu)[0],
  });
