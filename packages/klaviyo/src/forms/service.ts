import { request } from "@ownside/core/request";
import type { Fields } from "@ownside/core/values";
import { fieldsOf, parseFields, textOf } from "@ownside/core/values";

import { jsonHeaders, origin, reportMetrics, sendJson } from "../api.js";
import { formatProfile } from "../profile.js";
import { readReply } from "../replies.js";
import type { Tracker } from "../tracker.js";
import type { Form, VersionId } from "./data.js";
import { FormProblemError, expectStatus } from "./problem.js";

interface Call {
  body: Fields;
  company: string;
  headers?: Record<string, string>;
  path: string;
  query?: string;
  signal: AbortSignal;
}
const post = ({ body, company, headers, path, query = "", signal }: Call) =>
  sendJson({
    body: JSON.stringify(body),
    headers: headers ?? {
      "Content-Type": "application/json",
      accept: "application/json",
    },
    signal,
    url: `${origin}${path}?company_id=${company}${query}`,
  });

/** Send a consent. Resolves to the status of the reply. */
export const sendSubscription = async (
  signal: AbortSignal,
  company: string,
  body: Fields
) => {
  const { status } = await post({
    body,
    company,
    headers: {
      ...jsonHeaders("2025-01-15"),
      "Access-Control-Allow-Headers": "*",
    },
    path: "client/subscriptions/",
    query: "&onsite=true",
    signal,
  });
  return status;
};

/** Add answers to the profile of an earlier step while the tracker is off. */
export const sendProfile = async (
  signal: AbortSignal,
  company: string,
  fields: Fields,
  relationships: Fields
) => {
  await post({
    body: {
      data: {
        attributes: formatProfile(fields),
        relationships,
        type: "profile",
      },
    },
    company,
    headers: jsonHeaders("2024-10-15"),
    path: "client/profiles/",
    signal,
  });
};

/** Check the code that Klaviyo sent to a phone. Resolves to the status of the reply. */
export const verifyCode = async (
  signal: AbortSignal,
  company: string,
  code: string,
  phone: string
) => {
  const { status } = await post({
    body: {
      channel: "sms",
      company_id: company,
      destination: phone,
      token: code,
    },
    company,
    path: "client/otp-verify",
    signal,
  });
  return status;
};

const coupons = new Map<string, Promise<string>>();
/** Which coupon a request is about, and who gets it. */
export interface CouponRequest {
  contact: Fields;
  versionId: VersionId;
  viewId: string;
}
const requestCoupon = async (
  signal: AbortSignal,
  company: string,
  { contact, versionId, viewId }: CouponRequest
) => {
  const { status, text } = await request({
    body: JSON.stringify({
      ...contact,
      form_version_id: versionId,
      form_view_id: viewId,
    }),
    headers: { "Content-Type": "application/json", accept: "application/json" },
    signal,
    url: `${origin}api/onsite/coupon-code?company_id=${company}`,
  });
  expectStatus(status);
  const code = textOf(parseFields(text)?.code);
  if (!code) {
    throw new FormProblemError("other", "The reply holds no coupon");
  }
  return code;
};
/** Reserve one coupon per step. A failed request can be repeated. */
export const readCoupon = async (
  signal: AbortSignal,
  company: string,
  coupon: CouponRequest
) => {
  const key = `${coupon.versionId}:${coupon.viewId}`;
  const pending = coupons.get(key) ?? requestCoupon(signal, company, coupon);
  coupons.set(key, pending);
  try {
    return await pending;
  } catch (error) {
    coupons.delete(key);
    throw error;
  }
};

/** What makes a text message recognizable. Both parts are optional. */
export interface MessageIds {
  serviceId?: string | undefined;
  uniqueId?: string | undefined;
}

const readServiceId = async (
  signal: AbortSignal,
  company: string,
  number: string
) => {
  const query = new URLSearchParams({
    company_id: company,
    sending_number: number,
  });
  try {
    const response = await fetch(
      `${origin}ajax/rcs/service-id?${query.toString()}`,
      { signal }
    );
    const reply = parseFields(await readReply(response));
    return textOf(fieldsOf(reply?.data).service_id);
  } catch {
    // Without a service ID the phone opens an ordinary text message.
  }
};

const requestId = async (
  tracker: Tracker,
  signal: AbortSignal,
  form: Form,
  channel: "sms" | "whatsapp"
) => {
  const { identity, owner } = tracker;
  const token = identity.exchangeId;
  const { text } = await sendJson({
    body: JSON.stringify({
      company_id: owner,
      form_id: form.id,
      form_version_id: String(form.versionId),
      ...(token && { identifier: token, identifier_type: "exchange_id" }),
    }),
    headers: { "Content-Type": "application/json" },
    signal,
    url: `${origin}ajax/${channel}/generate_unique_id`,
  });
  return textOf(fieldsOf(parseFields(text)?.data).unique_id);
};

/** Prepare a text message before the visitor asks for it. */
export const readMessageIds = async (
  tracker: Tracker,
  signal: AbortSignal,
  form: Form,
  number: string
): Promise<MessageIds> => {
  const { identity, owner } = tracker;
  const isIdentified = identity.exchangeId !== undefined;
  const report = async (metric: string) => {
    if (form.isPreview) {
      return;
    }
    await reportMetrics(signal, owner, "signup-forms", [
      {
        event_details: {
          channel: "sms",
          formId: form.id,
          form_version_id: form.versionId,
          has_identity: isIdentified,
        },
        log_to_metrics_service: false,
        log_to_s3: false,
        log_to_statsd: true,
        metric,
      },
    ]);
  };
  void report(
    isIdentified
      ? "tapToTextUniqueIdRequestWithIdentity"
      : "tapToTextUniqueIdRequestWithoutIdentity"
  );
  const [serviceId, uniqueId] = await Promise.all([
    number ? readServiceId(signal, owner, number) : undefined,
    requestId(tracker, signal, form, "sms"),
  ]);
  if (!uniqueId && !signal.aborted) {
    void report("tapToTextUniqueIdRequestFailed");
  }
  return { serviceId, uniqueId };
};

/** WhatsApp messages carry an ID only for a visitor whom Klaviyo knows. */
export const readWhatsAppId = async (
  tracker: Tracker,
  signal: AbortSignal,
  form: Form
): Promise<MessageIds> => ({
  uniqueId: tracker.identity.exchangeId
    ? await requestId(tracker, signal, form, "whatsapp")
    : undefined,
});
