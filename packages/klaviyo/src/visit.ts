import type { Fields } from "@ownside/core/values";
import { isText, parseFields, textOf } from "@ownside/core/values";

import { decode } from "./encoding.js";

const campaign = new Set([
  "utm_campaign",
  "utm_content",
  "utm_id",
  "utm_medium",
  "utm_source",
  "utm_term",
]);
const reserved = new Set([
  "_kx",
  "browser",
  "device",
  "fragment",
  "initial_page_path",
  "kx_present",
  "os",
  "referrer",
  "time",
  "utm_email",
]);
const otherLimit = 10;

/** Read the parameters reported with a visit: campaigns, and ten others. */
const readParameters = () => {
  const found: Fields = {};
  let others = 0;
  for (const [name, value] of new URLSearchParams(location.search)) {
    const isCampaign = campaign.has(name);
    if (isCampaign || (others < otherLimit && !reserved.has(name))) {
      others += isCampaign ? 0 : 1;
      found[name] = value || true;
    }
  }
  return found;
};

const browsers = [
  ["Chrome", "Chrome"],
  ["Firefox", "Firefox"],
  ["Gecko", "Mozilla"],
] as const;
const readBrowser = () => {
  const { userAgent, vendor } = navigator;
  if (!userAgent.includes("Chrome") && vendor.includes("Apple")) {
    return "Safari";
  }
  return browsers.find(([part]) => userAgent.includes(part))?.[1] ?? "";
};

const systems = [
  ["Win", "Windows"],
  ["Mac", "Mac"],
  ["Linux", "Linux"],
] as const;
const readSystem = () => {
  const { platform, userAgent } = navigator;
  if (/iPhone/u.test(userAgent) && !/^(?:Win|Mac)/u.test(platform)) {
    return "iPhone/iPod";
  }
  return systems.find(([part]) => platform.includes(part))?.[1] ?? "";
};

/** The properties of the "Active on Site" event. */
export const describeVisit = (): Fields => {
  const { hash, href, origin, pathname, search } = location;
  const { referrer } = document;
  return {
    ...readParameters(),
    ...(/_kx=[^#&]*/iu.test(search) && { kx_present: true }),
    initial_page_path: pathname,
    ...(hash && { fragment: hash }),
    browser: readBrowser(),
    os: readSystem(),
    page: href,
    ...(referrer &&
      !referrer.includes(origin) && {
        referrer: referrer.replace(/^.*:\/\/(?<host>[^/]+)\/?.*$/u, "$<host>"),
      }),
  };
};

const present = (value: string | undefined): value is string =>
  !["", "null", "undefined", undefined].includes(value);

/** The identity in the older format of email links. */
export const readLegacyIdentity = (fields: Fields): Fields => {
  const email = textOf(fields.kl_email);
  const phone = textOf(fields.kl_phone_number);
  return {
    ...(present(email) && { $email: email }),
    ...(present(phone) && { $phone_number: phone }),
  };
};

const unescape = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};
const parameter = (pattern: RegExp) => {
  const value = pattern.exec(location.search)?.groups?.value;
  return value === undefined ? undefined : unescape(value);
};

const tokenFormat = /^[\w\-=]+\.(?<company>\w+)$/u;
/** The company that issued a token, when the token names one. */
export const companyOf = (token: string) =>
  tokenFormat.exec(token)?.groups?.company;

/** Whether a text can be a token. Addresses can hold anything, and tokens go into others. */
export const isToken = (text: string) => /^[\w.=+/~-]+$/u.test(text);
/** Write a token into an address. Klaviyo leaves the "=" at its end as it is. */
export const encodeToken = (token: string) =>
  encodeURIComponent(token).replaceAll("%3D", "=");

/** Read who followed an email or SMS link. */
export const readLinkIdentity = (company: string): Fields | undefined => {
  const token = parameter(/_kx=(?<value>[^#&]+)/iu);
  if (token !== undefined) {
    const issuer = companyOf(token);
    return !isToken(token) || (issuer && issuer !== company)
      ? {}
      : { _kx: token };
  }
  const legacy = parameter(/_ke=(?<value>[^#&]+)/iu);
  if (legacy !== undefined) {
    const text = decode(legacy);
    const fields = parseFields(text);
    if (!fields) {
      return { $email: text };
    }
    return isText(fields.kl_company_id) && fields.kl_company_id === company
      ? readLegacyIdentity(fields)
      : undefined;
  }
  const email = parameter(/utm_email=(?<value>[^#&]+)/iu);
  return email === undefined ? undefined : { $email: email };
};
