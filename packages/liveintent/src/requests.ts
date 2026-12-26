import type { Fields } from "@ownside/core/values";

import type { Registration } from "./commands.js";
import { maskEmails } from "./emails.js";
import { hubVersion } from "./endpoints.js";
import type { IdentityPool } from "./identity-pool.js";
import type { CollectedUrl, PageDetails } from "./page.js";
import type { Consent } from "./privacy.js";
import { Query } from "./query.js";
import type { ResolveParameters } from "./types.js";

const longestList = 10;
const hashNames = { md5: "m", sha1: "sh1", sha256: "sh2" };

/** The visitor and page that a request describes. */
export interface Visit {
  consent: Consent;
  domain: string;
  page: PageDetails;
  pageViewId: string;
  pool: IdentityPool;
  /** Missing behind a proxy, which adds it from the request's cookies. */
  visitor: string | undefined;
}
export const appliesText = ({ gdpr }: Consent) => {
  const applies = gdpr?.applies;
  return applies === undefined ? undefined : String(Number(applies));
};

const serialize = (event: Fields) =>
  JSON.stringify(
    Object.fromEntries(
      Object.entries(event).map(([name, value]) => [
        name,
        /^item(?:ids|s)$/iu.test(name) && Array.isArray(value)
          ? value.slice(0, longestList)
          : value,
      ])
    ),
    (_name, value) =>
      Object.prototype.toString.call(value) === "[object String]"
        ? maskEmails(String(value))
        : value
  );

interface CollectDetails extends Visit {
  collected: CollectedUrl;
  decisions: string[];
  event: Fields;
  registration: Registration;
  time: number;
}
export const collectQuery = ({
  collected,
  consent,
  decisions,
  domain,
  event,
  page,
  pageViewId,
  pool,
  registration: { clientDetails, integration },
  time,
  visitor,
}: CollectDetails) => {
  const isApplication = integration.type === "application";
  const query = new Query()
    .add("dtstmp", time)
    .add("aid", isApplication ? integration.appId : undefined)
    .add("did", isApplication ? undefined : integration.distributorId)
    .encoded("se", serialize(event))
    .add("duid", visitor)
    .add("tv", hubVersion)
    .add("pu", collected.url?.href)
    .add("pu_rp", collected.pathRemoved ? "1" : undefined)
    .add("pu_rqp", collected.blocked.join(","));
  for (const [name, value] of pool.partners) {
    query.add(`ext_${name}`, value);
  }
  for (const { md5, sha1, sha256 } of pool.extracted.values()) {
    query.add("scre", `${md5},${sha1},${sha256}`);
  }
  return query
    .add("li_did", decisions.join(","))
    .add("e", pool.emails.map(({ value }) => value).join(","))
    .add("us_privacy", consent.usp)
    .add("wpn", clientDetails.name)
    .add("wpv", clientDetails.version)
    .add("co", clientDetails.collaborator)
    .add("gdpr", appliesText(consent))
    .add("gdpr_consent", consent.gdpr?.text)
    .add("refr", page.referrer)
    .add("gpp_s", consent.gpp?.text)
    .add("gpp_as", consent.gpp?.sections.join(","))
    .add("cd", domain)
    .encoded("cl", page.canonical)
    .add("pv", pageViewId)
    .encoded("pip", pool.ipv4)
    .encoded("pip6", pool.ipv6)
    .toString();
};

/** Parameters that identity resolution and the non-ID request share. */
export const identityQuery = (
  { consent, domain, page, pool, visitor }: Visit,
  extra: ResolveParameters = {}
) => {
  const query = new Query()
    .add("duid", visitor)
    .add("cd", domain)
    .add("pu", page.url && new URL("/", page.url).href)
    .add("gdpr", appliesText(consent))
    .add("gdpr_consent", consent.gdpr?.text)
    .add("us_privacy", consent.usp)
    .add("gpp_s", consent.gpp?.text)
    .add("gpp_as", consent.gpp?.sections.join(","));
  for (const { type, value } of pool.emails) {
    query.add(hashNames[type], value);
  }
  for (const [name, value] of pool.partners) {
    query.add(name, value);
  }
  query.encoded("pip", pool.ipv4).encoded("pip6", pool.ipv6);
  for (const [name, value] of Object.entries(extra)) {
    for (const item of [value].flat()) {
      query.add(name, item);
    }
  }
  return query;
};

/** The path and query that ask for attributes of the visitor. */
export const resolvePath = (
  visit: Visit,
  { integration, resolveSettings }: Registration,
  attributes: string[],
  extra: ResolveParameters | undefined
) => {
  const query = identityQuery(visit, extra);
  if (integration.type !== "application") {
    query.add("did", integration.distributorId);
  }
  for (const attribute of attributes) {
    query.add("resolve", attribute);
  }
  const publisher =
    (integration.type !== "distributor" && integration.publisherId) || "any";
  return `${[resolveSettings.identityPartner, publisher].map(encodeURIComponent).join("/")}?${query}`;
};
