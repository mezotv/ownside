import { tryBeacon } from "@ownside/core/transport";

import type { Action } from "./automatic.js";
import type { diagnostics } from "./matching.js";
import { random } from "./storage.js";
import type { createSession, touchVisits } from "./storage.js";
import type { Identity, Properties } from "./types.js";

const aliases = new Map([
  ["ViewForm", "ViewContent"],
  ["ViewConsultationPage", "ViewContent"],
  ["ViewDownloadPage", "ViewContent"],
  ["SubmitForm", "Lead"],
  ["ClickInDownloadPage", "ClickButton"],
  ["ClickInConsultationPage", "ClickButton"],
  ["ClickForm", "ClickButton"],
  ["ClickToDownload", "Download"],
  ["CompletePayment", "Purchase"],
  ["Consult", "Contact"],
  ["ConsultByPhone", "Contact"],
  ["Registration", "CompleteRegistration"],
  ["Checkout", "PlaceAnOrder"],
  ["AddBilling", "AddPaymentInfo"],
  ["StartCheckout", "InitiateCheckout"],
]);
export const eventName = (name: string) => aliases.get(name) ?? name;

export interface Report {
  event: string;
  properties: Properties;
  eventId: string;
  automatic?: Action;
}
interface Context {
  session: ReturnType<typeof createSession>;
  id: string;
  href: string;
  referrer: string;
  index: number;
  user: Identity;
  anonymousId: string | undefined;
  labels: ReturnType<typeof diagnostics>;
  visits: ReturnType<typeof touchVisits> | undefined;
}
const describeVisits = (visits: Context["visits"]) =>
  visits && {
    csct: visits.pixel.count,
    csid: visits.pixel.session,
    css: visits.pixel.started ? 1 : undefined,
    page_csid: visits.site.session,
  };
const progress = () =>
  ({ complete: "2", interactive: "1", loading: "0" })[document.readyState];

export const makeRequest = (report: Report, context: Context) => {
  const { id, session, index, user, labels, anonymousId, href, referrer } =
    context;
  const visits = describeVisits(context.visits);
  const { automatic, event, eventId, properties } = report;
  const suffix = automatic ? "" : `-${id}`;
  const timestamp = new Date();
  const body = {
    action: automatic ? event : undefined,
    auto_collected_properties: automatic,
    context: {
      ad: { callback: session.callback, jsb_status: 2, sdk_env: "external" },
      device: { platform: session.platform },
      index: automatic ? index : undefined,
      library: { name: "pixel.js", version: "2.2.1" },
      page: { load_progress: progress(), referrer, url: href },
      pageview_id: session.pageId(index) + suffix,
      pixel: { code: id, codes: automatic ? id : undefined, runtime: "1" },
      session_id: session.sessionId + suffix,
      sessions: automatic
        ? [visits].flatMap((visit) =>
            visit ? [{ ...visit, pixel_code: id }] : []
          )
        : undefined,
      user: { ...user, anonymous_id: anonymousId },
      userAgent: navigator.userAgent,
      variation_id: "default",
      ...(automatic ? undefined : visits),
    },
    event: automatic ? undefined : eventName(event),
    event_id: eventId,
    is_onsite: false,
    message_id: `messageId-${timestamp.getTime()}-${random(13, "0123456789")}${suffix}`,
    properties,
    signal_diagnostic_labels: labels,
    timestamp: timestamp.toISOString(),
  };
  return {
    body: JSON.stringify(body),
    url: `https://analytics.tiktok.com/api/v2/pixel${automatic ? "/act" : ""}`,
  };
};

export const deliver = async (request: ReturnType<typeof makeRequest>) => {
  const { body, url } = request;
  if (tryBeacon(url, body)) {
    return;
  }
  try {
    await fetch(url, {
      body,
      credentials: "include",
      keepalive: true,
      method: "POST",
      mode: "no-cors",
    });
  } catch {
    // Blocked network requests should not interrupt the application.
  }
};
