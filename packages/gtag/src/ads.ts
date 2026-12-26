import { adSettings, canMeasure } from "./ad-settings.js";
import {
  conversionFields,
  describeEvent,
  remarketingClicks,
  remarketingData,
  remarketingOlderClicks,
} from "./ads-request.js";
import { consentFields } from "./advertising-consent.js";
import { keepSession, savedBrowser, savedSession } from "./browser-cookie.js";
import { trackCalls } from "./calls.js";
import { limited, prefixOf } from "./clicks.js";
import { heldWork } from "./consent-changes.js";
import type { Context, Destination } from "./context.js";
import { encodeQuery } from "./encoding.js";
import type { Query } from "./encoding.js";
import { usesGoogleHost } from "./environment.js";
import { valueOf } from "./event.js";
import type { TagEvent } from "./event.js";
import { savedClick } from "./saved-clicks.js";
import type { AdvertisingSettings } from "./settings.js";
import { usageOf } from "./usage.js";
import { certainUser } from "./user-data.js";
import { userEncoder } from "./user-encoder.js";
import { describeUserHit, leadHit, webHits } from "./user-hits.js";
import { knownUser, suppliedData } from "./user-match.js";
import { isTrue, textOfValue } from "./values.js";
import { awaitVisit, rememberVisit, reportVisit } from "./visit-request.js";
import { newVisitorId } from "./visitor.js";

const services = "https://www.googleadservices.com/pagead/conversion";
const google = "https://www.google.com";
const cookieless = "https://pagead2.googlesyndication.com/pagead/conversion";
const audiences =
  "https://googleads.g.doubleclick.net/pagead/viewthroughconversion";

/** The transaction ID comes from the page, or the tag has made one. */
const orderSources = { made: "3", page: "1" };
const madeOrder = 12;

/** What hits to the alternative addresses add. */
const cookiePresent = { ct_cookie_present: "1", gcp: "1" };

/** Remarketing hits that follow a later grant describe the event and not the page. */
const withoutPage = ({
  ref: _ref,
  tiba: _title,
  top: _top,
  u_h: _height,
  u_w: _width,
  url: _url,
  ...query
}: Query): Query => query;

const labelOf = ({ targets }: TagEvent) =>
  targets.flatMap((target) => target.split("/").slice(1, 2))[0];

const measuresAudience = (event: TagEvent) => {
  const wanted =
    event.name !== "gtag.config" ||
    (valueOf(event, "aw_remarketing") !== false &&
      valueOf(event, "send_page_view") !== false);
  const label = labelOf(event);
  return (
    wanted &&
    (label === undefined || isTrue(valueOf(event, "aw_remarketing_only")))
  );
};

/** Only the first hit tells which settings an event brings with it. */
const laterUsage = (event: TagEvent): Query => ({
  _tu: usageOf({ ...event, fields: {} }),
});

/** A Google Ads account. */
export const ads = (
  context: Context,
  { account, userData }: AdvertisingSettings & { account: string }
): Destination => {
  const { consent, transport } = context;
  const number = account.replace(/^AW-/u, "");
  const held = heldWork(context);
  const users = userEncoder(context);
  let latest: TagEvent | undefined;

  const describe = (event: TagEvent, now: number) => {
    const auid = rememberVisit(context, event);
    return describeEvent(context, event, {
      account,
      now,
      ...(auid && { auid }),
    });
  };
  const personalizes = (event: TagEvent) =>
    canMeasure(context) &&
    consent.personalizes(
      valueOf(event, "allow_ad_personalization_signals") !== false
    );
  const remarket = (
    event: TagEvent,
    { isLater = false, resumed = false } = {}
  ) => {
    const now = Date.now();
    const { gcs: _states, ...described } = {
      ...describe(event, now),
      ...remarketingOlderClicks(event),
      ...(isLater && laterUsage(event)),
    };
    const query = resumed ? withoutPage(described) : described;
    const label = labelOf(event);
    for (const [index, data] of remarketingData(event).entries()) {
      const shared = {
        ...query,
        data,
        label,
        random: `${now + index}`,
      };
      transport.send({
        method: "GET",
        url: `${audiences}/${number}/?${encodeQuery({ ...shared, ept: "9", fmt: "4" })}`,
      });
      // The second address receives the first kind of business only.
      if (index === 0) {
        transport.send({
          url: `${google}/rmkt/collect/${number}/?${encodeQuery({
            ...shared,
            ...remarketingClicks(event),
            ept: "68",
            fmt: "8",
            gcp: "5",
          })}`,
        });
      }
    }
  };
  /** Join the conversions of one visit, once an account of the page uses them. */
  const sessionFields = (event: TagEvent): Query => {
    const { cookies, links } = adSettings(event);
    const keeps = userData && suppliedData(event) !== null;
    if (!links || !canMeasure(context)) {
      return {};
    }
    const session = keeps
      ? keepSession(cookies)
      : savedSession(prefixOf(cookies));
    if (!session) {
      return {};
    }
    const order = valueOf(event, "transaction_id");
    return order
      ? { ecsid: session, oid: textOfValue(order), oidsrc: orderSources.page }
      : {
          _tu: usageOf(event, [madeOrder]),
          ecsid: session,
          oid: `GG_${newVisitorId()}`,
          oidsrc: orderSources.made,
        };
  };
  /** Report the contact details of an event that is no conversion, if there are any. */
  const identify = (event: TagEvent) => {
    const user = userData && knownUser(context, event, userData);
    if (!user || user.details.length === 0) {
      return false;
    }
    const { cookies } = adSettings(event);
    // Contact details on their own join a visit, but do not start one.
    const auid = event.onlyContacts
      ? savedBrowser(prefixOf(cookies), cookies)
      : rememberVisit(context, event);
    const query = describeUserHit(context, event, auid);
    const session =
      event.onlyContacts && !auid ? undefined : keepSession(cookies);
    const isLead = event.name === "form_submit";
    const report = (send: (match: Query) => void) => (match: Query) => {
      // Without consent for the contact details there is nothing to report.
      if (canMeasure(context)) {
        send({ ...consentFields(context, event), ...match });
      }
    };
    const sendEvent = report((match) => {
      for (const hit of webHits(
        number,
        {
          ...query,
          ...match,
          ...(isLead && laterUsage(event)),
        },
        { name: event.name, session }
      )) {
        transport.send(hit);
      }
    });
    users.encode(user, sendEvent);
    if (isLead) {
      const sendLead = report((match) =>
        transport.send(leadHit(number, { ...query, ...match }))
      );
      users.encode(certainUser(user), sendLead);
    }
    return true;
  };
  const deliver = (query: Query, done?: () => void) => {
    // Pages may send a session of their own, which this order source tells apart.
    if (query.oidsrc !== undefined) {
      transport.send({
        url: `${usesGoogleHost() ? google : "https://www.googleadservices.com"}/ccm/conversion/${number}/?${encodeQuery({ ...query, fmt: "8" })}`,
      });
    }
    if (usesGoogleHost()) {
      const url = `${google}/pagead/1p-conversion/${number}/?${encodeQuery({ ...query, ept: "8", fmt: "8" })}`;
      transport.send({ url }, done);
      transport.send({
        url: `${audiences}/${number}/?${encodeQuery({ ...query, ept: "9", fmt: "8" })}`,
      });
      return;
    }
    transport.send(
      {
        fallback: {
          url: `${google}/pagead/1p-conversion/${number}/?${encodeQuery({ ...query, ...cookiePresent, ept: "8", fmt: "8" })}`,
        },
        method: "GET",
        readable: true,
        url: `${services}/${number}/?${encodeQuery({ ...query, ept: "5", fmt: "7" })}`,
      },
      done
    );
  };
  const convert = (
    event: TagEvent,
    label: string,
    { done, granted = false }: { done?: () => void; granted?: boolean }
  ) => {
    const now = Date.now();
    const alternative = usesGoogleHost();
    const query: Query = {
      ...describe(event, now),
      ...conversionFields(context, event, { label, now }),
      ...sessionFields(event),
      ...(alternative
        ? { ...cookiePresent, hn: "www.google.com" }
        : { category: "acrcp_v1_512" }),
      gcu: granted ? "1" : undefined,
    };
    if (!canMeasure(context)) {
      const url = `${cookieless}/${number}/?${encodeQuery({ ...query, ept: "6", fmt: "8" })}`;
      const fallback = {
        url: `${google}/pagead/uconversion/${number}/?${encodeQuery({ ...query, ct_cookie_present: undefined, ept: "66", fmt: "8", gcp: "4" })}`,
      };
      transport.send({ fallback, url }, done);
      return;
    }
    const user = userData && knownUser(context, event, userData);
    users.encode(user, (match) => {
      if (canMeasure(context)) {
        // The visitor may have changed another choice while the hashes were made.
        deliver({ ...query, ...consentFields(context, event), ...match }, done);
      } else {
        // The visitor refused while the hashes were made.
        convert(event, label, { ...(done && { done }), granted });
      }
    });
  };

  return {
    flush() {
      // Every hit leaves at once.
    },
    handle(event, done) {
      if (event.onlyContacts) {
        if (canMeasure(context)) {
          identify(event);
        }
        done();
        return;
      }
      latest = event;
      const label = labelOf(event);
      if (event.name === "gtag.config" && label !== undefined) {
        awaitVisit(context, event, held.hold);
        trackCalls(context, event, account);
        done();
        return;
      }
      const remarketingOnly = isTrue(valueOf(event, "aw_remarketing_only"));
      const converts =
        event.name !== "gtag.config" && label !== undefined && !remarketingOnly;
      let measured = canMeasure(context);
      let first = false;
      let identified = false;
      if (converts) {
        convert(event, label, { done });
      } else {
        first = reportVisit(context, event, { account, platform: "be" });
        if (event.name === "gtag.config") {
          trackCalls(context, event, account);
        }
        if (measured && event.name !== "gtag.config" && label === undefined) {
          identified = identify(event);
        }
        done();
      }
      const audience = measuresAudience(event);
      let remarketed = !audience;
      const personalized = personalizes(event);
      if (audience && personalized) {
        remarket(event, { isLater: identified });
        remarketed = true;
      }
      if (measured && remarketed) {
        return;
      }
      held.hold(() => {
        if (!measured) {
          measured = true;
          if (converts) {
            convert(event, label, { granted: true });
          } else if (event.name === "gtag.config") {
            reportVisit(context, event, {
              account,
              granted: true,
              landed: first,
              platform: "be",
            });
          }
        }
        if (!remarketed && personalizes(event)) {
          remarketed = true;
          remarket(event, { isLater: identified, resumed: true });
        }
        return remarketed;
      });
    },
    leave: users.leave,
    read(name) {
      if (!latest) {
        return;
      }
      const { cookies } = adSettings(latest);
      return name === "gclid"
        ? savedClick("aw", prefixOf(limited(cookies)))?.id
        : valueOf(latest, name);
    },
    restore() {
      // The page view of a restored page is behind a switch of Google.
    },
  };
};
