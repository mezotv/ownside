import { every, later } from "@ownside/core/client";
import { request } from "@ownside/core/request";
import { readStorage, writeStorage } from "@ownside/core/storage";
import {
  fieldsOf,
  isText,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";

import { consentFields } from "./advertising-consent.js";
import { analyticsClicks } from "./analytics-clicks.js";
import type { Context } from "./context.js";
import { encodeQuery } from "./encoding.js";
import type { Query } from "./encoding.js";
import { valueOf } from "./event.js";
import type { TagEvent } from "./event.js";
import { formatNumber, phoneNumbers } from "./phone-numbers.js";
import { savedClick } from "./saved-clicks.js";
import { listOfValues, textOfValue } from "./values.js";

const refreshPeriod = 300_000;
const refreshDuration = 10_800_000;
const experiment = "2";
const anyCountry = "ZZ";

interface Conversion {
  account: string;
  country: string;
  label: string;
}

/** Find the conversion action that counts the calls of a config command. */
const conversionOf = (
  event: TagEvent,
  account: string
): Conversion | undefined => {
  const [first = ""] = event.targets;
  const [, configured] = first.split("/");
  const wanted = valueOf(event, "phone_conversion_ids");
  if (!Array.isArray(wanted)) {
    return configured
      ? { account, country: anyCountry, label: configured }
      : undefined;
  }
  const targets = wanted.map((target) => textOfValue(target).split("/"));
  const applies = targets.some(
    ([id, label]) =>
      id === account && (configured === undefined || label === configured)
  );
  const country = valueOf(event, "phone_conversion_country_code");
  const [id, label] =
    targets.find(([name, action]) => name?.startsWith("AW-") && action) ?? [];
  return applies && id && label && isText(country) && country
    ? { account: id, country, label }
    : undefined;
};

interface ForwardingNumber {
  duration: number;
  formatted?: string | undefined;
  number?: string | undefined;
  period: number;
}

/** Where the page can read how the last replacement went. */
interface StatusHost extends Window {
  google_wcc_status?: string;
}
const reportStatus = (status: string) => {
  // SAFETY: Google documents this global for pages that check their setup.
  (window as StatusHost).google_wcc_status = status;
};
const problems = new Map([
  [2, "no ad click"],
  [4, "not tracked"],
  [8, "temporary error"],
]);

/** Ask Google for a number that forwards calls to the business. */
const askNumber = async (
  url: string,
  signal: AbortSignal
): Promise<ForwardingNumber> => {
  const { status, text } = await request({ method: "GET", signal, url });
  const reply = status === 200 ? fieldsOf(parseFields(text)) : {};
  const problem = numberOf(reply.errorCode);
  if (problem) {
    reportStatus(problems.get(problem) ?? `error #${problem}`);
  }
  const number = textOf(reply.phoneNumber);
  return {
    duration: numberOf(reply.refreshDuration) || refreshDuration,
    formatted: textOf(reply.formattedPhoneNumber),
    number: number && /^\+?\d+$/u.test(number) ? number : undefined,
    period: numberOf(reply.refreshPeriod) || refreshPeriod,
  };
};

const addressOf = (
  { account, country, label }: Conversion,
  destination: string,
  shared: Query
) => {
  const query = encodeQuery({
    ...shared,
    cc: country,
    cl: label,
    ct_eid: experiment,
    dn: destination.replaceAll(/[^\da-z]/giu, ""),
    gac: analyticsClicks("click"),
    gclaw: savedClick("aw", "_gcl")?.id,
    gclid: new URLSearchParams(location.search).get("gclid") || undefined,
    ref: document.referrer || undefined,
  });
  return `https://www.googleadservices.com/pagead/conversion/${account.replace("AW-", "")}/wcm?${query}`;
};

/** The address of the first request, which a browser repeats to keep its number. */
const cachedAddress = (key: string, now = Date.now()) =>
  Number(readStorage("localStorage", `${key}_expiresAt`)) >= now
    ? readStorage("localStorage", key)
    : null;
const cacheAddress = (key: string, url: string, expires: number) => {
  if (cachedAddress(key) === null) {
    writeStorage("localStorage", `${key}_expiresAt`, `${expires}`);
    writeStorage("localStorage", key, url);
  }
};

/** A repeated address keeps its number but reports the consent of this moment. */
const withConsent = (url: string, current: Query) => {
  const address = new URL(url);
  const { searchParams } = address;
  const changes = Object.entries(current).filter(
    ([name, value]) => (searchParams.get(name) ?? undefined) !== value
  );
  for (const [name, value] of changes) {
    if (value === undefined) {
      searchParams.delete(name);
    } else {
      searchParams.set(name, value);
    }
  }
  return changes.length > 0 ? address.href : url;
};

type Receiver = (formatted: string, number: string) => void;

/** Show a forwarding number and renew it while the visitor reads the page. */
const forwardCalls = (
  { consent, signal }: Context,
  conversion: Conversion,
  {
    alloc,
    describeConsent,
    destination,
    receive,
    renews,
    target,
  }: {
    alloc: string | undefined;
    describeConsent: () => Query;
    destination: string;
    receive?: Receiver | undefined;
    renews: boolean;
    target?: string;
  }
) => {
  const page = phoneNumbers(signal, reportStatus);
  let shown = destination;
  const place = (text: string, number: string) => {
    if (receive) {
      reportStatus("success");
      receive(text, number);
    } else if (target) {
      page.show(target, text, number);
    } else {
      page.replace(shown, text, number);
    }
    shown = text;
  };
  const restore = () => {
    if (!receive && page.linked !== undefined && shown !== destination) {
      place(destination, page.linked);
    }
  };
  const key = `${conversion.label},${destination.replaceAll(/[^\da-z]/giu, "")}`;
  const renew = async () => {
    const current = describeConsent();
    const known = cachedAddress(key);
    const url =
      known === null
        ? addressOf(conversion, destination, { alloc, ...current })
        : withConsent(known, current);
    const reply = await askNumber(url, signal);
    // The visitor may have refused while Google was answering.
    if (!signal.aborted && consent.allowed("ad_storage")) {
      cacheAddress(key, url, Date.now() + reply.duration);
      if (reply.number && reply.formatted) {
        place(
          formatNumber(reply.number, destination, reply.formatted),
          reply.number
        );
      }
    }
    return reply;
  };
  const renewLater = () => {
    if (
      consent.allowed("ad_storage") &&
      (!document.hidden || receive !== undefined)
    ) {
      void renew();
    }
  };
  void (async () => {
    const { duration, period } = await renew();
    if (!renews || signal.aborted) {
      return;
    }
    const renewing = new AbortController();
    const active = AbortSignal.any([signal, renewing.signal]);
    every(active, period, renewLater);
    document.addEventListener(
      "visibilitychange",
      () => {
        if (!document.hidden) {
          restore();
        }
        renewLater();
      },
      { signal: active }
    );
    later(signal, duration, () => {
      renewing.abort();
      later(signal, 2 * period, restore);
    });
  })();
  signal.addEventListener(
    "abort",
    () => {
      if (!receive && shown !== destination) {
        place(destination, page.linked ?? destination);
      }
      Reflect.deleteProperty(window, "google_wcc_status");
    },
    { once: true }
  );
};

/** Count calls to the phone number of a config command as conversions. */
export const trackCalls = (
  context: Context,
  event: TagEvent,
  account: string
) => {
  const { consent } = context;
  const [destination] = listOfValues(valueOf(event, "phone_conversion_number"));
  const conversion = conversionOf(event, account);
  if (!destination || !conversion) {
    return;
  }
  const options = valueOf(event, "phone_conversion_options");
  const { alloc, autoRefresh } = fieldsOf(options);
  const target = valueOf(event, "phone_conversion_css_class");
  const asked = consentFields(context, event);
  const start = () =>
    forwardCalls(context, conversion, {
      alloc: textOf(alloc),
      describeConsent: () => {
        // A later grant changes nothing, as in the original. A later refusal does.
        const { dma_cps: platforms, npa } = consentFields(context, event);
        return {
          dma: asked.dma,
          dma_cps: platforms === "-" ? platforms : asked.dma_cps,
          npa: npa === "1" ? npa : asked.npa,
        };
      },
      destination: textOfValue(destination),
      receive: event.receiveNumber,
      renews:
        event.receiveNumber !== undefined ||
        options === undefined ||
        autoRefresh === true,
      ...(isText(target) && target && { target }),
    });
  if (consent.allowed("ad_storage")) {
    start();
    return;
  }
  let waiting = true;
  consent.subscribe(() => {
    if (waiting && consent.allowed("ad_storage")) {
      waiting = false;
      start();
    }
  });
};
