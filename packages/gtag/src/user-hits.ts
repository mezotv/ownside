import { adSettings, developerFields } from "./ad-settings.js";
import { sourceFields } from "./ads-request.js";
import { consentFields } from "./advertising-consent.js";
import { prefixOf } from "./clicks.js";
import { advertisingRelease } from "./context.js";
import type { Context } from "./context.js";
import { encodeQuery } from "./encoding.js";
import type { Query } from "./encoding.js";
import { valueOf } from "./event.js";
import type { TagEvent } from "./event.js";
import { olderClicks, savedBraids, savedClick } from "./saved-clicks.js";
import type { Hit } from "./transport.js";
import { usageOf } from "./usage.js";
import { textOfValue } from "./values.js";

const google = "https://www.google.com";
/** An address without the cookies of the main domain, for browsers that block it. */
const alternative = "https://google.com";
/** The hit describes the event, and is no conversion. */
const webEvent = "6";
/** The contact details come from a tag of a container. */
const fromTag = "4";

const clickFields = (event: TagEvent): Query => {
  const { cookies, links } = adSettings(event);
  if (!links) {
    return {};
  }
  const prefix = prefixOf(cookies);
  const braids = savedBraids(prefix);
  const click = savedClick("aw", prefix)?.id;
  return {
    ...sourceFields(prefix, Date.now()),
    ...olderClicks(prefix),
    ...(braids.length > 0
      ? {
          gclgb: braids.map((braid) => braid.click.id).join("."),
          gclgb_src: braids.map(() => "0_1").join("."),
        }
      : { gclaw: click, gclaw_src: click && "0_1" }),
  };
};

/** What the hits with contact details have in common. */
export const describeUserHit = (
  context: Context,
  event: TagEvent,
  auid?: string
): Query => {
  const { environment, linker, privacy } = context;
  const user = valueOf(event, "user_id");
  return {
    ...environment.hints,
    ...consentFields(context, event),
    ...developerFields(event),
    ...privacy.fields(),
    ...clickFields(event),
    _tu: usageOf(event),
    auid,
    frm: `${environment.frame}`,
    ...(event.onlyContacts && { "gap.fsrc": fromTag }),
    gtm: advertisingRelease("be", context, event),
    gtm_up: linker.incoming()._up === "1" ? "1" : undefined,
    rcb: environment.lane,
    userId: user ? textOfValue(user) : undefined,
  };
};

const attempt = (address: string, query: Query, fallback?: Hit): Hit => ({
  fallback: {
    ...(fallback && { fallback }),
    image: true,
    url: `${address}?${encodeQuery({ ...query, fmt: "3" })}`,
  },
  url: `${address}?${encodeQuery({ ...query, fmt: "8" })}`,
});

/** The event with its contact details, which Google matches with later conversions. */
export const webHits = (
  number: string,
  query: Query,
  { name, session }: { name: string; session: string | undefined }
): Hit[] => {
  const fields = { ...query, ec_f: webEvent, ecsid: session, en: name };
  const path = `/ccm/form-data/${number}`;
  return [
    attempt(`${google}/pagead/form-data/${number}`, fields),
    attempt(
      `${google}${path}`,
      fields,
      attempt(`${alternative}${path}`, fields)
    ),
  ];
};

/** A submitted form, for enhanced conversions for leads. */
export const leadHit = (number: string, query: Query): Hit => {
  const path = `/pagead/form-data/${number}`;
  return attempt(
    `${google}${path}`,
    query,
    attempt(`${alternative}${path}`, query)
  );
};
