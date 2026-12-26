import { isFlag, isNumber, isPresent } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import {
  adSettings,
  canMeasure,
  developerFields,
  eventFields,
  linkerEvent,
  withoutClicks,
} from "./ad-settings.js";
import { consentFields } from "./advertising-consent.js";
import { isLanding } from "./arrival.js";
import { keepBrowser } from "./browser-cookie.js";
import { meetPartners } from "./click-partners.js";
import { claimJoin } from "./click-storage.js";
import {
  prefixOf,
  readAddress,
  readArrival,
  saveArrival,
  storeArrival,
} from "./clicks.js";
import { advertisingRelease, linkerRelease } from "./context.js";
import type { Context } from "./context.js";
import { encodeQuery } from "./encoding.js";
import type { Query } from "./encoding.js";
import { usesGoogleHost } from "./environment.js";
import { valueOf } from "./event.js";
import type { TagEvent } from "./event.js";
import { linkerSettings } from "./linker-settings.js";
import {
  acceptClicks,
  linkedClicks,
  refreshClicks,
  savedBraids,
  savedClick,
} from "./saved-clicks.js";
import { usageOf } from "./usage.js";
import { textOfValue } from "./values.js";
import { visitQueue } from "./visit-queue.js";
import { newVisitorId } from "./visitor.js";

const addressLimit = 512;
const scriptHost = "www.googletagmanager.com";

/** Members with their own place in the request. */
const known = new Map([
  ["event_id", "evnid"],
  ["ext_client_id", "excid"],
  ["user_id", "uid"],
]);
const elsewhere = new Set(["page_location", "page_referrer", "page_title"]);

const textOf = (value: Value) =>
  isFlag(value) ? `${Number(value)}` : textOfValue(value);

const customFields = (event: TagEvent) => {
  const query: Query = {};
  // Of the values for all events, this request repeats the currency only.
  const { currency } = event.shared;
  const fields = {
    currency,
    ...eventFields(event, (name) => name === "redact_device_info"),
  };
  for (const [name, value] of Object.entries(fields)) {
    if (isPresent(value) && value !== "" && !elsewhere.has(name)) {
      const prefix = isNumber(value) ? "epn" : "ep";
      query[known.get(name) ?? `${prefix}.${name}`] = textOf(value);
    }
  }
  return query;
};

const withoutQuery = (url: string) => url.replace(/[?#].*$/u, "");
const present = (text: string) => (text === "" ? undefined : text);

const sourceDecorations = new Map([
  [2, "2"],
  [4, "3"],
  [6, "1"],
]);

/** The addresses of the page. A page that names its own location hides the query. */
const addressFields = (event: TagEvent, redacts: boolean): Query => {
  const { location: address, referrer } = event.page;
  const own = valueOf(event, "page_location") !== undefined;
  const from = valueOf(event, "page_referrer") !== undefined;
  const url = own ? withoutQuery(address) : address;
  const clean = redacts ? withoutClicks : (text: string) => text;
  return {
    dl: clean(url).slice(0, addressLimit),
    dr: present(clean(from ? withoutQuery(referrer) : referrer)),
  };
};

const arrivalFields = (redacts: boolean): Query => {
  const { dclid, gbraid, gclid, gclsrc, source, sourceDecoration, wbraid } =
    readAddress();
  const direct = gclid ?? dclid;
  const hide = (id?: string) => (id && redacts ? "0" : id);
  return {
    dclid: hide(dclid),
    gad_source: source,
    gad_source_src: sourceDecorations.get(sourceDecoration ?? 0),
    gbraid: direct ? undefined : hide(gbraid),
    gclid: hide(gclid),
    gclsrc,
    wbraid: direct ? undefined : hide(wbraid),
  };
};

const clickFields = (prefix: string, address: Query): Query => {
  const braids = savedBraids(prefix);
  if (!address.gclid && !address.dclid && braids.length > 0) {
    return { gclgb: braids.map(({ click }) => click.id).join(".") };
  }
  return address.wbraid ? {} : { gclaw: savedClick("aw", prefix)?.id };
};

interface PageVisits {
  /** One number for all requests of the page. */
  id: string;
  /** Cookie prefixes that have reported this page. */
  reported: Set<string>;
  watched: Set<string>;
}
const pages = new WeakMap<Context, PageVisits>();
const visitsOf = (context: Context) => {
  const visits = pages.get(context) ?? {
    id: newVisitorId(),
    reported: new Set<string>(),
    watched: new Set<string>(),
  };
  pages.set(context, visits);
  return visits;
};

/** Pass clicks to the other domains of the site, and between pages without cookies. */
const link = (context: Context, event: TagEvent, prefix: string) => {
  const { linker } = context;
  const { domains, forms, fragment } = linkerSettings(event);
  if (domains.length > 0) {
    linker.add({
      domains,
      forms,
      placement: fragment ? "fragment" : "query",
      values: () => (canMeasure(context) ? linkedClicks(prefix) : {}),
    });
  }
  if (adSettings(event).passes) {
    const passes = () => !context.consent.allowed("ad_storage");
    const { dclid, gbraid, gclid, gclsrc, source, wbraid } = readAddress();
    linker.add({
      domains: [location.hostname],
      forms: true,
      parameters: () =>
        passes() ? { dclid, gbraid, gclid, gclsrc, wbraid } : {},
      placement: "query",
      sameHost: true,
      values: () =>
        passes()
          ? Object.fromEntries([
              ["_up", "1"],
              ["_gs", source ?? linker.incoming()._gs],
            ])
          : {},
    });
  }
};

/** The events that open a page. */
const opens = ({ name }: TagEvent) =>
  name === "gtag.config" || name === linkerEvent;

/** Keep the click that led here. Returns the number that joins the hits of a browser. */
export const rememberVisit = (context: Context, event: TagEvent) => {
  const { cookies, links } = adSettings(event);
  if (links) {
    meetPartners(context, event, opens(event));
  }
  if (!links || !canMeasure(context)) {
    return;
  }
  if (opens(event)) {
    const incoming = context.linker.incoming();
    if (linkerSettings(event).accepts) {
      acceptClicks(incoming, cookies);
    }
    const arrival = readArrival();
    const source = arrival.source ?? incoming._gs;
    saveArrival(source ? { ...arrival, source } : arrival, cookies);
    storeArrival(cookies);
    refreshClicks(cookies);
  }
  return keepBrowser(cookies);
};

/** Remember the visit of a config command for one conversion action, which has no page views. */
export const awaitVisit = (
  context: Context,
  event: TagEvent,
  hold: (attempt: () => boolean) => void
) => {
  rememberVisit(context, event);
  if (!canMeasure(context)) {
    hold(() => {
      rememberVisit(context, event);
      return true;
    });
  }
};

export interface VisitOptions {
  /** Left out by the conversion linker, which belongs to no account. */
  account?: string | undefined;
  /** The visitor has just allowed what this event waited for. */
  granted?: boolean;
  /** This event has already claimed the page, before consent. */
  landed?: boolean;
  platform: "be" | "fe";
}

interface Visit {
  address: Query;
  auid?: string | undefined;
  granted: boolean;
  gtm: string;
  landing: boolean;
  platform: "be" | "fe";
}
const describeVisit = (
  context: Context,
  event: TagEvent,
  { address, auid, granted, gtm, landing, platform }: Visit
): Query => {
  const { environment, linker, privacy } = context;
  const { cookies, links, redacts } = adSettings(event);
  const measured = canMeasure(context);
  const { pscdl: _label, ...consent } = consentFields(context, event);
  const title = valueOf(event, "page_title") ?? event.page.title;
  const name = opens(event) ? "page_view" : event.name;
  const linking = event.name === linkerEvent;
  return {
    ...customFields(event),
    ...addressFields(event, redacts && !measured),
    ...address,
    ...(measured && links && clickFields(prefixOf(cookies), address)),
    ...consent,
    ...developerFields(event, platform),
    ...privacy.fields(),
    _tu: linking && !redacts ? undefined : usageOf(event),
    ae: event.container && "g",
    auid,
    dt: measured ? textOfValue(title) : undefined,
    en: granted ? "consent_update" : name,
    "ep.ads_data_redaction": linking ? textOf(redacts) : undefined,
    fmt: "8",
    frm: `${environment.frame}`,
    gcu: granted ? "1" : undefined,
    gtm,
    gtm_up: linker.incoming()._up === "1" ? "1" : undefined,
    lps: landing ? "1" : undefined,
    navt: environment.navigation,
    ncl: links ? undefined : "1",
    rcb: environment.lane,
    rnd: visitsOf(context).id,
    scrsrc: scriptHost,
  };
};

const releaseFor = (
  context: Context,
  event: TagEvent,
  { account, platform }: Pick<VisitOptions, "account" | "platform">
) =>
  account === undefined
    ? linkerRelease(event.container ?? "")
    : advertisingRelease(
        platform,
        context,
        event,
        opens(event) ? account : undefined
      );

/** Tell Google that the visitor was here. Returns whether the event opened the page. */
export const reportVisit = (
  context: Context,
  event: TagEvent,
  { account, granted = false, landed = false, platform }: VisitOptions
) => {
  const { linker, transport } = context;
  const { cookies, links, redacts } = adSettings(event);
  const prefix = prefixOf(cookies);
  const visits = visitsOf(context);
  const measured = canMeasure(context);
  const configures = opens(event);
  const owner = account ?? "";
  if (configures && !visits.watched.has(owner)) {
    visits.watched.add(owner);
    link(context, event, prefix);
  }
  const auid = rememberVisit(context, event);
  const first = landed || (configures && !visits.reported.has(prefix));
  if (first) {
    visits.reported.add(prefix);
  }
  const address = arrivalFields(redacts && !measured);
  const choices = () => encodeQuery(consentFields(context, event));
  const chosen = choices();
  const landing = isLanding(readArrival(), linker.incoming()._up === "1");
  const gtm = releaseFor(context, event, { account, platform });
  const visit: Visit = { address, auid, granted, gtm, landing, platform };
  const query = describeVisit(context, event, visit);
  /** Describe the visit again when the visitor has refused something since. */
  const refresh = (complete: Query): Query => {
    const { apvc, tfd, tft, tid, tids } = complete;
    const allowed = canMeasure(context);
    return choices() === chosen || (allowed && !measured)
      ? complete
      : {
          ...describeVisit(context, event, {
            ...visit,
            address: arrivalFields(redacts && !allowed),
            auid: allowed ? auid : undefined,
          }),
          apvc,
          tfd,
          tft,
          tid,
          tids,
        };
  };
  const send = (waiting: Query) => {
    const complete = refresh(waiting);
    const keeps = measured && canMeasure(context);
    const host = keeps ? "www.google.com" : "pagead2.googlesyndication.com";
    transport.send({
      url: `https://${host}/ccm/collect?${encodeQuery(complete)}`,
    });
    if (keeps && links && first && landing) {
      const { dl, dr, ...rest } = complete;
      const cookieHost = usesGoogleHost()
        ? "www.google.com"
        : "www.googleadservices.com";
      transport.send({
        method: "GET",
        url: `https://${cookieHost}/pagead/set_partitioned_cookie?${encodeQuery({ ...rest, ref: dr, url: dl })}`,
      });
    }
  };
  visitQueue(context).add({
    account,
    first,
    query,
    script: context.scriptOf(owner),
    send,
  });
  // The original notes the time even when it may not send the request.
  if (measured && claimJoin() && links) {
    const { dclid, gclid, gclsrc } = address;
    transport.send({
      url: `https://ad.doubleclick.net/ccm/s/collect?${encodeQuery({ auid, dclid, fmt: "8", gclid, gclsrc, gtm })}`,
    });
  }
  return first;
};
